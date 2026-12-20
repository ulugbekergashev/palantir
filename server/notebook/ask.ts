/**
 * Daftar savollari Telegram'da: xodim (yoki egasi) ustunlarga birma-bir javob beradi — yozib, ovoz bilan yoki tugma bilan.
 * Bitta chatda bir vaqtda bitta savol ochiq, qolgan daftarlar navbatda. Holat har doim javob yuborishdan OLDIN bazaga yoziladi:
 * ketma-ket ikki xabar kelsa ham ikkinchisi keyingi ustunga tushadi, kompyuter o'chib yonsa ham savol joyidan davom etadi.
 * AI qatnashmaydi: son taxmin qilinmaydi, shubhali bo'lsa — tugma bilan so'raladi (answer.ts).
 */
import type { NoteColumn, NoteRow, NoteValue } from '../../src/types';
import { OWNER, counted, valueText } from '../../src/lib/notebook';
import { addDays, iso } from '../../src/lib/week';
import { isBlockedError } from '../inbox/tgErrors';
import { fitsColumn, parseAnswer, splitAnswers } from './answer';
import { ASK_CODE, DAY_CODE, doneKeyboard, esc, headOf, menuOf, pickKeyboard, questionHtml, questionKeyboard, rowHtml, say, settleQuestion } from './askView';
import { asks, notebooks, personByChat, personOf, rows, type AskRecord, type NotebookRecord, type Person } from './store';

/** Javobsiz qolgan savolga shuncha vaqt kech javob berish mumkin */
const LATE_MS = 36 * 3_600_000;
/** Xodim o'z yozuvini shuncha kun tuzata oladi; keyin — faqat egasi */
const FIX_DAYS = 3;

async function sendQuestion(n: NotebookRecord, a: AskRecord, p: Person, head = '', silent = false): Promise<void> {
  const id = await say(a.chatId!, questionHtml(n, a, p, head), questionKeyboard(n, a), silent), cur = asks.get(a.id);
  // Javob savol yetib borguncha kelib bo'lgan bo'lishi mumkin: keyingi savolning xabarini eskisi bosib ketmasin
  if (cur?.status === 'open' && cur.step === a.step) asks.patch(a.id, { messageId: id });
}

/** Bot bu odamga yoza olmaydi: bloklagan, akkauntini o'chirgan yoki botni ochmagan */
const gone = (e: unknown): boolean => isBlockedError(e) || /user is deactivated|chat not found/i.test(String((e as Error)?.message ?? e));

/** Chatdagi navbat: ochiq savol bo'lmasa — keyingi daftar so'raladi */
export async function pump(chatId: string, now = new Date()): Promise<void> {
  if (asks.openIn(chatId)) return;
  const next = asks.nextQueued(chatId);
  if (!next) return;
  const n = notebooks.get(next.businessId, next.notebookId), p = personOf(next.businessId, next.personId);
  const filled = n && !next.rowId && n.mode === 'daily' ? rows.of(n.id, next.personId, next.day) : null;
  if (!n?.active || !p?.chatId || !n.columns[next.step] || filled) {
    asks.patch(next.id, filled ? { status: 'done', rowId: filled.id } : { status: 'closed' });
    return pump(chatId, now);
  }
  const a = asks.patch(next.id, { status: 'open', askedAt: now.toISOString(), remindedAt: null, chatId: p.chatId });
  try {
    await sendQuestion(n, a, p);
  } catch (e) {
    if (gone(e)) { asks.patch(a.id, { status: 'unreachable' }); return; }
    asks.patch(a.id, { status: 'queued', askedAt: null });
    throw e;
  }
}

/** Eslatma: o'sha savol yana bir marta */
export async function remind(a: AskRecord, now: Date, silent: boolean): Promise<void> {
  const t = turnOf(a);
  if (!t?.p.chatId) return;
  const fresh = asks.patch(a.id, { remindedAt: now.toISOString() });
  await sendQuestion(t.n, fresh, t.p, '⏰ <b>Eslatma</b> — javobingizni kutyapman', silent);
}

