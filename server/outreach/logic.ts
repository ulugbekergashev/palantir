/**
 * Bosqichli ishonch — sof qoidalar (bazaga tegmaydi). Egasi bir turdagi xabarni ketma-ket NEED marta o'zgartirmay yuborsa, Palantir shu
 * turni o'zi yuborishni taklif qiladi. Yuborishdan oldin matn tekshiriladi: mijozga javobdagi himoyalar (inbox/offerGuard, factGuard) va
 * pul gapi — shubhali bo'lsa, xabar avvalgidek karta bo'lib egasiga boradi.
 */
import type { FollowKind } from '../../src/lib/outreach';
import { claimsBooking, unknownNumber, unsupportedOffer } from '../inbox/offerGuard';
import { unknownFact } from '../inbox/factGuard';
import { unknownLink } from '../toolkit';

/** Ketma-ket shuncha tasdiq — ishonch yetarli */
export const NEED = 10;
export const OFFER_AGAIN_DAYS = 7;
export const DEFAULT_PER_DAY = 5, MAX_PER_DAY = 20;
/** O'zi yozgan mijozga keyingi o'z xabari — shuncha kundan keyin (klinikada «jim qoldi» 1 kunda boshlanadi: har kuni yozib bezdirmasin) */
export const REST_DAYS = 3;
/** Oxirgi STOP_WINDOW ta o'z xabaridan shunchasi «yozmang» bo'lsa — o'zi to'xtaydi */
export const STOP_AFTER = 2, STOP_WINDOW = 20;
export const DAY_MS = 86_400_000;

export type Decision = 'sent' | 'cancelled';
/** Yangisidan boshlab ketma-ket nechta tasdiqlangan (bekor qilingani sanoqni uzadi) */
export function streakOf(newestFirst: readonly Decision[]): number {
  const i = newestFirst.indexOf('cancelled');
  return i < 0 ? newestFirst.length : i;
}

/**
 * Xabar turi: mijozning keyingi qadami bugun yoki o'tgan — «step»; followDays kundan beri yozishma yo'q — «silent»; aks holda tursiz
 * (har doim egasi tasdiqlaydi). lastAt — yozishmadagi oxirgi xabar: kartaning o'zgargan vaqti emas (uni model o'zi yangilaydi)
 */
export function followKind(l: { nextAt: string | null; lastAt: string | null }, now: Date, followDays: number): FollowKind | null {
  const two = (n: number) => String(n).padStart(2, '0');
  const endOfDay = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}T23:59`;
  if (l.nextAt && l.nextAt <= endOfDay) return 'step';
  return l.lastAt && now.getTime() - Date.parse(l.lastAt) >= followDays * DAY_MS ? 'silent' : null;
}

/** Pul gapi (qarz, to'lov): raqamsiz bo'lsa ham — doim egasi orqali */
const MONEY = /qarz|to'lov|to'la(ng|b|sh|y|nma)|қарз|тўлов|тўла(нг|б|ш|й)|долг|задолж|оплат|плат[её]ж/i;

/** Matnni o'zi yuborib bo'lmasa — sababi (egasi kartada ko'radi). told — egasi aytgan narx va va'dalar, all — butun bilim (raqam, havola, fakt) */
export function contentBlock(text: string, known: { told: string; all: string }): string | null {
  const plain = text.replace(/[ʻʼ’‘`´]/g, "'");
  if (unknownLink(text, known.all)) return "matnda bilimda yo'q havola yoki akkaunt bor";
  if (unknownNumber(text, known.all)) return "matnda bilimda yo'q telefon yoki karta raqami bor";
  if (unsupportedOffer(text, known.told)) return "matnda siz aytmagan narx, chegirma yoki sovg'a bor";
  if (MONEY.test(plain)) return "gap to'lov yoki qarz haqida";
  if (claimsBooking(text)) return "matnda aniq vaqt yoki qabul va'da qilingan";
  const fact = unknownFact(text, known.all);
  return fact ? `matndagi ${fact} bilimda yo'q` : null;
}

const nameKey = (s: string | null): string => (s ?? '').trim().split(/\s+/)[0]?.toLowerCase().replace(/[ʻʼ’‘`´]/g, "'") ?? '';
/** Matnda shu paytda tayyorlanayotgan BOSHQA mijozning ismi bormi (model ikki mijozni adashtirgan) */
export function namesOther(text: string, self: string | null, others: readonly (string | null)[]): boolean {
  const mine = nameKey(self);
  const words = new Set(text.toLowerCase().replace(/[ʻʼ’‘`´]/g, "'").match(/[\p{L}']+/gu) ?? []);
  return others.map(nameKey).some(n => n.length >= 3 && n !== mine && words.has(n));
}
