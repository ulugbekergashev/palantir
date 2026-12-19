/**
 * Kanallar nazorati: har daqiqada har bir biznesning ulanishlari tekshiriladi — kompyuter diski, DentaCRM (bitta yengil so'rov bilan), rasmiy Instagram
 * va Palantir Hub, MicroSIP, telefon liniyasi va Zadarma hisobi, IP kameralar. Muammo GRACE dan uzoq davom etsa — egasiga bir marta xabar; tiklansa — o'sha xabar «tiklandi» bo'lib o'zgaradi (yangi xabar yo'q).
 * Bir lahzalik uzilish bezovta qilmaydi. Brauzerdagi Instagram va shaxsiy Telegram o'zlari xabar beradi — bu yerda takrorlanmaydi.
 */
import { iso, stamp } from '../src/lib/week';
import { businesses, cameras, connections, sql, type BusinessRow } from './db';
import { aiProblem } from './claude';
import { crmConnected, crmStatus, withCrm } from './crm/index';
import { diskState, type DiskState } from './disk';
import { env } from './env';
import { editOwner, notifyOwner } from './inbox/core';
import { hubProblem } from './inbox/instagramApi';
import { adsTokenProblem } from './ads/hubConnect';
import { phoneProblem } from './phone/index';
import { voiceAiProblem } from './voice/health';
import { lineChecks } from './voice/line';
import { isNight, type DayHours } from './requests/timing';

sql.exec(`CREATE TABLE IF NOT EXISTS channel_health (
  business_id TEXT NOT NULL, key TEXT NOT NULL, label TEXT NOT NULL, problem TEXT NOT NULL, since TEXT NOT NULL, notified_at TEXT,
  PRIMARY KEY (business_id, key)
)`);
// Egasiga ketgan ogohlantirish xabari: tiklanganda yangi «✅ yana ishlayapti» yuborilmaydi — o'sha xabar «tiklandi» bo'lib o'zgaradi.
// severity — egasiga aytilgan paytdagi og'irlik: muammo og'irlashsa (disk deyarli to'ldi) yana bir marta aytiladi
sql.ensureColumns('channel_health', { message_id: 'INTEGER', severity: 'INTEGER' });

// Egasiga oxirgi marta nima aytilgani — muammo tiklanib, holati o'chirilgandan keyin ham eslab qolinadi (takrorni sekinlatish uchun)
sql.exec(`CREATE TABLE IF NOT EXISTS channel_notice (
  business_id TEXT NOT NULL, key TEXT NOT NULL, problem TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (business_id, key)
)`);

const TICK_MS = Number(process.env.MONITOR_MS) || 60_000;
/** Muammo shuncha davom etsa — egasiga aytiladi */
const GRACE_MS = Number(process.env.MONITOR_GRACE_MS) || 5 * 60_000;
/**
 * Xuddi shu muammo shu vaqt ichida allaqachon aytilgan bo'lsa — qaytgani REPEAT_GRACE davom etsagina yana aytiladi. Noutbuk har uxlaganda
 * yoki internet uzilib-ulanganda egasi kuniga o'n marta «uzildi → yana ishlayapti» olardi (2026-12-05); uzoq uzilish baribir aytiladi
 */
const REPEAT_WINDOW_MS = 24 * 3_600_000;
const REPEAT_GRACE_MS = 2 * 3_600_000;
/** IP kameradan shuncha vaqt kadr kelmasa — uzilgan */
const CAMERA_SILENT_MS = 5 * 60_000;
const CRM_PROBE_MS = 8_000;

