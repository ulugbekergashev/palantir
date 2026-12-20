/**
 * Topshiriqlarni bajarish. Har yarim daqiqada:
 *   event, limit, silence — shartni kod tekshiradi (signals/run.ts); bajarilsa — qisqa xabar yoki xodimning ishi;
 *   schedule — vaqti kelgan topshiriq yordamchiga beriladi (asboblari bilan bajaradi), natija suhbatga va egasining Telegram'iga;
 *   look — AI ko'zi: vaqti kelgan (soatda yoki har N daqiqada) kameralarning kadri tekshiriladi; muammo bo'lsa — jurnal va Telegram (kadr bilan).
 * Kamera qoidalari (watch) bu yerda emas — har kadrda (watch.ts). Server qisqa to'xtagan bo'lsa, CATCH_UP_MS ichida o'tib ketgan vaqt
 * baribir bajariladi; undan eskisi — o'tkaziladi (kechagi eslatma bugun kelmasin).
 */
import type { AgentOrder } from '../../src/types';
import { iso } from '../../src/lib/week';
import { ask } from '../agent';
import type { BotService } from '../bot';
import { businesses, cameras, chatLog, type BusinessRow } from '../db';
import { accessBlocked } from '../hubAccess';
import { notifyOwner, notifyOwnerPhoto } from '../inbox/core';
import { cameraFrame, onCameraFrame, onCameraLook } from '../camera/routes';
import { waitFrame } from '../camera/waiting';
import { checkFrame } from './look';
import { extrasPaused, withLane } from '../subscription/pressure';
import { runSignal, type SignalDeps } from './signals/run';
import { isSignal } from './signals/spec';
import { signalState } from './signals/state';
import { events, orders } from './store';
import { MONTHLY_CATCH_UP_MS, SAME_DAY, dueAt, dueEvery, quietReply } from './logic';
import { watchFrame } from './watch';
import { TEAM_NAME, crewWorks } from '../../src/lib/crew';

const TICK_MS = Number(process.env.ORDERS_TICK_MS) || 30_000;
/** Bajarilmagan ish (internet, AI chegarasi) shundan keyin qayta uriniladi — vaqti o'tib ketmagan bo'lsa */
const RETRY_MS = 5 * 60_000;
const NAMES: Record<AgentOrder['member'], string> = TEAM_NAME;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Telegram rasm izohi chegarasi (1024 belgi) — zaxira bilan; HTML uzunligi ko'rinadigan matndan doim katta */
const CAPTION_MAX = 1000;

/**
 * Kamera ogohlantirishi egasiga: kadr bo'lsa — rasm, xabar uning izohida (egasi nima bo'lganini o'zi ko'radi).
 * Xabar izohga sig'masa (uzun AI javobi) — rasm, ostidan to'liq matn. Kadr yo'q yoki rasm ketmadi — oddiy matn
 */
export async function alertOwner(biz: BusinessRow, html: string, image: Buffer | null): Promise<void> {
  if (image) {
    const fits = html.length <= CAPTION_MAX;
    try {
      await notifyOwnerPhoto(biz, image, fits ? html : '');
      if (fits) return;
    } catch (e) {
      console.error('[kuzatuvchi] kadr yuborilmadi, matn ketadi:', (e as Error).message);
    }
  }
  await notifyOwner(biz, html);
}

/** «Faqat gap bo'lsa yoz» (spec.quiet): javob «JIM» bo'lsa egasi bezovta qilinmaydi. Tekshirib bo'lmagan bo'lsa — jim qolish yolg'on bo'lardi */
const QUIET_NOTE = `
Egasi faqat aytadigan gap bo'lsa yozishni so'ragan. Tekshiring; shart bajarilmagan yoki aytishga arziydigan narsa topilmagan bo'lsa — faqat bitta so'z yozing: JIM. Ma'lumotni ololmagan bo'lsangiz (xato, ulanish yo'q) — JIM emas, sababini yozing.`;
export const NOTHING_TO_SAY = "Tekshirildi — aytadigan narsa yo'q";

/**
 * Jadvaldagi ish: topshiriq kimga berilgan bo'lsa — o'sha bajaradi, o'z asboblari bilan, alohida suhbatda (egasi bilan suhbatga
 * aralashmaydi; jurnalda ko'rinadi). Natija — Telegram'ga
 */