// ─── Javob ────────────────────────────────────────────────────────────────────

interface Turn { n: NotebookRecord; a: AskRecord; p: Person }
const turnOf = (a: AskRecord | null): Turn | null => {
  const n = a && notebooks.get(a.businessId, a.notebookId), p = a && personOf(a.businessId, a.personId);
  return a && n && p && n.columns[a.step] ? { n, a, p } : null;
};
const opened = (a: AskRecord, now: Date): AskRecord => asks.patch(a.id, { status: 'open', askedAt: now.toISOString(), remindedAt: null });

function write({ n, a, p }: Turn, all: NoteRow['values'], changed: NoteRow['values']): NoteRow | null {
  const who = { by: p.name, via: 'telegram' as const };
  if (a.rowId) return rows.edit(n.businessId, a.rowId, changed, who);
  if (Object.values(all).every(v => v === null || v === undefined)) return null;
  // Shu orada egasi yozib qo'ygan bo'lishi mumkin: kunlik daftarda ikkinchi yozuv hisobni ikkilantirardi
  const same = n.mode === 'daily' ? rows.of(n.id, p.id, a.day) : null;
  return same ? rows.edit(n.businessId, same.id, all, who) : rows.add(n.businessId, n.id, a.day, all, { id: p.id, name: p.name }, 'telegram');
}

/** Qiymat qabul qilindi: keyingi savol yoki yozuv. Baza — darhol, xabarlar — keyin */
async function accept(t: Turn, values: NoteRow['values'], step: number, now: Date): Promise<void> {
  const { n, a, p } = t, c = n.columns[a.step], chat = p.chatId!, all = { ...a.values, ...values };
  const shown = `${headOf(n, a.day)} — ${esc(c.name)}: <b>${esc(valueText(c, values[c.id]))}</b>`;
  if (!a.rowId && step < n.columns.length) {
    const next = asks.patch(a.id, { values: all, step, doubt: null, messageId: null, askedAt: now.toISOString(), remindedAt: null });
    settleQuestion(chat, a.messageId, shown);
    return sendQuestion(n, next, p);
  }
  const row = write(t, all, values);
  asks.patch(a.id, row ? { status: 'done', values: all, rowId: row.id, doubt: null } : { status: 'skipped', doubt: null });
  settleQuestion(chat, a.messageId, shown);
  await say(chat, row ? `✅ Yozildi.\n${rowHtml(n, row)}` : `${headOf(n, a.day)}\nHammasi bo'sh — yozuv qo'shilmadi.`, row ? doneKeyboard(n, a) : undefined);
  await pump(chat, now);
}

const historyOf = (n: NotebookRecord, c: NoteColumn, p: Person, rowId: string | null): number[] => (n.mode === 'daily' ? rows.history(n.id, c, p.id, rowId) : []);

interface Doubt { options: number[]; why: string }
/** Hammasi bitta xabarda: har qiymat o'z ustuniga mos kelsagina shunday o'qiladi */
function allAtOnce({ n, a, p }: Turn, text: string): { values: NoteRow['values']; step: number; doubt: Doubt | null } | null {
  if (a.step !== 0 || a.rowId || a.doubt) return null;
  // Faqat matnli daftarda vergul — ro'yxat emas, gapning o'zi bo'lishi mumkin
  const plainText = n.columns.every(c => c.type === 'text') && !/[\r\n;]/.test(text), parts = plainText ? null : splitAnswers(text, n.columns.length);
  if (!parts) return null;
  const values: NoteRow['values'] = {};
  let stop: { step: number; doubt: Doubt } | null = null;
  for (const [i, part] of parts.entries()) {
    const r = parseAnswer(n.columns[i], part, historyOf(n, n.columns[i], p, null));
    if (r.kind === 'bad') return null;
    if (r.kind === 'doubt') stop ??= { step: i, doubt: { options: r.options, why: r.why } };
    else if (!stop) values[n.columns[i].id] = r.value;
  }
  return { values, step: stop?.step ?? parts.length, doubt: stop?.doubt ?? null };
}

