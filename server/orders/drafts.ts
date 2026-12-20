/**
 * Suhbatda tuzilgan qoida qoralamasi: egasi «Ha» demaguncha (karta tugmasi yoki aniq og'zaki rozilik — consent.ts) topshiriqlar
 * ro'yxatiga tushmaydi. Karta bir marta hal bo'ladi; «Ha» paytida hammasi qayta tekshiriladi (kamera o'chgan, ro'yxat to'lgan bo'lishi mumkin).
 */
import type { InlineKeyboardMarkup } from 'telegraf/types';
import type { AgentOrder, OrderMember, OrderSpec, RuleDraft, RuleDraftStatus } from '../../src/types';
import { TEAM_NAME, crewHas } from '../../src/lib/crew';
import { KIND_LABEL, specDetails } from '../../src/lib/orders';
import { businesses, cameras, newId, sql, type Row } from '../db';
import { orderProblem, ordersChanged } from './create';
import type { Who } from './history';
import { orders } from './store';
import { forgetWatchCache } from './watch';

/** Karta shuncha vaqt kutadi (dam olish kuni o'tib ketsa ham), keyin eskiradi */
export const DRAFT_TTL_MS = 72 * 3_600_000;
/** Bir biznesda bir vaqtda kutayotgan kartalar (model aylanib qolsa, egasini kartaga ko'mmasin) */
export const MAX_DRAFTS = 12;
/** Telegram tugmalari: yq|<id> — ha, yr|<id> — yo'q */
export const RULE_YES = 'yq', RULE_NO = 'yr';

sql.exec(`CREATE TABLE IF NOT EXISTS order_drafts (
  id TEXT PRIMARY KEY, business_id TEXT NOT NULL, member TEXT NOT NULL, text TEXT NOT NULL, spec TEXT NOT NULL, summary TEXT NOT NULL,
  note TEXT, replaces_id TEXT, replaces_summary TEXT, guarded INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL DEFAULT 'pending',
  owner_message_id INTEGER, created_at TEXT NOT NULL, decided_at TEXT
)`);
sql.exec('CREATE INDEX IF NOT EXISTS order_drafts_biz ON order_drafts (business_id, status, created_at)');

interface DraftRow {
  id: string; businessId: string; member: OrderMember; text: string; spec: OrderSpec; summary: string; note: string | null;
  replacesId: string | null; replacesSummary: string | null;
  /** Begona matn o'qilgan javobda tuzilgan: og'zaki «ha» yetmaydi, faqat tugma */
  guarded: boolean; status: RuleDraftStatus; ownerMessageId: number | null; createdAt: string;
}
const toRow = (r: Row): DraftRow => ({
  id: String(r.id), businessId: String(r.business_id), member: String(r.member) as OrderMember, text: String(r.text), spec: JSON.parse(String(r.spec)) as OrderSpec,
  summary: String(r.summary), note: sql.str(r.note), replacesId: sql.str(r.replaces_id), replacesSummary: sql.str(r.replaces_summary),
  guarded: !!r.guarded, status: String(r.status) as RuleDraftStatus, ownerMessageId: sql.num(r.owner_message_id), createdAt: String(r.created_at),
});
const expired = (r: DraftRow, now: number) => r.status === 'pending' && now - Date.parse(r.createdAt) > DRAFT_TTL_MS;

const view = (r: DraftRow, now: number): RuleDraft => ({
  id: r.id, member: r.member, text: r.text, summary: r.summary, when: `${KIND_LABEL[r.spec.kind]} · ${specDetails(r.spec, cameras.list(r.businessId))}`,
  note: r.note, replaces: r.replacesSummary, status: expired(r, now) ? 'expired' : r.status, createdAt: r.createdAt,
});

const row = (bizId: string, id: string) => sql.one('SELECT * FROM order_drafts WHERE business_id = ? AND id = ?', toRow, bizId, id) ?? null;
const pendingRows = (bizId: string, now = Date.now()) =>
  sql.many("SELECT * FROM order_drafts WHERE business_id = ? AND status = 'pending' ORDER BY created_at", toRow, bizId).filter(r => !expired(r, now));
const settle = (id: string, status: RuleDraftStatus, now = Date.now()) =>
  Number(sql.run("UPDATE order_drafts SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'", status, new Date(now).toISOString(), id).changes) > 0;

export interface NewDraft { member: OrderMember; text: string; spec: OrderSpec; summary: string; note: string | null; replaces: AgentOrder | null; guarded: boolean }

