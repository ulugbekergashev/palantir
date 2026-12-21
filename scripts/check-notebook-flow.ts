/**
 * Palantir daftari — butun yo'l soxta Telegram bilan (AI'siz): gap → karta → «Ha» → xodim ulanadi → vaqtida so'raladi → javob yoziladi →
 * hisob chiqadi. Asosiy savol: egasi ko'radigan son to'g'rimi va yetishmagani yashirilmaganmi.
 * Ishga tushirish: npm run test:notebooks
 */
import './isolate';
import assert from 'node:assert/strict';
import type { InlineKeyboardMarkup } from 'telegraf/types';
import type { Artifact } from '../src/types';
import type { ToolCtx } from '../server/toolkit';

const { businesses, sql } = await import('../server/db');
const { emptyBusiness } = await import('../server/validate');
const { setTeamOutlet } = await import('../server/requests/index');
const { setOwnerOutlet } = await import('../server/inbox/core');
const { staff } = await import('../server/requests/store');
const { runTool } = await import('../server/tools');
const { asks, notebooks, rows } = await import('../server/notebook/store');
const { tickNotebooks } = await import('../server/notebook/run');
const { noteAnswer, noteButton, noteMenu } = await import('../server/notebook/ask');
const { decideNotebook, notebookDrafts, notebookHtml } = await import('../server/notebook/drafts');
const { reportOf } = await import('../server/notebook/report');
const { notebooksBlock } = await import('../server/notebook/tools');
const { detailOf } = await import('../server/notebook/view');
const { notebookEvening, notebookMorning, notebookWeek } = await import('../server/notebook/digest');
const { staffMay } = await import('../server/access');
const { setBotIdentity } = await import('../server/botIdentity');

let failed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).stack?.split('\n').slice(0, 10).join('\n    ')}`);
  }
}

// ─── Soxta Telegram ───────────────────────────────────────────────────────────

interface Sent { chat: string; id: number; html: string; keyboard?: InlineKeyboardMarkup }
let sent: Sent[] = [], told: string[] = [], nextId = 100, blocked = new Set<string>();
setTeamOutlet({
  async send(chat, html, keyboard) {
    if (blocked.has(chat)) throw new Error('403: Forbidden: bot was blocked by the user');
    const m = { chat, id: nextId++, html, keyboard };
    sent.push(m);
    return m.id;
  },
  async edit(chat, id, html, keyboard) { sent = sent.map(m => (m.chat === chat && m.id === id ? { ...m, html, keyboard } : m)); },
});
setOwnerOutlet({ notify: async (_b: unknown, html: string) => { told.push(html); return 1; }, edit: async () => {}, sendFile: async () => {}, sendPhoto: async () => 1 } as unknown as Parameters<typeof setOwnerOutlet>[0]);
setBotIdentity({ username: 'palantir_sinov_bot', name: 'Palantir' });
const last = (chat: string): Sent => { const m = sent.filter(x => x.chat === chat).at(-1); assert.ok(m, `${chat}: xabar kelmagan`); return m; };
const plain = (html: string): string => html.replace(/<[^>]+>/g, '');
const press = (chat: string, label: string, now: Date, from = last(chat)): Promise<string | null> => {
  const b = from.keyboard?.inline_keyboard.flat().find(x => x.text.includes(label)) as { callback_data: string } | undefined;
  assert.ok(b, `«${label}» tugmasi yo'q: ${JSON.stringify(from.keyboard)}`);
  const [code, id, arg = ''] = b.callback_data.split('|');
  assert.ok(b.callback_data.length <= 64, 'Telegram tugma ma\'lumoti 64 belgidan oshmaydi');
  return noteButton(chat, code, id, arg, from.id, now);
};

// ─── Sahna ────────────────────────────────────────────────────────────────────

