/**
 * Qoida nimaga tayanadi: qaysi ma'lumot va amal HAQIQATAN bor, u shu biznesda ulanganmi va qaysi xodim uni jadvaldagi ishda o'qiy oladi.
 * Qoida tuzilishidan oldin kod shu ro'yxatdan tekshiradi (tools.ts propose_rule): bo'lmagan ma'lumotga qurilgan qoida «ishlayapti» deb
 * turib, har kuni to'qima yoki bo'sh hisobot berardi. Yangi ma'lumot manbai ulansa — shu yerga bitta band qo'shiladi.
 */
import type { OrderMember, OrderSpec, SignalSpec } from '../../src/types';
import { TEAM_NAME } from '../../src/lib/crew';
import { adsStore } from '../ads/store';
import { contentStore } from '../content/store';
import { crmConnected } from '../crm/index';
import { calls, cameras, connections, type BusinessRow } from '../db';
import { env } from '../env';
import { replySettings } from '../inbox/core';
import { metaAiStatus } from '../marketing/metaAi';
import { notebookDrafts } from '../notebook/drafts';
import { notebooks } from '../notebook/store';
import { reachesOwner } from '../requests/index';

/** why — egasiga: nega yo'q, nima ulash kerak yoki yaqin yo'li qaysi. hint — bor, lekin hozircha bo'sh kelishi mumkin */
interface Ready { why?: string; hint?: string | null }
interface Source {
  /** Modelga: shu bandga nima kiradi */
  what: string;
  /** Jadvaldagi ishda o'qiy (bajara) oladigan xodimlar — asboblari bo'yicha (tools.ts memberGroups). Bo'sh — hozircha hech kim */
  employees: readonly OrderMember[];
  state: (biz: BusinessRow) => Ready;
}

const OFFICE: readonly OrderMember[] = ['yordamchi', 'tahlilchi', 'qabulxona'];
const EVERYONE: readonly OrderMember[] = ['yordamchi', 'tahlilchi', 'qabulxona', 'marketolog', 'kontent', 'target', 'kuzatuvchi'];
const here = (): Ready => ({});
const never = (what: string, why: string): Source => ({ what, employees: [], state: () => ({ why }) });

const noChannel = (biz: BusinessRow) => !env.botToken && !(['tg_business', 'instagram', 'instagram_api'] as const).some(k => connections.get(biz.id, k));
const ads = (biz: BusinessRow): Ready => (adsStore.connection(biz.id) ? {} : { why: "Reklama kabineti (Meta) ulanmagan — egasi panel → Targetolog sahifasida ulasin." });

