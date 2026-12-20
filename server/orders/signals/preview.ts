/**
 * Kartadagi «bu qoida sizga qancha xabar yuborardi»: oxirgi 7 kunning haqiqiy ma'lumotida hisoblanadi. Egasi «Ha» bosishdan oldin
 * kuniga 30 ta xabar kelishini ko'rsin (yoki chegara hech qachon o'tilmasligini). CRM va jimlik uchun hisoblanmaydi — null.
 */
import type { SignalSpec } from '../../../src/types';
import { addDays } from '../../../src/lib/week';
import { countsBetween } from '../../analytics';
import { sql } from '../../db';
import { happened } from './data';
import { periodStart } from './logic';
import { CRM_METRICS } from './spec';
import { metricValue, METRIC_LABEL } from '../../../src/lib/orders';

const DAYS = 7, DAY_MS = 86_400_000;
/** Kuniga shundan ko'p xabar — ko'p: kartada ogohlantiriladi */
const MANY_A_DAY = 5;

const started = (bizId: string): number | null => {
  const t = sql.one('SELECT created_at AS t FROM businesses WHERE id = ?', r => sql.str(r.t), bizId);
  return t ? Date.parse(t) : null;
};

export async function previewSignal(bizId: string, s: SignalSpec, now = new Date()): Promise<string | null> {
  const t = now.getTime(), days = Math.min(DAYS, Math.floor((t - (started(bizId) ?? t)) / DAY_MS));
  if (days < 1) return null;
  if (s.kind === 'event' && s.on !== 'payment') {
    // LOOKBACK 3 kun — shuning uchun bo'laklab o'qiladi
    const keys = new Set<string>();
    for (let d = days; d > 0; d -= 2) for (const f of await happened(bizId, s, t - d * DAY_MS, t - Math.max(0, d - 2) * DAY_MS)) if (f.at <= t) keys.add(f.key);
    const n = keys.size, a = n / days;
    if (!n) return `Oxirgi ${days} kunda bunday voqea bo'lmagan.`;
    return `Oxirgi ${days} kunda ${n} marta bo'lgan${a >= 1 ? ` (kuniga o'rtacha ${Math.round(a)} ta)` : ''}.${a > MANY_A_DAY ? " Bu ko'p: ketma-ket kelganlari bitta xabarga jamlanadi, lekin torroq shart ham qo'ysa bo'ladi." : ''}`;
  }
  if (s.kind === 'limit' && s.period === 'today' && !CRM_METRICS.has(s.metric)) {
    const key = s.metric as 'inquiries' | 'new_customers' | 'missed_calls' | 'bookings' | 'requests';
    const values = Array.from({ length: days }, (_, i) => { const from = periodStart('today', addDays(now, i - days)); return countsBetween(bizId, from, from + DAY_MS, t)[key]; });
    if (!values.some(v => v > 0)) return null;
    const list = `${METRIC_LABEL[s.metric]} oxirgi ${days} kunda: ${values.map(v => metricValue(s.metric, v)).join(', ')}.`;
    if (s.compare === 'usual') return list;
    const hit = values.filter(v => (s.op === 'above' ? v > s.value : v < s.value)).length;
    return `${list} Shu chegara bilan ${hit ? `${hit} kun` : 'hech qaysi kun'} xabar kelardi.`;
  }
  return null;
}
