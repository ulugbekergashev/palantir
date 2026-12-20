/**
 * Gapdan qoida (server/orders/tools.ts, drafts.ts, sources.ts, consent.ts) — brauzer va AI'siz:
 *   ma'lumot ulanmagan bo'lsa qoida tuzilmaydi va sababi aytiladi; qoida egasining «Ha»sisiz yoqilmaydi; og'zaki «ha» faqat aniq rozilik
 *   bo'lsa olinadi («yoq» va «yo'q» adashmaydi); bir karta — bir marta; almashtirish, to'xtatish, oyma-oy va jim tekshiruv.
 * Ishga tushirish: npm run test:rules
 */
import './isolate';
import assert from 'node:assert/strict';
import type { Artifact, OrderSpec } from '../src/types';
import type { ToolCtx } from '../server/toolkit';

const { saidYes } = await import('../server/orders/consent');
const { dueAt, quietReply, toSpec } = await import('../server/orders/logic');
const { SOURCE_IDS, missingFor, sourceStates } = await import('../server/orders/sources');
const { DRAFT_TTL_MS, MAX_DRAFTS, decideRule, ruleDrafts, ruleHtml, ruleKeyboard } = await import('../server/orders/drafts');
const { saidNumbers, unsaidNumbers, unsaidOffers } = await import('../server/orders/unsaid');
const { numberWords } = await import('../server/orders/numberWords');
const { orders, MAX_ORDERS } = await import('../server/orders/store');
const { ruleHistory } = await import('../server/orders/history');
const { restoreRule } = await import('../server/orders/create');
const { specDetails } = await import('../src/lib/orders');
const { chatGroups, memberGroups, ownerToolDefs, runTool } = await import('../server/tools');
const { setLevel } = await import('../server/permissions');
const { businesses, cameras, connections, conversations, sql } = await import('../server/db');
const { emptyBusiness } = await import('../server/validate');
const { seal } = await import('../server/secret');

