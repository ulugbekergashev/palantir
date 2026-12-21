/**
 * Palantir daftari — server va panel uchun umumiy ko'rinish: ustun, qiymat va jadval bir xil yozilsin (karta, savol, jadval, hisobot).
 */
import type { NoteAsk, NoteColumn, NotebookSpec, NoteRow, NoteTotal, NoteType, NoteValue } from '../types';
import { DAYS_SHORT, dayLong, fromIso } from './week';

export const OWNER = 'owner';
export const MAX_COLUMNS = 12;
export const MAX_PEOPLE = 12;

export const TYPE_LABEL: Record<NoteType, string> = { number: 'son', money: "so'm", text: 'matn', choice: 'tanlov', yesno: "ha / yo'q" };
export const TOTAL_LABEL: Record<NoteTotal, string> = { sum: 'jami', last: 'oxirgi holat', avg: "o'rtacha", none: '' };
/** Hisoblanadigan ustunmi (ha/yo'q — nechta «ha») */
export const counted = (c: NoteColumn): boolean => c.total !== 'none' && c.type !== 'text' && c.type !== 'choice';

/** 1234567.5 → «1 234 567,5» */
export const numberText = (n: number): string => {
  const [whole, part] = String(Math.abs(Math.round(n * 1000) / 1000)).split('.');
  return `${n < 0 ? '−' : ''}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}${part ? `,${part}` : ''}`;
};
/** Grafik o'qi uchun qisqa: 12 ming, 1,2 mln */
export const shortNumber = (n: number): string => {
  const a = Math.abs(n), cut = (by: number, word: string) => `${numberText(Math.round((n / by) * 10) / 10)} ${word}`;
  return a >= 1e9 ? cut(1e9, 'mlrd') : a >= 1e6 ? cut(1e6, 'mln') : a >= 1e4 ? cut(1e3, 'ming') : numberText(n);
};
export const unitOf = (c: NoteColumn): string => (c.type === 'money' ? c.unit ?? "so'm" : c.type === 'number' ? c.unit ?? '' : '');

/** Bitta katak: «12 dona», «450 000 so'm», «ha», bo'sh — «—» */
export function valueText(c: NoteColumn, v: NoteValue | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  if (c.type === 'yesno') return v ? 'ha' : "yo'q";
  return typeof v === 'number' ? `${numberText(v)}${unitOf(c) ? ` ${unitOf(c)}` : ''}` : v;
}
/** Davr hisobi: ha/yo'q ustunida — nechta «ha» */
export const totalText = (c: NoteColumn, v: number | null): string => (v === null ? '—' : c.type === 'yesno' ? (c.total === 'avg' ? `${numberText(v * 100)}%` : `${numberText(v)} marta`) : valueText(c, v));

export const columnText = (c: NoteColumn): string => {
  const kind = c.type === 'choice' ? `tanlov: ${c.options.join(', ')}` : c.type === 'number' ? c.unit ?? 'son' : c.type === 'money' ? c.unit ?? "so'm" : TYPE_LABEL[c.type];
  return `${c.name} — ${kind}${c.total === 'last' ? ' (qoldiq: oxirgi yozuv hisoblanadi)' : c.total === 'avg' ? " (o'rtachasi olinadi)" : ''}`;
};
export const rowText = (columns: readonly NoteColumn[], values: NoteRow['values']): string => columns.map(c => `${c.name}: ${valueText(c, values[c.id])}`).join(' · ');

export function askText(ask: NoteAsk | null, mode: NotebookSpec['mode']): string {
  if (!ask) return mode === 'log' ? "So'ralmaydi — har voqeadan keyin xodim /daftar bilan o'zi yozadi" : "So'ralmaydi — /daftar bilan yoki menga aytib yoziladi";
  const when = ask.monthDay ? (ask.monthDay === 31 ? 'har oyning oxirgi kuni' : `har oyning ${ask.monthDay}-kuni`) : ask.days.length && ask.days.length < 7 ? ask.days.map(d => DAYS_SHORT.uz[d - 1]).join(', ') : 'har kuni';
  return `${when}, ${ask.at}${ask.yesterday ? ' (kechagi kun haqida)' : ''}`;
}
/** «20-dekabr» */
export const dayText = (day: string): string => dayLong('uz', fromIso(day));
