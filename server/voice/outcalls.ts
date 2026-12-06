/**
 * AI chiquvchi qo'ng'iroq (egasi qarori 2026-12-06: «Позвони за меня» kabi — raqib Kotib AI «Laylo»dagi g'oya).
 *   1. Egasi Telegram'da: «Sardorga qo'ng'iroq qilib, ertangi qabulni so'ra» → AI plan_phone_call bilan reja tuzadi (kimga, nima maqsadda)
 *   2. Egasiga karta: «📞 Qo'ng'iroq qilish» / «✖️ Bekor» — tugmasiz hech qayerga qo'ng'iroq qilinmaydi (tasdiq — egasining bosishi)
 *   3. Asterisk shahar raqamidan (SkyLine) teradi: kodi — topshiriq raqami, javob berilsa [chiquvchi] → AudioSocket → sip_live.py (rejim 4)
 *   4. AI maqsadni so'raydi (GET /api/voice/outcall/:id), suhbatdan keyin natija (POST …/result) va yozuv (POST /api/voice/calls/:id/audio)
 *   5. Egasiga: xulosa, suhbat matni va yozuv — Telegram'da; qo'ng'iroq jurnaliga va mijoz kartasiga ham tushadi
 * Faqat O'zbekiston raqamlari (+998): chet elga qimmat qo'ng'iroq va firibgarlik yo'li yopiq. Pul haqida AI va'da bermaydi (pul zonasi).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import { z } from 'zod';
import { calls, leads, sql, type BusinessRow } from '../db';
import { editOwner, notifyOwner, notifyOwnerFile } from '../inbox/core';
import { leadForPhone } from '../people';
import { phoneCalls, RECORDINGS_DIR } from '../phone/store';

export type OutcallStatus = 'draft' | 'dialing' | 'talking' | 'done' | 'no_answer' | 'failed' | 'cancelled';
export interface Outcall {
  id: string;
  businessId: string;
  phone: string;
  name: string | null;
  goal: string;
  leadId: string | null;
  status: OutcallStatus;
  result: string | null;
  success: boolean | null;
  callId: string | null;
  messageId: number | null;
  createdAt: string;
  updatedAt: string;
}

sql.exec(`CREATE TABLE IF NOT EXISTS line_outcalls (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, phone TEXT NOT NULL, name TEXT, goal TEXT NOT NULL, lead_id TEXT,
  status TEXT NOT NULL, result TEXT, success INTEGER, call_id TEXT, message_id INTEGER, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)`);

/** Kunda shuncha reja (adashgan AI egasini kartalarga ko'mib tashlamasin), soatiga shuncha terish */
const PLANS_PER_DAY = 40, DIALS_PER_HOUR = 12;
/** Shuncha vaqtda AI ovoz xizmati maqsadni so'ramasa — odam ko'tarmadi (yoki band, o'chiq) */
const NO_ANSWER_MS = Number(process.env.OUTCALL_NO_ANSWER_MS) || 90_000;
/** Suhbat shundan uzoq natijasiz qolsa — AI uzilgan (sip_live.py OUTCALL_LIMIT_S = 300 s + hisobot uchun zaxira) */
const TALK_MAX_MS = Number(process.env.OUTCALL_TALK_MAX_MS) || 7 * 60_000;
/** Yozuv fayli chegarasi: 8 kHz mono 16 bit — daqiqasi ~1 MB */
const MAX_AUDIO = 16 * 1024 * 1024;
export const CALL_CODE = 'qc', CANCEL_CODE = 'qx';

const toOutcall = (r: Record<string, unknown>): Outcall => ({
  id: String(r.id), businessId: String(r.business_id), phone: String(r.phone), name: sql.str(r.name), goal: String(r.goal), leadId: sql.str(r.lead_id),
  status: String(r.status) as OutcallStatus, result: sql.str(r.result), success: r.success == null ? null : Number(r.success) === 1,
  callId: sql.str(r.call_id), messageId: r.message_id == null ? null : Number(r.message_id), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});

