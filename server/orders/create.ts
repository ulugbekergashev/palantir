/**
 * Topshiriq yaratishdan oldingi tekshiruvlar — panel (routes.ts) va suhbatdagi qoida (drafts.ts) bitta shu yerdan o'tadi:
 * xodimda joy bormi, doimiy ko'rsatmalar sig'adimi, kamera va zona shu biznesnikimi, signal o'qiydigan ma'lumot ulanganmi.
 */
import type { AgentOrder, OrderMember, OrderSpec } from '../../src/types';
import { TEAM_NAME, crewHas } from '../../src/lib/crew';
import { shortDate } from '../../src/lib/week';
import { businesses, cameras, conversations, type BusinessRow } from '../db';
import { MONEY_RULE, movesMoney } from './forbidden';
import { ruleHistory, type Who } from './history';
import { KINDS, MIN_LOOK_EVERY } from './logic';
import { isSignal, signalNeeds } from './signals/spec';
import { missingFor } from './sources';
import { MAX_ORDERS, STANDING_LIMIT, orders } from './store';
import { forgetWatchCache } from './watch';

/** Yaratib bo'lmasa — egasiga tushunarli sabab, bo'lsa — null. replaced — o'rni bosiladigan topshiriq: uning joyi bo'shaydi */
export function orderProblem(bizId: string, member: OrderMember, text: string, spec: OrderSpec, replaced?: AgentOrder | null): string | null {
  const freed = replaced?.member === member ? replaced : null;
  if (orders.count(bizId, member) - (freed ? 1 : 0) >= MAX_ORDERS) return `Bitta xodimga ${MAX_ORDERS} tadan ko'p topshiriq berilmaydi`;
  if (spec.kind === 'standing' && !orders.standingFits(bizId, member, text, freed?.id)) {
    return `Doimiy ko'rsatmalar to'ldi (jami ${STANDING_LIMIT} belgigacha) — keraksizini o'chiring yoki qisqartiring, aks holda eskisi e'tiborga olinmay qoladi`;
  }
  if (movesMoney(text)) return MONEY_RULE;
  if (isSignal(spec)) {
    if (!KINDS[member].includes(spec.kind)) return `${TEAM_NAME[member]} bunday qoidani bajarmaydi — Yordamchi, AI administrator yoki Tahlilchiga bering`;
    const biz = businesses.byId(bizId);
    return (biz && missingFor(biz, member, signalNeeds(spec), spec.kind)[0]) ?? null;
  }
  if (spec.kind !== 'watch' && spec.kind !== 'look') return null;
  if (member !== 'kuzatuvchi') return "Kamera topshirig'i faqat Kuzatuvchiga";
  if (spec.cameraId) {
    const cam = cameras.get(bizId, spec.cameraId);
    if (!cam) return 'Kamera topilmadi';
    if (spec.kind === 'watch' && spec.zoneId && !cam.zones.some(z => z.id === spec.zoneId)) return 'Zona topilmadi';
  }
  if (spec.kind === 'look' && !spec.at && spec.everyMin < MIN_LOOK_EVERY) return `AI ko'zi ${MIN_LOOK_EVERY} daqiqadan tez-tez qaramaydi`;
  return null;
}

/** Topshiriq o'zgardi: kamera qoidalari darhol yangisini ko'rsin, suhbat esa yangi ko'rsatma bilan boshlansin */
export const ordersChanged = (bizId: string, orderId?: string): void => { forgetWatchCache(orderId); conversations.reset(bizId); };

/** Tarixdagi holatni qaytarish (panelda egasining bosgani — roziligi). Qoida o'chirilgan bo'lsa — o'z id'si bilan qaytadi */
export function restoreRule(biz: BusinessRow, historyId: string, who: Who): { order: AgentOrder } | { error: string } {
  const h = ruleHistory.get(biz.id, historyId), s = h?.before;
  if (!h || !s) return { error: "Qaytariladigan holat yo'q" };
  const now = orders.get(biz.id, h.orderId), note = `Tarixdan qaytarildi (${shortDate(h.at)} holati)`;
  const same = now && now.member === s.member && now.text === s.text && now.summary === s.summary && JSON.stringify(now.spec) === JSON.stringify(s.spec);
  if (same && now.active === s.active) return { error: 'Qoida hozir ham xuddi shunday' };
  if (!crewHas(biz, s.member)) return { error: `${TEAM_NAME[s.member]} jamoada yo'q — avval «+ Xodim qo'shish» orqali jamoaga oling` };
  const problem = orderProblem(biz.id, s.member, s.text, s.spec, now);
  if (problem) return { error: problem };
  if (same) orders.setActive(biz.id, now.id, s.active, who, note);
  else if (now) orders.change(biz.id, now.id, s, who, note);
  else orders.create(biz.id, s.member, s.text, s.spec, s.summary, who, { id: h.orderId, active: s.active, note });
  ordersChanged(biz.id, h.orderId);
  return { order: orders.get(biz.id, h.orderId)! };
}
