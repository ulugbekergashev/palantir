/**
 * Signal qoidasini tekshirish va xabar berish. Har tekshiruvda: oraliq ochiqmi → nima yangi (data.ts) → allaqachon aytilganmi (state.ts) →
 * hozir yozsa bo'ladimi (logic.ts himoyasi) → xabar yoki xodimning ishi. Yuborilmagan narsa «aytildi» deb belgilanmaydi: xato bo'lsa qayta uriniladi.
 */
import type { AgentOrder, SignalSpec } from '../../../src/types';
import { events, orders } from '../store';
import { SAME_DAY, MONTHLY_CATCH_UP_MS, dueSlot } from '../logic';
import type { BusinessRow } from '../../db';
import { happened, measure, silent, type Found, type Measured } from './data';
import { MAX_ACTS_DAY, REARM_MS, afterAlert, checkEvery, crossed, gate, limitKey, openedAt, threshold, today, windowMinutes } from './logic';
import { signalState, type SignalState } from './state';
import { ACTS_FULL, actPrompt, alertHtml, headline, limitFact, limitLine, limitText, linesOf } from './text';

/** CRM va sonlar shundan tez-tez hisoblanmaydi */
const SLOW_MS = Number(process.env.SIGNAL_SLOW_MS) || 5 * 60_000;

/** Xodim bajargani (agent.ts ask) */
export interface Acted { text: string; failed?: boolean; deliver(): Promise<void> }
export interface SignalDeps {
  owner(biz: BusinessRow, html: string): Promise<unknown>;
  act(biz: BusinessRow, o: AgentOrder, prompt: string): Promise<Acted>;
  /** Fondagi AI ishlari to'xtab turibdi (obuna limiti) */
  paused(): boolean;
}
type Signal = AgentOrder & { spec: SignalSpec };
/** idle — aytadigan narsa yo'q; held — bor, lekin himoya ushlab turibdi (yo'qolmaydi); sent — aytildi */
export type SignalOutcome = 'idle' | 'held' | 'sent';

const numberText = (s: Extract<SignalSpec, { kind: 'limit' }>, m: Measured): string => (s.compare === 'usual' && m.base === null
  ? "Solishtirishga ma'lumot yetarli emas — bir-ikki hafta yig'ilgach ishlaydi" : limitLine(s, m));

/** Chegara hozir o'tilganmi */
async function overLimit(bizId: string, o: Signal, st: SignalState, now: Date): Promise<{ found: Found[]; state: SignalState; measured: Measured | null }> {
  const s = o.spec as Extract<SignalSpec, { kind: 'limit' }>;
  const last = new Date(Math.max(st.since, st.checkedAt ?? 0)).toISOString();
  const slot = s.at ? dueSlot(s.at, s.days, last, now, s.monthDay ? MONTHLY_CATCH_UP_MS : SAME_DAY, s.monthDay) : null;
  if (s.at && slot === null) return { found: [], state: st, measured: null };
  // Oy oxirgi kuni kompyuter o'chiq bo'lib, ertasiga yoqilsa — o'sha kunning holati olinadi, yangi oyning noli emas
  const sameDay = slot === null || new Date(slot).getDate() === now.getDate();
  const asOf = sameDay ? now : new Date(new Date(slot).setHours(23, 59, 59, 0));
  const m = await measure(bizId, s, asOf.getTime()), limit = threshold(s, m.base), over = limit !== null && crossed(s.op, m.value, limit);
  const next = { ...st, checkedAt: now.getTime() };
  if (s.period === 'now' && !s.at) {
    // Ayni damdagi son: bir marta aytiladi; qaytib tushsa (va kamida bir soat o'tsa) — keyingi safar yana
    if (!over) return { found: [], measured: m, state: { ...next, armed: st.armed || st.alertAt === null || now.getTime() - st.alertAt >= REARM_MS } };
    return { found: st.armed ? [{ key: `now:${now.getTime()}`, at: now.getTime(), line: limitText(s, m), fact: limitFact(s, m) }] : [], measured: m, state: next };
  }
  return { found: over ? [{ key: limitKey(s, asOf), at: now.getTime(), line: limitText(s, m), fact: limitFact(s, m) }] : [], measured: m, state: next };
}

async function collect(bizId: string, o: Signal, st: SignalState, now: Date, opened: number): Promise<{ found: Found[]; state: SignalState; measured: Measured | null }> {
  const s = o.spec, t = now.getTime();
  if (s.kind === 'limit') return overLimit(bizId, o, st, now);
  const found = s.kind === 'silence' ? silent(bizId, s, st.since, t, opened, windowMinutes(s)) : await happened(bizId, s, st.since, t);
  return { found, state: { ...st, checkedAt: t }, measured: null };
}

