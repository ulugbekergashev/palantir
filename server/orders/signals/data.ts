/**
 * Signal qoidalari o'qiydigan ma'lumot — shu kompyuterdagi bazadan (to'lov va qabul — DentaCRM'dan). Har topilgan narsa:
 *   key  — takror aytilmasligi uchun; line — egasiga (ism, raqam, xabar parchasi: yuborishda HTML'dan tozalanadi);
 *   fact — xodimga (AI): faqat kod yozgan so'zlar va id. Begona odamning ismi yoki xabari topshiriq matniga tushmaydi (u yerda buyruq bo'lib ko'rinardi).
 */
import type { EventSpec, LimitSpec, SilenceSpec } from '../../../src/types';
import { requestKind } from '../../../src/lib/requests';
import { prettyPhone } from '../../../src/lib/phone';
import { money } from '../../../src/lib/text';
import { addDays, iso } from '../../../src/lib/week';
import { CLOSING, CLOSING_AFTER_MS, countsBetween } from '../../analytics';
import { withCrm } from '../../crm/index';
import { methodLabel } from '../../crm/money';
import { daySummary } from '../../crm/logic';
import { datesBetween } from '../../crm/report';
import { inbox, leads, sql, type LeadRow } from '../../db';
import { isHold } from '../../inbox/hold';
import { LOOKBACK_MS, clock, periodStart, saysAny, usualOf, waitStart } from './logic';
import { span } from '../../../src/lib/orders';
import { CRM_METRICS } from './spec';

export interface Found { key: string; at: number; line: string; fact: string }

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
/** Bir mijozning ketma-ket xabarlari — bitta voqea; shundan uzoq jim turib yana yozsa — yangisi */
const SAME_TALK_MS = HOUR;
/** Bir raqamdan ketma-ket qo'ng'iroqlar — bitta voqea */
const SAME_CALLER_MS = 30 * MIN;
/** Ko'tarilmagan qo'ng'iroq bir necha soniyada qayta ochilishi mumkin (phone/journal.ts: kechikib kelgan «ko'tarildi») — shuncha kutiladi */
const MISSED_SETTLE_MS = MIN;
/** Ichki raqam (101) va «anonymous» — mijoz emas (phone/index.ts bilan bir xil) */
const MIN_PHONE_DIGITS = 7;
const SNIPPET = 120;
/** Javob kutayotganlarni qidirish: shundan eski yozishma «kutyapti» deb sanalmaydi */
const WAITING_DAYS = 14;
const THREAD = 60;

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();
const at = (v: unknown) => Date.parse(String(v));
const isoOf = (t: number) => new Date(t).toISOString();
const nameOf = (l: LeadRow | undefined, fallback = 'Mijoz'): string => l?.name || (l?.username ? `@${l.username}` : null) || (l?.phone ? prettyPhone(l.phone) : null) || fallback;
const CHANNEL: Record<string, string> = { bot: 'Telegram bot', telegram: 'Telegram', instagram: 'Instagram' };

/** Ketma-ketlikning boshlari: shu odamning oldingi yozuvidan gapMs dan uzoq o'tgan bo'lsa — yangi voqea */
function starts<T extends { who: string; at: number }>(rows: readonly T[], gapMs: number): T[] {
  const last = new Map<string, number>();
  return rows.filter(r => { const prev = last.get(r.who); last.set(r.who, r.at); return prev === undefined || r.at - prev > gapMs; });
}

// ─── Hodisa ───────────────────────────────────────────────────────────────────

