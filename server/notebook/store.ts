/**
 * Palantir daftari — baza: daftarlar, yozuvlar, yozuv o'zgarishlari tarixi va xodimga berilgan savollar (kim, qaysi kun, qaysi bosqichda).
 * Har so'rov biznes id'si bilan cheklangan. Yozuvni faqat shu fayl o'zgartiradi — o'zgarish tarixga tushmay qolmaydi.
 */
import type { Notebook, NotebookSpec, NoteChange, NoteColumn, NoteRow, NoteVia } from '../../src/types';
import { OWNER } from '../../src/lib/notebook';
import { businesses, newId, sql, type Row } from '../db';
import { staff, type StaffRow } from '../requests/store';

sql.exec(`
CREATE TABLE IF NOT EXISTS notebooks (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, spec TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
  ask_since TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notebooks_biz ON notebooks (business_id, created_at);
CREATE TABLE IF NOT EXISTS notebook_rows (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, notebook_id TEXT NOT NULL, day TEXT NOT NULL, vals TEXT NOT NULL,
  person_id TEXT NOT NULL, by_name TEXT NOT NULL, via TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, edited INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS notebook_rows_day ON notebook_rows (notebook_id, day);
CREATE TABLE IF NOT EXISTS notebook_changes (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, notebook_id TEXT NOT NULL, row_id TEXT NOT NULL, day TEXT NOT NULL, action TEXT NOT NULL,
  by_name TEXT NOT NULL, via TEXT NOT NULL, at TEXT NOT NULL, before TEXT, after TEXT
);
CREATE INDEX IF NOT EXISTS notebook_changes_nb ON notebook_changes (notebook_id, at);
CREATE TABLE IF NOT EXISTS notebook_asks (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, notebook_id TEXT NOT NULL, person_id TEXT NOT NULL, chat_id TEXT, day TEXT NOT NULL,
  source TEXT NOT NULL, status TEXT NOT NULL, step INTEGER NOT NULL DEFAULT 0, vals TEXT NOT NULL DEFAULT '{}', doubt TEXT, message_id INTEGER, row_id TEXT,
  asked_at TEXT, reminded_at TEXT, told_at TEXT, created_at TEXT NOT NULL, closed_at TEXT
);
CREATE INDEX IF NOT EXISTS notebook_asks_chat ON notebook_asks (chat_id, status, created_at);
CREATE INDEX IF NOT EXISTS notebook_asks_day ON notebook_asks (notebook_id, day, person_id);
CREATE UNIQUE INDEX IF NOT EXISTS notebook_asks_once ON notebook_asks (notebook_id, person_id, day) WHERE source = 'schedule';
`);

/** Bir biznesda shuncha daftar (model aylanib qolsa, yuzlab jadval ochmasin) */
export const MAX_NOTEBOOKS = 30;
const parse = <T>(v: unknown, fallback: T): T => { try { return v ? JSON.parse(String(v)) as T : fallback; } catch { return fallback; } };
/** askSince — jadval shu paytdan sanaladi: yangi yoqilgan daftar o'tib ketgan soat uchun darhol so'ramasin */
export interface NotebookRecord extends Notebook { businessId: string; askSince: string }
const toNotebook = (r: Row): NotebookRecord => ({
  ...parse<NotebookSpec>(r.spec, { name: '', purpose: null, mode: 'daily', columns: [], people: [], ask: null }),
  id: String(r.id), businessId: String(r.business_id), active: Number(r.active) === 1, askSince: String(r.ask_since), createdAt: String(r.created_at), updatedAt: String(r.updated_at),
});
const specOf = (n: NotebookSpec): NotebookSpec => ({ name: n.name, purpose: n.purpose, mode: n.mode, columns: n.columns, people: n.people, ask: n.ask });

