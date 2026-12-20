/**
 * Ovozli agent uchun darvoza: tashqi agent (masalan Aisha) telefon suhbati paytida shu yo'llarni chaqiradi —
 * bo'sh vaqtni so'raydi, qabulga yozadi, suhbat tugagach uning matnini topshiradi. Qabulga yozish qoidalari yozishmadagi bilan bir xil (reception.ts).
 * Agent panel foydalanuvchisi emas: unga faqat shu yo'llarga yaraydigan alohida kalit beriladi (bazada xeshi turadi, panelda qayta yaratiladi).
 * Agentning gapiga ishonilmaydi: chegaralar server o'zi yozgan qabullardan sanaladi, javobda boshqa bemorlar haqida hech narsa chiqmaydi.
 */
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { knowledgeText } from '../brain/index';
import { CrmError, isUnknownOutcome } from '../crm/dentacrm';
import { normPhone } from '../crm/logic';
import { bookForCustomer, bookingLine, changeLine, changeVisit, checkBooking, checkChange, patientsByPhone, scheduleText, upcomingVisits } from '../crm/reception';
import { crmConnected } from '../crm/index';
import { businesses, calls, leads, voiceBookings, voiceKeys, type BusinessRow } from '../db';
import { env } from '../env';
import { notifyOwner } from '../inbox/core';
import { leadForPhone } from '../people';
import { openRequest, settleByBooking } from '../requests/index';
import { phoneCalls } from '../phone/store';
import { newVoiceKey, voiceKeyOwner } from './agentKey';
import { readInstallState, startRemoteInstall } from './phoneInstall';
import { mountOutcalls, setDialer } from './outcalls';
import { applyLine, canInstallPhone, checkLine, connectZadarma, dialOut, launchPhoneInstall, lineRouting, lineView, newAdminPassword, phoneAiOn, removeTrunk, routeNow, saveRouting, saveTrunk, transferNow } from './line';
import { adoptVoiceKey } from './serviceEnv';
import { LINE_CALL_WINDOW_MS, markLineCall } from './lineCalls';
import { ZadarmaError } from './zadarma';
import { HUMAN_RING_SEC } from './route';
import { accessBlocked, moduleAllowed } from '../hubAccess';

type Handler = (req: Request, res: Response) => unknown;
interface Deps {
  asBiz: (fn: (req: Request, res: Response, biz: BusinessRow) => unknown) => Handler;
  /** So'rov shu kompyuterning o'zidan (Hub va proksi orqali emas) — shu kompyuterda dastur ochish faqat shunda */
  fromThisPc: (req: Request) => boolean;
  bad: (res: Response, error: z.ZodError) => unknown;
}

const HOUR_MS = 3_600_000, DAY_MS = 24 * HOUR_MS;
/** Bitta telefon haftasiga shuncha marta yozila oladi; 10 daqiqada jami shuncha qabul; soatiga shuncha qo'ng'iroq saqlanadi; shundan ko'pi egasiga yozilmaydi */
const PER_PHONE_WEEK = 2, BURST = 6, CALLS_PER_HOUR = 120, NOTIFY_PER_HOUR = 20;
const UNAVAILABLE = "Bu vaqtga yozib bo'lmadi. Boshqa vaqt taklif qiling yoki administratorga uzating.";
const HANDOFF = "Bu so'rovni administrator hal qiladi — qo'ng'iroqni unga uzating.";
const LIMIT = "Hozir qabulga yozib bo'lmaydi — qo'ng'iroqni administratorga uzating.";
const UNKNOWN = "Jadval javob bermadi — qabul yozildimi yoki yo'qmi, hozir bilib bo'lmaydi. Boshqa vaqtga YOZMANG va qayta urinmang (ikki qabul bo'lib qoladi). " +
  "Mijozga ayting: «Yozuvni administrator tekshirib, sizga qo'ng'iroq qilib tasdiqlaydi». Administratorga so'rov allaqachon ochildi.";
/** Natijasi noma'lum yozuv bo'lgan raqamlar (biznes:telefon → vaqt): administrator tekshirguncha AI bu raqamga yozmaydi */
const unknownWrites = new Map<string, number>();