const firstWords = (bizId: string, leadId: string): string | null => sql.one("SELECT text FROM inbox WHERE business_id = ? AND lead_id = ? AND direction = 'in' ORDER BY created_at, rowid LIMIT 1", r => sql.str(r.text), bizId, leadId) ?? null;
const newCustomers = (bizId: string, lo: number): Found[] =>
  // Qo'lda kiritilgani egasining o'zidan — yangilik emas; qo'ng'iroqdan ochilgan karta «manual» bo'lsa ham mijozning o'zi kelgan
  sql.many("SELECT id, source, created_at FROM leads WHERE business_id = ? AND created_at >= ? AND (channel <> 'manual' OR source = ?) ORDER BY created_at",
    r => ({ id: String(r.id), source: sql.str(r.source), at: at(r.created_at) }), bizId, isoOf(lo), "Qo'ng'iroq")
    .map(r => { const l = leads.get(bizId, r.id), said = firstWords(bizId, r.id); return { key: `c:${r.id}`, at: r.at, line: `${nameOf(l)}${r.source ? ` — ${r.source}` : ''}${said ? `: «${cut(oneLine(said), SNIPPET)}»` : ''}`, fact: `yangi mijoz, lead_id ${r.id}` }; });

function messages(bizId: string, lo: number, words: string[]): Found[] {
  const rows = sql.many("SELECT id, lead_id, channel, text, created_at FROM inbox WHERE business_id = ? AND direction = 'in' AND created_at >= ? ORDER BY created_at, rowid",
    r => ({ id: String(r.id), who: String(r.lead_id), channel: String(r.channel), text: String(r.text ?? ''), at: at(r.created_at) }), bizId, isoOf(lo - SAME_TALK_MS));
  return starts(rows.filter(r => saysAny(r.text, words)), SAME_TALK_MS).filter(r => r.at >= lo).map(r => ({
    key: `m:${r.id}`, at: r.at, line: `${nameOf(leads.get(bizId, r.who))} (${CHANNEL[r.channel] ?? r.channel}): «${cut(oneLine(r.text), SNIPPET)}»`,
    fact: `mijoz yozdi (${CHANNEL[r.channel] ?? 'yozishma'}), lead_id ${r.who}`,
  }));
}

function missedCalls(bizId: string, lo: number, now: number): Found[] {
  const rows = sql.many("SELECT id, phone, phone_key, lead_id, started_at, ended_at FROM calls WHERE business_id = ? AND direction = 'in' AND status = 'missed' AND started_at >= ? ORDER BY started_at",
    r => ({ id: String(r.id), phone: String(r.phone), who: sql.str(r.phone_key) ?? String(r.phone), leadId: sql.str(r.lead_id), at: at(r.started_at), ended: r.ended_at ? at(r.ended_at) : at(r.started_at) }), bizId, isoOf(lo - SAME_CALLER_MS));
  return starts(rows.filter(r => r.phone.replace(/\D/g, '').length >= MIN_PHONE_DIGITS && now - r.ended >= MISSED_SETTLE_MS), SAME_CALLER_MS).filter(r => r.at >= lo).map(r => {
    const l = r.leadId ? leads.get(bizId, r.leadId) : undefined, phone = prettyPhone(r.phone);
    return { key: `p:${r.id}`, at: r.at, line: l?.name ? `${l.name} — ${phone}` : phone, fact: `o'tkazib yuborilgan qo'ng'iroq${r.leadId ? `, lead_id ${r.leadId}` : ''}` };
  });
}

const newRequests = (bizId: string, lo: number, kind: EventSpec['requestKind']): Found[] =>
  // Egasi, panel va xodimlar (qoida ham) ochgan so'rov hodisa emas — aks holda qoida o'zi ochgan so'roviga javoban yana ishlardi
  sql.many("SELECT id, lead_id, kind, name, phone, summary, created_at FROM requests WHERE business_id = ? AND created_at >= ? AND source NOT IN ('owner', 'panel') ORDER BY created_at",
    r => ({ id: String(r.id), leadId: sql.str(r.lead_id), kind: String(r.kind), name: sql.str(r.name), phone: sql.str(r.phone), summary: String(r.summary), at: at(r.created_at) }), bizId, isoOf(lo))
    .filter(r => !kind || r.kind === kind)
    .map(r => {
      const l = r.leadId ? leads.get(bizId, r.leadId) : undefined, phone = r.phone ?? l?.phone;
      return { key: `r:${r.id}`, at: r.at, line: `${requestKind(r.kind)}: ${l ? nameOf(l) : r.name ?? 'Mijoz'}${phone ? ` — ${prettyPhone(phone)}` : ''}. ${cut(oneLine(r.summary), SNIPPET)}`, fact: `yangi so'rov (${requestKind(r.kind)}), request_id ${r.id}${r.leadId ? `, lead_id ${r.leadId}` : ''}` };
    });