const SOURCES = {
  tasks: { what: "the owner's tasks and reminders: open, overdue, done", employees: OFFICE, state: here },
  customers: {
    what: 'customers and their written conversations (Telegram, Instagram): who wrote, who is unanswered, stages, next steps', employees: OFFICE,
    state: (biz: BusinessRow) => ({ hint: noChannel(biz) ? "Mijozlar yozadigan kanal (Telegram, Instagram) hali ulanmagan — ulanmaguncha bu qoida bo'sh keladi." : null }),
  },
  calls: {
    what: 'NUMBER of phone calls and of missed calls in a period (not what was said)', employees: OFFICE,
    state: (biz: BusinessRow) => (connections.get(biz.id, 'sip_line') || calls.recent(biz.id, 1).length ? {} : { why: "Telefon liniyasi ulanmagan — qo'ng'iroqlar soni yozilmayapti. Egasi Sozlamalar → Telefon bo'limida ulasin." }),
  },
  numbers: { what: 'totals for a period: inquiries by channel, answered, reply speed, unanswered, requests, bookings, new customers, compared with the previous period', employees: OFFICE, state: here },
  requests: { what: 'request cards for the staff (call back, booking, complaint): open and closed', employees: OFFICE, state: here },
  crm: {
    what: "DentaCRM of a clinic: appointments, free slots, patients, payments, debts shown there, revenue and each doctor's results", employees: OFFICE,
    state: (biz: BusinessRow) => (crmConnected(biz.id) ? {} : { why: "Tushum, to'lov, qabul va sotuv ma'lumoti yo'q: CRM ulanmagan. Hozir faqat DentaCRM (klinikalar) ulanadi — panel → Ulanishlar. CRM'siz yaqin yo'li: daftar — kunlik savdo va xarajatni mas'ul odamdan Telegram'da so'rab yozib boraman." }),
  },
  notebooks: {
    what: "the owner's notebooks (notebooks_overview): tables the staff fill through Telegram — totals by day, person, product, and who did not fill them", employees: OFFICE,
    state: (biz: BusinessRow): Ready => (notebooks.list(biz.id).some(n => n.active) ? {}
      : notebookDrafts.pending(biz.id).length ? { hint: "Daftar hali ochilmagan — avval uning kartasidagi «Ha»ni bosing, bo'lmasa bu qoida bo'sh keladi." }
        : { why: "Bu raqamlar hali hech qayerda yozilmayapti. Yaqin yo'li: daftar ochamiz — kerakli odamdan Telegram'da so'rab boraman, hisobni shundan chiqaraman." }),
  },
  knowledge: { what: "what the business itself told: prices, services, address, hours, saved facts and pages", employees: EVERYONE, state: here },
  web: {
    what: 'a web search: news, exchange rate, laws, public prices', employees: EVERYONE,
    state: () => (env.webSearch ? {} : { why: "Internetdan qidiruv o'chirilgan (WEB_SEARCH)." }),
  },
  cameras: {
    what: 'cameras: how many people are in a camera or zone (instant), and an AI look at a frame', employees: ['kuzatuvchi'] as const,
    state: (biz: BusinessRow) => (cameras.list(biz.id).length ? {} : { why: 'Kamera ulanmagan — egasi panel → Kuzatuvchi → Kameralar sahifasida qo\'shsin.' }),
  },
  ads: { what: 'Meta ads: spend, results, cost per result', employees: ['target'] as const, state: ads },
  meta_ai: {
    what: "market research through the owner's Meta AI: competitors on Instagram, the business's own account", employees: ['marketolog'] as const,
    state: (biz: BusinessRow) => { const s = metaAiStatus(biz.id); return s.connected && !s.problem ? {} : { why: s.problem ?? "Meta AI ulanmagan — egasi panel → Marketolog → Ulash'da akkauntiga kirsin." }; },
  },
  // ─── Amallar: natija egasining tugmasini kutadi ───
  customer_draft: { what: 'ACTION: prepare a message to customers as a draft; the owner taps Send', employees: ['qabulxona'] as const, state: here },
  staff_request: { what: 'ACTION: open a request card for the staff (for example "call this customer back")', employees: OFFICE, state: here },
  post_draft: {
    what: 'ACTION: prepare a Telegram channel or Instagram post as a draft; the owner taps Publish', employees: ['kontent'] as const,
    state: (biz: BusinessRow) => ({ hint: contentStore.settings(biz.id).channelTitle || connections.get(biz.id, 'instagram_api') ? null : "Kanal yoki Instagram hali ulanmagan — post tayyorlanadi, lekin joylash uchun avval ulash kerak." }),
  },
  ads_pause: { what: 'ACTION: pause a Meta ad campaign', employees: ['target'] as const, state: ads },
  // ─── Hozircha yo'q: qoida tuzilmaydi, egasiga yaqin yo'li aytiladi ───
  staff_attendance: never('when staff came, left, were late or absent', "Xodimlarning keldi-ketdisi o'zi yozilmaydi. Yaqin yo'li: davomat daftari — mas'ul odam har kuni Telegram'da belgilaydi, hisobini men chiqaraman. Ish joyiga qaragan kamera bo'lsa — joy uzoq bo'sh qolganda ham xabar beraman."),
  staff_results: never("each employee's own results: a seller's sales, an operator's replies, KPI, bonus (a clinic's doctors are in crm)", "Qaysi xodim nechta sotgani o'zi yozilib bormaydi. Yaqin yo'li: daftar — kun oxirida har bir xodimdan Telegram'da o'z natijasini so'rayman, keyin har biri bo'yicha hisobni chiqaraman."),
  call_content: never('what was said in phone calls, quality of calls', "Qo'ng'iroqda nima deyilgani qoidaga berilmaydi — hozir faqat qo'ng'iroqlar soni va o'tkazib yuborilgani ma'lum."),
  stock: never('stock, warehouse balance, goods running out', "Ombor dasturi ulanmagan, nechta mol qolganini o'zim ko'rmayman. Yaqin yo'li: qoldiq daftari — belgilangan vaqtda mas'ul odamdan Telegram'da so'rab yozib boraman, qancha qolganini shundan aytaman."),
  bank: never('bank account, card balance, incoming transfers', "Bank hisobi va kartaga Palantir ulanmaydi (pul zonasi yopiq). Yaqin yo'li: to'lov kunini eslataman."),
  sheets: never('a live Google Sheets or Excel table', "Google Sheets yoki Excel jadvali doimiy ulanmagan. Yaqin yo'li: shu jadvalni Palantir daftari qilib ochamiz — xodimdan Telegram'da so'rab to'ldiraman; faylni shu yerga yuborsangiz, bir marta o'qib ham beraman."),
  other_crm: never('another CRM, POS, delivery or accounting program: amoCRM, Bitrix24, 1C, iiko, Uzum, Express24', "Bu dastur Palantir'ga ulanmagan — undagi sotuv, buyurtma va qoldiqni ko'rmayman (hozir faqat DentaCRM ulanadi). Yaqin yo'li: daftar — kerakli raqamni kun oxirida mas'ul odamdan so'rab yozib boraman."),
  reviews: never('new reviews on Google, 2GIS, Yandex', "Google, 2GIS va Yandex'dagi sharhlar kuzatilmaydi. Yaqin yo'li: haftada bir marta sharhlarni ko'rib chiqishni eslataman."),
  website_stats: never('website visits and orders', "Saytga kirganlar va sayt buyurtmalari ulanmagan — ularni ko'rmayman."),
  instant_event: never("react the moment something happens that is NOT one of the `on`, `metric`, `silent` or camera conditions of propose_rule: an ad result, a website order, a review, a delivery, a person's birthday", "Bu voqeani dastur o'zi ko'rmaydi, shuning uchun u bo'lgan zahoti ayta olmayman. Darhol ayta olganlarim: yangi mijoz, mijoz xabari, o'tkazib yuborilgan qo'ng'iroq, yangi so'rov, qabulga yozilish, to'lov (DentaCRM) va kamera. Reklama raqamini kuniga belgilangan soatda tekshiraman."),
  send_itself: never('send messages to customers or staff by itself, without a tap', "Qoida bilan mijozlarga o'zim xabar yubormayman. Yaqin yo'li: xabarni har safar tayyorlab qo'yaman — siz «Yuborish»ni bosasiz. Jim qolgan mijozga va kelishilgan kunda yozishni esa, shunday 10 ta xabarni o'zgartirmay yuborganingizdan keyin, o'zimga topshirsangiz bo'ladi (Sozlamalar → Ruxsatlar)."),
  call_itself: never('phone customers by itself on a schedule', "Jadval bo'yicha mijozlarga o'zim qo'ng'iroq qilmayman. Yaqin yo'li: kimga qo'ng'iroq qilish kerakligini har kuni ro'yxat qilib beraman."),
  crm_write: never('write bookings or payments into the CRM on a schedule', "Jadval bo'yicha CRM'ga o'zim yozmayman — qabul va to'lovni siz aytganingizda yozaman."),
  money_action: never('pay, transfer, buy, issue a fine or a bonus', "To'lash, o'tkazish, jarima yoki bonus yozishni AI qilmaydi (pul zonasi yopiq). Yaqin yo'li: muddatini eslataman yoki hisob-kitob uchun raqamlarni tayyorlayman."),
} satisfies Record<string, Source>;

