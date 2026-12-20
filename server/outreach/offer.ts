/** Bosqichli ishonch: egasiga «endi o'zim yozaymi?» taklifi, uning tugmalari va kechki hisobot (kimga nima yozilgani) */
import type { InlineKeyboardMarkup } from 'telegraf/types';
import { FOLLOW_KIND, isFollowKind, type FollowKind } from '../../src/lib/outreach';
import { leads } from '../db';
import { DAY_MS, NEED, OFFER_AGAIN_DAYS } from './logic';
import { OwnSendingError, ownSending } from './store';

/** Telegram tugmasi: ow|on:silent — o'zi yozsin, ow|no:silent — hozircha yo'q */
export const OWN_CODE = 'ow';
const DIGEST_ROWS = 10, DIGEST_TEXT = 120;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** Taklif kartasi (vaqtini tekshirmaydi: egasi o'zi so'raganda ham shu) */
export function offerCard(bizId: string, kind: FollowKind): { html: string; keyboard: InlineKeyboardMarkup } {
  return {
    html: `🤝 <b>${FOLLOW_KIND[kind].ask} endi o'zim yozaymi?</b>\n\nShu turdagi xabarlarimni ketma-ket ${NEED} marta o'zgartirmay yubordingiz. «Ha» desangiz:\n`
      + `• ertalab tayyorlagan shunday xabarni tugmangizsiz o'zim yuboraman — kuniga ko'pi bilan ${ownSending.perDay(bizId)} ta, har biri bitta mijozga;\n`
      + "• matnda siz aytmagan narx, chegirma, havola yoki pul gapi bo'lsa, mijoz javob kutayotgan bo'lsa — avvalgidek sizdan so'rayman;\n"
      + "• kimga nima yozganimni kechqurun aytaman.\n\nTo'xtatish: «mijozlarga o'zing yozma» deng yoki Sozlamalar → Ruxsatlar.",
    keyboard: { inline_keyboard: [[
      { text: "✅ Ha, o'zing yoz", callback_data: `${OWN_CODE}|on:${kind}` },
      { text: "Hozircha yo'q", callback_data: `${OWN_CODE}|no:${kind}` },
    ]] },
  };
}

/** Taklif vaqti keldimi: ishonch yetarli, hali yoqilmagan, oxirgi taklifdan OFFER_AGAIN_DAYS o'tgan. Qaytarsa — vaqti yozib qo'yiladi */
export function ownOffer(bizId: string, kind: FollowKind, now = new Date()): ReturnType<typeof offerCard> | null {
  const row = ownSending.row(bizId, kind);
  if (row.on || row.approved < NEED) return null;
  const last = ownSending.offeredAt(bizId, kind);
  if (last && now.getTime() - Date.parse(last) < OFFER_AGAIN_DAYS * DAY_MS) return null;
  ownSending.markOffered(bizId, kind, now);
  return offerCard(bizId, kind);
}

/** Taklif tugmasi bosildi (faqat egasi — botButtons.ts). on — tur endi yoqiq */
export function ownButton(bizId: string, data: string): { on: boolean; text: string } {
  const [verb, kind] = data.split(':');
  if (!isFollowKind(kind)) return { on: false, text: 'Bu tugma eskirgan' };
  if (verb !== 'on') return { on: false, text: "Mayli — bu xabarlarni siz tasdiqlaysiz" };
  try {
    ownSending.set(bizId, kind, true);
    return { on: true, text: "✅ Endi bunday xabarlarni o'zim yuboraman, kechqurun hisobot beraman" };
  } catch (e) {
    if (e instanceof OwnSendingError) return { on: false, text: e.message };
    throw e;
  }
}

/** Kechki xabarga qism (evening.ts): oxirgi hisobotdan beri kimga nima yozilgani; bo'lmasa — null */
export function ownDigest(bizId: string): string | null {
  const rows = ownSending.sinceDigest(bizId);
  if (!rows.length) return null;
  const lines = rows.slice(0, DIGEST_ROWS).map(r => {
    const l = leads.get(bizId, r.leadId);
    const who = l?.name ?? (l?.username ? `@${l.username}` : l?.phone ?? 'Mijoz');
    return `• ${esc(who)} — ${r.delivered ? `<i>«${esc(cut(r.text, DIGEST_TEXT))}»</i>` : "⚠️ yetmadi, o'zingiz bog'laning"}`;
  });
  const ok = rows.filter(r => r.delivered).length;
  return [`✉️ <b>Tugmangizsiz o'zim yozdim: ${ok} ta</b>`, ...lines, ...(rows.length > DIGEST_ROWS ? [`… yana ${rows.length - DIGEST_ROWS} ta — jurnalda`] : []),
    "To'xtatish: «mijozlarga o'zing yozma» deng."].join('\n');
}
