/**
 * Topshiriqlar va xodim jurnali — panel yo'llari. Topshiriq ikki qadamda: egasining gapi → AI tushunchasi (saqlanmaydi, egasi ko'radi)
 * → saqlash. Saqlanadigan tuzilma qayta tekshiriladi (kamera va zona shu biznesniki, vaqtlar to'g'ri). Kameraga savol va kamera tavsifi ham shu yerda.
 */
import express, { type Express, type Request, type Response } from 'express';
import { z } from 'zod';
import { AiLimitError } from '../claude';
import type { BotService } from '../bot';
import { cameras, type BusinessRow } from '../db';
import { cameraFrame } from '../camera/routes';
import { maskImage } from '../camera/stream';
import { askFrame, suggestZones } from './look';
import { orderProblem, ordersChanged, restoreRule } from './create';
import { decideRule } from './drafts';
import { ownerBy, ruleHistory, type Who } from './history';
import { conditionHolds, countIn, inWindow } from './logic';
import { parseOrder } from './parse';
import { runLook, runScheduled } from './run';
import { trySignal } from './signals/run';
import { MAX_CUSTOMER_SILENCE_MIN, MIN_SILENCE_MIN, REQUEST_KINDS, SIGNAL_EVENTS, SIGNAL_METRICS, SILENCE_OF } from './signals/spec';
import { EVENTS_PAGE, events, orders } from './store';
import { frameState } from './watch';

type Handler = (req: Request, res: Response) => unknown;
interface Deps {
  asBiz: (fn: (req: Request, res: Response, biz: BusinessRow) => unknown) => Handler;
  bad: (res: Response, error: z.ZodError) => unknown;
  fail: (res: Response, e: unknown, code?: number) => unknown;
  bot: BotService;
}

const MEMBERS = ['qabulxona', 'yordamchi', 'kuzatuvchi', 'tahlilchi', 'marketolog', 'kontent', 'target'] as const;
const Member = z.enum(MEMBERS);
const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const Days = z.array(z.number().int().min(1).max(7)).max(7);
const Id = z.string().max(20);
const Window = { from: HHMM.nullable(), to: HHMM.nullable(), act: z.boolean() };
const SpecSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('standing') }),
  z.object({ kind: z.literal('schedule'), at: HHMM, days: Days, monthDay: z.number().int().min(1).max(31).optional(), quiet: z.boolean().optional() }),
  z.object({
    kind: z.literal('watch'), cameraId: Id.nullable(), zoneId: Id.nullable(), condition: z.enum(['crowd', 'linger', 'empty', 'presence']),
    people: z.number().int().min(1).max(40), minutes: z.number().int().min(0).max(1440), from: HHMM.nullable(), to: HHMM.nullable(),
  }),
  z.object({
    kind: z.literal('look'), cameraId: Id.nullable(), at: HHMM.nullable(), days: Days, everyMin: z.number().int().min(0).max(1440),
    from: HHMM.nullable(), to: HHMM.nullable(), question: z.string().trim().min(3).max(400),
  }),
  z.object({ kind: z.literal('event'), on: z.enum(SIGNAL_EVENTS), words: z.array(z.string().trim().min(2).max(40)).max(24), requestKind: z.enum(REQUEST_KINDS).nullable(), minAmount: z.number().min(0).max(1e12), ...Window }),
  z.object({
    kind: z.literal('limit'), metric: z.enum(SIGNAL_METRICS), op: z.enum(['above', 'below']), value: z.number().min(0).max(1e12), compare: z.enum(['number', 'usual']), period: z.enum(['now', 'today', 'week', 'month']),
    at: HHMM.nullable(), days: Days, monthDay: z.number().int().min(1).max(31).optional(), ...Window,
  }).refine(s => s.op === 'above' || s.at, { message: "«Kam bo'lsa» uchun tekshirish soati kerak" }),
  z.object({ kind: z.literal('silence'), of: z.enum(SILENCE_OF), minutes: z.number().int().min(MIN_SILENCE_MIN).max(MAX_CUSTOMER_SILENCE_MIN), ...Window }),
]);
const Text = z.string().trim().min(3).max(600);
const ParseSchema = z.object({ member: Member, text: Text });
const CreateSchema = z.object({ member: Member, text: Text, spec: SpecSchema, summary: z.string().trim().min(3).max(300) });
const AskSchema = z.object({ question: z.string().trim().min(2).max(400), cameraId: Id.optional() });
const ProfileSchema = z.object({ profile: z.string().trim().max(600) });