const ago = (ms: number) => new Date(Date.now() - ms).toISOString();

/**
 * AI telefonda kimning yordamchisi deb tanishadi: biznes (klinika) nomi; nom berilmagan yoki dasturning o'z nomi bo'lsa —
 * egasining ismi («Ulug'bekning AI yordamchisi»)
 */
export function assistantOf(biz: BusinessRow): string {
  const name = biz.profile.name.trim(), owner = biz.profile.ownerName.trim();
  // «Cerebro» — eski nom: eski bazalarda biznes nomi shunday qolgan bo'lishi mumkin
  const generic = !name || /^(cerebro|palantir|mening biznesim)$/i.test(name);
  return generic && owner ? owner : name || 'klinika';
}

function bizOf(req: Request): BusinessRow | null {
  const bizId = voiceKeyOwner(req.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
  const biz = bizId ? businesses.byId(bizId) : undefined;
  return biz?.active ? biz : null;
}

/** Uzun matn rad etilmaydi, qirqiladi: bitta uzun gap sababli butun qo'ng'iroq yo'qolmasin */
const cut = (max: number) => z.string().transform(s => s.trim().slice(0, max));
const need = (max: number) => cut(max).refine(s => s.length > 0, "bo'sh");
const BookSchema = z.object({ doctorId: need(60), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), time: z.string().regex(/^\d{2}:\d{2}$/), name: need(80), phone: need(24) });
const CallSchema = z.object({
  phone: need(24), name: cut(80).nullable().optional(), startedAt: z.iso.datetime({ offset: true }).optional(), durationSec: z.number().min(0).transform(n => Math.min(7200, Math.round(n))),
  outcome: need(120), booked: cut(120).nullable().optional(),
  transcript: z.array(z.object({ who: z.enum(['ai', 'caller']), text: cut(600) })).max(2000).transform(list => list.filter(l => l.text).slice(0, 200)),
});
const RequestSchema = z.object({
  // Raqam yashirin va bemor raqam qoldirmagan — bo'sh (so'rov baribir «So'rovlar»ga tushadi, F12)
  phone: cut(24).nullable().optional(), name: cut(80).nullable().optional(), kind: z.enum(['callback', 'booking', 'change', 'complaint', 'other']).default('callback'),
  summary: need(400), when: cut(120).nullable().optional(), dueAt: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).nullable().optional(),
});
const VisitSchema = z.object({
  phone: need(24), appointmentId: need(60), kind: z.enum(['move', 'cancel']),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});
/** Bitta raqam bir kunda shuncha marta qabulini o'zgartira oladi (telefonda — yozishmadagi bilan bir xil chegara) */
const CHANGES_PER_PHONE_DAY = 2;
const phoneChanges = new Map<string, number[]>();
const NOT_HIS = "Bu qabul shu raqamdagi bemorniki emas — administratorga uzating.";
const CANT_CHANGE = "Bu o'zgarishni qilib bo'lmadi. Boshqa vaqt taklif qiling yoki administratorga uzating.";
/** Agent soatiga shuncha so'rov ochadi (adashgan agent qabulxonani to'ldirmasin) */
const REQUESTS_PER_HOUR = 30;
const agentRequests = new Map<string, number[]>();
const MISSED_AI = "AI qo'ng'iroqqa javob bera olmadi (xizmat ishlamadi yoki hamma liniya band), administrator ham ko'tarmadi. Qayta qo'ng'iroq qiling";
const MissedSchema = z.object({ phone: z.string().trim().regex(/^\+?\d{7,15}$/, 'raqam: 7–15 ta raqam') });
/** Administrator ko'targan qo'ng'iroq: raqam va suhbat soniyalari (Asterisk ANSWEREDTIME; bo'sh bo'lsa — 0) */
const AnsweredSchema = MissedSchema.extend({ sec: z.coerce.number().int().min(0).optional().catch(0) });
const esc = (s: string) => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]!));