const OWNER_CHAT = '1', AZIZ = '20', VALI = '30';
let seq = 0;
const scene = () => {
  const biz = businesses.create(`daftar-${++seq}`, 'x', emptyBusiness('Kofe Uyi', 'xizmat'));
  businesses.update(biz.id, { ownerChatId: `${OWNER_CHAT}${seq}` });
  // Oldingi sahnalarning daftarlari jadvalda qatnashmasin
  sql.run('UPDATE notebooks SET active = 0'); sql.run("UPDATE notebook_asks SET status = 'closed'");
  sent = []; told = []; blocked = new Set();
  return { biz: businesses.byId(biz.id)!, owner: `${OWNER_CHAT}${seq}`, aziz: `${AZIZ}${seq}`, vali: `${VALI}${seq}` };
};
/** Mahalliy vaqt: at('06-21 21:00') */
const at = (s: string): Date => { const [d, t] = s.split(' '), [m, day] = d.split('-').map(Number), [h, min] = t.split(':').map(Number); return new Date(2026, m - 1, day, h, min); };
const turn = (biz: { id: string }, said: string, extra: Partial<ToolCtx> = {}): ToolCtx => ({ biz: businesses.byId(biz.id)!, artifacts: [] as Artifact[], ownerNow: `[2026-06-21 10:00]\n${said}`, ownerSaid: said, ...extra });
const call = async (name: string, input: Record<string, unknown>, ctx: ToolCtx): Promise<Record<string, any>> => { const o = await runTool(name, input, ctx); assert.equal(o.isError, false, o.content); return JSON.parse(o.content) as Record<string, any>; };
const refuse = async (name: string, input: Record<string, unknown>, ctx: ToolCtx): Promise<string> => { const o = await runTool(name, input, ctx); assert.equal(o.isError, true, `rad etilishi kerak edi: ${o.content}`); return o.content; };
const SALES = { name: 'Kunlik savdo', mode: 'daily', columns: [{ name: 'Kofe', type: 'number', unit: 'dona' }, { name: 'Tushum', type: 'money' }], who: ['Aziz'], at: '21:00' };
/** Daftar ochiq, Aziz ulangan. Jadval 12-01 dan sanaladi */
const opened = async (spec: Record<string, unknown> = SALES) => {
  const s = scene(), p = await call('propose_notebook', spec, turn(s.biz, 'savdoni yozib bor')), d = decideNotebook(s.biz.id, p.draft_id, true);
  assert.ok(d.ok && d.notebook, d.text);
  sql.run('UPDATE notebooks SET ask_since = ? WHERE id = ?', at('06-01 08:00').toISOString(), d.notebook.id);
  const person = (name: string) => staff.list(s.biz.id).find(x => x.name === name)!;
  if (person('Aziz')) staff.link(person('Aziz').id, s.aziz, null);
  if (person('Vali')) staff.link(person('Vali').id, s.vali, null);
  return { ...s, nb: notebooks.get(s.biz.id, d.notebook.id)!, person };
};
const write = async (chat: string, text: string, now: Date, o = {}): Promise<void> => assert.equal(await noteAnswer(chat, text, o, now), true, `javob qabul qilinmadi: ${text}`);