export async function runScheduled(bot: BotService, biz: BusinessRow, o: AgentOrder): Promise<string> {
  const prompt = `⏰ Jadvaldagi topshiriq (${NAMES[o.member]} uchun, egasi bergan): ${o.text}\nHozir bajaring va natijani qisqa yozing.${o.spec.kind === 'schedule' && o.spec.quiet ? QUIET_NOTE : ''}`;
  // Egasi kuzatmayapti: bilimga va CRM'ga yozadigan asboblar ishlamaydi (mijozlar matni o'qilsa ham, u buyruq bo'lib qolmasin)
  const reply = await ask(biz.id, 'web', prompt, { display: `⏰ ${NAMES[o.member]}: ${o.text}`, unattended: true, as: o.member });
  if (reply.failed) throw new Error(reply.text);
  if (o.spec.kind === 'schedule' && o.spec.quiet && !reply.artifacts.length && quietReply(reply.text)) {
    // Suhbatda ham «JIM» qatorlari yig'ilmasin: kartochkada oxirgi tekshiruv vaqti ko'rinadi
    chatLog.drop(biz.id, reply.entries.map(e => e.id));
    orders.ran(o.id, NOTHING_TO_SAY);
    return NOTHING_TO_SAY;
  }
  orders.ran(o.id, reply.text);
  // Marketolog hisobotini Meta AI javobi kelganda o'zi yozadi (marketing/tools.ts) — bu yerda «so'radim» ikkinchi yozuv bo'lib sanalmasin
  if (o.member !== 'marketolog') events.add(biz.id, { member: o.member, orderId: o.id, level: 'info', title: `Bajarildi: ${o.text.slice(0, 120)}`, body: reply.text, cameraId: null });
  if (bot.enabled && biz.ownerChatId) await bot.deliverReply(biz, `⏰ ${o.text}\n\n${reply.text}`, reply.artifacts).catch(e => console.error('[topshiriq] Telegram:', (e as Error).message));
  return reply.text;
}

/** AI ko'zi: topshiriqdagi kameralar kadrini tekshiradi. Muammo bo'lsa — jurnal (kadr bilan) va Telegram. quiet — oddiy natija jurnalga yozilmaydi */
export async function runLook(biz: BusinessRow, o: AgentOrder, quiet: boolean): Promise<string> {
  if (o.spec.kind !== 'look') return '';
  const spec = o.spec;
  const list = cameras.list(biz.id).filter(c => (spec.cameraId ? c.id === spec.cameraId : true) && c.ip);
  if (!list.length) { orders.ran(o.id, "IP kamera yo'q — kadr olinmadi"); return "IP kamera yo'q — kadr olinmadi"; }
  const said: string[] = [];
  for (const cam of list) {
    const frame = await cameraFrame(biz.id, cam.id);
    if (!frame) { said.push(`${cam.name}: kadr olinmadi`); continue; }
    // Jadvaldagi kamera tekshiruvi — fondagi ish: obuna 85% dan oshsa Gemini zaxirasida (claude.ts geminiBackup), limit bemorlarga qoladi
    const r = await withLane('background', () => checkFrame(biz.id, cam, spec.question, frame));
    said.push(`${cam.name}: ${r.answer}`);
    if (r.alert) {
      events.add(biz.id, { member: 'kuzatuvchi', orderId: o.id, level: 'warn', title: `${cam.name}: ${o.text.slice(0, 120)}`, body: r.answer, cameraId: cam.id }, frame);
      await alertOwner(biz, `👁 <b>${esc(cam.name)}</b> — ${esc(r.answer)}\n<i>Topshiriq: ${esc(o.text)}</i>`, frame).catch(() => {});
    } else if (!quiet) {
      events.add(biz.id, { member: 'kuzatuvchi', orderId: o.id, level: 'info', title: `${cam.name}: tekshirildi`, body: r.answer, cameraId: cam.id }, frame);
    }
  }
  const result = said.join('\n');
  orders.ran(o.id, result);
  return result;
}

/** Signal qoidasi: xabar — to'g'ridan-to'g'ri egasiga; ish (act) — xodimning o'ziga, egasi kuzatmayotgan holatda (yozadigan asboblar yopiq) */
export const signalDeps = (bot: BotService): SignalDeps => ({
  owner: notifyOwner,
  paused: extrasPaused,
  async act(biz, o, prompt) {
    const reply = await ask(biz.id, 'web', prompt, { display: `⚡ ${NAMES[o.member]}: ${o.text}`, unattended: true, as: o.member });
    return { text: reply.text, failed: reply.failed, deliver: async () => { if (bot.enabled && biz.ownerChatId) await bot.deliverReply(biz, `⚡ ${o.text}\n\n${reply.text}`, reply.artifacts); } };
  },
});

