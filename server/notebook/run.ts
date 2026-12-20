/**
 * Daftar jadvali: vaqti kelganda so'raydi, javob bo'lmasa bir marta eslatadi, baribir bo'lmasa — egasiga aytadi (bir daftar, bir kun —
 * bitta xabar, tunda emas). Kompyuter o'chiq turgan bo'lsa, CATCH_UP_MS ichida yonganda o'tib ketgan savol baribir beriladi.
 */
import { dayText, OWNER } from '../../src/lib/notebook';
import { addDays, iso } from '../../src/lib/week';
import { businesses } from '../db';
import { env } from '../env';
import { accessBlocked } from '../hubAccess';
import { notifyOwner } from '../inbox/core';
import { isNight } from '../requests/timing';
import { pump, remind } from './ask';
import { linksOf } from './drafts';
import { asks, notebooks, peopleOf, personOf, rows, type AskRecord, type NotebookRecord } from './store';
import { aboutDay, asksOn, slotOf } from './totals';

const TICK_MS = Number(process.env.NOTEBOOK_TICK_MS) || 30_000;
const MIN = 60_000, DAY_MS = 86_400_000;
const CATCH_UP_MS = 12 * 60 * MIN;
/** Oylik savol: o'sha kuni kompyuter yoqilmagan bo'lsa ham shu muddat ichida beriladi */
const MONTHLY_CATCH_UP_MS = 3 * DAY_MS;
/** Kechikkan savol (kompyuter keyin yondi) tunda berilmaydi — ertalab */
const LATE_MS = 60 * MIN;
export const REMIND_MS = 45 * MIN, MISSED_MS = 120 * MIN;
/** Ulanmagan xodim haqida egasiga haftada bir marta */
const UNREACHABLE_EVERY_MS = 7 * DAY_MS;

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const logged = (what: string) => (e: unknown): void => console.error(`[daftar] ${what}:`, (e as Error).message);

/** Hozir berilishi kerak bo'lgan savol qaysi kun haqida (null — vaqti emas) */
export function dueDay(n: Pick<NotebookRecord, 'ask' | 'askSince'>, now: Date, night: boolean): string | null {
  if (!n.ask) return null;
  const t = now.getTime(), catchUp = n.ask.monthDay ? MONTHLY_CATCH_UP_MS : CATCH_UP_MS, daysBack = Math.ceil(catchUp / DAY_MS);
  for (let back = 0; back <= daysBack; back++) {
    const askDay = iso(addDays(now, -back)), slot = slotOf(n.ask, askDay);
    if (slot > t || !asksOn(n.ask, askDay)) continue;
    if (t - slot >= catchUp || slot < Date.parse(n.askSince)) return null;
    return night && t - slot >= LATE_MS ? null : aboutDay(n.ask, askDay);
  }
  return null;
}

/** Bugungi savollar navbatga qo'yiladi (har odamga bir kun haqida bir marta) */
function enqueue(now: Date, night: boolean): void {
  for (const n of notebooks.asking()) {
    const day = dueDay(n, now, night);
    if (!day) continue;
    for (const p of peopleOf(n)) {
      if (asks.scheduled(n.id, p.id, day) || rows.of(n.id, p.id, day)) continue;
      asks.create({ businessId: n.businessId, notebookId: n.id, personId: p.id, chatId: p.chatId, day, source: 'schedule', status: p.chatId ? 'queued' : 'unreachable', rowId: null }, now);
    }
  }
}

/** Javobsiz savollar: eslatma, keyin — «yozmadi». O'zi boshlab tashlab ketgan savol jim yopiladi */
async function chase(now: Date, night: boolean): Promise<void> {
  const age = (at: string | null): number => (at ? now.getTime() - Date.parse(at) : 0);
  const giveUp = (a: AskRecord): unknown => asks.patch(a.id, { status: a.source === 'self' ? 'closed' : 'missed' });
  for (const a of asks.withStatus('open')) {
    if (age(a.askedAt) >= MISSED_MS) giveUp(a);
    else if (a.source === 'schedule' && !a.remindedAt && age(a.askedAt) >= REMIND_MS) await remind(a, now, night).catch(logged('eslatma'));
  }
  for (const a of asks.withStatus('queued')) if (age(a.createdAt) >= CATCH_UP_MS) giveUp(a);
}

const told = (list: readonly AskRecord[], at: string): void => { for (const a of list) asks.patch(a.id, { toldAt: at }); };

/** Ulanmagan yoki botni bloklagan xodim: haftada bir marta, havolasi bilan */
async function tellUnreachable(n: NotebookRecord, a: AskRecord, now: Date): Promise<void> {
  const biz = businesses.byId(a.businessId)!, p = personOf(a.businessId, a.personId)!, last = asks.lastTold(a.notebookId, a.personId);
  if (last && now.getTime() - Date.parse(last) < UNREACHABLE_EVERY_MS) return told([a], last);
  const link = linksOf(n).find(l => l.name === p.name);
  await notifyOwner(biz, p.chatId ? `📒 <b>${esc(n.name)}</b>: ${esc(p.name)}ga savol yubora olmadim — u botni bloklagan yoki o'chirgan. Botni qayta ochsin.`
    : `📒 <b>${esc(n.name)}</b>: ${esc(p.name)}dan so'ray olmadim — u hali Telegram'ga ulanmagan.${link ? ` Shu havolani unga yuboring:\n${link.url}` : ''}`);
  told([a], now.toISOString());
}

/** Yozilmagan kun va ulanmagan xodim — egasiga */
async function tellOwner(now: Date): Promise<void> {
  const groups = new Map<string, AskRecord[]>();
  for (const a of asks.untold()) { const key = `${a.notebookId}|${a.day}|${a.status}`; groups.set(key, [...(groups.get(key) ?? []), a]); }
  for (const list of groups.values()) {
    const { businessId, notebookId, day, status } = list[0], n = notebooks.get(businessId, notebookId), biz = businesses.byId(businessId);
    // Egasining o'zi yozmagan bo'lsa — unga «siz yozmadingiz» deb aytilmaydi (eslatma borgan)
    const others = n?.active && biz?.active ? list.filter(a => a.personId !== OWNER && personOf(businessId, a.personId) && !rows.of(notebookId, a.personId, day)) : [];
    told(list.filter(a => !others.includes(a)), now.toISOString());
    if (!others.length || !n || !biz) continue;
    if (status === 'unreachable') { for (const a of others) await tellUnreachable(n, a, now); continue; }
    const names = others.map(a => personOf(businessId, a.personId)!.name);
    await notifyOwner(biz, `📒 <b>${esc(n.name)}</b> — ${dayText(day)} uchun yozmadi: ${esc(names.join(', '))}. Eslatdim ham. Kechroq yozsa ham qabul qilaman; sonini bilsangiz, menga ayting.`);
    told(others, now.toISOString());
  }
}

export async function tickNotebooks(now = new Date()): Promise<void> {
  if (accessBlocked()) return;
  const night = isNight(now, env.requestHours);
  await chase(now, night);
  enqueue(now, night);
  for (const chat of asks.queuedChats()) await pump(chat, now).catch(logged('savol yuborilmadi'));
  if (!night) await tellOwner(now).catch(logged('egasiga xabar'));
}

export function startNotebooks(): () => void {
  let busy = false;
  const t = setInterval(() => {
    if (busy) return;
    busy = true;
    void tickNotebooks().catch(logged('jadval')).finally(() => { busy = false; });
  }, TICK_MS);
  t.unref();
  return () => clearInterval(t);
}
