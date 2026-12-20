/**
 * Ulash ustasi — haqiqiy brauzerda (ko'rinmas oyna), soxta xizmatlar bilan: anketa telefonda to'ldiriladi → usta admin bo'lib
 * ochiladi → klinika qo'shiladi, anketa kod bilan yuklanadi → kalitlar bitta maydonga qo'yiladi → egasi botni ulaydi → DentaCRM,
 * kameralar (tarmoqdan topiladi), shaxsiy Telegram → bo'shliqlar egasidan Telegram'da so'raladi → yakun.
 * Har qadamning skrinshoti saqlanadi (yo'li oxirida chiqadi). Ishga tushirish: npm run build && npm run test:ui-setup
 */
process.env.TZ = 'Asia/Tashkent';
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { createServer as createTcp } from 'node:net';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from 'playwright-core';
import { crmServer, CRM_LOGIN } from './fakeCrm';
import { OWNER, json, listen, press, readBody, say, sent, sleep, tgServer, tgUserServer, waitFor, type Sent, stopProcess } from './fakes';
import { chromePath } from './chrome';
import { ZADARMA, zadarmaServer } from './e2e-line';

const CHROME = chromePath();
const results: boolean[] = [];
const ok = (name: string, cond: unknown, info = '') => { results.push(!!cond); console.log(`${cond ? '  ✓' : '  ✗'} ${name}${info ? ` — ${info}` : ''}`); };

const keysServer = createServer(async (req, res) => {
  await readBody(req);
  if (req.url?.startsWith('/v1/messages')) return json(res, { id: 'm', type: 'message', role: 'assistant', model: 'x', content: [{ type: 'text', text: 'O' }], stop_reason: 'max_tokens', usage: { input_tokens: 9, output_tokens: 1 } });
  json(res, { models: [] });
});
let onvifHttpPort = 0;
const onvifHttp = createServer(async (req, res) => {
  const body = (await readBody(req)).toString();
  res.setHeader('content-type', 'application/soap+xml');
  if (body.includes('GetProfiles')) return res.end('<trt:Profiles token="sub"><tt:Width>640</tt:Width><tt:Height>360</tt:Height></trt:Profiles>');
  if (body.includes('GetStreamUri')) return res.end('<tt:Uri>rtsp://192.168.1.64:554/Streaming/Channels/102</tt:Uri>');
  res.end('');
});
const onvifUdp = createSocket('udp4');
onvifUdp.on('message', (_m, r) => onvifUdp.send(`<d:ProbeMatch><d:Scopes>onvif://www.onvif.org/name/HIKVISION onvif://www.onvif.org/hardware/DS-2CD1043G0-I</d:Scopes><d:XAddrs>http://127.0.0.1:${onvifHttpPort}/onvif/device_service</d:XAddrs></d:ProbeMatch>`, r.port, r.address));
const rtsp = createTcp(s => s.destroy());

const tgPort = await listen(tgServer), keysPort = await listen(keysServer), crmPort = await listen(crmServer), tgUserPort = await listen(tgUserServer);
onvifHttpPort = await listen(onvifHttp);
const zadarmaPort = await listen(zadarmaServer);
const udpPort = await new Promise<number>(d => onvifUdp.bind(0, '127.0.0.1', () => d(onvifUdp.address().port)));
const scanPort = await new Promise<number>(d => rtsp.listen(0, '127.0.0.1', () => d((rtsp.address() as { port: number }).port)));