export function mountOrders(app: Express, { asBiz, bad, fail, bot }: Deps): void {
  const aiError = (res: Response, e: unknown) => (e instanceof AiLimitError ? res.status(429).json({ error: "Bugungi AI chegarasi tugadi — ertaga yana ishlaydi." }) : fail(res, e, 502));

  // Kim o'zgartirdi: xodim o'z kirishi bilan kirgan bo'lsa — o'sha xodim, sozlovchi — Palantir jamoasi, aks holda egasi
  const who = (biz: BusinessRow, res: Response): Who => {
    const staff = res.locals.staff as { name: string } | null | undefined;
    return staff ? { by: staff.name, via: 'panel' } : res.locals.support ? { by: 'Palantir jamoasi', via: 'panel' } : ownerBy(biz, 'panel');
  };

  // Tarix: har o'zgarish — kim, qachon, oldin nima edi; istalgan holatga qaytarish
  app.get('/api/orders/history', asBiz((req, res, biz) => {
    const m = Member.safeParse(req.query.member);
    res.json({ items: ruleHistory.list(biz.id, { member: m.success ? m.data : undefined }) });
  }));
  app.post('/api/orders/history/:id/restore', asBiz((req, res, biz) => {
    const r = restoreRule(biz, String(req.params.id), who(biz, res));
    if ('error' in r) return res.status(400).json({ error: r.error });
    res.json({ order: r.order });
  }));

  app.get('/api/orders', asBiz((req, res, biz) => {
    const m = Member.safeParse(req.query.member);
    res.json({ orders: orders.list(biz.id, m.success ? m.data : undefined) });
  }));

  app.post('/api/orders/parse', asBiz(async (req, res, biz) => {
    const p = ParseSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    try { res.json({ parsed: await parseOrder(biz, p.data.member, p.data.text, cameras.list(biz.id)) }); } catch (e) { aiError(res, e); }
  }));

  app.post('/api/orders', asBiz((req, res, biz) => {
    const p = CreateSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const { member, text, spec, summary } = p.data;
    const problem = orderProblem(biz.id, member, text, spec);
    if (problem) return res.status(400).json({ error: problem });
    const order = orders.create(biz.id, member, text, spec, summary, who(biz, res));
    ordersChanged(biz.id);
    res.json({ order });
  }));

  // Suhbatda tuzilgan qoida kartasi: «Ha, yoqilsin» yoki «Yo'q» (Telegram tugmasi bilan bir xil — kim oldin bossa)
  app.post('/api/orders/drafts/:id', asBiz((req, res, biz) => {
    const p = z.object({ yes: z.boolean() }).safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const d = decideRule(biz.id, String(req.params.id), p.data.yes, who(biz, res));
    if (!d.rule) return res.status(404).json({ error: d.text });
    void bot.refreshRule(biz.id, d.rule.id);
    res.json({ ok: d.ok, text: d.text, rule: d.rule });
  }));

  app.patch('/api/orders/:id', asBiz((req, res, biz) => {
    const p = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const id = String(req.params.id);
    if (!orders.get(biz.id, id)) return res.status(404).json({ error: 'Topilmadi' });
    if (orders.setActive(biz.id, id, p.data.active, who(biz, res))) ordersChanged(biz.id, id);
    res.json({ order: orders.get(biz.id, id) });
  }));

  app.delete('/api/orders/:id', asBiz((req, res, biz) => {
    if (!orders.remove(biz.id, String(req.params.id), who(biz, res))) return res.status(404).json({ error: 'Topilmadi' });
    ordersChanged(biz.id, String(req.params.id));
    res.json({ ok: true });
  }));

  // Sinab ko'rish: jadvaldagi ish va AI ko'zi — hozir bajariladi; kamera qoidasi — hozirgi kadrda shart bajarilyaptimi; hodisa, chegara, jimlik — hozirgi holat (hech narsa yuborilmaydi)
  app.post('/api/orders/:id/run', asBiz(async (req, res, biz) => {
    const o = orders.get(biz.id, String(req.params.id));
    if (!o) return res.status(404).json({ error: 'Topilmadi' });
    try {
      if (o.spec.kind === 'schedule') return res.json({ result: await runScheduled(bot, biz, o) });
      if (o.spec.kind === 'look') return res.json({ result: await runLook(biz, o, false) });
      if (o.spec.kind === 'standing') return res.json({ result: "Doimiy ko'rsatma — xodim har ishida shunga amal qiladi." });
      const spec = o.spec;
      if (spec.kind !== 'watch') return res.json({ result: await trySignal(biz.id, { ...o, spec }) });
      const now = new Date();
      const lines = cameras.list(biz.id).filter(c => !spec.cameraId || c.id === spec.cameraId).map(c => {
        const f = frameState(c.id);
        if (!f || now.getTime() - f.at > 60_000) return `${c.name}: hozir kadr kelmayapti`;
        const n = countIn(c, spec.zoneId, f.people);
        const ok = inWindow(spec.from, spec.to, now) && conditionHolds(spec.condition, n, spec.people);
        return `${c.name}: hozir ${n} kishi — ${ok ? `shart bajarilyapti${spec.minutes ? `, ${spec.minutes} daqiqa davom etsa xabar beraman` : ', xabar beraman'}` : inWindow(spec.from, spec.to, now) ? 'shart bajarilmayapti' : `hozir kuzatuv vaqti emas (${spec.from}–${spec.to})`}`;
      });
      res.json({ result: lines.join('\n') || "Kamera yo'q" });
    } catch (e) { aiError(res, e); }
  }));

  app.get('/api/agents/:member/events', asBiz((req, res, biz) => {
    const m = Member.safeParse(req.params.member);
    if (!m.success) return bad(res, m.error);
    const camera = typeof req.query.camera === 'string' ? req.query.camera.slice(0, 20) : undefined;
    const before = typeof req.query.before === 'string' ? req.query.before.slice(0, 30) : undefined;
    res.json({ events: events.list(biz.id, m.data, { cameraId: camera, before }), page: EVENTS_PAGE });
  }));

  app.get('/api/agents/events/:id/image', asBiz((req, res, biz) => {
    const image = events.image(biz.id, String(req.params.id));
    if (!image) return res.status(404).json({ error: "Kadr yo'q" });
    res.setHeader('content-type', 'image/jpeg');
    res.setHeader('cache-control', 'private, max-age=86400');
    res.end(image);
  }));

  // Kameraga savol: IP kameradan kadr → AI ko'zi javobi (brauzer kamerasining kadri serverda yo'q)
  app.post('/api/cameras/ask', asBiz(async (req, res, biz) => {
    const p = AskSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const list = cameras.list(biz.id).filter(c => !p.data.cameraId || c.id === p.data.cameraId);
    if (!list.length) return res.status(404).json({ error: 'Kamera topilmadi' });
    try {
      const answers = [];
      for (const cam of list.slice(0, 4)) {
        const frame = await cameraFrame(biz.id, cam.id);
        answers.push({ cameraId: cam.id, name: cam.name, answer: frame ? await askFrame(biz.id, cam, p.data.question, frame) : 'Kadr olinmadi — kamera ulanmagan yoki javob bermayapti.' });
      }
      res.json({ answers });
    } catch (e) { aiError(res, e); }
  }));

  /**
   * AI zonalarni taklif qiladi: IP kamerada — hozirgi kadr (maxfiy joylari yopilgan), brauzer kamerasida — panel yuborgan surat (JPEG).
   * Taklif saqlanmaydi — panel muharrirga qo'yadi
   */
  app.post('/api/cameras/:id/suggest-zones', express.raw({ type: ['image/jpeg'], limit: '3mb' }), asBiz(async (req, res, biz) => {
    const cam = cameras.get(biz.id, String(req.params.id));
    if (!cam) return res.status(404).json({ error: 'Kamera topilmadi' });
    const sent = Buffer.isBuffer(req.body) && req.body.length > 100 && req.body[0] === 0xff && req.body[1] === 0xd8 ? req.body : null;
    // Brauzer surati panelda yopilgan bo'lsa ham, maxfiy joylar serverda yana yopiladi (yopilmasa — AI'ga bormaydi)
    const frame = cam.ip ? await cameraFrame(biz.id, cam.id) : sent && await maskImage(sent, cam.zones.filter(z => z.kind === 'private')).catch(() => null);
    if (!frame) return res.status(409).json({ error: cam.ip ? 'Kameradan kadr olinmadi — kamera javob bermayapti' : "Kadr kelmadi — kamera tasviri ko'ringach qayta bosing" });
    try { res.json({ zones: await suggestZones(biz.id, cam, frame) }); } catch (e) { aiError(res, e); }
  }));

  // Hozir har kamerada nechta odam (oxirgi daqiqadagi kadr bo'yicha)
  app.get('/api/cameras/live', asBiz((_req, res, biz) => {
    const now = Date.now();
    const live: Record<string, { at: string; people: number }> = {};
    for (const c of cameras.list(biz.id)) {
      const f = frameState(c.id);
      if (f && now - f.at < 60_000) live[c.id] = { at: new Date(f.at).toISOString(), people: f.people.length };
    }
    res.json({ live });
  }));

  app.put('/api/cameras/:id/profile', asBiz((req, res, biz) => {
    const p = ProfileSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const cam = cameras.get(biz.id, String(req.params.id));
    if (!cam) return res.status(404).json({ error: 'Kamera topilmadi' });
    cameras.setProfile(biz.id, cam.id, p.data.profile || null);
    res.json({ camera: cameras.get(biz.id, cam.id) });
  }));
}
