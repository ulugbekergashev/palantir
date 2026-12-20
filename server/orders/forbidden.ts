/**
 * Qoidaga qo'yilmaydigan buyruq (sof): pul to'lash, o'tkazish, xarid (egasi qarori 2026-11-16 — pul zonasi kodda yopiq). Xodimda bunday asbob yo'q,
 * lekin qoida «to'lab turaman» deb ro'yxatda tursa, egasi unga ishonib qolardi. Faqat buyruq ushlanadi: «to'lov tushsa ayt»,
 * «to'lash kerakligini eslat», mijozga «kartaga o'tkazing» deb javob berish — mumkin.
 */
const DO = "(?:ing|gin|sin|aver(?:ing|sin)?)?", DOING = "(?:ber|yubor|qo'y|tur)(?:ing|gin|sin|aver)?", END = "(?![\\p{L}'])(?![»\"”]*\\s+de(?:b|ng|gin)?(?!\\p{L}))";
const COMMANDS = [
  new RegExp(`(?<![\\p{L}'])(?:pul|summa|oylik|maosh|avans|to'lov|qarz|bonus)(?:ni|ini|imni|ingni|larni|larini)?(?![\\p{L}'])[^.!?;\\n]{0,50}?(?<![\\p{L}'])o'tkaz(?:${DO}|ib ${DOING})${END}`, 'iu'),
  new RegExp(`(?<![\\p{L}'])to'la(?:ng|gin|sin|yver(?:ing|sin)?|b ${DOING})${END}`, 'iu'),
  new RegExp(`(?<![\\p{L}'])(?:sotib ol|xarid qil)(?:${DO}|ib ${DOING})${END}`, 'iu'),
  /(?<!\p{L})(?:оплати|оплачивай|заплати|плати|переведи|переводи|купи|покупай)(?:те)?(?!\p{L})/iu,
];
const REMIND = /eslat|напомни|напоминай/iu;
const plain = (s: string): string => s.replace(/[ʻʼ’‘`´]/g, "'");

export const movesMoney = (rule: string): boolean => plain(rule).split(/[.!?;\n]+/).some(part => !REMIND.test(part) && COMMANDS.some(r => r.test(part)));
export const MONEY_RULE = "Pul to'lash, o'tkazish va xaridni AI qilmaydi (pul zonasi yopiq) — bunday qoida qo'yilmaydi. Yaqin yo'li: to'lov kunini eslatadigan yoki to'lov tushganini aytadigan qoida.";
