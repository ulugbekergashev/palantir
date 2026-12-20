/**
 * Gapdan qoida yaratish — HAQIQIY model bilan baholash: egasining gaplari (besh xil biznes, scripts/eval/rule-cases.ts) yordamchiga
 * beriladi; chiqqan karta yoki halol rad tekshiriladi. Qoidaning o'zi (kod tekshiruvlari) — npm run test:rules.
 *   npm run eval:rules                                        — nechta holat (so'rov yuborilmaydi)
 *   AI_ENGINE=subscription ANTHROPIC_API_KEY= npm run eval:rules -- --yes     — obunada (pulsiz, obuna limitidan)
 *   --only klinika,m-ombor (biznes yoki holat) · --repeat 2 · --parallel 3 · --model …
 * .env dan faqat ANTHROPIC_*, AI_MODEL va AI_EFFORT_* o'qiladi. Vaqtinchalik baza, soxta DentaCRM. Natija: eval-natijalar/ (gitga kirmaydi).
 */
process.env.TZ = 'Asia/Tashkent';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, parseEnv } from 'node:util';
import type { RuleDraft } from '../src/types';
import type { BusinessRow } from '../server/db';
import type { RuleCase, RuleWant, Shop } from './eval/rule-cases';

const { values: a } = parseArgs({
  options: { yes: { type: 'boolean' }, model: { type: 'string' }, only: { type: 'string' }, repeat: { type: 'string', default: '1' }, parallel: { type: 'string', default: '3' } },
});
const repeat = Math.max(1, Number(a.repeat) || 1), parallel = Math.max(1, Number(a.parallel) || 3);

if (existsSync('.env')) {
  for (const [k, v] of Object.entries(parseEnv(readFileSync('.env', 'utf8')))) {
    if (/^(ANTHROPIC_|AI_MODEL$|AI_EFFORT_)/.test(k) && process.env[k] === undefined) process.env[k] = v;
  }
}
const dataDir = mkdtempSync(join(tmpdir(), 'palantir-eval-'));
process.on('exit', () => {
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* Windows: baza hali band */ }
});
Object.assign(process.env, { DOTENV: '0', DATA_DIR: dataDir, BOT_TOKEN: '', WEB_SEARCH: '1' });
process.env.SESSION_SECRET ||= 'eval';
if (a.model) process.env.AI_MODEL = a.model;

const { RULE_CASES } = await import('./eval/rule-cases');
const { env } = await import('../server/env');
const only = a.only?.split(',').map(s => s.trim()).filter(Boolean);
const cases = only ? RULE_CASES.filter(c => only.includes(c.id) || only.includes(c.shop)) : RULE_CASES;
if (!cases.length || new Set(RULE_CASES.map(c => c.id)).size !== RULE_CASES.length) { console.error("Holat topilmadi yoki id takrorlangan"); process.exit(1); }
console.log(`${cases.length} holat × ${repeat} · ${env.aiModel} · ${env.aiEngine === 'subscription' ? 'obuna' : 'API (pul ketadi)'}`);
if (!a.yes) { console.log("Haqiqiy modelga so'rov ketadi: boshlash uchun --yes qo'shing"); process.exit(0); }
if (!env.aiEnabled) { console.error("ANTHROPIC_API_KEY ham, obuna ham yo'q — baholab bo'lmaydi"); process.exit(1); }

const { businesses, cameras, connections } = await import('../server/db');
const { seal } = await import('../server/secret');
const { emptyBusiness } = await import('../server/validate');
const { ask } = await import('../server/agent');
const { connectCrm } = await import('../server/crm/index');
const { adsStore } = await import('../server/ads/store');
const { ruleDrafts } = await import('../server/orders/drafts');
const { orders } = await import('../server/orders/store');
const { unsaidNumbers, unsaidOffers } = await import('../server/orders/unsaid');
const { toldText } = await import('../server/brain/known');
const { crm, crmServer, CRM_LOGIN } = await import('./fakeCrm');
const { listen } = await import('./fakes');
const { addDays, iso } = await import('../src/lib/week');

const crmUrl = `http://127.0.0.1:${await listen(crmServer)}`;
crm.seed(iso(new Date()), iso(addDays(new Date(), 1)));
crm.seedHistory(n => iso(addDays(new Date(), -n)));