function bookings(bizId: string, lo: number): Found[] {
  const written = sql.many('SELECT lead_id, booked_at FROM replies WHERE business_id = ? AND booked_at >= ?', r => ({ leadId: sql.str(r.lead_id), phone: null as string | null, at: at(r.booked_at) }), bizId, isoOf(lo));
  const spoken = sql.many(`SELECT lead_id, phone, started_at FROM calls WHERE business_id = ? AND started_at >= ? AND (booked IS NOT NULL OR analysis LIKE '%"outcome":"booked"%')`,
    r => ({ leadId: sql.str(r.lead_id), phone: String(r.phone), at: at(r.started_at) }), bizId, isoOf(lo));
  return [...written, ...spoken].sort((a, b) => a.at - b.at).map(r => {
    const l = r.leadId ? leads.get(bizId, r.leadId) : undefined;
    // Bir odam yozishmada ham, qo'ng'iroqda ham yozilgan bo'lsa — shu kun uchun bitta
    return { key: `b:${r.leadId ?? r.phone}:${iso(new Date(r.at))}`, at: r.at, line: nameOf(l, r.phone ? prettyPhone(r.phone) : 'Mijoz'), fact: `qabulga yozildi${r.leadId ? `, lead_id ${r.leadId}` : ''}` };
  });
}

/** CRM to'lovlari vaqtsiz (faqat sana) — shuning uchun «yangi»ligi kalitdan bilinadi: birinchi o'qishda borlari jim belgilab qo'yiladi */
async function payments(bizId: string, sinceDay: number, now: number, minAmount: number): Promise<Found[]> {
  const days = datesBetween(iso(new Date(Math.max(sinceDay, now - LOOKBACK_MS))), iso(new Date(now)));
  const out: Found[] = [];
  for (const date of days) {
    const list = await withCrm(bizId, crm => crm.transactions(date));
    // Balansdan yechilgan pul yangi tushum emas (crm/logic.ts bilan bir xil)
    for (const t of list) if (t.status === 'Paid' && t.type !== 'Balance' && t.amount > 0 && t.amount >= minAmount) {
      out.push({ key: `t:${t.id}`, at: date === iso(new Date(now)) ? now : new Date(`${date}T12:00:00`).getTime(), line: `${money(t.amount)} so'm (${methodLabel(oneLine(t.type))}) — ${[oneLine(t.patientName) || 'mijoz', cut(oneLine(t.service ?? ''), 60), t.doctorName && `shifokor ${oneLine(t.doctorName)}`].filter(Boolean).join(', ')}`, fact: `to'lov ${money(t.amount)} so'm` });
    }
  }
  return out;
}

/** since — qoida yoqilgan payt; undan oldingisi va LOOKBACK'dan eskisi aytilmaydi */
export async function happened(bizId: string, s: EventSpec, since: number, now: number): Promise<Found[]> {
  const lo = Math.max(since, now - LOOKBACK_MS);
  if (s.on === 'new_customer') return newCustomers(bizId, lo);
  if (s.on === 'message') return messages(bizId, lo, s.words);
  if (s.on === 'missed_call') return missedCalls(bizId, lo, now);
  if (s.on === 'request') return newRequests(bizId, lo, s.requestKind);
  if (s.on === 'booking') return bookings(bizId, lo);
  return payments(bizId, since, now, s.minAmount);
}

