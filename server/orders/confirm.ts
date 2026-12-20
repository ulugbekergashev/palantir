/**
 * Kartani og'zaki «ha» bilan yoqish — qoida ham, daftar ham shu yerdan o'tadi. Model «rozi bo'ldi» deb o'zi qaror qilolmaydi:
 * egasining shu xabaridagi so'zlari tekshiriladi (consent.ts), karta yangi va begona matn o'qilmagan javobda tuzilgan bo'lishi kerak.
 */
import { ToolError, assertOwnWords, type ToolCtx } from '../toolkit';
import { saidYes } from './consent';

/** Og'zaki «ha» shuncha vaqtgacha kartaga tegishli deb olinadi; keyin — faqat tugma (gap boshqa narsaga tegishli bo'lishi mumkin) */
const CONFIRM_MS = 60 * 60_000;

/** what — «qoida», «daftar»; change — o'zgartirish uchun qaysi asbob */
export interface SpokenCard { id: string; guarded: boolean; createdAt: string }
export function assertSpokenYes(ctx: ToolCtx, card: SpokenCard, what: 'qoida' | 'daftar', change: string): void {
  assertOwnWords(ctx);
  const button = `egasi kartadagi «✅ Ha${what === 'qoida' ? ', yoqilsin' : ', ochilsin'}» tugmasini bossin`;
  if (ctx.ruleDrafts?.includes(card.id)) throw new ToolError(`Karta hozirgina tuzildi, egasi uni hali ko'rmagan — ${button} yoki keyingi gapida «ha» desin`);
  if (card.guarded) throw new ToolError(`Bu ${what} boshqa odamlar yozgan matn o'qilgan javobda tuzilgan — faqat tugma bilan yoqiladi: ${button}`);
  if (Date.now() - Date.parse(card.createdAt) > CONFIRM_MS) throw new ToolError(`Karta ancha oldin tuzilgan — ${button}`);
  const said = saidYes(ctx.ownerNow);
  if (said === 'yes') return;
  throw new ToolError(said === 'no' ? `Egasi rozi bo'lmadi — ${what} yoqilmaydi. Nimani o'zgartirish kerakligini bilib, yangi karta taklif qiling yoki qoldiring.`
    : `Gapda aniq rozilik yo'q (o'zgartirish, savol yoki boshqa gap bo'lishi mumkin). O'zgartirish bo'lsa — ${change} replaces bilan; rozi bo'lsa — ${button}`);
}
