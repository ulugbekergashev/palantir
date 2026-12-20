/**
 * Topshiriqlar va xodimlar jurnali — baza. Topshiriq: egasi AI xodimga o'z so'zi bilan bergan doimiy ish (turlari — src/types.ts OrderSpec).
 * Jurnal: xodim nima ko'rdi va nima qildi (kamera hodisasi, jadval bo'yicha bajarilgan ish, uning natijasi).
 * Kamera hodisasining kadri (dalil) DATA_DIR/kadrlar/ da KEEP_DAYS kun turadi, keyin o'chiriladi.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AgentEvent, AgentOrder, OrderMember, OrderSpec, RuleState } from '../../src/types';
import { newId, sql, type Row } from '../db';
import { PALANTIR, ruleHistory, type Who } from './history';
import { signalState } from './signals/state';

sql.exec(`
CREATE TABLE IF NOT EXISTS agent_orders (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, member TEXT NOT NULL, text TEXT NOT NULL, spec TEXT NOT NULL, summary TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, last_run_at TEXT, last_result TEXT, hits INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS agent_events (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, member TEXT NOT NULL, order_id TEXT, level TEXT NOT NULL, title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '', camera_id TEXT, image TEXT, at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS agent_events_member ON agent_events (business_id, member, at);
`);
sql.ensureColumns('agent_events', { seen_at: 'TEXT' });

/** Bitta xodimga shuncha topshiriq; jurnal sahifasi */
export const MAX_ORDERS = 30;
export const EVENTS_PAGE = 60;
const MAX_RESULT = 4000;
/** Marketolog hisoboti (Meta AI javobi: kontent-reja, jadval) — uzunroq */
const MAX_REPORT = 20_000;
/** Doimiy ko'rsatmalar har mijoz javobiga qo'shiladi — jami shundan oshmaydi */
const MAX_STANDING_CHARS = 3000;
/** Kamera hodisasi kadri shuncha kun saqlanadi */
const KEEP_DAYS = 14;
const FRAMES = resolve(process.env.DATA_DIR || 'data', 'kadrlar');

const toOrder = (r: Row): AgentOrder => ({
  id: String(r.id), member: String(r.member) as OrderMember, text: String(r.text), spec: JSON.parse(String(r.spec)) as OrderSpec, summary: String(r.summary),
  active: !!r.active, createdAt: String(r.created_at), lastRunAt: sql.str(r.last_run_at), lastResult: sql.str(r.last_result), hits: Number(r.hits),
});
const toEvent = (r: Row): AgentEvent => ({
  id: String(r.id), member: String(r.member) as OrderMember, orderId: sql.str(r.order_id), level: String(r.level) as AgentEvent['level'], title: String(r.title),
  body: String(r.body), cameraId: sql.str(r.camera_id), hasImage: !!r.image, at: String(r.at),
});

const stateOf = (o: AgentOrder): RuleState => ({ member: o.member, text: o.text, summary: o.summary, spec: o.spec, active: o.active });
/** Yangi yoki o'zgargan mazmun */
export type RuleBody = Pick<AgentOrder, 'member' | 'text' | 'spec' | 'summary'>;

