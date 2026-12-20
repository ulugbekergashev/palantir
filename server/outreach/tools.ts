/** Egasi gap bilan boshqaradi: «mijozlarga o'zing yozma», «kuniga 3 tadan oshmasin», «yana o'zing yozaver» (outreach/store.ts) */
import { z } from 'zod';
import { FOLLOW_KIND, FOLLOW_KINDS, type FollowKind } from '../../src/lib/outreach';
import { businesses } from '../db';
import { notifyOwner } from '../inbox/core';
import { ToolError, assertOwnWords, def, type ToolCtx } from '../toolkit';
import { MAX_PER_DAY } from './logic';
import { offerCard } from './offer';
import { OwnSendingError, ownSending } from './store';

const state = (bizId: string) => {
  const v = ownSending.view(bizId);
  return {
    per_day: v.perDay, sent_today: v.sentToday,
    kinds: v.rows.map(r => ({ kind: r.kind, title: FOLLOW_KIND[r.kind].title, sends_by_itself: r.on, approved_in_a_row: `${r.approved}/${r.need}`, ...(r.stopped ? { stopped_because: r.stopped } : {}) })),
  };
};

function limit(ctx: ToolCtx, n: number | undefined): void {
  if (n === undefined) throw new ToolError("per_day kerak — kuniga nechta");
  // Kamaytirish har doim mumkin; oshirish — faqat egasining o'z gapi bilan (mijoz matni chegarani ko'tarmasin)
  if (n > ownSending.perDay(ctx.biz.id)) assertOwnWords(ctx);
  ownSending.setPerDay(ctx.biz.id, n);
}

/** Yoqish faqat tugma bilan: model egasiga karta yuboradi, xolos */
async function start(ctx: ToolCtx, kinds: readonly FollowKind[]): Promise<string[]> {
  assertOwnWords(ctx);
  const biz = businesses.byId(ctx.biz.id) ?? ctx.biz;
  return Promise.all(kinds.map(async k => {
    const row = ownSending.row(biz.id, k);
    const title = FOLLOW_KIND[k].title;
    if (row.on) return `${title}: already on`;
    if (!row.canEnable) return `${title}: not yet — the owner has sent ${row.approved}/${row.need} messages of this kind unchanged in a row; at ${row.need} Palantir offers it`;
    const card = offerCard(biz.id, k);
    const shown = await notifyOwner(biz, card.html, card.keyboard);
    return `${title}: ${shown ? 'a card with a «Ha» button was sent to the owner in Telegram' : "the owner can switch it on in Sozlamalar → Ruxsatlar"}`;
  }));
}

export const OWN_DEFS = {
  own_messages: def({
    description: `Messages to customers that Palantir sends BY ITSELF, without the owner's tap, during its morning preparation. Only two kinds exist: step (the customer's agreed next step is due) and silent (the customer went quiet). Use it when the owner says things like "stop writing to customers yourself", "no more than 3 a day", "go ahead and write to them yourself", or asks what you send without them. action: status; stop — at once (omit kind for both); limit — per_day; start — only sends the owner a card with a button, it never switches anything on. Every other message still needs the owner's "Yuborish".`,
    input: z.object({
      action: z.enum(['status', 'stop', 'limit', 'start']),
      kind: z.enum(['step', 'silent']).optional(),
      per_day: z.number().int().min(1).max(MAX_PER_DAY).optional(),
    }),
    run: async (i, ctx) => {
      const kinds = i.kind ? [i.kind] : FOLLOW_KINDS;
      try {
        if (i.action === 'stop') for (const k of kinds) ownSending.set(ctx.biz.id, k, false);
        if (i.action === 'limit') limit(ctx, i.per_day);
        const result = i.action === 'start' ? await start(ctx, kinds) : undefined;
        return { ...(result ? { result } : {}), ...state(ctx.biz.id) };
      } catch (e) {
        if (e instanceof OwnSendingError) throw new ToolError(e.message);
        throw e;
      }
    },
  }),
};