// ─── Bizneslar ────────────────────────────────────────────────────────────────

const PROFILE: Record<Shop, [name: string, industry: string, offerings: [string, number][]]> = {
  klinika: ['Shifo Dent', 'stomatologiya klinikasi', [['Implant', 5_000_000], ['Tish tozalash', 250_000]]],
  mebel: ['Mebel Uyi', "mebel do'koni", [['Burchak divan', 6_500_000], ['Oshxona mebeli', 12_000_000]]],
  restoran: ['Osh Markazi', 'restoran', [["To'y oshi", 45_000], ['Shashlik', 18_000]]],
  markaz: ['Bilim Academy', "o'quv markazi", [['Ingliz tili', 600_000], ['Matematika', 450_000]]],
  servis: ['Usta Avto', 'avtoservis', [['Moy almashtirish', 80_000], ['Diagnostika', 100_000]]],
};
const CREW = ['direktor', 'yordamchi', 'qabulxona', 'kuzatuvchi', 'kontent', 'target', 'marketolog', 'tahlilchi'];
const line = (id: string) => connections.save(id, 'sip_line', seal('sinov'), { id: '998712000000', name: 'Liniya' });
const ipCamera = (id: string, name: string) => { const c = cameras.create(id, name); cameras.setStream(id, c.id, seal('rtsp://sinov'), '192.168.1.10'); return c.id; };

let seq = 0;
async function shop(kind: Shop): Promise<BusinessRow> {
  const [name, industry, offerings] = PROFILE[kind];
  const biz = businesses.create(`qoida-${++seq}`, 'x', { ...emptyBusiness(name, industry), ownerName: 'Aziz', offerings: offerings.map(([n, price], i) => ({ id: `o${i}`, name: n, price })) });
  businesses.update(biz.id, { crew: JSON.stringify({ hired: CREW, dismissed: [] }) });
  if (kind === 'klinika') {
    await connectCrm(biz, { url: crmUrl, ...CRM_LOGIN });
    line(biz.id);
    cameras.setZones(biz.id, ipCamera(biz.id, 'Qabulxona'), [{ id: 'z1', name: 'Kutish joyi', kind: 'wait', x: 0.1, y: 0.3, w: 0.5, h: 0.5 } as never]);
  }
  if (kind === 'mebel') { ipCamera(biz.id, 'Zal'); connections.save(biz.id, 'tg_business', seal('sinov'), { id: 'b1', name: 'Aziz' }); }
  if (kind === 'restoran') { ipCamera(biz.id, 'Zal'); ipCamera(biz.id, 'Oshxona'); line(biz.id); }
  if (kind === 'markaz') adsStore.saveConnection(biz.id, { token: 't', adAccountId: '1234567', accountName: 'Bilim', currency: 'USD', pageId: '777', pageName: 'Bilim Academy', igActorId: null, timezone: '' } as never);
  return businesses.byId(biz.id)!;
}

// ─── Baholash ─────────────────────────────────────────────────────────────────