// ─── Javob kutayotganlar ──────────────────────────────────────────────────────

interface Waiting { lead: LeadRow; at: number; episode: string; text: string }
/** Oxirgi haqiqiy javobimizdan keyin birinchi yozgan xabari («rahmat», «ok» — javob kutmaydi; «yetkazildi ✅» — javob emas) */
export function waitingReplies(bizId: string, fromMs: number): Waiting[] {
  const ids = sql.many("SELECT DISTINCT lead_id FROM inbox WHERE business_id = ? AND direction = 'in' AND created_at >= ?", r => String(r.lead_id), bizId, isoOf(fromMs));
  return ids.flatMap((id): Waiting[] => {
    const lead = leads.get(bizId, id);
    if (!lead) return [];
    const thread = inbox.thread(bizId, id, THREAD).filter(m => !isHold(m));
    const outAt = thread.map(m => m.direction).lastIndexOf('out'), reply = thread[outAt];
    const first = thread.slice(outAt + 1).find(m => !(reply && CLOSING.test(m.text.trim()) && at(m.createdAt) - at(reply.createdAt) <= CLOSING_AFTER_MS));
    return first ? [{ lead, at: at(first.createdAt), episode: `${id}:${reply?.id ?? '-'}`, text: first.text }] : [];
  }).sort((a, b) => a.at - b.at);
}

// ─── Bitta narsa — bitta satr (jimlik xabarida ham, «hozir N ta» ro'yxatida ham) ───

/** line — egasiga, fact — xodimga (begona matnsiz) */
export type Listed = Pick<Found, 'line' | 'fact'>;
const agoOf = (t: number, now: number) => span((now - t) / MIN);
const waitingItem = (w: Waiting, now: number): Listed => ({ line: `${nameOf(w.lead)} — ${agoOf(w.at, now)}: «${cut(oneLine(w.text), SNIPPET)}»`, fact: `${agoOf(w.at, now)} javobsiz, lead_id ${w.lead.id}` });

interface OpenRequest { id: string; leadId: string | null; kind: string; name: string | null; phone: string | null; summary: string; at: number }
const openRequests = (bizId: string): OpenRequest[] => sql.many("SELECT id, lead_id, kind, name, phone, summary, created_at, due_at FROM requests WHERE business_id = ? AND status = 'open' ORDER BY created_at",
  r => ({ id: String(r.id), leadId: sql.str(r.lead_id), kind: String(r.kind), name: sql.str(r.name), phone: sql.str(r.phone), summary: String(r.summary), at: Math.max(at(r.created_at), r.due_at ? at(r.due_at) : 0) }), bizId);
function requestItem(bizId: string, r: OpenRequest, now: number): Listed {
  const l = r.leadId ? leads.get(bizId, r.leadId) : undefined, phone = r.phone ?? l?.phone;
  // Keyinga belgilangan so'rovning vaqti hali kelmagan bo'lsa — qancha kutgani yo'q
  const waited = r.at < now ? ` — ${agoOf(r.at, now)}` : '';
  return { line: `${requestKind(r.kind)}: ${l ? nameOf(l) : r.name ?? 'Mijoz'}${phone ? ` — ${prettyPhone(phone)}` : ''}${waited}. ${cut(oneLine(r.summary), SNIPPET)}`, fact: `so'rov${waited ? `${waited.slice(2)} yopilmagan` : ' ochiq'} (${requestKind(r.kind)}), request_id ${r.id}` };
}

interface DueTask { id: string; title: string; due: string; at: number }
const dueTasks = (bizId: string): DueTask[] => sql.many("SELECT id, title, due_at FROM tasks WHERE business_id = ? AND status = 'open' AND due_at IS NOT NULL ORDER BY due_at", r => ({ id: String(r.id), title: String(r.title), due: String(r.due_at), at: at(r.due_at) }), bizId);
const taskItem = (t: DueTask, now: number): Listed => ({ line: `${cut(oneLine(t.title), SNIPPET)} — muddati ${clock(t.at, now)}`, fact: `vazifa muddati ${agoOf(t.at, now)} oldin o'tgan, task_id ${t.id}` });