const HHMM = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
/** Asterisk sozlamasiga tushadi: faqat xavfsiz belgilar (qator uzilishi, izoh va bo'lim belgisi o'tmaydi) */
const SipText = z.string().trim().regex(/^[^\s;[\]]*$/, "bo'shliq va ; [ ] belgilari bo'lmasin");
const TrunkSchema = z.object({
  host: SipText.min(3).max(120).regex(/^[A-Za-z0-9.-]+$/, 'server manzili: sip.uztelecom.uz yoki IP'),
  port: z.number().int().min(1).max(65_535).default(5060),
  login: SipText.min(1).max(64),
  number: z.string().trim().max(20).regex(/^\+?\d*$/, 'raqam: faqat raqamlar'),
  /** Bo'sh — eski parol qoladi */
  password: SipText.max(128).optional(),
  /** ip — parolsiz: operator klinikaning IP manzilini biladi (Uztelecom ajratilgan IP bilan) */
  auth: z.enum(['password', 'ip']).default('password'),
  /** skyline — server va portni dastur o'zi qo'yadi; login — raqam (SkyLine alohida login bergan bo'lsa — o'sha) */
  operator: z.enum(['uztelecom', 'skyline', 'other']).default('other'),
});
/** Zadarma kabineti → Sozlamalar → API: Key va Secret (harf-raqam) */
const ZadarmaSchema = z.object({
  key: z.string().trim().regex(/^[A-Za-z0-9]{10,64}$/, "Zadarma Key: harf va raqamlar"),
  secret: z.string().trim().regex(/^[A-Za-z0-9]{10,64}$/, "Zadarma Secret: harf va raqamlar"),
  /** Bir nechta raqam bo'lsa — qaysi biri; bo'sh — O'zbekiston raqami o'zi tanlanadi */
  number: z.string().trim().max(20).regex(/^\+?\d*$/, 'raqam: faqat raqamlar').optional(),
});
const RoutingSchema = z.object({
  mode: z.enum(['ai', 'ai_transfer', 'day_admin', 'human']), ring: z.number().int().min(5).max(60),
  days: z.array(z.number().int().min(1).max(7)).max(7), from: HHMM, to: HHMM,
});

