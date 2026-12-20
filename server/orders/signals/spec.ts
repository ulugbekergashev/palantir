/**
 * Signal qoidasi (hodisa, chegara, jimlik): model yoki panel bergan maydonlar → tekshirilgan tuzilma. Sof — bazaga va tarmoqqa tegmaydi.
 * Bo'shliqlar jim to'ldirilmaydi: ma'nosi ikki xil bo'ladigan narsa (nechadan oshsa, qancha kutsa) — savol bo'lib qaytadi.
 */
import type { EventSpec, LimitSpec, OrderSpec, SignalEvent, SignalMetric, SignalSpec, SilenceOf, SilenceSpec } from '../../../src/types';
import type { RequestKindKey } from '../../../src/lib/requests';
import { env } from '../../env';

export const SIGNAL_EVENTS = ['new_customer', 'message', 'missed_call', 'request', 'booking', 'payment'] as const satisfies readonly SignalEvent[];
export const SIGNAL_METRICS = ['inquiries', 'new_customers', 'missed_calls', 'bookings', 'requests', 'waiting', 'open_requests', 'overdue_tasks', 'revenue', 'appointments', 'no_shows'] as const satisfies readonly SignalMetric[];
export const SILENCE_OF = ['reply', 'inquiries', 'request', 'task', 'customer'] as const satisfies readonly SilenceOf[];
export const REQUEST_KINDS = ['callback', 'booking', 'change', 'complaint', 'other'] as const satisfies readonly RequestKindKey[];

/** Ayni damdagi son: davri yo'q */
export const NOW_METRICS: ReadonlySet<SignalMetric> = new Set(['waiting', 'open_requests', 'overdue_tasks']);
/** DentaCRM'dan olinadigan son */
export const CRM_METRICS: ReadonlySet<SignalMetric> = new Set(['revenue', 'appointments', 'no_shows']);

const DAY_MIN = 24 * 60;
export const MIN_SILENCE_MIN = 5;
/** Mijoz jimligi kunlar bilan o'lchanadi, qolganlari — ko'pi bilan bir hafta */
const MAX_SILENCE_MIN = 7 * DAY_MIN;
export const MAX_CUSTOMER_SILENCE_MIN = 60 * DAY_MIN;
const MAX_WORDS = 24, MIN_WORD = 2, MAX_WORD = 40;
const MAX_VALUE = 1e12;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const hhmm = (v: unknown): string | null => { const s = String(v ?? '').trim().replace(/^(\d):/, '0$1:'); return HHMM.test(s) ? s : null; };
const oneOf = <T extends string>(list: readonly T[], v: unknown): T | null => list.find(x => x === v) ?? null;
const num = (v: unknown): number | null => { const n = Number(v); return v !== null && v !== '' && v !== undefined && Number.isFinite(n) ? n : null; };
const pad = (h: number) => `${String(h).padStart(2, '0')}:00`;
const dayList = (v: unknown): number[] => (Array.isArray(v) ? [...new Set(v.map(Number).filter(d => Number.isInteger(d) && d >= 1 && d <= 7))].sort() : []);

export const isSignal = (s: OrderSpec): s is SignalSpec => s.kind === 'event' || s.kind === 'limit' || s.kind === 'silence';

/** Egasi vaqt aytmagan bo'lsa — kunduzi (REQUEST_HOURS): tungi gap yo'qolmaydi, ertalab bitta xabarda keladi */
export const dayWindow = (h = env.requestHours): { from: string; to: string } => ({ from: pad(h.from), to: h.to >= 24 ? '23:59' : pad(h.to) });
const windowOf = (j: Record<string, unknown>): { from: string | null; to: string | null } => {
  const from = hhmm(j.from), to = hhmm(j.to);
  if (from && to && from !== to) return { from, to };
  return j.any_time === true ? { from: null, to: null } : dayWindow();
};

export type SignalParsed = { ok: true; spec: SignalSpec } | { ok: false; question: string };
const ask = (question: string): SignalParsed => ({ ok: false, question });

