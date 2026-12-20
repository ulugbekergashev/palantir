/**
 * Qoidalar tarixi: har o'zgarish — kim, qachon, qayerdan, oldin nima edi. Faqat qo'shiladi: tuzatish va qaytarish ham yangi qator bo'ladi,
 * eskisi o'zgarmaydi. Store (store.ts) har yozuvda shu yerni o'zi chaqiradi — o'zgartirib, tarixga yozmay ketib bo'lmaydi.
 */
import type { RuleAction, RuleHistoryItem, RuleState, RuleVia } from '../../src/types';
import { newId, sql, type Row } from '../db';

sql.exec(`CREATE TABLE IF NOT EXISTS order_history (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, order_id TEXT NOT NULL, action TEXT NOT NULL, by_name TEXT NOT NULL, via TEXT NOT NULL, at TEXT NOT NULL,
  before TEXT, after TEXT, note TEXT
)`);
sql.exec('CREATE INDEX IF NOT EXISTS order_history_biz ON order_history (business_id, at)');
sql.exec('CREATE INDEX IF NOT EXISTS order_history_order ON order_history (order_id, at)');

/** Kim o'zgartirdi va qayerdan (Telegram, panel, suhbatda og'zaki, Palantir o'zi) */
export interface Who { by: string; via: RuleVia }
/** Dastur o'zi: kamera o'chirildi, Direktor topshirig'i natija bermadi */
export const PALANTIR: Who = { by: 'Palantir', via: 'palantir' };
export const ownerBy = (biz: { profile: { ownerName: string } }, via: RuleVia): Who => ({ by: biz.profile.ownerName || 'Egasi', via });

const PAGE = 60;
const state = (v: unknown): RuleState | null => { try { return v ? JSON.parse(String(v)) as RuleState : null; } catch { return null; } };
const toItem = (r: Row): RuleHistoryItem => ({
  id: String(r.id), orderId: String(r.order_id), action: String(r.action) as RuleAction, by: String(r.by_name), via: String(r.via) as RuleVia, at: String(r.at),
  before: state(r.before), after: state(r.after), note: sql.str(r.note),
});

export const ruleHistory = {
  add(bizId: string, orderId: string, action: RuleAction, who: Who, before: RuleState | null, after: RuleState | null, note: string | null = null): void {
    sql.run('INSERT INTO order_history (id, business_id, order_id, action, by_name, via, at, before, after, note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      newId(12), bizId, orderId, action, who.by.slice(0, 80), who.via, sql.nowIso(), before && JSON.stringify(before), after && JSON.stringify(after), note);
  },
  /** Yangisi oldin; member — shu xodimga tegishlilari (qoida xodimdan xodimga o'tgan bo'lsa — ikkalasida ham) */
  list: (bizId: string, q: { orderId?: string; member?: string; limit?: number } = {}): RuleHistoryItem[] => sql.many(
    `SELECT * FROM order_history WHERE business_id = ?${q.orderId ? ' AND order_id = ?' : ''}${q.member ? " AND ? IN (json_extract(before, '$.member'), json_extract(after, '$.member'))" : ''} ORDER BY at DESC, rowid DESC LIMIT ?`,
    toItem, bizId, ...(q.orderId ? [q.orderId] : []), ...(q.member ? [q.member] : []), Math.min(q.limit ?? PAGE, PAGE)),
  get: (bizId: string, id: string): RuleHistoryItem | null => sql.one('SELECT * FROM order_history WHERE business_id = ? AND id = ?', toItem, bizId, id) ?? null,
};
