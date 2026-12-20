/**
 * Mijozlarga tayyorlangan xabarni yuborish — bitta yo'l: egasi yoki xodim tugma bosganda ham, Palantir o'zi yuborganda ham.
 * O'zi yuborish shartlari (ownBlock) hammasi kodda: model faqat matn yozadi, kimga va mumkinmi — kod hal qiladi.
 */
import { FOLLOW_KIND, type FollowKind } from '../../src/lib/outreach';
import { businesses, inbox, leads, outbound, replies, type BusinessRow, type LeadRow, type OutboundRow } from '../db';
import { env } from '../env';
import { knownText, toldText } from '../brain/known';
import { canReach, notifyOwner, sendToLead } from '../inbox/core';
import { awaitingReply, isHold } from '../inbox/hold';
import { windowRule } from '../inbox/igRules';
import { isNight, type DayHours } from '../requests/timing';
import { optOuts } from '../serviceStore';
import { STOP_AFTER, contentBlock, namesOther } from './logic';
import { ownSending } from './store';

const GAP_MS = 40;
const THREAD = 30;

/** Yuboradi: avval holat o'zgaradi — ikki marta bosilsa ham bir marta ketadi. «Yozmang» degan va yozib bo'lmaydigan mijoz o'tkaziladi */
export async function sendOutbound(biz: BusinessRow, id: string, by: 'owner' | 'staff' | 'palantir'): Promise<{ sent: number; failed: number }> {
  const o = outbound.get(biz.id, id);
  if (!o) throw new Error('Xabar topilmadi');
  if (!outbound.finish(biz.id, id, 'sent', by)) throw new Error(o.status === 'sent' ? 'Allaqachon yuborilgan' : 'Bekor qilingan');
  let sent = 0, failed = 0;
  for (const lid of o.leadIds) {
    const l = leads.get(biz.id, lid);
    // «Boshqa yozmang» degan mijoz — tayyorlangandan keyin aytgan bo'lsa ham yuborilmaydi (E10)
    if (!l?.reachable || optOuts.has(biz.id, l.id)) continue;
    try {
      await sendToLead(biz, l, o.text, 'palantir');
      sent++;
    } catch (e) {
      failed++;
      console.warn('[xabar] mijozga yetmadi:', l.id, (e as Error).message);
    }
    await new Promise(r => setTimeout(r, GAP_MS));
  }
  outbound.setSentCount(biz.id, id, sent);
  return { sent, failed };
}

export function cancelOutbound(biz: BusinessRow, id: string, by: 'owner' | 'staff'): void {
  const o = outbound.get(biz.id, id);
  if (!o) throw new Error('Xabar topilmadi');
  if (!outbound.finish(biz.id, id, 'cancelled', by)) throw new Error(o.status === 'sent' ? 'Allaqachon yuborilgan' : 'Bekor qilingan');
}

export interface OwnContext { now?: Date; hours?: DayHours; /** Shu tayyorgarlikdagi boshqa mijozlar (model ismlarni adashtirmasin) */ others?: readonly string[] }

/** Palantir bu mijozga hozir o'zi yoza oladimi: yo'q bo'lsa — sababi (kartada egasiga ko'rinadi) */
export function ownBlock(biz: BusinessRow, lead: LeadRow, kind: FollowKind, text: string, ctx: OwnContext = {}): string | null {
  const now = ctx.now ?? new Date();
  if (!ownSending.kindsOn(biz.id).includes(kind)) return 'bu turdagi xabarni siz tasdiqlaysiz';
  if (optOuts.has(biz.id, lead.id)) return 'mijoz «yozmang» degan';
  if (isNight(now, ctx.hours ?? env.requestHours)) return "kechasi o'zim yozmayman";
  if (ownSending.sentToday(biz.id, now) >= ownSending.perDay(biz.id)) return "bugungi chegara to'ldi";
  if (ownSending.resting(biz.id, now).has(lead.id)) return "bu mijozga yaqinda o'zim yozganman";
  // Instagram mijoz yozganidan 24 soat o'tgach AI xabarini qabul qilmaydi
  const igClosed = lead.channel === 'instagram' && windowRule(lead.lastInboundAt, now.getTime(), false) !== 'open';
  if (igClosed || !canReach(biz, lead)) return "mijozga hozir yozib bo'lmaydi";
  const thread = inbox.thread(biz.id, lead.id, THREAD);
  if (awaitingReply(thread) || replies.open(biz.id, lead.id).length) return 'mijoz javob kutyapti — avval uning savoliga javob kerak';
  const others = (ctx.others ?? []).filter(id => id !== lead.id).map(id => leads.get(biz.id, id)?.name ?? null);
  if (namesOther(text, lead.name, others)) return 'matnda boshqa mijozning ismi bor';
  // Bilim va shu suhbatda odam yozgani. Mijozning o'z gapi va Palantir yozgani «ma'lum» emas (replier.ts bilan bir xil qoida)
  const ours = thread.filter(m => m.by === 'owner' && !isHold(m)).map(m => m.text).join('\n');
  return contentBlock(text, { told: `${toldText(biz)}\n${ours}`, all: `${knownText(biz)}\n${ours}` });
}

/** «Yozmang» deganlar ko'paysa — tur o'zi to'xtaydi va egasiga aytiladi. Qaytadi: to'xtadimi */
async function stoppedByCustomers(biz: BusinessRow, kind: FollowKind): Promise<boolean> {
  const { out, of } = ownSending.optedOut(biz.id, kind);
  if (out < STOP_AFTER) return false;
  ownSending.stop(biz.id, kind, `oxirgi ${of} ta mijozdan ${out} tasi «yozmang» dedi`);
  await notifyOwner(biz, `🛑 <b>${FOLLOW_KIND[kind].title}: o'zim yozishni to'xtatdim</b>\n\nOxirgi ${of} ta mijozdan ${out} ta odam «boshqa yozmang» dedi. `
    + 'Endi bu xabarlarni yana siz tasdiqlaysiz.').catch(e => console.error("[o'zi yuborish] egasiga:", (e as Error).message));
  return true;
}

/** Ertalabki tayyorgarlikdagi xabar: mumkin bo'lsa — o'zi yuboradi; bo'lmasa — qoralama (sababi bilan) egasiga */
export async function draftOrSend(biz: BusinessRow, lead: LeadRow, text: string, kind: FollowKind, others: readonly string[]): Promise<{ row: OutboundRow; own: boolean }> {
  const fresh = businesses.byId(biz.id) ?? biz;
  const on = ownSending.kindsOn(fresh.id).includes(kind) && !(await stoppedByCustomers(fresh, kind));
  const block = on ? ownBlock(fresh, lead, kind, text, { others }) : null;
  const row = outbound.create(fresh.id, text, [lead.id], { kind, note: block });
  if (!on || block) return { row, own: false };
  await sendOutbound(fresh, row.id, 'palantir');
  return { row: outbound.get(fresh.id, row.id)!, own: true };
}
