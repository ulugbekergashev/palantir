/** Signal xabarining matni (sof): nima bo'ldi, necha marta, qaysi qoida. Begona odamning so'zi HTML'dan tozalanadi */
import type { LimitSpec, SignalSpec } from '../../../src/types';
import { METRIC_LABEL, metricValue } from '../../../src/lib/orders';
import type { Found, Measured } from './data';
import { MAX_ALERTS_DAY, MAX_ACTS_DAY, clock } from './logic';

/** Bitta xabarda shuncha satr; qolgani — «yana N ta» */
export const MAX_LINES = 5;
/** Xodimga beriladigan faktlar */
const MAX_FACTS = 20;
export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const TITLE = {
  new_customer: ['🆕', 'Yangi mijoz'], message: ['💬', 'Mijoz yozdi'], missed_call: ['📞', "O'tkazib yuborilgan qo'ng'iroq"], request: ['📌', "Yangi so'rov"], booking: ['📅', 'Qabulga yozildi'], payment: ['💵', "To'lov tushdi"],
  reply: ['⏳', 'Mijoz javob kutyapti'], inquiries: ['🔕', 'Murojaat yo\'q'], task: ['⏰', 'Vazifa bajarilmadi'], customer: ['🤐', 'Mijoz javob bermadi'],
} as const;
export function titleOf(s: SignalSpec): readonly [string, string] {
  if (s.kind === 'event') return TITLE[s.on];
  if (s.kind === 'silence') return s.of === 'request' ? ['⏳', "So'rov yopilmadi"] : TITLE[s.of];
  return [s.op === 'above' ? '📈' : '📉', METRIC_LABEL[s.metric]];
}

/** «Yangi mijoz: 3 ta» — jurnal sarlavhasi ham shu */
export const headline = (s: SignalSpec, n: number): string => `${titleOf(s)[1]}${n > 1 ? `: ${n} ta` : ''}`;

const PERIOD = { now: 'hozir', today: 'bugun', week: 'shu hafta', month: 'shu oy' } as const;
/** Chegara o'tildi — sonlar bilan, taxminsiz */
export function limitLine(s: LimitSpec, m: Measured): string {
  const v = metricValue(s.metric, m.value), when = `${METRIC_LABEL[s.metric]} ${PERIOD[s.period]}: ${v}`;
  const calls = s.metric === 'missed_calls' && m.notCalledBack !== null ? ` (${m.notCalledBack} tasiga hali qayta qo'ng'iroq qilinmagan)` : '';
  if (s.compare === 'usual' && m.base !== null) {
    const pct = Math.round(Math.abs(m.value - m.base) / m.base * 100);
    return `${when}${calls} — odatda shu paytgacha ${metricValue(s.metric, Math.round(m.base * 10) / 10)}, ya'ni ${pct}% ${s.op === 'above' ? "ko'p" : 'kam'}`;
  }
  // «Bo'lsa ayt» (0 dan ko'p): chegarani eslatish ortiqcha
  return s.op === 'above' && !s.value ? `${when}${calls}` : `${when}${calls} — chegara ${metricValue(s.metric, s.value)}${s.op === 'above' ? "dan oshdi" : 'dan kam'}`;
}
const rest = (n: number, max: number): string[] => (n > max ? [`… yana ${n - max} ta`] : []);
/** Chegara xabari: son va (ayni damdagi bo'lsa) ro'yxati — «3 ta» degani yetmaydi, egasi kimligini bilishi kerak */
export const limitText = (s: LimitSpec, m: Measured): string => [limitLine(s, m), ...m.items.slice(0, MAX_LINES).map(i => `• ${i.line}`), ...rest(m.items.length, MAX_LINES)].join('\n');
export const limitFact = (s: LimitSpec, m: Measured): string => [limitLine(s, m), ...m.items.slice(0, MAX_FACTS).map(i => i.fact), ...rest(m.items.length, MAX_FACTS)].join('; ');

/** Bugungi chegaraga yetgan: egasi «nega jim bo'lib qoldi» demasin */
const LAST_TODAY = `Bugun shu qoida bo'yicha oxirgi xabar (${MAX_ALERTS_DAY} ta bo'ldi) — qolgani ertaga bitta xabarda keladi.`;

export const linesOf = (found: readonly Found[], s: SignalSpec, now: number): string[] => {
  const shown = found.slice(0, MAX_LINES).map(f => (s.kind === 'event' && s.on !== 'payment' ? `${clock(f.at, now)} · ${f.line}` : f.line));
  return [...shown, ...rest(found.length, MAX_LINES)];
};

/** Telegram xabari (kod yozgan, AI'siz). why — xodim ishlay olmagan bo'lsa sababi */
export function alertHtml(s: SignalSpec, ruleText: string, found: readonly Found[], now: number, opts: { last: boolean; why?: string }): string {
  const lines = linesOf(found, s, now), [icon] = titleOf(s);
  return [
    `${icon} <b>${esc(headline(s, found.length))}</b>`,
    ...lines.map(l => (lines.length > 1 && !l.startsWith('…') ? `• ${esc(l)}` : esc(l))),
    ...(opts.why ? ['', `⚠️ ${esc(opts.why)}`] : []),
    '', `<i>Qoida: ${esc(ruleText)}</i>`,
    ...(opts.last ? [`<i>${LAST_TODAY}</i>`] : []),
  ].join('\n');
}

/** Xodimga topshiriq: egasining qoidasi va kod tekshirgan faktlar. Begona matn yo'q — u kerak bo'lsa, xodim asbob bilan o'qiydi */
export const actPrompt = (s: SignalSpec, ruleText: string, found: readonly Found[], now: number): string => [
  `⚡ Egasining qoidasi ishladi: ${ruleText}`,
  `Nima bo'ldi (dastur tekshirgan): ${titleOf(s)[1]}${found.length > 1 ? ` — ${found.length} ta` : ''}`,
  ...found.slice(0, MAX_FACTS).map(f => `- ${clock(f.at, now)}: ${f.fact}`),
  ...rest(found.length, MAX_FACTS),
  "Qoidada aytilganini hozir bajaring va egasiga natijani qisqa yozing (avval nima bo'lgani, keyin nima qildingiz).",
].join('\n');

export const ACTS_FULL = `Xodim bugun bu qoidani ${MAX_ACTS_DAY} marta bajardi — limitni tejash uchun bugun endi faqat xabar beraman.`;
