/** Topshiriq (OrderSpec) egasi tilida: panel kartochkasi, qoida qoralamasi (server/orders/drafts.ts) va Telegram bir xil yozadi */
import type { Camera, OrderSpec, RuleAction, RuleVia, SignalMetric, SignalSpec } from '../types';
import { requestKind } from './requests';
import { money } from './text';

const DAYS = ['Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh', 'Ya'];
export const KIND_LABEL: Record<OrderSpec['kind'], string> = { standing: 'Doimiy qoida', schedule: 'Jadval', watch: 'Kamera qoidasi', look: "AI ko'zi", event: 'Hodisa', limit: 'Chegara', silence: 'Jimlik' };

const days = (d: number[]) => (d.length ? d.map(x => DAYS[x - 1]).join(', ') : 'har kuni');
const hours = (from: string | null, to: string | null) => (from && to ? `${from}–${to}` : 'har doim');
const LAST_DAY = 31;
/** Hamma oyda bor oxirgi kun: undan kattasi qisqa oyda oxirgi kunga tushadi */
const SAFE_DAY = 28;
const monthly = (d: number) => (d === LAST_DAY ? 'har oyning oxirgi kuni' : `har oyning ${d}-kuni${d > SAFE_DAY ? ' (qisqa oyda oxirgi kuni)' : ''}`);

/** Qoidalar tarixi: nima qilindi va qayerdan */
export const RULE_ACTION: Record<RuleAction, string> = { created: 'Yaratildi', changed: "O'zgartirildi", stopped: "To'xtatildi", started: 'Yoqildi', deleted: "O'chirildi" };
export const RULE_VIA: Record<RuleVia, string> = { telegram: 'Telegram tugmasi', panel: 'panel', chat: 'suhbatda aytdi', palantir: "o'zi" };

/** Daqiqalar odam tilida: «45 daqiqa», «2 soat», «3 kun» */
export const span = (minutes: number): string => {
  if (minutes >= 24 * 60) { const d = Math.floor(minutes / (24 * 60)), h = Math.round((minutes % (24 * 60)) / 60); return h && d < 3 ? `${d} kun ${h} soat` : `${d} kun`; }
  if (minutes >= 60) { const h = Math.floor(minutes / 60), m = Math.round(minutes % 60); return m ? `${h} soat ${m} daqiqa` : `${h} soat`; }
  return `${Math.max(1, Math.round(minutes))} daqiqa`;
};

export const METRIC_LABEL: Record<SignalMetric, string> = {
  inquiries: 'Murojaatlar', new_customers: 'Yangi mijozlar', missed_calls: "O'tkazib yuborilgan qo'ng'iroqlar", bookings: 'Qabulga yozilganlar', requests: "So'rovlar",
  waiting: 'Javob kutayotgan mijozlar', open_requests: "Ochiq so'rovlar", overdue_tasks: 'Muddati o\'tgan vazifalar', revenue: 'Tushum', appointments: 'Qabullar', no_shows: 'Kelmagan mijozlar',
};
export const metricValue = (m: SignalMetric, n: number): string => (m === 'revenue' ? `${money(n)} so'm` : `${n} ta`);

