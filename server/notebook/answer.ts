/**
 * Xodimning Telegram'dagi javobi → daftar katagi (sof: bazaga, tarmoqqa va AI'ga tegmaydi). Son taxmin qilinmaydi: ikki xil o'qilsa yoki
 * odatdagidan keskin farq qilsa — qaysi biri ekani tugma bilan so'raladi. Noto'g'ri yozilgan son hisobotda to'g'ri bo'lib ko'rinadi.
 */
import type { NoteColumn, NoteValue } from '../../src/types';
import { valueText } from '../../src/lib/notebook';
import { numberWords } from '../orders/numberWords';

export const MAX_TEXT = 300;
export const MAX_NUMBER = 1e12;
/** So'mda bundan kichik summa deyarli bo'lmaydi: «450» — odatda «450 ming» */
const SMALL_MONEY = 1000;
/** Odatdagidan shuncha marta katta yoki kichik bo'lsa — qayta so'raladi */
const FAR = 5, NEAR = 3;
const MIN_HISTORY = 3;

/** ok — aniq; doubt — qaysi biri ekani so'raladi (birinchisi ehtimolrog'i); bad — sababi xodimga aytiladi */
export type Answer = { kind: 'ok'; value: NoteValue } | { kind: 'doubt'; options: number[]; why: string } | { kind: 'bad'; why: string };
const ok = (value: NoteValue): Answer => ({ kind: 'ok', value });
const bad = (why: string): Answer => ({ kind: 'bad', why });

