/**
 * Daftar kartasi: egasi «Ha» demaguncha daftar ochilmaydi, hech kimdan hech narsa so'ralmaydi. «Ha» paytida hammasi qayta tekshiriladi.
 * Yangi odam (hali xodimlar ro'yxatida yo'q) daftar to'ldiruvchi bo'lib qo'shiladi; Telegram havolasini unga egasi o'zi yuboradi.
 */
import type { InlineKeyboardMarkup } from 'telegraf/types';
import type { NotebookCard, NotebookSpec, RuleDraftStatus } from '../../src/types';
import { OWNER, askText, columnText } from '../../src/lib/notebook';
import { botIdentity } from '../botIdentity';
import { businesses, newId, sql, type Row } from '../db';
import { MAX_STAFF, staff } from '../requests/store';
import { MAX_NOTEBOOKS, notebooks, peopleOf, personOf, type NotebookRecord } from './store';

/** Karta shuncha vaqt kutadi, keyin eskiradi (qoida kartasi bilan bir xil) */
const DRAFT_TTL_MS = 72 * 3_600_000;
/** Telegram tugmalari: yn|<id> — ha, yz|<id> — yo'q */
export const NOTEBOOK_YES = 'yn', NOTEBOOK_NO = 'yz';
/** Ro'yxatda hali yo'q odam: «new:Aziz» — «Ha» bosilganda xodim bo'lib qo'shiladi */
const NEW = 'new:';
export const newPerson = (name: string): string => `${NEW}${name}`;

sql.exec(`CREATE TABLE IF NOT EXISTS notebook_drafts (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, spec TEXT NOT NULL, note TEXT, replaces_id TEXT, guarded INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending', owner_message_id INTEGER, notebook_id TEXT, created_at TEXT NOT NULL, decided_at TEXT
)`);
sql.exec('CREATE INDEX IF NOT EXISTS notebook_drafts_biz ON notebook_drafts (business_id, status, created_at)');

interface DraftRow {
  id: string; businessId: string; spec: NotebookSpec; note: string | null; replacesId: string | null;
  /** Begona matn o'qilgan javobda tuzilgan: og'zaki «ha» yetmaydi, faqat tugma */
  guarded: boolean;
  status: RuleDraftStatus; ownerMessageId: number | null; notebookId: string | null; createdAt: string;
}
const toRow = (r: Row): DraftRow => ({
  id: String(r.id), businessId: String(r.business_id), spec: JSON.parse(String(r.spec)) as NotebookSpec, note: sql.str(r.note), replacesId: sql.str(r.replaces_id), guarded: !!r.guarded,
  status: String(r.status) as RuleDraftStatus, ownerMessageId: sql.num(r.owner_message_id), notebookId: sql.str(r.notebook_id), createdAt: String(r.created_at),
});
const expired = (r: DraftRow, now: number): boolean => r.status === 'pending' && now - Date.parse(r.createdAt) > DRAFT_TTL_MS;
const settle = (id: string, status: RuleDraftStatus, now = Date.now()): boolean =>
  Number(sql.run("UPDATE notebook_drafts SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'", status, new Date(now).toISOString(), id).changes) > 0;
const row = (bizId: string, id: string): DraftRow | null => sql.one('SELECT * FROM notebook_drafts WHERE business_id = ? AND id = ?', toRow, bizId, id) ?? null;

const whoText = (bizId: string, id: string): string => {
  if (id.startsWith(NEW)) return `${id.slice(NEW.length)} (yangi — «Ha»dan keyin unga yuboradigan havolani beraman)`;
  const p = personOf(bizId, id);
  if (!p) return "o'chirilgan xodim";
  return id === OWNER ? `${p.name} (siz)` : p.chatId ? p.name : `${p.name} (Telegram'ga hali ulanmagan)`;
};