export const outcalls = {
  get: (bizId: string, id: string) => sql.one('SELECT * FROM line_outcalls WHERE business_id = ? AND id = ?', toOutcall, bizId, id),
  byCall: (bizId: string, callId: string) => sql.one('SELECT * FROM line_outcalls WHERE business_id = ? AND call_id = ?', toOutcall, bizId, callId),
  countSince: (bizId: string, since: string, dialed = false) =>
    Number(sql.one(`SELECT COUNT(*) AS n FROM line_outcalls WHERE business_id = ? AND ${dialed ? "status NOT IN ('draft', 'cancelled') AND updated_at" : 'created_at'} >= ?`, r => Number(r.n), bizId, since) ?? 0),
  create(bizId: string, v: { phone: string; name: string | null; goal: string; leadId: string | null }): Outcall {
    // Raqamlardan iborat: Asterisk'da terish kodi bo'lib ham ketadi (extensions.conf, [chiquvchi])
    const id = String(randomInt(1_000_000_000, 9_999_999_999));
    const now = sql.nowIso();
    sql.run('INSERT INTO line_outcalls (id, business_id, phone, name, goal, lead_id, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, bizId, v.phone, v.name, v.goal, v.leadId, 'draft', now, now);
    return outcalls.get(bizId, id)!;
  },
  /** Holat faqat kutilgan holatdan o'zgaradi (ikki bosish, kech kelgan natija bir-birini buzmasin): o'zgardimi */
  move(bizId: string, id: string, from: OutcallStatus[], to: OutcallStatus, extra: { result?: string; success?: boolean; callId?: string } = {}): boolean {
    const r = sql.run(`UPDATE line_outcalls SET status = ?, result = COALESCE(?, result), success = COALESCE(?, success), call_id = COALESCE(?, call_id), updated_at = ?
      WHERE business_id = ? AND id = ? AND status IN (${from.map(() => '?').join(', ')})`,
      to, extra.result ?? null, extra.success == null ? null : extra.success ? 1 : 0, extra.callId ?? null, sql.nowIso(), bizId, id, ...from);
    return Number(r.changes) > 0;
  },
  setMessage: (bizId: string, id: string, messageId: number) => sql.run('UPDATE line_outcalls SET message_id = ? WHERE business_id = ? AND id = ?', messageId, bizId, id),
  setCall: (bizId: string, id: string, callId: string) => sql.run('UPDATE line_outcalls SET call_id = ? WHERE business_id = ? AND id = ?', callId, bizId, id),
  /** Server qayta ishga tushdi: terilayotgan/gaplashayotgan deb qolganlarning taymerlari yo'qolgan — ular endi tugagan */
  closeStale: (before: string) => sql.run("UPDATE line_outcalls SET status = 'failed', updated_at = ? WHERE status IN ('dialing', 'talking') AND updated_at < ?", sql.nowIso(), before),
};
// Eng uzun suhbatdan (sip_live.py OUTCALL_LIMIT_S = 300 s) ko'proq vaqt oldin boshlanganlar
outcalls.closeStale(new Date(Date.now() - 10 * 60_000).toISOString());

export class OutcallError extends Error {}

/** Faqat O'zbekiston raqami: +998 va 9 xona */
export function uzPhone(raw: string): string | null {
  const d = raw.replace(/\D/g, '');
  const local = d.length === 9 ? d : d.length === 12 && d.startsWith('998') ? d.slice(3) : d.length === 10 && /^[08]/.test(d) ? d.slice(1) : '';
  return /^\d{9}$/.test(local) ? `+998${local}` : null;
}

const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const cardText = (o: Outcall, note?: string) =>
  `📞 <b>AI qo'ng'iroq rejasi</b>\nKimga: <b>${esc(o.name ?? o.phone)}</b>${o.name ? ` (${esc(o.phone)})` : ''}\nMaqsad: ${esc(o.goal)}` +
  (note ? `\n\n${note}` : "\n\nAI shahar raqamidan qo'ng'iroq qiladi, o'zini AI yordamchi deb tanishtiradi, suhbat yozib olinadi. Natija shu yerga keladi.");
const cardKeyboard = (id: string) => ({ inline_keyboard: [[{ text: "📞 Qo'ng'iroq qilish", callback_data: `${CALL_CODE}|${id}` }, { text: '✖️ Bekor', callback_data: `${CANCEL_CODE}|${id}` }]] });

/** Reja: egasiga tugmali karta. Hali hech kimga qo'ng'iroq qilinmaydi */
export async function planOutcall(biz: BusinessRow, v: { phone: string; name: string | null; goal: string; leadId: string | null }): Promise<Outcall> {
  const phone = uzPhone(v.phone);
  if (!phone) throw new OutcallError("Faqat O'zbekiston raqamiga qo'ng'iroq qilinadi (+998 va 9 ta raqam)");
  if (outcalls.countSince(biz.id, ago(86_400_000)) >= PLANS_PER_DAY) throw new OutcallError("Bugun juda ko'p qo'ng'iroq rejasi tuzildi — ertaga");
  const o = outcalls.create(biz.id, { ...v, phone });
  const sent = await notifyOwner(biz, cardText(o), cardKeyboard(o.id)).catch(() => null);
  if (typeof sent === 'number') outcalls.setMessage(biz.id, o.id, sent);
  return o;
}

/** Raqam terish (line.ts dialOut); sinovda almashtiriladi */
export type Dialer = (biz: BusinessRow, dial: string, code: string) => Promise<void>;
let dialer: Dialer = async () => { throw new OutcallError('Telefon liniyasi ulanmagan'); };
export const setDialer = (d: Dialer): void => { dialer = d; };
const timers = new Map<string, NodeJS.Timeout>();

const editCard = (biz: BusinessRow, o: Outcall, note: string) =>
  o.messageId ? editOwner(biz, o.messageId, cardText(o, note)).catch(() => undefined) : Promise.resolve();

/** «📞 Qo'ng'iroq qilish»: egasi bosdi — teriladi. Qaytadi — egasiga qisqa javob (tugma ostida) */
export async function startOutcall(biz: BusinessRow, id: string): Promise<string> {
  const o = outcalls.get(biz.id, id);
  if (!o || o.status !== 'draft') return o?.status === 'cancelled' ? 'Bu qo\'ng\'iroq bekor qilingan' : 'Bu qo\'ng\'iroq allaqachon boshlangan';
  if (outcalls.countSince(biz.id, ago(3_600_000), true) >= DIALS_PER_HOUR) return "Bir soatda juda ko'p qo'ng'iroq — keyinroq bosing";
  if (!outcalls.move(biz.id, id, ['draft'], 'dialing')) return 'Bu qo\'ng\'iroq allaqachon boshlangan';
  try {
    await dialer(biz, o.phone.replace(/^\+/, ''), o.id);
  } catch (e) {
    outcalls.move(biz.id, id, ['dialing'], 'draft');   // tugma qayta bosilsa bo'ladi (liniya tuzatilgach)
    return `Qo'ng'iroq qilib bo'lmadi: ${(e as Error).message}`.slice(0, 190);
  }
  await editCard(biz, o, "⏳ Qo'ng'iroq qilinyapti…");
  timers.set(id, setTimeout(() => {
    timers.delete(id);
    if (outcalls.move(biz.id, id, ['dialing'], 'no_answer')) void editCard(biz, o, "📵 Ko'tarmadi (yoki band, o'chiq). Keyinroq qayta reja tuzing");
  }, NO_ANSWER_MS).unref());
  return "Qo'ng'iroq qilyapman — natija shu yerga keladi";
}

export async function cancelOutcall(biz: BusinessRow, id: string): Promise<string> {
  const o = outcalls.get(biz.id, id);
  if (!o || !outcalls.move(biz.id, id, ['draft'], 'cancelled')) return 'Bu qo\'ng\'iroq allaqachon boshlangan yoki bekor qilingan';
  await editCard(biz, o, '✖️ Bekor qilindi');
  return 'Bekor qilindi';
}

/** Telegram tugmasi (botButtons.ts): qc — qo'ng'iroq, qx — bekor. Bu kod bo'lmasa — null */
export async function outcallButton(biz: BusinessRow, code: string, id: string): Promise<string | null> {
  if (code === CALL_CODE) return startOutcall(biz, id);
  if (code === CANCEL_CODE) return cancelOutcall(biz, id);
  return null;
}

const cut = (max: number) => z.string().transform(s => s.trim().slice(0, max));
const ResultSchema = z.object({
  summary: cut(600).refine(s => s.length > 0, "bo'sh"), success: z.boolean(), durationSec: z.number().min(0).transform(n => Math.min(7200, Math.round(n))),
  transcript: z.array(z.object({ who: z.enum(['ai', 'caller']), text: cut(600) })).max(2000).transform(list => list.filter(l => l.text).slice(0, 200)),
});

/** Suhbat matni Telegram'da: yig'iladigan iqtibos ichida (uzun bo'lsa — boshi) */
function transcriptHtml(lines: { who: 'ai' | 'caller'; text: string }[], name: string): string {
  const body = lines.map(l => `${l.who === 'ai' ? '🤖' : '👤'} ${esc(l.text)}`).join('\n').slice(0, 3000);
  return body ? `\n\n<b>Suhbat</b> (${esc(name)} bilan):\n<blockquote expandable>${body}</blockquote>` : '';
}

type Agent = (fn: (req: Request, res: Response, biz: BusinessRow) => unknown) => (req: Request, res: Response) => unknown;
interface MountDeps { asAgent: Agent; bad: (res: Response, error: z.ZodError) => unknown; who: (biz: BusinessRow) => string }

export function mountOutcalls(app: Express, { asAgent, bad, who }: MountDeps): void {
  // AI ovoz xizmati (sip_live.py, rejim 4): qo'ng'iroq ko'tarildi — kimga, nima maqsadda. Faqat terilayotgan topshiriq (eski kod qayta ishlamaydi)
  app.get('/api/voice/outcall/:id', asAgent((req, res, biz) => {
    const id = String(req.params.id);
    const o = outcalls.get(biz.id, id);
    if (!o || !outcalls.move(biz.id, id, ['dialing'], 'talking')) return res.status(404).json({ error: 'Topshiriq yo\'q yoki tugagan' });
    clearTimeout(timers.get(id));
    // AI natija yubormay qolsa (Gemini ulanmadi, xizmat yiqildi) — karta «gaplashyapti»da qolib ketmasin
    timers.set(id, setTimeout(() => {
      timers.delete(id);
      if (outcalls.move(biz.id, id, ['talking'], 'failed')) void editCard(biz, o, "⚠️ AI suhbatni yakunlay olmadi (ovoz xizmati uzildi). Qo'ng'iroqlar jurnalini ko'ring yoki qayta reja tuzing");
    }, TALK_MAX_MS).unref());
    void editCard(biz, o, "🗣 Ko'tardi — AI gaplashyapti…");
    res.json({ phone: o.phone, name: o.name, goal: o.goal, who: who(biz) });
  }));

  // Odam ko'tardi, lekin AI ovoz xizmati qabul qila olmadi (hamma liniya band) — egasiga «ko'tarmadi» emas, asl sababi
  app.post('/api/voice/outcall/:id/busy', asAgent((req, res, biz) => {
    const id = String(req.params.id);
    const o = outcalls.get(biz.id, id);
    if (!o || !outcalls.move(biz.id, id, ['dialing'], 'failed')) return res.status(404).json({ error: 'Topshiriq yo\'q yoki tugagan' });
    clearTimeout(timers.get(id));
    timers.delete(id);
    void editCard(biz, o, "⚠️ Ko'tardi, lekin AI band edi (boshqa qo'ng'iroqlar ketayotgan edi) — biroz keyin qayta reja tuzing");
    res.json({ ok: true });
  }));

  // Suhbat tugadi: natija qo'ng'iroq jurnaliga, mijoz kartasiga va egasiga. Avval holat (ikki parallel natija — bitta qo'ng'iroq yozuvi)
  app.post('/api/voice/outcall/:id/result', asAgent(async (req, res, biz) => {
    const p = ResultSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const o = outcalls.get(biz.id, String(req.params.id));
    const r = p.data;
    if (!o || !outcalls.move(biz.id, o.id, ['talking'], 'done', { result: r.summary, success: r.success })) return res.status(404).json({ error: 'Topshiriq yo\'q yoki tugagan' });
    clearTimeout(timers.get(o.id));
    timers.delete(o.id);
    const call = calls.create(biz.id, {
      phone: o.phone, name: o.name, startedAt: new Date(Date.now() - r.durationSec * 1000).toISOString(), durationSec: r.durationSec,
      outcome: `AI qo'ng'iroq qildi: ${r.summary}`.slice(0, 600), transcript: r.transcript, booked: null,
    });
    sql.run("UPDATE calls SET direction = 'out' WHERE business_id = ? AND id = ?", biz.id, call.id);
    try {
      const lead = o.leadId && leads.get(biz.id, o.leadId) ? { id: o.leadId } : leadForPhone(biz, o.phone, { name: o.name, source: "Qo'ng'iroq (AI qo'ng'iroq qildi)" });
      phoneCalls.setLead(biz.id, call.id, lead.id, o.name);
    } catch (e) {
      console.error("[ovoz] chiquvchi qo'ng'iroq kartaga bog'lanmadi:", (e as Error).message);
    }
    outcalls.setCall(biz.id, o.id, call.id);
    await editCard(biz, o, `${r.success ? '✅' : '⚠️'} Gaplashdi — natija pastda`);
    const name = o.name ?? o.phone;
    await notifyOwner(biz, `${r.success ? '✅' : '⚠️'} <b>${esc(name)}</b> bilan qo'ng'iroq (${Math.round(r.durationSec / 60 * 10) / 10} daq.)\nMaqsad: ${esc(o.goal)}\n\n<b>Natija:</b> ${esc(r.summary)}${transcriptHtml(r.transcript, name)}`).catch(() => null);
    res.json({ call: { id: call.id } });
  }));

  // Suhbat yozuvi (WAV, sip_live.py): panelda tinglanadi; AI o'zi qilgan qo'ng'iroq bo'lsa — egasiga Telegram'da ham
  // Kalit fayl o'qilishidan OLDIN tekshiriladi: kalitsiz so'rov 16 MB ni xotiraga yuklay olmasin
  const agentOnly = (req: Request, res: Response, next: () => void) => asAgent(() => next())(req, res);
  app.post('/api/voice/calls/:id/audio', agentOnly, express.raw({ type: () => true, limit: MAX_AUDIO }), asAgent(async (req, res, biz) => {
    const id = String(req.params.id);
    const body = req.body as unknown;
    if (!Buffer.isBuffer(body) || body.length < 44 || body.subarray(0, 4).toString('latin1') !== 'RIFF' || body.subarray(8, 12).toString('latin1') !== 'WAVE') {
      return res.status(400).json({ error: 'WAV fayl kerak' });
    }
    const c = phoneCalls.get(biz.id, id);
    if (!c) return res.status(404).json({ error: "Qo'ng'iroq yo'q" });
    if (c.recording) return res.status(409).json({ error: 'Yozuv allaqachon bor' });
    fs.mkdirSync(RECORDINGS_DIR, { recursive: true });
    const name = `${c.id}.wav`;
    fs.writeFileSync(path.join(RECORDINGS_DIR, name), body);
    // AI'ning o'z suhbati: matni allaqachon bor — MicroSIP yozuvlaridagidek qayta tahlil qilinmaydi (review o'zgarmaydi)
    sql.run('UPDATE calls SET recording = ? WHERE business_id = ? AND id = ?', name, biz.id, c.id);
    const o = outcalls.byCall(biz.id, c.id);
    if (o) await notifyOwnerFile(biz, path.join(RECORDINGS_DIR, name), `🎧 ${o.name ?? o.phone} bilan suhbat yozuvi`).catch(e => console.error('[ovoz] yozuv Telegram\'ga ketmadi:', (e as Error).message));
    res.json({ ok: true });
  }));
}