export const notebooks = {
  create(bizId: string, spec: NotebookSpec): NotebookRecord {
    const id = newId(10), now = sql.nowIso();
    sql.run('INSERT INTO notebooks (id, business_id, spec, ask_since, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', id, bizId, JSON.stringify(specOf(spec)), now, now, now);
    return notebooks.get(bizId, id)!;
  },
  change(bizId: string, id: string, spec: NotebookSpec): NotebookRecord | null {
    const now = sql.nowIso();
    sql.run('UPDATE notebooks SET spec = ?, active = 1, ask_since = ?, updated_at = ? WHERE business_id = ? AND id = ?', JSON.stringify(specOf(spec)), now, now, bizId, id);
    // Ustunlar almashgan bo'lishi mumkin: eski savollar yopiladi, keyingisi yangi ustunlar bilan so'raladi
    asks.closeFor(id);
    return notebooks.get(bizId, id);
  },
  setActive(bizId: string, id: string, on: boolean): void {
    const now = sql.nowIso();
    sql.run('UPDATE notebooks SET active = ?, ask_since = CASE WHEN ? = 1 THEN ? ELSE ask_since END, updated_at = ? WHERE business_id = ? AND id = ?', on ? 1 : 0, on ? 1 : 0, now, now, bizId, id);
    if (!on) asks.closeFor(id);
  },
  get: (bizId: string, id: string): NotebookRecord | null => sql.one('SELECT * FROM notebooks WHERE business_id = ? AND id = ?', toNotebook, bizId, id) ?? null,
  list: (bizId: string): NotebookRecord[] => sql.many('SELECT * FROM notebooks WHERE business_id = ? ORDER BY active DESC, created_at', toNotebook, bizId),
  /** So'rash vaqti bor, ishlab turgan daftarlar (hamma biznes) */
  asking: (): NotebookRecord[] => sql.many("SELECT n.* FROM notebooks n JOIN businesses b ON b.id = n.business_id WHERE n.active = 1 AND b.active = 1 AND json_extract(n.spec, '$.ask') IS NOT NULL", toNotebook),
  /** Daftar va uning hamma yozuvi — butunlay (faqat panelda, egasi o'zi bosadi) */
  remove(bizId: string, id: string): void {
    if (!notebooks.get(bizId, id)) return;
    sql.tx(() => { for (const t of ['notebook_rows', 'notebook_changes', 'notebook_asks']) sql.run(`DELETE FROM ${t} WHERE notebook_id = ?`, id); sql.run('DELETE FROM notebooks WHERE business_id = ? AND id = ?', bizId, id); });
  },
};

// ─── Yozuvlar ─────────────────────────────────────────────────────────────────