interface Check { key: string; label: string; problem: string | null; /** 1 — xavfli (oddiy ogohlantirishdan keyin yana aytiladi) */ severity?: number }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Biznesning hozirgi holati (har kanal: muammo yoki null) */
async function checks(biz: BusinessRow, now: number, disk: DiskState): Promise<Check[]> {
  // AI (Claude) — bemorlarga javob beradigan miya: obuna, kalit yoki chegara ishlamay qolsa egasi bir marta biladi, Hub ham ko'radi
  const out: Check[] = [{ key: 'disk', label: 'Kompyuter diski', problem: disk.problem, severity: disk.severe ? 1 : 0 }, { key: 'ai', label: 'Claude (AI)', problem: aiProblem(biz.id) }];
  if (crmConnected(biz.id)) {
    // Yengil so'rov: bugungi qabullar (kesh yo'q) — CRM javob bermasa yoki kirishni rad etsa, withCrm muammoni belgilaydi
    await Promise.race([withCrm(biz.id, crm => crm.appointments(iso(new Date(now)))).catch(() => null), new Promise(r => setTimeout(r, CRM_PROBE_MS).unref())]);
    out.push({ key: 'crm', label: 'DentaCRM', problem: crmStatus(biz.id).problem });
  }
  const ig = connections.get(biz.id, 'instagram_api');
  if (ig) out.push({ key: 'instagram_api', label: 'Instagram (rasmiy)', problem: hubProblem(now) ?? ig.meta.problem ?? null });
  // Reklama kabineti: Facebook orqali ulangan token 60 kunda tugaydi — 5 kun qolganda egasi qayta kiradi
  if (connections.get(biz.id, 'meta_ads')) out.push({ key: 'meta_ads', label: 'Reklama kabineti (Meta)', problem: adsTokenProblem(biz.id, now) });
  out.push({ key: 'phone', label: 'Telefon (MicroSIP)', problem: phoneProblem(biz.id) });
  // Telefon AI va panel ovozi (Gemini Live): oxirgi ulanish yiqilgan bo'lsa (voice/health.ts) — bitta kompyuter, har biznesda ko'rinadi
  out.push({ key: 'voice_ai', label: 'Ovozli AI (Gemini)', problem: voiceAiProblem(now) });
  // Telefon liniyasi (Asterisk + raqam) va Zadarma hisobi: uzilsa yoki to'lov yaqinlashib balans yetmasa
  out.push(...await lineChecks(biz.id, now).catch(() => []));
  for (const cam of cameras.list(biz.id)) {
    if (!cam.ip) continue;
    const silent = !cam.lastSeenAt || now - Date.parse(cam.lastSeenAt) > CAMERA_SILENT_MS;
    out.push({ key: `camera:${cam.id}`, label: `Kamera «${cam.name}»`, problem: silent ? `kadr kelmayapti (${cam.ip}) — tok, tarmoq yoki kamera manzilini tekshiring` : null });
  }
  return out;
}

interface State { key: string; label: string; problem: string; since: string; notifiedAt: string | null; messageId: number | null; severity: number }

/**
 * Egasiga aytish vaqti keldimi: muammo kutish vaqtidan (GRACE) uzoq davom etgan, hali aytilmagan va hozir kunduz (REQUEST_HOURS —
 * so'rovlar eslatmasi bilan bir xil). Tunda aytilmaydi (tunda o'chiriladigan kamera har kecha bezovta qilmasin): ertalab ham davom
 * etsa — o'shanda; tun bo'yi tiklangan bo'lsa — umuman aytilmaydi. Panel va Hub tunda ham ko'radi (channel_health).
 * last — shu kanal bo'yicha egasiga oxirgi aytilgan muammo: xuddi shu matn REPEAT_WINDOW ichida aytilgan bo'lsa, kutish REPEAT_GRACE ga cho'ziladi
 */
export function notifyDue(s: { since: string; notifiedAt: string | null; problem?: string }, now: number, hours: DayHours = env.requestHours,
  last: { problem: string; at: string } | null = null): boolean {
  const repeat = !!last && last.problem === s.problem && now - Date.parse(last.at) < REPEAT_WINDOW_MS;
  return !s.notifiedAt && now - Date.parse(s.since) >= (repeat ? REPEAT_GRACE_MS : GRACE_MS) && !isNight(new Date(now), hours);
}
/**
 * Aytilgan muammo og'irlashdi (masalan, disk «2 GB qoldi» → «atigi 280 MB»): yana bir marta aytiladi, kunduzi. Bir daraja — bir xabar:
 * chegara atrofida tebransa ham qayta-qayta kelmaydi (og'irlik aytilgan paytdagisi bilan solishtiriladi)
 */
export const escalateDue = (s: { notifiedAt: string | null; severity: number }, severity: number, now: number, hours: DayHours = env.requestHours) =>
  !!s.notifiedAt && severity > s.severity && !isNight(new Date(now), hours);
const warningHtml = (label: string, problem: string) => `⚠️ <b>${esc(label)}</b>: ${esc(problem)}\n<i>Panel → Ulanishlar. Tiklanganda shu xabarda aytaman.</i>`;
/**
 * Tiklanganda ogohlantirish xabari shunday o'zgaradi: bitta voqea — bitta xabar. Ilgari «⚠️ uzildi» va «✅ yana ishlayapti» ikki alohida
 * xabar edi; noutbuk uxlab-uyg'onganda ertalab to'rttasi ketma-ket kelardi (2026-12-19, egasi bezor bo'ldi)
 */
export const recoveredHtml = (label: string, problem: string, now: number) =>
  `✅ <b>${esc(label)}</b> — ${stamp(new Date(now)).slice(11)} da tiklandi.\n<s>${esc(problem)}</s>`;