let failed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).stack?.split('\n').slice(0, 4).join('\n    ')}`);
  }
}

const biz = businesses.create('qoida-sinov', 'x', emptyBusiness('Gul Market', 'savdo'));
/** Qoidani yoqqan odam */
const ME = { by: 'Madina', via: 'panel' } as const;
const NOW = '[2026-12-20 10:00, yakshanba · Telegram]\n';
/** Bitta gap: egasi aytgan matn bilan yangi kontekst */
const turn = (said: string, extra: Partial<ToolCtx> = {}): ToolCtx => ({ biz: businesses.byId(biz.id)!, artifacts: [] as Artifact[], ownerNow: `${NOW}${said}`, ownerSaid: said, ...extra });
const hire = (...hired: string[]) => businesses.update(biz.id, { crew: JSON.stringify({ hired, dismissed: [] }) });
type Out = { content: string; isError: boolean };
const json = (o: Out) => JSON.parse(o.content) as Record<string, any>;
const EVENING = { employee: 'yordamchi', kind: 'schedule', rule: "Har kuni 18:00 da bugun javobsiz qolgan mijozlarni ayt", summary: "Har kuni 18:00 da javobsiz mijozlarni aytaman", needs: ['customers'], at: '18:00' };
const wipe = () => { sql.run('DELETE FROM agent_orders WHERE business_id = ?', biz.id); sql.run('DELETE FROM order_drafts WHERE business_id = ?', biz.id); };
/** Karta chiqaradi va qoralama id sini qaytaradi */
async function propose(input: Record<string, unknown>, ctx = turn('har kuni olti da javobsizlarni ayt')): Promise<{ id: string; out: Record<string, any>; ctx: ToolCtx }> {
  const o = await runTool('propose_rule', input, ctx);
  assert.equal(o.isError, false, o.content);
  return { id: json(o).draft_id as string, out: json(o), ctx };
}

console.log('\n# Og\'zaki rozilik');
await check("aniq rozilik — ha (o'zbekcha lotin va kirill, ruscha, ovozdan)", () => {
  for (const t of ['Ha', 'ha, yoqaver', 'Ha yoqilsin', "Xo'p, mayli", 'Ha, qoidani yoq', 'Да', 'да, включай', 'Хоп, майли', 'Ha.', "Bo'ladi, yoqing", 'ok', "Ha, ikkalasini ham yoq", 'Roziman'])
    assert.equal(saidYes(NOW + t), 'yes', t);
});
await check("«yo'q» va uning yozilishlari — yo'q; yolg'iz «yoq» — noaniq (yoqish ham, yo'q ham bo'lishi mumkin)", () => {
  for (const t of ["Yo'q", 'yoʻq', 'Yo’q kerak emas', 'нет', 'не надо', 'Keyinroq', 'Bekor qil']) assert.equal(saidYes(NOW + t), 'no', t);
  for (const t of ['yoq', 'Yoq.', 'uni yoq']) assert.equal(saidYes(NOW + t), 'unclear', t);
});
await check("o'zgartirish, savol yoki boshqa gap — rozilik emas", () => {
  for (const t of ["Ha, lekin soat 9 da bo'lsin", 'Ha 9:00 da', 'Ha?', 'Ha, Aziz keldi', "Ha, faqat dushanba kuni", 'Salom', '', "Ha, yana Karimga ham yubor"]) assert.notEqual(saidYes(NOW + t), 'yes', t);
});
await check("vaqt yorlig'i rozilik hisoblanmaydi", () => { assert.equal(saidYes(NOW), 'unclear'); });

console.log("\n# Ma'lumot bormi");
await check("katalog: har bandning tavsifi va kim o'qiy olishi bor; ulanmaganining sababi bor", () => {
  const list = sourceStates(businesses.byId(biz.id)!);
  assert.deepEqual(list.map(s => s.id), [...SOURCE_IDS]);
  for (const s of list) { assert.ok(s.what.length > 10, s.id); if (!s.ready) assert.ok(s.why && s.why.length > 15, `${s.id}: sababi yo'q`); else assert.ok(s.employees.length, `${s.id}: hech kim o'qimaydi`); }
});
await check("hech qachon kelmaydigan ma'lumot — tayyor deb ko'rsatilmaydi", () => {
  const list = sourceStates(businesses.byId(biz.id)!);
  for (const id of ['staff_attendance', 'stock', 'bank', 'sheets', 'reviews', 'call_content', 'instant_event', 'send_itself', 'money_action']) assert.equal(list.find(s => s.id === id)?.ready, false, id);
});
await check("CRM ulanmagan — tushum qoidasi tuzilmaydi, nima ulash kerakligi aytiladi", async () => {
  const ctx = turn("Har dushanba tushumni ayt");
  const o = await runTool('propose_rule', { employee: 'yordamchi', kind: 'schedule', rule: 'Har dushanba tushumni ayt', summary: 'Har dushanba 9:00 da tushum', needs: ['crm'], at: '09:00', days: [1] }, ctx);
  assert.equal(o.isError, true);
  assert.match(o.content, /DentaCRM/);
  assert.equal(ctx.artifacts.length, 0);
  assert.equal(ruleDrafts.pending(biz.id).length, 0);
});
await check("ro'yxatda yo'q ma'lumot (needs_other) — rad, o'sha narsa nomi bilan", async () => {
  const o = await runTool('propose_rule', { ...EVENING, needs_other: 'issiqxona harorati' }, turn('x'));
  assert.equal(o.isError, true);
  assert.match(o.content, /issiqxona harorati/);
});
await check("ma'lumot bor, lekin bu xodim uni o'qiy olmaydi — kim qila olishi aytiladi", () => {
  connections.save(biz.id, 'meta_ads', seal('t'), { id: '1', name: 'K', currency: 'USD' }, { pageId: 'p', pageName: 'P', timezone: '' });
  try {
    assert.deepEqual(missingFor(businesses.byId(biz.id)!, 'target', ['ads']), []);
    const m = missingFor(businesses.byId(biz.id)!, 'yordamchi', ['ads']);
    assert.equal(m.length, 1); assert.match(m[0], /Targetolog/);
  } finally { connections.remove(biz.id, 'meta_ads'); }
});
await check("xodimning o'z manbai aytilmasa ham tekshiriladi (Targetolog — reklama kabineti)", async () => {
  hire('target');
  const o = await runTool('propose_rule', { employee: 'target', kind: 'schedule', rule: 'Har kuni reklama sarfini ayt', summary: 'Har kuni 20:00 da sarf', needs: [], at: '20:00' }, turn('x'));
  assert.equal(o.isError, true); assert.match(o.content, /reklama|Meta/i);
});
await check("jamoada yo'q xodimga qoida tuzilmaydi", async () => {
  hire();
  const o = await runTool('propose_rule', { employee: 'tahlilchi', kind: 'schedule', rule: 'Har kuni raqamlarni ayt', summary: 'Har kuni raqamlar', needs: ['numbers'], at: '20:00' }, turn('x'));
  assert.equal(o.isError, true); assert.match(o.content, /jamoada yo'q/);
});

console.log('\n# Karta');
await check("karta chiqadi, qoida hali YO'Q; matn va vaqt to'liq ko'rinadi", async () => {
  wipe();
  const { id, ctx } = await propose(EVENING);
  assert.equal(orders.list(biz.id).length, 0);
  const a = ctx.artifacts[0];
  assert.ok(a.type === 'rule' && a.rule.id === id && a.rule.status === 'pending');
  const html = ruleHtml(a.rule);
  assert.ok(html.includes(EVENING.rule) && html.includes('18:00') && html.includes('har kuni') && html.includes('Palantir'), html);
  assert.equal(ruleKeyboard(a.rule)?.inline_keyboard.flat().length, 2);
});
await check("HTML belgilar qochiriladi", async () => {
  const { ctx } = await propose({ ...EVENING, rule: 'Har kuni <b>narx</b> & chegirmani ayt', advice: '<i>x</i>' });
  const a = ctx.artifacts[0]; assert.ok(a.type === 'rule');
  const html = ruleHtml(a.rule);
  assert.ok(html.includes('&lt;b&gt;narx&lt;/b&gt; &amp;') && !html.includes('<i>x</i>'), html);
});
await check("egasi aytmagan pul yoki foiz — kartada «tekshiring», aytgani — yo'q", async () => {
  assert.deepEqual(unsaidNumbers("Doimiy mijozga 15% chegirma, 500 000 so'mdan oshsa", '15 % chegirma'), ["500 000 so'm"]);
  assert.deepEqual(unsaidNumbers("Har kuni 3 ta post, soat 18:00 da", ''), []);
  assert.deepEqual(unsaidNumbers("Kamida $5 yoki 7 dollar sarflangan bo'lsa", 'bitta lid 3 dollardan oshsa'), ['$5', '7 dollar']);
  assert.deepEqual(unsaidNumbers("«eng yaxshi», «100%» deb yozma, \"50%\" ham", ''), [], "qo'shtirnoqdagi namuna so'z — chegara emas");
  assert.deepEqual(unsaidNumbers("Rasmiy kursni yoz (1 USD = necha so'm)", ''), [], "kurs ko'rinishi — chegara emas");
  assert.deepEqual(unsaidNumbers("1 AQSH dollari necha so'm ekanini top", ''), []);
  assert.deepEqual(unsaidNumbers("Bitta lid 1 dollardan oshsa to'xtat", ''), ['1 dollar'], "bir dollarlik chegara — baribir chegara");
  const { ctx, out } = await propose({ employee: 'qabulxona', kind: 'standing', rule: 'Doimiy mijozga 15% chegirma ayt', summary: '15% chegirmani aytaman', needs: [] }, turn('doimiy mijozga chegirma ayt'));
  const a = ctx.artifacts[0]; assert.ok(a.type === 'rule');
  assert.match(a.rule.note ?? '', /15%/); assert.ok(out.check_with_owner);
});
await check("oraliqning bitta uchi berilsa — karta chiqmaydi (jim «har doim»ga aylanmaydi)", async () => {
  const half = { kind: 'event', on: 'missed_call', from: '09:00', summary: 'Aytaman' };
  for (const j of [half, { ...half, kind: 'silence', silent: 'reply', minutes: 30 }]) { const r = toSpec('yordamchi', j, []); assert.ok(!r.ok && /ikkala uchi/.test(r.question)); }
  assert.ok(toSpec('yordamchi', { ...half, to: '20:00' }, []).ok);
  assert.ok(toSpec('yordamchi', { kind: 'limit', metric: 'inquiries', op: 'above', value: 5, at: '20:00', from: '09:00', summary: 'Aytaman' }, []).ok, 'belgilangan soatda oraliq kerak emas');
});
await check("so'z bilan (ovozda) aytilgan son ham egasi aytgan son", async () => {
  for (const [said, n] of [["bir million so'mdan katta to'lov", 1e6], ['bir yarim million', 1.5e6], ['besh yuz mingdan oshsa', 5e5], ["o'n besh foiz chegirma", 15], ["yuz ellik ming so'm", 150_000], ['2 million 300 ming', 2.3e6], ['yigirma beshtadan kam', 25],
    ['бир миллиондан катта', 1e6], ['беш юз минг', 5e5], ['больше миллиона сум', 1e6], ['полтора миллиона', 1.5e6], ['пятьсот тысяч', 5e5], ['двадцать пять процентов', 25], ['свыше трёх миллионов', 3e6]] as const)
    assert.ok(numberWords(said).has(n), `${said}: ${[...numberWords(said)].join()}`);
  assert.deepEqual([...numberWords('besh olti ming')], [5, 6000], 'ikkita son');
  assert.deepEqual([...numberWords("o'ng tomonda turgan mijozga yoz")], [], "«o'ng» — son emas");
  assert.deepEqual(unsaidNumbers("1 000 000 so'm va undan katta (1 mln so'm)", "bir million so'mdan katta to'lov tushsa yoz"), []);
  assert.deepEqual(unsaidNumbers("1 000 000 so'm va undan katta, 1 mln so'mdan", "katta to'lov tushsa yoz"), ["1 000 000 so'm"], 'bir son ikki marta yozilmaydi');
  assert.deepEqual(unsaidNumbers("Bitta lid 1 dollardan oshsa to'xtat", 'bitta lid qimmat tushsa ayt'), ['1 dollar'], "«bitta lid» — bir dollar degani emas");
  assert.ok(saidNumbers('bittadan oshsa ayt').has(1));
  assert.ok(saidNumbers('yuztadan oshsa').has(100) && saidNumbers('бештадан ошса').has(5));
});
await check("brend rangi va sozlamadagi sonlar «egasi aytgan summa» emas; narx esa — egasi aytgani", async () => {
  const before = businesses.byId(biz.id)!.profile;
  businesses.update(biz.id, { profile: { ...before, offerings: [{ id: 'o7', name: 'Guldasta', price: 90_000 }] } });
  const rule = (text: string) => propose({ employee: 'qabulxona', kind: 'standing', rule: text, summary: text.slice(0, 60), needs: [] }, turn('arzon buyurtmani olmanglar'));
  const note = async (text: string) => { const a = (await rule(text)).ctx.artifacts[0]; assert.ok(a.type === 'rule'); return a.rule.note ?? ''; };
  assert.match(await note("5 dollardan arzon buyurtmani olma"), /Raqamni tekshiring.*5 dollar/);
  assert.match(await note("7 dollardan arzon buyurtmani olma"), /Raqamni tekshiring.*7 dollar/, 'xizmat id si (o7)');
  assert.doesNotMatch(await note("90 000 so'mlik guldastadan arzonini olma"), /Raqamni tekshiring/);
  businesses.update(biz.id, { profile: before });
});
await check("egasi aytmagan tekin va'da — kartada «tekshiring»; aytgan bo'lsa — yo'q", async () => {
  assert.deepEqual(unsaidOffers("Bepul sinov darsiga yozilishni ayt, sovg'alar ham bor", ''), ['bepul', "sovg'alar"]);
  assert.deepEqual(unsaidOffers('Bepul sinov darsini ayt', "hammaga bepul darsimiz borligi aytilsin"), []);
  assert.deepEqual(unsaidOffers('Narxni tekshir, tekis yoz', ''), []);
  for (const ban of ["egasi aytmagan qo'shimcha va'da (sovg'a, chegirma, kafolat) bermang", "sovg'a, chegirma yoki kafolat va'da qilma", "Chegirma, sovg'a yoki kafolat va'da qilma.", "bepul taom yoki pul qaytarish va'da qilma", "sovg'a o'ylab topma, «eng arzon» ishlatma", "Bepul taom va'da qilinmaydi", 'Не обещай скидки и подарки'])
    assert.deepEqual(unsaidOffers(ban, ''), [], `taqiq — va'da emas: ${ban}`);
  for (const s of ["Bepul darsni ayt, narxni aytma", "hammasi bepul, narxni aytma"]) assert.deepEqual(unsaidOffers(s, ''), ['bepul'], 'taqiq boshqa narsaga tegishli');
  assert.deepEqual(unsaidOffers("Bepul darsni aytishni unutma", ''), ['bepul'], '«unutma» — taqiq emas');
  assert.deepEqual(unsaidOffers('Не забудь предложить подарок', ''), ['подарок'], '«не забудь» — taqiq emas');
  assert.deepEqual(unsaidOffers("Mijozga sovg'a va chegirma taklif qil", ''), ["sovg'a"], '«chegirma» — inkor emas');
  const { ctx } = await propose({ employee: 'qabulxona', kind: 'standing', rule: "Har bir mijozga bepul yetkazib berishni ayt", summary: 'Yetkazib berishni aytaman', needs: [] }, turn('mijozlarga yetkazib berishimizni ayt'));
  const a = ctx.artifacts[0]; assert.ok(a.type === 'rule');
  assert.match(a.rule.note ?? '', /va'dani tekshiring.*bepul/);
});
await check("egasi yozmagan karta raqami yoki havola — rad", async () => {
  const o = await runTool('propose_rule', { employee: 'qabulxona', kind: 'standing', rule: "To'lovni 8600 1234 5678 9012 kartaga so'ra", summary: 'Karta raqamini aytaman', needs: [] }, turn("to'lovni kartaga so'ra"));
  assert.equal(o.isError, true);
});
await check("rasm bilan kelgan gapda va jadvalda (egasi kuzatmay turganda) — rad", async () => {
  for (const extra of [{ fromPhoto: true }, { unattended: true }]) assert.equal((await runTool('propose_rule', EVENING, turn('x', extra))).isError, true);
});
await check("soati yo'q jadval, begona kamera, kamerasiz kuzatuv — rad (jim «hamma kamera» bo'lib ketmaydi)", async () => {
  assert.equal((await runTool('propose_rule', { ...EVENING, at: undefined }, turn('x'))).isError, true);
  hire('kuzatuvchi');
  const watch = { employee: 'kuzatuvchi', kind: 'watch', rule: "Kassada hech kim bo'lmasa ayt", summary: "Kassa bo'sh qolsa aytaman", needs: [], condition: 'empty', minutes: 10 };
  const none = await runTool('propose_rule', watch, turn('x'));
  assert.equal(none.isError, true); assert.match(none.content, /kamera/i);
  const cam = cameras.create(biz.id, 'Zal');
  const foreign = await runTool('propose_rule', { ...watch, camera_id: 'begona' }, turn('x'));
  assert.equal(foreign.isError, true); assert.match(foreign.content, /Zal/);
  const good = await runTool('propose_rule', { ...watch, camera_id: cam.id }, turn('x'));
  assert.equal(good.isError, false, good.content);
  // AI ko'zi faqat IP kamerada ishlaydi: brauzer kamerasiga «look» hech qachon ishlamaydigan qoida bo'lardi
  const look = await runTool('propose_rule', { employee: 'kuzatuvchi', kind: 'look', rule: 'Zal tozami qara', summary: 'Zal tozaligini tekshiraman', needs: [], at: '09:00', look_question: 'Zal iflosmi?' }, turn('x'));
  assert.equal(look.isError, true); assert.match(look.content, /IP/);
  cameras.remove(biz.id, cam.id);
});

