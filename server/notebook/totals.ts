/**
 * Daftar hisobi (sof): davr yig'indisi, oxirgi holat, o'rtacha, guruhlash va to'ldirilmagan kunlar. Hisobni AI emas, shu fayl qiladi —
 * va to'ldirilmagan kunni yashirmaydi: yetmagan kunlar bilan chiqqan «jami» egasini aldardi.
 */
import type { NoteAsk, NoteColumn, NoteRow } from '../../src/types';
import { counted } from '../../src/lib/notebook';
import { addDays, fromIso, iso, mondayOf } from '../../src/lib/week';

const round = (n: number): number => Math.round(n * 1000) / 1000;
export interface ColumnTotal { column: NoteColumn; value: number | null; /** Nechta yozuvda qiymat bor */ filled: number; /** last: qaysi kunning holati */ day: string | null }

/** Eng yangi yozuv: avval kun, bir kunda — keyin yozilgani */
const newer = (a: NoteRow, b: NoteRow): number => (a.day === b.day ? (a.createdAt < b.createdAt ? 1 : -1) : a.day < b.day ? 1 : -1);

export function totalOf(column: NoteColumn, rows: readonly NoteRow[]): ColumnTotal {
  const has = rows.filter(r => typeof r.values[column.id] === 'number'), nums = has.map(r => r.values[column.id] as number);
  if (!has.length) return { column, value: null, filled: 0, day: null };
  if (column.total === 'last') { const top = [...has].sort(newer)[0]; return { column, value: top.values[column.id] as number, filled: has.length, day: top.day }; }
  const sum = nums.reduce((a, b) => a + b, 0);
  return { column, value: round(column.total === 'avg' ? sum / nums.length : sum), filled: has.length, day: null };
}
export const totalsOf = (columns: readonly NoteColumn[], rows: readonly NoteRow[]): ColumnTotal[] => columns.filter(counted).map(c => totalOf(c, rows));

export type GroupBy = 'day' | 'week' | 'month' | 'person' | (string & {});
export interface NoteGroup { key: string; rows: number; totals: ColumnTotal[] }
/** Kun, hafta (dushanbasi), oy, yozgan odam yoki matn/tanlov ustuni bo'yicha. Vaqt — tartibi bilan, qolgani — yozuvi ko'pi oldin */
export function groupRows(columns: readonly NoteColumn[], rows: readonly NoteRow[], by: GroupBy): NoteGroup[] {
  const time = by === 'day' || by === 'week' || by === 'month';
  const keyOf = (r: NoteRow): string => (by === 'day' ? r.day : by === 'week' ? iso(mondayOf(fromIso(r.day))) : by === 'month' ? r.day.slice(0, 7) : by === 'person' ? r.by : String(r.values[by] ?? '—'));
  // «Ahmad aka» va «ahmad aka» — bitta mijoz; ko'rinishi — oxirgi yozilgani
  const same = (k: string): string => (time || by === 'person' ? k : k.toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").replace(/\s+/g, ' ').trim());
  const groups = new Map<string, { key: string; list: NoteRow[] }>();
  for (const r of rows) { const key = keyOf(r), id = same(key); groups.set(id, { key, list: [...(groups.get(id)?.list ?? []), r] }); }
  return [...groups.values()].sort((a, b) => (time ? (a.key < b.key ? -1 : 1) : b.list.length - a.list.length)).map(({ key, list }) => ({ key, rows: list.length, totals: totalsOf(columns, list) }));
}

/** Davr: undan oldingi xuddi shuncha kun bilan solishtiriladi */
export function before(from: string, to: string): { from: string; to: string } {
  const days = Math.round((fromIso(to).getTime() - fromIso(from).getTime()) / 86_400_000) + 1;
  return { from: iso(addDays(fromIso(from), -days)), to: iso(addDays(fromIso(from), -1)) };
}

// ─── Qaysi kunlar yozilishi kerak ─────────────────────────────────────────────

const weekdayOf = (day: string): number => ((fromIso(day).getDay() + 6) % 7) + 1;
const lastOfMonth = (day: string): number => new Date(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0).getDate();
/** Jadval bo'yicha shu kuni savol beriladimi (yozuvning o'zi kechagi kun haqida bo'lishi mumkin) */
export const asksOn = (ask: NoteAsk, askDay: string): boolean =>
  ask.monthDay ? Number(askDay.slice(8)) === Math.min(ask.monthDay, lastOfMonth(askDay)) : !ask.days.length || ask.days.includes(weekdayOf(askDay));
/** Savol vaqti (mahalliy) */
export function slotOf(ask: NoteAsk, askDay: string): number {
  const [h, m] = ask.at.split(':').map(Number), d = fromIso(askDay);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
}
/** Savol qaysi kun haqida */
export const aboutDay = (ask: NoteAsk, askDay: string): string => (ask.yesterday ? iso(addDays(fromIso(askDay), -1)) : askDay);

const MAX_SPAN_DAYS = 800;
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length < MAX_SPAN_DAYS; d = iso(addDays(fromIso(d), 1))) out.push(d);
  return out;
}
/** from–to oralig'ida yozuv bo'lishi kerak bo'lgan kunlar: savol vaqti sinceMs dan keyin va hozirgacha kelganlari */
export function expectedDays(ask: NoteAsk, from: string, to: string, sinceMs: number, now: number): string[] {
  return daysBetween(from, to).filter(day => {
    const askDay = ask.yesterday ? iso(addDays(fromIso(day), 1)) : day, slot = slotOf(ask, askDay);
    return asksOn(ask, askDay) && slot >= sinceMs && slot <= now;
  });
}
