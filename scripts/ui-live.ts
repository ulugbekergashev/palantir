/**
 * Panelning brauzer sinovi (AI jamoa paneli: Palantir, standart jamoa Direktor va Yordamchi, «Xodim qo'shish» bilan qolganlari, Miya, Sozlamalar):
 * server + soxta Telegram/Claude/ovoz + tayyor build.
 * Talab: npm run build; Chrome o'rnatilgan (CHROME — boshqa yo'l bo'lsa).
 * Ishga tushirish: npx tsx scripts/ui-live.ts <skrinshot papkasi>
 */
process.env.TZ = 'Asia/Tashkent';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { CRM_LOGIN, crm, crmServer } from './fakeCrm';
import { xlsxFile } from './e2e-intake';
import { CUSTOMER, TG_SESSION, ai, aiServer, igWeb, igWebServer, listen, say, sent, shareContact, sleep, stt, sttServer, tgServer, tgUser, tgUserServer, waitFor, stopProcess } from './fakes';
import { chromePath } from './chrome';
import { DatabaseSync } from 'node:sqlite';

const CHROME = chromePath();
const OUT = process.argv[2] || join(tmpdir(), 'palantir-ui');
mkdirSync(OUT, { recursive: true });

const results: boolean[] = [];
const ok = (name: string, cond: unknown, info = '') => { results.push(!!cond); console.log(`${cond ? '  ✓' : '  ✗'} ${name}${info ? ` — ${info}` : ''}`); };

const tgPort = await listen(tgServer);
const aiPort = await listen(aiServer);
const sttPort = await listen(sttServer);
const tgUserPort = await listen(tgUserServer);
const igPort = await listen(igWebServer);
const crmPort = await listen(crmServer);
const dataDir = mkdtempSync(join(tmpdir(), 'palantir-ui-'));
const PORT = 3291;
const server = spawn(process.execPath, ['--no-warnings=ExperimentalWarning', '--import', 'tsx', 'server/index.ts'], {
  env: {
    ...process.env, PORT: String(PORT), LISTEN_HOST: '127.0.0.1', DATA_DIR: dataDir, EVENING_HOUR: '99', BOT_TOKEN: '123:TEST', TELEGRAM_API_ROOT: `http://127.0.0.1:${tgPort}`,
    ANTHROPIC_API_KEY: 'test-key', ANTHROPIC_BASE_URL: `http://127.0.0.1:${aiPort}`, ADMIN_PASSWORD: 'admin-pass-1', TICK_MS: '700', DIRECTOR_RUN_GAP_MS: '0',
    VOICELAB_API_KEY: '', SPEECHLAB_API_KEY: '', TG_CALL_PYTHON: '', TG_CALL_SCRIPT: '', GEMINI_API_KEY: 'g-test', GEMINI_STT_URL: `http://127.0.0.1:${sttPort}/gemini`, SESSION_SECRET: 'ui-secret', MORNING_HOUR: '0',
    ASTERISK_WSL: '0', DOTENV: '0', INBOX_DEBOUNCE_MS: '300', TG_PERSONAL: '1', IG_VIA_BROWSER: '1', TG_USER_FAKE_URL: `http://127.0.0.1:${tgUserPort}`, IG_POLL_MS: '700', IG_FAKE_URL: `http://127.0.0.1:${igPort}`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
// Sinov qayerda yiqilmasin (try'dan oldin ham) — server yetim qolmaydi
process.on('exit', () => server.kill());
let log = '';
server.stdout.on('data', d => { log += d; });
server.stderr.on('data', d => { log += d; });
const base = `http://127.0.0.1:${PORT}`;
for (let i = 0; i < 240; i++) { try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* hali */ } await sleep(250); }

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
});
const errors: string[] = [];
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Tashkent', locale: 'uz-UZ', acceptDownloads: true, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] });
const page = await context.newPage();
page.on('pageerror', (e: Error) => errors.push(`pageerror: ${e.message}`));
page.on('console', (m: { type: () => string; text: () => string }) => { if (m.type() === 'error' && !/401|409|400/.test(m.text())) errors.push(`console: ${m.text().slice(0, 200)}`); });
page.on('dialog', (d: { accept: () => void }) => d.accept());
const shot = (name: string, full = false) => page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full });
const send = async (text: string) => {
  await page.getByLabel('Xabar', { exact: true }).fill(text);
  await page.getByLabel('Xabar', { exact: true }).press('Enter');
};
// Bo'limlar chap ustunda (telefonda — pastki panel): Palantir, AI jamoa, Miya, Sozlamalar. Xodim ichidagi varaq — manzil bilan
const rail = () => page.locator('nav[aria-label="Bo\'limlar"]');
const nav = async (label: string) => { await rail().getByRole('link', { name: label, exact: true }).click(); };
const go = async (hash: string) => { await page.goto(`${base}/#/${hash}`, { waitUntil: 'networkidle' }); };
const tabOn = (name: string) => page.locator('nav[aria-label="Varaqlar"]').getByRole('link', { name, exact: false });
const visible = (l: { waitFor: (o: { timeout: number }) => Promise<unknown> }, ms = 8000) => l.waitFor({ timeout: ms }).then(() => true, () => false);