export interface StaffLink { name: string; url: string }
/** Telegram'ga ulanmagan to'ldiruvchilarning havolasi (bot hali ulanmagan bo'lsa — bo'sh) */
export function linksOf(n: NotebookRecord): StaffLink[] {
  const bot = botIdentity()?.username;
  return bot ? peopleOf(n).filter(p => p.staff && !p.chatId).map(p => ({ name: p.name, url: `https://t.me/${bot}?start=s-${p.staff!.linkCode}` })) : [];
}

function view(r: DraftRow, now: number): NotebookCard {
  const made = r.status === 'approved' && r.notebookId ? notebooks.get(r.businessId, r.notebookId) : null, links = made ? linksOf(made) : [];
  return {
    id: r.id, name: r.spec.name, purpose: r.spec.purpose, columns: r.spec.columns.map(columnText), who: r.spec.people.map(id => whoText(r.businessId, id)), when: askText(r.spec.ask, r.spec.mode),
    note: r.note, replaces: r.replacesId ? notebooks.get(r.businessId, r.replacesId)?.name ?? null : null, status: expired(r, now) ? 'expired' : r.status, createdAt: r.createdAt,
    ...(links.length ? { links } : {}),
  };
}

export const notebookDrafts = {
  row,
  get: (bizId: string, id: string, now = Date.now()): NotebookCard | null => { const r = row(bizId, id); return r && view(r, now); },
  pending: (bizId: string, now = Date.now()): DraftRow[] => sql.many("SELECT * FROM notebook_drafts WHERE business_id = ? AND status = 'pending' ORDER BY created_at", toRow, bizId).filter(r => !expired(r, now)),
  create(bizId: string, d: { spec: NotebookSpec; note: string | null; replacesId: string | null; guarded: boolean }): NotebookCard {
    const id = newId(10);
    sql.run('INSERT INTO notebook_drafts (id, business_id, spec, note, replaces_id, guarded, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, bizId, JSON.stringify(d.spec), d.note, d.replacesId, d.guarded ? 1 : 0, sql.nowIso());
    return notebookDrafts.get(bizId, id)!;
  },
  supersede: (id: string): boolean => settle(id, 'superseded'),
  setOwnerMessage: (bizId: string, id: string, messageId: number) => sql.run('UPDATE notebook_drafts SET owner_message_id = ? WHERE business_id = ? AND id = ?', messageId, bizId, id),
};

/** Daftar ochsa (yoki o'zgartirsa) bo'ladimi: sig'im, xodimlar soni, o'zgartiriladigani bormi */
export function notebookProblem(bizId: string, spec: NotebookSpec, replacesId: string | null): string | null {
  if (replacesId && !notebooks.get(bizId, replacesId)) return "O'zgartiriladigan daftar topilmadi — o'chirilgan bo'lishi mumkin";
  if (!replacesId && notebooks.list(bizId).length >= MAX_NOTEBOOKS) return `Daftarlar ko'p (${MAX_NOTEBOOKS} ta) — avval keraksizini panelda o'chiring`;
  if (staff.list(bizId).length + spec.people.filter(p => p.startsWith(NEW)).length > MAX_STAFF) return `Ko'pi bilan ${MAX_STAFF} ta xodim qo'shiladi`;
  return null;
}

export interface NotebookDecision { ok: boolean; text: string; card: NotebookCard | null; notebook?: NotebookRecord }
const CLOSED: Record<RuleDraftStatus, string> = {
  pending: '', approved: 'Bu daftar allaqachon ochilgan', rejected: 'Bu daftar rad etilgan', expired: 'Bu karta eskirgan — daftarni qaytadan ayting', superseded: 'Bu karta tuzatilgan — pastdagi yangisini bosing',
};

/** Egasining javobi. Muammo chiqsa — sababi aytiladi, karta ochiq qoladi */
export function decideNotebook(bizId: string, id: string, yes: boolean, now = Date.now()): NotebookDecision {
  const r = row(bizId, id), shown = r && view(r, now);
  if (!r || !shown) return { ok: false, text: 'Bu karta eskirgan', card: null };
  if (shown.status !== 'pending') return { ok: false, text: CLOSED[shown.status], card: shown };
  if (!yes) {
    settle(id, 'rejected', now);
    return { ok: true, text: r.replacesId ? "O'zgartirilmadi" : 'Daftar ochilmadi', card: notebookDrafts.get(bizId, id, now) };
  }
  const problem = notebookProblem(bizId, r.spec, r.replacesId);
  if (problem) return { ok: false, text: problem, card: shown };
  // Ikki marta bosilsa (Telegram va panel birga) — bitta daftar, bitta yangi xodim
  const notebook = sql.tx(() => {
    if (!settle(id, 'approved', now)) return null;
    const people = [...new Set(r.spec.people.map(p => (p.startsWith(NEW) ? staff.create(bizId, p.slice(NEW.length), 'worker').id : p)))];
    const spec = { ...r.spec, people }, made = r.replacesId ? notebooks.change(bizId, r.replacesId, spec) : notebooks.create(bizId, spec);
    sql.run('UPDATE notebook_drafts SET spec = ?, notebook_id = ? WHERE id = ?', JSON.stringify(spec), made?.id ?? null, id);
    return made;
  });
  if (!notebook) return { ok: false, text: CLOSED.approved, card: notebookDrafts.get(bizId, id, now) };
  return { ok: true, text: r.replacesId ? `O'zgartirildi: ${notebook.name}` : `Ochildi: ${notebook.name}`, card: notebookDrafts.get(bizId, id, now), notebook };
}

// ─── Telegram kartasi ─────────────────────────────────────────────────────────

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const state = (c: NotebookCard): string => ({
  pending: c.replaces ? "Hali o'zgarmadi — «Ha» bossangiz o'zgaradi. Tuzatish uchun yozing yoki ayting." : 'Hali ochilmagan — «Ha» bossangiz ochiladi. Tuzatish uchun yozing yoki ayting.',
  approved: `✅ ${c.replaces ? "O'zgartirildi" : 'Ochildi'}. Hisobini mendan so'raysiz yoki panelda «Daftarlar» sahifasida ko'rasiz.`,
  rejected: c.replaces ? "✖️ O'zgartirilmadi" : '✖️ Ochilmadi', expired: '⌛ Eskirgan', superseded: '✏️ Tuzatildi — yangi karta pastda',
}[c.status]);

export const notebookHtml = (c: NotebookCard): string => [
  `📒 <b>${esc(c.name)}</b>${c.replaces ? ` <i>(«${esc(c.replaces)}» daftari o'zgaradi)</i>` : ''}`, ...(c.purpose ? [esc(c.purpose)] : []), '',
  ...c.columns.map((x, i) => `${i + 1}. ${esc(x)}`), '',
  `👤 ${esc(c.who.join(', '))}`, `🕒 ${esc(c.when)}`,
  ...(c.note ? ['', `💡 ${esc(c.note)}`] : []),
  '', `<i>${state(c)}</i>`,
].join('\n');

export const notebookKeyboard = (c: NotebookCard): InlineKeyboardMarkup | undefined => (c.status !== 'pending' ? undefined : { inline_keyboard: [[
  { text: c.replaces ? "✅ Ha, o'zgarsin" : '✅ Ha, ochilsin', callback_data: `${NOTEBOOK_YES}|${c.id}` }, { text: "✖️ Yo'q", callback_data: `${NOTEBOOK_NO}|${c.id}` },
]] });

/** Egasi xodimga shundayligicha uzatadigan xabar */
export const inviteText = (bizId: string, notebook: string, link: StaffLink): string =>
  `${link.name}, assalomu alaykum! «${businesses.byId(bizId)?.profile.name ?? ''}» — «${notebook}» daftarini endi Telegram'da yozasiz. Havolani oching va «Start»ni bosing, savollar o'zi keladi:\n${link.url}`;
