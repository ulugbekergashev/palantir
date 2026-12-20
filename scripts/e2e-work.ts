/**
 * Kunlik ish sinovi — haqiqiy kalitsiz:
 *   sof qoidalar: soha profili (klinika, o'quv markazi, xizmat, ishlab chiqarish, savdo), ertalabki reja (tartib, unutilgan mijozlar,
 *   tugmalar, dushanba yakuni, qaytarish), natijasi so'raladigan vazifalar;
 *   server: mijozning keyingi qadami (panel), ertalabki reja Telegram'da tugmalar bilan, «✍️» — yordamchi qayta yozish xabarini tayyorlaydi,
 *   uchrashuv vazifasi bajarildi → natija so'raladi → egasining gapi yordamchiga shu vazifa haqida ekani bilan boradi va mijoz yangilanadi.
 * Ishga tushirish: npm run test:work
 */
process.env.TZ = 'Asia/Tashkent';
// Bu sinov server modullarini o'zi import qiladi (outcome → db): haqiqiy bazaga tegmasin
import './isolate';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ALL_PACKS, EDUCATION_PACK, MANUFACTURING_PACK, SERVICES_PACK, industryOf } from '../src/data/industries';
import type { Lead, Task } from '../src/types';
import { stamp } from '../src/lib/week';
import { forgottenLeads, joinMorning, planText, TG_TEXT, weeklyDue, type PlanInput } from '../server/plan';
import { wantsOutcome } from '../server/outcome';
import { CUSTOMER, OWNER, ai, aiServer, listen, press, say, sent, sleep, tgServer, waitFor, type Sent, stopProcess } from './fakes';

const results: boolean[] = [];
const ok = (name: string, cond: unknown, info = '') => { results.push(!!cond); console.log(`${cond ? '  ✓' : '  ✗'} ${name}${info ? ` — ${info}` : ''}`); };

console.log('\n# Soha profillari');
ok('klinika: stomatologiya, tibbiyot yoki DentaCRM ulangan', industryOf('stomatologiya').kind === 'clinic' && industryOf("go'zallik saloni", true).kind === 'clinic');
ok("o'quv markazi, kurslar, IELTS", industryOf("o'quv markazi").kind === 'education' && industryOf('IELTS kurslari').kind === 'education' && industryOf('Учебный центр').kind === 'education');
ok('xizmat: IT, agentlik, qurilish', industryOf('IT: klinikalar uchun AI yordamchi va DentaCRM').kind === 'services' && industryOf('reklama agentligi').kind === 'services' && industryOf('Ремонт квартир').kind === 'services');
ok('ishlab chiqarish: zavod, ulgurji', industryOf('mebel zavodi').kind === 'manufacturing' && industryOf('Оптовая торговля').kind === 'manufacturing');
ok("savdo — qolganlari («mebel do'koni», bo'sh)", industryOf("mebel do'koni").kind === 'retail' && industryOf('').kind === 'retail');
ok("har ro'yxatda id takrorlanmaydi", [EDUCATION_PACK, SERVICES_PACK, MANUFACTURING_PACK].every(p => new Set(p.map(q => q.id)).size === p.length) && ALL_PACKS.length > 40);
ok('mijozni atash sohaga mos', industryOf('stomatologiya').customer.many === 'bemorlar' && industryOf("o'quv markazi").customer.one === "o'quvchi");

console.log('\n# Ertalabki reja (sof)');
const now = new Date('2026-10-19T08:00:00'); // dushanba
const iso = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
const lead = (id: string, name: string, over: Partial<Lead> = {}): Lead => ({
  id, name, phone: null, username: null, reachable: true, channel: 'manual', lastInboundAt: null, stage: 'contacted', note: null, source: null,
  nextStep: null, nextAt: null, createdAt: iso(10), updatedAt: iso(10), ...over,
});
const task = (id: string, title: string, dueAt: string | null): Task => ({ id, title, notes: null, dueAt, callTo: null, spoken: false, status: 'open', remindedAt: null, createdAt: iso(3) });
const base: PlanInput = {
  now, ownerName: 'Aziz', profile: industryOf('IT xizmatlari'), tasks: [], leads: [], repliesPending: 0, outboundDrafts: 0, crmLines: [], holidays: [], week: null, recall: 0, autoPrep: false,
};
ok("aytadigan narsa yo'q — reja yuborilmaydi", planText(base) === null);
const leads = [
  lead('due1', 'Tabassum', { nextStep: 'taklif yuborish', nextAt: '2026-10-19T10:00' }),
  lead('late1', 'Universitet', { nextStep: "qo'ng'iroq", nextAt: '2026-10-16T09:00' }),
  lead('later', 'Kelajak', { nextStep: 'uchrashuv', nextAt: '2026-10-25T09:00' }),
  lead('f1', 'Shifo Dent', { updatedAt: iso(9) }),
  lead('f2', 'Nur Med', { updatedAt: iso(5), note: 'narx so\'radi' }),
  lead('f3', 'Smile', { updatedAt: iso(4) }),
  lead('f4', 'Dental Pro', { updatedAt: iso(3) }),
  lead('recent', 'Yaqinda', { updatedAt: iso(1) }),
  lead('fresh', 'Yangi klinika', { createdAt: iso(0.2), updatedAt: iso(0.2), stage: 'new', phone: '+998 90 000 11 22' }),
];
ok("unutilganlar: keyingi qadamsiz va 3+ kun jim, eng uzog'i birinchi", forgottenLeads(leads, now, 3).map(l => l.id).join() === 'f1,f2,f3,f4');
const plan = planText({ ...base, leads, repliesPending: 2, tasks: [task('t1', 'Hisobot', '2026-10-19T15:00'), task('t2', 'Bank', '2026-10-17T09:00')],
  week: { leadsAdded: 4, tasksDone: 7, crmLine: null } })!;