/** Shubhali son: qaysi biri ekani tugma bilan so'raladi */
async function askDoubt({ n, a, p }: Turn, d: Doubt, values: NoteRow['values'], step: number, now: Date): Promise<void> {
  const next = asks.patch(a.id, { values: { ...a.values, ...values }, step, doubt: d.options, messageId: null, askedAt: now.toISOString() });
  settleQuestion(p.chatId!, a.messageId, headOf(n, a.day));
  await sendQuestion(n, next, p, `❓ ${esc(d.why)}. «${esc(n.columns[step].name)}» — to'g'ri tushundimmi?`);
}

async function answer(t: Turn, text: string, now: Date): Promise<void> {
  const { n, a, p } = t, c = n.columns[a.step], whole = allAtOnce(t, text);
  if (whole) return whole.doubt ? askDoubt(t, whole.doubt, whole.values, whole.step, now) : accept(t, whole.values, whole.step, now);
  const one = parseAnswer(c, text, historyOf(n, c, p, a.rowId));
  if (one.kind === 'bad') { await say(p.chatId!, esc(one.why)); return; }
  if (one.kind === 'ok') return accept(t, { [c.id]: one.value }, a.step + 1, now);
  // «Qaysi biri?» degan savolga yana o'sha sonni yozdi — demak to'g'ri
  const typed = one.options.at(-1)!;
  return a.doubt?.includes(typed) ? accept(t, { [c.id]: typed }, a.step + 1, now) : askDoubt(t, one, {}, a.step, now);
}

/** Shu chatda javob kutilayotgan (yoki kech javobi qabul qilinadigan) savol bormi */
export const awaitsNote = (chatId: string, now = new Date()): boolean => !!(asks.openIn(chatId) ?? asks.missedIn(chatId, new Date(now.getTime() - LATE_MS).toISOString()));

/**
 * Chatdagi matn (yoki ovozdan olingan matn) ochiq savolga javobmi. Xodimda — ochiq savol bo'lsa, ha. Egasi yordamchi bilan ham
 * gaplashadi: uning gapi faqat savolga «Reply» bo'lsa yoki savoldan keyin darhol sof qiymat («12», «450 ming», «ha») yozilsa — javob.
 * lastTalkAt — egasi bilan suhbatning oxirgi gapi qachon bo'lgan
 */
