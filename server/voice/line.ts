/**
 * Telefon liniyasi (Asterisk, WSL'da) — panel sozlamalari: shahar raqami (Uztelecom SIP), kim javob beradi va administrator telefoni.
 *   Shahar raqami: egasi panelga kiritadi → tgvoice/asterisk/pjsip_shahar.conf (git'ga tushmaydi) → install.sh Asterisk'ka o'rnatadi.
 *   Kim javob beradi: Asterisk har qo'ng'iroqda /api/voice/route dan so'raydi (extensions.conf, [kiruvchi]) — «admin:20» (avval administrator
 *   telefoni 20 soniya, ko'tarmasa yoki band bo'lsa — AI) yoki «ai». Shuning uchun ish vaqti o'zgarsa Asterisk qayta yuklanmaydi.
 *   Administrator telefoni: Zoiper'da login «admin», paroli shu yerda yaratiladi (pjsip_admin.conf).
 * Parollar bazada shifrlangan (secret.ts); Asterisk'ning o'zi ochiq matn talab qiladi — fayllar faqat shu kompyuterda.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { join, resolve } from 'node:path';
import { connections, type BusinessRow } from '../db';
import { env } from '../env';
import { moduleAllowed } from '../hubAccess';
import { powerState, type PowerState } from '../power';
import { open, seal } from '../secret';

import { readInstallState, type InstallState } from './phoneInstall';
import { LINE_MODES, type LineMode, type LineRouting } from './route';
import { voiceAgentKey } from './serviceEnv';
import { contactState, confValue, registrationState, skylineTrunk, trunkConf, trunkReason, type LineTrunk, type TrunkAuth, type TrunkState } from './trunk';
import { ZADARMA_HOST, ZADARMA_PORT, zadarmaProblem, zadarmaSetup, type ZadarmaKeys } from './zadarma';

export { routeNow, transferNow, type LineMode, type LineRouting } from './route';
export type { LineTrunk, TrunkAuth } from './trunk';
/** Qo'lda kiritilgan operator: Uztelecom (login — raqamning o'zi), SkyLine (faqat raqam va parol) yoki boshqasi (Sarkor va h.k.) */
export type LineOperator = 'uztelecom' | 'skyline' | 'other';
/** zadarma — API kalitlari bilan o'zi sozlangan; manual — server/login/parol qo'lda kiritilgan (Uztelecom va boshqalar) */
export type LineProvider = 'zadarma' | 'manual';
export interface LineView {
  trunk: (LineTrunk & { auth: TrunkAuth; operator: LineOperator }) | null;
  provider: LineProvider | null;
  routing: LineRouting;
  /** Administrator telefoni uchun SIP akkaunt (Zoiper): server — shu kompyuterning ichki tarmoqdagi manzili */
  admin: { server: string; login: string; password: string | null };
  /** Telefondagi AI Gemini Live orqali gapiradi (tgvoice/sip_live.py): kalitsiz qo'ng'iroqqa AI javob bermaydi — administratorga o'tadi */
  geminiKey: boolean;
  /** Telefonda AI javobi tarifda yo'q (sotuvchi Hub'da o'chirgan) — qo'ng'iroqlarni administrator oladi, rejim nima bo'lishidan qat'i nazar */
  aiLocked: boolean;
  /** Shu kompyuterda telefon xizmatini (WSL + Asterisk) paneldan o'rnatsa bo'ladi — install/Telefon.cmd bor (C1: exe uni o'rnatmaydi) */
  installable: boolean;
  /** Oxirgi o'rnatish holati (phoneInstall.ts) — panelda «o'rnatilyapti», «qayta yoqish kerak» */
  install: Pick<InstallState, 'phase' | 'step' | 'note' | 'at'> | null;
  /** Asterisk holati: ishlayaptimi, shahar raqami ro'yxatdan o'tganmi, qaysi telefonlar ulangan */
  /** ai — AI ovoz xizmati qo'ng'iroq qabul qilyaptimi (null — tekshirilmadi); reason — raqam ulanmagan bo'lsa, nega (Asterisk jurnalidan) */
  status: { asterisk: boolean; trunk: TrunkState; phones: string[]; ai: boolean | null; note: string | null; reason?: string | null };
}