const dataDir = mkdtempSync(join(tmpdir(), 'palantir-ui-setup-'));
const shots = join(tmpdir(), 'palantir-ui-setup-shots');
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });
const PORT = 3292, base = `http://127.0.0.1:${PORT}`;
const server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', '--import', 'tsx', 'server/index.ts'], {
  env: {
    ...process.env, DOTENV: '0', ASTERISK_WSL: '0', ZADARMA_API_URL: `http://127.0.0.1:${zadarmaPort}`, PORT: String(PORT), LISTEN_HOST: '127.0.0.1', DATA_DIR: dataDir, EVENING_HOUR: '99', BOT_TOKEN: '', ANTHROPIC_API_KEY: '', ANTHROPIC_AUTH_TOKEN: '', GEMINI_API_KEY: '', GROQ_API_KEY: '', VOICELAB_API_KEY: '', SPEECHLAB_API_KEY: '',
    TG_API_ID: '', TG_API_HASH: '', TG_PERSONAL: '1', TG_USER_FAKE_URL: `http://127.0.0.1:${tgUserPort}`,
    TELEGRAM_API_ROOT: `http://127.0.0.1:${tgPort}`, ANTHROPIC_BASE_URL: `http://127.0.0.1:${keysPort}`, GEMINI_API_ROOT: `http://127.0.0.1:${keysPort}`,
    ADMIN_PASSWORD: 'admin-pass-1', SESSION_SECRET: 'ui-setup-secret', TICK_MS: '700', BACKUP_KEEP: '0',
    CAMERA_TEST_INPUT: JSON.stringify(['-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=5']), CAMERA_PROBE_TARGETS: `127.0.0.1:${udpPort}`, CAMERA_SCAN_HOSTS: `127.0.0.1:${scanPort}`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
// Sinov qayerda yiqilmasin (try'dan oldin ham) — server yetim qolmaydi
process.on('exit', () => server.kill());
let log = '';
server.stdout.on('data', d => { log += d; });
server.stderr.on('data', d => { log += d; });
for (let i = 0; i < 240; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* hali */ } await sleep(250); }

const BOT = '7412589630:AAHk3vQx9LmP2wZr8TnB4yCd6fGh1JsK0eQ', CLAUDE = 'sk-ant-api03-Xr7bN2kQp9LmW4zT8vY1cD6fH3jS0aE5gU';
const browser = await chromium.launch({ executablePath: CHROME });
const errors: string[] = [];
const watch = (p: Page) => {
  p.on('pageerror', e => errors.push(`pageerror: ${e.message}`));
  p.on('console', m => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(`console: ${m.text()}`); });
};
let n = 0;
const shot = (p: Page, name: string) => p.screenshot({ path: join(shots, `${String(++n).padStart(2, '0')}-${name}.png`), fullPage: true });
const toOwner = (mark: number, needle: string) => sent.slice(mark).find(s => s.method === 'sendMessage' && Number(s.params.chat_id) === OWNER && String(s.params.text ?? '').includes(needle));
const buttons = (s: Sent | undefined) => ((s?.params.reply_markup as { inline_keyboard?: { callback_data?: string; text: string }[][] })?.inline_keyboard ?? []).flat();

