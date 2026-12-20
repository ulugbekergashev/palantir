/**
 * Bosqichli ishonch holati: qaysi turdagi xabarni Palantir tugmasiz yuboradi, kunlik chegara va kechki hisobot vaqti. Tasdiqlar alohida
 * yozilmaydi — outbound jadvalidagi qarorlardan sanaladi (db.ts: kind, decided_by, decided_at).
 *   is_on   — egasi «Ha» degan;
 *   earned  — bir marta yoqilgan: egasi o'zi to'xtatsa, sanoqsiz qayta yoqa oladi. Palantir o'zi to'xtatsa — olinadi (ishonch boshidan);
 *   since   — oxirgi o'zgarish: keyingi taklif uchun tasdiqlar shundan sanaladi.
 */
import { FOLLOW_KINDS, type FollowKind, type OwnSendingRow, type OwnSendingView } from '../../src/lib/outreach';
import { iso } from '../../src/lib/week';
import { sql } from '../db';
import { DAY_MS, DEFAULT_PER_DAY, MAX_PER_DAY, NEED, REST_DAYS, STOP_WINDOW, streakOf, type Decision } from './logic';

sql.exec(`CREATE TABLE IF NOT EXISTS own_sending (
  business_id TEXT NOT NULL, kind TEXT NOT NULL, is_on INTEGER NOT NULL DEFAULT 0, earned INTEGER NOT NULL DEFAULT 0,
  since TEXT, offered_at TEXT, stopped TEXT, PRIMARY KEY (business_id, kind)
)`);
sql.exec('CREATE TABLE IF NOT EXISTS own_sending_prefs (business_id TEXT PRIMARY KEY, per_day INTEGER, digest_at TEXT)');
sql.exec("CREATE INDEX IF NOT EXISTS outbound_decided ON outbound (business_id, decided_by, decided_at)");

/** Egasiga aytiladigan xato (yoqib bo'lmaydi, chegara noto'g'ri) */
export class OwnSendingError extends Error {}

interface State { on: boolean; earned: boolean; since: string | null; offeredAt: string | null; stopped: string | null }
const NONE: State = { on: false, earned: false, since: null, offeredAt: null, stopped: null };
const stateOf = (bizId: string, kind: FollowKind): State =>
  sql.one('SELECT * FROM own_sending WHERE business_id = ? AND kind = ?',
    r => ({ on: Number(r.is_on) === 1, earned: Number(r.earned) === 1, since: sql.str(r.since), offeredAt: sql.str(r.offered_at), stopped: sql.str(r.stopped) }), bizId, kind) ?? NONE;
const save = (bizId: string, kind: FollowKind, s: State): void => {
  sql.run('INSERT OR REPLACE INTO own_sending (business_id, kind, is_on, earned, since, offered_at, stopped) VALUES (?, ?, ?, ?, ?, ?, ?)',
    bizId, kind, s.on ? 1 : 0, s.earned ? 1 : 0, s.since, s.offeredAt, s.stopped);
};

/** Egasi ketma-ket nechtasini yuborgan: xodim tasdig'i va hech kimga yetmagan xabar sanalmaydi */
function approvals(bizId: string, kind: FollowKind, since: string | null): number {
  return streakOf(sql.many(`SELECT status FROM outbound WHERE business_id = ? AND kind = ? AND decided_by = 'owner' AND decided_at > ?
      AND (status = 'cancelled' OR sent_count > 0) ORDER BY decided_at DESC, rowid DESC LIMIT ?`, r => String(r.status) as Decision, bizId, kind, since ?? '', NEED));
}

const startOfDay = (now: Date): string => new Date(`${iso(now)}T00:00:00`).toISOString();
const prefs = (bizId: string) => sql.one('SELECT per_day, digest_at FROM own_sending_prefs WHERE business_id = ?',
  r => ({ perDay: r.per_day === null ? null : Number(r.per_day), digestAt: sql.str(r.digest_at) }), bizId) ?? { perDay: null, digestAt: null };

export interface OwnSent { id: string; leadId: string; text: string; delivered: boolean; at: string }
const toSent = (r: Record<string, unknown>): OwnSent =>
  ({ id: String(r.id), leadId: (JSON.parse(String(r.lead_ids)) as string[])[0] ?? '', text: String(r.text), delivered: Number(r.sent_count) > 0, at: String(r.decided_at) });