const plain = (s: string): string => s.toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim();
const bare = (s: string): string => plain(s).replace(/[.!…]+$/, '').trim();
const ZERO = /^(?:0+|nol|yo'q|yoq|hech (?:qancha|narsa|nima|kim)|bo'lmadi|sotilmadi|qolmadi|йўқ|нол|ноль|нет|ничего|не было)(?:\s+(?:ta|dona|so'm|сум|шт|kg|кг))?$/;
const YES = /^(?:ha|xa|haa|bor|bo'ldi|keldi|bajarildi|qilindi|\+|1|да|есть|был|была|ҳа|ха|бор|✅)$/, NO = /^(?:yo'q|yoq|kelmadi|bo'lmadi|qilinmadi|-|—|0|нет|не был|не была|йўқ|❌)$/;
/** Vazn, hajm, uzunlikda «1.500» — bir yarim ham, bir ming besh yuz ham bo'ladi */
const FRACTIONAL = /^(?:kg|кг|kilo\w*|tonna|т|l|л|litr\w*|литр\w*|m|м|metr\w*|метр\w*|m2|m²|m3|gr?|г)$/i;

/** «450k», «1 200 000», «1.200.000» → numberWords tushunadigan ko'rinish */
const prepared = (s: string): string => s.replace(/(\d)\s*[kк](?![\p{L}])/giu, '$1 ming').replace(/(?<![\d.,])\d{1,3}(?:([ .,])\d{3})(?:\1\d{3})*(?![\d.,]*\d)/g, m => m.replace(/[ .,]/g, ''));

function numbersIn(text: string): number[] { return [...numberWords(prepared(text))]; }

export function parseNumber(text: string, unit: string | null): Answer {
  const s = bare(text);
  if (!s) return bad('Son bilan yozing.');
  if (ZERO.test(s)) return ok(0);
  if (/(?:^|\s)[-−–]\s*\d/.test(s)) return bad("Manfiy son yozilmaydi. Nechta yoki qancha bo'lganini yozing.");
  const found = numbersIn(s);
  if (!found.length) return bad('Sonini tushunmadim. Raqam bilan yozing, masalan: 12 yoki 450 ming.');
  if (found.length > 1 || /\d\s*[x×*+/]\s*\d/i.test(s)) return bad('Bir nechta son ko\'rdim. Bitta son yozing.');
  const value = Math.round(found[0] * 1000) / 1000;
  if (value > MAX_NUMBER) return bad("Bu son juda katta. Tekshirib, qayta yozing.");
  const split = /(?<![\d.,])(\d{1,3})[.,](\d{3})(?![\d.,]*\d)/.exec(s);
  if (split && unit && FRACTIONAL.test(unit)) return { kind: 'doubt', options: [Number(`${split[1]}.${split[2]}`), value], why: 'Ikki xil o\'qiladi' };
  return ok(value);
}

const median = (xs: readonly number[]): number => { const s = [...xs].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Odatdagiga solishtirish: history — shu ustunning oxirgi qiymatlari. Nol — dam olish kuni bo'lishi mumkin, so'ralmaydi */
export function doubtOf(c: NoteColumn, value: number, history: readonly number[]): Extract<Answer, { kind: 'doubt' }> | null {
  if (value <= 0) return null;
  const past = history.filter(v => v > 0), usual = past.length >= MIN_HISTORY ? median(past) : null;
  const shown = (n: number) => valueText(c, n);
  if (usual === null) return c.type === 'money' && (c.unit ?? "so'm") === "so'm" && value < SMALL_MONEY ? { kind: 'doubt', options: [value * 1000, value], why: 'Summa juda kichik' } : null;
  if (value <= usual * FAR && value >= usual / FAR) return null;
  const thousand = value * 1000;
  if (thousand <= usual * NEAR && thousand >= usual / NEAR) return { kind: 'doubt', options: [thousand, value], why: `Odatda ${shown(usual)} atrofida` };
  return { kind: 'doubt', options: [value], why: `Odatda ${shown(usual)} atrofida` };
}

export function parseAnswer(c: NoteColumn, text: string, history: readonly number[] = []): Answer {
  const s = bare(text);
  if (c.type === 'text') {
    const t = text.replace(/\s+/g, ' ').trim();
    return t ? ok(t.slice(0, MAX_TEXT)) : bad('Bir-ikki so\'z yozing.');
  }
  if (c.type === 'yesno') return YES.test(s) ? ok(1) : NO.test(s) ? ok(0) : bad("«Ha» yoki «Yo'q» deb javob bering.");
  if (c.type === 'choice') {
    const low = c.options.map(o => plain(o)), exact = low.indexOf(s), starts = low.flatMap((o, i) => (s.length >= 2 && (o.startsWith(s) || s.startsWith(o)) ? [i] : []));
    const at = exact >= 0 ? exact : starts.length === 1 ? starts[0] : -1;
    return at >= 0 ? ok(c.options[at]) : bad(`Shulardan birini tanlang: ${c.options.join(', ')}.`);
  }
  const n = parseNumber(text, c.unit);
  return n.kind === 'ok' && typeof n.value === 'number' ? doubtOf(c, n.value, history) ?? n : n;
}

/** Hammasi bitta xabarda: har qatorga (yoki vergul bilan) bittadan, savollar tartibida. Soni to'g'ri kelmasa — null: bitta javob deb o'qiladi */
export function splitAnswers(text: string, count: number): string[] | null {
  if (count < 2) return null;
  const ways = [text.split(/\r?\n|;/), text.split(/,\s+/)].map(w => w.map(x => x.replace(/^\s*\d{1,2}[).]\s+/, '').trim()).filter(Boolean));
  return ways.find(w => w.length === count) ?? null;
}

/** Sonning yonida yoziladigan so'zlar: «12 ta», «450 ming so'm», «5 kg» */
const BESIDE = /^(?:ta|dona|so'm|som|sum|сум|сўм|шт|штук|kg|кг|litr|литр|metr|метр|\$|dollar|usd|доллар|k|к)$/;
/** Matn faqat shu ustunning qiymatidan iboratmi («12 ta», «450 ming», «ha») — egasi yordamchi bilan gaplashayotganidan farqi */
export function fitsColumn(c: NoteColumn, text: string): boolean {
  const s = bare(text);
  if (!s || c.type === 'text') return false;
  if (c.type === 'yesno' || c.type === 'choice') return parseAnswer(c, text).kind === 'ok';
  if (ZERO.test(s)) return true;
  const unit = c.unit ? plain(c.unit) : null, words = s.replace(/(\d)([\p{L}$])/gu, '$1 $2').split(' ');
  return parseNumber(text, c.unit).kind !== 'bad' && words.every(w => /^[\d.,]+$/.test(w) || w === unit || BESIDE.test(w) || numberWords(w).size > 0 || w === 'yarim');
}
