/**
 * Daftar bo'yicha davr hisoboti: hisob, oldingi xuddi shunday davr, kim qaysi kuni yozmagani. Suhbat asboblari ham, panel ham shundan
 * foydalanadi — egasi Telegram'da va panelda bir xil sonni ko'radi.
 */
import type { NoteRow } from '../../src/types';
import { counted } from '../../src/lib/notebook';
import { iso } from '../../src/lib/week';
import { asks, peopleOf, personOf, rows, type NotebookRecord } from './store';
import { nameKey } from './spec';
import { before, expectedDays, totalOf, totalsOf, type ColumnTotal } from './totals';

export interface Gap { day: string; personId: string; name: string }
export interface NotebookReport {
  from: string; to: string; rows: NoteRow[]; totals: ColumnTotal[];
  /** Oldingi xuddi shuncha kun; unda yozuv bo'lmasa — null (solishtirib bo'lmaydi) */
  previous: { from: string; to: string; totals: ColumnTotal[]; rows: number } | null;
  /** Yozilishi kerak edi, yozilmagan */
  missing: Gap[];
  /** Xodim «ma'lumot yo'q» degan kunlar */
  skipped: Gap[];
  /** Qoldiq ustunlari: bir nechta odam yozsa — har birining oxirgi holati */
  lastBy: { columnId: string; by: { name: string; total: ColumnTotal }[] }[];
}

const WAITING = new Set(['missed', 'unreachable', 'queued', 'open']);

/** Kim qaysi kuni yozmagan: jadval o'zgarmagan davr — jadvaldan (kompyuter o'chiq turgan kun ham ko'rinadi), undan oldingisi — berilgan savollardan */
function gaps(n: NotebookRecord, from: string, to: string, list: readonly NoteRow[], now: Date): Pick<NotebookReport, 'missing' | 'skipped'> {
  const asked = asks.between(n.id, from, to), keyOf = (personId: string, day: string): string => `${personId}|${day}`;
  const filled = new Set(list.map(r => keyOf(r.personId, r.day)));
  const skip = new Set(asked.filter(a => a.status === 'skipped').map(a => keyOf(a.personId, a.day)));
  const computed = n.ask && n.active ? expectedDays(n.ask, from, to, Date.parse(n.askSince), now.getTime()).flatMap(day => peopleOf(n).map(p => keyOf(p.id, day))) : [];
  const want = new Set([...asked.filter(a => WAITING.has(a.status)).map(a => keyOf(a.personId, a.day)), ...computed]);
  const names = new Map([...want, ...skip].map(k => k.split('|')[0]).map(id => [id, personOf(n.businessId, id)?.name ?? "o'chirilgan xodim"]));
  const gap = (key: string): Gap => { const [personId, day] = key.split('|'); return { day, personId, name: names.get(personId)! }; };
  const sorted = (keys: string[]): Gap[] => keys.map(gap).sort((a, b) => a.day.localeCompare(b.day) || a.name.localeCompare(b.name));
  return { missing: sorted([...want].filter(k => !filled.has(k) && !skip.has(k))), skipped: sorted([...skip].filter(k => !filled.has(k))) };
}

/** Faqat shu odam yoki shu so'z uchraydigan yozuvlar («Ahmad aka», «karta») — hisob ham shulardan */
export interface Only { personId?: string; search?: string }
const keep = (n: NotebookRecord, only: Only) => (r: NoteRow): boolean => (!only.personId || r.personId === only.personId)
  && (!only.search || n.columns.some(c => typeof r.values[c.id] === 'string' && nameKey(String(r.values[c.id])).includes(nameKey(only.search!))));

const onlyOf = (g: Pick<NotebookReport, 'missing' | 'skipped'>, personId?: string) => (personId ? { missing: g.missing.filter(x => x.personId === personId), skipped: g.skipped.filter(x => x.personId === personId) } : g);

export function reportOf(n: NotebookRecord, from: string, to: string, now = new Date(), only: Only = {}): NotebookReport {
  const pick = keep(n, only), all = rows.between(n.id, from, to), list = all.filter(pick), prev = before(from, to), old = rows.between(n.id, prev.from, prev.to).filter(pick), today = iso(now);
  const writers = [...new Map(list.map(r => [r.personId, r.by]))];
  const lastBy = n.columns.filter(c => counted(c) && c.total === 'last').flatMap(c => {
    const by = writers.map(([id, name]) => ({ name, total: totalOf(c, list.filter(r => r.personId === id)) })).filter(x => x.total.value !== null);
    return by.length > 1 ? [{ columnId: c.id, by }] : [];
  });
  return {
    from, to, rows: list, totals: totalsOf(n.columns, list), lastBy,
    previous: old.length ? { ...prev, totals: totalsOf(n.columns, old), rows: old.length } : null,
    ...onlyOf(gaps(n, from, to < today ? to : today, all, now), only.personId),
  };
}
