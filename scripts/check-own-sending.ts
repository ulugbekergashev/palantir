/**
 * Bosqichli ishonch (server/outreach/) — brauzer va AI'siz. Egasi bir turdagi xabarni ketma-ket 10 marta o'zgartirmay yuborsa,
 * Palantir «endi o'zim yozaymi?» deb so'raydi; «Ha» — shu turdagi xabar tugmasiz ketadi. Tekshiriladi:
 *   turni kod aniqlaydi; faqat egasining tasdig'i sanaladi (xodimniki emas); bekor qilsa — sanoq boshidan;
 *   o'zi yuborish faqat ertalabki tayyorgarlikda va faqat kod tanlagan mijozga — suhbatda ham, jadvaldagi qoidada ham emas;
 *   narx, havola, raqam, pul, va'da, boshqa mijoz ismi, kechasi, kunlik chegara, javob kutayotgan mijoz — karta bo'lib egasiga boradi;
 *   «yozmang» deganlar ko'paysa — o'zi to'xtaydi; bir gap bilan to'xtatish; kechki hisobot; «egasisiz yopilgan ishlar» foizi.
 * Ishga tushirish: npm run test:own-sending
 */
process.env.REQUEST_HOURS = '0-24';
import './isolate';
import assert from 'node:assert/strict';
import type { FollowKind } from '../src/lib/outreach';

const { businesses, inbox, leads, outbound, replies, sql } = await import('../server/db');
const { emptyBusiness } = await import('../server/validate');
const { optOuts } = await import('../server/serviceStore');
const { registerSender, setOwnerOutlet } = await import('../server/inbox/core');
const { recordOutcome } = await import('../server/inbox/autonomy');
const { runTool } = await import('../server/tools');
const { planText } = await import('../server/plan');
const { industryOf } = await import('../src/data/industries');
const { NEED, DEFAULT_PER_DAY, contentBlock, followKind, streakOf } = await import('../server/outreach/logic');
const { ownSending } = await import('../server/outreach/store');
const { ownBlock, sendOutbound } = await import('../server/outreach/send');
const { OWN_CODE, ownButton, ownDigest, ownOffer } = await import('../server/outreach/offer');
const { ownShare } = await import('../server/outreach/share');

