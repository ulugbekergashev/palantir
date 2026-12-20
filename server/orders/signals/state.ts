/**
 * Signal qoidalarining xotirasi: qachondan beri kuzatiladi, oxirgi xabar, bugungi xabarlar soni va nimalar allaqachon aytilgani (kalitlar).
 * Bazada turadi: server qayta yonsa, aytilgani yana aytilmaydi, kutib turgani esa yo'qolmaydi.
 */
import { sql, type Row } from '../../db';
import type { GateState } from './logic';

sql.exec(`
CREATE TABLE IF NOT EXISTS order_signals (
  order_id TEXT PRIMARY KEY, since TEXT NOT NULL, alert_at TEXT, day TEXT NOT NULL DEFAULT '', alerts INTEGER NOT NULL DEFAULT 0, acts INTEGER NOT NULL DEFAULT 0,
  checked_at TEXT, armed INTEGER NOT NULL DEFAULT 1, baseline TEXT
);
CREATE TABLE IF NOT EXISTS order_signal_keys (order_id TEXT NOT NULL, key TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY (order_id, key)) WITHOUT ROWID;
`);

/** Kalitlar shuncha kun turadi — LOOKBACK'dan (3 kun) ancha uzun: aytilgan narsa qayta ro'yxatga tushmaydi */
const KEEP_KEYS_MS = 10 * 86_400_000;

export interface SignalState extends GateState {
  /** Shundan beri kuzatiladi (qoida yoqilgan yoki o'zgartirilgan payt) */ since: number;
  checkedAt: number | null;
  /** Ayni damdagi chegara: aytilgan bo'lsa — qayta pastga tushmaguncha yana aytilmaydi */ armed: boolean;
  /** To'lovlar: birinchi o'qishda borlari aytilmaydi (shu payt belgilanadi) */ baseline: number | null;
}
const ms = (v: unknown): number | null => (v == null ? null : Date.parse(String(v)));
const iso = (t: number | null): string | null => (t === null ? null : new Date(t).toISOString());
const toState = (r: Row): SignalState => ({
  since: Date.parse(String(r.since)), alertAt: ms(r.alert_at), day: String(r.day), alerts: Number(r.alerts), acts: Number(r.acts), checkedAt: ms(r.checked_at), armed: !!r.armed, baseline: ms(r.baseline),
});

export const signalState = {
  get(orderId: string, createdAt: string): SignalState {
    const found = sql.one('SELECT * FROM order_signals WHERE order_id = ?', toState, orderId);
    if (found) return found;
    signalState.restart(orderId, createdAt);
    return sql.one('SELECT * FROM order_signals WHERE order_id = ?', toState, orderId)!;
  },
  save: (orderId: string, s: SignalState) => sql.run('UPDATE order_signals SET alert_at = ?, day = ?, alerts = ?, acts = ?, checked_at = ?, armed = ?, baseline = ? WHERE order_id = ?',
    iso(s.alertAt), s.day, s.alerts, s.acts, iso(s.checkedAt), s.armed ? 1 : 0, iso(s.baseline), orderId),
  /** Qoida yoqildi, qayta yoqildi yoki o'zgardi: shu paytdan boshlab yangi hisob (to'xtab turgandagi voqealar aytilmaydi) */
  restart(orderId: string, at = sql.nowIso()): void {
    signalState.forget(orderId);
    sql.run('INSERT INTO order_signals (order_id, since) VALUES (?, ?)', orderId, at);
  },
  forget(orderId: string): void {
    sql.run('DELETE FROM order_signals WHERE order_id = ?', orderId);
    sql.run('DELETE FROM order_signal_keys WHERE order_id = ?', orderId);
  },
  told: (orderId: string): Set<string> => new Set(sql.many('SELECT key FROM order_signal_keys WHERE order_id = ?', r => String(r.key), orderId)),
  tell(orderId: string, keys: readonly string[], now: number): void {
    for (const k of keys) sql.run('INSERT OR IGNORE INTO order_signal_keys (order_id, key, at) VALUES (?, ?, ?)', orderId, k, new Date(now).toISOString());
  },
  prune: (now = Date.now()) => sql.run('DELETE FROM order_signal_keys WHERE at < ?', new Date(now - KEEP_KEYS_MS).toISOString()),
};
