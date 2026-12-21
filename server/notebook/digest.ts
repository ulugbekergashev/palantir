/**
 * Daftarlar egasiga — kechki bitta xabarda (evening.ts) va ertalabki rejada (scheduler.ts). Qaysi biriga tushishi: savol kechki xabardan
 * kamida bir soat oldin berilsa — o'sha kechasi (javoblar yig'ilib bo'lgan), kechroq berilsa — ertasi ertalab. Holat saqlanmaydi:
 * ikkala tomon bir xil qoidani hisoblaydi, shuning uchun bir kun ikki marta aytilmaydi va tushib ham qolmaydi.
 */
import { counted, dayText, totalText } from '../../src/lib/notebook';
import { addDays, fromIso, iso } from '../../src/lib/week';
import { reportOf, type NotebookReport } from './report';
import { notebooks, peopleOf, rows, type NotebookRecord } from './store';
import { aboutDay, asksOn, slotOf } from './totals';

/** Xodimga javob berishga shuncha vaqt qoldiriladi */
const ANSWER_MS = 60 * 60_000;
/** «Odatdagidan» — oxirgi shuncha kundagi yozilgan kunlar o'rtachasi; kamida USUAL_MIN kun bo'lsa va farq USUAL_PCT foizdan katta bo'lsa aytiladi */
const USUAL_DAYS = 28, USUAL_MIN = 5, USUAL_PCT = 20;
const MAX_LINES = 8;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const hourOf = (day: string, hour: number): number => { const d = fromIso(day); return new Date(d.getFullYear(), d.getMonth(), d.getDate(), hour).getTime(); };
/** Shu kungi savol natijasi kechki xabarga ulguradimi */
const inEvening = (n: NotebookRecord, askDay: string, eveningHour: number): boolean => !n.ask || slotOf(n.ask, askDay) + ANSWER_MS <= hourOf(askDay, eveningHour);

/** Birinchi yig'iladigan ustun odatdagidan ancha farq qilsa — bir necha so'z */
function usualText(n: NotebookRecord, r: NotebookReport, day: string): string {
  const t = r.totals.find(x => x.column.total === 'sum' && x.value !== null);
  if (!t || n.mode !== 'daily') return '';
  const past = rows.between(n.id, iso(addDays(fromIso(day), -USUAL_DAYS)), iso(addDays(fromIso(day), -1))), byDay = new Map<string, number>();
  for (const row of past) { const v = row.values[t.column.id]; if (typeof v === 'number') byDay.set(row.day, (byDay.get(row.day) ?? 0) + v); }
  if (byDay.size < USUAL_MIN) return '';
  const usual = [...byDay.values()].reduce((a, b) => a + b, 0) / byDay.size, pct = usual ? Math.round(((t.value! - usual) / usual) * 100) : 0;
  return Math.abs(pct) >= USUAL_PCT ? ` — ${t.column.name.toLowerCase()} odatdagidan ${Math.abs(pct)}% ${pct > 0 ? "ko'p" : 'kam'}` : '';
}

/** Bir kunning qatori: jami, kim yozmagani. Aytadigan narsa bo'lmasa — null */
function dayLine(n: NotebookRecord, day: string, today: string, now: Date): string | null {
  const r = reportOf(n, day, day, now);
  if (!r.rows.length && !r.missing.length) return null;
  const totals = r.totals.filter(t => t.value !== null).map(t => `${t.column.name}: ${totalText(t.column, t.value)}`).join(' · ');
  const what = r.rows.length ? `${n.mode === 'log' ? `${r.rows.length} ta yozuv${totals ? '. ' : ''}` : ''}${totals}` : 'hech kim yozmadi';
  const gone = r.rows.length && r.missing.length ? ` — yozmadi: ${[...new Set(r.missing.map(g => g.name))].join(', ')}` : '';
  return `• <b>${esc(n.name)}</b>${day === today ? '' : ` (${dayText(day)})`}: ${esc(what)}${r.rows.length ? usualText(n, r, day) : ''}${esc(gone)}`;
}

const lines = (list: (string | null)[]): string[] => list.filter((x): x is string => !!x).slice(0, MAX_LINES);
const open = (bizId: string): NotebookRecord[] => notebooks.list(bizId).filter(n => n.active && peopleOf(n).length > 0 && n.columns.some(counted));

/** Kechki xabar uchun (HTML); eveningHour — kechki xabar boshlanadigan soat */
export function notebookEvening(bizId: string, eveningHour: number, now = new Date()): string | null {
  const today = iso(now);
  const list = lines(open(bizId).map(n => {
    if (!n.ask) return dayLine(n, today, today, now);
    return asksOn(n.ask, today) && inEvening(n, today, eveningHour) ? dayLine(n, aboutDay(n.ask, today), today, now) : null;
  }));
  return list.length ? ['📒 <b>Daftarlar</b>', ...list].join('\n') : null;
}

/** Ertalabki reja uchun: kecha kechki xabarga ulgurmagan daftarlar. eveningHour — null: kechki xabar o'chiq, hammasi shu yerda */
export function notebookMorning(bizId: string, eveningHour: number | null, now = new Date()): string[] {
  const today = iso(now), yesterday = iso(addDays(now, -1));
  return lines(open(bizId).map(n => {
    if (!n.ask) return eveningHour === null ? dayLine(n, yesterday, today, now) : null;
    return asksOn(n.ask, yesterday) && (eveningHour === null || !inEvening(n, yesterday, eveningHour)) ? dayLine(n, aboutDay(n.ask, yesterday), today, now) : null;
  }));
}

/** Dushanba ertalab: o'tgan hafta jami va undan oldingi hafta bilan farqi (oldingisi to'liq bo'lsa) */
export function notebookWeek(bizId: string, monday: string, now = new Date()): string[] {
  const from = iso(addDays(fromIso(monday), -7)), to = iso(addDays(fromIso(monday), -1));
  return lines(open(bizId).map(n => {
    const r = reportOf(n, from, to, now);
    if (!r.rows.length) return null;
    const totals = r.totals.filter(t => t.value !== null).map(t => {
      const was = r.previous && !r.previous.since ? r.previous.totals.find(x => x.column.id === t.column.id)?.value : null;
      const pct = was && t.column.total === 'sum' ? Math.round(((t.value! - was) / Math.abs(was)) * 100) : null;
      return `${t.column.name}: ${totalText(t.column, t.value)}${pct === null ? '' : ` (${pct >= 0 ? '+' : '−'}${Math.abs(pct)}%)`}`;
    });
    return `• <b>${esc(n.name)}</b>: ${esc(totals.join(' · '))}${r.missing.length ? esc(` — ${r.missing.length} ta yozuv yetishmaydi`) : ''}`;
  }));
}