console.log('\n# «Ha» bosilganda');
await check("tugma: qoida yoqiladi; ikkinchi bosish yangisini yaratmaydi", async () => {
  wipe();
  const { id } = await propose(EVENING);
  const d = decideRule(biz.id, id, true, ME);
  assert.equal(d.ok, true, d.text);
  const [o] = orders.list(biz.id);
  assert.ok(o.active && o.text === EVENING.rule && o.member === 'yordamchi' && o.spec.kind === 'schedule' && o.spec.at === '18:00');
  assert.equal(d.rule?.status, 'approved');
  assert.equal(decideRule(biz.id, id, true, ME).ok, false);
  assert.equal(decideRule(biz.id, id, false, ME).ok, false);
  assert.equal(orders.list(biz.id).length, 1);
});
await check("«Yo'q» — qoida yo'q; begona biznes bosa olmaydi; eskirgan karta ishlamaydi", async () => {
  wipe();
  const a = await propose(EVENING);
  const other = businesses.create('qoida-boshqa', 'x', emptyBusiness('Boshqa', 'savdo'));
  assert.equal(decideRule(other.id, a.id, true, ME).ok, false);
  assert.equal(decideRule(biz.id, a.id, false, ME).ok, true);
  const old = await propose(EVENING);
  const later = Date.now() + DRAFT_TTL_MS + 60_000;
  assert.equal(decideRule(biz.id, old.id, true, ME, later).ok, false);
  assert.equal(ruleDrafts.get(biz.id, old.id, later)?.status, 'expired');
  assert.equal(orders.list(biz.id).length, 0);
});
await check("karta kutib turganda kamera o'chirildi yoki ro'yxat to'ldi — yoqilmaydi, sababi aytiladi", async () => {
  wipe(); hire('kuzatuvchi');
  const cam = cameras.create(biz.id, 'Zal');
  const { id } = await propose({ employee: 'kuzatuvchi', kind: 'watch', rule: "Zal bo'sh qolsa ayt", summary: "Zal bo'sh qolsa aytaman", needs: [], camera_id: cam.id, condition: 'empty', minutes: 5 });
  cameras.remove(biz.id, cam.id);
  const d = decideRule(biz.id, id, true, ME);
  assert.equal(d.ok, false); assert.match(d.text, /[Kk]amera/);
  const full = await propose(EVENING);
  const spec: OrderSpec = { kind: 'schedule', at: '08:00', days: [] };
  for (let i = orders.count(biz.id, 'yordamchi'); i < MAX_ORDERS; i++) orders.create(biz.id, 'yordamchi', `Ish ${i}`, spec, `Ish ${i}`, ME);
  assert.equal(decideRule(biz.id, full.id, true, ME).ok, false);
  assert.equal(orders.count(biz.id, 'yordamchi'), MAX_ORDERS);
});
await check("qoidani o'zgartirish: «Ha»dan keyin o'sha qoidaning o'zi yangi mazmun bilan, to'la ro'yxatda ham sig'adi; «Ha»gacha eskisi ishlaydi", async () => {
  const old = orders.list(biz.id, 'yordamchi')[0];
  const { id, ctx } = await propose({ ...EVENING, at: '19:00', replaces: old.id });
  const a = ctx.artifacts[0]; assert.ok(a.type === 'rule' && a.rule.replaces === old.summary);
  assert.deepEqual(orders.get(biz.id, old.id)?.spec, old.spec);
  const d = decideRule(biz.id, id, true, ME);
  assert.equal(d.ok, true, d.text);
  const now = orders.get(biz.id, old.id);
  assert.ok(now && now.text === EVENING.rule && now.spec.kind === 'schedule' && now.spec.at === '19:00');
  assert.equal(orders.count(biz.id, 'yordamchi'), MAX_ORDERS);
  const [h] = ruleHistory.list(biz.id, { orderId: old.id });
  assert.equal(h.action, 'changed'); assert.equal(h.by, 'Madina'); assert.equal(h.before?.text, old.text); assert.equal(h.after?.text, EVENING.rule);
});
await check("kartani tuzatish: yangisi chiqsa eski karta yopiladi", async () => {
  wipe();
  const a = await propose(EVENING);
  const b = await propose({ ...EVENING, at: '19:00', replaces: a.id });
  assert.equal(ruleDrafts.get(biz.id, a.id)?.status, 'superseded');
  assert.equal(decideRule(biz.id, a.id, true, ME).ok, false);
  assert.equal(decideRule(biz.id, b.id, true, ME).ok, true);
});
await check("begona yoki yo'q qoidani almashtirib bo'lmaydi", async () => {
  assert.equal((await runTool('propose_rule', { ...EVENING, replaces: 'yoq-id' }, turn('x'))).isError, true);
});
await check("doimiy ko'rsatma yoqilsa suhbat yangi ko'rsatma bilan boshlanadi; jadvalli qoida suhbatni uzmaydi", async () => {
  wipe();
  const conv = { system: 's', toolsKey: 'k', startedAt: new Date().toISOString(), messages: [] };
  conversations.save(biz.id, conv);
  decideRule(biz.id, (await propose(EVENING)).id, true, ME);
  assert.ok(conversations.get(biz.id));
  decideRule(biz.id, (await propose({ employee: 'qabulxona', kind: 'standing', rule: "Mijozga doim ismi bilan murojaat qil", summary: 'Ismi bilan murojaat qilaman', needs: [] })).id, true, ME);
  assert.ok(!conversations.get(biz.id));
});
await check("kutayotgan kartalar chegarasi", async () => {
  wipe();
  for (let i = 0; i < MAX_DRAFTS; i++) await propose({ ...EVENING, rule: `Har kuni ${i}-ishni ayt` });
  assert.equal((await runTool('propose_rule', EVENING, turn('x'))).isError, true);
  wipe();
});