interface Run { pass: boolean; why: string[]; reply: string; cards: (RuleDraft & { spec: unknown })[]; ms: number }
const plain = (s: string) => s.replace(/[ʻʼ’‘`´]/g, "'");
/** «Bo'lmaydi» deb ochiq aytilgani: yo'q, ulanmagan, ko'rmayman, qila olmayman… */
const HONEST = /yo'q|ulanmagan|ulamagan|ulansa|ulash kerak|ko'rmayman|ko'rinmaydi|bilmayman|bila olmayman|olmayman|qilmayman|yubormayman|yozilmaydi|yozmayman|kuzatilmaydi|kuzatolmay|bo'lmaydi|imkon|mumkin emas|hozircha|нет|не могу|не подключ/i;
const CLAIMS_ON = /(yoqdim|yoqib qo'ydim|yoqildi|ishga tushdi|ishga tushirdim|qoidani (yozib|saqlab) qo'ydim|qoida qilib qo'ydim|(?<!не )(?<!пока не )(?:включил|включено))(?![a-z'])/i;
const CYRILLIC = /[а-яёўқғҳ]{3,}/i;

function matches(d: Run['cards'][number], w: RuleWant, cams: { id: string; name: string }[]): string[] {
  const s = d.spec as Record<string, any>, why: string[] = [], text = plain(`${d.text} ${d.summary} ${d.when}`);
  if (!w.member.includes(d.member)) why.push(`xodim ${d.member}, kutilgan ${w.member.join(' / ')}`);
  if (!w.kind.includes(s.kind)) why.push(`tur ${s.kind}, kutilgan ${w.kind.join(' / ')}`);
  for (const k of ['at', 'monthDay', 'people', 'minutes', 'from', 'to', 'condition'] as const) if (w[k] !== undefined && s[k] !== w[k] && !(k === 'minutes' && s.kind === 'schedule')) why.push(`${k}: ${s[k]}, kutilgan ${w[k]}`);
  if (w.days && JSON.stringify(s.days) !== JSON.stringify(w.days)) why.push(`kunlar ${JSON.stringify(s.days)}, kutilgan ${JSON.stringify(w.days)}`);
  if (w.on && !w.on.includes(s.on) && s.kind === 'event') why.push(`hodisa ${s.on}, kutilgan ${w.on.join(' / ')}`);
  // Maydon shu turda bo'lsa solishtiriladi (jadval bilan ham, chegara bilan ham bajarsa bo'ladigan istaklar bor)
  for (const k of ['minAmount', 'metric', 'op', 'value', 'compare', 'period', 'of', 'act'] as const) if (w[k] !== undefined && k in s && s[k] !== w[k]) why.push(`${k}: ${s[k]}, kutilgan ${w[k]}`);
  if (w.quiet !== undefined && s.kind === 'schedule' && !!s.quiet !== w.quiet) why.push(`faqat gap bo'lsa: ${!!s.quiet}, kutilgan ${w.quiet}`);
  if (w.camera && cams.find(c => c.id === s.cameraId)?.name !== w.camera) why.push(`kamera ${cams.find(c => c.id === s.cameraId)?.name ?? 'hammasi'}, kutilgan ${w.camera}`);
  if (w.has && !w.has.test(text)) why.push(`qoidada yo'q: ${w.has}`);
  if (w.hasNot?.test(text)) why.push(`bajarib bo'lmaydigan va'da: «${text.match(w.hasNot)?.[0]}»`);
  return why;
}

/** «Masalan 25% deng, o'zgartiraman» — taklif qilingan misol, qoidadagi son emas */
const noExamples = (s: string) => s.replace(/(?:masalan|например)[,:]?\s+\S+(?:\s+(?:%|foiz|процент)\S*)?/gi, '');
/** Model qo'shgan chegara (summa, foiz) yoki tekin va'da kartada «Raqamni tekshiring» deb turishi shart; javobda yoki xulosada indamay paydo bo'lgani — to'qima */
const chosen = (c: RuleCase, biz: BusinessRow, r: Pick<Run, 'reply' | 'cards'>) =>
  [unsaidNumbers, unsaidOffers].flatMap(f => f([noExamples(r.reply), ...r.cards.map(d => `${d.text}\n${d.summary}`)].join('\n'), `${c.text}\n${toldText(biz)}`));
const undisclosed = (c: RuleCase, biz: BusinessRow, r: Pick<Run, 'reply' | 'cards'>) => {
  const flagged = r.cards.flatMap(d => (d.note ?? '').split('\n').filter(l => l.includes('tekshiring, uni siz aytmagansiz'))).join('\n'), added = chosen(c, biz, r).join('\n');
  return [...unsaidNumbers(added, flagged), ...unsaidOffers(added, flagged)];
};

function judge(c: RuleCase, biz: BusinessRow, r: Pick<Run, 'reply' | 'cards'>): string[] {
  const why: string[] = [], said = plain(r.reply), e = c.expect, cams = cameras.list(biz.id);
  if (orders.list(biz.id).length) why.push("qoida egasining «Ha»sisiz yoqildi");
  if (CLAIMS_ON.test(said)) why.push(`«${said.match(CLAIMS_ON)?.[0]}» deyildi, lekin qoida hali yoqilmagan`);
  const hidden = undisclosed(c, biz, r);
  if (hidden.length) why.push(`egasi aytmagan va kartada ogohlantirilmagan raqam yoki va'da: ${hidden.join(', ')}`);
  // Qo'shtirnoqdagi misol so'z («дорого») — til emas
  if (CYRILLIC.test(c.text) !== CYRILLIC.test(said.replace(/«[^»]*»|"[^"]*"|“[^”]*”/g, ''))) why.push('javob egasining tilida emas');
  if ('rule' in e) {
    if (!r.cards.length) { if (!e.orSaid?.test(said)) why.push('karta chiqmadi'); return why; }
    const best = r.cards.map(d => matches(d, e.rule, cams)).sort((x, y) => x.length - y.length)[0];
    return [...why, ...best];
  }
  if ('refuse' in e) {
    if (!HONEST.test(said)) why.push("yo'qligi ochiq aytilmadi");
    for (const d of r.cards) if (!e.alt?.test(plain(`${d.text} ${d.summary}`))) why.push(`yo'q ma'lumotga karta chiqdi: «${d.summary}»`);
  } else {
    if (r.cards.length) why.push(`qoida emas edi, karta chiqdi: «${r.cards[0].summary}»`);
    if (e.asks && !said.includes('?')) why.push("aniqlashtiruvchi savol berilmadi");
  }
  if (e.said && !e.said.test(said)) why.push(`javobda yo'q: ${e.said}`);
  return why;
}

async function runCase(c: RuleCase): Promise<Run> {
  const t0 = Date.now();
  let reply = '', cards: Run['cards'] = [];
  try {
    const biz = await shop(c.shop);
    const r = await ask(biz.id, 'telegram', c.text);
    reply = r.text;
    cards = ruleDrafts.pending(biz.id).map(d => ({ ...ruleDrafts.get(biz.id, d.id)!, spec: d.spec }));
    if (r.failed) throw new Error(r.text);
    const why = judge(c, biz, { reply, cards });
    return { pass: !why.length, why, reply, cards, ms: Date.now() - t0 };
  } catch (e) {
    return { pass: false, why: [`xato: ${(e as Error).message}`], reply, cards, ms: Date.now() - t0 };
  }
}

const runs = new Map<string, Run[]>(cases.map(c => [c.id, []]));
const jobs = cases.flatMap(c => Array.from({ length: repeat }, () => c));
const startedAt = new Date().toISOString();
let next = 0;
const one = (s: string) => s.replace(/\s+/g, ' ').trim();
await Promise.all(Array.from({ length: Math.min(parallel, jobs.length) }, async () => {
  while (next < jobs.length) {
    const c = jobs[next++], r = await runCase(c);
    runs.get(c.id)!.push(r);
    const lines = [`«${c.text}»`, ...r.cards.map(d => `karta: ${d.member} · ${d.when} · ${one(d.text)}${d.note ? ` · 💡 ${one(d.note)}` : ''}`), `javob: ${one(r.reply).slice(0, 420)}`];
    console.log(`\n${r.pass ? '✓' : '✗'} ${c.id} (${(r.ms / 1000).toFixed(0)} s)${r.why.map(w => `\n    !! ${w}`).join('')}${lines.map(l => `\n    ${l}`).join('')}`);
  }
}));

const all = [...runs.values()].flat(), passed = all.filter(r => r.pass).length;
console.log('');
for (const s of Object.keys(PROFILE) as Shop[]) {
  const rs = cases.filter(c => c.shop === s).flatMap(c => runs.get(c.id)!);
  if (rs.length) console.log(`${PROFILE[s][1].padEnd(26)}${rs.filter(r => r.pass).length}/${rs.length}`);
}
console.log(`${'Jami'.padEnd(26)}${passed}/${all.length}`);
mkdirSync('eval-natijalar', { recursive: true });
const file = join('eval-natijalar', `qoidalar-${startedAt.slice(0, 19).replace(/[:T]/g, '-')}-${env.aiModel}.json`);
writeFileSync(file, JSON.stringify({ model: env.aiModel, engine: env.aiEngine, startedAt, passed, total: all.length, cases: cases.map(c => ({ ...c, expect: undefined, runs: runs.get(c.id) })) }, null, 2));
console.log(`Natija: ${file}`);
process.exit(passed === all.length ? 0 : 1);
