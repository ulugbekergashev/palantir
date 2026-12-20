/**
 * Daftar savollarining Telegram'dagi ko'rinishi: savol, tugmalar, yozilgan yozuv va /daftar ro'yxati; yuborish — jamoa yo'li bilan
 * (requests/index.ts outlet). Holatni bu fayl o'zgartirmaydi — u ask.ts da.
 */
import type { InlineKeyboardButton, InlineKeyboardMarkup } from 'telegraf/types';
import type { NoteRow } from '../../src/types';
import { OWNER, dayText, unitOf, valueText } from '../../src/lib/notebook';
import { addDays, iso } from '../../src/lib/week';
import { teamOutletNow } from '../requests/index';
import { asks, notebooks, rows, type AskRecord, type NotebookRecord, type Person } from './store';

/** Tugmalar: nb|<savol>|<qadam><amal><raqam>, nd|<daftar>|<kun> */
export const ASK_CODE = 'nb', DAY_CODE = 'nd';
/** /daftar: yozilmagan kunlardan shunchasi ko'rsatiladi, shuncha kun ichidan */
const MISSED_SHOWN = 3, MISSED_DAYS = 7;
const OPTIONS_IN_ROW = 2;

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const btn = (text: string, data: string): InlineKeyboardButton => ({ text, callback_data: data });
const pairs = (list: InlineKeyboardButton[]): InlineKeyboardButton[][] =>
  Array.from({ length: Math.ceil(list.length / OPTIONS_IN_ROW) }, (_, i) => list.slice(i * OPTIONS_IN_ROW, (i + 1) * OPTIONS_IN_ROW));
export const headOf = (n: NotebookRecord, day: string): string => `📒 <b>${esc(n.name)}</b> · ${dayText(day)}`;

export function questionHtml(n: NotebookRecord, a: AskRecord, p: Person, head: string): string {
  const c = n.columns[a.step], many = n.columns.length > 1 && !a.rowId, unit = unitOf(c);
  const hint = p.id === OWNER && c.type === 'text' ? 'Javobni shu xabarga «Reply» qilib yozing.'
    : many && a.step === 0 && !a.doubt ? "Yozib yoki ovoz bilan javob bering. Hammasini birdan yozsa ham bo'ladi: har qatorga bittadan." : '';
  return [
    ...(head ? [head] : []), headOf(n, a.day), '', `${many ? `${a.step + 1}/${n.columns.length}. ` : ''}<b>${esc(c.name)}</b>${unit ? `, ${esc(unit)}` : ''}?`, ...(hint ? [`<i>${hint}</i>`] : []),
  ].join('\n');
}

export function questionKeyboard(n: NotebookRecord, a: AskRecord): InlineKeyboardMarkup | undefined {
  const c = n.columns[a.step], data = (verb: string): string => `${ASK_CODE}|${a.id}|${a.step}${verb}`;
  if (a.doubt) return { inline_keyboard: [...a.doubt.map((v, i) => [btn(valueText(c, v), data(`d${i}`))]), [btn('✏️ Boshqa son', data('r'))]] };
  const options = c.type === 'choice' ? pairs(c.options.map((o, i) => btn(o, data(`o${i}`)))) : c.type === 'yesno' ? [[btn('✅ Ha', data('y')), btn("✖️ Yo'q", data('n'))]] : [];
  const blank = btn("Bo'sh qoldirish", data('s'));
  const rest = a.rowId ? [blank, btn('↩️ Bekor', data('c'))] : [...(n.columns.length > 1 ? [blank] : []), ...(a.step === 0 ? [btn("⏭ Ma'lumot yo'q", data('x'))] : [])];
  return options.length || rest.length ? { inline_keyboard: [...options, ...(rest.length ? [rest] : [])] } : undefined;
}

export const rowHtml = (n: NotebookRecord, r: Pick<NoteRow, 'day' | 'values'>): string => [headOf(n, r.day), ...n.columns.map(c => `• ${esc(c.name)}: <b>${esc(valueText(c, r.values[c.id]))}</b>`)].join('\n');
export const doneKeyboard = (n: NotebookRecord, a: AskRecord): InlineKeyboardMarkup =>
  ({ inline_keyboard: [[btn('✏️ Tuzatish', `${ASK_CODE}|${a.id}|e`), ...(n.mode === 'log' ? [btn('➕ Yana yozish', `${ASK_CODE}|${a.id}|m`)] : [])]] });