// ─── Jimlik ───────────────────────────────────────────────────────────────────

/** Oxirgi murojaat (xabar yoki kiruvchi qo'ng'iroq) */
export function lastInquiry(bizId: string): number | null {
  const m = sql.one("SELECT MAX(created_at) AS t FROM inbox WHERE business_id = ? AND direction = 'in'", r => sql.str(r.t), bizId);
  const c = sql.one("SELECT MAX(started_at) AS t FROM calls WHERE business_id = ? AND (source = 'voice' OR direction = 'in')", r => sql.str(r.t), bizId);
  const both = [m, c].filter((x): x is string => !!x).map(Date.parse);
  return both.length ? Math.max(...both) : null;
}

/** opened — oraliq ochilgan payt; windowMin — uzunligi (kutish shundan sanaladi: logic.ts waitStart) */
export function silent(bizId: string, s: SilenceSpec, since: number, now: number, opened: number, windowMin: number): Found[] {
  const wait = s.minutes * MIN;
  if (s.of === 'inquiries') {
    const last = lastInquiry(bizId), from = waitStart(Math.max(last ?? 0, since), opened, s.minutes, windowMin);
    if (now - from < wait) return [];
    const short = s.minutes < windowMin, line = `${span((now - from) / MIN)} davomida yangi murojaat yo'q${last ? ` (oxirgisi: ${clock(last, now)})` : ''}`;
    return [{ key: `i:${last ?? 0}${short ? `:${iso(new Date(now))}` : ''}`, at: now, line, fact: line }];
  }
  // Qoida yoqilganda allaqachon kutib turganlar ham aytiladi, lekin faqat oxirgi bir kunda chegaradan o'tganlari — eski yozuvlar yog'ilmasin
  const lo = Math.max(since - DAY, now - LOOKBACK_MS) - wait;
  const late = (t: number) => t >= lo && now - waitStart(t, opened, s.minutes, windowMin) >= wait;
  const ago = (t: number) => agoOf(t, now);
  if (s.of === 'reply') {
    return waitingReplies(bizId, lo).filter(w => late(w.at)).map(w => ({ key: `w:${w.episode}`, at: w.at, ...waitingItem(w, now) }));
  }
  if (s.of === 'request') return openRequests(bizId).filter(r => late(r.at)).map(r => ({ key: `q:${r.id}`, at: r.at, ...requestItem(bizId, r, now) }));
  if (s.of === 'task') return dueTasks(bizId).filter(t => late(t.at)).map(t => ({ key: `k:${t.id}:${t.due}`, at: t.at, ...taskItem(t, now) }));
  // Mijoz jim: oxirgi gap bizniki, u javob bermagan (kelishilgan va yo'qotilgan mijozlar emas)
  return sql.many('SELECT lead_id, MAX(created_at) AS t FROM inbox WHERE business_id = ? GROUP BY lead_id HAVING t >= ? AND t <= ? ORDER BY t', r => String(r.lead_id), bizId, isoOf(lo), isoOf(now - wait)).flatMap((id): Found[] => {
    const l = leads.get(bizId, id), last = inbox.thread(bizId, id, 1)[0];
    if (!l || !last || last.direction !== 'out' || isHold(last) || (l.stage !== 'new' && l.stage !== 'contacted') || !late(at(last.createdAt))) return [];
    return [{ key: `s:${id}:${last.id}`, at: at(last.createdAt), line: `${nameOf(l)} — ${ago(at(last.createdAt))} javob bermadi`, fact: `mijoz ${ago(at(last.createdAt))} jim, lead_id ${id}` }];
  });
}

// ─── Chegara ──────────────────────────────────────────────────────────────────

