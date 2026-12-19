/**
 * Windows uyqu rejimi: kompyuter hozir uxlayaptimi. Uxlaganda WSL (Asterisk) to'xtab turadi — telefon liniyasi «javob bermayapti» ko'rinadi,
 * lekin sababi buzilish emas, uyqu (2026-12-05: egasining noutbukida kuniga 4 marta «Asterisk javob bermayapti → yana ishlayapti»).
 * Zamonaviy noutbuklar ekran o'chganda Modern Standby'ga o'tadi: Palantir serveri ishlab, Telegram'ga yozib turadi, WSL esa to'xtagan.
 * Belgi — Windows jurnalidagi eng oxirgi Kernel-Power hodisasi: 506 (Modern Standby'ga kirdi) yoki 42 (uyquga ketdi) — uxlayapti;
 * 507 / 107 — uyg'ondi.
 */
import { execFile } from 'node:child_process';

const SLEEP_EVENTS = new Set([506, 42]);
const QUERY = "*[System[Provider[@Name='Microsoft-Windows-Kernel-Power'] and (EventID=506 or EventID=507 or EventID=42 or EventID=107)]]";
const TIMEOUT_MS = 10_000;

/** wevtutil chiqishidan (eng yangisi birinchi): uxlayapti — true, uyg'oq — false, hodisa topilmadi — null */
export function asleepFrom(xml: string): boolean | null {
  const id = /<EventID>(\d+)<\/EventID>/.exec(xml)?.[1];
  return id === undefined ? null : SLEEP_EVENTS.has(Number(id));
}

export interface PowerState {
  asleep: boolean;
  /** Oxirgi uyg'onish vaqti (ms) — eng yangi hodisa uyg'onish bo'lsa; aks holda null */
  wokeAt: number | null;
}

/** wevtutil chiqishidan holat: uxlayaptimi va (uyg'oq bo'lsa) qachon uyg'ongan. Hodisa topilmadi — uyg'oq, vaqti noma'lum */
export function powerFrom(xml: string): PowerState {
  const asleep = asleepFrom(xml) === true;
  const time = /<TimeCreated SystemTime=['"]([^'"]+)['"]/.exec(xml)?.[1];
  const at = time ? Date.parse(time) : NaN;
  return { asleep, wokeAt: !asleep && asleepFrom(xml) === false && Number.isFinite(at) ? at : null };
}

/** Kompyuterning hozirgi holati (Windows'dan boshqa joyda yoki aniqlab bo'lmasa — uyg'oq, vaqti noma'lum) */
export const powerState = (): Promise<PowerState> => process.platform !== 'win32' ? Promise.resolve({ asleep: false, wokeAt: null }) : new Promise(ok => {
  execFile('wevtutil', ['qe', 'System', `/q:${QUERY}`, '/c:1', '/rd:true', '/f:xml'], { timeout: TIMEOUT_MS, windowsHide: true, encoding: 'utf8' },
    (e, out) => ok(e ? { asleep: false, wokeAt: null } : powerFrom(String(out))));
});

/** Kompyuter hozir uyqu rejimidami (Windows'dan boshqa joyda yoki aniqlab bo'lmasa — yo'q) */
export const isAsleep = (): Promise<boolean> => powerState().then(s => s.asleep);