try {
  console.log('\n# Admin');
  await page.goto(`${base}/#/admin`, { waitUntil: 'networkidle' });
  await page.getByLabel('Admin paroli').fill('admin-pass-1');
  await page.getByRole('button', { name: 'Kirish' }).click();
  await page.getByLabel('Biznes nomi').fill('Mebel Uyi');
  await page.getByLabel('Soha').fill("mebel do'koni");
  await page.getByLabel('Login').fill('mebel');
  await page.getByLabel('Parol').fill('secret12');
  await page.getByRole('button', { name: "Qo'shish" }).click();
  await page.getByText("«Mebel Uyi» qo'shildi").waitFor({ timeout: 10000 });
  ok("admin: biznes qo'shildi, ro'yxatda", await visible(page.getByRole('cell', { name: 'Mebel Uyi' })));
  await shot('01-admin');

  console.log('\n# Kirish va bosh ekran (Palantir)');
  await page.goto(`${base}/#/`, { waitUntil: 'networkidle' });
  await page.getByLabel('Login').fill('mebel');
  await page.getByLabel('Parol').fill('secret12');
  await page.getByRole('button', { name: 'Kirish' }).click();
  await page.getByLabel("Palantir'ga yozing").waitFor({ timeout: 10000 });
  ok('kirdi: bosh ekran — ovozli sfera va yozish qatori', await page.getByRole('button', { name: 'Palantir bilan gaplashish' }).isVisible());
  // Logotip havolasi (rasm, matnsiz) ro'yxatga kirmaydi
  const menuItems = async () => (await rail().getByRole('link').allInnerTexts()).map(t => t.trim().split('\n')[0]).filter(Boolean).join(', ');
  const first = await menuItems();
  ok("yangi biznes: menyuda jamoa — Direktor, AI administrator (B1: asosiy) va Palantir (B3), keyin «Xodim qo'shish», Daftarlar, Miya, Sozlamalar", first === "Bosh sahifa, Direktor, AI administrator, Palantir, Xodim qo'shish, Daftarlar, Miya, Sozlamalar", first);
  const teamCards = page.getByRole('region', { name: 'AI jamoa' });
  // Karta — xodim nomi aniq shu bo'lgan havola («Xodim qo'shish» kartasining izohida ham xodim nomlari bor)
  const cardOf = (name: string) => teamCards.getByRole('link').filter({ has: page.getByText(name, { exact: true }) });
  await visible(cardOf('Direktor'));
  ok("bosh ekran: jamoada uch xodim (AI administrator — doim) va «Xodim qo'shish» kartasi", await cardOf('Direktor').count() === 1 && await cardOf('Palantir').count() === 1
    && await cardOf('AI administrator').count() === 1 && (await cardOf("Xodim qo'shish").getAttribute('href'))?.endsWith('#/xodimlar'));
  await shot('02-home-standart', true);

  console.log("\n# AI xodimlar: ishga olish");
  await cardOf("Xodim qo'shish").click();
  ok("«AI xodimlar»: bo'lim-bo'lim — jamoadagilar, olinadiganlar va tez kunda keladiganlar", await visible(page.getByRole('heading', { name: 'AI xodimlar', level: 1 }))
    && await page.getByRole('region', { name: 'Boshqaruv' }).getByRole('article', { name: 'Direktor' }).getByText('Jamoada', { exact: true }).isVisible()
    && await page.getByRole('region', { name: 'Mijozlar va sotuv' }).getByRole('article', { name: 'AI administrator' }).getByText('Asosiy', { exact: true }).isVisible()
    // HR xodimlari qurildi (943826a): Rekruter — olinadigan xodim, «tez kunda» emas
    && await page.getByRole('region', { name: 'HR' }).getByRole('article', { name: 'Rekruter' }).isVisible()
    && await page.getByRole('article', { name: 'Rekruter — tez kunda' }).count() === 0
    && await page.getByRole('region', { name: 'Moliya' }).getByRole('article', { name: 'Buxgalter — tez kunda' }).isVisible()
    && await page.getByRole('article', { name: 'Video-meyker — tez kunda' }).count() === 0 && await page.getByRole('article', { name: 'Strateg — tez kunda' }).count() === 0
    // B9: mavjud ishni takrorlaydiganlar yo'q
    && (await Promise.all(['Mijozlarni qaytaruvchi', 'Kassa nazoratchisi', 'Sifat nazoratchisi'].map(n => page.getByRole('article', { name: `${n} — tez kunda` }).count()))).every(n => n === 0));
  ok("B1: asosiy xodimni olib tashlab bo'lmaydi — AI administrator kartasida «Olib tashlash» yo'q, Direktorda bor", await page.getByRole('article', { name: 'AI administrator' }).getByRole('button', { name: 'Olib tashlash' }).count() === 0
    && await page.getByRole('article', { name: 'Direktor' }).getByRole('button', { name: 'Olib tashlash' }).count() === 1);
  await shot('02b-xodimlar', true);
  for (const name of ['Kuzatuvchi', 'Tahlilchi', 'Marketolog', 'SMM-menejer', 'Targetolog']) {
    const card = page.getByRole('article', { name, exact: true });
    await card.getByRole('button', { name: 'Ishga olish' }).click();
    await card.getByText('Jamoada').waitFor({ timeout: 8000 });
  }
  const hired = await menuItems();
  ok("ishga olinganlar menyuda darhol paydo bo'ldi (Marketing — uchta xodim bitta bo'limda)", hired === "Bosh sahifa, Direktor, AI administrator, Palantir, Kuzatuvchi, Tahlilchi, Marketing, Xodim qo'shish, Daftarlar, Miya, Sozlamalar", hired);
  const tracker = page.getByRole('article', { name: 'Kuzatuvchi', exact: true });
  await tracker.getByRole('button', { name: 'Olib tashlash' }).click();
  ok("olib tashlashdan oldin nima to'xtashi aytiladi", await visible(tracker.getByText(/kechki hisoboti to'xtaydi.*o'chmaydi/)));
  await tracker.getByRole('button', { name: 'Ha, olib tashlash' }).click();
  await tracker.getByRole('button', { name: 'Ishga olish' }).waitFor({ timeout: 8000 });
  ok('olib tashlangan Kuzatuvchi menyudan chiqdi', !(await menuItems()).includes('Kuzatuvchi'));
  await go('kuzatuvchi');
  ok("jamoada yo'q xodim manzili bilan ochilsa — «AI xodimlar»ga (u yerda ishga olinadi)", await visible(page.getByRole('heading', { name: 'AI xodimlar', level: 1 })) && page.url().endsWith('#/xodimlar'), page.url());
  await page.getByRole('article', { name: 'Kuzatuvchi', exact: true }).getByRole('button', { name: 'Ishga olish' }).click();
  await page.getByRole('article', { name: 'Kuzatuvchi', exact: true }).getByText('Jamoada').waitFor({ timeout: 8000 });
  await nav('Bosh sahifa');
  await page.getByLabel("Palantir'ga yozing").waitFor({ timeout: 10000 });
  const items = (await menuItems()).split(', ');
  ok("menyu: «Quloq» tugmasi bor (o'chiq)", await rail().getByRole('button', { name: /Quloq/ }).getAttribute('aria-pressed') === 'false');
  await page.getByLabel("Palantir'ga yozing").fill('Bugun nima qilishim kerak?');
  await page.getByLabel("Palantir'ga yozing").press('Enter');
  ok("bosh ekran: yozilgan savolga javob shu yerda karta bo'lib chiqadi", await visible(page.getByRole('region', { name: 'Natijalar' }).getByText('Bugun:').first(), 15000));
  ok("bosh ekran: «Bugun jamoa nima qildi» — xodimlarning bugungi ishi; jurnal bo'sh bo'lsa alohida karta chiqmaydi", await visible(page.getByRole('heading', { name: 'Bugun jamoa nima qildi' }))
    && !(await page.getByRole('heading', { name: 'Bugungi jurnal' }).isVisible()) && !(await page.getByText("Bugun hali yozuv yo'q").isVisible()));
  ok("birinchi kun: sozlanmagan xodim kartasida bitta keyingi qadam — to'g'ri ulash sahifasiga",
    await cardOf('Marketolog').getByText('Meta AI’ga kirish').isVisible() && (await cardOf('Marketolog').getAttribute('href'))?.endsWith('#/marketolog/ulash'));
  ok("ishga olingan SMM-menejer va Kuzatuvchi bosh ekranda — birinchi qadami bilan (joylaydigan joyni ulash, kamerani ulash)",
    await cardOf('SMM-menejer').getByText('Kanalingizni ulash').isVisible() && await cardOf('Kuzatuvchi').getByText('Kamerani ulash').isVisible() && items.includes('Kuzatuvchi'));
  ok("birinchi kun: savdo sohasida Tahlilchi DentaCRM so'ramaydi", !(await cardOf('Tahlilchi').getByText('DentaCRM’ni ulash').count()));
  await shot('02a-home', true);

  console.log('\n# Yordamchi: suhbat');
  await nav('Palantir');
  await tabOn('Suhbat').click();
  await page.getByLabel('Xabar', { exact: true }).waitFor({ timeout: 10000 });
  ok("suhbat: bosh ekranda yozilgan savol shu yerda (bitta suhbat)", await visible(page.locator('[data-chat-log]').getByText('Bugun nima qilishim kerak?').first()));
  ok("suhbat: yonida Xotira paneli", await page.getByRole('heading', { name: 'Xotira' }).isVisible());

  await send('Ertaga soat 10 da bankka borishni eslat');
  const chip = page.getByText(/⏰ Ertaga 10:00/);
  await chip.waitFor({ timeout: 15000 }).catch(() => {});
  await shot('02b-eslatma');
  ok('eslatma: vazifa kartasi suhbatda', await chip.isVisible());

  await send('Kameralarni och');
  ok("suhbatda «Kameralarni och» deyilsa — Kuzatuvchi ochiladi", await visible(page.getByRole('heading', { name: 'Kuzatuvchi', exact: true })) && page.url().endsWith('#/cameras'), page.url());
  await go('yordamchi/suhbat');

  await send('Aliyevga tijorat taklifi tayyorla');
  await page.getByText('Tijorat taklifi — Aliyev').first().waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: "Ko'rish" }).first().click();
  ok("hujjat: ko'rinishida jadval", await page.getByRole('cell', { name: 'Stol' }).isVisible());
  const [docDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Yuklab olish' }).first().click()]);
  ok('hujjat: .docx yuklab olindi', docDl.suggestedFilename().endsWith('.docx'), docDl.suggestedFilename());
  await shot('03-chat');

  console.log('\n# Ovozli xabar');
  const before = stt.gemini;
  stt.text = 'Bugun nima qilishim kerak?';
  await page.getByRole('button', { name: 'Ovozli xabar' }).click();
  await sleep(1500);
  await page.getByRole('button', { name: 'Yozishni tugatish va yuborish' }).click();
  const voiced = page.locator('[data-msg="owner"]').filter({ hasText: 'Ovozli xabar' }).filter({ hasText: 'Bugun nima qilishim kerak?' });
  ok('ovozli xabar: ovoz → WAV → matn → javob, belgisi bilan', await visible(voiced, 15000) && stt.gemini === before + 1 && stt.lastMime === 'audio/wav' && stt.lastAudio.subarray(0, 4).toString() === 'RIFF');

  console.log('\n# Xotira');
  await page.getByLabel('Eslab qolsin').fill('Yetkazish 500 mingdan bepul');
  await page.getByRole('button', { name: "Xotiraga qo'shish" }).click();
  ok("xotira: fakt qo'shildi", await visible(page.getByRole('heading', { name: 'Xotira' }).locator('..').locator('..').getByText('Yetkazish 500 mingdan bepul')));
  await page.getByRole('button', { name: 'Unutsin: Yetkazish 500 mingdan bepul' }).click();
  ok("xotira: fakt o'chirildi", await page.getByRole('button', { name: 'Unutsin: Yetkazish 500 mingdan bepul' }).waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));

  console.log('\n# Yordamchi: ish stoli va ishlar');
  await go('tasks');
  ok("eski manzil (#/tasks) Yordamchi → Ishlar varag'iga olib boradi", await tabOn('Ishlar').getAttribute('aria-current') === 'page');
  await page.getByLabel('Vazifa').fill("Yetkazib beruvchiga qo'ng'iroq");
  await page.getByRole('button', { name: "Qo'shish" }).click();
  await page.getByText("Yetkazib beruvchiga qo'ng'iroq").waitFor();
  ok("vazifa: qo'shildi (muddatsiz)", await page.getByText('Muddatsiz (1)').isVisible());
  ok("AI yaratgan vazifa ham ro'yxatda", await page.getByText('Bankka borish').first().isVisible());
  await page.getByRole('button', { name: "Bajarildi: Yetkazib beruvchiga qo'ng'iroq" }).click();
  await page.getByText(/Bajarilgan \(1\)/).waitFor();
  ok('vazifa: bajarildi', true);
  await shot('05-ishlar');
  await go('yordamchi/stol');
  ok("ish stoli: tayyorlangan hujjat «Hujjatlar»da", await visible(page.getByText('Tijorat taklifi — Aliyev').first()));
  await shot('05b-ish-stoli', true);

  console.log('\n# Topshiriqlar');
  await go('yordamchi/topshiriqlar');
  ok('topshiriqlar: misollar va bo\'sh holat', await visible(page.getByText('Hali topshiriq yo\'q.', { exact: false })) && await page.getByRole('button', { name: /javobsiz qolgan mijozlarni eslat/ }).isVisible());
  const auth = { authorization: `Bearer ${await page.evaluate(() => localStorage.getItem('palantir_token'))}`, 'content-type': 'application/json' };
  await fetch(`${base}/api/orders`, { method: 'POST', headers: auth, body: JSON.stringify({ member: 'yordamchi', text: 'Har kuni 8:30 da kun rejamni yubor', spec: { kind: 'schedule', at: '08:30', days: [] }, summary: 'Har kuni 08:30 da kun rejangizni yuboraman.' }) });
  await page.reload({ waitUntil: 'networkidle' });
  ok("topshiriq: ro'yxatda — tushunchasi, vaqti va yoqish tugmasi", await visible(page.getByText('Har kuni 08:30 da kun rejangizni yuboraman.')) && await page.getByText(/Jadval · 08:30 · har kuni/).isVisible());
  await shot('05c-topshiriqlar', true);

  console.log('\n# Gapdan qoida: karta suhbatda');
  ai.owner = messages => {
    const last = messages[messages.length - 1];
    if (Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result')) return { content: [{ type: 'text', text: 'Qoida kartasi tayyor, «Ha» desangiz yoqaman.' }], stop: 'end_turn' };
    return { content: [{ type: 'tool_use', id: 'toolu_ui_rule', name: 'propose_rule', input: {
      employee: 'yordamchi', kind: 'schedule', rule: "Bugungi ochiq vazifalarni tekshir: muddati o'tgani bo'lsa — nomi va necha kun kechikkanini yoz", summary: "Har kuni muddati o'tgan vazifalarni tekshiradi, bo'lsa — aytadi",
      needs: ['tasks'], at: '23:50', only_if_needed: true, advice: "Soat 23:50 ni o'zim tanladim, boshqa vaqt kerak bo'lsa ayting.",
    } }], stop: 'tool_use' };
  };
  await go('yordamchi/suhbat');
  await send("Har kuni muddati o'tgan vazifa bo'lsa menga ayt");
  const ruleCard = page.getByRole('region', { name: /^Qoida: Har kuni muddati o'tgan/ });
  ok("qoida kartasi: kim, qachon, matni, maslahat va «Hali ishlamayapti»", await visible(ruleCard, 15000) && await ruleCard.getByText(/23:50/).first().isVisible()
    && await ruleCard.getByText('Hali ishlamayapti', { exact: false }).isVisible() && await ruleCard.getByRole('button', { name: "Yo'q" }).isVisible());
  await ruleCard.scrollIntoViewIfNeeded();
  await shot('05d-qoida-kartasi');
  await ruleCard.getByRole('button', { name: 'Ha, yoqilsin' }).click();
  ok("«Ha, yoqilsin» — karta yoqilganini aytadi, tugmalari yo'qoladi", await visible(ruleCard.getByText('Yoqildi', { exact: false })) && await ruleCard.getByRole('button').count() === 0);
  await shot('05e-qoida-yoqildi');
  ai.owner = null;

  console.log('\n# Daftarlar');
  await go('daftarlar');
  ok("«Daftarlar»: bo'sh — gap bilan ochish misollari", await visible(page.getByText("Hali daftar yo'q")) && await page.getByText(/Xarajatlarni yozib boraman/).isVisible());
  ai.owner = messages => {
    const last = messages[messages.length - 1];
    if (Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result')) return { content: [{ type: 'text', text: 'Daftar kartasi tayyor.' }], stop: 'end_turn' };
    return { content: [{ type: 'tool_use', id: 'toolu_ui_nb', name: 'propose_notebook', input: {
      name: 'Kunlik savdo', purpose: 'Har kuni qancha sotildi', mode: 'daily', who: ['owner'], at: '21:00',
      columns: [{ name: 'Sotildi', type: 'number', unit: 'dona' }, { name: 'Tushum', type: 'money' }, { name: "To'lov", type: 'choice', options: ['Naqd', 'Karta'] }],
    } }], stop: 'tool_use' };
  };
  await go('yordamchi/suhbat');
  await send('Har kuni savdoni yozib boraman');
  const nbCard = page.getByRole('region', { name: 'Daftar: Kunlik savdo' });
  ok("suhbatda daftar kartasi: ustunlari, qachon, «Ha, ochilsin»", await visible(nbCard, 15000) && await nbCard.getByText(/Sotildi/).isVisible() && await nbCard.getByText(/21:00/).isVisible());
  await nbCard.getByRole('button', { name: 'Ha, ochilsin' }).click();
  ok("«Ha» — ochildi, tugmalar yo'qoldi", await visible(nbCard.getByText(/Ochildi/)) && await nbCard.getByRole('button').count() === 0);
  ai.owner = null;
  await go('daftarlar');
  const tile = page.getByRole('link', { name: /Kunlik savdo/ });
  ok("ro'yxatda daftar kartasi", await visible(tile));
  await tile.click();
  ok("daftar sahifasi: sarlavha, davr, yozuv qo'shish", await visible(page.getByRole('heading', { name: 'Kunlik savdo', level: 1 })) && await page.getByRole('button', { name: '30 kun' }).isVisible());
  for (const [day, sold, cash] of [[-2, '12', '450 ming'], [-1, '9', '1,2 mln'], [0, '15', '600000']] as const) {
    await page.getByRole('button', { name: "Yozuv qo'shish" }).click();
    const f = page.getByRole('form', { name: "Yozuv qo'shish" });
    const d = new Date(Date.now() + day * 86_400_000);
    await f.getByLabel('Kun').fill(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
    await f.getByLabel('Sotildi, dona').fill(sold);
    await f.getByLabel("Tushum, so'm").fill(cash);
    await f.getByLabel("To'lov").selectOption(day === -1 ? 'Karta' : 'Naqd');
    await f.getByRole('button', { name: 'Saqlash' }).click();
    await f.waitFor({ state: 'detached', timeout: 8000 });
  }
  const sum = page.getByRole('button', { name: /Sotildi.*36 dona/ });
  ok("ko'rsatkich: 36 dona jami (server hisobi), tushum 2 250 000", await visible(sum) && await page.getByRole('button', { name: /Tushum.*2 250 000/ }).isVisible());
  ok("grafik va «To'lov» kesimi chiqdi", await page.getByRole('img', { name: /«Sotildi» grafigi/ }).isVisible() && await page.getByRole('heading', { name: "To'lov" }).isVisible());
  ok("jadvalda «1,2 mln» → 1 200 000 so'm", await page.getByRole('cell', { name: "1 200 000 so'm" }).isVisible());
  await shot('05f-daftar', true);
  await page.getByRole('button', { name: /^Tuzatish: / }).first().click();
  const edit = page.getByRole('form', { name: 'Yozuvni tuzatish' });
  await edit.getByLabel('Sotildi, dona').fill('16');
  await edit.getByRole('button', { name: 'Saqlash' }).click();
  ok("tuzatildi: jami 37, tarixda kim nimani o'zgartirgani", await visible(page.getByRole('button', { name: /Sotildi.*37 dona/ })) && await page.getByText("O'zgarishlar tarixi (1)").isVisible());
  await go('yordamchi/topshiriqlar');
  ok("yoqilgan qoida topshiriqlar ro'yxatida", await visible(page.getByText("Har kuni muddati o'tgan vazifalarni tekshiradi, bo'lsa — aytadi")) && await page.getByText(/Jadval · 23:50/).isVisible());
  await shot('05f-qoida-royxatda', true);

  console.log('\n# Shartli qoida va tarix');
  const made = await (await fetch(`${base}/api/orders`, { method: 'POST', headers: auth, body: JSON.stringify({ member: 'yordamchi', text: 'Mijozga 30 daqiqa javob yozilmasa ayt', spec: { kind: 'silence', of: 'reply', minutes: 30, from: '08:00', to: '21:00', act: false }, summary: 'Javobsiz mijozni 30 daqiqadan keyin aytaman.' }) })).json() as { order: { id: string } };
  await page.reload({ waitUntil: 'networkidle' });
  // «O'chirish» tugmasi bori — kartochka: ochiq tarixda ham shu matnli qatorlar bor
  const silenceCard = page.getByRole('listitem').filter({ has: page.getByRole('button', { name: "O'chirish: Javobsiz mijozni 30 daqiqadan keyin aytaman." }) });
  ok("shartli qoida: turi, sharti va vaqti odam tilida", await visible(silenceCard.getByText('Jimlik · mijozga 30 daqiqa javob yozilmasa · 08:00–21:00 · xabarda: ismi, yozgani va qancha kutgani')));
  await silenceCard.getByRole('button', { name: 'Hozir tekshirish' }).click();
  ok("«Hozir tekshirish» — hozirgi holat, hech kimga yuborilmaydi", await visible(silenceCard.getByText('Hozir shart bajarilmagan', { exact: false })));
  const history = page.getByRole('region', { name: 'Topshiriqlar tarixi' });
  await silenceCard.getByRole('button', { name: /^O'chirish: / }).click();
  await history.getByRole('button', { name: /^Tarix/ }).click();
  const restore = history.getByRole('button', { name: 'Qaytarish: Javobsiz mijozni 30 daqiqadan keyin aytaman.' });
  ok("tarix: o'chirilgani kim va qachon — «Qaytarish» tugmasi bilan", await visible(restore) && await history.getByText("O'chirildi", { exact: true }).isVisible() && await history.getByText(/\(panel\)/).first().isVisible());
  await history.scrollIntoViewIfNeeded();
  await shot('05g-qoidalar-tarixi', true);
  await restore.click();
  ok("«Qaytarish» — qoida ro'yxatga qaytdi, tarixda ham yozildi", await visible(silenceCard) && await visible(history.getByText(/Tarixdan qaytarildi/)));
  await fetch(`${base}/api/orders/${made.order.id}`, { method: 'DELETE', headers: auth });

  console.log('\n# Qabulxona');
  await go('requests');
  ok("eski manzil (#/requests) Qabulxona → So'rovlar: bo'sh holat va xodimlar", await tabOn("So'rovlar").getAttribute('aria-current') === 'page'
    && await visible(page.getByText("Ochiq so'rov yo'q")) && await visible(page.getByText('Qabulxona xodimlari', { exact: true })));
  await go('qabulxona');
  ok("qabulxona bugun: murojaat yo'q — nima bo'lishi va qanday sinash", await visible(page.getByRole('heading', { name: "Hali murojaat yo'q" })) && await page.getByRole('button', { name: "AI administratorga qo'ng'iroq qilish" }).isVisible());
  await shot('06a-qabulxona', true);

  console.log('\n# Chap menyu: ixcham, yig\'iladi');
  const railWidth = async () => (await rail().boundingBox())?.width ?? 0;
  const lastItem = rail().getByRole('link', { name: 'Sozlamalar', exact: true });
  const fits = async () => { const b = await lastItem.boundingBox(); return !!b && b.y + b.height <= 900; };
  ok('menyu: hamma bo\'lim (Sozlamalargacha) bitta ekranga sig\'adi, kenglik 224', await railWidth() === 224 && await fits(), String(await railWidth()));
  await rail().getByRole('button', { name: "Menyuni yig'ish" }).click();
  ok("yig'ilgan: faqat belgilar (68px), sahifa chapga suriladi, bo'limlar baribir nomi bilan topiladi", await railWidth() === 68
    && await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--rail').trim()) === '68px'
    && await rail().getByRole('link', { name: 'AI administrator', exact: true }).isVisible());
  await shot('06b-menyu-yigilgan');
  await page.reload();
  await rail().waitFor();
  ok("yig'ilgani eslab qolinadi (qayta ochilganda ham)", await railWidth() === 68);
  await rail().getByRole('button', { name: 'Menyuni yoyish' }).click();
  ok('yoyildi', await railWidth() === 224);

  console.log('\n# Mijozlar (Qabulxona → Yozishmalar)');
  const leadsNow = async () => (await (await fetch(`${base}/api/leads`, { headers: auth })).json() as { leads: { name: string | null; phone: string | null; stage: string; note: string | null }[] }).leads;
  const until = async (met: () => Promise<boolean>, ms = 10_000): Promise<boolean> => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(200)) if (await met()) return true;
    return false;
  };
  await go('yordamchi/suhbat');
  await send("Yangi mijoz qo'sh: Aziz Karimov, 2 ta stol so'radi");
  await until(async () => (await leadsNow()).some(l => l.name === 'Aziz Karimov'));
  await go('qabulxona/yozishmalar');
  await page.getByRole('button', { name: /Aziz Karimov/ }).click();
  ok("mijozlar: yordamchi qo'shgan mijoz ro'yxatda (yozishmasi yo'q bo'lsa ham)", await visible(page.getByText("Bu mijoz bilan hali yozishma yo'q.")));
  await page.getByLabel('Mijoz holati').selectOption('contacted');
  await page.getByLabel('Mijoz haqida izoh').fill('Juma kuni qayta aloqa');
  await page.getByLabel('Mijoz haqida izoh').blur();
  const kept = await until(async () => (await leadsNow()).some(l => l.name === 'Aziz Karimov' && l.stage === 'contacted' && l.note === 'Juma kuni qayta aloqa'));
  ok("mijoz: holati va izohi saqlandi", kept);
  const me = await (await fetch(`${base}/api/me`, { headers: auth })).json() as { status: { generalLink: string } };
  const bizId = me.status.generalLink.split('start=l-')[1];
  say(CUSTOMER, `/start l-${bizId}`);
  await waitFor('mijozga salom', () => sent.find(s => Number(s.params.chat_id) === CUSTOMER));
  shareContact(CUSTOMER, '998911112233');
  await until(async () => (await leadsNow()).some(l => l.phone === '+998911112233'));
  await go('yordamchi/suhbat');
  await send('Oxirgi hafta yozgan mijozlarga rahmat xabarini tayyorla');
  await page.getByText('tanlaganingiz uchun rahmat').first().waitFor({ timeout: 15000 });
  await go('qabulxona/yozishmalar');
  await page.getByText('Yuborishni kutayotgan xabarlar').waitFor();
  ok("mijozlar: botdan kelgan mijoz — kanal belgisi bilan ro'yxatda", await visible(page.getByText('Bot', { exact: true }).first()));
  await shot('06-leads');
  await page.getByRole('button', { name: /Yuborish \(1\)/ }).click();
  await page.getByText('Yuborildi: 1 ta').first().waitFor({ timeout: 10000 });
  ok('xabar: tasdiqlab yuborildi', !!sent.find(s => Number(s.params.chat_id) === CUSTOMER && String(s.params.text).includes('rahmat')));

  console.log('\n# Sozlamalar');
  await nav('Sozlamalar');
  ok("sozlamalar: ulanishlar plitkalari (holati bilan)", await visible(page.getByRole('navigation', { name: 'Ulanishlar' }).getByRole('link', { name: /Telefon liniyasi/ })));
  ok("sozlamalar: savdo sohasida DentaCRM plitkasi yo'q", await page.getByRole('navigation', { name: 'Ulanishlar' }).getByRole('link', { name: /DentaCRM/ }).count() === 0);
  const banner = page.getByRole('button', { name: /Aktivlashtirilmagan · \d+ kun qoldi/ });
  const hadBanner = await banner.isVisible();
  await page.getByRole('button', { name: 'Eslatmani bugunga yopish' }).click();
  await page.reload({ waitUntil: 'networkidle' });
  await page.getByRole('navigation', { name: 'Ulanishlar' }).waitFor();
  ok("litsenziya eslatmasi bugunga yopiladi (qayta ochilganda ham chiqmaydi)", hadBanner && await banner.count() === 0);
  const live = page.getByRole('region', { name: 'Jonli tekshiruv' });
  await live.getByRole('button', { name: 'Tekshirish', exact: true }).click();
  await live.getByText(/Ulangan kanallarning hammasi ishlayapti|ta kanal ishlamayapti/).waitFor({ timeout: 20000 });
  ok('jonli tekshiruv: bir bosishda har kanal holati (bot, AI, ulanmaganlar)',
    await live.getByText('Telegram bot').isVisible() && await live.getByText('Claude (AI)').isVisible() && await live.getByText('Ulanmagan:').isVisible());
  await page.getByLabel('Egasi (Palantir shunday murojaat qiladi)').fill('Aziz');
  await page.getByRole('button', { name: 'Saqlash', exact: true }).first().click();
  await page.getByText('Saqlandi').first().waitFor({ timeout: 10000 });
  ok('sozlamalar: egasining ismi saqlandi', true);
  await page.getByRole('radio', { name: /O'zi javob bersin/ }).click();
  await page.getByLabel('Kutish vaqti').waitFor();
  ok("javob rejimi: «O'zi javob bersin» tanlandi", await page.getByRole('radio', { name: /O'zi javob bersin/ }).getAttribute('aria-checked') === 'true');
  await page.getByRole('radio', { name: /Men tasdiqlayman/ }).click();
  await shot('04-settings', true);

  console.log('\n# O\'zi yozadigan xabarlar');
  await go('sozlamalar/ruxsatlar');
  const ownBox = page.getByRole('region', { name: "O'zi yozadigan xabarlar" });
  ok("ishonch yig'ilmagan: tugma o'rnida necha tasdiq yig'ilgani", await visible(ownBox.getByText('/10 tasdiq', { exact: false }).first()) && await ownBox.getByRole('switch').count() === 0);
  {
    const odb = new DatabaseSync(join(dataDir, 'palantir.db'));
    odb.exec('PRAGMA busy_timeout = 5000');
    const biz = String((odb.prepare('SELECT id FROM businesses LIMIT 1').get() as { id: string }).id);
    const add = odb.prepare("INSERT INTO outbound (id, business_id, text, lead_ids, status, sent_count, kind, decided_by, decided_at, created_at) VALUES (?, ?, 'Salom!', '[]', 'sent', 1, 'silent', ?, ?, ?)");
    const at = new Date(Date.now() - 60_000).toISOString();
    for (let i = 0; i < 10; i++) add.run(`uiown${i}`, biz, 'owner', at, at);
    odb.close();
  }
  await page.reload({ waitUntil: 'networkidle' });
  const silentSwitch = ownBox.getByRole('switch', { name: /Jim qolgan/ });
  await silentSwitch.click();
  ok("10 tasdiqdan keyin yoqiladi; kunlik chegara chiqadi va o'zgaradi", await visible(ownBox.getByRole('radiogroup', { name: "Kuniga ko'pi bilan" })) && await silentSwitch.getAttribute('aria-checked') === 'true'
    && await ownBox.getByRole('radio', { name: '3', exact: true }).click().then(() => visible(ownBox.getByRole('radio', { name: '3', exact: true, checked: true }))));
  await shot('04b-ozi-yozadi', true);
  await page.setViewportSize({ width: 390, height: 844 });
  ok('telefonda sahifa yonga siljimaydi', await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  await ownBox.scrollIntoViewIfNeeded();
  await shot('04c-ozi-yozadi-mobil');
  await page.setViewportSize({ width: 1440, height: 900 });
  await silentSwitch.click();
  ok("bir bosishda to'xtaydi", await visible(ownBox.getByText('Siz tasdiqlaysiz')));
  await nav('Bosh sahifa');
  ok('bosh ekran: «Egasisiz yopilgan ishlar» foizi va sonlari', await visible(page.getByTestId('own-share').getByText(/\d+%/)));
  await shot('04d-bosh-foiz', true);

  await go('sozlamalar/telegram');
  ok('telegram: ulash havolasi', (await page.getByRole('link', { name: "Telegram'da ochish" }).getAttribute('href'))?.includes('start=o-'));
  await page.getByLabel('Telefon raqamingiz').fill('+998 90 111 22 33');
  await page.getByRole('button', { name: 'Kod olish' }).click();
  await page.getByLabel("Telegram'ga kelgan kod").fill('12345');
  await page.getByRole('button', { name: 'Kirish', exact: true }).click();
  ok('shaxsiy Telegram: kod bilan kirildi', await visible(page.getByText('Aziz Egasi · @aziz_owner'), 10000));
  await shot('07-telegram');

  await go('sozlamalar/instagram');
  ok("Instagram: rasmiy yo'l — Palantir jamoasining serveri orqali (texnik «Hub kodi» so'zisiz, C7); brauzer orqali — zaxira", await visible(page.getByText("Instagram Palantir jamoasining serveri orqali ulanadi")));
  await page.getByText("Meta ilovasisiz — shu kompyuterdagi brauzer orqali").click();
  await page.getByRole('button', { name: "Instagram'ga kirish" }).click();
  ok("Instagram: oyna ochildi, panel kutyapti", await visible(page.getByText("o'sha oynada akkauntingizga kiring"), 10000));
  igWeb.loggedIn = true;
  await page.getByText('Instagram ulandi').waitFor({ timeout: 10000 });
  ok('Instagram: egasi kirdi — ulandi', await page.getByText('@mebel_uyi').isVisible());
  await shot('11-instagram', true);

  await go('sozlamalar/telefon');
  ok("telefon liniyasi: holat, telefon raqami, kim javob beradi, administrator telefoni", await visible(page.getByRole('heading', { name: 'Telefon raqami' }))
    && await page.getByRole('heading', { name: 'Kim javob beradi' }).isVisible() && await page.getByRole('heading', { name: 'Administrator telefoni' }).isVisible());
  await page.getByRole('radio', { name: /Ish vaqtida — administrator/ }).check();
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  await page.getByText(/keyingi qo.ng.iroqdan kuchga kiradi/).first().waitFor({ timeout: 10000 });
  const line = await (await fetch(`${base}/api/phone/line`, { headers: auth })).json() as { line: { routing: { mode: string } } };
  ok('telefon liniyasi: «ish vaqtida administrator» saqlandi', line.line.routing.mode === 'day_admin');
  await shot('11c-telefon', true);
  // B1: telefonda AI'ni o'chirish — «Faqat administrator» (AI administrator jamoadan chiqmaydi); ish vaqti maydonlari kerak emas
  await page.getByRole('radio', { name: /Faqat administrator/ }).check();
  ok("B1: «Faqat administrator» — ish kunlari va soatlar so'ralmaydi", !(await page.getByText('Ish kunlari').count()));
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  await page.getByText(/keyingi qo.ng.iroqdan kuchga kiradi/).first().waitFor({ timeout: 10000 });
  const human = await (await fetch(`${base}/api/phone/line`, { headers: auth })).json() as { line: { routing: { mode: string } } };
  ok("B1: «Faqat administrator» saqlandi", human.line.routing.mode === 'human');
  await page.getByRole('radio', { name: /Ish vaqtida — administrator/ }).check();
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  await page.getByText(/keyingi qo.ng.iroqdan kuchga kiradi/).first().waitFor({ timeout: 10000 });
  // Raqam ulanmagan — SkyLine (asosiy operator) ochiq. T3: Uztelecom — login so'ralmaydi (raqamning o'zi), parolsiz (ajratilgan IP)
  // tanlansa parol maydoni yo'qoladi
  ok("raqam ulanmagan — SkyLine (tavsiya) yorlig'i ochiq", await page.getByRole('tab', { name: 'SkyLine (tavsiya)' }).getAttribute('aria-selected') === 'true');
  await page.getByRole('tab', { name: 'Uztelecom' }).click();
  ok("T3: Uztelecom yorlig'ida «Login» maydoni yo'q", !(await page.getByLabel('Login', { exact: true }).count()));
  await page.getByLabel('Softswitch manzili (server)').fill('10.20.30.40');
  await page.getByLabel('Raqam', { exact: true }).fill('712000000');
  await page.getByRole('checkbox', { name: /Parolsiz/ }).check();
  ok("T3: parolsiz — parol maydoni yo'qoldi", !(await page.getByLabel('Parol', { exact: true }).count()));
  await page.getByRole('button', { name: 'Saqlash va ulash' }).click();
  await page.getByText(/Saqlandi/).first().waitFor({ timeout: 10000 });
  const uzLine = await (await fetch(`${base}/api/phone/line`, { headers: auth })).json() as { line: { trunk: { login: string; auth: string; operator: string } | null } };
  ok("T3: Uztelecom saqlandi — login = raqam, parolsiz", uzLine.line.trunk?.login === '712000000' && uzLine.line.trunk.auth === 'ip' && uzLine.line.trunk.operator === 'uztelecom', JSON.stringify(uzLine.line.trunk));
  ok("T3: «Raqamni tekshirish» tugmasi chiqdi", await visible(page.getByRole('button', { name: 'Raqamni tekshirish' })));

  // DentaCRM: plitka klinikada yoki ulangan bo'lsa ko'rinadi — API orqali ulab, holatini tekshiramiz
  crm.seed(new Date().toISOString().slice(0, 10), new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const crmJoined = await page.evaluate(async (body: unknown) => (await fetch('/api/crm', {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${localStorage.getItem('palantir_token')}` }, body: JSON.stringify(body),
  })).status, { url: `http://127.0.0.1:${crmPort}`, ...CRM_LOGIN });
  await go('sozlamalar/dentacrm');
  await page.reload({ waitUntil: 'networkidle' });
  ok("DentaCRM: ulangan holat — klinika nomi, parol sahifada yo'q", crmJoined === 200 && await visible(page.getByText(`Tabassum Dental · 127.0.0.1:${crmPort}`), 10000)
    && !(await page.content()).includes(CRM_LOGIN.password));
  await shot('11b-dentacrm', true);

  console.log('\n# Tahlilchi va Kuzatuvchi');
  await nav('Tahlilchi');
  ok('tahlilchi: raqamlar va topshiriqlar varaqlari', await visible(page.getByRole('heading', { name: 'Tahlilchi' })) && await tabOn('Topshiriqlar').isVisible());
  await shot('12a-tahlilchi', true);
  await nav('Kuzatuvchi');
  ok("kuzatuvchi: kamera yo'q — nima qiladi va qanday ulanadi", await visible(page.getByRole('heading', { name: "Kuzatuvchi hali hech narsani ko'rmayapti" })) && await tabOn('Kameralar').isVisible());
  await nav('Marketing');
  ok("marketolog: Meta AI ulanmagan — avval ulash, «Meta AI'ga kirish» tugmasi va varaqlar", await visible(page.getByRole('heading', { name: 'Marketolog' }))
    && await visible(page.getByRole('button', { name: "Meta AI'ga kirish" })) && await tabOn('Natijalar').isVisible() && await tabOn('Hisobotlar').isVisible() && await tabOn('Topshiriqlar').isVisible() && await tabOn('Postlar').count() === 0);
  await tabOn('Natijalar').click();
  ok("Marketolog → Natijalar: oxirgi 30 kun, «Yangilash», chiqqan kontent bo'lmasa — tushuntirish", await visible(page.getByRole('heading', { name: 'Oxirgi 30 kun' }))
    && await page.getByRole('button', { name: 'Yangilash' }).isVisible() && await page.getByText("Oxirgi 30 kunda chiqqan post yo'q").isVisible());
  await shot('12b2-natijalar', true);
  await page.getByRole('navigation', { name: "Marketing bo'limi" }).getByRole('link', { name: 'Marketolog' }).click();
  await shot('12b-marketolog', true);
  await page.getByRole('navigation', { name: "Marketing bo'limi" }).getByRole('link', { name: 'SMM-menejer' }).click();
  // Instagram ulangan, Telegram kanal — yo'q: «Postlar» Instagram'dan ochiladi; shapkada ikkalasi bo'yicha raqamlar
  ok("Marketing → SMM-menejer: Postlar (kanal ulanmagan, Instagram ulangan — Instagram ochiladi), Kanallar; Brend-buk varag'i yo'q (Miya'da)", await visible(page.getByRole('heading', { name: 'SMM-menejer' })) && await tabOn('Brend-buk').count() === 0
    && await tabOn('Postlar').isVisible() && await tabOn('Kanallar').isVisible() && await visible(page.getByRole('heading', { name: 'Yangi Instagram posti' }))
    && await visible(page.getByRole('radio', { name: 'Gemini chizsin' })) && !(await page.getByText('@@').count()) && page.url().endsWith('#/marketolog/postlar'));
  await page.locator('nav[aria-label="Qayerga"]').getByRole('link', { name: /Telegram kanal/ }).click();
  ok("almashtirgich: «Telegram kanal» — kontent-zavod va «kanal ulanmagan» yo'llanmasi", await visible(page.getByRole('button', { name: 'Yangi qoralamalar' }))
    && await page.getByText('Kanalingiz hali ulanmagan').isVisible() && page.url().endsWith('#/marketolog/telegram'));
  await page.getByRole('navigation', { name: "Marketing bo'limi" }).getByRole('link', { name: 'SMM-menejer' }).click();
  await shot('12c-kontent', true);
  await page.getByRole('navigation', { name: "Marketing bo'limi" }).getByRole('link', { name: 'Targetolog' }).click();
  ok("Marketing → Targetolog: kabinet ulanmagan — ogohlantirish, «Reja tuzsin» va varaqlar", await visible(page.getByRole('heading', { name: 'Targetolog' }))
    && await tabOn('Kampaniyalar').isVisible() && await tabOn('Kabinet va limitlar').isVisible() && await visible(page.getByRole('button', { name: 'Reja tuzsin' })) && await page.getByText('Meta reklama kabinetini ulang').isVisible() && page.url().endsWith('#/marketolog/kampaniyalar'));
  await shot('12d-targetolog', true);
  await go('hr');
  ok("eski #/hr va #/tezkunda manzillari — «AI xodimlar»ga, tez kunda keladiganlar qulf bilan", await visible(page.getByRole('heading', { name: 'AI xodimlar', level: 1 }))
    && await page.getByRole('region', { name: 'HR' }).getByRole('article', { name: 'Rekruter' }).isVisible()
    && await page.getByRole('region', { name: 'Moliya' }).getByRole('article', { name: 'Buxgalter — tez kunda' }).isVisible()
    && await page.getByRole('article').count() >= 15);
  await go('tezkunda');
  ok('#/tezkunda ham shu sahifa', await visible(page.getByRole('heading', { name: 'AI xodimlar', level: 1 })));
  await shot('12e-xodimlar', true);

  console.log('\n# Qabulxona: yozishma');
  tgUser.incoming(TG_SESSION, '6001', 'Stol narxi qancha?', { name: 'Bobur', username: 'bobur_t' });
  await sleep(1500);
  await go('qabulxona');
  ok("qabulxona bugun: yangi yozishma suhbatlar ro'yxatida", await visible(page.getByRole('region', { name: 'Suhbatlar' }).getByText('Bobur').first(), 10000));
  await shot('12-qabulxona-suhbat', true);
  await go('qabulxona/yozishmalar');
  await page.getByRole('button', { name: /Bobur/ }).click();
  await page.getByText('Javob taklifi — tasdiqlaysizmi?').waitFor({ timeout: 10000 });
  ok("suhbat: mijoz gapi va Palantir taklifi ko'rinadi", await page.getByText('Stol narxi qancha?').last().isVisible());
  await page.getByRole('button', { name: 'Yuborish', exact: true }).click();
  await page.getByText('Yuborildi').first().waitFor({ timeout: 10000 });
  ok("taklif tasdiqlandi — egasining Telegrami orqali ketdi", !!tgUser.sent.find(m => m.to.userId === '6001' && m.text.includes('1 500 000')));
  await page.getByLabel('Mijozga xabar').fill('Yetkazib berish ham bepul');
  await page.getByRole('button', { name: 'Mijozga yuborish' }).click();
  await waitFor('panel xabari', () => tgUser.sent.find(m => m.text === 'Yetkazib berish ham bepul'));
  ok('panel orqali mijozga yozildi', !!tgUser.sent.find(m => m.text === 'Yetkazib berish ham bepul'));

  console.log('\n# Fayl tashlash');
  await go('yordamchi/suhbat');
  await page.locator('input[type="file"]').setInputFiles({ name: 'Narxnoma_kuz.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: xlsxFile([['Xizmat', 'Narx'], ['Shkaf sinov', 1200000], ['Parta sinov', 2300000]]) });
  await page.getByText(/«Narxnoma kuz» o'qildi/).first().waitFor({ timeout: 15000 });
  ok("fayl: skrepka orqali tashlandi — suhbatda «o'qildi» va «2 ta narx topildi»", await page.getByText(/2 ta narx topildi/).first().isVisible() && await page.getByRole('button', { name: 'Fayl biriktirish' }).isVisible());
  await shot('15-file-chat');
  await go('miya/savollar');
  await page.getByRole('button', { name: 'Narxlar jadvaliga (2)' }).click();
  await page.getByText('Narxlar jadvalga tushdi').first().waitFor({ timeout: 10000 });
  ok("fayl: Miya → «Savollar va narxlar»da bir tugma bilan narxlar jadvalga tushdi", await page.getByRole('button', { name: "Narxni o'chirish: Shkaf sinov" }).count() === 1 && await page.getByRole('button', { name: 'Narxlar jadvaliga (2)' }).count() === 0);

  console.log('\n# Miya');
  await page.getByLabel('Yangi fakt').fill('Ish kuni 9 dan 19 gacha');
  await page.getByLabel('Yangi fakt').press('Enter');
  ok("miya: fakt qo'shildi", await visible(page.getByText('Ish kuni 9 dan 19 gacha').first(), 5000));
  await page.getByRole('button', { name: /Qanday to'lash mumkin\?/ }).click();
  await page.getByLabel("Qanday to'lash mumkin?").fill('Naqd, karta va Click');
  await page.getByRole('button', { name: 'Saqlash', exact: true }).first().click();
  ok('miya: tayyor savolga javob yozildi, hisob yangilandi', await visible(page.getByText(/savollar · 1\/\d+/), 10000));
  await page.getByLabel("Narx ro'yxatini shu yerga tashlang").fill('Divan — 4,5 mln\nKreslo 900 ming\nYetkazish — bepul\nBreket 350');
  ok("miya: narx ro'yxati o'qildi, tushunilmagan qator alohida ko'rsatildi", (await page.getByText(/4.500.000 so'm/).isVisible()) && (await page.getByText(/«Breket 350»/).isVisible()));
  await page.getByRole('button', { name: '3 ta narxni saqlash' }).click();
  await page.getByText('Narxlar saqlandi').first().waitFor({ timeout: 10000 });
  ok("miya: bepul xizmat fakt bo'lib saqlandi", await page.getByText('Yetkazish — bepul', { exact: true }).isVisible());
  await page.getByRole('button', { name: "Narxni o'chirish: Kreslo" }).click();
  const gone = await page.getByRole('button', { name: "Narxni o'chirish: Kreslo" }).waitFor({ state: 'detached', timeout: 10000 }).then(() => true, () => false);
  ok("miya: narxlar ro'yxati shu sahifada — bittasi o'chirildi, qolgani joyida", gone && (await page.getByRole('button', { name: "Narxni o'chirish: Divan" }).count()) === 1);
  await shot('14-miya', true);
  await go('miya/sahifalar');
  ok("miya: sahifalar (Obsidian kabi) — «Biznes haqida» ro'yxatda", await visible(page.getByText('Biznes haqida').first(), 10000));
  await shot('14b-miya-sahifalar');

  console.log('\n# Direktor sahifasi');
  await go('direktor');
  ok('direktor: sarlavha, nazorat, «Hozir tahlil qil»', await visible(page.getByRole('heading', { name: 'Direktor', level: 1 })) && await page.locator('summary').filter({ hasText: 'Nazorat' }).isVisible()
    && await page.getByRole('button', { name: 'Hozir tahlil qil' }).isVisible());
  await page.getByRole('button', { name: 'Hozir tahlil qil' }).click();
  ok("direktor: tahlil — raqam kam bo'lsa aytadi, raqamlar paneli bor", await visible(page.getByText(/Raqamlar hali kam|Tahlil tayyor/).first(), 15000) && await page.getByText('Raqamlar · oxirgi 7 kun').isVisible());
  await page.getByRole('link', { name: 'Qarorlar jurnali' }).click();
  ok("direktor: qarorlar jurnali bo'sh holati tushuntiriladi", await visible(page.getByText(/Hali qaror yo'q/)));
  {
    // O'tgan hafta 6 murojaat (hammasiga javob), bu hafta 4 (bittasiga) — Direktor muammo topadi va taklif beradi
    const ddb = new DatabaseSync(join(dataDir, 'palantir.db'));
    ddb.exec('PRAGMA busy_timeout = 5000');
    const bizId = String((ddb.prepare('SELECT id FROM businesses LIMIT 1').get() as { id: string }).id);
    const ago = (d: number, h = 11) => { const t = new Date(Date.now() - d * 86_400_000); t.setHours(h, 0, 0, 0); return t.toISOString(); };
    let seq = 0;
    const add = (d: number, answered: boolean) => {
      const lid = `uidl${++seq}`;
      ddb.prepare("INSERT INTO leads (id, business_id, name, channel, stage, source, created_at, updated_at, last_inbound_at) VALUES (?, ?, ?, 'instagram', 'new', 'Instagram', ?, ?, ?)").run(lid, bizId, `Direktor mijoz ${seq}`, ago(d), ago(d), ago(d));
      ddb.prepare("INSERT INTO inbox (id, business_id, lead_id, channel, direction, author, text, created_at) VALUES (?, ?, ?, 'instagram', 'in', 'customer', 'Narxi?', ?)").run(`uidm${++seq}`, bizId, lid, ago(d));
      if (answered) ddb.prepare("INSERT INTO inbox (id, business_id, lead_id, channel, direction, author, text, created_at) VALUES (?, ?, ?, 'instagram', 'out', 'palantir', 'Javob', ?)").run(`uidm${++seq}`, bizId, lid, ago(d, 12));
    };
    for (let i = 0; i < 6; i++) add(9 + (i % 4), true);
    [2, 3, 4, 5].forEach((d, i) => add(d, i === 0));
    ddb.close();
  }
  ai.directorPlan = () => ({
    summary: "Bu hafta murojaatlarning ko'pi javobsiz qoldi.", problem: { title: 'Javob berilgan ulush keskin tushdi', evidence: "O'tgan hafta 100%, bu hafta — kamroq" },
    moves: [
      { member: 'qabulxona', task: 'Har yangi murojaatga darhol javob ber va qabulga taklif qil', why: 'ulush tushgan', metric: 'answered_pct', check_days: 3 },
      { member: 'egasi', task: 'Kechki navbatchi kerakmi — hal qiling', why: 'kechqurun javobsiz qolyapti', metric: 'unanswered', check_days: 7 },
    ],
  });
  await page.getByRole('link', { name: 'Bugun' }).click();
  await page.getByRole('button', { name: 'Hozir tahlil qil' }).click();
  const proposal = page.getByRole('listitem').filter({ hasText: 'Har yangi murojaatga darhol javob ber' });
  ok("direktor: muammo va takliflar chiqdi («Topshirish», «Kerak emas»)", await visible(page.getByText('Javob berilgan ulush keskin tushdi'), 15000) && await visible(proposal)
    && await proposal.getByRole('button', { name: 'Topshirish' }).isVisible() && await page.getByRole('button', { name: "Vazifamga qo'sh" }).isVisible());
  await page.getByLabel("Ko'rsatkich").selectOption({ label: 'Javob berilgan ulush' });
  await page.getByLabel('Maqsad').fill('90');
  await page.getByRole('button', { name: "Qo'yish" }).click();
  const goalRow = page.locator('section').filter({ has: page.getByRole('heading', { name: 'Maqsadlar', exact: true }) }).getByRole('listitem').filter({ hasText: 'Javob berilgan ulush' });
  ok("maqsad: Direktor sahifasida qo'yildi — joriy / maqsad va foiz", await visible(goalRow) && await goalRow.getByText('/ 90%').isVisible());
  await shot('14e-direktor', true);
  await proposal.getByRole('button', { name: 'Topshirish' }).click();
  ok("direktor: «Topshirish» — taklif ro'yxatdan ketdi", await proposal.waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));
  await page.getByRole('link', { name: 'Qarorlar jurnali' }).click();
  ok("direktor: jurnalda «ishda» va tekshirish sanasi bilan", await visible(page.getByRole('listitem').filter({ hasText: 'Har yangi murojaatga darhol javob ber' }).getByText('ishda')) && await page.getByText(/tekshiriladi/).first().isVisible());
  await shot('14f-direktor-jurnal');
  await go('ai');
  const homeMove = page.getByRole('listitem').filter({ hasText: 'Direktor: sizga taklif' });
  ok("bosh ekran: maqsadlar chizig'i (1 ta maqsad)", await visible(page.getByRole('region', { name: 'Maqsadlar' })) && await page.getByRole('region', { name: 'Maqsadlar' }).getByText('Javob berilgan ulush').isVisible());
  await page.getByRole('region', { name: 'Maqsadlar' }).scrollIntoViewIfNeeded();
  await shot('14g-bosh-maqsadlar');
  ok("bosh ekran «Sizni kutyapti»: Direktorning qolgan taklifi «Vazifamga qo'sh» bilan", await visible(homeMove, 10000) && await homeMove.getByRole('button', { name: "Vazifamga qo'sh" }).isVisible());
  await homeMove.getByRole('button', { name: 'Kerak emas' }).click();
  ok('bosh ekran: «Kerak emas» — taklif ro\'yxatdan tushdi', await homeMove.waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));
  ai.directorPlan = null;

  console.log('\n# Xotira: qaror, teg, eskirgan');
  await go('miya/xotira');
  const records = page.getByRole('region', { name: 'Yozuvlar' });
  await page.getByRole('button', { name: 'Yangi yozuv' }).click();
  await page.locator('label').filter({ hasText: /^Qaror$/ }).click();
  await page.getByLabel('Yozuv matni').fill('Reklama limiti oyiga 500$ — oktabr natijasiga qarab');
  await page.getByLabel('Teglar').fill('reklama, limit');
  await page.getByRole('button', { name: 'Saqlash', exact: true }).click();
  const card = records.getByRole('listitem').filter({ hasText: 'Reklama limiti oyiga 500$' });
  ok('xotira: qaror teglari bilan chiqdi (tur belgisi, «Siz», #reklama)', await visible(card) && await card.getByText('qaror', { exact: true }).isVisible()
    && await card.getByText(/Siz/).isVisible() && await card.getByRole('button', { name: '#reklama' }).isVisible());
  await page.getByRole('complementary', { name: 'Xotira turlari' }).getByRole('button', { name: /Qarorlar/ }).click();
  // Direktor taklifi tasdiqlangani ham qaror — ro'yxatdagi hamma yozuv qaror bo'lishi kerak
  const listed = await records.getByRole('listitem').count();
  ok("xotira: «Qarorlar» filtri — faqat qarorlar (Direktor qarori ham)", await card.isVisible() && listed >= 2 && (await records.getByRole('listitem').filter({ has: page.getByText('qaror', { exact: true }) }).count()) === listed, String(listed));
  await page.getByRole('complementary', { name: 'Xotira turlari' }).getByRole('button', { name: /Hammasi/ }).click();
  await shot('14c-xotira');
  await card.hover();
  await card.getByRole('button', { name: /Eskirgan deb belgilash/ }).click();
  ok("xotira: eskirgan — ro'yxatdan yashirindi", await card.waitFor({ state: 'detached', timeout: 8000 }).then(() => true, () => false));
  await page.getByText('Eskirganlar ham').click();
  ok("xotira: «Eskirganlar ham» — chizilgan holda ko'rinadi", await visible(card) && await card.getByText(/eskirgan/).first().isVisible());
  await shot('14d-xotira-eskirgan');

  console.log('\n# Birinchi kun suhbati');
  await go('miya/savollar');
  await page.getByRole('button', { name: "Suhbatda so'rab chiq" }).click();
  await page.getByText(/ta savolim bor/).first().waitFor({ timeout: 10000 });
  ok("suhbat: Miya'dagi tugma suhbatni ochadi — Palantir birinchi javobsiz savolni so'raydi", page.url().endsWith('#/chat') && await page.getByText('Palantir savol beryapti').isVisible());
  await shot('17-interview');
  const gapAnswers: [RegExp, string][] = [[/Manzilingiz qayer/, 'Chilonzor 9-kvartal, 14-uy'], [/qaysi raqamga qo'ng'iroq/, '+998 71 200 45 67'], [/Ish vaqtingiz qanday/, 'Du–Sh 09:00–20:00']];
  let gapsAnswered = 0;
  for (const [question, answer] of gapAnswers) {
    if (!(await page.getByText(question).last().isVisible())) continue;
    await send(answer);
    await page.getByText(/✅ .*yozdim/).nth(gapsAnswered).waitFor({ timeout: 10000 });
    gapsAnswered++;
  }
  ok("suhbat: avval bo'shliqlar so'raldi, javobi «Biznes haqida»ga yozildi", gapsAnswered > 0, `${gapsAnswered} ta`);
  await send('Buyurtma bergan kuni, ertasiga yetkazamiz');
  await page.getByText(/Yozib oldim/).first().waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: "To'xtatish" }).click();
  await page.getByText(new RegExp(`Savollarni to'xtatdim: ${gapsAnswered + 1} ta javob oldim`)).first().waitFor({ timeout: 10000 });
  ok("suhbat: javob yozib olindi; «To'xtatish» suhbatni yopdi — tugmalar yo'qoldi", await page.getByText('Palantir savol beryapti').count() === 0);

  console.log('\n# Telefon ekrani');
  await page.setViewportSize({ width: 390, height: 844 });
  await go('yordamchi/suhbat');
  await page.getByLabel('Xabar', { exact: true }).waitFor();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok("telefon: gorizontal siljish yo'q", overflow <= 0, `${overflow}px`);
  await shot('09-mobile-chat');
  const box = await rail().boundingBox();
  ok("telefon: bo'limlar pastki panelda", !!box && box.y > 700, JSON.stringify(box));
  await nav('Bosh sahifa');
  ok('telefon: pastki paneldan bosh ekranga', await visible(page.getByLabel("Palantir'ga yozing")) && page.url().endsWith('#/ai'));
  await shot('09b-mobile-home', true);
  const bar = await rail().evaluate(n => [...n.querySelectorAll('a, button')].filter(e => (e as HTMLElement).offsetParent !== null).map(e => e.getAttribute('aria-label') ?? e.textContent?.trim()));
  ok("telefon: pastda yettita tugma — Palantir, beshta xodim va «Ko'proq»", bar.length === 7 && bar.at(-1) === "Ko'proq" && !bar.includes('Miya'), JSON.stringify(bar));
  await rail().getByRole('button', { name: "Ko'proq" }).click();
  const menu = page.getByRole('menu', { name: "Ko'proq" });
  ok("«Ko'proq»: Direktor, Xodim qo'shish, Miya, Sozlamalar, Quloq va Chiqish", await visible(menu.getByRole('menuitem', { name: 'Sozlamalar' })) && await menu.getByRole('menuitem', { name: 'Miya' }).isVisible()
    && await menu.getByRole('menuitem', { name: 'Direktor' }).isVisible() && await menu.getByRole('menuitem', { name: "Xodim qo'shish" }).isVisible()
    && await menu.getByRole('menuitemcheckbox', { name: /Quloq/ }).isVisible() && await menu.getByRole('menuitem', { name: /Chiqish/ }).isVisible());
  await shot('09c-mobile-koproq');
  await menu.getByRole('menuitem', { name: 'Sozlamalar' }).click();
  ok("«Ko'proq» → Sozlamalar ochildi, menyu yopildi", await visible(page.getByRole('navigation', { name: 'Ulanishlar' })) && page.url().endsWith('#/sozlamalar') && await menu.count() === 0);
  // Panel Telegram ichida (Mini App) ham ochiladi — sozlamalarning asosiy va Telegram bo'limlari ham telefon enida sig'sin
  for (const p of ['ai', 'qabulxona', 'qabulxona/yozishmalar', 'yordamchi/stol', 'yordamchi/jurnal', 'kuzatuvchi', 'tahlilchi', 'marketolog', 'marketolog/postlar', 'marketolog/instagram', 'marketolog/natijalar', 'marketolog/ulash', 'marketolog/qoralamalar', 'marketolog/manbalar', 'marketolog/kanal', 'marketolog/kampaniyalar', 'marketolog/kabinet', 'xodimlar', 'miya/brend', 'sozlamalar/asosiy', 'sozlamalar/telegram', 'sozlamalar/telefon', 'miya']) {
    await go(p);
    await sleep(300);
    const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    // Sig'masa — qaysi element ekrandan chiqqani (eng ichkisi) aytiladi
    const wide = o > 0 ? await page.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > window.innerWidth + 1 && ![...e.children].some(c => c.getBoundingClientRect().right > window.innerWidth + 1)).slice(0, 3).map(e => `${e.tagName.toLowerCase()}.${String((e as HTMLElement).className).slice(0, 60)} «${(e.textContent ?? '').trim().slice(0, 30)}»`).join(' | ')) : '';
    ok(`telefon: ${p} — sig'adi`, o <= 0, `${o}px ${wide}`);
    if (p === 'yordamchi/jurnal') await shot('10-mobile-ishlar');
    if (p === 'qabulxona') await shot('13-mobile-qabulxona');
    if (p === 'sozlamalar/asosiy') await shot('14-mobile-sozlamalar');
    if (p === 'marketolog/postlar') await shot('15-mobile-postlar', true);
  }

  ok("brauzerda xato yo'q", errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) {
  console.error(e);
  results.push(false);
  await shot('xato').catch(() => {});
} finally {
  await browser.close();
  await stopProcess(server);
  tgServer.close();
  aiServer.close();
  sttServer.close();
  tgUserServer.close();
  igWebServer.close();
  crmServer.close();
  await sleep(300);
  try { rmSync(dataDir, { recursive: true, force: true }); } catch { /* Windows fayl band */ }
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} o'tdi · skrinshotlar: ${OUT}`);
if (passed !== results.length) { console.log(log.slice(-3000)); process.exit(1); }
process.exit(0);