export type SourceId = keyof typeof SOURCES;
export const SOURCE_IDS = Object.keys(SOURCES) as [SourceId, ...SourceId[]];

export interface SourceState { id: SourceId; what: string; ready: boolean; why?: string; employees: OrderMember[] }

const stateOf = (biz: BusinessRow, id: SourceId): Ready => SOURCES[id].state(biz);

/** Katalog shu biznes uchun: nima bor, nima yo'q va nega */
export const sourceStates = (biz: BusinessRow): SourceState[] => SOURCE_IDS.map(id => {
  const s = SOURCES[id], { why } = stateOf(biz, id);
  return { id, what: s.what, ready: !why, ...(why ? { why } : {}), employees: [...s.employees] };
});

/** AI administrator mijozga javob berayotganda ko'radigani: shu yozishma, biznes bilimi, klinikada — bo'sh vaqtlar, so'rov kartasi */
const REPLY_SEES: readonly SourceId[] = ['customers', 'knowledge', 'crm', 'requests', 'staff_request', 'customer_draft'];

/** Xodimning o'z ishi manbasiz bo'lmaydi: model aytmagan bo'lsa ham tekshiriladi */
export function impliedNeeds(member: OrderMember, kind: OrderSpec['kind']): SourceId[] {
  if (kind === 'watch' || kind === 'look') return ['cameras'];
  if (kind !== 'schedule') return [];
  return member === 'target' ? ['ads'] : member === 'marketolog' ? ['meta_ai'] : [];
}