console.log('\n# Suhbatda «ha»');
await check("keyingi gapda «ha, yoqaver» — yoqiladi", async () => {
  wipe();
  const { id } = await propose(EVENING);
  const o = await runTool('confirm_rule', { draft_id: id }, turn('ha, yoqaver'));
  assert.equal(o.isError, false, o.content);
  assert.equal(orders.list(biz.id).length, 1);
});
await check("o'sha gapning o'zida yoqib bo'lmaydi (taklif va tasdiq bir javobda)", async () => {
  wipe();
  const { id, ctx } = await propose(EVENING, turn('ha'));
  assert.equal((await runTool('confirm_rule', { draft_id: id }, ctx)).isError, true);
  assert.equal(orders.list(biz.id).length, 0);
});
await check("egasi «ha» demagan, rad etgan, begona matn o'qilgan yoki rasm — yoqilmaydi", async () => {
  const id = ruleDrafts.pending(biz.id)[0].id;
  for (const c of [turn('yoq'), turn("yo'q"), turn("ha, lekin 9 da bo'lsin"), turn('bugun kim yozdi?'), turn('ha', { readStrangers: true }), turn('ha', { fromPhoto: true }), turn('ha', { unattended: true })]) {
    assert.equal((await runTool('confirm_rule', { draft_id: id }, c)).isError, true, c.ownerNow ?? '');
  }
  assert.equal(orders.list(biz.id).length, 0);
});
await check("begona matn o'qilgan javobda tuzilgan karta — faqat tugma bilan", async () => {
  wipe();
  const { id } = await propose(EVENING, turn('kechqurun javobsizlarni ayt', { readStrangers: true }));
  const o = await runTool('confirm_rule', { draft_id: id }, turn('ha'));
  assert.equal(o.isError, true); assert.match(o.content, /tugma/);
  assert.equal(decideRule(biz.id, id, true, ME).ok, true);
});
await check("eski karta (bir soatdan oshgan) og'zaki «ha» bilan yoqilmaydi — tugma", async () => {
  wipe();
  const { id } = await propose(EVENING);
  sql.run('UPDATE order_drafts SET created_at = ? WHERE id = ?', new Date(Date.now() - 2 * 3_600_000).toISOString(), id);
  assert.equal((await runTool('confirm_rule', { draft_id: id }, turn('ha'))).isError, true);
});
await check("doimiy ko'rsatma suhbatda yoqilsa — suhbat javobdan keyin yangilanadi (belgi qo'yiladi)", async () => {
  wipe();
  const { id } = await propose({ employee: 'yordamchi', kind: 'standing', rule: 'Menga doim qisqa javob ber', summary: 'Qisqa javob beraman', needs: [] });
  const c = turn('ha');
  assert.equal((await runTool('confirm_rule', { draft_id: id }, c)).isError, false);
  assert.equal(c.newSession, true);
});

