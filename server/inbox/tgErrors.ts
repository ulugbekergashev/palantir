/**
 * Telegram xatosi → egasiga tushunarli o'zbekcha sabab. Telegram inglizcha javob beradi («403: Forbidden: bot was blocked by the user») —
 * egasi buni tugma ostidagi oynada xom holida ko'rardi (2026-12-19).
 */

/** Mijoz botni bloklaganini bildiradigan xato (yuborishda 403) */
export const isBlockedError = (e: unknown): boolean => /bot was blocked by the user/i.test(String((e as Error)?.message ?? e));

/** who — kimga yozilayotgan edi (ism yoki @nom); bilinmasa «Mijoz» */
export function tgErrorText(e: unknown, who = 'Mijoz'): string {
  const raw = String((e as Error)?.message ?? e);
  if (isBlockedError(raw)) return `${who} botni bloklagan — unga bot orqali yozib bo'lmaydi. Raqami bo'lsa, qo'ng'iroq qiling`;
  if (/user is deactivated/i.test(raw)) return `${who}ning Telegram akkaunti o'chirilgan — unga yozib bo'lmaydi`;
  if (/chat not found|PEER_ID_INVALID|bot can't initiate conversation/i.test(raw)) return `${who} botni ochmagan — bot unga birinchi bo'lib yoza olmaydi`;
  const wait = /retry after (\d+)/i.exec(raw)?.[1];
  if (wait) return `Telegram vaqtincha cheklov qo'ydi — ${wait} soniyadan keyin qayta urinib ko'ring`;
  if (/message is too long/i.test(raw)) return "Xabar juda uzun — qisqartirib qayta yuboring";
  return raw;
}