let failed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).stack?.split('\n').slice(0, 4).join('\n    ')}`);
  }
}

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
/** Mijozlarga ketgan xabarlar va egasiga kelgan bildirishnomalar (soxta Telegram) */
const sent: { to: string; text: string }[] = [];
const told: { html: string; buttons: string[] }[] = [];
let broken = false;
registerSender('bot', {
  can: (_b, l) => l.botStarted && !l.botBlockedAt,
  async send(_b, l, text) { if (broken) throw new Error('tarmoq yo\'q'); sent.push({ to: l.name ?? l.id, text }); return `t${sent.length}`; },
});
setOwnerOutlet({
  async notify(_b, html, keyboard) { told.push({ html, buttons: (keyboard?.inline_keyboard ?? []).flat().map(b => ('callback_data' in b ? b.callback_data : '')) }); return told.length; },
  async edit() {}, async sendFile() {}, async sendPhoto() { return null; },
});

let tg = 1000;
/** Botga yozgan va shuncha kundan beri jim turgan mijoz (oxirgi gap — bizniki) */
function quiet(bizId: string, name: string, days = 9) {
  const l = leads.fromTelegram(bizId, String(++tg), name, null, 'test', null);
  inbox.add(bizId, { leadId: l.id, channel: 'bot', direction: 'in', by: 'customer', text: 'Salom', extId: `i${tg}` });
  inbox.add(bizId, { leadId: l.id, channel: 'bot', direction: 'out', by: 'owner', text: 'Assalomu alaykum, eshitaman', extId: `o${tg}` });
  sql.run('UPDATE inbox SET created_at = ? WHERE lead_id = ?', ago(days), l.id);
  sql.run('UPDATE leads SET updated_at = ?, last_inbound_at = ?, created_at = ? WHERE id = ?', ago(days), ago(days), ago(days + 1), l.id);
  return leads.get(bizId, l.id)!;
}
const make = (slug: string) => businesses.create(slug, 'x', { ...emptyBusiness('Sinov klinika', 'stomatologiya'), offerings: [{ id: 'o1', name: 'Tish tozalash', price: 250_000 }] });
const TEXT = "Assalomu alaykum! Savolingiz bo'lsa, bemalol yozing — yordam beramiz.";
/** Egasi bitta kartani tasdiqlaydi */
const approve = async (bizId: string, name: string, by: 'owner' | 'staff' = 'owner', kind: FollowKind = 'silent') => {
  const o = outbound.create(bizId, TEXT, [quiet(bizId, name).id], { kind });
  return sendOutbound(businesses.byId(bizId)!, o.id, by);
};
const trusted = async (slug: string) => {
  const biz = make(slug);
  for (let i = 0; i < NEED; i++) await approve(biz.id, `Tasdiq${i}`);
  ownSending.set(biz.id, 'silent', true);
  sent.length = 0; told.length = 0;
  return biz;
};
const ctxOf = (bizId: string, own?: Map<string, FollowKind>) => ({ biz: businesses.byId(bizId)!, artifacts: [] as never[], ...(own ? { ownOutreach: own } : {}) });
const draft = async (bizId: string, leadIds: string[], text: string, own?: Map<string, FollowKind>, extra: object = {}) => {
  const ctx = { ...ctxOf(bizId, own), ...extra };
  const r = await runTool('draft_followup', { lead_ids: leadIds, text }, ctx);
  assert.equal(r.isError, false, r.content);
  return { out: JSON.parse(r.content) as Record<string, unknown>, cards: ctx.artifacts.length, row: outbound.list(bizId, 1)[0] };
};

console.log('\n# Qoida (sof)');
await check('ketma-ketlik: bekor qilingani sanoqni uzadi', () => {
  assert.equal(streakOf(Array(10).fill('sent')), 10);
  assert.equal(streakOf(['sent', 'sent', 'cancelled', 'sent']), 2);
  assert.equal(streakOf(['cancelled', ...Array(20).fill('sent')]), 0);
  assert.equal(streakOf([]), 0);
});
await check('turni kod aniqlaydi: kelishilgan kun, jim qolgan; boshqasi — tursiz', () => {
  const now = new Date('2026-12-20T10:00:00');
  const at = (d: number) => new Date(now.getTime() - d * DAY).toISOString();
  assert.equal(followKind({ nextAt: '2026-12-20T15:00', lastAt: at(1) }, now, 3), 'step');
  assert.equal(followKind({ nextAt: '2026-12-18T09:00', lastAt: at(1) }, now, 3), 'step');
  assert.equal(followKind({ nextAt: null, lastAt: at(4) }, now, 3), 'silent');
  assert.equal(followKind({ nextAt: '2026-12-25T09:00', lastAt: at(4) }, now, 3), 'silent', 'qadam oldinga surilgan bo\'lsa ham — u jim qolgan');
  assert.equal(followKind({ nextAt: null, lastAt: at(1) }, now, 3), null);
  assert.equal(followKind({ nextAt: null, lastAt: null }, now, 3), null, 'hech yozishilmagan — jim qolgan emas');
});
await check("matn: oddiy gap o'tadi; havola, raqam, narx, chegirma, pul, aniq vaqt va'dasi — yo'q", () => {
  const known = { told: 'Tish tozalash: 250000', all: 'Tish tozalash: 250000, tel +998 90 123 45 67' };
  const block = (t: string) => contentBlock(t, known);
  assert.equal(block(TEXT), null);
  assert.equal(block("Tish tozalash 250 000 so'm — qulay vaqtingizni yozing."), null, 'egasi aytgan narx');
  for (const t of ['Batafsil: https://yolgon.uz/aksiya', 'Yozing: t.me/begona_kanal', 'Yozing: @begona_admin', 'Raqamimiz 90 999 88 77', "Tish tozalash 150 000 so'm", 'Sizga 20% chegirma!', "Qarzingizni to'lab qo'ysangiz",
    'Оплату когда внесёте?', 'Ertaga 10:00 da kutamiz']) {
    assert.ok(block(t), `o'tib ketdi: ${t}`);
  }
});
await check('ertalabki reja: ruxsat berilgan tur — kunlik chegaragacha o\'zi, qolgani — karta', () => {
  const now = new Date('2026-12-20T08:00:00');
  const at = (d: number) => new Date(now.getTime() - d * DAY).toISOString();
  const lead = (id: string, nextAt: string | null = null) => ({ id, name: id, phone: null, username: null, reachable: true, channel: 'bot', lastInboundAt: at(9), source: '', stage: 'contacted', note: null, nextStep: nextAt ? 'yozish' : null, nextAt, createdAt: at(20), updatedAt: at(9) }) as never;
  const base = { now, ownerName: 'Aziz', profile: industryOf('stomatologiya'), tasks: [], repliesPending: 0, outboundDrafts: 0, crmLines: [], holidays: [], week: null, recall: 0, autoPrep: true };
  const list = [lead('k1', '2026-12-20T09:00'), ...Array.from({ length: 9 }, (_, i) => lead(`j${i}`))];
  const p = planText({ ...base, leads: list, own: { kinds: ['silent'], left: 3 } })!;
  assert.equal(p.prep.filter(x => x.kind === 'silent').length, 3, 'chegara — 3 ta');
  assert.deepEqual(p.prep.filter(x => x.kind === 'step').map(x => x.id), ['k1'], 'ruxsatsiz tur — kartaga tayyorlanadi');
  assert.match(p.html, /3 ta .*o'zi yozyapti/);
  assert.match(p.html, /1 ta .*xabar tayyorlayapti/);
  const old = planText({ ...base, leads: list })!;
  assert.equal(old.prep.length, 5, 'ruxsat yo\'q — avvalgidek');
  assert.ok(!/o'zi yozyapti/.test(old.html));
});

console.log('\n# Ishonch yig\'ilishi');
const a = make('ishonch-a');
await check('qoralamada tur yoziladi; bir nechta mijozga — tursiz (o\'zi yuborilmaydi)', async () => {
  const x = quiet(a.id, 'Aziza'), y = quiet(a.id, 'Bobur');
  assert.equal((await draft(a.id, [x.id], TEXT)).row.kind, 'silent');
  assert.equal((await draft(a.id, [x.id, y.id], TEXT)).row.kind, null);
  sql.run("DELETE FROM outbound WHERE business_id = ?", a.id);
});
await check('faqat egasining tasdig\'i sanaladi: xodim yuborgani ham, hech kimga yetmagani ham — yo\'q', async () => {
  await approve(a.id, 'Egasi1');
  await approve(a.id, 'Xodim1', 'staff');
  broken = true; await approve(a.id, 'Yetmadi1'); broken = false;
  const r = ownSending.row(a.id, 'silent');
  assert.deepEqual([r.approved, r.canEnable, r.on], [1, false, false]);
});
await check('bekor qilinsa — sanoq boshidan; boshqa turga ta\'siri yo\'q', async () => {
  await approve(a.id, 'Qadam1', 'owner', 'step');
  const o = outbound.create(a.id, TEXT, [quiet(a.id, 'Bekor1').id], { kind: 'silent' });
  outbound.finish(a.id, o.id, 'cancelled', 'owner');
  assert.equal(ownSending.row(a.id, 'silent').approved, 0);
  assert.equal(ownSending.row(a.id, 'step').approved, 1);
});
await check(`${NEED - 1} tasida jim, ${NEED}-sida taklif (tugmalari bilan); 7 kun ichida qayta yo'q`, async () => {
  for (let i = 0; i < NEED - 1; i++) await approve(a.id, `S${i}`);
  assert.equal(ownOffer(a.id, 'silent'), null);
  assert.throws(() => ownSending.set(a.id, 'silent', true), /9\/10|9 ta/);
  await approve(a.id, 'S-oxirgi');
  const offer = ownOffer(a.id, 'silent');
  assert.ok(offer, 'taklif kerak edi');
  assert.match(offer.html, /endi o'zim yozaymi/i);
  assert.match(offer.html, new RegExp(`kuniga ko'pi bilan ${DEFAULT_PER_DAY} ta`));
  assert.deepEqual(offer.keyboard.inline_keyboard[0].map(b => ('callback_data' in b ? b.callback_data : '')), [`${OWN_CODE}|on:silent`, `${OWN_CODE}|no:silent`]);
  assert.equal(ownOffer(a.id, 'silent'), null, 'darhol yana — yo\'q');
  assert.ok(ownOffer(a.id, 'silent', new Date(Date.now() + 8 * DAY)), '8 kundan keyin — yana');
});
await check('«Ha» tugmasi yoqadi, «Hozircha yo\'q» — yo\'q; begona qiymat — rad', () => {
  assert.equal(ownButton(a.id, 'no:silent').on, false);
  assert.equal(ownSending.row(a.id, 'silent').on, false);
  assert.equal(ownButton(a.id, 'on:silent').on, true);
  assert.equal(ownSending.row(a.id, 'silent').on, true);
  assert.equal(ownSending.row(a.id, 'step').on, false, 'boshqa tur yoqilmaydi');
  assert.equal(ownButton(a.id, 'on:hammasi').on, false);
});
await check('egasi to\'xtatsa — o\'zi qayta yoqa oladi (sanoqsiz); hech yoqmagan tur — yo\'q', () => {
  ownSending.set(a.id, 'silent', false);
  assert.deepEqual([ownSending.row(a.id, 'silent').on, ownSending.row(a.id, 'silent').canEnable], [false, true]);
  ownSending.set(a.id, 'silent', true);
  assert.throws(() => ownSending.set(a.id, 'step', true));
});

console.log('\n# O\'zi yuborish');
const b = await trusted('ishonch-b');
await check('ertalabki tayyorgarlik: tugmasiz ketadi, karta yo\'q, kim yuborgani yoziladi', async () => {
  const l = quiet(b.id, 'Dilnoza');
  const r = await draft(b.id, [l.id], TEXT, new Map([[l.id, 'silent']]));
  assert.match(String(r.out.status), /^sent/);
  assert.deepEqual([r.cards, sent.length, sent[0]?.to], [0, 1, 'Dilnoza']);
  assert.deepEqual([r.row.status, r.row.decidedBy, r.row.sentCount], ['sent', 'palantir', 1]);
});
await check('o\'sha mijozga ikkinchi xabar — o\'zi emas, karta (sababi bilan)', async () => {
  const l = leads.active(b.id).find(x => x.name === 'Dilnoza')!;
  const r = await draft(b.id, [l.id], `${TEXT} Kutamiz.`, new Map([[l.id, 'silent']]));
  assert.deepEqual([r.cards, r.row.status, sent.length], [1, 'draft', 1]);
  assert.match(r.row.note ?? '', /yaqinda/);
});
await check('egasi suhbatda so\'rasa, jadvaldagi qoida yoki ro\'yxatda yo\'q mijoz — doim karta', async () => {
  const l = quiet(b.id, 'Elyor'), other = quiet(b.id, 'Feruza');
  const n = sent.length;
  for (const [own, extra] of [[undefined, {}], [undefined, { unattended: true, as: 'qabulxona' }], [new Map([[other.id, 'silent']]), {}]] as const) {
    const r = await draft(b.id, [l.id], TEXT, own as Map<string, FollowKind> | undefined, extra);
    assert.deepEqual([r.cards, r.row.status], [1, 'draft']);
  }
  assert.equal(sent.length, n);
});
await check('ruxsat berilmagan tur va bir nechta mijoz — karta', async () => {
  const l = quiet(b.id, 'Gulnora'), m = quiet(b.id, 'Hasan');
  const n = sent.length;
  assert.equal((await draft(b.id, [l.id], TEXT, new Map([[l.id, 'step']]))).row.status, 'draft');
  assert.equal((await draft(b.id, [l.id, m.id], TEXT, new Map([[l.id, 'silent'], [m.id, 'silent']]))).row.status, 'draft');
  assert.equal(sent.length, n);
});
await check('shubhali matn — karta, sababi yozilgan: narx, havola, boshqa mijozning ismi', async () => {
  const l = quiet(b.id, 'Iroda'), m = quiet(b.id, 'Jahongir');
  const own = new Map<string, FollowKind>([[l.id, 'silent'], [m.id, 'silent']]);
  const n = sent.length;
  for (const t of ["Salom! Tish tozalash endi 99 000 so'm.", 'Salom! Batafsil: https://yolgon.uz', 'Assalomu alaykum, Jahongir! Savolingiz bormi?']) {
    const r = await draft(b.id, [l.id], t, own);
    assert.deepEqual([r.row.status, r.cards, !!r.row.note], ['draft', 1, true], t);
  }
  assert.equal(sent.length, n);
  assert.equal((await draft(b.id, [l.id], 'Assalomu alaykum, Iroda! Savolingiz bormi?', own)).row.status, 'sent', 'o\'z ismi — mumkin');
});
await check('kechasi, chegara to\'lganda, javob kutayotgan yoki «yozmang» degan mijozga — o\'zi yozmaydi', () => {
  const biz = businesses.byId(b.id)!;
  const l = quiet(b.id, 'Kamola');
  const at = (h: number) => { const d = new Date(); d.setHours(h, 0, 0, 0); return d; };
  const block = (now = at(11), hours = { from: 8, to: 21 }) => ownBlock(biz, leads.get(b.id, l.id)!, 'silent', TEXT, { now, hours });
  assert.equal(block(), null);
  assert.match(block(at(23)) ?? '', /kech/i);
  ownSending.setPerDay(b.id, 1);
  assert.match(block() ?? '', /chegara/);
  ownSending.setPerDay(b.id, 20);
  inbox.add(b.id, { leadId: l.id, channel: 'bot', direction: 'in', by: 'customer', text: 'Narxi qancha?', extId: 'savol1' });
  assert.match(block() ?? '', /javob/);
  inbox.add(b.id, { leadId: l.id, channel: 'bot', direction: 'out', by: 'owner', text: 'Yozdim', extId: 'javob1' });
  assert.equal(block(), null);
  replies.create(b.id, { leadId: l.id, channel: 'bot', text: 'Taklif', status: 'pending', note: null, dueAt: null });
  assert.match(block() ?? '', /javob/);
  optOuts.mark(b.id, l.id);
  assert.match(block() ?? '', /yozmang/);
  ownSending.setPerDay(b.id, DEFAULT_PER_DAY);
});
await check("Instagram'ning 24 soati o'tgan yoki yozib bo'lmaydigan mijoz — o'zi yozmaydi", () => {
  const biz = businesses.byId(b.id)!;
  const l = quiet(b.id, 'Laziz');
  const block = (v: { channel?: 'instagram'; lastInboundAt?: string | null; botBlockedAt?: string } = {}) =>
    ownBlock(biz, { ...leads.get(b.id, l.id)!, ...v }, 'silent', TEXT, { hours: { from: 0, to: 24 } });
  assert.equal(block(), null);
  assert.match(block({ botBlockedAt: ago(1) }) ?? '', /yozib bo'lmaydi/, 'botni bloklagan');
  registerSender('instagram', { can: () => true, async send() { return 'ig1'; } });
  assert.equal(block({ channel: 'instagram', lastInboundAt: ago(0.5) }), null, '24 soat ichida — mumkin');
  for (const lastInboundAt of [ago(1.1), null]) assert.match(block({ channel: 'instagram', lastInboundAt }) ?? '', /yozib bo'lmaydi/);
});
await check('xabar yetmasa — «yuborildi» deyilmaydi, qayta ham ketmaydi', async () => {
  const c = await trusted('ishonch-yetmadi');
  const l = quiet(c.id, 'Lola');
  broken = true;
  const r = await draft(c.id, [l.id], TEXT, new Map([[l.id, 'silent']]));
  broken = false;
  assert.match(String(r.out.status), /not delivered/);
  assert.deepEqual([r.row.status, r.row.sentCount], ['sent', 0]);
  await assert.rejects(sendOutbound(c, r.row.id, 'owner'), /Allaqachon/);
  assert.match(ownDigest(c.id) ?? '', /yetmadi/);
});

console.log('\n# To\'xtatish');
await check('ikki mijoz «yozmang» desa — o\'zi to\'xtaydi, egasiga aytadi va ishonch boshidan yig\'iladi', async () => {
  const c = await trusted('ishonch-c');
  for (const n of ['Malika', 'Nodir']) {
    const l = quiet(c.id, n);
    assert.equal((await draft(c.id, [l.id], TEXT, new Map([[l.id, 'silent']]))).row.status, 'sent');
    optOuts.mark(c.id, l.id);
  }
  const l = quiet(c.id, 'Oybek');
  assert.equal((await draft(c.id, [l.id], TEXT, new Map([[l.id, 'silent']]))).row.status, 'draft');
  const r = ownSending.row(c.id, 'silent');
  assert.deepEqual([r.on, r.canEnable, r.approved], [false, false, 0]);
  assert.ok(told.some(t => /to'xtatdim/.test(t.html) && /2 ta/.test(t.html)), JSON.stringify(told));
});
await check('bir gap bilan: own_messages stop — darhol; limit; start — faqat karta, o\'zi yoqmaydi', async () => {
  const c = await trusted('ishonch-d');
  const call = async (input: object, extra: object = {}) => runTool('own_messages', input, { ...ctxOf(c.id), ...extra });
  assert.equal((await call({ action: 'limit', per_day: 3 })).isError, false);
  assert.equal(ownSending.perDay(c.id), 3);
  assert.equal((await call({ action: 'limit', per_day: 500 })).isError, true);
  assert.equal((await call({ action: 'limit', per_day: 10 }, { readStrangers: true })).isError, true, 'begona matn chegarani oshira olmaydi');
  assert.equal((await call({ action: 'stop' }, { readStrangers: true })).isError, false, 'to\'xtatish doim ochiq');
  assert.equal(ownSending.row(c.id, 'silent').on, false);
  const r = await call({ action: 'start', kind: 'silent' });
  assert.equal(r.isError, false, r.content);
  assert.equal(ownSending.row(c.id, 'silent').on, false, 'model o\'zi yoqmaydi');
  assert.ok(told.at(-1)?.buttons.includes(`${OWN_CODE}|on:silent`));
  const early = await call({ action: 'start', kind: 'step' });
  assert.match(early.content, /0\/10/);
});

console.log('\n# Hisobot');
await check('kechki hisobot: kimga nima yozilgani; bir marta', () => {
  const html = ownDigest(b.id);
  assert.ok(html);
  assert.match(html, /2 ta/);
  assert.match(html, /Dilnoza/);
  assert.match(html, /Iroda/);
  assert.match(html, /o'zing yozma/);
  ownSending.markDigest(b.id);
  assert.equal(ownDigest(b.id), null);
});
await check('«egasisiz yopilgan ishlar»: o\'zi va odam bilan — haqiqiy yozuvlardan', async () => {
  const c = make('ulush');
  assert.equal(ownShare(c.id).percent, null, 'ish yo\'q — foiz yo\'q');
  const l = quiet(c.id, 'Parvina', 1);
  const rep = (status: 'sent' | 'pending') => replies.create(c.id, { leadId: l.id, channel: 'bot', text: 'x', status, note: null, dueAt: null });
  for (let i = 0; i < 6; i++) rep('sent');
  for (let i = 0; i < 2; i++) recordOutcome(c.id, rep('sent').id, 'clean');
  rep('pending');
  await approve(c.id, 'Qodir');
  const s = ownShare(c.id);
  // 6 javob o'zi; odam bilan: 2 tasdiqlangan javob, 1 tasdiqlangan qayta yozish, egasi o'zi yozgan 1 suhbat (Parvina; Qodir bilan — 9 kun oldin, oraliqda emas)
  assert.deepEqual([s.own, s.human], [6, 4]);
  assert.equal(s.percent, 60);
});

console.log(failed ? `\n✗ ${failed} ta tekshiruv o'tmadi` : "\n✓ hammasi o'tdi");
process.exit(failed ? 1 : 0);