export function mountVoice(app: Express, { asBiz, bad, fromThisPc }: Deps): void {
  const asAgent = (fn: (req: Request, res: Response, biz: BusinessRow) => unknown): Handler => (req, res) => {
    const biz = bizOf(req);
    if (!biz) return res.status(401).json({ error: "Kalit noto'g'ri" });
    return fn(req, res, biz);
  };
  /** Qabulxonaga so'rov (agent, Asterisk yoki server o'zi ochadi); soatlik chegaradan oshsa — null */
  const agentRequest = async (biz: BusinessRow, r: z.input<typeof RequestSchema>) => {
    const recent = (agentRequests.get(biz.id) ?? []).filter(t => t > Date.now() - HOUR_MS);
    if (recent.length >= REQUESTS_PER_HOUR) return null;
    agentRequests.set(biz.id, [...recent, Date.now()]);
    const given = r.phone?.trim() ?? '';
    // Yashirin raqam: mijoz kartasi ochilmaydi (raqamsiz karta — kim ekani noma'lum), so'rov esa yo'qolmaydi — izoh bilan (F12)
    if (!given) {
      const summary = `${r.summary} (raqam yashirin, bemor raqam qoldirmadi — suhbatni Qo'ng'iroqlar jurnalida tinglang)`;
      return (await openRequest(biz, null, { kind: r.kind ?? 'callback', phone: null, name: r.name || null, summary, whenText: r.when || null, dueAt: r.dueAt || null, source: 'voice' })).request;
    }
    const phone = normPhone(given) || given;
    const lead = leadForPhone(biz, phone, { name: r.name || null, source: "Qo'ng'iroq (ovozli agent)" });
    const { request } = await openRequest(biz, lead.id, { kind: r.kind ?? 'callback', phone, name: r.name || null, summary: r.summary, whenText: r.when || null, dueAt: r.dueAt || null, source: 'voice' });
    return request;
  };
  /**
   * DentaCRM yozuvga javob bermadi — qabul yozildimi, noma'lum. AI boshqa vaqtga qayta yozsa, bemorda ikki qabul bo'lib qolardi:
   * shu raqamga bir soat yozish/o'zgartirish to'xtatiladi, administratorga «CRM'da tekshiring» so'rovi darhol ochiladi
   */
  const unknownOutcome = async (biz: BusinessRow, res: Response, phone: string, name: string | null, what: string) => {
    unknownWrites.set(`${biz.id}:${phone}`, Date.now());
    await agentRequest(biz, { phone, name, kind: 'change', summary: `Telefonda ${what}, lekin DentaCRM javob bermadi — bo'ldimi, noma'lum. CRM'da tekshiring va bemorga qo'ng'iroq qilib tasdiqlang` })
      .catch(e => console.error("[ovoz] noma'lum yozuv uchun so'rov ochilmadi:", (e as Error).message));
    return res.status(409).json({ error: UNKNOWN, code: 'unknown' });
  };
  /**
   * Telefonda yozilgan qabul mijoz kartasiga: karta DentaCRM bemoriga bog'lanadi, «yozildi» bosqichiga o'tadi va qabul kutayotgan
   * so'rovlari (qayta qo'ng'iroq, yozilish) o'zi yopiladi — yozishmadagi bilan bir xil (F8). Xato qabulni buzmaydi
   */
  const linkPhoneBooking = (biz: BusinessRow, phone: string, name: string, patientId: string) => {
    try {
      const lead = leadForPhone(biz, phone, { name, source: "Qo'ng'iroq (ovozli agent)" });
      if (!leads.get(biz.id, lead.id)?.patientId) leads.setPatient(biz.id, lead.id, patientId);
      leads.update(biz.id, lead.id, { stage: 'won' });
      void settleByBooking(biz, lead.id, 'Qabulga yozildi (telefonda)').catch(e => console.error("[ovoz] so'rov yopilmadi:", (e as Error).message));
    } catch (e) {
      console.error('[ovoz] qabul kartaga bog\'lanmadi:', (e as Error).message);
    }
  };
  const waitingCheck =(biz: BusinessRow, phone: string) => Date.now() - (unknownWrites.get(`${biz.id}:${phone}`) ?? 0) < HOUR_MS;

  // AI chiquvchi qo'ng'iroq: maqsad, natija, yozuv (outcalls.ts); terish — Asterisk orqali
  setDialer(dialOut);
  mountOutcalls(app, { asAgent, bad, who: assistantOf });

  // Panel: qo'ng'iroqlar ro'yxati va agent kaliti
  app.get('/api/calls', asBiz((_req, res, biz) => res.json({ calls: calls.recent(biz.id) })));
  app.get('/api/voice/key', asBiz((_req, res, biz) => res.json({ exists: !!voiceKeys.hash(biz.id) })));
  app.post('/api/voice/key', asBiz((_req, res, biz) => {
    const key = newVoiceKey(biz.id);
    adoptVoiceKey(biz.id, key);
    res.json({ key });
  }));

  // Agent: bo'sh vaqtlar (model o'qiydigan matn)
  // Asterisk har kiruvchi qo'ng'iroqda so'raydi (extensions.conf, [kiruvchi]): «admin:20» — avval administrator telefoni, yoki «ai»
  // Raqam ham keladi (T7): administrator telefoni MicroSIP bo'lsa, uning yozuvi shu qo'ng'iroq bilan solishtiriladi (lineCalls.ts)
  app.get('/api/voice/route', asAgent((req, res, biz) => {
    const phone = MissedSchema.safeParse(req.query);
    if (phone.success) markLineCall(biz.id, phone.data.phone);
    // «Faqat administrator» rejimi — AI qo'ng'iroq olmaydi: «human:45» (A3, B1). Sotuvchi to'xtatgan yoki tarifda telefon AI yo'q bo'lsa ham (hubAccess.ts)
    res.type('text/plain').send(accessBlocked() || !moduleAllowed('telefon') ? `human:${HUMAN_RING_SEC}` : routeNow(lineRouting(biz.id), new Date()));
  }));
  // AI qabulxona (sip_live.py): hozir administratorga o'tkaza oladimi — ish vaqtida «ai_transfer» rejimida necha soniya jiringlashi, bo'lmasa null
  app.get('/api/voice/handoff', asAgent((_req, res, biz) => { res.json({ ring: transferNow(lineRouting(biz.id), new Date()) }); }));

  // ─── Panel: telefon liniyasi (Sozlamalar → Telefon liniyasi) ───
  app.get('/api/phone/line', asBiz(async (_req, res, biz) => { res.json({ line: await lineView(biz) }); }));
  // Sozlama saqlandi, lekin Asterisk'ka o'rnatib bo'lmadi (WSL yo'q, Asterisk to'xtagan) — egasi sababini ko'radi
  const applied = async (res: Response, biz: BusinessRow) => {
    let warning: string | null = null;
    try { await applyLine(); } catch (e) { warning = (e as Error).message; }
    res.json({ line: await lineView(biz), warning });
  };
  app.put('/api/phone/line/trunk', asBiz(async (req, res, biz) => {
    const p = TrunkSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const { password, auth, operator, ...trunk } = p.data;
    try { saveTrunk(biz, trunk, password || null, auth, operator); } catch (e) { return res.status(400).json({ error: (e as Error).message }); }
    await applied(res, biz);
  }));
  // «Raqamni uzish»: shahar raqami olib tashlanadi (administrator telefoni va yo'naltirish qoladi)
  app.delete('/api/phone/line/trunk', asBiz(async (_req, res, biz) => {
    try { removeTrunk(biz); } catch (e) { return res.status(400).json({ error: (e as Error).message }); }
    await applied(res, biz);
  }));
  // Zadarma: faqat API kalitlari — raqam, SIP va yo'naltirishni dastur o'zi sozlaydi
  app.post('/api/phone/line/zadarma', asBiz(async (req, res, biz) => {
    const p = ZadarmaSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    try {
      const z = await connectZadarma(biz, { key: p.data.key, secret: p.data.secret }, p.data.number || null);
      let warning: string | null = null;
      try { await applyLine(); } catch (e) { warning = (e as Error).message; }
      res.json({ line: await lineView(biz), warning, zadarma: { number: z.number, balance: z.balance, currency: z.currency, channels: z.channels } });
    } catch (e) {
      res.status(e instanceof ZadarmaError ? 400 : 500).json({ error: (e as Error).message });
    }
  }));
  // «Tekshirish»: Asterisk operatorga hozir qayta murojaat qiladi — raqam ulandimi, ulanmasa nega
  app.post('/api/phone/line/check', asBiz(async (_req, res, biz) => { res.json({ line: await checkLine(biz) }); }));
  // C1: exe telefon xizmatini o'rnatmaydi — o'rnatuvchi ustadan yoki Sozlamalardan bosadi. Shu kompyuterdan — o'rnatish oynasi ekranda
  // (administrator so'rovi bilan). Hub orqali ochilgan panel yoki boshqa kompyuterdan — ekranda hech narsa ochilmaydi: o'rnatish paytida
  // yaratilgan Windows vazifasi bilan, so'rovsiz (phoneInstall.ts); vazifa yo'q bo'lsa — nima qilish kerakligi aytiladi
  app.post('/api/phone/install', asBiz(async (req, res) => {
    // Ikki o'rnatgich bitta WSL ustida bir vaqtda ishlamasin (masofadagisi ketayotganda klinikada tugma bosildi va aksincha)
    if (readInstallState()?.phase === 'running') return res.status(409).json({ error: "Telefon xizmati hozir o'rnatilyapti — tugashini kuting" });
    if (!fromThisPc(req)) {
      const refused = await startRemoteInstall();
      if (refused) return res.status(409).json({ error: refused });
      return res.json({ started: true, remote: true });
    }
    if (!canInstallPhone()) return res.status(409).json({ error: "Bu kompyuterda telefon xizmatini o'rnatib bo'lmaydi (faqat Windows klinika kompyuterida)" });
    launchPhoneInstall();
    res.json({ started: true });
  }));
  app.put('/api/phone/line/routing', asBiz(async (req, res, biz) => {
    const p = RoutingSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    saveRouting(biz, p.data);
    res.json({ line: await lineView(biz, false) });
  }));
  app.post('/api/phone/line/admin', asBiz(async (_req, res, biz) => {
    newAdminPassword(biz);
    await applied(res, biz);
  }));

  app.get('/api/voice/slots', asAgent(async (_req, res, biz) => {
    // Qabulxona jamoadan olib tashlangan: telefondagi AI qabul yozmaydi — odamga o'tkazadi (so'rov va qo'ng'iroq yozuvi qoladi)
    if (!phoneAiOn(biz.id)) return res.status(409).json({ error: HANDOFF, code: 'handoff' });
    const schedule = await scheduleText(biz.id);
    if (!schedule) return res.status(409).json({ error: HANDOFF, code: 'handoff' });
    res.json({ schedule });
  }));

  // Agent: qabulga yozish
  // Agent: biznes haqida mijozga aytsa bo'ladigan bilim (narxlar, manzil, egasi tasdiqlagan javoblar)
  app.get('/api/voice/knowledge', asAgent((_req, res, biz) => res.json({ knowledge: knowledgeText(biz), who: assistantOf(biz) })));

  app.post('/api/voice/book', asAgent(async (req, res, biz) => {
    const p = BookSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    if (!phoneAiOn(biz.id)) return res.status(409).json({ error: HANDOFF, code: 'handoff' });
    const phone = normPhone(p.data.phone);
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    const over = voiceBookings.since(biz.id, midnight.toISOString()) >= env.voiceDailyBookings || voiceBookings.since(biz.id, ago(600_000)) >= BURST
      || voiceBookings.since(biz.id, ago(7 * DAY_MS), phone) >= PER_PHONE_WEEK;
    if (over) return res.status(429).json({ error: LIMIT, code: 'limit' });
    if (waitingCheck(biz, phone)) return res.status(409).json({ error: UNKNOWN, code: 'unknown' });
    const ask = { ...p.data, doctorName: '' };
    let line = bookingLine(ask);
    try {
      const ready = await checkBooking(biz, ask);
      // Sabab agentga aytilmaydi: unda boshqa bemorning ismi yoki shifokorning shaxsiy izohi bo'lishi mumkin
      if ('problem' in ready) return res.status(409).json({ error: UNAVAILABLE, code: 'unavailable' });
      // Telefon boshqa ism bilan bazada bo'lsa — begona kartaga yozib qo'ymaslik uchun odam hal qiladi
      if (ready.others.length) return res.status(409).json({ error: HANDOFF, code: 'handoff' });
      line = bookingLine({ ...ask, doctorName: ready.doctorName });
      const patientId = await bookForCustomer(biz, ask);
      voiceBookings.add(biz.id, phone);
      linkPhoneBooking(biz, phone, p.data.name, patientId);
      res.json({ booked: line });
    } catch (e) {
      if (isUnknownOutcome(e)) {
        voiceBookings.add(biz.id, phone);   // yozilgan bo'lishi mumkin — chegaralarda hisobga kiradi
        return unknownOutcome(biz, res, phone, p.data.name, `qabulga yozilayotgan edi (${line})`);
      }
      if (e instanceof CrmError) return res.status(409).json({ error: UNAVAILABLE, code: 'unavailable' });
      throw e;
    }
  }));

  // Agent: qo'ng'iroq qilgan raqam kimniki — shu raqamdagi bemor(lar) va ularning yaqin qabullari (faqat shu raqamniki).
  // AI bu bilan bemorni taniydi; qabul haqida gapirishdan oldin ismini so'rab tasdiqlatadi (reception.py)
  app.get('/api/voice/caller', asAgent(async (req, res, biz) => {
    const phone = normPhone(String(req.query.phone ?? ''));
    if (!phone || !phoneAiOn(biz.id) || !crmConnected(biz.id)) return res.json({ patients: [] });
    try {
      const found = await patientsByPhone(biz.id, phone);
      const patients = await Promise.all(found.map(async p => ({
        name: `${p.firstName} ${p.lastName}`.trim(),
        visits: (await upcomingVisits(biz.id, p.id)).slice(0, 3).map(v => ({ id: v.id, date: v.date, time: v.time, doctor: v.doctorName, confirmed: v.status === 'Confirmed' })),
      })));
      res.json({ patients });
    } catch (e) {
      if (e instanceof CrmError) return res.json({ patients: [] });
      throw e;
    }
  }));

  // Agent: qo'ng'iroq qilgan bemor o'z qabulini ko'chiradi yoki bekor qiladi. Qabul shu raqamdagi bemorniki ekani server tomonda tekshiriladi
  app.post('/api/voice/visit', asAgent(async (req, res, biz) => {
    const p = VisitSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    if (!phoneAiOn(biz.id)) return res.status(409).json({ error: HANDOFF, code: 'handoff' });
    const phone = normPhone(p.data.phone);
    const recent = (phoneChanges.get(`${biz.id}:${phone}`) ?? []).filter(t => t > Date.now() - DAY_MS);
    if (!phone || recent.length >= CHANGES_PER_PHONE_DAY) return res.status(429).json({ error: LIMIT, code: 'limit' });
    if (waitingCheck(biz, phone)) return res.status(409).json({ error: UNKNOWN, code: 'unknown' });
    let change: Awaited<ReturnType<typeof checkChange>> | null = null;
    try {
      let ownerId: string | null = null;
      for (const patient of await patientsByPhone(biz.id, phone)) {
        if ((await upcomingVisits(biz.id, patient.id)).some(v => v.id === p.data.appointmentId)) { ownerId = patient.id; break; }
      }
      if (!ownerId) return res.status(409).json({ error: NOT_HIS, code: 'handoff' });
      const ready = change = await checkChange(biz, ownerId, { kind: p.data.kind, appointmentId: p.data.appointmentId, date: p.data.date, time: p.data.time });
      // Sabab agentga aytilmaydi: «band» xabarida boshqa bemorning ismi bo'lishi mumkin
      if ('problem' in ready) return res.status(409).json({ error: CANT_CHANGE, code: 'unavailable' });
      await changeVisit(biz, ownerId, ready.change);
      phoneChanges.set(`${biz.id}:${phone}`, [...recent, Date.now()]);
      res.json({ changed: changeLine(ready.change) });
    } catch (e) {
      if (isUnknownOutcome(e)) {
        phoneChanges.set(`${biz.id}:${phone}`, [...recent, Date.now()]);
        const what = change && !('problem' in change) ? changeLine(change.change) : `qabul ${p.data.appointmentId}`;
        return unknownOutcome(biz, res, phone, null, `qabul o'zgartirilayotgan edi (${what})`);
      }
      if (e instanceof CrmError) return res.status(409).json({ error: CANT_CHANGE, code: 'unavailable' });
      throw e;
    }
  }));

  const TOO_MANY = { error: "Juda ko'p so'rov — keyinroq", code: 'limit' };

  // Agent: qo'ng'iroq qiluvchi odam bilan gaplashishni so'radi (qayta qo'ng'iroq, surish, shikoyat) — qabulxonaga so'rov
  app.post('/api/voice/requests', asAgent(async (req, res, biz) => {
    const p = RequestSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const request = await agentRequest(biz, p.data);
    if (!request) return res.status(429).json(TOO_MANY);
    res.json({ request: { id: request.id } });
  }));

  // Asterisk (extensions.conf, [yordam]): AI qo'ng'iroqni ko'tara olmadi (xizmat ishlamadi, liniyalar band) va administrator ham
  // ko'tarmadi — «qayta qo'ng'iroq qiling» so'rovi. Asterisk JSON yubora olmaydi: raqam manzilda (?phone=…)
  app.post('/api/voice/missed', asAgent(async (req, res, biz) => {
    const p = MissedSchema.safeParse(req.query);
    if (!p.success) return bad(res, p.error);
    const request = await agentRequest(biz, { phone: p.data.phone, kind: 'callback', summary: MISSED_AI });
    if (!request) return res.status(429).json(TOO_MANY);
    res.json({ request: { id: request.id } });
  }));

  // Asterisk (extensions.conf, [kiruvchi] h): administrator telefoni o'zi ko'tarib gaplashdi — qo'ng'iroq jurnalga va mijoz kartasiga
  // (avval iz qolmasdi, F12). Suhbat yozilmaydi (administrator va bemor orasida) — faqat kim, qachon, qancha. Raqam va vaqt — manzilda
  app.post('/api/voice/answered', asAgent(async (req, res, biz) => {
    const p = AnsweredSchema.safeParse(req.query);
    if (!p.success) return bad(res, p.error);
    if (calls.savedSince(biz.id, ago(HOUR_MS)) >= CALLS_PER_HOUR) return res.status(429).json({ error: "Juda ko'p qo'ng'iroq — keyinroq yuboring", code: 'limit' });
    const sec = Math.min(7200, p.data.sec ?? 0);
    // Administrator MicroSIP'da ko'targan (u Asterisk'ning administrator telefoni): yozuv bilan qatori MicroSIP'da bor — ikkinchisi ochilmaydi (T7)
    const twin = phoneCalls.microsipNear(biz.id, p.data.phone, Date.now() - sec * 1000, LINE_CALL_WINDOW_MS);
    if (twin) return res.json({ call: { id: twin.id }, duplicate: true });
    const call = calls.create(biz.id, {
      phone: p.data.phone, name: null, startedAt: new Date(Date.now() - sec * 1000).toISOString(), durationSec: sec,
      outcome: "Administrator ko'tardi — telefonda gaplashdi", transcript: [], booked: null,
    });
    const phone = normPhone(p.data.phone);
    if (phone) {
      try {
        const lead = leadForPhone(biz, phone, { name: null, source: "Qo'ng'iroq" });
        phoneCalls.setLead(biz.id, call.id, lead.id, null);
      } catch (e) {
        console.error("[ovoz] qo'ng'iroq kartaga bog'lanmadi:", (e as Error).message);
      }
    }
    res.json({ call: { id: call.id } });
  }));

  // Agent: tugagan qo'ng'iroq
  app.post('/api/voice/calls', asAgent(async (req, res, biz) => {
    const p = CallSchema.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const saved = calls.savedSince(biz.id, ago(HOUR_MS));
    if (saved >= CALLS_PER_HOUR) return res.status(429).json({ error: "Juda ko'p qo'ng'iroq — keyinroq yuboring", code: 'limit' });
    const c = p.data;
    // Agent aytgan vaqt oxirgi sutka ichida bo'lsagina olinadi (kelajakdagi sana ro'yxat boshini egallab olmasin)
    const at = c.startedAt ? Date.parse(c.startedAt) : NaN;
    const startedAt = at <= Date.now() && at >= Date.now() - DAY_MS ? new Date(at).toISOString() : new Date().toISOString();
    const call = calls.create(biz.id, { phone: c.phone, name: c.name || null, startedAt, durationSec: c.durationSec, outcome: c.outcome, transcript: c.transcript, booked: c.booked || null });
    // Suhbat mijoz kartasiga (F8): kartada «qo'ng'iroqlar» tarixida ko'rinadi. Yashirin raqam — kartasiz
    const phone = normPhone(c.phone);
    if (phone) {
      try {
        const lead = leadForPhone(biz, phone, { name: c.name || null, source: "Qo'ng'iroq (ovozli agent)" });
        phoneCalls.setLead(biz.id, call.id, lead.id, c.name || null);
      } catch (e) {
        console.error("[ovoz] qo'ng'iroq kartaga bog'lanmadi:", (e as Error).message);
      }
    }
    if (saved < NOTIFY_PER_HOUR) await notifyOwner(biz, `📞 <b>${esc(call.name ?? call.phone)}</b> — ${esc(call.outcome)}${call.booked ? `\n📅 ${esc(call.booked)}` : ''}`).catch(() => null);
    res.json({ call: { id: call.id } });
  }));
}