const KIND = 'sip_line';
const DIR = resolve('tgvoice', 'asterisk');
/** Asterisk shu kompyuterdagi WSL'da (klinika kompyuteri). ASTERISK_WSL=0 — o'chiq (sinov serverlari haqiqiy Asterisk'ka tegmasin) */
const ENABLED = process.platform === 'win32' && process.env.ASTERISK_WSL !== '0';
const WSL_TIMEOUT_MS = 60_000;
export const DEFAULT_ROUTING: LineRouting = { mode: 'ai', ring: 20, days: [1, 2, 3, 4, 5, 6], from: '09:00', to: '20:00' };

interface Secrets { password?: string; admin?: string; zadarma?: ZadarmaKeys }
const secretsOf = (bizId: string): Secrets => {
  const c = connections.get(bizId, KIND);
  if (!c?.secret) return {};
  try { return JSON.parse(open(c.secret)) as Secrets; } catch { return {}; }
};

export function lineRouting(bizId: string): LineRouting {
  const m = connections.get(bizId, KIND)?.meta ?? {};
  return {
    mode: (LINE_MODES as string[]).includes(m.mode ?? '') ? m.mode as LineMode : 'ai',
    ring: Number(m.ring) || DEFAULT_ROUTING.ring,
    days: m.days ? m.days.split(',').map(Number).filter(d => d >= 1 && d <= 7) : DEFAULT_ROUTING.days,
    from: m.from || DEFAULT_ROUTING.from,
    to: m.to || DEFAULT_ROUTING.to,
  };
}