/** Shu qoidaga nima yetmaydi (bo'sh ro'yxat — hammasi bor). Har satr — egasiga aytiladigan sabab */
export function missingFor(biz: BusinessRow, member: OrderMember, needs: readonly SourceId[], kind: OrderSpec['kind'] = 'schedule'): string[] {
  const out: string[] = [];
  for (const id of new Set([...needs, ...impliedNeeds(member, kind)])) {
    const s: Source = SOURCES[id], { why } = stateOf(biz, id);
    if (why) { out.push(why); continue; }
    if (kind === 'standing') {
      if (member === 'qabulxona' && !REPLY_SEES.includes(id)) out.push(`AI administrator mijozga javob berayotganda buni ko'rmaydi: ${s.what} (${id}).`);
    } else if (!s.employees.includes(member)) {
      out.push(`${TEAM_NAME[member]} bu ma'lumotni o'qiy olmaydi yoki bu ishni qilmaydi (${id}) — buni ${s.employees.map(m => `${TEAM_NAME[m]} (${m})`).join(', ')} qiladi.`);
    }
  }
  return out;
}

/** Bor, lekin hozircha bo'sh kelishi mumkin — kartada ogohlantirish bo'lib turadi */
export const hintsFor = (biz: BusinessRow, needs: readonly SourceId[]): string[] => needs.map(id => stateOf(biz, id).hint).filter((h): h is string => !!h);

/** Shu voqea haqida egasiga karta shundoq ham keladimi: qoida ikkinchi xabar bo'lardi. Xodim ish bajaradigan qoidaga (act) tegishli emas */
export function overlapHint(biz: BusinessRow, s: SignalSpec): string | null {
  if (s.kind !== 'event' || s.act) return null;
  if (s.on === 'missed_call' && reachesOwner(biz, 'callback')) return "O'tkazib yuborilgan qo'ng'iroqning kartasi (tugmalari bilan) sizga shundoq ham darhol keladi — bu qoida ikkinchi xabar bo'ladi.";
  if (s.on === 'request' && reachesOwner(biz, s.requestKind ?? 'callback')) return "Yangi so'rovning kartasi sizga shundoq ham darhol keladi — bu qoida ikkinchi xabar bo'ladi.";
  if (s.on === 'message' && !s.words.length && replySettings(biz).mode === 'draft') return "Mijoz yozganda javob taklifi bilan karta shundoq ham keladi — bu qoida ikkinchi xabar bo'ladi.";
  return null;
}

/** Palantir o'zi (qoidasiz) yuboradigan xabarlar: shularni takrorlaydigan qoida tuzilmasin. Matni kodda yig'iladi — doimiy qoida uni o'zgartirmaydi */
export const BUILT_IN = [
  'NOTE: the program itself composes the messages below. A standing rule does NOT change their text, length or time — never promise that it will',
  "Every morning: the owner's plan for the day",
  'Every evening: one message with what the team did and what is left',
  'Every Monday: the analyst\'s weekly report (if the Tahlilchi is on the team)',
  'At once: a channel, phone line or camera stopped working; a camera is covered or turned; somebody waits too long in the waiting zone',
  'At once: a new customer request or a reply that needs the owner (by the reply mode in Settings); ads reached their spend limit',
];
