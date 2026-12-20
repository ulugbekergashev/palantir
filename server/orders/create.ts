/**
 * Topshiriq yaratishdan oldingi tekshiruvlar — panel (routes.ts) va suhbatdagi qoida (drafts.ts) bitta shu yerdan o'tadi:
 * xodimda joy bormi, doimiy ko'rsatmalar sig'adimi, kamera va zona shu biznesnikimi.
 */
import type { AgentOrder, OrderMember, OrderSpec } from '../../src/types';
import { cameras, conversations } from '../db';
import { MIN_LOOK_EVERY } from './logic';
import { MAX_ORDERS, STANDING_LIMIT, orders } from './store';
import { forgetWatchCache } from './watch';

/** Yaratib bo'lmasa — egasiga tushunarli sabab, bo'lsa — null. replaced — o'rni bosiladigan topshiriq: uning joyi bo'shaydi */
export function orderProblem(bizId: string, member: OrderMember, text: string, spec: OrderSpec, replaced?: AgentOrder | null): string | null {
  const freed = replaced?.member === member ? replaced : null;
  if (orders.count(bizId, member) - (freed ? 1 : 0) >= MAX_ORDERS) return `Bitta xodimga ${MAX_ORDERS} tadan ko'p topshiriq berilmaydi`;
  if (spec.kind === 'standing' && !orders.standingFits(bizId, member, text, freed?.id)) {
    return `Doimiy ko'rsatmalar to'ldi (jami ${STANDING_LIMIT} belgigacha) — keraksizini o'chiring yoki qisqartiring, aks holda eskisi e'tiborga olinmay qoladi`;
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