/** Telefon xizmatining o'rnatgichi (install/Telefon.cmd — WSL, Ubuntu, Asterisk; qayta ishga tushirilsa bor narsani o'tkazib yuboradi) */
const TELEFON_CMD = resolve('install', 'Telefon.cmd');
export const canInstallPhone = (): boolean => ENABLED && existsSync(TELEFON_CMD);
/** O'rnatish oynasini shu kompyuter ekranida ochadi (administrator huquqi so'raladi; WSL birinchi marta bo'lsa — qayta yoqish) */
export function launchPhoneInstall(): void {
  spawn('cmd.exe', ['/d', '/c', `start "Palantir telefon" "${TELEFON_CMD}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
}

/** Telefonda AI qo'ng'iroq oladimi: «Faqat administrator» rejimida yoki tarifda telefon AI yo'q bo'lsa — yo'q (AI administrator jamoadan chiqmaydi — B1) */
export const phoneAiOn = (bizId: string): boolean => moduleAllowed('telefon') && lineRouting(bizId).mode !== 'human';

/** Shu kompyuterning ichki tarmoqdagi IPv4 manzili (Zoiper shu manzilga ulanadi) */
function lanIp(): string {
  for (const list of Object.values(networkInterfaces())) {
    for (const n of list ?? []) if (n.family === 'IPv4' && !n.internal && /^(192\.168|10\.|172\.(1[6-9]|2\d|3[01]))/.test(n.address)) return n.address;
  }
  return '127.0.0.1';
}

/**
 * Asterisk turgan WSL distributivi (WSL_DISTRO yoki «Palantir»). Dastur avval Cerebro deb atalgan (eski nom): o'sha nomli
 * distributiv bo'lsa — o'sha (install/telefon.ps1 ham ikkinchisini o'rnatmaydi)
 */
let distro: Promise<string> | null = null;
const wslDistro = (): Promise<string> => distro ??= process.env.WSL_DISTRO ? Promise.resolve(process.env.WSL_DISTRO) : new Promise(ok => {
  execFile('wsl', ['-l', '-q'], { timeout: WSL_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' }, (_e, out) => {
    const have = String(out ?? '').replace(/\0/g, '').split(/\r?\n/).map(s => s.trim());
    ok(!have.includes('Palantir') && have.includes('Cerebro') ? 'Cerebro' : 'Palantir'); // eski nom
  });
});

/** WSL ichida buyruq (Asterisk). WSL yoki distributiv yo'q bo'lsa — xato */
async function wsl(args: string[]): Promise<string> {
  const name = await wslDistro();
  return new Promise((ok, fail) => {
    execFile('wsl', ['-d', name, '-u', 'root', '--', ...args], { timeout: WSL_TIMEOUT_MS, windowsHide: true, encoding: 'utf8' }, (e, out, err) => {
      if (e) fail(new Error((String(err || '').trim().split(/\r?\n/).at(-1) || e.message).slice(0, 200)));
      else ok(String(out).replace(/\0/g, ''));
    });
  });
}
const asterisk = (cmd: string) => wsl(['asterisk', '-rx', cmd]);
/** D:\Projects\palantir → /mnt/d/Projects/palantir */
const wslPath = (p: string) => p.replace(/^([A-Za-z]):/, (_, d: string) => `/mnt/${d.toLowerCase()}`).replace(/\\/g, '/');

/** AI ovoz xizmati (tgvoice/sip_live.py) shu kompyuterda qo'ng'iroq qabul qilyaptimi — Asterisk unga ulanadigan port ochiqmi */
const aiPort = () => Number(process.env.SIP_BRIDGE_PORT) || 9092;
export const aiListening = () => new Promise<boolean>(ok => {
  const s = connect({ host: '127.0.0.1', port: aiPort(), timeout: 1500 }, () => { s.destroy(); ok(true); });
  s.on('error', () => ok(false));
  s.on('timeout', () => { s.destroy(); ok(false); });
});
/** Telefon liniyasi shu kompyuterda sozlanganmi — nazoratchi (scripts/supervise.mjs) sip_live.py ni yoqadigan shart bilan bir xil */
export const phoneConfigured = (): boolean => !!(process.env.SIP_OWNER_PASSWORD && process.env.TG_CALL_PYTHON);

/** Asterisk jurnalining oxiri — ro'yxatdan o'tish xabarlari (raqam nega ulanmagani). Jurnal fayli nomi versiyaga qarab har xil */
const registrationLog = () => wsl(['sh', '-c', "cat /var/log/asterisk/messages /var/log/asterisk/messages.log 2>/dev/null | grep -i 'registration' | tail -n 20"]).catch(() => '');

export async function lineStatus(auth: TrunkAuth = 'password'): Promise<LineView['status']> {
  if (!ENABLED) return { asterisk: false, trunk: 'unknown', phones: [], ai: null, note: "Telefon liniyasi faqat klinika kompyuterida (Windows + WSL) ishlaydi" };
  const ai = await aiListening();
  try {
    const contacts = await asterisk('pjsip show contacts');
    const trunk = auth === 'ip' ? contactState(contacts) : registrationState(await asterisk('pjsip show registrations'));
    const phones = [...new Set([...contacts.matchAll(/Contact:\s+(egasi|admin)\//g)].map(m => m[1]))];
    const reason = trunk === 'failed' ? trunkReason(trunk, auth, await registrationLog()) : null;
    return { asterisk: true, trunk, phones, ai, note: null, reason };
  } catch (e) {
    return { asterisk: false, trunk: 'unknown', phones: [], ai, note: `Asterisk javob bermadi: ${(e as Error).message}` };
  }
}

/**
 * AI chiquvchi qo'ng'iroq (outcalls.ts): shahar raqamidan (trunk «shahar») terish; javob berilsa — [chiquvchi] kontekstida AI'ga
 * (extensions.conf: kod — topshiriq raqami). dial — 998XXXXXXXXX (SkyLine'da shu ko'rinish; jonli liniyada hali sinalmagan)
 */
export async function dialOut(biz: BusinessRow, dial: string, code: string): Promise<void> {
  if (!/^\d{9,15}$/.test(dial) || !/^\d{6,16}$/.test(code)) throw new Error("raqam yoki topshiriq kodi noto'g'ri");
  if (!ENABLED) throw new Error('telefon liniyasi faqat klinika kompyuterida (Windows + WSL) ishlaydi');
  const a = connections.get(biz.id, KIND)?.account;
  if (!a?.host) throw new Error("shahar raqami ulanmagan — Sozlamalar → Telefon liniyasi");
  const s = await lineStatus(authOf(a));
  const problem = lineProblemOf(s);
  if (problem) throw new Error(problem);
  const out = await asterisk(`channel originate PJSIP/${dial}@shahar extension ${code}@chiquvchi`);
  if (/error|unable|no such|failed/i.test(out)) throw new Error(out.trim().slice(0, 160));
}

/** Liniya holatidan egasiga aytiladigan muammo (raqam kiritilgan bo'lsa); hammasi joyida — null */
export function lineProblemOf(s: LineView['status']): string | null {
  if (!s.asterisk) return "telefon xizmati (Asterisk) javob bermayapti — mijozlar qo'ng'iroqlari qabul qilinmayapti. Kompyuterni qayta yoqing";
  if (s.ai === false) return "AI ovoz xizmati ishlamayapti — qo'ng'iroqlarga AI javob bermayapti, ular administrator telefoniga o'tyapti (ko'tarilmasa — «qayta qo'ng'iroq qiling» so'rovi). Kompyuterni qayta yoqing; davom etsa o'rnatuvchiga ayting";
  if (s.trunk === 'failed') return s.reason ? `raqam ulanmadi: ${s.reason}` : "raqam ulanmadi — internetni tekshiring; davom etsa Sozlamalar → Telefon liniyasi → Qayta ulash";
  if (s.trunk === 'none') return "raqam telefon xizmatiga o'rnatilmagan — Sozlamalar → Telefon liniyasi → Qayta ulash";
  return null;
}

const authOf = (a: Record<string, string>): TrunkAuth => a.auth === 'ip' ? 'ip' : 'password';
const operatorOf = (a: Record<string, string>): LineOperator => a.operator === 'uztelecom' || a.operator === 'skyline' ? a.operator : 'other';

export const ASLEEP = "kompyuter uyqu rejimiga o'tgan — u uyg'onguncha qo'ng'iroqlar qabul qilinmaydi. "
  + "Telefon liniyasi turgan kompyuter uxlamasligi kerak: Windows Sozlamalari → Quvvat (Power) → uyqu «Hech qachon» — tokdan ham, batareyadan ham";

/**
 * Uyg'ongandan keyin shuncha vaqt liniya muammosi aytilmaydi: WSL qaytib turadi, operator bilan eski TLS/TCP ulanish o'lik qolgan bo'ladi
 * va raqam qayta ro'yxatdan o'tguncha vaqt ketadi (2026-12-19: 8:37 uyg'ondi → 8:52 Zadarma qayta ulandi; egasi «raqam ulanmadi →
 * yana ishlayapti» xabarlarini oldi). Undan keyin ham davom etsa — odatdagidek aytiladi
 */
export const WAKE_GRACE_MS = 20 * 60_000;

/** Topilgan liniya muammosi uyqu hisobga olinganda: uxlayapti — uyqu sababi; endigina uyg'ongan — hali muammo emas */
export function afterSleep(found: string, power: PowerState, now: number): string | null {
  if (power.asleep) return ASLEEP;
  return power.wokeAt !== null && now - power.wokeAt >= 0 && now - power.wokeAt < WAKE_GRACE_MS ? null : found;
}

export const GEMINI_MISSING ="Gemini kaliti kiritilmagan — telefonda AI javob bermaydi, qo'ng'iroqlar administratorga o'tadi. Kalitni o'rnatuvchi kiritadi (ulash ustasi → «Kalitlar»)";

const ZADARMA_CHECK_MS = Number(process.env.ZADARMA_CHECK_MS) || 3_600_000;
const zadarmaSeen = new Map<string, { at: number; problem: string | null }>();

/**
 * Kanallar nazorati uchun (server/monitor.ts): liniya va Zadarma hisobi. Faqat raqam kiritilgan klinika kompyuterida tekshiriladi;
 * Zadarma'ga soatiga bir marta so'raladi (Zadarma javob bermasa — avvalgi holat qoladi, bir lahzalik xato egasini bezovta qilmaydi)
 */
export async function lineChecks(bizId: string, now = Date.now()): Promise<{ key: string; label: string; problem: string | null }[]> {
  const a = connections.get(bizId, KIND)?.account;
  if (!ENABLED || !a?.host) return [];
  // Ovozli agent kaliti yangilangan (yoki o'rnatishda .env da yo'q edi), yangilanish yangi sozlama olib keldi yoki zaxiradan tiklangan
  // kompyuterda raqam fayllari yo'q (H5) — Asterisk'ka yetkaziladi
  const restored = restoreLineConf(bizId, a);
  if (writePalantirConf() || restored || shippedDue(now)) await applyLine().catch(e => console.error('[telefon] kalit Asterisk\'ka yozilmadi:', (e as Error).message));
  // Kalitsiz AI ovoz xizmati ham «to'xtagan» ko'rinadi — egasiga asl sababi aytiladi.
  // Kompyuter uxlab qolgan bo'lsa — «qayta yoqing» emas, asl sababi: uyqu (WSL to'xtagan, server/power.ts)
  const found = env.geminiKey ? lineProblemOf(await lineStatus(authOf(a))) : GEMINI_MISSING;
  const problem = found && found !== GEMINI_MISSING ? afterSleep(found, await powerState(), now) : found;
  const out = [{ key: 'phone_line', label: 'Telefon liniyasi', problem }];
  const keys = zadarmaKeysOf(bizId);
  if (a.provider === 'zadarma' && keys && a.number) {
    const seen = zadarmaSeen.get(bizId);
    if (!seen || now - seen.at >= ZADARMA_CHECK_MS) {
      try { zadarmaSeen.set(bizId, { at: now, problem: await zadarmaProblem(keys, a.number, now) }); } catch { /* Zadarma javob bermadi — keyingi soatda */ }
    }
    out.push({ key: 'zadarma', label: 'Zadarma hisobi', problem: zadarmaSeen.get(bizId)?.problem ?? null });
  }
  return out;
}

export async function lineView(biz: BusinessRow, withStatus = true): Promise<LineView> {
  const c = connections.get(biz.id, KIND);
  const a = c?.account ?? {};
  const s = secretsOf(biz.id);
  return {
    trunk: a.host ? { host: a.host, port: Number(a.port) || 5060, login: a.login ?? '', number: a.number ?? '', auth: authOf(a), operator: operatorOf(a) } : null,
    // sip.zadarma.com — har doim Zadarma, «Boshqa operator» shaklida qo'lda kiritilgan bo'lsa ham (o'sha shakl Uztelecom, Sarkor
    // va boshqalar uchun; aks holda u Zadarma ma'lumoti bilan to'lib ochiladi)
    provider: a.host ? (a.provider === 'zadarma' || a.host.trim().toLowerCase() === ZADARMA_HOST ? 'zadarma' : 'manual') : null,
    routing: lineRouting(biz.id),
    admin: { server: lanIp(), login: 'admin', password: s.admin ?? null },
    geminiKey: !!env.geminiKey,
    aiLocked: !moduleAllowed('telefon'),
    installable: canInstallPhone(),
    install: (s => (s ? { phase: s.phase, step: s.step, note: s.note, at: s.at } : null))(readInstallState()),
    status: withStatus ? await lineStatus(authOf(a)) : { asterisk: false, trunk: 'unknown', phones: [], ai: null, note: null },
  };
}

function writeTrunkConf(t: LineTrunk, password: string | null): void {
  if (ENABLED) writeFileSync(join(DIR, 'pjsip_shahar.conf'), trunkConf(t, password), { mode: 0o600 });
}

const writeAdminConf = (password: string) => ENABLED &&
  writeFileSync(join(DIR, 'pjsip_admin.conf'), `[admin]\ntype=auth\nauth_type=userpass\nusername=admin\npassword=${confValue(password)}\n`, { mode: 0o600 });

/**
 * Asterisk «kim javob beradi» deb Palantir'dan so'raydigan manzil va kalit. Kalitni panel o'zi yaratadi (ovoz.env) — .env da bo'lmasa
 * ham Asterisk'ka yetib boradi; aks holda u 401 olib, «avval administrator» rejimini jimgina tashlab, doim AI'ga beradi
 */
function writePalantirConf(): boolean {
  if (!ENABLED) return false;
  const file = join(DIR, 'extensions_palantir.conf');
  const text = `[globals]\nPALANTIR_URL=http://127.0.0.1:${Number(process.env.PORT) || 3200}\nPALANTIR_KEY=${confValue(voiceAgentKey() ?? '')}\n`;
  if (existsSync(file) && readFileSync(file, 'utf8') === text) return false;
  writeFileSync(file, text, { mode: 0o600 });
  return true;
}

/** Dastur bilan keladigan sozlamalar: yangilanishda o'zgarsa — Asterisk'ka qayta o'rnatiladi */
const SHIPPED = ['extensions.conf', 'pjsip.conf', 'rtp.conf', 'modules.conf', 'install.sh', 'sounds/uzr.wav'];
const APPLIED = join(DIR, '.ornatilgan');
const shippedHash = () => createHash('sha256').update(SHIPPED.map(f => existsSync(join(DIR, f)) ? readFileSync(join(DIR, f)) : '').join('\0')).digest('hex');

/**
 * Yangilanish yangi qo'ng'iroq yo'llarini olib keldi (masalan, AI ishlamasa administratorga o'tkazish), lekin Asterisk'da hali
 * eskisi — egasi panelda hech narsa bosmasa ham o'rnatilsin
 */
const shippedChanged = () => !existsSync(APPLIED) || readFileSync(APPLIED, 'utf8') !== shippedHash();
/** O'rnatib bo'lmasa (WSL o'chiq, .env da parol yo'q) — har tekshiruvda emas, soatda bir urinadi */
const SHIPPED_RETRY_MS = 3_600_000;
let shippedTriedAt = 0;
function shippedDue(now: number): boolean {
  if (now - shippedTriedAt < SHIPPED_RETRY_MS || !shippedChanged()) return false;
  shippedTriedAt = now;
  return true;
}

/**
 * Raqam va administrator telefoni sozlamasi bazada (shifrlangan, zaxiraga kiradi), Asterisk fayllari esa faqat saqlashda yozilardi:
 * zaxiradan tiklangan yoki qayta o'rnatilgan kompyuterda fayl yo'q — qo'ng'iroq ketmasdi (H5). Fayl yo'q bo'lsa — bazadan qayta yoziladi.
 * Qaytadi: biror fayl yozildimi (Asterisk qayta yuklanishi kerak)
 */
function restoreLineConf(bizId: string, a: Record<string, string>): boolean {
  if (!ENABLED) return false;
  const s = secretsOf(bizId);
  let wrote = false;
  const ip = authOf(a) === 'ip';
  if ((s.password || ip) && a.host && a.login && !existsSync(join(DIR, 'pjsip_shahar.conf'))) {
    writeTrunkConf({ host: a.host, port: Number(a.port) || 5060, login: a.login, number: a.number ?? '' }, ip ? null : s.password ?? null);
    wrote = true;
  }
  if (s.admin && !existsSync(join(DIR, 'pjsip_admin.conf'))) {
    writeAdminConf(s.admin);
    wrote = true;
  }
  return wrote;
}

/** Fayllar Asterisk'ka o'rnatiladi (qo'ng'iroqlarni uzmasdan qayta yuklanadi) */
export async function applyLine(): Promise<void> {
  if (!ENABLED || !existsSync(join(DIR, 'install.sh'))) throw new Error("Telefon liniyasi faqat klinika kompyuterida (Windows + WSL) sozlanadi");
  writePalantirConf();
  await wsl(['bash', wslPath(join(DIR, 'install.sh')), 'reload']);
  writeFileSync(APPLIED, shippedHash());
}

/**
 * Qo'lda kiritilgan operator. auth «ip» — parolsiz (operator klinikaning IP manzilini biladi): saqlangan parol o'chiriladi, Asterisk
 * ro'yxatdan o'tmaydi. Bo'sh parol — eskisi qoladi
 */
export function saveTrunk(biz: BusinessRow, given: LineTrunk, password: string | null, givenAuth: TrunkAuth = 'password', operator: LineOperator = 'other'): void {
  // SkyLine: server va port dasturda — klinika raqam va parolni kiritadi (login — raqamning o'zi, SkyLine alohida bergan bo'lsa — o'sha);
  // parolsiz rejimi yo'q
  const t = operator === 'skyline' ? skylineTrunk(given.number, given.login) : given;
  const auth: TrunkAuth = operator === 'skyline' ? 'password' : givenAuth;
  const cur = connections.get(biz.id, KIND);
  const s = secretsOf(biz.id);
  const pass = auth === 'ip' ? null : password ?? s.password ?? null;
  if (auth === 'password' && !pass) throw new Error('Parol kerak');
  // Qo'lda kiritildi — Zadarma kalitlari (bo'lsa) endi bu liniyaga tegishli emas
  const rest: Secrets = { admin: s.admin };
  const account = { host: t.host, port: String(t.port), login: t.login, number: t.number, provider: 'manual', auth, operator };
  connections.save(biz.id, KIND, seal(JSON.stringify(pass ? { ...rest, password: pass } : rest)), account, cur?.meta ?? {});
  writeTrunkConf(t, pass);
}

/** Asterisk'dagi shahar raqami sozlamasi o'rniga — bo'sh (install.sh uni o'rnatadi va eski ro'yxatdan o'tish to'xtaydi) */
export const NO_TRUNK_CONF = "; Shahar raqami uzilgan (panel → Sozlamalar → Telefon liniyasi → «Raqamni uzish»)\n";

/**
 * «Raqamni uzish»: shahar raqami liniyadan olinadi — Asterisk operatorga ulanmaydi, nazorat «raqam ulanmadi» demaydi. Administrator
 * telefoni (paroli) va kim javob berishi qoladi: raqam qayta kiritilsa avvalgidek ishlaydi. Ilgari raqamni olib tashlashning yo'li
 * yo'q edi — sinovda kiritilib unutilgan raqam egasini har uxlab-uyg'onishda bezovta qildi (2026-12-19)
 */
export function removeTrunk(biz: BusinessRow): void {
  const cur = connections.get(biz.id, KIND);
  if (!cur?.account.host) throw new Error('Raqam ulanmagan');
  const { admin } = secretsOf(biz.id);
  connections.save(biz.id, KIND, seal(JSON.stringify(admin ? { admin } : {})), {}, cur.meta);
  if (ENABLED) writeFileSync(join(DIR, 'pjsip_shahar.conf'), NO_TRUNK_CONF, { mode: 0o600 });
}

/**
 * «Tekshirish»: Asterisk hozir operatorga qayta murojaat qiladi (ro'yxatdan o'tish yoki «tirikmisan»), bir necha soniya kutib holatni
 * va sababini qaytaradi. Natija server jurnaliga ham yoziladi — diagnostika o'rnatuvchiga yetadi
 */
const CHECK_WAIT_MS = Number(process.env.LINE_CHECK_WAIT_MS) || 6000;
export async function checkLine(biz: BusinessRow): Promise<LineView> {
  const a = connections.get(biz.id, KIND)?.account ?? {};
  if (ENABLED && a.host) {
    await asterisk(authOf(a) === 'ip' ? 'pjsip qualify shahar' : 'pjsip send register shahar').catch(() => '');
    await new Promise(r => setTimeout(r, CHECK_WAIT_MS));
  }
  const view = await lineView(biz);
  const st = view.status;
  console.log(`[telefon] tekshiruv: Asterisk ${st.asterisk ? 'ishlayapti' : 'javob bermadi'}, raqam — ${st.trunk}${st.reason ? ` (${st.reason})` : ''}${st.note ? `; ${st.note}` : ''}`);
  if (ENABLED && st.trunk === 'failed') console.log(`[telefon] Asterisk jurnali:\n${(await registrationLog()).trim()}`);
  return view;
}

/** Zadarma kalitlari (balansni kuzatish uchun ham kerak) */
export const zadarmaKeysOf = (bizId: string): ZadarmaKeys | null => secretsOf(bizId).zadarma ?? null;

/**
 * Zadarma: kalitlar bilan raqam, alohida SIP va yo'naltirish o'zi sozlanadi, keyin Asterisk'ka yoziladi.
 * Avval ochilgan SIP qayta ishlatiladi (qayta bosilsa Zadarma'da SIP'lar ko'payib ketmaydi)
 */
export async function connectZadarma(biz: BusinessRow, keys: ZadarmaKeys, number?: string | null) {
  const cur = connections.get(biz.id, KIND);
  const known = cur?.account?.provider === 'zadarma' ? cur.account.login ?? null : null;
  const z = await zadarmaSetup(keys, { number, knownSip: known });
  const trunk: LineTrunk = { host: ZADARMA_HOST, port: ZADARMA_PORT, login: z.sipId, number: z.number };
  const s = secretsOf(biz.id);
  connections.save(biz.id, KIND, seal(JSON.stringify({ ...s, password: z.password, zadarma: keys })),
    { host: trunk.host, port: String(trunk.port), login: trunk.login, number: trunk.number, provider: 'zadarma' }, cur?.meta ?? {});
  writeTrunkConf(trunk, z.password);
  return z;
}

export function saveRouting(biz: BusinessRow, r: LineRouting): void {
  const meta = { mode: r.mode, ring: String(r.ring), days: r.days.join(','), from: r.from, to: r.to };
  const cur = connections.get(biz.id, KIND);
  if (cur) connections.setMeta(biz.id, KIND, { ...cur.meta, ...meta });
  else connections.save(biz.id, KIND, seal('{}'), {}, meta);
}

/** Administrator telefoni uchun yangi parol (eskisi bilan ulangan telefon uziladi) */
export function newAdminPassword(biz: BusinessRow): string {
  const password = randomBytes(9).toString('base64url');
  const cur = connections.get(biz.id, KIND);
  const s = secretsOf(biz.id);
  connections.save(biz.id, KIND, seal(JSON.stringify({ ...s, admin: password })), cur?.account ?? {}, cur?.meta ?? {});
  writeAdminConf(password);
  return password;
}
