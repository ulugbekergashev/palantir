/**
 * Palantir botining o'zi: Telegram'dagi ko'rinadigan nomi va @username. Bot ulanganda (bot.ts: getMe) yoziladi; yordamchi ko'rsatmasida
 * ishlatiladi — egasi «mijoz qayerga yozgan?», «bu qaysi bot?» desa, yordamchi aniq aytadi. Alohida modul: agent.ts bot.ts ni import qilmasin.
 */
export interface BotIdentity { username: string; name: string }

/** Havolasiz kelgan mijoz manbasi (bot.ts: customerLead) */
export const NO_LINK_SOURCE = 'Telegram (havolasiz)';

let current: BotIdentity | null = null;

export const setBotIdentity = (me: BotIdentity | null): void => { current = me; };
export const botIdentity = (): BotIdentity | null => current;

/** Yordamchi ko'rsatmasidagi blok (bot hali ulanmagan bo'lsa — bo'sh) */
export function botBlock(): string {
  if (!current) return '';
  return `<telegram_bot>
The business's Telegram bot is @${current.username} (name shown in Telegram: «${current.name}»). It is the only bot of this installation: the owner talks to you in this same bot, staff get request cards in it, and customers who open it write to it (channel «Telegram bot»).
A Telegram bot is public: anyone can find it through Telegram's search by its name or @username, without any link. A customer whose source is «${NO_LINK_SOURCE}» opened the bot without a link — they most likely found it through Telegram search (for example by searching the owner's name), not through anything the owner shared. When the owner asks where a customer wrote or how they found the bot, say this plainly.
</telegram_bot>`;
}
