/**
 * Ertalabki ish rejasi: egasi kunni nimadan boshlashi kerak — muhimi tepada. AI'siz tuziladi (arzon, tez, har doim bir xil);
 * tugmalar bosilgandagina yordamchi ishlaydi (masalan, unutilgan mijozga xabar tayyorlaydi).
 * Tartib: javob kutayotgan mijozlar → bugungi va kechikkan qadamlar (mijozlar) → vazifalar → unutilgan mijozlar → klinika → yangi mijozlar → bayram.
 * Dushanba — o'tgan haftaning qisqa yakuni ham. Sof funksiya: ma'lumotni jadval (scheduler.ts) yig'adi.
 */
import type { IndustryProfile } from '../src/data/industries';
import type { Lead, Task } from '../src/types';
import type { FollowKind } from '../src/lib/outreach';
import { dueLabel } from '../src/lib/week';

export interface PlanInput {
  now: Date;
  ownerName: string;
  profile: Pick<IndustryProfile, 'kind' | 'customer' | 'followDays'>;
  tasks: Task[];
  /** Faol mijozlar (yangi va gaplashilgan) */
  leads: Lead[];
  /** Mijozlarga javob — egasining tasdig'ini kutayotganlari */
  repliesPending: number;
  /** Egasi tayyorlatgan, hali yuborilmagan xabarlar */
  outboundDrafts: number;
  /** Klinika: bugungi qabullar va ogohlantirishlar (tayyor qatorlar) */
  crmLines: string[];
  holidays: string[];
  /** Kecha kechki xabarga ulgurmagan daftarlar (notebook/digest.ts, tayyor qatorlar) */
  notebooks?: string[];
  /** Dushanba: o'tgan hafta (dushanbadan yakshanbagacha) */
  week: { leadsAdded: number; tasksDone: number; crmLine: string | null; notebooks?: string[] } | null;
  /** Klinika, dushanba: 6–12 oy oldin kelgan bemorlar soni */
  recall: number;
  /** AI ishlaydi: bugungi va unutilgan mijozlarga xabarni Qabulxona o'zi tayyorlaydi — tugma o'rniga */
  autoPrep: boolean;
  /**
   * Qabulxona jamoada — mijozga yozish uniki. Yo'q bo'lsa: xabar tayyorlanmaydi, «✍️» tugmalari ham yo'q (bosilsa — rad bo'lardi);
   * egasiga kim yozishini aytiladi. Berilmasa — bor (eski chaqiruvlar)
   */
  writer?: boolean;
  /** Bugun «Yo'qotildi»ga o'tkazilgan javobsiz mijozlar soni (stages.ts: giveUpSilent) */
  gaveUp?: number;
  /**
   * Egasi «o'zing yoz» degan turlar (outreach/): left — bugun yana nechta; resting — yaqinda o'zi yozgan mijozlar (hozircha tegilmaydi).
   * Berilmasa — hamma xabar egasining tugmasi bilan
   */
  own?: { kinds: readonly FollowKind[]; left: number; resting?: ReadonlySet<string> };
}

/** Ertalab xabar tayyorlanadigan mijoz va xabar turi */
export interface Prep { id: string; kind: FollowKind }

export interface PlanButton { text: string; data: string }
/** prep — yordamchi ertalab o'zi xabar tayyorlaydigan mijozlar, birinchi navbatdagilari */
export interface Plan { html: string; buttons: PlanButton[][]; prep: Prep[] }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const DAY_MS = 86_400_000;
const MAX_LINES = 7, MAX_FOLLOW_BUTTONS = 3;
/** Ertalab yordamchi shuncha mijozga xabar tayyorlaydi (qolgani — ertaga yoki egasi so'rasa) */
export const MAX_PREP = 5;
/** Shuncha xabarimizga javob bo'lmasa — mijoz «Yo'qotildi» (stages.ts: giveUpSilent) */
export const SILENT_LIMIT = 3;

