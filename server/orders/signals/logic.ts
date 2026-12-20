/**
 * Signal qoidalarining sof qarorlari (bazaga, tarmoqqa va AI'ga tegmaydi): oraliq qachon ochilgan, kutish qancha davom etgan, chegara
 * o'tilganmi, so'z uchradimi, hozir xabar yuborsa bo'ladimi (himoya). Himoyaning ma'nosi — foydali qoida egasini xabarga ko'mmasin:
 *   MIN_GAP — ketma-ket xabarlar orasi (shu orada bo'lgani keyingi xabarda birga keladi);
 *   MAX_ALERTS_DAY — bir qoida kuniga shuncha xabar; qolgani yo'qolmaydi — ertasiga bitta xabarda;
 *   LOOKBACK — kompyuter o'chiq turgan bo'lsa (dam olish kunlari), shundan eskisi aytilmaydi.
 */
import type { LimitSpec, SignalSpec } from '../../../src/types';
import { iso, mondayOf, stamp } from '../../../src/lib/week';
import { inWindow } from '../window';

const MIN_MS = 60_000;
const DAY_MS = 24 * 60 * MIN_MS;
export const MIN_GAP_MS = 10 * MIN_MS;
export const MAX_ALERTS_DAY = 10;
/** Xodim (AI) ishga tushadigan qoida kuniga shuncha marta bajaradi; keyin — faqat xabar */
export const MAX_ACTS_DAY = 8;
export const LOOKBACK_MS = 3 * DAY_MS;
/** «Odatdagi» kun shundan kam bo'lsa solishtirilmaydi: 1 tadan 2 taga o'sish — 100% emas, tasodif */
export const MIN_BASE = 3;
/** Ayni damdagi chegara qayta o'tilsa — shundan keyin yana aytiladi */
export const REARM_MS = 60 * MIN_MS;

const toMin = (hhmm: string): number => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };

/** Oraliq ochilgan payt (hozir ichida bo'lsa); tashqarida — null; kecha-yu kunduz — 0 */
export function openedAt(s: { from: string | null; to: string | null }, now: Date): number | null {
  if (!s.from || !s.to) return 0;
  if (!inWindow(s.from, s.to, now)) return null;
  const start = toMin(s.from), at = now.getHours() * 60 + now.getMinutes();
  // Yarim tundan o'tgan oraliq (21:00–07:00): soat 02:00 da u kecha ochilgan
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - (at < start ? 1 : 0), Math.floor(start / 60), start % 60).getTime();
}

/** Oraliq uzunligi, daqiqada (kecha-yu kunduz — bir kun) */
export function windowMinutes(s: { from: string | null; to: string | null }): number {
  if (!s.from || !s.to) return 24 * 60;
  const n = toMin(s.to) - toMin(s.from);
  return n > 0 ? n : n + 24 * 60;
}

/**
 * Kutish qachondan sanaladi. Tunda yozgan mijoz 30 daqiqalik qoidada ertalab ish boshlanishi bilan «9 soat kutdi» bo'lib chiqmasin —
 * hisob oraliq ochilgan paytdan. Muddat oraliqning o'zidan uzun bo'lsa (kunlar) — haqiqiy vaqtdan
 */
export const waitStart = (at: number, opened: number, minutes: number, windowMin: number): number => (minutes >= windowMin ? at : Math.max(at, opened));

// ─── Himoya ───────────────────────────────────────────────────────────────────

export interface GateState { alertAt: number | null; day: string; alerts: number; acts: number }
export type Gate = 'open' | 'gap' | 'full';
/** Shu kunning hisobi: kun almashsa — noldan */
export const today = (s: GateState, now: Date): GateState => (s.day === iso(now) ? s : { ...s, day: iso(now), alerts: 0, acts: 0 });
export function gate(s: GateState, now: Date): Gate {
  if (today(s, now).alerts >= MAX_ALERTS_DAY) return 'full';
  return s.alertAt !== null && now.getTime() - s.alertAt < MIN_GAP_MS ? 'gap' : 'open';
}
export const afterAlert = (s: GateState, now: Date, acted: boolean): GateState => {
  const t = today(s, now);
  return { alertAt: now.getTime(), day: t.day, alerts: t.alerts + 1, acts: t.acts + (acted ? 1 : 0) };
};

// ─── Chegara ──────────────────────────────────────────────────────────────────

/** Chegara qaysi sondan: aniq son yoki odatdagidan foiz. Odatdagi noma'lum yoki juda kichik — null (hukm chiqarilmaydi) */
export function threshold(s: Pick<LimitSpec, 'compare' | 'op' | 'value'>, base: number | null): number | null {
  if (s.compare === 'number') return s.value;
  if (base === null || base < MIN_BASE) return null;
  return base * (1 + (s.op === 'above' ? s.value : -s.value) / 100);
}
export const crossed = (op: LimitSpec['op'], value: number, limit: number): boolean => (op === 'above' ? value > limit : value < limit);

/** «Odatdagi» — shu hafta kunining oxirgi to'rt haftadagi o'rtachasi; u hali ikki marta ham bo'lmagan — oxirgi 7 kun (kamida 3 tasi) */
export function usualOf(sameWeekday: readonly number[], lastDays: readonly number[]): number | null {
  const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  if (sameWeekday.length >= 2) return mean(sameWeekday);
  return lastDays.length >= 3 ? mean(lastDays) : null;
}

/** Davr boshi (mahalliy 00:00) */
export function periodStart(period: LimitSpec['period'], now: Date): number {
  const d = period === 'week' ? mondayOf(now) : period === 'month' ? new Date(now.getFullYear(), now.getMonth(), 1) : now;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}
/** Bir davrda bir marta aytiladi: kalit — davr boshi (ayni damdagi son — qayta tushib, yana oshsa) */
export const limitKey = (s: LimitSpec, now: Date): string => (s.period === 'now' && !s.at ? 'now' : `${s.at ? 'day' : s.period}:${iso(new Date(s.at ? now.getTime() : periodStart(s.period, now)))}`);

/** Bugungi narsa — soat; kechagi yoki undan oldingisi — sana bilan (tunda ushlab turilgan xabar ertalab keladi) */
export const clock = (t: number, now: number): string => {
  const s = stamp(new Date(t));
  return s.slice(0, 10) === iso(new Date(now)) ? s.slice(11) : `${s.slice(8, 10)}.${s.slice(5, 7)} ${s.slice(11)}`;
};

// ─── So'z ─────────────────────────────────────────────────────────────────────

const plain = (s: string): string => s.toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").replace(/\s+/g, ' ');
/** Xabarda shu so'zlardan biri bormi: so'z boshidan (qo'shimchasi bilan: «narx» — «narxi», «narxini»), gap o'rtasidagi bo'lak emas («implant» ≠ «reimplant») */
export function saysAny(text: string, words: readonly string[]): boolean {
  if (!words.length) return true;
  const t = plain(text);
  return words.some(w => {
    const p = plain(w);
    for (let i = t.indexOf(p); i >= 0; i = t.indexOf(p, i + 1)) if (i === 0 || !/[\p{L}\p{N}']/u.test(t[i - 1])) return true;
    return false;
  });
}

/** Necha soniyada bir tekshiriladi: hodisa — har yurishda; og'irroq hisob va CRM — siyrakroq */
export const checkEvery = (s: SignalSpec, slowMs: number): number => (s.kind === 'event' && s.on !== 'payment' ? 0 : s.kind === 'silence' ? Math.min(MIN_MS, slowMs) : slowMs);
