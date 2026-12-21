/**
 * Daftarlar — panel ko'rinishi. Hisob report.ts'dan keladi (Telegram'da va panelda bir xil son), bu yerda faqat tartib: karta, nuqtalar, kesimlar.
 * Yozilmagan kun nol bo'lib chiqmaydi — nuqtasi bo'sh: «sotuv bo'lmagan» va «yozilmagan» boshqa narsa.
 */
import type { NotebookDetail, NotebookSummary, NoteColumn, NoteGap, NoteKpi, NoteRow } from '../../src/types';
import { OWNER, askText, counted } from '../../src/lib/notebook';
import { addDays, fromIso, iso, mondayOf } from '../../src/lib/week';
import { linksOf } from './drafts';
import { reportOf, type NotebookReport, type Only } from './report';
import { nameKey } from './spec';
import { peopleOf, personOf, rows, type NotebookRecord } from './store';
import { aboutDay, asksOn, daysBetween, groupRows, totalOf } from './totals';

/** Ro'yxatdagi karta shu davrni ko'rsatadi */
const CARD_DAYS = 30;
/** Shundan uzun davr haftalab, undan ham uzuni oylab ko'rsatiladi — yuzta ingichka ustun o'qilmaydi */
const DAILY_MAX = 62, WEEKLY_MAX = 400;
const ROWS_MAX = 500, GROUPS_MAX = 60;
/** Matn ustuni bo'yicha kesim — qiymatlari takrorlansa (mijoz, mahsulot); har biri boshqa bo'lsa (izoh) — kesim yo'q */
const TEXT_REPEATS = 2;

type Bucket = NotebookDetail['bucket'];
const keyOf = (bucket: Bucket) => (day: string): string => (bucket === 'day' ? day : bucket === 'week' ? iso(mondayOf(fromIso(day))) : day.slice(0, 7));
const bucketFor = (days: number): Bucket => (days <= DAILY_MAX ? 'day' : days <= WEEKLY_MAX ? 'week' : 'month');

function kpisOf(r: NotebookReport, keys: readonly string[], bucket: Bucket): NoteKpi[] {
  const key = keyOf(bucket), by = new Map<string, NoteRow[]>();
  for (const row of r.rows) { const k = key(row.day); by.set(k, [...(by.get(k) ?? []), row]); }
  return r.totals.map(t => ({
    column: t.column, value: t.value, day: t.day, filled: t.filled,
    prev: r.previous && !r.previous.since ? r.previous.totals.find(x => x.column.id === t.column.id)?.value ?? null : null,
    series: keys.map(k => totalOf(t.column, by.get(k) ?? []).value),
    by: (r.lastBy.find(x => x.columnId === t.column.id)?.by ?? []).map(b => ({ name: b.name, value: b.total.value, day: b.total.day })),
  }));
}

/** Bugun so'raladigan bo'lsa — nechta odam yozib bo'ldi */
function todayOf(n: NotebookRecord, today: string): NotebookSummary['today'] {
  if (!n.active || !n.ask || !asksOn(n.ask, today)) return null;
  const people = peopleOf(n), wrote = new Set(rows.onDay(n.id, aboutDay(n.ask, today)).map(r => r.personId));
  return people.length ? { done: people.filter(p => wrote.has(p.id)).length, expected: people.length } : null;
}

export function summaryOf(n: NotebookRecord, now = new Date()): NotebookSummary {
  const today = iso(now), from = iso(addDays(now, 1 - CARD_DAYS)), r = reportOf(n, from, today, now);
  return {
    id: n.id, name: n.name, purpose: n.purpose, mode: n.mode, active: n.active, columns: n.columns,
    people: peopleOf(n).map(p => ({ id: p.id, name: p.name, linked: !!p.chatId })), when: askText(n.ask, n.mode),
    entries: rows.count(n.id), lastDay: rows.latest(n.id, 1)[0]?.day ?? null, today: todayOf(n, today),
    kpis: kpisOf(r, daysBetween(from, today), 'day'), missing: r.missing.filter(g => g.day < today).length, links: n.active ? linksOf(n) : [],
  };
}

/** Takrorlanadigan qiymatlari bor ustunmi: tanlov — har doim, matn — mijoz yoki mahsulot nomi bo'lsa */
function sliceable(c: NoteColumn, list: readonly NoteRow[]): boolean {
  if (c.type === 'choice') return list.some(r => r.values[c.id]);
  if (c.type !== 'text') return false;
  const said = list.map(r => r.values[c.id]).filter((v): v is string => typeof v === 'string' && !!v), kinds = new Set(said.map(nameKey)).size;
  return kinds > 1 && said.length >= kinds * TEXT_REPEATS;
}

function groupsOf(n: NotebookRecord, list: readonly NoteRow[]): NotebookDetail['groups'] {
  const slices = [
    ...(new Set(list.map(r => r.personId)).size > 1 ? [{ by: 'person', name: 'Kim yozgan' }] : []),
    ...n.columns.filter(c => sliceable(c, list)).map(c => ({ by: c.id, name: c.name })),
  ];
  return slices.map(s => ({ ...s, rows: groupRows(n.columns, list, s.by).slice(0, GROUPS_MAX).map(g => ({ key: g.key, entries: g.rows, values: Object.fromEntries(g.totals.map(t => [t.column.id, t.value])) })) }));
}

export function detailOf(n: NotebookRecord, from: string, to: string, only: Only = {}, now = new Date()): NotebookDetail {
  const today = iso(now), r = reportOf(n, from, to, now, only), days = daysBetween(from, to < today ? to : today), bucket = bucketFor(days.length), key = keyOf(bucket);
  const keys = [...new Set(days.map(key))], late = new Set(r.missing.map((g: NoteGap) => key(g.day)));
  return {
    notebook: summaryOf(n, now), from, to, today,
    previous: r.previous && { from: r.previous.from, to: r.previous.to, since: r.previous.since },
    bucket, points: keys.map(k => ({ key: k, gap: late.has(k) })), kpis: kpisOf(r, keys, bucket),
    writers: [...new Map([...peopleOf(n), personOf(n.businessId, OWNER)!].map(p => [p.id, { id: p.id, name: p.name }])).values()],
    groups: n.columns.some(counted) ? groupsOf(n, r.rows) : [],
    rows: r.rows.slice(-ROWS_MAX).reverse(), total: r.rows.length, missing: r.missing, skipped: r.skipped, changes: rows.changes(n.id),
  };
}