export async function runSignal(biz: BusinessRow, o: Signal, now: Date, deps: SignalDeps, slowMs = SLOW_MS): Promise<SignalOutcome> {
  const s = o.spec, t = now.getTime(), st = signalState.get(o.id, o.createdAt);
  const opened = openedAt(s, now);
  if (opened === null) return 'idle';
  const timed = s.kind === 'limit' && !!s.at;
  if (!timed && st.checkedAt !== null && t - st.checkedAt < checkEvery(s, slowMs) && t >= st.checkedAt) return 'idle';
  const { found, state, measured } = await collect(biz.id, o, st, now, opened);

  // To'lovlarda vaqt yo'q: birinchi o'qishda borlari — qoida yoqilishidan oldingi
  if (s.kind === 'event' && s.on === 'payment' && st.baseline === null) {
    signalState.tell(o.id, found.map(f => f.key), t);
    signalState.save(o.id, { ...state, baseline: t });
    return 'idle';
  }
  const told = signalState.told(o.id), fresh = [...new Map(found.filter(f => !told.has(f.key)).map(f => [f.key, f])).values()].sort((a, b) => a.at - b.at);
  if (!fresh.length) {
    if (state.checkedAt !== st.checkedAt || state.armed !== st.armed) signalState.save(o.id, state);
    if (timed && measured) orders.noted(o.id, `Tekshirildi. ${numberText(s, measured)}`);
    return 'idle';
  }
  // Belgilangan soatdagi tekshiruv — kuniga bir marta, uni himoya ushlab turmaydi
  if (!timed && gate(state, now) !== 'open') { signalState.save(o.id, state); return 'held'; }

  const acted = await speak(biz, o, fresh, state, now, deps);
  signalState.tell(o.id, fresh.map(f => f.key), t);
  signalState.save(o.id, { ...afterAlert(state, now, acted), since: state.since, checkedAt: state.checkedAt, baseline: state.baseline, armed: s.kind === 'limit' && s.period === 'now' ? false : state.armed });
  return 'sent';
}

/** Xabar yoki xodimning ishi. Qaytadi: xodim ishladimi */
async function speak(biz: BusinessRow, o: Signal, found: Found[], st: SignalState, now: Date, deps: SignalDeps): Promise<boolean> {
  const s = o.spec, t = now.getTime(), lines = linesOf(found, s, t), result = [headline(s, found.length), ...lines].join('\n');
  let why: string | undefined;
  if (s.act) {
    if (today(st, now).acts >= MAX_ACTS_DAY) why = ACTS_FULL;
    else if (deps.paused()) why = 'Xodim hozir ishlay olmadi: AI limiti ochilishini kutyapti. Nima bo\'lganini o\'zim yozdim.';
    else {
      const r = await deps.act(biz, o, actPrompt(s, o.text, found, t)).catch((e: unknown): Acted => ({ text: (e as Error).message, failed: true, deliver: async () => {} }));
      if (!r.failed) {
        orders.ran(o.id, r.text);
        events.add(biz.id, { member: o.member, orderId: o.id, level: 'info', title: `${headline(s, found.length)} — bajarildi`, body: r.text, cameraId: null });
        // Natija suhbatda va jurnalda bor; Telegram ketmasa — ish qayta bajarilmaydi
        await r.deliver().catch((e: unknown) => console.error('[qoida] Telegram:', (e as Error).message));
        return true;
      }
      why = `Xodim bajara olmadi: ${r.text}`;
    }
  }
  const last = gate(afterAlert(st, now, false), now) === 'full';
  await deps.owner(biz, alertHtml(s, o.text, found, t, { last, why }));
  orders.ran(o.id, why ? `${result}\n⚠️ ${why}` : result);
  events.add(biz.id, { member: o.member, orderId: o.id, level: s.kind === 'event' ? 'info' : 'warn', title: headline(s, found.length), body: [...lines, ...(why ? [why] : [])].join('\n'), cameraId: null });
  return false;
}

/** «Sinab ko'rish»: hozirgi holat — hech narsa yuborilmaydi va belgilanmaydi */
export async function trySignal(bizId: string, o: Signal, now = new Date()): Promise<string> {
  const s = o.spec, t = now.getTime(), out: string[] = [];
  if (s.kind === 'limit') {
    const m = await measure(bizId, s, t), limit = threshold(s, m.base);
    out.push(limit === null ? numberText(s, m) : crossed(s.op, m.value, limit) ? limitText(s, m) : `${numberText(s, m).split(' — ')[0]} — shart hozir bajarilmayapti.`);
    if (s.at) out.push(`Belgilangan vaqt: ${s.at}.`);
    return out.join('\n');
  }
  const found = s.kind === 'silence' ? silent(bizId, s, t, t, 0, 24 * 60) : await happened(bizId, s, t - 24 * 60 * 60_000, t);
  if (s.kind === 'event') out.push(found.length ? `Oxirgi 24 soatda ${found.length} marta bo'lgan:` : "Oxirgi 24 soatda bunday voqea bo'lmagan.");
  else out.push(found.length ? `Hozir shart bajarilgan (${found.length} ta):` : "Hozir shart bajarilmagan — hammasi joyida.");
  out.push(...linesOf([...found].reverse(), s, t).map(l => `• ${l}`));
  if (openedAt(s, now) === null && s.from && s.to) out.push(`Xabar ${s.from}–${s.to} oralig'ida yuboriladi.`);
  return out.join('\n');
}