/** «Qaysi birini tuzatamiz?» */
export const pickKeyboard = (n: NotebookRecord, a: AskRecord): InlineKeyboardMarkup =>
  ({ inline_keyboard: [...pairs(n.columns.map((c, i) => btn(c.name, `${ASK_CODE}|${a.id}|f${i}`))), [btn('↩️ Orqaga', `${ASK_CODE}|${a.id}|b`)]] });

// ─── Yuborish ─────────────────────────────────────────────────────────────────

export async function say(chatId: string, html: string, keyboard?: InlineKeyboardMarkup, silent?: boolean): Promise<number> {
  const out = teamOutletNow();
  if (!out) throw new Error('Telegram bot ulanmagan');
  return out.send(chatId, html, keyboard, silent);
}
/** Eski savol: tugmalari olinadi, javobi yoziladi. Yordamchi ish — yetmasa ham oqim to'xtamaydi */
export function settleQuestion(chatId: string, messageId: number | null, html: string, keyboard?: InlineKeyboardMarkup): void {
  if (messageId) void teamOutletNow()?.edit(chatId, messageId, html, keyboard).catch(() => {});
}

// ─── /daftar ──────────────────────────────────────────────────────────────────

interface Entry { n: NotebookRecord; day: string; written: boolean }
function entriesOf(n: NotebookRecord, p: Person, now: Date): { line: string; entries: Entry[] } {
  const today = iso(now), main = n.ask?.yesterday ? iso(addDays(now, -1)) : today;
  if (n.mode === 'log') {
    const count = rows.onDay(n.id, today).filter(r => r.personId === p.id).length;
    return { line: `bugun ${count} ta yozuv`, entries: [{ n, day: today, written: false }] };
  }
  const missed = asks.between(n.id, iso(addDays(now, -MISSED_DAYS)), today)
    .filter(a => a.personId === p.id && a.day !== main && (a.status === 'missed' || a.status === 'unreachable') && !rows.of(n.id, p.id, a.day)).map(a => a.day).slice(-MISSED_SHOWN);
  const written = !!rows.of(n.id, p.id, main);
  return {
    line: `${dayText(main)}: ${written ? 'yozilgan ✅' : 'hali yozilmagan'}${missed.length ? `; qolib ketgan: ${missed.map(dayText).join(', ')}` : ''}`,
    entries: [{ n, day: main, written }, ...missed.map(day => ({ n, day, written: false }))],
  };
}

export interface NoteMenu { html: string; keyboard?: InlineKeyboardMarkup; /** Bitta daftar va bitta yozilmagan kun: ro'yxat kerak emas */ only: { n: NotebookRecord; day: string } | null }
export function menuOf(bizId: string, p: Person, now: Date): NoteMenu {
  const mine = notebooks.list(bizId).filter(n => n.active && n.people.includes(p.id));
  if (!mine.length) {
    return { only: null, html: p.id === OWNER ? "Siz to'ldiradigan daftar yo'q. Menga ayting — masalan, «har kuni savdo va xarajatni yozib boraylik» — ochib beraman. Bor daftarlar panelda: «Daftarlar»." : "Sizga biriktirilgan daftar yo'q." };
  }
  const list = mine.map(n => ({ n, ...entriesOf(n, p, now) })), entries = list.flatMap(x => x.entries);
  const only = entries.length === 1 && !entries[0].written ? entries[0] : null;
  return {
    only, html: `📒 <b>Daftarlar</b>\n${list.map(x => `• <b>${esc(x.n.name)}</b> — ${x.line}`).join('\n')}`,
    keyboard: { inline_keyboard: entries.map(e => [btn(`${e.written ? '✅' : e.n.mode === 'log' ? '➕' : '✍️'} ${e.n.name} · ${dayText(e.day)}`, `${DAY_CODE}|${e.n.id}|${e.day}`)]) },
  };
}
