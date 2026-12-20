/**
 * Qoidadagi «egasi aytmagan» narsalar (sof): model o'zi qo'ygan summa, foiz yoki mijozga va'da egasining ko'zidan o'tib ketmasin —
 * kartada «tekshiring» deb turadi. Taqiqlanmaydi: «kamida 10 dollar sarflangandan keyin» kabi chegara foydali maslahat bo'lishi mumkin.
 */
import { numberWords } from './numberWords';

const UNIT: Record<string, number> = { ming: 1e3, 'тыс': 1e3, 'тысяч': 1e3, mln: 1e6, million: 1e6, 'млн': 1e6, 'миллион': 1e6, mlrd: 1e9, milliard: 1e9, 'млрд': 1e9 };
const UNITS = Object.keys(UNIT).sort((a, b) => b.length - a.length).join('|');
const NUMBER = `\\d{1,3}(?:[ .,]\\d{3})+(?!\\d)|\\d+(?:[.,]\\d+)?`;
/** Summa (so'm, dollar, ming, mln) yoki foiz. Soat, kun, dona — bu yerga kirmaydi: ular kartada alohida ko'rinadi */
const SUM = new RegExp(`(${NUMBER})\\s*(?:(%|foiz|процент)|(${UNITS})?\\s*(so'm|som|sum|сум|\\$|dollar|aqsh dollar|usd|доллар)|(${UNITS}))|(\\$)\\s*(${NUMBER})`, 'giu');
const ANY = new RegExp(`(${NUMBER})\\s*(${UNITS})?`, 'giu');
const plain = (s: string): string => s.replace(/[ʻʼ’‘`´]/g, "'").replace(/[\u00a0\u202f]/g, ' ');
const valueOf = (num: string, unit?: string): number => {
  const grouped = /^\d{1,3}(?:[ .,]\d{3})+$/.test(num);
  return Number(grouped ? num.replace(/[ .,]/g, '') : num.replace(',', '.')) * (unit ? UNIT[unit.toLowerCase()] ?? 1 : 1);
};
/** Chegara emas: qo'shtirnoqdagi namuna so'z («100%» deb yozma) yoki kurs ko'rinishi (1 USD = …, 1 dollar necha so'm) */
const isSample = (text: string, at: number, length: number): boolean => {
  const rest = text.slice(at + length);
  return (/["«“„']/.test(text[at - 1] ?? '') && /^["»”']/.test(rest)) || /^\p{L}*\s*(?:=|necha(?!\p{L})|qancha(?!\p{L})|сколько)/iu.test(rest);
};

const digitNumbers = (said: string): number[] => [...plain(said).matchAll(ANY)].flatMap(m => [valueOf(m[1]), valueOf(m[1], m[2])]);
/** Egasi aytgan hamma son: raqam bilan («2 mln» — 2 ham, 2 000 000 ham) yoki so'z bilan («bir yarim million») */
export const saidNumbers = (said: string): Set<number> => new Set([...digitNumbers(said), ...numberWords(said)]);

export function unsaidNumbers(written: string, said: string): string[] {
  // «Bitta lid», «bir mijoz» — summa emas: 1 faqat raqam bilan yozilgan bo'lsa aytilgan hisoblanadi
  const text = plain(written), known = new Set([...digitNumbers(said), ...[...numberWords(said)].filter(n => n !== 1)]), found = new Map<string, string>();
  for (const m of text.matchAll(SUM)) {
    const value = valueOf(m[1] ?? m[7], m[3] ?? m[5]), key = `${value}${m[2] ? '%' : ''}`;
    // «1 000 000 so'm» va «1 mln so'm» — bitta son
    if (!known.has(value) && !found.has(key) && !isSample(text, m.index, m[0].trimEnd().length)) found.set(key, m[0].trim());
  }
  return [...found.values()];
}

/** Mijozga tekin narsa va'da qiladigan so'zlar: qoida orqali ular har bir mijozga aytiladi */
const OFFER = /(?<![\p{L}'])(?:bepul|tekin(?!g?shir)|sovg'a|бесплатн|подар[ок])[\p{L}']*/giu;
/** «sovg'a yoki kafolat va'da qilma», «не обещай подарки» — taqiq, va'da emas: shu gap bo'lagining o'zida inkor bor */
const FORBIDDEN_AFTER = /^[^.!?;,\n]{0,60}?(?:\p{L}+ma(?:ng|sin|y|ydi|slik\p{L}*)?|yo'q|mumkin emas)(?![\p{L}'])/iu;
const FORBIDDEN_BEFORE = /(?<!\p{L})(?:не(?!\s+(?:забуд|забыв|только))|без)\s[^.!?;\n]{0,40}$/iu;
/** -ma bilan tugaydigan, lekin taqiq bo'lmagan so'zlar; «aytishni unutma» — aksincha, ayt degani */
const NOT_NEGATION = /(?<![\p{L}'])(?:chegirma|hamma|aylanma|yuklama|unutma(?:ng|sin)?|esdan chiqarma(?:ng|sin)?)(?![\p{L}'])/giu;
/** «(sovg'a, chegirma, kafolat) bermang», «sovg'a, chegirma yoki kafolat va'da qilma»: ro'yxatning oxiridagi taqiq hammasiga tegishli */
const LIST_TAIL = /^(?:,\s*[\p{L}']+)*(?:\s+(?:yoki|va|или|и)\s+[\p{L}']+)?\s*\)|^(?:,\s*[\p{L}']+)+\s+(?:yoki|va|или|и)\s+[\p{L}']+/iu;
const forbids = (text: string, at: number, length: number): boolean =>
  FORBIDDEN_AFTER.test(text.slice(at + length).replace(LIST_TAIL, '').replace(NOT_NEGATION, '')) || FORBIDDEN_BEFORE.test(text.slice(0, at));
const stem = (w: string): string => w.toLowerCase().slice(0, 5);
export function unsaidOffers(written: string, said: string): string[] {
  const text = plain(written), known = new Set([...plain(said).matchAll(OFFER)].map(m => stem(m[0])));
  return [...new Map([...text.matchAll(OFFER)].filter(m => !known.has(stem(m[0])) && !forbids(text, m.index, m[0].length)).map(m => [stem(m[0]), m[0].toLowerCase()])).values()];
}