const h = plan.html;
const at = (s: string) => h.indexOf(s);
ok('reja: tasdiq kutayotganlar eng tepada', at('Tasdig') > 0 && at('Tasdig') < at('Bugungi qadamlar'), h.slice(0, 120));
ok('reja: bugungi va kechikkan qadamlar (kechikkani birinchi, kechikkani belgilangan)', at('Universitet') < at('Tabassum') && h.includes('taklif yuborish') && !h.includes('Kelajak'));
ok('reja: vazifalar — bugun va kechikkan', h.includes('Hisobot') && h.includes('🔴 Kechikkan (1)'));
ok("reja: unutilganlar soha bo'yicha atalgan («mijozlar»), izohi bilan", h.includes('Unutilgan mijozlar (4)') && h.includes("narx so'radi") && !h.includes('Yaqinda'));
ok('reja: 3 tagacha «✍️» tugma — unutilganlarga', plan.buttons.length === 3 && plan.buttons[0][0].data === 'fu|f1' && plan.buttons[0][0].text.includes('Shifo Dent'));
ok('reja: yangi mijozlar va dushanba yakuni', h.includes('Yangi mijozlar (1)') && h.includes("O'tgan hafta") && h.includes('Bajarilgan vazifalar: 7'));
ok("G10: haftalik yakun — shu haftaning birinchi rejasida (dushanba kompyuter o'chiq bo'lsa — seshanba); shu hafta yuborilgan bo'lsa — yo'q", weeklyDue('2026-11-12', '2026-11-16') && weeklyDue(null, '2026-11-16') && !weeklyDue('2026-11-16', '2026-11-16') && !weeklyDue('2026-11-17', '2026-11-16'));
const clinicPlan = planText({ ...base, profile: industryOf('stomatologiya'), leads: [lead('p', 'Bemor', { updatedAt: iso(2) })], recall: 34, crmLines: ['📅 Bugun 12 ta qabul'] })!;
ok("klinika: bemorlar deb ataladi, 1 kun jim — unutilgan; qaytarish ro'yxati tugmasi", clinicPlan.html.includes('Unutilgan bemorlar (1)') && clinicPlan.html.includes('34 ta bemor') && clinicPlan.buttons.some(r => r[0].data === 'rc|list'));
ok("klinika: CRM qatorlari qadamlardan oldin", clinicPlan.html.indexOf('12 ta qabul') < clinicPlan.html.indexOf('Unutilgan'));
ok("dushanba: hafta bo'sh bo'lsa — yakun bloki yo'q (va faqat shu bilan reja yuborilmaydi)", planText({ ...base, week: { leadsAdded: 0, tasksDone: 0, crmLine: null } }) === null);
const wrote = iso(12);
const prepPlan = planText({ ...base, autoPrep: true, leads: [lead('w', 'Yozgan', { updatedAt: iso(9), lastInboundAt: wrote }), lead('n', 'Yozmagan', { updatedAt: iso(9) })] })!;
ok("AI o'zi faqat bizga yozgan mijozga xabar tayyorlaydi; yozmaganiga — egasi tugma bilan", prepPlan.prep.map(x => `${x.id}:${x.kind}`).join() === 'w:silent' && prepPlan.buttons.length === 1 && prepPlan.buttons[0][0].data === 'fu|n');
const noWriter = planText({ ...base, autoPrep: true, writer: false, leads: [lead('w', 'Yozgan', { updatedAt: iso(9), lastInboundAt: wrote }), lead('n', 'Yozmagan', { updatedAt: iso(9) })] })!;
ok("Qabulxona jamoada yo'q — xabar tayyorlanmaydi, «✍️» tugmasi ham yo'q; kim yozishi aytiladi", !noWriter.prep.length && !noWriter.buttons.some(r => r.some(x => x.data.startsWith('fu|')))
  && noWriter.html.includes("AI administratorning ishi") && noWriter.html.includes('Unutilgan'), noWriter.html.slice(-300));
{
  const p = { html: '☀️ Reja', buttons: [[{ text: '✍️ Ali', data: 'fu|1' }]] }, d = { html: '🧭 Direktor', buttons: [[{ text: '✅ 1', data: 'dv|a' }]] };
  const one = joinMorning(p, d);
  ok("ertalab bitta xabar: kun rejasi va Direktor hisoboti, tugmalari birga", one.length === 1 && one[0].html.startsWith('☀️ Reja') && one[0].html.endsWith('🧭 Direktor') && one[0].buttons.length === 2);
  ok("juda uzun bo'lsa — ikki xabar; biri yo'q bo'lsa — boshqasi o'zi", joinMorning({ ...p, html: 'x'.repeat(TG_TEXT) }, d).length === 2 && joinMorning(null, d)[0] === d && joinMorning(p, null)[0] === p && !joinMorning(null, null).length);
}
ok("matndagi begona belgilar HTML'ni buzmaydi", planText({ ...base, leads: [lead('x', '<b>Ali</b> & Co', { updatedAt: iso(9) })] })!.html.includes('&lt;b&gt;Ali&lt;/b&gt; &amp; Co'));

console.log('\n# Natijasi so\'raladigan vazifalar');
ok("uchrashuv, qo'ng'iroq, taklif, demo — natija so'raladi", ['Tabassum bilan uchrashuv', "Universitetga qo'ng'iroq", 'Taklif yuborish', 'Demo ko\'rsatish', 'Встреча с клиентом'].every(t => wantsOutcome({ title: t, leadId: null })));
ok("oddiy ish — so'ralmaydi; mijozga bog'langan har qanday ish — so'raladi", !wantsOutcome({ title: 'Dori olish', leadId: null }) && wantsOutcome({ title: 'Hujjat', leadId: 'l1' }));