export async function noteAnswer(chatId: string, text: string, opts: { replyTo?: number; lastTalkAt?: string | null } = {}, now = new Date()): Promise<boolean> {
  if (/^\s*\//.test(text)) return false;
  const open = asks.openIn(chatId), late = open ? null : asks.missedIn(chatId, new Date(now.getTime() - LATE_MS).toISOString()), t = turnOf(open ?? late);
  if (!t?.n.active || !t.p.chatId) return false;
  const c = t.n.columns[t.a.step], replied = !!opts.replyTo && opts.replyTo === t.a.messageId;
  if (t.p.id === OWNER) {
    const fresh = !opts.lastTalkAt || !t.a.askedAt || t.a.askedAt > opts.lastTalkAt;
    if (!replied && (opts.replyTo || !fresh || !fitsColumn(c, text))) return false;
  } else if (late && !replied && !fitsColumn(c, text) && !allAtOnce(t, text)) return false;
  await answer(late ? { ...t, a: opened(late, now) } : t, text, now);
  return true;
}

/** Hisoblanadigan hamma katak to'lganmi: chala yozuvda xodimdan qolgani baribir so'raladi */
export const isComplete = (n: NotebookRecord, row: NoteRow): boolean => n.columns.filter(counted).every(c => row.values[c.id] !== null && row.values[c.id] !== undefined);

/** Yozuvni egasi qo'ydi (suhbatda yoki panelda): shu kungi savol yopiladi — xodim ikkinchi marta yozib yurmasin */
export function writtenByOwner(n: NotebookRecord, row: NoteRow, now = new Date()): void {
  if (!isComplete(n, row)) return;
  const chatId = personOf(n.businessId, row.personId)?.chatId, open = chatId ? asks.openIn(chatId) : null;
  asks.settle(n.id, row.personId, row.day, row.id);
  if (!chatId || open?.notebookId !== n.id || open.day !== row.day) return;
  settleQuestion(chatId, open.messageId, `✅ Rahbar yozib qo'ydi.\n${rowHtml(n, row)}`);
  void pump(chatId, now).catch((e: Error) => console.error('[daftar] navbat:', e.message));
}

// ─── Tugmalar ─────────────────────────────────────────────────────────────────

const STALE = 'Bu savolga javob berilgan', OLD = 'Bu tugma eskirgan';
/** Ochiq savol chetga qo'yiladi (navbatga qaytadi), bosilgani darhol so'raladi */
function makeRoom(chatId: string, exceptId = ''): void {
  const open = asks.openIn(chatId);
  if (open && open.id !== exceptId) asks.patch(open.id, { status: 'queued', messageId: null });
}
const canFix = (p: Person, row: NoteRow, now: Date): boolean => p.id === OWNER || row.day >= iso(addDays(now, -FIX_DAYS));

/** Savol tugmasi. null — bizniki emas; aks holda — tepada ko'rinadigan qisqa javob */
export async function noteButton(chatId: string, code: string, id: string, arg: string, messageId: number | null, now = new Date()): Promise<string | null> {
  if (code !== ASK_CODE && code !== DAY_CODE) return null;
  const me = personByChat(chatId);
  if (!me) return OLD;
  if (code === DAY_CODE) {
    const n = notebooks.get(me.bizId, id);
    if (!n?.active || !n.people.includes(me.person.id) || !/^\d{4}-\d{2}-\d{2}$/.test(arg) || arg > iso(now)) return OLD;
    await begin(n, me.person, arg, now);
    return '📒';
  }
  const a = asks.get(id), t = a?.businessId === me.bizId && a.personId === me.person.id ? turnOf(a) : null, m = /^(\d*)([a-z])(\d*)$/.exec(arg);
  if (!t || !m) return OLD;
  const [, step, verb, num] = m;
  if (!step) return finished(t, verb, Number(num), messageId, now);
  const waiting = t.a.status === 'open' || t.a.status === 'missed' || t.a.status === 'queued';
  return waiting && t.n.active && Number(step) === t.a.step ? pressed(t, verb, Number(num), messageId, now) : STALE;
}

async function pressed({ n, a: was, p }: Turn, verb: string, num: number, messageId: number | null, now: Date): Promise<string> {
  const chatId = p.chatId!, c = n.columns[was.step];
  if (was.status !== 'open') makeRoom(chatId, was.id);
  const a = { ...(was.status === 'open' ? was : opened(was, now)), messageId: messageId ?? was.messageId, chatId }, t = { n, a, p };
  const take = async (value: NoteValue): Promise<string> => { await accept(t, { [c.id]: value }, a.step + 1, now); return valueText(c, value); };
  const close = async (status: 'skipped' | 'closed', said: string): Promise<string> => {
    asks.patch(a.id, { status, doubt: null });
    settleQuestion(chatId, a.messageId, `${headOf(n, a.day)}\n${said}`);
    await pump(chatId, now);
    return said;
  };
  if (verb === 'x' && !a.rowId) return close('skipped', "⏭ Ma'lumot yo'q deb belgilandi");
  if (verb === 'c' && a.rowId) return close('closed', "O'zgartirilmadi");
  if (verb === 's') return take(null);
  if (verb === 'y' || verb === 'n') return c.type === 'yesno' ? take(verb === 'y' ? 1 : 0) : STALE;
  if (verb === 'o' && c.type === 'choice' && c.options[num] !== undefined) return take(c.options[num]);
  if (verb === 'd' && a.doubt?.[num] !== undefined) return take(a.doubt[num]);
  if (verb !== 'r') return STALE;
  const next = asks.patch(a.id, { doubt: null });
  settleQuestion(chatId, a.messageId, questionHtml(n, next, p, ''), questionKeyboard(n, next));
  return "To'g'ri sonni yozing";
}

/** Yozilgan yozuv ostidagi tugmalar: tuzatish (qaysi ustun) va yana yozish */
async function finished({ n, a, p }: Turn, verb: string, num: number, messageId: number | null, now: Date): Promise<string> {
  const chatId = p.chatId!, row = a.rowId ? rows.get(n.businessId, a.rowId) : null;
  if (!n.active) return "Bu daftar to'xtatilgan";
  if (verb === 'm') { makeRoom(chatId); await start(n, p, iso(now), null, now); return '➕'; }
  if (!row) return "Bu yozuv o'chirilgan";
  if (!canFix(p, row, now)) return `${FIX_DAYS} kundan eski yozuvni faqat rahbar o'zgartiradi`;
  if (verb === 'b') { settleQuestion(chatId, messageId, `✅ Yozildi.\n${rowHtml(n, row)}`, doneKeyboard(n, a)); return '↩️'; }
  if (verb === 'e' && n.columns.length > 1) { settleQuestion(chatId, messageId, `${rowHtml(n, row)}\n\nQaysi birini tuzatamiz?`, pickKeyboard(n, a)); return '✏️'; }
  const step = verb === 'e' ? 0 : verb === 'f' ? num : -1;
  if (!n.columns[step]) return OLD;
  settleQuestion(chatId, messageId, rowHtml(n, row));
  makeRoom(chatId);
  await start(n, p, row.day, { rowId: row.id, step }, now);
  return '✏️';
}

/** O'zi boshlagan savol: yangi yozuv yoki bitta ustunni tuzatish */
async function start(n: NotebookRecord, p: Person, day: string, fix: { rowId: string; step: number } | null, now: Date): Promise<void> {
  const a = asks.create({ businessId: n.businessId, notebookId: n.id, personId: p.id, chatId: p.chatId, day, source: 'self', status: 'queued', rowId: fix?.rowId ?? null }, now);
  await sendQuestion(n, asks.patch(a.id, { status: 'open', askedAt: now.toISOString(), step: fix?.step ?? 0 }), p);
}

/** Shu kun uchun: yozilgan bo'lsa — yozuvning o'zi (tuzatish tugmasi bilan), yozilmagan bo'lsa — savol */
async function begin(n: NotebookRecord, p: Person, day: string, now: Date): Promise<void> {
  const chatId = p.chatId!, row = n.mode === 'daily' ? rows.of(n.id, p.id, day) : null;
  if (row) {
    const a = asks.create({ businessId: n.businessId, notebookId: n.id, personId: p.id, chatId, day, source: 'self', status: 'done', rowId: row.id }, now);
    await say(chatId, `✅ Yozilgan.\n${rowHtml(n, row)}`, doneKeyboard(n, a));
    return;
  }
  const open = asks.openIn(chatId);
  if (open?.notebookId === n.id && open.day === day && !open.rowId) return sendQuestion(n, opened(open, now), p);
  makeRoom(chatId);
  const known = n.mode === 'daily' ? asks.scheduled(n.id, p.id, day) : null;
  if (!known || known.status === 'done' || known.status === 'closed') return start(n, p, day, null, now);
  await sendQuestion(n, asks.patch(known.id, { status: 'open', askedAt: now.toISOString(), remindedAt: null, chatId, ...(n.columns[known.step] ? {} : { step: 0 }) }), p);
}

/** /daftar: shu odam to'ldiradigan daftarlar. Bittasi bo'lib, bugun yozilmagan bo'lsa — darhol so'raladi */
export async function noteMenu(chatId: string, now = new Date()): Promise<boolean> {
  const me = personByChat(chatId);
  if (!me) return false;
  const menu = menuOf(me.bizId, me.person, now);
  if (menu.only) { await begin(menu.only.n, me.person, menu.only.day, now); return true; }
  await say(chatId, menu.html, menu.keyboard);
  return true;
}