export const ownSending = {
  row(bizId: string, kind: FollowKind): OwnSendingRow {
    const s = stateOf(bizId, kind);
    const approved = approvals(bizId, kind, s.since);
    return { kind, approved, need: NEED, on: s.on, canEnable: s.earned || approved >= NEED, stopped: s.on ? null : s.stopped };
  },
  view(bizId: string, now = new Date()): OwnSendingView {
    return { rows: FOLLOW_KINDS.map(k => ownSending.row(bizId, k)), perDay: ownSending.perDay(bizId), sentToday: ownSending.sentToday(bizId, now) };
  },
  /** Egasi ruxsat bergan turlar */
  kindsOn: (bizId: string): FollowKind[] => FOLLOW_KINDS.filter(k => stateOf(bizId, k).on),
  /** Egasining qarori. Yoqish — ishonch yig'ilgan (yoki avval yoqilgan) bo'lsagina */
  set(bizId: string, kind: FollowKind, on: boolean): void {
    const s = stateOf(bizId, kind);
    if (s.on === on) return;
    const row = ownSending.row(bizId, kind);
    if (on && !row.canEnable) throw new OwnSendingError(`Hali erta: shu turdagi ${NEED} ta xabarni ketma-ket o'zgartirmay yuborishingiz kerak, hozir ${row.approved} ta`);
    save(bizId, kind, { ...s, on, earned: true, since: sql.nowIso(), stopped: null });
  },
  /** Palantir o'zi to'xtatdi: ishonch boshidan yig'iladi, sababi panelda ko'rinadi */
  stop(bizId: string, kind: FollowKind, why: string): void {
    save(bizId, kind, { ...stateOf(bizId, kind), on: false, earned: false, since: sql.nowIso(), stopped: why });
  },
  offeredAt: (bizId: string, kind: FollowKind): string | null => stateOf(bizId, kind).offeredAt,
  markOffered: (bizId: string, kind: FollowKind, at: Date): void => save(bizId, kind, { ...stateOf(bizId, kind), offeredAt: at.toISOString() }),

  perDay: (bizId: string): number => prefs(bizId).perDay ?? DEFAULT_PER_DAY,
  setPerDay(bizId: string, n: number): void {
    if (!Number.isInteger(n) || n < 1 || n > MAX_PER_DAY) throw new OwnSendingError(`Kuniga 1 dan ${MAX_PER_DAY} tagacha bo'lishi mumkin`);
    sql.run('INSERT INTO own_sending_prefs (business_id, per_day) VALUES (?, ?) ON CONFLICT(business_id) DO UPDATE SET per_day = excluded.per_day', bizId, n);
  },

  /** Bugun tugmasiz yuborilgani (yetmagani ham — urinish sanaladi) */
  sentToday: (bizId: string, now: Date): number =>
    sql.one("SELECT COUNT(*) AS n FROM outbound WHERE business_id = ? AND decided_by = 'palantir' AND decided_at >= ?", r => Number(r.n), bizId, startOfDay(now)) ?? 0,
  /** Yaqinda (REST_DAYS) Palantir o'zi yozgan mijozlar: ularga hozircha yana yozilmaydi */
  resting: (bizId: string, now: Date): Set<string> =>
    new Set(sql.many("SELECT * FROM outbound WHERE business_id = ? AND decided_by = 'palantir' AND decided_at >= ?", toSent, bizId, new Date(now.getTime() - REST_DAYS * DAY_MS).toISOString()).map(x => x.leadId)),
  /** Shu turdagi oxirgi o'z xabarlaridan nechta mijoz keyin «yozmang» degan; of — nechtadan */
  optedOut(bizId: string, kind: FollowKind): { out: number; of: number } {
    const last = sql.many(`SELECT * FROM outbound WHERE business_id = ? AND kind = ? AND decided_by = 'palantir' AND sent_count > 0 AND decided_at > ?
      ORDER BY decided_at DESC LIMIT ?`, toSent, bizId, kind, stateOf(bizId, kind).since ?? '', STOP_WINDOW);
    const out = last.filter(x => sql.one('SELECT 1 AS x FROM opt_outs WHERE business_id = ? AND lead_id = ? AND since >= ?', r => r.x, bizId, x.leadId, x.at)).length;
    return { out, of: last.length };
  },

  /** Oxirgi kechki hisobotdan beri tugmasiz yuborilganlar, eskisi tepada */
  sinceDigest: (bizId: string): OwnSent[] =>
    sql.many("SELECT * FROM outbound WHERE business_id = ? AND decided_by = 'palantir' AND decided_at > ? ORDER BY decided_at", toSent, bizId, prefs(bizId).digestAt ?? ''),
  markDigest: (bizId: string, at = new Date()): void => {
    sql.run('INSERT INTO own_sending_prefs (business_id, digest_at) VALUES (?, ?) ON CONFLICT(business_id) DO UPDATE SET digest_at = excluded.digest_at', bizId, at.toISOString());
  },
};
