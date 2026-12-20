/**
 * Bosqichli ishonch (server/outreach/): Palantir mijozlarga egasining tugmasisiz yozadigan xabar turlari. Turni kod aniqlaydi
 * (model emas). Server ham, panel (Sozlamalar → Ruxsatlar) ham shu ro'yxatdan foydalanadi.
 */
export type FollowKind = 'step' | 'silent';
export const FOLLOW_KINDS: readonly FollowKind[] = ['step', 'silent'];

/** title — jadvalda; ask — «… endi o'zim yozaymi?» savolining boshi */
export const FOLLOW_KIND: Record<FollowKind, { title: string; hint: string; ask: string }> = {
  step: { title: 'Kelishilgan kunda yozish', hint: 'Keyingi qadami bugunga qo\'yilgan mijozga', ask: 'Kelishilgan kuni mijozga' },
  silent: { title: 'Jim qolgan mijozga qayta yozish', hint: 'Yozishib, keyin jim qolgan mijozga', ask: 'Jim qolgan mijozlarga' },
};

export const isFollowKind = (v: unknown): v is FollowKind => typeof v === 'string' && (FOLLOW_KINDS as readonly string[]).includes(v);

/** Bir kunda o'zi yozadigan mijozlar soni — panelda tanlanadi */
export const PER_DAY_CHOICES: readonly number[] = [3, 5, 10, 20];

/** approved — ketma-ket o'zgartirilmay yuborilgani (need gacha); canEnable — egasi yoqa oladi; stopped — Palantir o'zi to'xtatgan bo'lsa, sababi */
export interface OwnSendingRow { kind: FollowKind; approved: number; need: number; on: boolean; canEnable: boolean; stopped: string | null }
export interface OwnSendingView { rows: OwnSendingRow[]; perDay: number; sentToday: number }

/** Oxirgi kunlarda mijozlarga ketgan ishlar: own — odam tugmasisiz, human — odam bosgan yoki o'zi yozgan; percent — ish bo'lmasa null */
export interface OwnShare { days: number; own: number; human: number; percent: number | null; parts: { label: string; own: number; human: number }[] }