export function startOrders(bot: BotService): () => void {
  const deps = signalDeps(bot);
  onCameraFrame((biz, cam, people, now) => watchFrame(biz, cam, people, now, alertOwner, () => cameraFrame(biz.id, cam.id)));
  // Kamera yopildi yoki burildi — jurnalga (hozirgi kadr bilan) va egasiga; tuzalsa — «yana ko'ryapti»
  onCameraLook((biz, cam, e) => {
    const title = e.type === 'covered' ? `«${cam.name}» kamerasi ko'rmay qoldi` : e.type === 'moved' ? `«${cam.name}» kamerasi burilgan yoki joyi o'zgargan` : `«${cam.name}» kamerasi yana odatdagidek ko'ryapti`;
    const body = e.type === 'covered' ? "Kadr qora yoki bir xil rangda: obyektiv yopilgan, to'silgan yoki xonada chiroq butunlay o'chgan bo'lishi mumkin — tekshiring."
      : e.type === 'moved' ? "Kadr odatdagi ko'rinishga o'xshamayapti. Kamera boshqa tomonga qaragan bo'lsa, kreslo va kassa noto'g'ri sanaladi — joyiga qaytaring yoki zonalarni qayta belgilang."
        : 'Kadr yana odatdagi ko\'rinishda.';
    void cameraFrame(biz.id, cam.id).then(image => {
      events.add(biz.id, { member: 'kuzatuvchi', orderId: null, level: e.type === 'restored' ? 'info' : 'crit', title, body, cameraId: cam.id }, image);
      return alertOwner(biz, `${e.type === 'restored' ? '✅' : '⚠️'} <b>${esc(title)}</b>\n${esc(body)}`, image);
    }).catch(err => console.error('[kuzatuvchi] kamera holati xabari:', (err as Error).message));
  });
  // Kutish joyi: kimdir uzoq kutsa — jurnalga (kadr bilan) va egasiga
  onCameraFrame((biz, cam, people, now) => waitFrame(biz, cam, people, now, (b, c, zone, minutes) => {
    const title = `${c.name} · ${zone.name}: bir kishi ${minutes} daqiqadan beri kutyapti`;
    void cameraFrame(b.id, c.id).then(image => {
      events.add(b.id, { member: 'kuzatuvchi', orderId: null, level: 'warn', title, body: "Kutish joyida uzoq kutish — kimdir uni qabul qilsin yoki nima bo'lganini aytsin", cameraId: c.id }, image);
      return alertOwner(b, `⏳ <b>${esc(title)}</b>\nAdministratorga ayting: bemorni qabul qilsin yoki kechikish sababini aytsin.`, image);
    }).catch(e => console.error('[kuzatuvchi] kutish xabari:', (e as Error).message));
  }));
  const busy = new Set<string>();
  const retryAt = new Map<string, number>();
  /** Bajarilmagani jurnalga kuniga bir marta (har urinishda emas) */
  const failedDay = new Map<string, string>();
  let pruned = '';
  const tick = () => {
    const now = new Date();
    if (pruned !== iso(now)) { pruned = iso(now); events.prune(); signalState.prune(); }
    const blocked = accessBlocked();
    for (const o of orders.active()) {
      if (busy.has(o.id) || (retryAt.get(o.id) ?? 0) > now.getTime()) continue;
      const spec = o.spec, signal = isSignal(spec) ? { ...o, spec } : null;
      // Soatli ish yaratilgan kuni o'tib ketgan vaqt uchun darhol bajarilmasin: hisob yaratilgan paytdan
      const since = o.lastRunAt ?? o.createdAt;
      const due = o.spec.kind === 'schedule' ? dueAt(o.spec.at, o.spec.days, since, now, o.spec.monthDay ? MONTHLY_CATCH_UP_MS : SAME_DAY, o.spec.monthDay) : o.spec.kind === 'look' ? dueEvery(o.spec, o.spec.at ? since : o.lastRunAt, now) : !!signal && !blocked;
      if (!due) continue;
      const biz = businesses.byId(o.businessId);
      // Xodim jamoadan olib tashlangan — uning topshiriqlari to'xtaydi (o'chirilmaydi: qaytib olinsa, davom etadi)
      if (!biz?.active || !crewWorks(biz, o.member)) continue;
      busy.add(o.id);
      // Vaqtidagi ish (schedule, soatli look) — natijasi jurnalga; har N daqiqalik qarash — faqat muammo bo'lsa
      const work: Promise<unknown> = signal ? runSignal(biz, signal, now, deps) : o.spec.kind === 'schedule' ? runScheduled(bot, biz, o) : runLook(biz, o, !(o.spec.kind === 'look' && o.spec.at));
      work.then(() => { retryAt.delete(o.id); if (signal) orders.recovered(o.id); }, e => {
        const reason = (e as Error).message;
        orders.failed(o.id, reason);
        retryAt.set(o.id, Date.now() + RETRY_MS);
        if (failedDay.get(o.id) !== iso(now)) {
          failedDay.set(o.id, iso(now));
          events.add(biz.id, { member: o.member, orderId: o.id, level: 'warn', title: `Bajarilmadi: ${o.text.slice(0, 120)}`, body: reason, cameraId: null });
        }
        console.error(`[topshiriq] ${o.id}:`, reason);
      }).finally(() => busy.delete(o.id));
    }
  };
  const t = setInterval(tick, TICK_MS);
  t.unref();
  return () => clearInterval(t);
}