try {
  // Anketa admin API orqali yaratiladi (admin sahifasi alohida sinaladi)
  const adminToken = (await (await fetch(`${base}/api/admin/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'admin-pass-1' }) })).json()).token;
  const code = (await (await fetch(`${base}/api/admin/anketa`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${adminToken}` }, body: JSON.stringify({ label: 'Shifo Dent', industry: 'stomatologiya' }) })).json()).anketa.code as string;

  console.log('\n# Anketa — egasining telefonida');
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  watch(phone);
  await phone.goto(`${base}/#/anketa/${code}`);
  await phone.getByLabel('Qabulxona telefoni').fill('+998 71 200 45 67');
  await phone.getByLabel('Manzil', { exact: true }).fill('Chilonzor 9-kvartal, 14-uy');
  await phone.getByLabel('Dushanba ish vaqti').fill('09:00–19:00');
  await phone.getByRole('button', { name: "Dushanbadagini juma'gacha qo'yish" }).click();
  await phone.getByLabel('Yakshanba ish vaqti').locator('..').getByRole('checkbox').check();
  await phone.locator('textarea').nth(2).fill("Konsultatsiya — bepul\nTish tozalash — 250 000\nPlomba — 350 000\nTish tozalash — 300 000");
  ok('anketa: narxlar jonli tanildi, ziddiyat ko\'rsatildi', await phone.getByText('ikki xil narx yozilgan').isVisible());
  await phone.getByLabel(/Birinchi ko'rik/).fill('Bepul');
  await phone.getByLabel('Bemorlar dasturi').selectOption('dentacrm');
  await phone.getByLabel('Kameralar').fill('1');
  await phone.getByLabel(/O'rnatuvchiga yana/).fill(`token ${BOT}`);
  ok('anketa: token yozilsa — ogohlantiradi, yuborish yopiq', await phone.getByRole('alert').filter({ hasText: 'kalitga' }).isVisible() && await phone.getByRole('button', { name: 'Anketani yuborish' }).isDisabled());
  await phone.getByLabel(/O'rnatuvchiga yana/).fill('Shanba kuni ham ochiqmiz, keyin aytaman');
  await shot(phone, 'anketa-telefonda');
  await phone.getByRole('button', { name: 'Anketani yuborish' }).click();
  ok('anketa yuborildi, kod ko\'rsatildi', await phone.getByText('Rahmat, anketa yuborildi').waitFor({ timeout: 5000 }).then(() => true, () => false));
  await shot(phone, 'anketa-yuborildi');

  console.log('\n# Ulash ustasi');
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  watch(page);
  await page.goto(`${base}/#/ulash`);
  await page.getByLabel('Admin paroli').fill('admin-pass-1');
  await page.getByRole('button', { name: 'Kirish' }).click();
  // Kirish va klinika yaratish — scrypt (ataylab og'ir): yuklangan CI kompyuterida bir necha soniya olishi mumkin
  await page.getByLabel('Klinika nomi').waitFor({ timeout: 20000 });
  await page.getByLabel('Klinika nomi').fill('Shifo Dent');
  await page.getByLabel('Soha').fill('stomatologiya');
  await shot(page, 'usta-klinika-yangi');
  await page.getByRole('button', { name: "Klinikani qo'shish" }).click();
  ok("klinika qo'shildi, login-parol ko'rsatildi", await page.getByText("Klinika qo'shildi").waitFor({ timeout: 15000 }).then(() => true, () => false));
  // Anketa ixtiyoriy: forma yopiq turadi (ma'lumot egasi ulangach tanishuvda yig'iladi), kod bo'lsa ochiladi
  const anketaOpener = page.getByRole('button', { name: /Kod bilan yuklash/ });
  const opener = await anketaOpener.waitFor({ timeout: 10000 }).then(() => true, () => false);
  ok('anketa formasi odatda yopiq — «Kod bilan yuklash» bilan ochiladi', opener && !(await page.getByLabel('Anketa kodi').isVisible()));
  await anketaOpener.click();
  await page.getByLabel('Anketa kodi').fill(code.toLowerCase());
  await page.getByLabel('Anketa serveri').fill(base);
  await page.getByRole('button', { name: 'Yuklash' }).click();
  ok('anketa kod bilan yuklandi', await page.getByText('Yuklandi:').waitFor({ timeout: 15000 }).then(() => true, () => false));
  await shot(page, 'usta-anketa-yuklandi');

  await page.getByRole('button', { name: 'Davom etish' }).click();
  const box = page.getByRole('textbox').first();
  await box.click();
  await page.evaluate(t => navigator.clipboard?.writeText(t).catch(() => {}), '');
  await box.fill(`${BOT}\n${CLAUDE}\nrtsp://admin:kamera123@127.0.0.1:${scanPort}/Streaming/Channels/102\nhttp://127.0.0.1:${crmPort}\n+998 90 123 45 67\n${CRM_LOGIN.password}`);
  await page.getByRole('button', { name: 'Tekshirish' }).click();
  ok('kalitlar: bot tokeni tekshirildi', await page.getByText('@palantir_test_bot ulandi').waitFor({ timeout: 10000 }).then(() => true, () => false));
  ok('kalitlar: Claude kaliti ishlayapti', await page.getByText(/Kalit ishlayapti/).waitFor({ timeout: 10000 }).then(() => true, () => false));
  ok("kalitlar: tanilmagan qator so'raladi", await page.getByText('Bu nima?').isVisible());
  await page.getByRole('button', { name: 'DentaCRM paroli' }).click();
  ok("kalitlar: maxfiy qiymat ekranda yashirin", !(await page.locator('ul').first().innerText()).includes('LmP2wZr8'));
  await shot(page, 'usta-kalitlar');

  await page.getByRole('button', { name: 'Davom etish' }).click();
  const link = await page.locator('code').first().innerText();
  ok("egasi uchun ulash havolasi chiqdi", link.includes('t.me/palantir_test_bot?start=o-'), link);
  await shot(page, 'usta-egasi-kutilmoqda');
  let mark = sent.length;
  say(OWNER, `/start ${link.split('start=')[1]}`);
  await waitFor('ulandi', () => toOwner(mark, 'Ulandi'));
  ok("egasi ulandi — sahifa o'zi yangilandi", await page.getByText(/Egasi @palantir_test_bot bilan ulangan/).waitFor({ timeout: 10000 }).then(() => true, () => false));

  // C2: bemorlar yozadigan Telegram (bot havolasi, Telegram Business) — endi ustada ham
  await page.getByRole('button', { name: 'Davom etish' }).click();
  ok("C2: «Bemorlar Telegram'i» — bemorlar uchun bot havolasi va Telegram Business yo'riqnomasi", await page.getByText('Bemorlar uchun havola').isVisible()
    && await page.getByText(/t\.me\/palantir_test_bot/).first().isVisible() && await page.getByText('Telegram Business').first().isVisible());
  await shot(page, 'usta-bemorlar-telegram');
  // B2: javob rejimi egasi bilan aniq tanlanadi — hech biri oldindan belgilanmagan
  await page.getByRole('button', { name: 'Davom etish' }).click();
  const autoRadio = page.getByRole('radio', { name: /AI o'zi javob bersin/ }), draftRadio = page.getByRole('radio', { name: /Men tasdiqlayman/ });
  ok("B2: «Javob rejimi» qadami — ikki variant, hech biri tanlanmagan", await autoRadio.getAttribute('aria-checked') === 'false' && await draftRadio.getAttribute('aria-checked') === 'false'
    && await page.getByText(/Egasi bilan gaplashib, birini tanlang/).isVisible());
  await draftRadio.click();
  ok("B2: «Men tasdiqlayman» tanlandi va saqlandi", await page.waitForFunction(() => document.querySelector('[role=radio][aria-checked=true]')?.textContent?.includes('Men tasdiqlayman'), null, { timeout: 8000 }).then(() => true, () => false));
  await shot(page, 'usta-javob-rejimi');
  await page.getByRole('button', { name: 'Davom etish' }).click();
  ok("DentaCRM: manzil va parol kalitlar maydonidan o'tdi", (await page.getByLabel('DentaCRM manzili').inputValue()).includes(String(crmPort)) && (await page.getByLabel('DentaCRM paroli').inputValue()) === CRM_LOGIN.password);
  await page.getByLabel('DentaCRM logini').fill(CRM_LOGIN.username);
  await page.getByRole('button', { name: 'Ulash va tekshirish' }).click();
  ok('DentaCRM ulandi', await page.getByText(/^Ulangan: /).waitFor({ timeout: 10000 }).then(() => true, () => false));
  await shot(page, 'usta-dentacrm');

  await page.getByRole('button', { name: 'Davom etish' }).click();
  ok("shaxsiy Telegram: raqam kalitlar maydonidan", (await page.getByLabel('Raqam').inputValue()) === '+998 90 123 45 67');
  await page.getByRole('button', { name: 'Kod yuborish' }).click();
  await page.getByLabel('Kod').fill('12345');
  await page.getByRole('button', { name: 'Tasdiqlash' }).click();
  ok('shaxsiy Telegram ulandi', await page.getByText('Ulandi: ').waitFor({ timeout: 10000 }).then(() => true, () => false));
  await shot(page, 'usta-shaxsiy-telegram');

  await page.getByRole('button', { name: 'Davom etish' }).click();
  await shot(page, 'usta-instagram');
  await page.getByRole('button', { name: 'Davom etish' }).click();
  // SkyLine — asosiy operator (egasi qarori, 2026-12-06): birinchi va ochiq yorliq; raqam, parol va ixtiyoriy login (bo'sh — raqamning o'zi)
  ok("telefon qadamida SkyLine (tavsiya) yorlig'i birinchi va ochiq",
    await page.getByRole('tab', { name: 'SkyLine (tavsiya)' }).getAttribute('aria-selected') === 'true');
  ok("T4: Gemini kaliti kiritilmagan — «telefonda AI javob bermaydi» ogohlantirishi", await page.getByRole('alert').filter({ hasText: 'Gemini kaliti kiritilmagan' }).isVisible());
  // «Raqam» aniq: «Login (raqamdan boshqa bo'lsa)» ham shu so'zni o'z ichiga oladi
  ok("SkyLine yorlig'i: raqam, parol va ixtiyoriy login — server, port va «parolsiz» so'ralmaydi",
    await page.getByLabel('Raqam', { exact: true }).isVisible() && await page.getByLabel('Parol').isVisible()
      && await page.getByLabel("Login (raqamdan boshqa bo'lsa)").isVisible() && !(await page.getByLabel('Server manzili').count())
      && !(await page.getByLabel('Port').count()) && !(await page.getByLabel('Login', { exact: true }).count()) && !(await page.getByText('Parolsiz —').count()));
  await shot(page, 'usta-skyline');
  // T4: Uztelecom — login so'ralmaydi (raqamning o'zi)
  await page.getByRole('tab', { name: 'Uztelecom' }).click();
  ok("T4: Uztelecom yorlig'ida softswitch va raqam so'raladi, login yo'q",
    await page.getByLabel('Softswitch manzili (server)').isVisible() && !(await page.getByLabel('Login', { exact: true }).count()));
  await page.getByRole('tab', { name: 'Zadarma' }).click();
  await page.getByLabel('Key').fill(ZADARMA.key);
  await page.getByLabel('Secret').fill(ZADARMA.secret);
  await page.getByRole('button', { name: 'Ulash', exact: true }).click();
  ok('telefon: Zadarma kalitlari bilan raqam ulandi', await page.getByText('Raqam: +998712001122').waitFor({ timeout: 10000 }).then(() => true, () => false));
  ok("telefon: klinika telefoni uchun yo'naltirish kodlari chiqdi", await page.getByText('**61*+998712001122**15#').isVisible());
  await shot(page, 'usta-telefon');
  await page.getByRole('button', { name: 'Davom etish' }).click();
  ok("bo'shliqlar ro'yxati: ikki narx va shanba", await page.getByText(/narxi ikki xil/).isVisible() && await page.getByText(/shanba kuni ish vaqti/).isVisible());
  await shot(page, 'usta-boshliqlar');
  mark = sent.length;
  await page.getByRole('button', { name: "Egasidan Telegram'da so'rash" }).click();
  const q1 = await waitFor('narx savoli', () => toOwner(mark, 'narxi ikki xil'));
  mark = sent.length;
  press(OWNER, buttons(q1).find(b => b.text === "300 000 so'm")!.callback_data!, q1!.id!);
  const q2 = await waitFor('shanba', () => toOwner(mark, 'ish vaqti yozilmagan'));
  mark = sent.length;
  say(OWNER, '09:00–15:00');
  await waitFor('keyingi', () => toOwner(mark, 'Ish vaqti:'));
  ok("egasi javob bergan sari ro'yxat yangilandi", !!q2 && await page.getByText(/narxi ikki xil/).waitFor({ state: 'detached', timeout: 12000 }).then(() => true, () => false));
  await shot(page, 'usta-boshliqlar-hal');

  // C3: kameralar — qo'shimcha, asosiy yo'ldan keyin (oxirgi qadam)
  await page.getByRole('button', { name: 'Davom etish' }).click();
  ok("C3: kameralar asosiy yo'ldan keyin, «ixtiyoriy» deb", await page.getByText('Ixtiyoriy — Kuzatuvchi uchun').isVisible());
  await page.getByRole('button', { name: 'Tarmoqdan qidirish' }).click();
  ok('kamera tarmoqdan topildi', await page.getByText('Hikvision · ').waitFor({ timeout: 10000 }).then(() => true, () => false));
  await page.getByLabel('Kamera paroli').fill('kamera123');
  await page.getByRole('button', { name: 'Ulash', exact: true }).first().click();
  ok('kamera ulandi, kadr chiqdi', await page.getByAltText(/kamerasidan kadr/).first().waitFor({ timeout: 25000 }).then(() => true, () => false));
  await shot(page, 'usta-kameralar');

  await page.getByRole('button', { name: 'Yakunlash' }).click();
  await shot(page, 'usta-yakun');
  ok('yakun: tayyor qadamlar sanaldi («11 qadamdan N tasi tayyor» — sarlavhadagi «N-qadam / 12» bilan adashmasin, I2)', await page.getByText(/11 qadamdan \d+ tasi tayyor/).isVisible());
  await page.getByRole('link', { name: "Kabinetga o'tish" }).click();
  ok("«Kabinetga o'tish» — klinika kabineti ochildi (qayta kirishsiz)", await page.getByLabel("Palantir'ga yozing").waitFor({ timeout: 8000 }).then(() => true, () => false));
  await shot(page, 'kabinet');
  await page.goto(`${base}/#/sozlamalar/telefon`);
  ok("sozlamalar: Zadarma raqami va yo'naltirish kodlari ko'rinadi", await page.getByText('Ulangan raqam:').waitFor({ timeout: 10000 }).then(() => true, () => false)
    && await page.getByRole('button', { name: /\*\*67\*\+998712001122#/ }).isVisible());
  await shot(page, 'sozlamalar-telefon');

  const narrow = await browser.newPage({ viewport: { width: 390, height: 844 } });
  watch(narrow);
  await narrow.goto(`${base}/#/ulash`);
  await narrow.getByLabel('Admin paroli').fill('admin-pass-1');
  await narrow.getByRole('button', { name: 'Kirish' }).click();
  await sleep(1200);
  ok("tor ekranda sahifa yonga surilmaydi", await narrow.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await shot(narrow, 'usta-telefonda');

  ok('brauzerda xato yo\'q', errors.length === 0, errors.slice(0, 5).join(' | '));
  ok("serverda kutilmagan xato yo'q", !/\[http\]|TypeError|ReferenceError/.test(log), log.split('\n').filter(l => /\[http\]|Error/.test(l)).slice(0, 3).join(' | '));
} catch (e) {
  // Qayerda to'xtaganini keyin ko'rish uchun: ochiq sahifalar rasmi, brauzer xatolari, server jurnali oxiri
  ok(`sinov to'xtab qoldi: ${(e as Error).message.split('\n')[0]}`, false);
  for (const [i, p] of browser.contexts().flatMap(c => c.pages()).entries()) await shot(p, `xato-${i}`).catch(() => {});
  if (errors.length) console.log(`brauzer xatolari:\n${errors.slice(0, 10).join('\n')}`);
  console.log(`server jurnali (oxiri):\n${log.split('\n').slice(-30).join('\n')}`);
} finally {
  await browser.close();
  await stopProcess(server);
  for (const s of [tgServer, keysServer, crmServer, tgUserServer, onvifHttp, zadarmaServer]) s.close();
  onvifUdp.close();
  rtsp.close();
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 });
}
console.log(`\nSkrinshotlar: ${shots}`);
const passed = results.filter(Boolean).length;
console.log(`${passed}/${results.length} o'tdi`);
process.exit(passed === results.length ? 0 : 1);