function toEvent(j: Record<string, unknown>): SignalParsed {
  const on = oneOf(SIGNAL_EVENTS, j.on);
  if (!on) return ask("Aynan nima bo'lganda xabar beray: yangi mijoz, mijoz xabari, o'tkazib yuborilgan qo'ng'iroq, so'rov, qabulga yozilish yoki to'lov?");
  const words = on === 'message' && Array.isArray(j.words)
    ? [...new Set(j.words.map(w => String(w).replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()).filter(w => w.length >= MIN_WORD && w.length <= MAX_WORD))].slice(0, MAX_WORDS) : [];
  const spec: EventSpec = {
    kind: 'event', on, words, requestKind: on === 'request' ? oneOf(REQUEST_KINDS, j.request_kind) : null,
    minAmount: on === 'payment' ? Math.min(MAX_VALUE, Math.max(0, Math.round(num(j.min_amount) ?? 0))) : 0, act: j.act === true, ...windowOf(j),
  };
  return { ok: true, spec };
}

function toLimit(j: Record<string, unknown>): SignalParsed {
  const metric = oneOf(SIGNAL_METRICS, j.metric);
  if (!metric) return ask('Qaysi son kuzatilsin: murojaat, yangi mijoz, qo\'ng\'iroq, qabul, so\'rov yoki tushum?');
  const op = oneOf(['above', 'below'] as const, j.op), value = num(j.value);
  if (!op || value === null || value < 0 || value > MAX_VALUE || (op === 'below' && value === 0)) return ask('Chegara qancha: nechadan oshsa yoki nechadan kam bo\'lsa aytay?');
  const usual = j.compare === 'usual', now = NOW_METRICS.has(metric);
  const period = now ? 'now' : oneOf(['today', 'week', 'month'] as const, j.period) ?? 'today';
  if (usual && (now || period !== 'today')) return ask("Odatdagi kun bilan faqat bir kunlik son solishtiriladi — hafta yoki oy uchun aniq sonni ayting.");
  if (usual && (value === 0 || (op === 'below' && value >= 100))) return ask('Odatdagidan necha foiz farq qilsa aytay?');
  const at = hhmm(j.at);
  // «Kam bo'lsa» faqat belgilangan soatda ma'noli: ertalab har qanday son hali kam
  if (op === 'below' && !at) return ask(period === 'now' ? 'Soat nechada tekshiray?' : "«Kam bo'lsa» kunning oxirida tekshiriladi — soat nechada tekshiray?");
  const monthDay = num(j.month_day), monthly = at !== null && monthDay !== null && Number.isInteger(monthDay) && monthDay >= 1 && monthDay <= 31;
  const spec: LimitSpec = {
    kind: 'limit', metric, op, value, compare: usual ? 'usual' : 'number', period, at,
    days: at && !monthly ? dayList(j.days) : [], ...(monthly ? { monthDay } : {}), act: j.act === true, ...(at ? { from: null, to: null } : windowOf(j)),
  };
  return { ok: true, spec };
}

function toSilence(j: Record<string, unknown>): SignalParsed {
  const of = oneOf(SILENCE_OF, j.silent), minutes = num(j.minutes);
  if (!of) return ask("Nima bo'lmay qolsa aytay: mijozga javob, yangi murojaat, so'rovning yopilishi, vazifa yoki mijozning javobi?");
  const lo = of === 'customer' ? DAY_MIN : MIN_SILENCE_MIN, hi = of === 'customer' ? MAX_CUSTOMER_SILENCE_MIN : MAX_SILENCE_MIN;
  if (minutes === null || minutes <= 0) return ask('Qancha vaqt o\'tsa aytay?');
  const spec: SilenceSpec = { kind: 'silence', of, minutes: Math.min(hi, Math.max(lo, Math.round(minutes))), act: j.act === true, ...windowOf(j) };
  return { ok: true, spec };
}

export const toSignal = (kind: SignalSpec['kind'], j: Record<string, unknown>): SignalParsed =>
  kind === 'event' ? toEvent(j) : kind === 'limit' ? toLimit(j) : toSilence(j);

/** Qoida qaysi ma'lumotga tayanadi (sources.ts): model aytmagan bo'lsa ham shu tekshiriladi */
export function signalNeeds(s: SignalSpec): ('customers' | 'calls' | 'requests' | 'numbers' | 'tasks' | 'crm')[] {
  if (s.kind === 'event') return s.on === 'payment' ? ['crm'] : s.on === 'missed_call' ? ['calls'] : s.on === 'request' ? ['requests'] : s.on === 'booking' ? ['numbers'] : ['customers'];
  if (s.kind === 'silence') return s.of === 'request' ? ['requests'] : s.of === 'task' ? ['tasks'] : ['customers'];
  return CRM_METRICS.has(s.metric) ? ['crm'] : s.metric === 'missed_calls' ? ['calls'] : s.metric === 'overdue_tasks' ? ['tasks'] : s.metric === 'waiting' ? ['customers'] : ['numbers'];
}