export const ruleDrafts = {
  row,
  get: (bizId: string, id: string, now = Date.now()): RuleDraft | null => { const r = row(bizId, id); return r && view(r, now); },
  pending: pendingRows,
  create(bizId: string, d: NewDraft): RuleDraft {
    const id = newId(10);
    sql.run('INSERT INTO order_drafts (id, business_id, member, text, spec, summary, note, replaces_id, replaces_summary, guarded, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id, bizId, d.member, d.text, JSON.stringify(d.spec), d.summary, d.note, d.replaces?.id ?? null, d.replaces?.summary ?? null, d.guarded ? 1 : 0, sql.nowIso());
    return ruleDrafts.get(bizId, id)!;
  },
  /** Egasi tuzatdi yoki aynan shu qoida qayta tuzildi: eski karta yopiladi */
  supersede: (id: string) => settle(id, 'superseded'),
  setOwnerMessage: (bizId: string, id: string, messageId: number) => sql.run('UPDATE order_drafts SET owner_message_id = ? WHERE business_id = ? AND id = ?', messageId, bizId, id),
};

/** rule null — bunday karta yo'q (begona yoki o'chgan) */
export interface RuleDecision { ok: boolean; text: string; rule: RuleDraft | null; order?: AgentOrder }

const CLOSED: Record<RuleDraftStatus, string> = {
  pending: '', approved: 'Bu qoida allaqachon yoqilgan', rejected: 'Bu qoida rad etilgan', expired: "Bu karta eskirgan — qoidani qaytadan ayting", superseded: "Bu qoida tuzatilgan — pastdagi yangi kartani bosing",
};

/** Egasining javobi. Muammo chiqsa (kamera o'chgan, ro'yxat to'la) — sababi aytiladi, karta ochiq qoladi: tuzatib, qayta bosadi */
export function decideRule(bizId: string, id: string, yes: boolean, who: Who, now = Date.now()): RuleDecision {
  const r = row(bizId, id), shown = r && view(r, now);
  if (!r || !shown) return { ok: false, text: 'Bu karta eskirgan', rule: null };
  if (shown.status !== 'pending') return { ok: false, text: CLOSED[shown.status], rule: shown };
  if (!yes) {
    settle(id, 'rejected', now);
    return { ok: true, text: 'Qoida yoqilmadi', rule: ruleDrafts.get(bizId, id, now) };
  }
  const biz = businesses.byId(bizId);
  const old = r.replacesId ? orders.get(bizId, r.replacesId) : null;
  const problem = !biz || !crewHas(biz, r.member) ? `${TEAM_NAME[r.member]} jamoada yo'q — avval «+ Xodim qo'shish» orqali jamoaga oling`
    : orderProblem(bizId, r.member, r.text, r.spec, old);
  if (problem) return { ok: false, text: problem, rule: shown };
  // Ikki marta bosilsa (Telegram va panel birga) — bitta qoida. O'zgartirish — o'sha qoidaning o'zida: tarixi (oldin nima edi) uzilmaydi
  const order = sql.tx(() => {
    if (!settle(id, 'approved', now)) return null;
    return old ? orders.change(bizId, old.id, r, who) : orders.create(bizId, r.member, r.text, r.spec, r.summary, who);
  });
  if (!order) return { ok: false, text: CLOSED.approved, rule: ruleDrafts.get(bizId, id, now) };
  // Doimiy ko'rsatma suhbat ko'rsatmasida turadi — yangi suhbat kerak; jadval va kamera qoidasiga suhbatni uzish shart emas
  if (r.spec.kind === 'standing' || old?.spec.kind === 'standing') ordersChanged(bizId, old?.id);
  else forgetWatchCache(old?.id);
  return { ok: true, text: `Yoqildi: ${r.summary}`, rule: ruleDrafts.get(bizId, id, now), order };
}

// ─── Telegram kartasi ─────────────────────────────────────────────────────────

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const STATE: Record<RuleDraftStatus, string> = {
  pending: "Hali ishlamayapti — «Ha» bossangiz yoqiladi. O'zgartirish uchun yozing yoki ayting.",
  approved: "✅ Yoqildi. To'xtatish uchun «shu qoidani to'xtat» deng.", rejected: '✖️ Yoqilmadi', expired: '⌛ Eskirgan', superseded: '✏️ Tuzatildi — yangi karta pastda',
};

export const ruleHtml = (r: RuleDraft): string => [
  `🧩 <b>${esc(r.summary)}</b>`, '',
  `👤 ${esc(TEAM_NAME[r.member])}`, `🕒 ${esc(r.when)}`, `📝 «${esc(r.text)}»`,
  ...(r.replaces ? [`🔁 O'rniga olib tashlanadi: ${esc(r.replaces)}`] : []),
  ...(r.note ? ['', `💡 ${esc(r.note)}`] : []),
  '', `<i>${STATE[r.status]}</i>`,
].join('\n');

export const ruleKeyboard = (r: RuleDraft): InlineKeyboardMarkup | undefined => (r.status !== 'pending' ? undefined : { inline_keyboard: [[
  { text: '✅ Ha, yoqilsin', callback_data: `${RULE_YES}|${r.id}` }, { text: "✖️ Yo'q", callback_data: `${RULE_NO}|${r.id}` },
]] });