/**
 * Haftalik yakun shu rejaga qo'shiladimi: shu haftada (dushanbadan beri) reja hali yuborilmagan bo'lsa. Dushanba ertalab kompyuter
 * o'chiq bo'lsa, yakun keyingi yoqilgan kunning rejasida keladi — yo'qolmaydi (G10). lastSent, thisMonday — «YYYY-MM-DD»
 */
export const weeklyDue = (lastSent: string | null, thisMonday: string): boolean => !lastSent || lastSent < thisMonday;

const two = (n: number) => String(n).padStart(2, '0');
const localStamp = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}`;
const nameOf = (l: Lead) => l.name ?? (l.username ? `@${l.username}` : l.phone ?? "ismi yo'q");
const cut = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** Mijoz qachondan beri e'tiborsiz (kun): oxirgi o'zgarish yoki uning oxirgi xabari */
export const idleDays = (l: Lead, now: Date): number => {
  const last = Math.max(Date.parse(l.updatedAt), l.lastInboundAt ? Date.parse(l.lastInboundAt) : 0);
  return Math.floor((now.getTime() - last) / DAY_MS);
};

/** Keyingi qadami bugun yoki undan oldin bo'lgan mijozlar (eng kechikkani birinchi) */
export function dueLeads(leads: Lead[], now: Date): Lead[] {
  const end = `${localStamp(now).slice(0, 10)}T23:59`;
  return leads.filter(l => l.nextAt && l.nextAt <= end).sort((a, b) => a.nextAt!.localeCompare(b.nextAt!));
}

/** Keyingi qadami yo'q va shuncha kundan beri hech narsa bo'lmagan mijozlar (eng uzoq unutilgani birinchi) */
export function forgottenLeads(leads: Lead[], now: Date, followDays: number): Lead[] {
  return leads.filter(l => !l.nextAt && idleDays(l, now) >= followDays).sort((a, b) => idleDays(b, now) - idleDays(a, now));
}

/**
 * Kimga xabar tayyorlanadi: ruxsat berilgan turdagilar — kunlik chegaragacha (o'zi yuboradi), qolganlari — MAX_PREP tagacha karta bo'lib.
 * Chegaradan oshgani kartaga o'tmaydi: egasi bu turdan bo'shagan, ular ertangi navbatda
 */
function pickPrep(candidates: { lead: Lead; kind: FollowKind }[], own: PlanInput['own']): { own: Prep[]; cards: Prep[] } {
  const mine = (c: { lead: Lead; kind: FollowKind }) => !!own?.kinds.includes(c.kind) && c.lead.reachable;
  const toPrep = (c: { lead: Lead; kind: FollowKind }): Prep => ({ id: c.lead.id, kind: c.kind });
  return {
    own: candidates.filter(c => mine(c) && !own!.resting?.has(c.lead.id)).slice(0, Math.max(0, own?.left ?? 0)).map(toPrep),
    cards: candidates.filter(c => !mine(c)).slice(0, MAX_PREP).map(toPrep),
  };
}

export function planText(p: PlanInput): Plan | null {
  const today = localStamp(p.now).slice(0, 10);
  const open = p.tasks.filter(t => t.status === 'open');
  const overdue = open.filter(t => t.dueAt && t.dueAt < `${today}T00:00`);
  const todays = open.filter(t => t.dueAt?.startsWith(today));
  const due = dueLeads(p.leads, p.now);
  const forgotten = forgottenLeads(p.leads, p.now, p.profile.followDays);
  // Yangi mijoz — rejaning boshqa joyida (bugungi qadam, unutilgan) allaqachon bo'lmasa
  const listed = new Set([...due, ...forgotten].map(l => l.id));
  const fresh = p.leads.filter(l => p.now.getTime() - Date.parse(l.createdAt) < DAY_MS && !listed.has(l.id));
  const waiting = p.repliesPending + p.outboundDrafts;
  // Hafta yakuni faqat aytadigan narsa bo'lsa (hammasi nol — shovqin)
  const week = p.week && (p.week.leadsAdded || p.week.tasksDone || p.week.crmLine || p.week.notebooks?.length) ? p.week : null;
  const gaveUp = p.gaveUp ?? 0;
  const somethingToSay = overdue.length || todays.length || due.length || forgotten.length || fresh.length || waiting || p.crmLines.length || p.notebooks?.length || p.holidays.length || week || p.recall || gaveUp;
  if (!somethingToSay) return null;

  const { many } = p.profile.customer;
  const out = [`☀️ <b>Xayrli tong${p.ownerName ? `, ${esc(p.ownerName)}` : ''}!</b>`];
  const buttons: PlanButton[][] = [];
  const section = (title: string, lines: string[]) => { if (lines.length) out.push('', `<b>${title}</b>`, ...lines); };

  if (waiting) {
    const parts = [p.repliesPending && `${p.repliesPending} ta javob`, p.outboundDrafts && `${p.outboundDrafts} ta xabar`].filter(Boolean).join(', ');
    out.push('', `⏳ <b>Tasdig'ingizni kutyapti:</b> ${parts} — Telegram'dagi kartalarda «Yuborish»ni bosing.`);
  }
  if (p.crmLines.length) out.push('', ...p.crmLines);
  section('📒 Daftarlar', p.notebooks ?? []);
  section(`📌 Bugungi qadamlar (${due.length})`, due.slice(0, MAX_LINES).map(l =>
    `• ${esc(nameOf(l))} — ${esc(cut(l.nextStep ?? "bog'lanish", 80))}${l.nextAt! < `${today}T00:00` ? ` — <i>${dueLabel('uz', l.nextAt!, p.now)}</i>` : ''}`));
  const taskLine = (t: Task) => `• ${esc(t.title)}${t.dueAt ? ` — <i>${dueLabel('uz', t.dueAt, p.now)}</i>` : ''}`;
  section(`Bugun (${todays.length})`, todays.slice(0, 10).map(taskLine));
  section(`🔴 Kechikkan (${overdue.length})`, overdue.slice(0, MAX_LINES).map(taskLine));
  // AI o'zi tayyorlaydigan xabar — faqat bizga o'zi yozgan mijozga: hech qachon yozmagan odamga birinchi bo'lib AI yozmaydi
  // (egasi o'zi so'rasa — boshqa gap, u «Yuborish»ni o'zi bosadi)
  const writer = p.writer !== false;
  const candidates = [...due.map(lead => ({ lead, kind: 'step' as const })), ...forgotten.map(lead => ({ lead, kind: 'silent' as const }))].filter(c => !!c.lead.lastInboundAt);
  const picked = p.autoPrep && writer ? pickPrep(candidates, p.own) : { own: [], cards: [] };
  const prep = [...picked.own, ...picked.cards];
  /** Tugmasi kerak emas: hozir tayyorlanadi yoki ruxsat berilgan turda o'z navbatini kutyapti */
  const handled = new Set([...prep.map(x => x.id), ...(p.autoPrep && writer ? candidates.filter(c => p.own?.kinds.includes(c.kind) && c.lead.reachable).map(c => c.lead.id) : [])]);
  if (forgotten.length) {
    section(`💤 Unutilgan ${many} (${forgotten.length})`, forgotten.slice(0, MAX_LINES).map(l => `• ${esc(nameOf(l))} — ${idleDays(l, p.now)} kundan beri${l.note ? ` · <i>${esc(cut(l.note, 60))}</i>` : ''}`));
    // AI o'zi tayyorlamaganlar (AI o'chiq yoki mijoz bizga hech yozmagan) — egasi tugma bilan o'zi tanlaydi
    const byButton = forgotten.filter(l => !handled.has(l.id));
    if (byButton.length && writer) {
      out.push('Keyingi qadam qo\'yilmagan. Tugmani bossangiz — AI administrator qayta yozish uchun xabar tayyorlaydi.');
      for (const l of byButton.slice(0, MAX_FOLLOW_BUTTONS)) buttons.push([{ text: `✍️ ${cut(nameOf(l), 28)}`, data: `fu|${l.id}` }]);
    } else if (byButton.length) {
      out.push("Keyingi qadam qo'yilmagan. Mijozlarga qayta yozish — AI administratorning ishi: uni panelda «+ Xodim qo'shish» orqali jamoaga oling.");
    }
  }
  // Har kuni qayta yozilmaydi: SILENT_LIMIT marta yozildi, javob yo'q — ro'yxatdan chiqdi; o'zi yozsa yoki qo'ng'iroq qilsa — qaytadi
  if (gaveUp) out.push('', `🔕 <b>${gaveUp} ta ${p.profile.customer.one}</b> ${SILENT_LIMIT} marta yozganimizga javob bermadi — «Yo'qotildi»ga o'tkazdim, endi har kuni yozmaymiz. O'zi yozsa yoki qo'ng'iroq qilsa — ro'yxatga qaytadi.`);
  // Sondan keyin birlik: «4 ta bemorga» (o'zbekchada «4 ta bemorlarga» emas)
  if (picked.own.length) out.push('', `✉️ <b>AI administrator ${picked.own.length} ta ${p.profile.customer.one}ga o'zi yozyapti</b> — shubhalisini avval sizga ko'rsatadi.`);
  if (picked.cards.length) out.push('', `✍️ <b>AI administrator ${picked.cards.length} ta ${p.profile.customer.one}ga xabar tayyorlayapti</b> — bir daqiqada shu yerga «Yuborish» tugmasi bilan keladi.`);
  if (p.recall) {
    out.push('', `🔁 <b>Qaytarish kerak:</b> ${p.recall} ta bemor 6–12 oy oldin kelgan va boshqa kelmagan. Administrator qo'ng'iroq qilib, ko'rikka chaqirsa — eng arzon yangi bemor shu.`);
    buttons.push([{ text: "📋 Bemorlar ro'yxati", data: 'rc|list' }]);
  }
  section(`Yangi ${many} (${fresh.length})`, fresh.slice(0, MAX_LINES).map(l => `• ${esc(nameOf(l))}${l.phone ? ` — ${esc(l.phone)}` : ''}`));
  if (week) {
    section("📊 O'tgan hafta (dushanba–yakshanba)", [`• Yangi ${many}: ${week.leadsAdded}`, `• Bajarilgan vazifalar: ${week.tasksDone}`, ...(week.crmLine ? [`• ${week.crmLine}`] : [])]);
    section("📒 O'tgan hafta daftarlari", week.notebooks ?? []);
  }
  if (p.holidays.length) out.push('', ...p.holidays);
  out.push('', 'Nima qilamiz? Yozing yoki ovozli xabar yuboring.');
  return { html: out.join('\n'), buttons, prep };
}

/** Telegram xabari chegarasi (4096) — zaxira bilan */
export const TG_TEXT = 3900;
type Msg = { html: string; buttons: PlanButton[][] };

/**
 * Ertalab bitta xabar: kun rejasi va Direktor hisoboti (tugmalari birga). Juda uzun bo'lsa — ikkita; biri yo'q bo'lsa — boshqasi o'zi
 */
export function joinMorning(plan: Msg | null, director: Msg | null, analyst: Msg | null = null): Msg[] {
  // Tartib: kun rejasi, Tahlilchining haftalik hisobi (B4), Direktor (u Tahlilchi xulosasini o'qigan)
  const parts = [plan, analyst, director].filter((x): x is Msg => !!x);
  if (parts.length < 2) return parts;
  const html = parts.map(p => p.html).join('\n\n━━━━━━━━━━\n\n');
  return html.length <= TG_TEXT ? [{ html, buttons: parts.flatMap(p => p.buttons) }] : parts;
}