const toRow = (r: Row): NoteRow => ({
  id: String(r.id), notebookId: String(r.notebook_id), day: String(r.day), values: parse<NoteRow['values']>(r.vals, {}), personId: String(r.person_id), by: String(r.by_name),
  via: String(r.via) as NoteVia, createdAt: String(r.created_at), updatedAt: String(r.updated_at), edited: Number(r.edited) === 1,
});
/** Kim o'zgartirdi (yozuv kimniki ekani — alohida: person) */
export interface Editor { by: string; via: NoteVia }
const logChange = (bizId: string, old: NoteRow, action: NoteChange['action'], who: Editor, after: NoteRow['values'] | null) =>
  sql.run('INSERT INTO notebook_changes (id, business_id, notebook_id, row_id, day, action, by_name, via, at, before, after) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    newId(12), bizId, old.notebookId, old.id, old.day, action, who.by.slice(0, 80), who.via, sql.nowIso(), JSON.stringify(old.values), after && JSON.stringify(after));
const PAGE = 2000;

export const rows = {
  /** person — yozuv kimniki: egasi «Aziz bugun 12 ta sotdi» desa ham Azizniki (via — chat) */
  add(bizId: string, notebookId: string, day: string, values: NoteRow['values'], person: { id: string; name: string }, via: NoteVia): NoteRow {
    const id = newId(10), now = sql.nowIso();
    sql.run('INSERT INTO notebook_rows (id, business_id, notebook_id, day, vals, person_id, by_name, via, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, bizId, notebookId, day, JSON.stringify(values), person.id, person.name.slice(0, 80), via, now, now);
    return rows.get(bizId, id)!;
  },
  /** Berilgan kataklar ustiga yoziladi, qolgani joyida (o'chirilgan ustunniki ham). day — yozuv boshqa kunga o'tkazilsa */
  edit(bizId: string, id: string, values: NoteRow['values'], who: Editor, day?: string): NoteRow | null {
    const old = rows.get(bizId, id);
    if (!old) return null;
    const next = { ...old.values, ...values }, moved = day !== undefined && day !== old.day;
    if (!moved && JSON.stringify(next) === JSON.stringify(old.values)) return old;
    sql.tx(() => {
      logChange(bizId, old, 'edit', who, next);
      sql.run('UPDATE notebook_rows SET vals = ?, day = ?, edited = 1, updated_at = ? WHERE business_id = ? AND id = ?', JSON.stringify(next), day ?? old.day, sql.nowIso(), bizId, id);
    });
    return rows.get(bizId, id);
  },
  remove(bizId: string, id: string, who: Editor): NoteRow | null {
    const old = rows.get(bizId, id);
    if (!old) return null;
    sql.tx(() => { logChange(bizId, old, 'delete', who, null); sql.run('DELETE FROM notebook_rows WHERE business_id = ? AND id = ?', bizId, id); });
    return old;
  },
  get: (bizId: string, id: string): NoteRow | null => sql.one('SELECT * FROM notebook_rows WHERE business_id = ? AND id = ?', toRow, bizId, id) ?? null,
  /** Davr yozuvlari, eskisi oldin */
  between: (notebookId: string, from: string, to: string): NoteRow[] => sql.many('SELECT * FROM notebook_rows WHERE notebook_id = ? AND day >= ? AND day <= ? ORDER BY day, created_at', toRow, notebookId, from, to),
  latest: (notebookId: string, limit = 50): NoteRow[] => sql.many('SELECT * FROM notebook_rows WHERE notebook_id = ? ORDER BY day DESC, created_at DESC LIMIT ?', toRow, notebookId, Math.min(limit, PAGE)),
  /** Shu odamning shu kundagi yozuvi (daily: bir kunda bitta) */
  of: (notebookId: string, personId: string, day: string): NoteRow | null => sql.one('SELECT * FROM notebook_rows WHERE notebook_id = ? AND person_id = ? AND day = ? ORDER BY created_at DESC', toRow, notebookId, personId, day) ?? null,
  /** Shu odamning shu kuni boshqa yozuvi bormi (kunlik daftarda yozuvni band kunga ko'chirib bo'lmaydi — kun ikki marta sanalardi) */
  twin: (row: NoteRow, day: string): NoteRow | null => sql.one('SELECT * FROM notebook_rows WHERE notebook_id = ? AND person_id = ? AND day = ? AND id <> ?', toRow, row.notebookId, row.personId, day, row.id) ?? null,
  firstDay: (notebookId: string): string | null => sql.one('SELECT MIN(day) d FROM notebook_rows WHERE notebook_id = ?', r => sql.str(r.d), notebookId) ?? null,
  onDay: (notebookId: string, day: string): NoteRow[] => sql.many('SELECT * FROM notebook_rows WHERE notebook_id = ? AND day = ? ORDER BY created_at', toRow, notebookId, day),
  count: (notebookId: string): number => Number(sql.one('SELECT COUNT(*) n FROM notebook_rows WHERE notebook_id = ?', r => r.n, notebookId) ?? 0),
  /** Shu odam yozgan oxirgi sonlar — «odatdagidan farq qiladimi» uchun; tuzatilayotgan yozuvning o'zi hisobga olinmaydi */
  history: (notebookId: string, column: NoteColumn, personId: string, exceptRow: string | null, limit = 30): number[] =>
    sql.many('SELECT * FROM notebook_rows WHERE notebook_id = ? AND person_id = ? ORDER BY day DESC, created_at DESC LIMIT ?', toRow, notebookId, personId, limit).filter(r => r.id !== exceptRow).map(r => r.values[column.id]).filter((v): v is number => typeof v === 'number'),
  changes: (notebookId: string, limit = 60): NoteChange[] => sql.many('SELECT * FROM notebook_changes WHERE notebook_id = ? ORDER BY at DESC, rowid DESC LIMIT ?',
    r => ({ rowId: String(r.row_id), day: String(r.day), action: String(r.action) as NoteChange['action'], by: String(r.by_name), via: String(r.via) as NoteVia, at: String(r.at), before: parse<NoteRow['values'] | null>(r.before, null), after: parse<NoteRow['values'] | null>(r.after, null) }), notebookId, limit),
};

// ─── Savollar ─────────────────────────────────────────────────────────────────

/**
 * queued — navbatda (oldingi daftar tugasin); open — savol berilgan; done — yozildi; skipped — «ma'lumot yo'q»;
 * missed — javob kelmadi (kech bo'lsa ham qabul qilinadi); unreachable — Telegram'ga ulanmagan yoki botni bloklagan; closed — bekor
 */
export type AskStatus = 'queued' | 'open' | 'done' | 'skipped' | 'missed' | 'unreachable' | 'closed';
export interface AskRecord {
  id: string; businessId: string; notebookId: string; personId: string; chatId: string | null; day: string; source: 'schedule' | 'self'; status: AskStatus;
  step: number; values: NoteRow['values']; doubt: number[] | null; messageId: number | null; rowId: string | null;
  askedAt: string | null; remindedAt: string | null; toldAt: string | null; createdAt: string;
}
const toAsk = (r: Row): AskRecord => ({
  id: String(r.id), businessId: String(r.business_id), notebookId: String(r.notebook_id), personId: String(r.person_id), chatId: sql.str(r.chat_id), day: String(r.day),
  source: r.source === 'self' ? 'self' : 'schedule', status: String(r.status) as AskStatus, step: Number(r.step), values: parse<NoteRow['values']>(r.vals, {}), doubt: parse<number[] | null>(r.doubt, null),
  messageId: r.message_id == null ? null : Number(r.message_id), rowId: sql.str(r.row_id), askedAt: sql.str(r.asked_at), remindedAt: sql.str(r.reminded_at), toldAt: sql.str(r.told_at), createdAt: String(r.created_at),
});
const COLUMN: Record<string, string> = { status: 'status', step: 'step', values: 'vals', doubt: 'doubt', messageId: 'message_id', rowId: 'row_id', askedAt: 'asked_at', remindedAt: 'reminded_at', toldAt: 'told_at', chatId: 'chat_id' };
type AskPatch = Partial<Pick<AskRecord, 'status' | 'step' | 'values' | 'doubt' | 'messageId' | 'rowId' | 'askedAt' | 'remindedAt' | 'toldAt' | 'chatId'>>;
const FINAL: ReadonlySet<AskStatus> = new Set(['done', 'skipped', 'closed']);

export const asks = {
  create(v: Pick<AskRecord, 'businessId' | 'notebookId' | 'personId' | 'chatId' | 'day' | 'source' | 'status' | 'rowId'>, now: Date): AskRecord {
    const id = newId(10);
    sql.run('INSERT INTO notebook_asks (id, business_id, notebook_id, person_id, chat_id, day, source, status, row_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, v.businessId, v.notebookId, v.personId, v.chatId, v.day, v.source, v.status, v.rowId, now.toISOString());
    return asks.get(id)!;
  },
  get: (id: string): AskRecord | null => sql.one('SELECT * FROM notebook_asks WHERE id = ?', toAsk, id) ?? null,
  patch(id: string, p: AskPatch): AskRecord {
    const keys = Object.keys(p) as (keyof AskPatch)[], val = (k: keyof AskPatch) => (k === 'values' || k === 'doubt' ? (p[k] == null ? null : JSON.stringify(p[k])) : p[k] ?? null) as string | number | null;
    sql.run(`UPDATE notebook_asks SET ${keys.map(k => `${COLUMN[k]} = ?`).join(', ')}${p.status && FINAL.has(p.status) ? `, closed_at = '${sql.nowIso()}'` : ''} WHERE id = ?`, ...keys.map(val), id);
    return asks.get(id)!;
  },
  /** Shu chatda javobi kutilayotgan savol */
  openIn: (chatId: string): AskRecord | null => sql.one("SELECT * FROM notebook_asks WHERE chat_id = ? AND status = 'open' ORDER BY asked_at DESC", toAsk, chatId) ?? null,
  /** Javobsiz qolgan eng so'nggi savol: kech javob ham qabul qilinadi */
  missedIn: (chatId: string, sinceIso: string): AskRecord | null => sql.one("SELECT * FROM notebook_asks WHERE chat_id = ? AND status = 'missed' AND asked_at >= ? ORDER BY asked_at DESC", toAsk, chatId, sinceIso) ?? null,
  nextQueued: (chatId: string): AskRecord | null => sql.one("SELECT * FROM notebook_asks WHERE chat_id = ? AND status = 'queued' ORDER BY created_at, rowid", toAsk, chatId) ?? null,
  scheduled: (notebookId: string, personId: string, day: string): AskRecord | null => sql.one("SELECT * FROM notebook_asks WHERE notebook_id = ? AND person_id = ? AND day = ? AND source = 'schedule'", toAsk, notebookId, personId, day) ?? null,
  withStatus: (status: AskStatus): AskRecord[] => sql.many('SELECT * FROM notebook_asks WHERE status = ? ORDER BY created_at LIMIT 500', toAsk, status),
  /** Egasiga hali aytilmagan javobsizlar */
  untold: (): AskRecord[] => sql.many("SELECT * FROM notebook_asks WHERE status IN ('missed', 'unreachable') AND source = 'schedule' AND told_at IS NULL ORDER BY created_at LIMIT 500", toAsk),
  lastTold: (notebookId: string, personId: string): string | null => sql.one("SELECT MAX(told_at) t FROM notebook_asks WHERE notebook_id = ? AND person_id = ? AND status = 'unreachable'", r => sql.str(r.t), notebookId, personId) ?? null,
  /** Davrdagi jadval savollari — qaysi kun to'ldirilmagani shundan ko'rinadi */
  between: (notebookId: string, from: string, to: string): AskRecord[] => sql.many("SELECT * FROM notebook_asks WHERE notebook_id = ? AND source = 'schedule' AND day >= ? AND day <= ? ORDER BY day, created_at", toAsk, notebookId, from, to),
  /** Yozuv boshqa yo'l bilan qilindi (egasi aytdi, panelda yozildi): shu kungi savol kutib turmasin */
  settle: (notebookId: string, personId: string, day: string, rowId: string) =>
    sql.run("UPDATE notebook_asks SET status = 'done', row_id = ?, closed_at = ? WHERE notebook_id = ? AND person_id = ? AND day = ? AND status IN ('open', 'queued', 'missed', 'unreachable')", rowId, sql.nowIso(), notebookId, personId, day),
  /** Xodim Telegram'ga endi ulandi: shu kuni yetib bormagan savol unga hozir beriladi */
  revive: (personId: string, chatId: string, sinceIso: string) =>
    sql.run("UPDATE notebook_asks SET status = 'queued', chat_id = ? WHERE person_id = ? AND status = 'unreachable' AND created_at >= ?", chatId, personId, sinceIso),
  /** Navbati bor chatlar */
  queuedChats: (): string[] => sql.many("SELECT DISTINCT chat_id FROM notebook_asks WHERE status = 'queued' AND chat_id IS NOT NULL", r => String(r.chat_id)),
  closeFor: (notebookId: string) => sql.run("UPDATE notebook_asks SET status = 'closed', closed_at = ? WHERE notebook_id = ? AND status IN ('open', 'queued', 'missed')", sql.nowIso(), notebookId),
};

// ─── Odamlar ──────────────────────────────────────────────────────────────────

export interface Person { id: string; name: string; chatId: string | null; staff: StaffRow | null }
export function personOf(bizId: string, id: string): Person | null {
  if (id === OWNER) { const b = businesses.byId(bizId); return b ? { id, name: b.profile.ownerName || 'Egasi', chatId: b.ownerChatId, staff: null } : null; }
  const s = staff.byId(bizId, id);
  return s ? { id: s.id, name: s.name, chatId: s.chatId, staff: s } : null;
}
/** Daftarni to'ldiradiganlar (o'chirilgan xodim — yo'q) */
export const peopleOf = (n: NotebookRecord): Person[] => n.people.map(id => personOf(n.businessId, id)).filter((p): p is Person => !!p);
/** Shu Telegram chat kimniki */
export function personByChat(chatId: string): { bizId: string; person: Person } | null {
  const owner = businesses.byOwnerChat(chatId);
  if (owner) return { bizId: owner.id, person: personOf(owner.id, OWNER)! };
  const s = staff.byChat(chatId);
  return s && businesses.byId(s.businessId)?.active ? { bizId: s.businessId, person: personOf(s.businessId, s.id)! } : null;
}