export const orders = {
  list: (bizId: string, member?: OrderMember) => member
    ? sql.many('SELECT * FROM agent_orders WHERE business_id = ? AND member = ? ORDER BY created_at', toOrder, bizId, member)
    : sql.many('SELECT * FROM agent_orders WHERE business_id = ? ORDER BY created_at', toOrder, bizId),
  /** Hamma bizneslarning yoqilgan topshiriqlari (jadval va kamera uchun) */
  active: () => sql.many('SELECT * FROM agent_orders WHERE active = 1', r => ({ ...toOrder(r), businessId: String(r.business_id) })),
  get: (bizId: string, id: string) => sql.one('SELECT * FROM agent_orders WHERE business_id = ? AND id = ?', toOrder, bizId, id) ?? null,
  count: (bizId: string, member: OrderMember) => sql.one('SELECT COUNT(*) n FROM agent_orders WHERE business_id = ? AND member = ?', r => Number(r.n), bizId, member) ?? 0,
  /** restored — o'chirilgan qoida tarixdan o'z id'si bilan qaytariladi (tarixi uzilmasin) */
  create(bizId: string, member: OrderMember, text: string, spec: OrderSpec, summary: string, who: Who, restored?: { id: string; active: boolean; note: string }): AgentOrder {
    const id = restored?.id ?? newId(10);
    return sql.tx(() => {
      sql.run('INSERT INTO agent_orders (id, business_id, member, text, spec, summary, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        id, bizId, member, text, JSON.stringify(spec), summary, restored?.active === false ? 0 : 1, sql.nowIso());
      const made = orders.get(bizId, id)!;
      ruleHistory.add(bizId, id, 'created', who, null, stateOf(made), restored?.note ?? null);
      return made;
    });
  },
  /** O'zgartirish: qoida o'sha (id, tarix), mazmuni yangi. Hisob yangidan: eski qoidaning natijasi va «oxirgi marta»si yangisiniki emas */
  change(bizId: string, id: string, v: RuleBody & { active?: boolean }, who: Who, note: string | null = null): AgentOrder | null {
    const old = orders.get(bizId, id);
    if (!old) return null;
    return sql.tx(() => {
      sql.run('UPDATE agent_orders SET member = ?, text = ?, spec = ?, summary = ?, active = ?, created_at = ?, last_run_at = NULL, last_result = NULL, hits = 0 WHERE business_id = ? AND id = ?',
        v.member, v.text, JSON.stringify(v.spec), v.summary, v.active === false ? 0 : 1, sql.nowIso(), bizId, id);
      const now = orders.get(bizId, id)!;
      signalState.forget(id);
      ruleHistory.add(bizId, id, 'changed', who, stateOf(old), stateOf(now), note);
      return now;
    });
  },
  /** Qaytadi: holat haqiqatan o'zgardimi (allaqachon shunday bo'lsa — tarixga bo'sh qator yozilmaydi) */
  setActive(bizId: string, id: string, active: boolean, who: Who, note: string | null = null): boolean {
    const old = orders.get(bizId, id);
    if (!old || old.active === active) return false;
    return sql.tx(() => {
      sql.run('UPDATE agent_orders SET active = ? WHERE business_id = ? AND id = ?', active ? 1 : 0, bizId, id);
      // To'xtab turgan paytdagi voqealar qayta yoqilganda birdan yog'ilmasin
      if (active) signalState.restart(id);
      ruleHistory.add(bizId, id, active ? 'started' : 'stopped', who, stateOf(old), { ...stateOf(old), active }, note);
      return true;
    });
  },
  remove(bizId: string, id: string, who: Who): boolean {
    const old = orders.get(bizId, id);
    if (!old) return false;
    return sql.tx(() => {
      sql.run('DELETE FROM agent_orders WHERE business_id = ? AND id = ?', bizId, id);
      signalState.forget(id);
      ruleHistory.add(bizId, id, 'deleted', who, stateOf(old), null);
      return true;
    });
  },
  /** Ishladi: vaqti, natijasi (qisqa) va soni */
  ran: (id: string, result: string) =>
    sql.run('UPDATE agent_orders SET last_run_at = ?, last_result = ?, hits = hits + 1 WHERE id = ?', sql.nowIso(), result.slice(0, MAX_RESULT), id),
  /** Bajarilmadi: sababi yoziladi, lekin «bajarildi» deb belgilanmaydi (vaqti o'tib ketmagan bo'lsa — qayta uriniladi) */
  failed: (id: string, reason: string) => sql.run('UPDATE agent_orders SET last_result = ? WHERE id = ?', `Bajarilmadi: ${reason}`.slice(0, MAX_RESULT), id),
  /** Tekshiruv yana ishladi (aytadigan narsa bo'lmasa ham): eski «Bajarilmadi» belgisi turib qolmasin */
  recovered: (id: string) => sql.run("UPDATE agent_orders SET last_result = NULL WHERE id = ? AND last_result LIKE 'Bajarilmadi:%'", id),
  /** Belgilangan soatda tekshirildi, aytadigan narsa yo'q: «necha marta ishladi» hisobiga kirmaydi */
  noted: (id: string, result: string) => sql.run('UPDATE agent_orders SET last_run_at = ?, last_result = ? WHERE id = ?', sql.nowIso(), result.slice(0, MAX_RESULT), id),
  /** Kamera o'chirildi: unga bog'langan topshiriqlar to'xtatiladi (jim ishlamay yotmasin) */
  dropCamera(bizId: string, cameraId: string): void {
    for (const o of orders.list(bizId)) if ('cameraId' in o.spec && o.spec.cameraId === cameraId) orders.setActive(bizId, o.id, false, PALANTIR, "Kamera o'chirilgan");
  },
  /**
   * Egasining doimiy ko'rsatmalari — shu xodimning ko'rsatmasiga qo'shiladi (har mijoz javobiga ham — jami MAX_STANDING_CHARS gacha).
   * Sig'masa — eng yangilari olinadi (keyingi gap avvalgisini aniqlashtiradi), tartibi — berilgan ketma-ketlikda
   */
  standing(bizId: string, member: OrderMember): string[] {
    const all = orders.list(bizId, member).filter(o => o.active && o.spec.kind === 'standing').map(o => o.text);
    const kept: string[] = [];
    let used = 0;
    for (const text of all.reverse()) {
      if (used + text.length > MAX_STANDING_CHARS) continue;
      kept.unshift(text);
      used += text.length;
    }
    return kept;
  },
  /** Yangi doimiy ko'rsatma qolganlari bilan birga sig'adimi (sig'masa — eskilaridan biri jim tushib qolardi). exceptId — o'rni bosiladigani */
  standingFits(bizId: string, member: OrderMember, text: string, exceptId?: string): boolean {
    const used = orders.list(bizId, member).filter(o => o.active && o.id !== exceptId && o.spec.kind === 'standing').reduce((n, o) => n + o.text.length, 0);
    return used + text.length <= MAX_STANDING_CHARS;
  },
};
export const STANDING_LIMIT = MAX_STANDING_CHARS;

export const events = {
  add(bizId: string, e: Omit<AgentEvent, 'id' | 'at' | 'hasImage'>, image?: Buffer | null): AgentEvent {
    const id = newId(12);
    let file: string | null = null;
    if (image?.length) {
      try { mkdirSync(FRAMES, { recursive: true }); writeFileSync(join(FRAMES, `${id}.jpg`), image); file = `${id}.jpg`; } catch (err) { console.error('[jurnal] kadr saqlanmadi:', (err as Error).message); }
    }
    sql.run('INSERT INTO agent_events (id, business_id, member, order_id, level, title, body, camera_id, image, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, bizId, e.member, e.orderId, e.level, e.title.slice(0, 200), e.body.slice(0, e.member === 'marketolog' ? MAX_REPORT : MAX_RESULT), e.cameraId, file, sql.nowIso());
    return sql.one('SELECT * FROM agent_events WHERE id = ?', toEvent, id)!;
  },
  list: (bizId: string, member: OrderMember, opts: { cameraId?: string; before?: string } = {}) =>
    sql.many(`SELECT * FROM agent_events WHERE business_id = ? AND member = ?${opts.cameraId ? ' AND camera_id = ?' : ''}${opts.before ? ' AND at < ?' : ''} ORDER BY at DESC LIMIT ?`,
      toEvent, bizId, member, ...(opts.cameraId ? [opts.cameraId] : []), ...(opts.before ? [opts.before] : []), EVENTS_PAGE),
  /** Egasi ko'rmagan muammolar (bosh ekran: «Sizni kutyapti») — shundan beri */
  unseen: (bizId: string, sinceIso: string) =>
    sql.many("SELECT * FROM agent_events WHERE business_id = ? AND level IN ('warn', 'crit') AND seen_at IS NULL AND at >= ? ORDER BY at DESC LIMIT 20", toEvent, bizId, sinceIso),
  /** Shu paytdan beri hamma xodimning yozuvlari (bosh ekran: «Bugun jamoa nima qildi»), yangisi oldin */
  since: (bizId: string, sinceIso: string, limit = 12) =>
    sql.many('SELECT * FROM agent_events WHERE business_id = ? AND at >= ? ORDER BY at DESC LIMIT ?', toEvent, bizId, sinceIso, limit),
  /** Shu paytdan beri yozuvlar soni: xodim va daraja bo'yicha */
  /**
   * Bugungi yozuvlar soni. kind: done — xodim qilgan ish; failed — bajarilmagan urinish («Bajarilmadi: …» / «Bajarilmadi — …»);
   * assigned — Direktor bergan topshiriq (xodimning ishi emas). Hisobot/tahlil soniga faqat done qo'shiladi
   */
  tally: (bizId: string, sinceIso: string) =>
    sql.many(`SELECT member, level, CASE WHEN title LIKE 'Bajarilmadi%' THEN 'failed' WHEN title = 'Direktordan topshiriq' THEN 'assigned' ELSE 'done' END AS kind,
      COUNT(*) n FROM agent_events WHERE business_id = ? AND at >= ? GROUP BY member, level, kind`,
      r => ({ member: String(r.member) as OrderMember, level: String(r.level) as AgentEvent['level'], kind: String(r.kind) as 'done' | 'failed' | 'assigned', n: Number(r.n) }), bizId, sinceIso),
  /** Egasi ko'rdi */
  see: (bizId: string, id: string) => sql.run('UPDATE agent_events SET seen_at = ? WHERE business_id = ? AND id = ? AND seen_at IS NULL', sql.nowIso(), bizId, id).changes > 0,
  /** Hodisa kadri (yo'q yoki o'chgan bo'lsa — null) */
  image(bizId: string, id: string): Buffer | null {
    const file = sql.one('SELECT image FROM agent_events WHERE business_id = ? AND id = ?', r => sql.str(r.image), bizId, id);
    if (!file || !/^[A-Za-z0-9_-]+\.jpg$/.test(file)) return null;
    const path = join(FRAMES, file);
    return existsSync(path) ? readFileSync(path) : null;
  },
  /** Eski kadrlar o'chiriladi (yozuvning o'zi qoladi) */
  prune(now = Date.now()): void {
    if (!existsSync(FRAMES)) return;
    const old = now - KEEP_DAYS * 86_400_000;
    for (const f of readdirSync(FRAMES)) {
      const path = join(FRAMES, f);
      try {
        if (statSync(path).mtimeMs >= old) continue;
        rmSync(path);
        // Jurnalda «kadr bor» deb qolmasin
        sql.run('UPDATE agent_events SET image = NULL WHERE image = ?', f);
      } catch { /* band — keyingi safar */ }
    }
  },
};