/** Bir og'iz so'z bilan: nima bo'lganda (server/orders/signals) */
function signalWhen(s: SignalSpec): string {
  if (s.kind === 'event') {
    if (s.on === 'new_customer') return 'yangi mijoz kelganda';
    if (s.on === 'message') return s.words.length ? `mijoz xabarida shu so'zlardan biri bo'lsa: ${s.words.join(', ')}` : 'mijoz yozganda';
    if (s.on === 'missed_call') return "qo'ng'iroq o'tkazib yuborilganda";
    if (s.on === 'request') return s.requestKind ? `yangi so'rov tushganda (${requestKind(s.requestKind)})` : "yangi so'rov tushganda";
    if (s.on === 'booking') return 'mijoz qabulga yozilganda';
    return s.minAmount ? `${money(s.minAmount)} so'm yoki undan ko'p to'lov tushganda` : "to'lov tushganda";
  }
  if (s.kind === 'silence') {
    const t = span(s.minutes);
    return s.of === 'reply' ? `mijozga ${t} javob yozilmasa` : s.of === 'inquiries' ? `${t} davomida yangi murojaat bo'lmasa` : s.of === 'request' ? `so'rov ${t} yopilmasa`
      : s.of === 'task' ? `vazifa muddatidan ${t} o'tib ham bajarilmasa` : `mijoz ${t} javob bermasa`;
  }
  const period = { now: 'hozir', today: 'bir kunda', week: 'haftada', month: 'oyda' }[s.period];
  // «Muddati o'tgan vazifam bo'lsa ayt» — «0 tadan oshsa» emas
  if (s.compare === 'number' && s.op === 'above' && !s.value) return `${METRIC_LABEL[s.metric].toLowerCase()}${s.period === 'now' ? '' : ` ${period}`} birorta bo'lsa ham`;
  const limit = s.compare === 'usual' ? `odatdagidan ${s.value}% ${s.op === 'above' ? "ko'p" : 'kam'} bo'lsa` : `${metricValue(s.metric, s.value)}${s.op === 'above' ? 'dan oshsa' : "dan kam bo'lsa"}`;
  return `${METRIC_LABEL[s.metric].toLowerCase()} ${period} ${limit}`;
}
/** Dastur yozadigan xabarda aynan nima bor (server/orders/signals/data.ts satrlari) — kartada ham, modelga ham shu: ortiqcha narsa va'da qilinmasin */
export const ALERT_HAS = {
  event: {
    new_customer: 'ismi, qayerdan kelgani va birinchi gapi', message: 'ismi, kanali va yozgani', missed_call: 'raqami, ismi va vaqti', request: "turi, ismi, telefoni va mazmuni",
    booking: 'ismi va vaqti', payment: "summa, to'lov turi, ismi, xizmat va shifokor",
  },
  silence: { reply: 'ismi, yozgani va qancha kutgani', inquiries: 'oxirgi murojaat vaqti', request: 'turi, ismi, telefoni, mazmuni va qancha kutgani', task: 'vazifa nomi va muddati', customer: 'ismi va necha kun jimligi' },
  limit: 'faqat son', limit_now: "soni va ro'yxati",
} as const;
const alertHas = (s: SignalSpec): string => (s.kind === 'event' ? ALERT_HAS.event[s.on] : s.kind === 'silence' ? ALERT_HAS.silence[s.of] : s.period === 'now' ? ALERT_HAS.limit_now : ALERT_HAS.limit);

function signalDetails(s: SignalSpec): string {
  const when = s.kind === 'limit' && s.at ? `${s.at} da tekshiriladi · ${s.monthDay ? monthly(s.monthDay) : days(s.days)}` : s.from && s.to ? `${s.from}–${s.to}` : 'kecha-yu kunduz';
  return [signalWhen(s), when, s.act ? 'AI xodim bajaradi' : `xabarda: ${alertHas(s)}`].join(' · ');
}

/** Tuzilmaning qisqa tafsiloti: qayerda, qachon, qancha */
export function specDetails(spec: OrderSpec, cams: Camera[]): string {
  const cam = 'cameraId' in spec ? cams.find(c => c.id === spec.cameraId) : null;
  // Kamera o'chirilgan bo'lsa — «hamma kamera» deb adashtirmaslik uchun aniq aytiladi
  const where = 'cameraId' in spec ? (cam ? cam.name : spec.cameraId ? "o'chirilgan kamera" : 'hamma kamera') : '';
  if (spec.kind === 'schedule') return [spec.at, spec.monthDay ? monthly(spec.monthDay) : days(spec.days), ...(spec.quiet ? ["faqat gap bo'lsa yozadi"] : [])].join(' · ');
  if (spec.kind === 'watch') {
    const zone = cam?.zones.find(z => z.id === spec.zoneId);
    return [zone ? `${where} · ${zone.name}` : where, hours(spec.from, spec.to), spec.minutes ? `${spec.minutes} daqiqa davom etsa` : 'darhol'].join(' · ');
  }
  if (spec.kind === 'look') return [where, spec.at ? `${spec.at} · ${days(spec.days)}` : `har ${spec.everyMin} daqiqada · ${hours(spec.from, spec.to)}`, 'kadr AI\'ga yuboriladi'].join(' · ');
  if (spec.kind === 'event' || spec.kind === 'limit' || spec.kind === 'silence') return signalDetails(spec);
  return 'har ishida amal qiladi';
}
