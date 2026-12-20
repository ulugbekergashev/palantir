/**
 * Daftar tuzilishi: model yoki panel bergan maydonlar → tekshirilgan jadval (sof). Yetishmagan narsa jim to'ldirilmaydi — savol bo'ladi.
 */
import { randomBytes } from 'node:crypto';
import type { NoteAsk, NoteColumn, NoteRow, NoteTotal, NoteType } from '../../src/types';
import { MAX_COLUMNS, valueText } from '../../src/lib/notebook';
import { MAX_NUMBER, parseAnswer } from './answer';

export const NOTE_TYPES = ['number', 'money', 'text', 'choice', 'yesno'] as const satisfies readonly NoteType[];
export const NOTE_TOTALS = ['sum', 'last', 'avg', 'none'] as const satisfies readonly NoteTotal[];
export const MAX_OPTIONS = 12;
const MAX_NAME = 60, MAX_COLUMN = 40, MAX_UNIT = 12, MAX_OPTION = 40;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

export const clean = (v: unknown, max: number): string => String(v ?? '').replace(/[<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const nameKey = (s: string): string => s.toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").replace(/\s+/g, ' ').trim();

export interface ColumnInput { id?: string; name: string; type: string; unit?: string; total?: string; options?: string[] }
export interface AskInput { at?: string; days?: number[]; month_day?: number; for_yesterday?: boolean }
export type Checked<T> = { ok: true; value: T } | { ok: false; question: string };
const no = (question: string): { ok: false; question: string } => ({ ok: false, question });

/** old — o'zgartirilayotgan daftarning ustunlari: nomi yoki id'si mos kelsa id saqlanadi (eski yozuvlar o'z ustunida qoladi) */
export function toColumns(input: readonly ColumnInput[], old: readonly NoteColumn[] = []): Checked<NoteColumn[]> {
  if (!input.length) return no('Daftarga nimalar yozilsin — ustunlarini ayting.');
  if (input.length > MAX_COLUMNS) return no(`Bitta daftarda ko'pi bilan ${MAX_COLUMNS} ta ustun bo'ladi — xodim har kuni shuncha savolga javob beradi. Ikkita daftarga bo'ling yoki qisqartiring.`);
  const out: NoteColumn[] = [], used = new Set<string>(), taken = new Set(old.map(c => c.id));
  // Tasodifiy id: olib tashlangan ustunning eski sonlari yozuvlarda qoladi — tartib raqami bo'lsa, ular yangi ustunniki bo'lib ko'rinardi
  const freeId = (): string => { for (;;) { const id = `c${randomBytes(4).toString('hex')}`; if (!used.has(id) && !taken.has(id)) return id; } };
  for (const c of input) {
    const name = clean(c.name, MAX_COLUMN), type = NOTE_TYPES.find(t => t === c.type);
    if (!name || !type) return no('Har ustunning nomi va turi kerak.');
    if (out.some(x => nameKey(x.name) === nameKey(name))) return no(`«${name}» ustuni ikki marta yozilgan.`);
    const options = type === 'choice' ? [...new Map((c.options ?? []).map(o => clean(o, MAX_OPTION)).filter(Boolean).map(o => [nameKey(o), o])).values()].slice(0, MAX_OPTIONS) : [];
    if (type === 'choice' && options.length < 2) return no(`«${name}» — qaysi variantlardan tanlansin?`);
    const prev = old.find(x => (x.id === c.id || nameKey(x.name) === nameKey(name)) && !used.has(x.id));
    // Turi almashgan ustun — yangi ustun: eski «ha/yo'q»lar songa qo'shilib ketmasin
    const id = prev && prev.type === type ? prev.id : freeId();
    const numeric = type === 'number' || type === 'money' || type === 'yesno';
    used.add(id);
    out.push({ id, name, type, unit: type === 'number' || type === 'money' ? clean(c.unit, MAX_UNIT) || null : null, total: numeric ? NOTE_TOTALS.find(t => t === c.total) ?? 'sum' : 'none', options });
  }
  return { ok: true, value: out };
}

export function toAsk(i: AskInput): Checked<NoteAsk | null> {
  const at = String(i.at ?? '').trim().replace(/^(\d):/, '0$1:');
  if (!at) return i.days?.length || i.month_day ? no("Soat nechada so'ralsin?") : { ok: true, value: null };
  if (!HHMM.test(at)) return no("Soat nechada so'ralsin? Masalan, 21:00.");
  const monthDay = Number.isInteger(i.month_day) && i.month_day! >= 1 && i.month_day! <= 31 ? i.month_day : undefined;
  const days = monthDay ? [] : [...new Set((i.days ?? []).filter(d => Number.isInteger(d) && d >= 1 && d <= 7))].sort((a, b) => a - b);
  return { ok: true, value: { at, days: days.length === 7 ? [] : days, ...(monthDay ? { monthDay } : {}), yesterday: i.for_yesterday === true } };
}
export const notebookName = (v: unknown): string => clean(v, MAX_NAME);

/**
 * Suhbatdan yoki paneldan kelgan kataklar: ustun nomi yoki id'si → tekshirilgan qiymat. Noma'lum ustun jim tashlab ketilmaydi.
 * Bo'sh qiymat (null, '') — katak bo'shatiladi
 */
export function toValues(columns: readonly NoteColumn[], input: Readonly<Record<string, unknown>>): Checked<NoteRow['values']> {
  const out: NoteRow['values'] = {};
  for (const [key, raw] of Object.entries(input)) {
    const c = columns.find(x => x.id === key) ?? columns.find(x => nameKey(x.name) === nameKey(key));
    if (!c) return no(`«${clean(key, MAX_COLUMN)}» degan ustun yo'q. Ustunlar: ${columns.map(x => x.name).join(', ')}.`);
    const numeric = c.type === 'number' || c.type === 'money';
    if (raw === null || raw === undefined || raw === '') out[c.id] = null;
    else if (c.type === 'yesno' && typeof raw === 'boolean') out[c.id] = raw ? 1 : 0;
    else if (numeric && typeof raw === 'number') {
      if (!Number.isFinite(raw) || Math.abs(raw) > MAX_NUMBER) return no(`«${c.name}» — bunday son bo'lmaydi.`);
      out[c.id] = Math.round(raw * 1000) / 1000;
    } else {
      const a = parseAnswer(c, String(raw));
      if (a.kind === 'bad') return no(`«${c.name}»: ${a.why}`);
      if (a.kind === 'doubt') return no(`«${c.name}»: ${a.options.map(o => valueText(c, o)).join(' yoki ')}? Sonni to'liq yozing.`);
      out[c.id] = a.value;
    }
  }
  return { ok: true, value: out };
}
/** Kun haqiqiymi (2026-02-31 emas) */
export const realDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