console.log('Gapdan daftar');
await check('karta chiqadi, «Ha»gacha hech narsa ochilmaydi va hech kimdan so\'ralmaydi; keyin xodim qo\'shiladi va havolasi beriladi', async () => {
  const { biz } = scene(), ctx = turn(biz, 'kofe va tushumni yozib bor, Aziz yozadi');
  const p = await call('propose_notebook', { ...SALES, purpose: 'Har kuni nechta sotilgani', advice: 'Yopilishidan oldin so\'rayman' }, ctx);
  const card = ctx.artifacts[0]; assert.ok(card.type === 'notebook'); assert.equal(card.card.columns.length, 2); assert.match(card.card.who[0], /Aziz \(yangi/); assert.equal(card.card.when, 'har kuni, 21:00');
  assert.equal(notebooks.list(biz.id).length, 0); assert.equal(staff.list(biz.id).length, 0);
  await tickNotebooks(at('06-21 21:01')); assert.equal(sent.length, 0);
  const d = decideNotebook(biz.id, p.draft_id, true); assert.ok(d.ok);
  const aziz = staff.list(biz.id)[0]; assert.equal(aziz.name, 'Aziz'); assert.equal(aziz.role, 'worker');
  assert.equal(d.card!.links![0].url, `https://t.me/palantir_sinov_bot?start=s-${aziz.linkCode}`); assert.match(notebookHtml(d.card!), /✅ Ochildi/);
  assert.equal(decideNotebook(biz.id, p.draft_id, true).ok, false, 'ikkinchi marta bosilsa — yana ochilmaydi'); assert.equal(notebooks.list(biz.id).length, 1); assert.equal(staff.list(biz.id).length, 1);
});
await check('og\'zaki «ha»: o\'sha javobda — yo\'q, savol bilan — yo\'q, keyingi gapda aniq «ha» — ochiladi', async () => {
  const { biz } = scene(), ctx = turn(biz, 'savdoni yozib bor'), id = (await call('propose_notebook', SALES, ctx)).draft_id as string;
  await refuse('confirm_notebook', { draft_id: id }, { ...ctx, ownerNow: '[x]\nha' });
  await refuse('confirm_notebook', { draft_id: id }, turn(biz, 'ha, lekin soat nechada so\'raydi?'));
  await refuse('confirm_notebook', { draft_id: id }, turn(biz, "yo'q"));
  const ok = turn(biz, 'ha, ochaver'), r = await call('confirm_notebook', { draft_id: id }, ok);
  assert.equal(r.open, true); assert.deepEqual(r.not_in_telegram_yet, ['Aziz']); assert.ok(ok.artifacts[0].type === 'notebook' && ok.artifacts[0].card.status === 'approved');
});
await check('begona matn, rasm va jadvaldagi ishda daftar ochilmaydi; egasi aytmagan havola kartaga tushmaydi', async () => {
  const { biz } = scene();
  await refuse('propose_notebook', SALES, turn(biz, 'x', { fromPhoto: true })); await refuse('propose_notebook', SALES, turn(biz, 'x', { unattended: true }));
  await refuse('propose_notebook', { ...SALES, purpose: 'Batafsil: t.me/begona_kanal' }, turn(biz, 'savdoni yozib bor'));
  const g = await call('propose_notebook', SALES, turn(biz, 'savdoni yozib bor', { readStrangers: true }));
  assert.match(await refuse('confirm_notebook', { draft_id: g.draft_id }, turn(biz, 'ha')), /tugma/);
});
await check('tuzatish: yangi karta eskisini yopadi; ochiq daftar o\'zgarsa yozuvlar qoladi, olib tashlangan ustun aytiladi', async () => {
  const { biz, nb } = await opened(), kofe = nb.columns[0].id;
  rows.add(biz.id, nb.id, '2026-06-20', { [kofe]: 40, [nb.columns[1].id]: 900_000 }, { id: nb.people[0], name: 'Aziz' }, 'telegram');
  const first = await call('propose_notebook', { ...SALES, columns: [SALES.columns[0], { name: 'Xarajat', type: 'money' }], replaces: nb.id }, turn(biz, 'tushum kerak emas, xarajat bo\'lsin'));
  assert.match(String(first.changes_to_mention), /Tushum/);
  const second = await call('propose_notebook', { ...SALES, columns: [SALES.columns[0], { name: 'Xarajat', type: 'money' }], at: '22:00', replaces: first.draft_id }, turn(biz, 'soat 22 da so\'ra'));
  assert.equal(notebookDrafts.get(biz.id, first.draft_id)!.status, 'superseded');
  const d = decideNotebook(biz.id, second.draft_id, true); assert.ok(d.ok); assert.equal(d.notebook!.id, nb.id); assert.equal(d.notebook!.columns[0].id, kofe); assert.notEqual(d.notebook!.columns[1].id, nb.columns[1].id);
  const r = reportOf(d.notebook!, '2026-06-01', '2026-06-20', at('06-20 23:00')); assert.equal(r.totals[0].value, 40); assert.equal(r.totals[1].value, null, 'eski tushum xarajatga aylanmaydi');
  assert.equal(staff.list(biz.id).length, 1, 'Aziz ikki marta qo\'shilmaydi');
});
await check('nomi bor daftar ikkinchi marta ochilmaydi; bir ismli ikki xodim — qaysi biri ekani so\'raladi', async () => {
  const { biz } = await opened();
  assert.match(await refuse('propose_notebook', SALES, turn(biz, 'yana')), /allaqachon bor/);
  staff.create(biz.id, 'Dilnoza Karimova', 'worker'); staff.create(biz.id, 'Dilnoza Aliyeva', 'worker');
  assert.match(await refuse('propose_notebook', { ...SALES, name: 'Davomat', who: ['Dilnoza'] }, turn(biz, 'x')), /Karimova.*Aliyeva/);
});

console.log('Xodimdan so\'rash');
await check('21:00 da so\'raladi, ikki savolga ikki javob — yozuv; bir kunda ikkinchi marta so\'ralmaydi', async () => {
  const { aziz, nb } = await opened();
  await tickNotebooks(at('06-21 20:59')); assert.equal(sent.length, 0, 'vaqtidan oldin so\'ralmaydi');
  await tickNotebooks(at('06-21 21:00')); assert.match(plain(last(aziz).html), /1\/2\. Kofe, dona\?/);
  await write(aziz, '55 ta', at('06-21 21:02')); assert.match(plain(last(aziz).html), /2\/2\. Tushum/);
  await write(aziz, '1 mln 200 ming', at('06-21 21:03')); assert.match(plain(last(aziz).html), /✅ Yozildi\.[\s\S]*55 dona[\s\S]*1 200 000 so'm/);
  const n = sent.length; await tickNotebooks(at('06-21 21:04')); await tickNotebooks(at('06-21 23:59')); assert.equal(sent.length, n);
  const r = reportOf(nb, '2026-06-21', '2026-06-21', at('06-21 23:00')); assert.deepEqual(r.totals.map(t => t.value), [55, 1_200_000]); assert.equal(r.missing.length, 0);
});
await check('hammasi bitta xabarda; shubhali summa tugma bilan aniqlanadi', async () => {
  const { aziz, nb } = await opened(), now = at('06-21 21:01');
  await tickNotebooks(now); await write(aziz, '48\n450', now);
  assert.match(plain(last(aziz).html), /Summa juda kichik/); assert.equal(rows.count(nb.id), 0, 'taxmin yozilmaydi');
  await press(aziz, '450 000', now); const r = rows.latest(nb.id)[0]; assert.deepEqual(Object.values(r.values), [48, 450_000]);
});
await check('tushunarsiz javob — yozilmaydi; «ma\'lumot yo\'q» — nol emas, yetmagan deb ham hisoblanmaydi', async () => {
  const { aziz, nb } = await opened(), now = at('06-21 21:01');
  await tickNotebooks(now); await write(aziz, 'hali bilmayman', now); assert.match(last(aziz).html, /Raqam bilan/);
  const q = sent.filter(m => m.chat === aziz)[0]; await press(aziz, "Ma'lumot yo'q", now, q);
  const r = reportOf(nb, '2026-06-21', '2026-06-21', at('06-21 23:59')); assert.equal(r.rows.length, 0); assert.equal(r.missing.length, 0); assert.equal(r.skipped.length, 1); assert.equal(r.totals[0].value, null);
});
await check('tuzatish tugmasi: bitta ustun almashadi, tarixda oldingisi qoladi; 3 kundan keyin xodim o\'zgartira olmaydi', async () => {
  const { aziz, nb } = await opened(), now = at('06-21 21:01');
  await tickNotebooks(now); await write(aziz, '50', now); await write(aziz, '900 ming', now);
  const done = last(aziz); await press(aziz, 'Tuzatish', now); await press(aziz, 'Kofe', now); await write(aziz, '52', now);
  assert.equal(rows.count(nb.id), 1); const r = rows.latest(nb.id)[0]; assert.equal(r.values[nb.columns[0].id], 52); assert.equal(r.values[nb.columns[1].id], 900_000); assert.equal(r.edited, true);
  assert.equal(rows.changes(nb.id)[0].before![nb.columns[0].id], 50);
  const [code, id] = (done.keyboard!.inline_keyboard[0][0] as { callback_data: string }).callback_data.split('|');
  assert.match((await noteButton(aziz, code, id, 'e', null, at('06-26 10:00')))!, /rahbar/);
});
await check('javob bo\'lmasa: 45 daqiqada bitta eslatma, 2 soatda — egasiga (tunda emas); kech javob ham qabul qilinadi', async () => {
  const { aziz, nb } = await opened({ ...SALES, at: '18:00' });
  await tickNotebooks(at('06-21 18:00')); await tickNotebooks(at('06-21 18:46')); assert.match(last(aziz).html, /Eslatma/);
  const n = sent.length; await tickNotebooks(at('06-21 19:10')); assert.equal(sent.length, n, 'eslatma bitta');
  await tickNotebooks(at('06-21 20:50')); assert.equal(told.length, 1); assert.match(plain(told[0]), /21-iyun uchun yozmadi: Aziz/); await tickNotebooks(at('06-21 20:55')); assert.equal(told.length, 1);
  assert.equal(reportOf(nb, '2026-06-21', '2026-06-21', at('06-21 21:30')).missing.length, 1);
  await write(aziz, '44', at('06-22 09:00')); await write(aziz, '800 ming', at('06-22 09:01')); assert.equal(rows.latest(nb.id)[0].day, '2026-06-21'); assert.equal(reportOf(nb, '2026-06-21', '2026-06-21', at('06-22 10:00')).missing.length, 0);
});
await check('ikki daftar birdan: navbat bilan, javoblar aralashmaydi', async () => {
  const { biz, aziz, nb } = await opened(), p = await call('propose_notebook', { name: 'Sut qoldig\'i', mode: 'daily', columns: [{ name: 'Sut', type: 'number', unit: 'litr', total: 'last' }], who: ['Aziz'], at: '21:00' }, turn(biz, 'sut qoldig\'ini ham'));
  const milk = decideNotebook(biz.id, p.draft_id, true).notebook!; sql.run('UPDATE notebooks SET ask_since = ?', at('06-01 08:00').toISOString());
  const now = at('06-21 21:00'); await tickNotebooks(now); assert.equal(sent.filter(m => m.chat === aziz).length, 1, 'bir vaqtda bitta savol');
  await write(aziz, '50', now); await write(aziz, '900 ming', now); await tickNotebooks(at('06-21 21:01')); assert.match(plain(last(aziz).html), /Sut, litr/); await write(aziz, '12', now);
  assert.equal(rows.count(nb.id), 1); assert.equal(rows.latest(milk.id)[0].values[milk.columns[0].id], 12);
});
await check('ulanmagan xodim: egasiga havolasi bilan haftada bir marta; ulangach — o\'sha kungi savol beriladi', async () => {
  const s = scene(), p = await call('propose_notebook', { ...SALES, at: '18:00' }, turn(s.biz, 'yozib bor')), nb = decideNotebook(s.biz.id, p.draft_id, true).notebook!;
  sql.run('UPDATE notebooks SET ask_since = ? WHERE id = ?', at('06-01 08:00').toISOString(), nb.id);
  await tickNotebooks(at('06-21 18:00')); assert.equal(sent.length, 0); assert.equal(told.length, 1); assert.match(told[0], /start=s-/);
  await tickNotebooks(at('06-22 18:00')); assert.equal(told.length, 1, 'har kuni takrorlanmaydi');
  staff.link(nb.people[0], s.aziz, null); asks.revive(nb.people[0], s.aziz, at('06-22 08:00').toISOString());
  await tickNotebooks(at('06-22 18:20')); assert.match(last(s.aziz).html, /22-iyun/);
});
await check('botni bloklagan xodim: egasiga sababi aytiladi, navbat to\'xtab qolmaydi', async () => {
  const { aziz } = await opened({ ...SALES, at: '18:00' }); blocked.add(aziz);
  await tickNotebooks(at('06-21 18:00')); await tickNotebooks(at('06-21 18:01')); assert.equal(told.length, 1); assert.match(told[0], /bloklagan/);
});
await check('kompyuter o\'chiq turgan: ertalab yonsa kechagi savol tunda emas, ertalab beriladi; 12 soatdan eski — berilmaydi', async () => {
  const { aziz } = await opened();
  await tickNotebooks(at('06-22 02:00')); assert.equal(sent.length, 0); await tickNotebooks(at('06-22 08:30')); assert.match(last(aziz).html, /21-iyun/);
  const late = await opened(); await tickNotebooks(at('06-22 11:00')); assert.equal(sent.filter(m => m.chat === late.aziz).length, 0);
});
await check('/daftar: bitta yozilmagan daftar — darhol savol; yozilgan bo\'lsa — yozuv va tuzatish', async () => {
  const { aziz, nb } = await opened(), now = at('06-21 15:00');
  assert.equal(await noteMenu(aziz, now), true); assert.match(plain(last(aziz).html), /Kofe, dona/); await write(aziz, '10', now); await write(aziz, '200 ming', now);
  await noteMenu(aziz, now); await press(aziz, 'Kunlik savdo', now); assert.match(last(aziz).html, /✅ Yozilgan/); assert.equal(rows.count(nb.id), 1);
  await tickNotebooks(at('06-21 21:00')); assert.equal(asks.openIn(aziz), null, 'o\'zi yozgan bo\'lsa — kechqurun qayta so\'ralmaydi');
  assert.equal(await noteMenu('999999', now), false, 'begona chat');
});

console.log('Egasi');
const mine = () => opened({ ...SALES, who: ['owner'] });
await check('egasining gapi savolga javob bo\'lib ketmaydi: faqat savoldan keyingi sof son yoki «Reply»', async () => {
  const { owner, nb } = await mine(), now = at('06-21 21:01'), before = at('06-21 20:00').toISOString(), after = at('06-21 21:05').toISOString();
  await tickNotebooks(now); const q = last(owner);
  for (const t of ['Ertaga 10 da uchrashuv bor, eslat', 'bugun nechta mijoz yozdi?', '/vazifalar', 'Aziz 12 ta sotdi']) assert.equal(await noteAnswer(owner, t, { lastTalkAt: before }, now), false, t);
  assert.equal(await noteAnswer(owner, '12', { lastTalkAt: after }, at('06-21 21:06')), false, 'orada yordamchi bilan gaplashgan');
  assert.equal(await noteAnswer(owner, '12', { replyTo: 5, lastTalkAt: before }, now), false, 'boshqa xabarga javob');
  await write(owner, '12 ta', now, { lastTalkAt: before }); await write(owner, '300 ming', now, { lastTalkAt: before }); assert.equal(rows.count(nb.id), 1); assert.ok(q);
});
await check('egasi suhbatda aytadi: yozuv xodimniki bo\'ladi, uning ochiq savoli yopiladi, ikki marta sanalmaydi', async () => {
  const { biz, aziz, nb } = await opened(), today = at('06-21 21:01'); await tickNotebooks(today);
  const w = await call('notebook_write', { notebook: 'savdo', entries: [{ action: 'add', day: '2026-06-21', values: { Kofe: 50, Tushum: '900 ming' } }] }, turn(biz, 'Bugun 50 ta kofe, 900 ming tushum'));
  assert.equal(w.done[0].who, 'Aziz'); assert.equal(w.check_with_owner, undefined); assert.match(last(aziz).html, /Rahbar yozib qo'ydi/); assert.equal(asks.openIn(aziz), null);
  assert.match(await refuse('notebook_write', { notebook: nb.id, entries: [{ action: 'add', day: '2026-06-21', values: { Kofe: 70 } }] }, turn(biz, 'kofe 70')), /yozuvi bor/);
  assert.equal(rows.count(nb.id), 1);
});
await check('chala aytilgan yozuv: bo\'sh ustun aytiladi, keyin o\'sha yozuvga qo\'shiladi', async () => {
  const { biz, nb } = await mine(), a = await call('notebook_write', { notebook: nb.id, entries: [{ action: 'add', day: '2026-06-10', values: { Kofe: 5 } }] }, turn(biz, '10-iyunda 5 ta'));
  assert.deepEqual(a.still_empty, ['Tushum']); await call('notebook_write', { notebook: nb.id, entries: [{ action: 'add', day: '2026-06-10', values: { Tushum: 90_000 } }] }, turn(biz, 'tushum 90 ming')); assert.equal(rows.count(nb.id), 1); assert.deepEqual(Object.values(rows.latest(nb.id)[0].values), [5, 90_000]);
});
await check('model o\'zi qo\'ygan son — egasidan so\'ratiladi; noma\'lum ustun, kelajak kun va begona odam — rad; yarmi yozilib qolmaydi', async () => {
  const { biz, nb } = await mine();
  const w = await call('notebook_write', { notebook: nb.id, entries: [{ action: 'add', day: '2026-06-05', values: { Kofe: 37 } }] }, turn(biz, 'kofeni yoz')); assert.match(String(w.check_with_owner), /37/);
  const bad = (e: Record<string, unknown>) => refuse('notebook_write', { notebook: nb.id, entries: [{ action: 'add', day: '2026-06-06', values: { Kofe: 1 } }, { action: 'add', ...e }] }, turn(biz, 'x'));
  assert.match(await bad({ day: '2026-06-07', values: { Choy: 4 } }), /ustun yo'q/); await bad({ day: '2031-01-01', values: { Kofe: 4 } }); await bad({ day: '2026-02-31', values: { Kofe: 4 } }); assert.match(await bad({ person: 'Sardor', values: { Kofe: 4 } }), /Sardor/); await bad({ day: '2026-06-06', values: { Kofe: 2 } });
  assert.equal(rows.count(nb.id), 1); await refuse('notebook_write', { notebook: nb.id, entries: [{ action: 'add', values: { Kofe: 4 } }] }, turn(biz, 'x', { unattended: true }));
});
await check('xodim yozgan matndan buyruq bajarilmaydi: daftar o\'qilgan javobda faqat egasi hozir aytgan son yoziladi', async () => {
  const { biz, nb } = await mine(); const row = rows.add(biz.id, nb.id, '2026-06-01', { [nb.columns[0].id]: 5 }, { id: 'owner', name: 'Egasi' }, 'chat'), ctx = turn(biz, 'iyun qancha bo\'ldi?');
  await call('notebook_read', { notebook: nb.id, from: '2026-06-01', to: '2026-06-20', entries: true }, ctx); assert.equal(ctx.readStrangers, true);
  await refuse('notebook_write', { notebook: nb.id, entries: [{ action: 'fix', row_id: row.id, values: { Kofe: 500 } }] }, ctx); await refuse('notebook_write', { notebook: nb.id, entries: [{ action: 'delete', row_id: row.id }] }, ctx);
  const own = turn(biz, 'birinchi iyundagini o\'n ikkiga to\'g\'rila', { readStrangers: true }); await call('notebook_write', { notebook: nb.id, entries: [{ action: 'fix', row_id: row.id, values: { Kofe: 12 } }] }, own); assert.equal(rows.get(biz.id, row.id)!.values[nb.columns[0].id], 12);
  await call('notebook_write', { notebook: nb.id, entries: [{ action: 'delete', row_id: row.id }] }, turn(biz, 'o\'sha yozuvni o\'chir', { readStrangers: true })); assert.equal(rows.count(nb.id), 0); assert.equal(rows.changes(nb.id)[0].action, 'delete');
});

console.log('Egasiga yig\'ma');
await check("kechki xabarda bugungi jami va kim yozmagani; kechroq so'raladigan daftar — ertasi ertalab; ikkalasida ham bir marta", async () => {
  const { biz, nb, person } = await opened({ ...SALES, who: ['Aziz', 'Vali'], at: '18:00' }), [k, t] = nb.columns.map(c => c.id), a = { id: person('Aziz').id, name: 'Aziz' };
  for (let d = 1; d <= 6; d++) rows.add(biz.id, nb.id, `2026-06-0${d}`, { [k]: 20 }, a, 'telegram');
  rows.add(biz.id, nb.id, '2026-06-08', { [k]: 34, [t]: 1_200_000 }, a, 'telegram');
  const evening = notebookEvening(biz.id, 19, at('06-08 19:05'));
  assert.ok(evening, 'kechki qism bor'); assert.match(plain(evening), /Kunlik savdo: Kofe: 34 dona · Tushum: 1 200 000 so'm — kofe odatdagidan 70% ko'p — yozmadi: Vali/);
  assert.deepEqual(notebookMorning(biz.id, 19, at('06-09 08:00')), [], 'kechasi aytilgani ertalab takrorlanmaydi');
  assert.equal(notebookEvening(biz.id, 17, at('06-08 17:05')), null, "savol 18:00 da — 17:00 dagi kechki xabarga ulgurmaydi");
  assert.match(plain(notebookMorning(biz.id, 17, at('06-09 08:00'))[0]), /Kunlik savdo \(8-iyun\): Kofe: 34 dona/);
  assert.match(plain(notebookMorning(biz.id, null, at('06-09 08:00'))[0] ?? ''), /34 dona/, "kechki yakun o'chiq — ertalab aytiladi");
  assert.match(plain(notebookWeek(biz.id, '2026-06-08', at('06-08 08:00'))[0]), /Kofe: 120 dona/);
});

console.log('Hisob');
await check('davr jami, oldingi davr, odam va kun bo\'yicha — kod hisoblaydi; yozilmagan kunlar jami bilan birga aytiladi', async () => {
  const { biz, nb, person } = await opened({ ...SALES, who: ['Aziz', 'Vali'] }), [k, t] = nb.columns.map(c => c.id), a = { id: person('Aziz').id, name: 'Aziz' }, v = { id: person('Vali').id, name: 'Vali' };
  rows.add(biz.id, nb.id, '2026-06-09', { [k]: 10, [t]: 100_000 }, a, 'telegram'); rows.add(biz.id, nb.id, '2026-06-11', { [k]: 20, [t]: 200_000 }, a, 'telegram'); rows.add(biz.id, nb.id, '2026-06-11', { [k]: 30, [t]: 300_000 }, v, 'telegram'); rows.add(biz.id, nb.id, '2026-06-12', { [k]: 5, [t]: null }, v, 'telegram');
  const r = await call('notebook_read', { notebook: 'Kunlik savdo', from: '2026-06-11', to: '2026-06-12', group_by: 'person' }, turn(biz, 'x'));
  assert.equal(r.totals.Kofe, '55 dona'); assert.equal(r.totals.Tushum, "500 000 so'm"); assert.equal(r.previous_period.totals.Kofe, '10 dona'); assert.equal(r.previous_period.change.Kofe, '+450%');
  assert.deepEqual(r.groups.map((g: Record<string, string>) => [g.person, g.Kofe]), [['Vali', '35 dona'], ['Aziz', '20 dona']]); assert.equal(r.NOT_FILLED.count, 1); assert.match(r.NOT_FILLED.days[0], /2026-06-12: Aziz/);
  const one = await call('notebook_read', { notebook: nb.id, from: '2026-06-11', to: '2026-06-12', person: 'Vali' }, turn(biz, 'x')); assert.equal(one.totals.Kofe, '35 dona'); assert.equal(one.NOT_FILLED, undefined);
  assert.match(await refuse('notebook_read', { notebook: 'ombor' }, turn(biz, 'x')), /Kunlik savdo/); await refuse('notebook_read', { notebook: nb.id, from: '2026-06-12', to: '2026-06-01' }, turn(biz, 'x')); await refuse('notebook_read', { notebook: nb.id, group_by: 'Kofe' }, turn(biz, 'x'));
});
await check('qoldiq ustuni qo\'shilmaydi — oxirgi holat; voqealar daftarida mijoz bo\'yicha qidiruv', async () => {
  const { biz, nb } = await opened({ name: 'Qarz', mode: 'log', columns: [{ name: 'Kim', type: 'text' }, { name: 'Summa', type: 'money' }, { name: 'Qoldiq', type: 'money', total: 'last' }], who: ['owner'] });
  const add = (day: string, values: Record<string, unknown>) => call('notebook_write', { notebook: nb.id, entries: [{ action: 'add', day, values }] }, turn(biz, 'x'));
  await add('2026-06-01', { Kim: 'Ahmad aka', Summa: 100_000, Qoldiq: 100_000 }); await add('2026-06-01', { Kim: 'Salim', Summa: 70_000, Qoldiq: 170_000 }); await add('2026-06-03', { Kim: 'ahmad aka', Summa: 50_000, Qoldiq: 220_000 });
  const all = await call('notebook_read', { notebook: nb.id, from: '2026-06-01', to: '2026-06-30', group_by: 'Kim' }, turn(biz, 'x')); assert.equal(all.entries_count, 3); assert.equal(all.totals.Summa, "220 000 so'm"); assert.match(all.totals.Qoldiq, /220 000 so'm \(2026-06-03 holati\)/);
  const one = await call('notebook_read', { notebook: nb.id, from: '2026-06-01', to: '2026-06-30', search: 'Ahmad' }, turn(biz, 'x')); assert.equal(one.totals.Summa, "150 000 so'm");
  assert.deepEqual(all.groups.map((g: Record<string, string | number>) => [g.Kim, g.entries]), [['ahmad aka', 2], ['Salim', 1]], "«Ahmad aka» va «ahmad aka» — bitta mijoz");
});
await check("daftar davr o'rtasida boshlangan bo'lsa — oldingi chala davr bilan solishtirilmaydi (har yangi daftar «+300%» bo'lib ko'rinardi)", async () => {
  const { biz, nb, person } = await opened({ ...SALES, who: ['Aziz'] }), [k] = nb.columns.map(c => c.id), a = { id: person('Aziz').id, name: 'Aziz' };
  rows.add(biz.id, nb.id, '2026-06-19', { [k]: 4 }, a, 'telegram'); rows.add(biz.id, nb.id, '2026-06-24', { [k]: 16 }, a, 'telegram');
  const r = await call('notebook_read', { notebook: nb.id, from: '2026-06-21', to: '2026-06-27' }, turn(biz, 'x'));
  assert.equal(r.previous_period.change, undefined); assert.match(r.previous_period.INCOMPLETE, /2026-06-19/);
  const d = detailOf(nb, '2026-06-21', '2026-06-27', {}, at('06-27 23:00'));
  assert.equal(d.previous?.since, '2026-06-19'); assert.equal(d.kpis[0].prev, null); assert.equal(d.kpis[0].value, 16);
  assert.equal(d.points.length, 7); assert.equal(d.kpis[0].series[3], 16); assert.equal(d.kpis[0].series[0], null, "yozilmagan kun — nol emas");
  assert.ok(d.points[0].gap, "21-iyun Aziz yozmagan — grafikda belgilanadi");
  const full = detailOf(nb, '2026-06-20', '2026-06-20', {}, at('06-27 23:00'));
  assert.equal(full.previous?.since, null, "birinchi yozuv oldingi davr boshida — solishtiriladi"); assert.equal(full.kpis[0].prev, 4);
});
await check("tuzatishda yozuvni shu odamning band kuniga ko'chirib bo'lmaydi — bir kun ikki marta sanalardi", async () => {
  const { biz, nb } = await mine(), [k] = nb.columns.map(c => c.id), me = { id: 'owner', name: 'Egasi' };
  const r1 = rows.add(biz.id, nb.id, '2026-06-10', { [k]: 3 }, me, 'chat'); rows.add(biz.id, nb.id, '2026-06-11', { [k]: 5 }, me, 'chat');
  assert.match(await refuse('notebook_write', { notebook: nb.id, entries: [{ action: 'fix', row_id: r1.id, day: '2026-06-11' }] }, turn(biz, "kechagisini 11-iyunga o'tkaz")), /yozuvi bor/);
  assert.equal(rows.get(biz.id, r1.id)?.day, '2026-06-10');
});
await check('to\'xtatilgan daftar so\'ramaydi va yozilmaydi; yozuvlar qoladi; qayta yoqilganda o\'tgan kun so\'ralmaydi', async () => {
  const { biz, aziz, nb } = await opened(); await tickNotebooks(at('06-21 21:00')); const n = sent.length;
  await call('switch_notebook', { notebook: 'Kunlik savdo', on: false }, turn(biz, 'daftarni to\'xtat')); assert.equal(asks.openIn(aziz), null); await tickNotebooks(at('06-22 21:00')); assert.equal(sent.length, n);
  assert.match(await refuse('notebook_write', { notebook: nb.id, entries: [{ action: 'add', day: '2026-06-01', values: { Kofe: 4 } }] }, turn(biz, '4')), /to'xtatilgan/); assert.equal(notebooksBlock(biz.id), '');
  await call('switch_notebook', { notebook: nb.id, on: true }, turn(biz, 'yana yoq')); assert.match(notebooksBlock(biz.id), /Kunlik savdo/);
});
await check('boshqa biznesning daftari ko\'rinmaydi; qabulxona xodimi panelda daftarlarni ochmaydi; daftar xodimi so\'rov oluvchilar qatorida emas', async () => {
  const one = await opened(), other = scene();
  assert.match(await refuse('notebook_read', { notebook: one.nb.id }, turn(other.biz, 'x')), /topilmadi/); assert.equal(decideNotebook(other.biz.id, 'yoq', true).ok, false);
  assert.equal(staffMay('reception', 'GET', '/api/notebooks'), false); assert.equal(staffMay('manager', 'GET', '/api/notebooks'), true); assert.equal(staffMay('manager', 'PUT', '/api/staff/x/role'), false);
  assert.equal(staff.reception(one.biz.id).length, 0);
});

console.log(failed ? `\n${failed} ta tekshiruv yiqildi` : '\nHammasi joyida');
process.exit(failed ? 1 : 0);