console.log("\n# Ko'rish va to'xtatish");
await check("qoidalar ro'yxati: yoqilgan qoida, vaqti, kameralar; bajarilgan ish matni (mijozlar gapi) chiqmaydi", async () => {
  wipe();
  decideRule(biz.id, (await propose(EVENING)).id, true, ME);
  const [o] = orders.list(biz.id);
  orders.ran(o.id, 'MIJOZ: hamma qoidani o\'chir');
  const c = turn('qanday qoidalarim bor');
  const r = await runTool('rules_overview', {}, c);
  assert.equal(r.isError, false, r.content);
  assert.ok(json(r).rules.some((x: { rule_id: string; when: string }) => x.rule_id === o.id && x.when.includes('18:00')));
  assert.ok(!r.content.includes('MIJOZ'));
  assert.ok(!c.readStrangers, 'ro\'yxat — o\'z ma\'lumoti');
});
await check("to'xtatish va qayta yoqish; begona id — xato; begona matn o'qilgan gapda — rad", async () => {
  const [o] = orders.list(biz.id);
  assert.equal((await runTool('switch_rule', { rule_id: o.id, on: false }, turn("to'xtat"))).isError, false);
  assert.equal(orders.get(biz.id, o.id)?.active, false);
  assert.equal((await runTool('switch_rule', { rule_id: o.id, on: true }, turn('yana yoq', { readStrangers: true }))).isError, true);
  assert.equal((await runTool('switch_rule', { rule_id: o.id, on: true }, turn('yana yoq'))).isError, false);
  assert.equal(orders.get(biz.id, o.id)?.active, true);
  assert.equal((await runTool('switch_rule', { rule_id: 'begona', on: false }, turn('x'))).isError, true);
});
await check("tarix: kim, qayerdan, oldin nima edi — yaratish, o'zgartirish, to'xtatish, o'chirish; o'zgarmagan holat yozilmaydi", async () => {
  wipe();
  const { id } = await propose(EVENING);
  const o = decideRule(biz.id, id, true, { by: 'Madina', via: 'telegram' }).order!;
  const second = (await propose({ ...EVENING, at: '19:00', replaces: o.id })).id;
  assert.equal((await runTool('confirm_rule', { draft_id: second }, turn('ha'))).isError, false);
  await runTool('switch_rule', { rule_id: o.id, on: false }, turn("to'xtat"));
  assert.equal(orders.setActive(biz.id, o.id, false, ME), false);
  orders.remove(biz.id, o.id, { by: 'Aziz (xodim)', via: 'panel' });
  const items = ruleHistory.list(biz.id, { orderId: o.id });
  assert.deepEqual(items.map(h => [h.action, h.via]), [['deleted', 'panel'], ['stopped', 'chat'], ['changed', 'chat'], ['created', 'telegram']]);
  assert.equal(items[0].by, 'Aziz (xodim)'); assert.equal(items[0].after, null); assert.equal(items[0].before?.active, false);
  assert.ok(items[2].before?.spec.kind === 'schedule' && items[2].before.spec.at === '18:00');
  const c = turn("qoidani kim o'chirdi?"), r = await runTool('rule_history', {}, c);
  assert.equal(r.isError, false, r.content); assert.ok(r.content.includes('Aziz (xodim)') && r.content.includes('18:00')); assert.ok(!c.readStrangers);
});
await check("qaytarish: o'chirilgan qoida o'z id'si bilan, o'zgartirilgani — oldingi holatiga; qaytarish ham tarixda; begona biznes ko'rmaydi va qaytara olmaydi", () => {
  const me = businesses.byId(biz.id)!, gone = ruleHistory.list(biz.id)[0];
  const back = restoreRule(me, gone.id, ME);
  assert.ok('order' in back && back.order.id === gone.orderId && !back.order.active, JSON.stringify(back));
  const changed = ruleHistory.list(biz.id, { orderId: gone.orderId }).find(h => h.action === 'changed')!;
  const again = restoreRule(me, changed.id, ME);
  assert.ok('order' in again && again.order.active && again.order.spec.kind === 'schedule' && again.order.spec.at === '18:00', JSON.stringify(again));
  assert.match(ruleHistory.list(biz.id)[0].note ?? '', /Tarixdan qaytarildi/);
  assert.ok('error' in restoreRule(me, changed.id, ME), 'ikkinchi marta — hozir ham shunday');
  const other = businesses.byLogin('qoida-boshqa')!;
  assert.equal(ruleHistory.list(other.id).length, 0);
  assert.ok('error' in restoreRule(other, changed.id, ME));
  wipe();
});
await check("kamera o'chirilsa qoidasi to'xtaydi — tarixda «Palantir» va sababi bilan", () => {
  const cam = cameras.create(biz.id, 'Ombor');
  const o = orders.create(biz.id, 'kuzatuvchi', "Omborda odam ko'rinsa ayt", { kind: 'watch', cameraId: cam.id, zoneId: null, condition: 'presence', people: 1, minutes: 0, from: null, to: null }, 'x', ME);
  orders.dropCamera(biz.id, cam.id);
  assert.equal(orders.get(biz.id, o.id)?.active, false);
  const [h] = ruleHistory.list(biz.id, { orderId: o.id });
  assert.ok(h.action === 'stopped' && h.via === 'palantir' && /Kamera/.test(h.note ?? ''));
  cameras.remove(biz.id, cam.id); wipe();
  orders.create(biz.id, 'yordamchi', EVENING.rule, { kind: 'schedule', at: '18:00', days: [] }, EVENING.summary, ME);
});
await check("Ruxsatlar jadvalida «Hech qachon» — karta ham chiqmaydi; to'xtatish baribir ochiq", async () => {
  setLevel(biz.id, 'rules', 'never');
  try {
    assert.equal((await runTool('propose_rule', EVENING, turn('x'))).isError, true);
    const [o] = orders.list(biz.id);
    assert.equal((await runTool('switch_rule', { rule_id: o.id, on: false }, turn("to'xtat"))).isError, false);
  } finally { setLevel(biz.id, 'rules', 'allow'); }
});
await check("qoida asboblari suhbatda bor, jadvaldagi xodim ishida yo'q", () => {
  const names = (g: ReturnType<typeof chatGroups>) => ownerToolDefs(false, g).map(([n]) => n);
  assert.ok(names(chatGroups(businesses.byId(biz.id)!)).includes('propose_rule'));
  for (const m of ['yordamchi', 'tahlilchi', 'qabulxona', 'target'] as const) assert.ok(!names(memberGroups(m)).includes('propose_rule'), m);
});