async function crmValue(bizId: string, metric: LimitSpec['metric'], from: string, to: string): Promise<number> {
  let total = 0;
  for (const date of datesBetween(from, to)) {
    const d = daySummary(...await withCrm(bizId, crm => crm.day(date)).then(x => [x.appointments, x.transactions] as const));
    total += metric === 'revenue' ? d.revenue.total : metric === 'no_shows' ? d.no_show : d.total - d.cancelled;
  }
  return total;
}
async function valueBetween(bizId: string, metric: LimitSpec['metric'], from: number, to: number): Promise<number> {
  if (CRM_METRICS.has(metric)) return crmValue(bizId, metric, iso(new Date(from)), iso(new Date(to)));
  const c = countsBetween(bizId, from, to, to);
  return metric === 'inquiries' ? c.inquiries : metric === 'new_customers' ? c.new_customers : metric === 'missed_calls' ? c.missed_calls : metric === 'bookings' ? c.bookings : c.requests;
}

/** Biznesda birinchi yozuv bo'lgan kun: undan oldingi bo'sh kunlar «odatdagi»ga kirmaydi */
const firstDay = (bizId: string): number | null => {
  const t = sql.one('SELECT MIN(t) AS t FROM (SELECT MIN(created_at) AS t FROM inbox WHERE business_id = ? UNION ALL SELECT MIN(started_at) FROM calls WHERE business_id = ?)', r => sql.str(r.t), bizId, bizId);
  return t ? Date.parse(t) : null;
};

export interface Measured { value: number; /** «Odatdagi» (compare: usual) — yetarli kun bo'lmasa null */ base: number | null; notCalledBack: number | null; /** Ayni damdagi sonlarda — kimlar va nimalar */ items: Listed[] }
/** Hozirgi (asOf paytidagi) son va solishtiradigani */
export async function measure(bizId: string, s: Pick<LimitSpec, 'metric' | 'period' | 'compare'>, asOf: number): Promise<Measured> {
  const d = new Date(asOf), now = (items: Listed[]): Measured => ({ value: items.length, base: null, notCalledBack: null, items });
  if (s.metric === 'waiting') return now(waitingReplies(bizId, asOf - WAITING_DAYS * DAY).map(w => waitingItem(w, asOf)));
  if (s.metric === 'open_requests') return now(openRequests(bizId).map(x => requestItem(bizId, x, asOf)));
  if (s.metric === 'overdue_tasks') return now(dueTasks(bizId).filter(t => t.at < asOf).map(t => taskItem(t, asOf)));
  const from = periodStart(s.period, d), value = await valueBetween(bizId, s.metric, from, asOf);
  const notCalledBack = s.metric === 'missed_calls' ? countsBetween(bizId, from, asOf, asOf).not_called_back : null;
  return { value, notCalledBack, items: [], base: s.compare === 'usual' ? await usual(bizId, s.metric, d) : null };
}

/** Odatdagi kun: shu hafta kunining oxirgi to'rttasi, shu soatgacha (CRM'da to'lov vaqti yo'q — kun to'liq olinadi) */
async function usual(bizId: string, metric: LimitSpec['metric'], now: Date): Promise<number | null> {
  const crm = CRM_METRICS.has(metric), first = crm ? null : firstDay(bizId);
  const one = async (back: number): Promise<number | null> => {
    const day = addDays(now, -back), from = periodStart('today', day);
    if (!crm && (first === null || from < periodStart('today', new Date(first)))) return null;
    return valueBetween(bizId, metric, from, crm ? from + 12 * HOUR : new Date(day.getFullYear(), day.getMonth(), day.getDate(), now.getHours(), now.getMinutes()).getTime());
  };
  const many = async (backs: number[]) => { const out: number[] = []; for (const b of backs) { const v = await one(b); if (v !== null) out.push(v); } return out; };
  const same = await many([7, 14, 21, 28]);
  return same.length >= 2 ? usualOf(same, []) : usualOf(same, await many([1, 2, 3, 4, 5, 6, 7]));
}