const lastNotice = (bizId: string, key: string) => sql.one('SELECT problem, at FROM channel_notice WHERE business_id = ? AND key = ?',
  r => ({ problem: String(r.problem), at: String(r.at) }), bizId, key);
const stateOf = (bizId: string) => sql.many('SELECT * FROM channel_health WHERE business_id = ?',
  (r): State => ({ key: String(r.key), label: String(r.label), problem: String(r.problem), since: String(r.since), notifiedAt: sql.str(r.notified_at), messageId: sql.num(r.message_id), severity: sql.num(r.severity) ?? 0 }), bizId);

export async function monitorOnce(now = Date.now()): Promise<void> {
  // Bitta kompyuter — bitta disk: har tekshiruvda bir marta o'lchanadi, har biznes egasiga o'z kanallari qatorida aytiladi
  const disk = diskState(env.dataDir, env.diskMinFreeMb, env.diskCriticalMb);
  for (const biz of businesses.all()) {
    // Telegram'i ulanmagan biznes ham tekshiriladi: muammo panelda va Hub'da ko'rinadi (heartbeat.ts), egasi ulanganda unga aytiladi
    if (!biz.active) continue;
    const prev = new Map(stateOf(biz.id).map(s => [s.key, s]));
    for (const c of await checks(biz, now, disk)) {
      const was = prev.get(c.key);
      prev.delete(c.key);
      if (!c.problem) {
        if (!was) continue;
        sql.run('DELETE FROM channel_health WHERE business_id = ? AND key = ?', biz.id, c.key);
        if (was.notifiedAt) await recovered(biz, was, now);
        continue;
      }
      if (!was) {
        sql.run('INSERT INTO channel_health (business_id, key, label, problem, since) VALUES (?, ?, ?, ?, ?)', biz.id, c.key, c.label, c.problem, new Date(now).toISOString());
        continue;
      }
      // Takror hozirgi matn bo'yicha solishtiriladi (masalan, «javob bermayapti» → «uyquda»)
      const severity = c.severity ?? 0;
      if (notifyDue({ ...was, problem: c.problem }, now, env.requestHours, lastNotice(biz.id, c.key) ?? null) || escalateDue(was, severity, now)) {
        const sent = await notifyOwner(biz, warningHtml(c.label, c.problem)).catch(() => null);
        if (sent !== null) {
          const at = new Date(now).toISOString();
          sql.run('UPDATE channel_health SET notified_at = ?, problem = ?, message_id = ?, severity = ? WHERE business_id = ? AND key = ?', at, c.problem, sent, severity, biz.id, c.key);
          sql.run('INSERT INTO channel_notice (business_id, key, problem, at) VALUES (?, ?, ?, ?) ON CONFLICT (business_id, key) DO UPDATE SET problem = excluded.problem, at = excluded.at',
            biz.id, c.key, c.problem, at);
          continue;
        }
      }
      // Panel va Hub hozirgi holatni ko'rsin («2007 MB qoldi» bir hafta turib qolmasin)
      if (c.problem !== was.problem) sql.run('UPDATE channel_health SET problem = ? WHERE business_id = ? AND key = ?', c.problem, biz.id, c.key);
    }
    // Endi tekshirilmaydigan kanallar (uzilgan, kamera o'chirilgan) — holati tashlanadi
    for (const gone of prev.values()) sql.run('DELETE FROM channel_health WHERE business_id = ? AND key = ?', biz.id, gone.key);
  }
}

/** Tiklandi: egasiga ketgan ogohlantirish xabari o'zgaradi; xabari yo'q (eski yozuv) yoki o'zgartirib bo'lmasa — yangi qisqa xabar */
async function recovered(biz: BusinessRow, was: State, now: number): Promise<void> {
  const html = recoveredHtml(was.label, was.problem, now);
  if (was.messageId) {
    const edited = await editOwner(biz, was.messageId, html).then(() => true, () => false);
    if (edited) return;
  }
  await notifyOwner(biz, html).catch(() => null);
}

/** Ochiq muammolar (panel uchun): qaysi kanal, nima, qachondan beri */
export const openProblems = (bizId: string) => stateOf(bizId).map(s => ({ key: s.key, label: s.label, problem: s.problem, since: s.since }));

export function startMonitor(): () => void {
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    monitorOnce().catch(e => console.error('[nazorat]', (e as Error).message)).finally(() => { busy = false; });
  };
  const timer = setInterval(tick, TICK_MS);
  timer.unref();
  return () => clearInterval(timer);
}