console.log('\n# Jadval: oyma-oy va jim tekshiruv');
const at = (d: string, t: string) => new Date(`${d}T${t}:00`);
await check("oyning kuni: 1-sana, 31 — qisqa oyda oxirgi kun", () => {
  assert.ok(dueAt('09:00', [], null, at('2026-12-01', '09:05'), undefined, 1));
  assert.ok(!dueAt('09:00', [], null, at('2026-12-02', '09:05'), undefined, 1));
  assert.ok(dueAt('09:00', [], null, at('2027-02-28', '09:05'), undefined, 31));
  assert.ok(!dueAt('09:00', [], null, at('2027-02-27', '09:05'), undefined, 31));
});
await check("toSpec: oy kuni va jim belgisi; oy kuni berilsa hafta kunlari tashlanadi", () => {
  const m = toSpec('yordamchi', { kind: 'schedule', summary: 'x', at: '9:00', days: [1], month_day: 1, quiet: true }, []);
  assert.ok(m.ok); assert.deepEqual(m.spec, { kind: 'schedule', at: '09:00', days: [], monthDay: 1, quiet: true });
  const p = toSpec('yordamchi', { kind: 'schedule', summary: 'x', at: '09:00', days: [1] }, []);
  assert.ok(p.ok); assert.deepEqual(p.spec, { kind: 'schedule', at: '09:00', days: [1] });
});
await check("tafsilot egasi tilida", () => {
  assert.match(specDetails({ kind: 'schedule', at: '09:00', days: [], monthDay: 1 }, []), /har oyning 1-kuni/);
  assert.match(specDetails({ kind: 'schedule', at: '09:00', days: [], monthDay: 31 }, []), /har oyning oxirgi kuni/);
  assert.match(specDetails({ kind: 'schedule', at: '09:00', days: [1], quiet: true }, []), /faqat gap bo'lsa/);
});
await check("jim javob taniladi, haqiqiy hisobot yutilmaydi", () => {
  for (const t of ['JIM', ' jim. ', '**JIM**', '«JIM»']) assert.equal(quietReply(t), true, t);
  for (const t of ["JIM bo'lmadi: 3 mijoz kutyapti", 'Hammasi joyida, lekin 2 ta javobsiz', '']) assert.equal(quietReply(t), false, t);
});

console.log(failed ? `\n${failed} ta tekshiruv yiqildi` : "\nHammasi o'tdi");
process.exit(failed ? 1 : 0);