// ─── Server ───────────────────────────────────────────────────────────────────
const tgPort = await listen(tgServer), aiPort = await listen(aiServer);
const dataDir = mkdtempSync(join(tmpdir(), 'palantir-work-'));
const PORT = 3293, base_ = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', '--import', 'tsx', 'server/index.ts'], {
  env: {
    ...process.env, DOTENV: '0', ASTERISK_WSL: '0', PORT: String(PORT), LISTEN_HOST: '127.0.0.1', DATA_DIR: dataDir, BOT_TOKEN: '123:TEST', TELEGRAM_API_ROOT: `http://127.0.0.1:${tgPort}`,
    ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${aiPort}`, ADMIN_PASSWORD: 'admin-pass-1', SESSION_SECRET: 'work-secret', TICK_MS: '500',
    MORNING_HOUR: String(new Date().getHours()), EVENING_HOUR: String(new Date().getHours()), REQUEST_HOURS: '0-24', WEB_SEARCH: '0', DIRECTOR_RUN_GAP_MS: '0', BACKUP_KEEP: '0', GEMINI_API_KEY: '', GROQ_API_KEY: '', VOICELAB_API_KEY: '', SPEECHLAB_API_KEY: '',
    TG_API_ID: '', TG_API_HASH: '', TG_CALL_PYTHON: '', TG_CALL_SCRIPT: '',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let log = '';
server.stdout.on('data', d => { log += d; });
server.stderr.on('data', d => { log += d; });
async function api(path: string, opts: { method?: string; token?: string; body?: unknown } = {}) {
  const r = await fetch(base_ + path, { method: opts.method ?? (opts.body ? 'POST' : 'GET'), headers: { 'content-type': 'application/json', ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}) }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  return { status: r.status, json: await r.json().catch(() => ({})) as any };
}
const toOwner = (mark: number, needle: string) => sent.slice(mark).find(s => s.method === 'sendMessage' && Number(s.params.chat_id) === OWNER && String(s.params.text ?? '').includes(needle));
const buttons = (s: Sent | undefined) => ((s?.params.reply_markup as { inline_keyboard?: { callback_data?: string; text: string }[][] })?.inline_keyboard ?? []).flat();
const lastUser = () => {
  const r = ai.requests.at(-1);
  const m = r?.messages.filter(x => x.role === 'user').at(-1);
  return typeof m?.content === 'string' ? m.content : (m?.content ?? []).map(b => String(b.text ?? '')).join('\n');
};

try {
  for (let i = 0; i < 240; i++) { try { if ((await fetch(`${base_}/api/health`)).ok) break; } catch { /* hali */ } await sleep(250); }
  const admin = (await api('/api/admin/login', { body: { password: 'admin-pass-1' } })).json.token;
  await api('/api/admin/businesses', { token: admin, body: { name: 'Sotuv', industry: 'IT xizmatlari', login: 'sotuv', password: 'secret12' } });
  const token = (await api('/api/login', { body: { login: 'sotuv', password: 'secret12' } })).json.token;

  console.log('\n# Mijozning keyingi qadami (panel)');
  const a = (await api('/api/leads', { token, body: { name: 'Tabassum klinikasi', phone: '+998 90 111 22 33' } })).json.lead;
  const b = (await api('/api/leads', { token, body: { name: 'Eski mijoz', note: 'narx so\'ragan edi' } })).json.lead;
  // G3: uch marta yozilgan, javob bermagan mijoz — ertalab «Yo'qotildi»ga o'tadi, unga yana xabar tayyorlanmaydi
  const silent = (await api('/api/leads', { token, body: { name: 'Jim mijoz', note: 'javob bermayapti' } })).json.lead;
  await api(`/api/leads/${silent.id}`, { method: 'PATCH', token, body: { stage: 'contacted' } });
  const set = await api(`/api/leads/${a.id}`, { method: 'PATCH', token, body: { stage: 'contacted', nextStep: 'taklif yuborish', nextAt: stamp(new Date()) } });
  ok('keyingi qadam va vaqti saqlandi', set.json.lead?.nextStep === 'taklif yuborish' && set.json.lead?.nextAt === stamp(new Date()), JSON.stringify(set.json));
  ok("noto'g'ri vaqt — rad", (await api(`/api/leads/${a.id}`, { method: 'PATCH', token, body: { nextAt: 'ertaga' } })).status === 400);
  // «Eski mijoz» 5 kundan beri jim (xizmat sohasida 3 kundan keyin unutilgan hisoblanadi)
  const db = new DatabaseSync(join(dataDir, 'palantir.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('UPDATE leads SET updated_at = ? WHERE id = ?').run(new Date(Date.now() - 5 * 86_400_000).toISOString(), b.id);
  // Ikkalasi ham avval bizga yozgan (AI faqat shundaylarga o'zi xabar tayyorlaydi — plan.ts)
  db.prepare('UPDATE leads SET last_inbound_at = ? WHERE id IN (?, ?)').run(new Date(Date.now() - 6 * 86_400_000).toISOString(), a.id, b.id);
  // «Jim mijoz»: bir marta yozgan, keyin biz uch marta yozdik — javob yo'q, 5 kundan beri jim.
  // Xabarlar bir oy oldin: Direktorning «oxirgi 7 / oldingi 7 kun» raqamlariga (pastda) aralashmasin
  const silentBiz = (db.prepare('SELECT business_id FROM leads WHERE id = ?').get(silent.id) as { business_id: string }).business_id;
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
  const msg = db.prepare("INSERT INTO inbox (id, business_id, lead_id, channel, direction, author, text, created_at) VALUES (?, ?, ?, 'bot', ?, ?, ?, ?)");
  msg.run('jim-0', silentBiz, silent.id, 'in', 'customer', 'narxi qancha?', daysAgo(30));
  for (const n of [1, 2, 3]) msg.run(`jim-${n}`, silentBiz, silent.id, 'out', 'owner', `qalaysiz? (${n})`, daysAgo(30 - n));
  db.prepare('UPDATE leads SET updated_at = ?, last_inbound_at = ? WHERE id = ?').run(daysAgo(5), daysAgo(30), silent.id);
  // Bosqichli ishonch (server/outreach/): «Dilnoza» botga yozgan, 5 kundan beri jim; egasi shu turni Palantir'ning o'ziga topshirgan
  const OWN_LEAD = 'ozidilnoza', OWN_CHAT = 7_700_001;
  const own = (await api('/api/leads', { token, body: { name: 'Dilnoza' } })).json.lead;
  db.prepare("UPDATE leads SET id = ?, channel = 'bot', tg_user_id = ?, bot_started = 1, stage = 'contacted', updated_at = ?, last_inbound_at = ? WHERE id = ?").run(OWN_LEAD, String(OWN_CHAT), daysAgo(5), daysAgo(6), own.id);
  msg.run('ozi-in', silentBiz, OWN_LEAD, 'in', 'customer', 'Salom', daysAgo(28));
  msg.run('ozi-out', silentBiz, OWN_LEAD, 'out', 'owner', 'Assalomu alaykum', daysAgo(27));
  db.prepare("INSERT INTO own_sending (business_id, kind, is_on, earned, since) VALUES (?, 'silent', 1, 1, ?)").run(silentBiz, daysAgo(1));
  db.close();

  console.log('\n# Ertalabki reja Telegram\'da — yordamchi xabarlarni o\'zi tayyorlaydi');
  const due = stamp(new Date());
  await api('/api/tasks', { token, body: { title: 'Tabassum bilan uchrashuv', dueAt: due } });
  const link = (await api('/api/me', { token })).json.status.linkUrl as string;
  let mark = sent.length;
  const aiBefore = ai.requests.length;
  say(OWNER, `/start ${link.split('start=')[1]}`);
  const morning = await waitFor('reja', () => toOwner(mark, 'Xayrli tong'));
  const mText = String(morning?.params.text ?? '');
  ok('reja keldi: bugungi qadam, unutilgan mijoz, vazifa', mText.includes('Tabassum klinikasi — taklif yuborish') && mText.includes('Unutilgan mijozlar (2)') && mText.includes('Eski mijoz') && mText.includes('Tabassum bilan uchrashuv'), mText.slice(0, 300));
  ok("AI bor — «✍️» tugma o'rniga «AI administrator 2 ta mijozga xabar tayyorlayapti» (mijozga yozish — uniki, B10)", mText.includes('AI administrator 2 ta mijozga xabar tayyorlayapti') && !buttons(morning).some(x => x.callback_data?.startsWith('fu|')), mText.slice(-200));
  const prepReq = await waitFor('tayyorgarlik', () => ai.requests.slice(aiBefore).find(r => JSON.stringify(r.messages).includes('Morning preparation')));
  const prepText = JSON.stringify(prepReq?.messages ?? '');
  ok("yordamchiga ertalabki topshiriq: faqat id'lar (ismlar emas), ikkala mijoz", !!prepReq && prepText.includes(a.id) && prepText.includes(b.id) && !prepText.includes('Eski mijoz'));
  const wroteItself = await waitFor("o'zi yozgani", () => sent.slice(mark).find(s => s.method === 'sendMessage' && Number(s.params.chat_id) === OWN_CHAT));
  ok("egasi topshirgan tur: rejada «o'zi yozyapti», xabar mijozga tugmasiz yetdi, egasiga karta kelmadi", mText.includes("AI administrator 1 ta mijozga o'zi yozyapti") && String(wroteItself?.params.text).includes('Dilnoza')
    && !toOwner(mark, 'Mijozlarga xabar'), mText.slice(-500));
  const silentNow = (await api('/api/leads', { token })).json.leads.find((l: { id: string }) => l.id === silent.id);
  ok("uch marta javob bermagan mijoz: «Yo'qotildi», unutilganlarda yo'q, xabar tayyorlanmaydi, rejada aytildi (G3)", silentNow?.stage === 'lost' && !mText.includes('Jim mijoz')
    && !prepText.includes(silent.id) && mText.includes("3 marta yozganimizga javob bermadi"), `${silentNow?.stage} | ${mText.slice(0, 400)}`);

  console.log('\n# Kechki savol: kun qanday o\'tdi');
  const evening = await waitFor('kechki savol', () => toOwner(mark, "Kun qanday o'tdi"));
  ok("kechki savol: bugungi vazifa va mijoz qadami, «aytadigan narsa yo'q» tugmasi", !!evening && String(evening.params.text).includes('Tabassum bilan uchrashuv') && String(evening.params.text).includes('taklif yuborish') && buttons(evening).some(x => x.callback_data === 'od|day'));
  // B7: «o'zi javob bersin»da javob berilgan suhbatlar — kechqurun bitta yig'ma (har javobga alohida xabar emas)
  const digestDb = new DatabaseSync(join(dataDir, 'palantir.db'));
  digestDb.exec('PRAGMA busy_timeout = 5000');
  const bizRow = digestDb.prepare('SELECT business_id FROM leads WHERE id = ?').get(a.id) as { business_id: string };
  for (const id of [a.id, a.id, b.id]) digestDb.prepare('INSERT INTO auto_digest (business_id, lead_id, at) VALUES (?, ?, ?)').run(bizRow.business_id, id, new Date().toISOString());
  digestDb.close();
  const digest = await waitFor("kechki yig'ma", () => toOwner(mark, "Bugun Palantir o'zi"));
  ok("B7: kechki yig'ma — «Bugun Palantir o'zi 2 ta mijozga javob berdi (3 ta xabar)», bir marta", !!digest && String(digest.params.text).includes("2 ta mijozga javob berdi") && String(digest.params.text).includes('3 ta xabar'), String(digest?.params.text ?? '').slice(0, 200));
  const wroteReport = await waitFor("o'zi yozganlari hisoboti", () => toOwner(mark, "Tugmangizsiz o'zim yozdim"));
  ok("kechki hisobot: tugmasiz yozilgan mijoz va matn", String(wroteReport?.params.text).includes("o'zim yozdim: 1 ta") && String(wroteReport?.params.text).includes('Dilnoza'), String(wroteReport?.params.text));
  const day = (await api('/api/team/day', { token })).json;
  ok("bosh ekran: «egasisiz yopilgan ishlar» foizi va jurnalda «O'zi qayta yozdi»", day.share?.own === 1 && typeof day.share.percent === 'number' && JSON.stringify(day.timeline).includes("O'zi qayta yozdi: Dilnoza"), JSON.stringify(day.share));
  await sleep(1500);
  const was0 = ai.requests.length;
  say(OWNER, 'Tabassumga taklifni yubordim, juma kuni javob beradi');
  const dayReq = await waitFor('kun yakuni', () => ai.requests.slice(was0).find(r => JSON.stringify(r.messages).includes('how did the day go')));
  ok("egasining javobi yordamchiga kun yakuni sifatida (bugungi ish id'lari bilan) bordi", !!dayReq && JSON.stringify(dayReq.messages).includes(a.id));
  await sleep(800);

  console.log('\n# «✍️» tugmasi (AI\'siz rejada) — yordamchi qayta yozish xabarini tayyorlaydi');
  const before = ai.requests.length;
  press(OWNER, `fu|${b.id}`, morning!.id!);
  await waitFor('AI', () => ai.requests.length > before);
  ok("yordamchiga topshiriq: mijoz id'si bilan, list_leads va draft_followup", lastUser().includes(`Customer id ${b.id}`) && lastUser().includes('draft_followup'), lastUser().slice(-200));
  await sleep(500);
  const chat = JSON.stringify((await api('/api/chat', { token })).json.entries);
  ok("jurnalda — egasiga tushunarli yozuv (ichki buyruq ham, mijozning ismi ham yo'q)", chat.includes('✍️ Unutilgan mijozga qayta yozish matnini tayyorla') && chat.includes('☀️ Bugungi xabarlarni tayyorla') && !chat.includes('Customer id') && !chat.includes('Morning preparation'));

  console.log("\n# Ishonch: 10 ta tasdiq → «endi o'zim yozaymi?» → egasining tugmasi");
  const tdb = new DatabaseSync(join(dataDir, 'palantir.db'));
  tdb.exec('PRAGMA busy_timeout = 5000');
  const add = tdb.prepare("INSERT INTO outbound (id, business_id, text, lead_ids, status, sent_count, kind, decided_by, decided_at, created_at) VALUES (?, ?, 'Salom, qalaysiz?', ?, ?, ?, 'step', ?, ?, ?)");
  for (let i = 0; i < 9; i++) add.run(`tasdiq${i}`, silentBiz, `["${OWN_LEAD}"]`, 'sent', 1, 'owner', daysAgo(2), daysAgo(2));
  add.run('tasdiq9', silentBiz, `["${OWN_LEAD}"]`, 'draft', 0, null, null, daysAgo(0));
  tdb.close();
  mark = sent.length;
  ok("9 ta tasdiq — hali yoqib bo'lmaydi (409)", (await api('/api/own-sending', { method: 'PUT', token, body: { kind: 'step', on: true } })).status === 409);
  await api('/api/followups/tasdiq9/send', { token, body: {} });
  const offered = await waitFor('taklif', () => toOwner(mark, "endi o'zim yozaymi"));
  const yes = buttons(offered).find(x => x.callback_data === 'ow|on:step');
  ok('10-tasdiqdan keyin taklif keldi', !!yes);
  press(OWNER, yes!.callback_data!, offered!.id!);
  // waitFor async funksiyani kutmaydi — tugma ishlab bo'lguncha o'zimiz so'rab turamiz
  type OwnView = { perDay: number; rows: { kind: string; on: boolean }[] };
  let ownView: OwnView | undefined;
  for (let i = 0; i < 100 && !ownView?.rows.some(r => r.kind === 'step' && r.on); i++) { await sleep(100); ownView = (await api('/api/own-sending', { token })).json as OwnView; }
  ok("«Ha» — tur yoqildi; paneldan chegara o'zgaradi, noto'g'risi — 409", !!ownView?.rows.some(r => r.kind === 'step' && r.on) && ownView.perDay === 5 && (await api('/api/own-sending', { method: 'PUT', token, body: { perDay: 3 } })).json.perDay === 3
    && (await api('/api/own-sending', { method: 'PUT', token, body: { perDay: 500 } })).status === 409);
  ok("paneldan to'xtatildi", (await api('/api/own-sending', { method: 'PUT', token, body: { kind: 'step', on: false } })).json.rows.every((r: { kind: string; on: boolean }) => r.kind !== 'step' || !r.on));

  console.log('\n# Uchrashuv bajarildi → natija → mijoz yangilanadi');
  const reminder = await waitFor('eslatma', () => sent.find(s => s.method === 'sendMessage' && String(s.params.text ?? '').startsWith('⏰') && String(s.params.text).includes('uchrashuv')));
  const done = buttons(reminder).find(x => x.callback_data?.startsWith('td|'));
  mark = sent.length;
  press(OWNER, done!.callback_data!, reminder!.id!, String(reminder!.params.text));
  const asked = await waitFor('natija savoli', () => toOwner(mark, 'natijasi qanday'));
  ok("«Bajarildi» → natijasi so'raldi (vazifa nomi bilan), «aytadigan narsa yo'q» tugmasi shu vazifaga bog'langan", !!asked && String(asked.params.text).includes('Tabassum bilan uchrashuv') && buttons(asked).some(x => x.callback_data === `oc|${done!.callback_data!.split('|')[1]}`));
  // Ikkinchi marta bosilsa — qayta so'ralmaydi
  const mark2 = sent.length;
  press(OWNER, done!.callback_data!, reminder!.id!, String(reminder!.params.text));
  await sleep(1500);
  ok("«Bajarildi» ikki marta bosilsa — natija qayta so'ralmaydi", !toOwner(mark2, 'natijasi qanday'));
  // Yordamchi: natija haqidagi gapga mijozni yangilaydi (keyingi qadam bilan), keyin bir gap bilan javob beradi
  const nextAt = stamp(new Date(Date.now() + 2 * 86_400_000));
  ai.owner = (messages) => {
    const last = messages.at(-1);
    const answered = Array.isArray(last?.content) && last.content.some(x => x.type === 'tool_result');
    return answered
      ? { content: [{ type: 'text', text: "Yozib qo'ydim: shartnoma yuborish — 2 kundan keyin." }], stop: 'end_turn' }
      : { content: [{ type: 'tool_use', id: 'tu_1', name: 'update_lead', input: { lead_id: a.id, stage: 'contacted', next_step: 'shartnoma yuborish', next_at: nextAt } }], stop: 'tool_use' };
  };
  const was = ai.requests.length;
  mark = sent.length;
  say(OWNER, 'Yaxshi o\'tdi, shartnomani yuboraman');
  await waitFor('javob', () => toOwner(mark, "Yozib qo'ydim"));
  const outcomeReq = ai.requests.slice(was).find(r => JSON.stringify(r.messages).includes('reporting how the task'));
  ok("egasining gapi yordamchiga vazifa nomi bilan bordi", !!outcomeReq && JSON.stringify(outcomeReq.messages).includes('Tabassum bilan uchrashuv'));
  const updated = (await api('/api/leads', { token })).json.leads.find((l: Lead) => l.id === a.id);
  ok('mijoz yangilandi: keyingi qadam — shartnoma yuborish', updated?.nextStep === 'shartnoma yuborish' && updated?.nextAt === nextAt, JSON.stringify(updated));
  ai.owner = null;
  const chat2 = JSON.stringify((await api('/api/chat', { token })).json.entries);
  ok("jurnalda — egasining o'z gapi (ichki izohsiz)", chat2.includes("Yaxshi o'tdi, shartnomani yuboraman") && !chat2.includes('reporting how the task'));
  mark = sent.length;
  const was2 = ai.requests.length;
  say(OWNER, 'Bugun nima qilishim kerak?');
  await waitFor('oddiy javob', () => ai.requests.length > was2);
  ok("natija bir marta olinadi: keyingi gap — oddiy gap", !lastUser().includes('reporting how the task'));

  console.log('\n# Mijoz yozishmasidan keyingi qadam o\'zi chiqadi');
  const general = (await api('/api/me', { token })).json.status.generalLink as string;
  ai.customer = () => ({
    action: 'reply', reply: "Mayli, o'ylab ko'ring — savol bo'lsa yozing.", question: '', note_for_owner: '', lead_note: "Narx so'radi, o'ylab ko'radi",
    customer_name: '', customer_phone: '', follow_up: "narx haqida qayta yozish", follow_up_days: 3,
  });
  say(CUSTOMER, `/start ${general.split('start=')[1]}`);
  await sleep(800);
  say(CUSTOMER, "Narxini bildim, o'ylab ko'raman");


  let customerLead: Lead | undefined;
  for (let i = 0; i < 60 && !customerLead?.nextStep; i++) {
    await sleep(250);
    customerLead = ((await api('/api/leads', { token })).json.leads as Lead[]).find(l => l.channel === 'bot');
  }
  const inThree = stamp(new Date(Date.now() + 3 * 86_400_000)).slice(0, 10);
  ok("mijoz «o'ylab ko'raman» dedi — keyingi qadam: 3 kundan keyin qayta yozish", customerLead?.nextStep === 'narx haqida qayta yozish' && customerLead.nextAt === `${inThree}T10:00`, JSON.stringify(customerLead));
  ai.customer = () => ({ action: 'reply', reply: 'Rahmat!', question: '', note_for_owner: '', lead_note: '', customer_name: '', customer_phone: '', follow_up: 'boshqa qadam', follow_up_days: 1 });
  say(CUSTOMER, 'Rahmat');
  await sleep(2500);
  const again = ((await api('/api/leads', { token })).json.leads as Lead[]).find(l => l.channel === 'bot');
  ok("bor keyingi qadam keyingi xabarda ustidan yozilmaydi", again?.nextStep === 'narx haqida qayta yozish', JSON.stringify(again));
  ai.customer = null;

  console.log('\n# Yutildi — keyingi qadam qolmaydi');
  const won = await api(`/api/leads/${a.id}`, { method: 'PATCH', token, body: { stage: 'won' } });
  ok("«kelishildi» — keyingi qadam o'chdi (rejada chiqmaydi)", won.json.lead?.stage === 'won' && won.json.lead?.nextStep === null && won.json.lead?.nextAt === null);

  console.log('\n# AI Direktor: raqamlar → muammo → taklif → tugma → topshiriq → tekshiruv');
  {
    const ddb = new DatabaseSync(join(dataDir, 'palantir.db'));
    ddb.exec('PRAGMA busy_timeout = 5000');
    const bizId = String((ddb.prepare("SELECT id FROM businesses WHERE login = 'sotuv'").get() as { id: string }).id);
    const ago = (days: number, h = 11) => { const d = new Date(Date.now() - days * 86_400_000); d.setHours(h, 0, 0, 0); return d.toISOString(); };
    let seq = 0;
    const lead = (when: string) => {
      const lid = `dlead${++seq}`;
      ddb.prepare("INSERT INTO leads (id, business_id, name, channel, stage, source, created_at, updated_at, last_inbound_at) VALUES (?, ?, ?, 'instagram', 'new', 'Instagram', ?, ?, ?)").run(lid, bizId, `Mijoz ${seq}`, when, when, when);
      return lid;
    };
    const msg = (lid: string, dir: 'in' | 'out', when: string) =>
      ddb.prepare("INSERT INTO inbox (id, business_id, lead_id, channel, direction, author, text, created_at) VALUES (?, ?, ?, 'instagram', ?, ?, ?, ?)").run(`dmsg${++seq}`, bizId, lid, dir, dir === 'in' ? 'customer' : 'palantir', dir === 'in' ? 'Narxi qancha?' : 'Javob', when);
    // O'tgan hafta: 6 murojaat, hammasiga javob; bu hafta: 4 murojaat, bittasiga javob
    for (let i = 0; i < 6; i++) { const l = lead(ago(9 + (i % 4))); msg(l, 'in', ago(9 + (i % 4))); msg(l, 'out', ago(9 + (i % 4), 12)); }
    const thisWeek = [2, 3, 4, 5].map(d => { const l = lead(ago(d)); msg(l, 'in', ago(d)); return { l, d }; });
    msg(thisWeek[0].l, 'out', ago(thisWeek[0].d, 12));

    ai.directorPlan = () => ({
      summary: 'Javob ulushi keskin tushdi', problem: { title: 'Murojaatlarning ko\'pi javobsiz qolyapti', evidence: 'Javob berilgan ulush 100% → 25%' },
      moves: [
        { member: 'qabulxona', task: 'Har yangi murojaatga darhol javob ber, narxni aytib, qabulga taklif qil', why: 'ulush 25%', metric: 'answered_pct', check_days: 3 },
        { member: 'egasi', task: 'Kechki navbatchi kerakmi — hal qiling', why: 'kechqurun javobsiz qolyapti', metric: 'unanswered', check_days: 7 },
      ],
    });
    const goal = await api('/api/goals', { token, body: { metric: 'answered_pct', target: 90 } });
    const g0 = goal.json.goals?.[0];
    ok("maqsad: javob ulushi 90% — joriy 25%, bajarilishi 28%", goal.status === 200 && g0?.now === 25 && g0.pct === 28 && !g0.reached, JSON.stringify(goal.json));
    ok("maqsad: foiz 100 dan oshmaydi, noma'lum ko'rsatkich — 400", (await api('/api/goals', { token, body: { metric: 'answered_pct', target: 150 } })).status === 400
      && (await api('/api/goals', { token, body: { metric: 'nomalum', target: 5 } })).status === 400);
    ok("maqsad: shu ko'rsatkichga qayta qo'yilsa — yangilanadi (ikkita bo'lmaydi)", ((await api('/api/goals', { token, body: { metric: 'answered_pct', target: 80 } })).json.goals as unknown[]).length === 1);
    const run = await api('/api/director/run', { token, body: {} });
    const seen = ai.director.at(-1) ?? '';
    ok("direktor: modelga oxirgi 7 kun raqamlari bordi (javob ulushi 25 vs 100), egasining qarorlari bilan", seen.includes('answered_pct') && seen.includes('last 7 days 25, previous 7 days 100') && seen.includes('<memory>'), seen.slice(0, 400));
    ok('direktor: modelga maqsad va undan qanchalik ortda ekani bordi', seen.includes('- answered_pct: target 80%, now 25 (31% of target)'), seen.split('<goals>')[1]?.slice(0, 200));
    ok("direktor: Tahlilchi haftalik talab tahlilini o'zi qildi va u modelga bordi (jamoa topganlari)", seen.includes('<team_findings>') && seen.includes("theme: Narx so'rash") && ai.insights.length > 0, seen.split('<team_findings>')[1]?.slice(0, 300));
    const tEvents = (await api('/api/agents/tahlilchi/events', { token })).json.events as { title: string }[] | undefined;
    ok("Tahlilchi jurnalida: «Haftalik talab tahlili»", !!tEvents?.some(e => e.title.startsWith('Haftalik talab tahlili')), JSON.stringify(tEvents?.slice(0, 2)));
    const waiting = (run.json.waiting ?? []) as { id: string; member: string; status: string; baseline: number }[];
    ok('direktor: muammo va 2 ta taklif tasdiq kutyapti (boshlang\'ich qiymat yozildi)', run.status === 200 && run.json.run?.problem?.includes('javobsiz') && waiting.length === 2 && waiting[0].baseline === 25, JSON.stringify(run.json).slice(0, 400));
    const toReception = waiting.find(m => m.member === 'qabulxona')!, toOwner = waiting.find(m => m.member === 'egasi')!;

    const approved = await api(`/api/director/moves/${toReception.id}`, { token, body: { decision: 'approve' } });
    const order = ((await api('/api/orders?member=qabulxona', { token })).json.orders as { text: string; spec: { kind: string }; active: boolean }[]).find(o => o.text.startsWith('Har yangi murojaatga'));
    const memo = ((await api('/api/notes', { token })).json.notes as { text: string; kind: string; tags: string[]; by: string }[]).find(n => n.tags.includes('direktor'));
    ok("tasdiq: Qabulxonaga doimiy topshiriq bo'ldi", approved.status === 200 && approved.json.message.startsWith('AI administratorga topshirildi') && order?.spec.kind === 'standing' && order.active, JSON.stringify(approved.json.message));
    ok("tasdiq: Xotira'ga qaror yozildi (sabab, tekshirish sanasi, boshlang'ich qiymat)", memo?.kind === 'qaror' && memo.by === 'Siz (Direktor taklifi)' && memo.text.includes('Sabab: ulush 25%') && memo.text.includes('javob berilgan ulush 25%'), JSON.stringify(memo));
    ok('ikkinchi bosish ikkinchi topshiriq yaratmaydi', (await api(`/api/director/moves/${toReception.id}`, { token, body: { decision: 'approve' } })).json.message === 'Allaqachon topshirilgan'
      && ((await api('/api/orders?member=qabulxona', { token })).json.orders as { text: string }[]).filter(o => o.text.startsWith('Har yangi murojaatga')).length === 1);

    const cb = press(OWNER, `dn|${toOwner.id}`, 1);
    let declined: { id: string; status: string } | undefined;
    for (let i = 0; i < 60 && !declined; i++) {
      await sleep(250);
      declined = ((await api('/api/director', { token })).json.journal as { id: string; status: string }[]).find(m => m.id === toOwner.id && m.status === 'rad');
    }
    ok("Telegram tugmasi «✖️ kerak emas» — taklif yopildi, egasiga vazifa yaratilmadi", !!declined && !!cb && !((await api('/api/tasks', { token })).json.tasks as { title: string }[]).some(t => t.title.startsWith('Kechki navbatchi')));

    // 3 kun o'tdi: javoblar yozildi, tekshirish kuni keldi
    for (const { l, d } of thisWeek.slice(1)) msg(l, 'out', ago(d, 12));
    ddb.prepare("UPDATE director_moves SET check_at = ? WHERE id = ?").run(stamp(new Date(Date.now() - 86_400_000)).slice(0, 10), toReception.id);
    ai.directorPlan = () => ({ summary: 'Javoblar tiklandi', problem: null, moves: [] });
    const again = await api('/api/director/run', { token, body: {} });
    const checked = (again.json.journal as { id: string; status: string; after: number; verdict: string }[]).find(m => m.id === toReception.id);
    const memo2 = ((await api('/api/notes', { token })).json.notes as { id: string; text: string; tags: string[] }[]).find(n => n.tags.includes('direktor'));
    ok("tekshiruv: muddati kelgan qaror qayta o'lchandi — 25% → 100%, yaxshilandi", checked?.status === 'tekshirildi' && checked.after === 100 && checked.verdict === 'yaxshi', JSON.stringify(checked));
    ok("tekshiruv: natija Xotira'dagi qaror yozuviga qo'shildi", !!memo2?.text.includes('→ Natija') && memo2.text.includes('25% → 100%, yaxshilandi'), memo2?.text);

    // G5: CRM ulanmagan — «kelganlar» o'lchanmaydi. Muddatdan 1 kun o'tdi — kutadi; 8 kun o'tdi — natijasiz yopiladi.
    // 4 kunlik tasdiqlanmagan taklif — yangi tahlil bo'lmasa ham yopiladi (AI javob bermagan kun ham)
    const runId = String((ddb.prepare('SELECT run_id FROM director_moves WHERE id = ?').get(toReception.id) as { run_id: string }).run_id);
    const addMove = (id: string, status: string, checkDaysAgo: number | null, createdDaysAgo: number) => ddb.prepare(
      "INSERT INTO director_moves (id, business_id, run_id, member, task, why, metric, baseline, check_days, status, created_at, check_at) VALUES (?, ?, ?, 'yordamchi', ?, '', 'came', 10, 5, ?, ?, ?)",
    ).run(id, bizId, runId, `G5 ${id}`, status, new Date(Date.now() - createdDaysAgo * 86_400_000).toISOString(), checkDaysAgo === null ? null : stamp(new Date(Date.now() - checkDaysAgo * 86_400_000)).slice(0, 10));
    addMove('g5late', 'topshirildi', 8, 13);
    addMove('g5fresh', 'topshirildi', 1, 6);
    addMove('g5old', 'taklif', null, 4);
    addMove('g5new', 'taklif', null, 1);
    ai.directorPlan = () => ({ refusal: true });
    const failedRun = await api('/api/director/run', { token, body: {} });
    const g5 = Object.fromEntries((ddb.prepare("SELECT id, status, after, verdict FROM director_moves WHERE id LIKE 'g5%'").all() as { id: string; status: string; after: number | null; verdict: string | null }[]).map(r => [r.id, r]));
    ok("G5: CRM yo'q, muddatidan 8 kun o'tdi — qaror natijasiz yopildi («ishda» abadiy turmaydi); 1 kun o'tgani — hali kutadi",
      g5.g5late?.status === 'tekshirildi' && g5.g5late.after === null && g5.g5late.verdict === null && g5.g5fresh?.status === 'topshirildi', JSON.stringify(g5));
    ok("G5: 4 kunlik tasdiqlanmagan taklif — tahlil yiqilsa ham (model rad etdi) yopildi; kechagi — turibdi",
      failedRun.status === 502 && g5.g5old?.status === 'rad' && g5.g5new?.status === 'taklif', `${failedRun.status} ${JSON.stringify(g5)}`);
    ddb.prepare("DELETE FROM director_moves WHERE id LIKE 'g5%'").run();
    ddb.close();
    ai.directorPlan = null;
  }

  ok("serverda kutilmagan xato yo'q", !/\[http\]|TypeError|ReferenceError/.test(log), log.split('\n').filter(l => /\[http\]|Error/.test(l)).slice(0, 3).join(' | '));
} catch (e) {
  // Asl xato papkani tozalash xatosi (ochiq qolgan baza — EPERM) ortida yo'qolmasin
  ok('sinov oxirigacha yetdi', false, (e as Error).stack);
} finally {
  await stopProcess(server);
  tgServer.close();
  aiServer.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
}
const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} o'tdi`);
process.exit(passed === results.length ? 0 : 1);
