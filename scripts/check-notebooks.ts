/**
 * Palantir daftari (server/notebook) — brauzer va AI'siz: javobdan son to'g'ri o'qiladimi, hisob aniqmi, xodimdan o'z vaqtida so'raladimi,
 * hech narsa ikki marta sanalmaydimi va to'ldirilmagan kun egasidan yashirilmaydimi.
 * Ishga tushirish: npm run test:notebooks
 */
import './isolate';
import assert from 'node:assert/strict';
import type { NoteColumn, NoteRow } from '../src/types';

const { parseAnswer, parseNumber, splitAnswers } = await import('../server/notebook/answer');
const { toAsk, toColumns } = await import('../server/notebook/spec');
const { before, groupRows, totalsOf } = await import('../server/notebook/totals');
const { askText, numberText, shortNumber, valueText } = await import('../src/lib/notebook');

let failed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try { await fn(); console.log(`  ✓ ${name}`); } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).stack?.split('\n').slice(0, 10).join('\n    ')}`);
  }
}

const col = (v: Partial<NoteColumn> = {}): NoteColumn => ({ id: 'c1', name: 'Kofe', type: 'number', unit: 'dona', total: 'sum', options: [], ...v });
const money = col({ id: 'c2', name: 'Tushum', type: 'money', unit: null });
const value = (text: string, unit: string | null = null) => { const a = parseNumber(text, unit); return a.kind === 'ok' ? a.value : a.kind; };

console.log('Javobdan son');
await check('raqam, so\'z va qisqartma bilan yozilgani bir xil o\'qiladi', () => {
  const same: [string, number][] = [
    ['12', 12], ['12 ta', 12], ['12ta', 12], ['12 dona sotildi', 12], ['1 200 000', 1_200_000], ['1.200.000', 1_200_000], ['1,200,000', 1_200_000], ['1\u00a0200', 1200], ['450 ming', 450_000], ['450k', 450_000], ['450К', 450_000], ['1,5 mln', 1_500_000],
    ['2 mln 300 ming', 2_300_000], ['2 million 300 ming so\'m', 2_300_000], ['o\'n ikki', 12], ['o‘n ikkita', 12], ['yigirma besh', 25], ['bir yarim million', 1_500_000], ['полтора миллиона', 1_500_000], ['двенадцать', 12], ['450 тысяч', 450_000], ['450 тыс', 450_000],
    ['0', 0], ["yo'q", 0], ['Yo‘q.', 0], ['нет', 0], ['nol', 0], ['hech narsa', 0], ['7,5', 7.5], ['0,5', 0.5], ['yarim', 0.5], ['bugun 12 ta', 12], ['100', 100], ['yuz ellik', 150], ['12 500', 12_500], ['99 999', 99_999],
  ];
  for (const [text, want] of same) assert.equal(value(text), want, text);
});
await check('ikki son, manfiy son va tushunarsiz gap — yozilmaydi, so\'raladi', () => {
  for (const text of ['12 ta katta 5 ta kichik', '10 20', '5x3', '3 + 4', '-5', '− 5', 'ancha', 'bilmayman', '', '   ', '90 123 45 67', '99999999999999', 'besh olti ming']) assert.equal(value(text), 'bad', text);
});
await check('«1.500 kg» — bir yarim yoki bir ming besh yuz: so\'raladi; dona va so\'mda — ming', () => {
  const a = parseNumber('1.500', 'kg');
  assert.ok(a.kind === 'doubt'); assert.deepEqual(a.options, [1.5, 1500]);
  assert.equal(value('1.500', 'dona'), 1500); assert.equal(value('1 500', 'kg'), 1500, "bo'sh joy bilan — aniq ming"); assert.equal(value('1.500.000', 'kg'), 1_500_000); assert.equal(value('1,5', 'kg'), 1.5);
});
await check('«450» so\'m: tarix yo\'q bo\'lsa ham, bo\'lsa ham — «450 mingmi?» deb so\'raladi', () => {
  const first = parseAnswer(money, '450'); assert.ok(first.kind === 'doubt'); assert.deepEqual(first.options, [450_000, 450]);
  const later = parseAnswer(money, '450', [400_000, 520_000, 480_000]); assert.ok(later.kind === 'doubt'); assert.equal(later.options[0], 450_000);
  assert.equal(parseAnswer(money, '450 ming', [400_000, 520_000, 480_000]).kind, 'ok');
  assert.equal(parseAnswer(col({ type: 'money', unit: '$' }), '450').kind, 'ok', 'dollarda 450 — oddiy son');
});
await check('odatdagidan keskin farq qilsa — so\'raladi; nol va birinchi kunlar — so\'ralmaydi', () => {
  const a = parseAnswer(col(), '500', [40, 55, 60]); assert.ok(a.kind === 'doubt'); assert.deepEqual(a.options, [500]); assert.match(a.why, /55 dona/);
  assert.equal(parseAnswer(col(), '3', [40, 55, 60]).kind, 'doubt');
  assert.equal(parseAnswer(col(), '0', [40, 55, 60]).kind, 'ok'); assert.equal(parseAnswer(col(), '500', [40, 55]).kind, 'ok'); assert.equal(parseAnswer(col(), '120', [40, 55, 60]).kind, 'ok');
});
await check('ha/yo\'q, tanlov va matn', () => {
  const yes = col({ type: 'yesno', unit: null }), pick = col({ type: 'choice', unit: null, total: 'none', options: ['Naqd', 'Karta', "O'tkazma"] }), text = col({ type: 'text', unit: null, total: 'none' });
  for (const t of ['ha', 'Ha', 'да', '+', 'keldi']) assert.deepEqual(parseAnswer(yes, t), { kind: 'ok', value: 1 }, t);
  for (const t of ["yo'q", 'нет', '-', 'kelmadi']) assert.deepEqual(parseAnswer(yes, t), { kind: 'ok', value: 0 }, t);
  assert.equal(parseAnswer(yes, 'balki').kind, 'bad');
  assert.deepEqual(parseAnswer(pick, 'karta'), { kind: 'ok', value: 'Karta' }); assert.deepEqual(parseAnswer(pick, 'o‘tkazma'), { kind: 'ok', value: "O'tkazma" }); assert.deepEqual(parseAnswer(pick, 'naq'), { kind: 'ok', value: 'Naqd' }); assert.equal(parseAnswer(pick, 'qarz').kind, 'bad');
  assert.deepEqual(parseAnswer(text, '  yangi   mijoz \n keldi '), { kind: 'ok', value: 'yangi mijoz keldi' }); assert.equal(parseAnswer(text, '  ').kind, 'bad');
});
await check('hammasi bitta xabarda: qatorlab, raqamlab yoki vergul bilan; soni to\'g\'ri kelmasa — bitta javob', () => {
  assert.deepEqual(splitAnswers('12\n5\n450 ming', 3), ['12', '5', '450 ming']); assert.deepEqual(splitAnswers('1. 12\n2. 5\n3) 450 ming', 3), ['12', '5', '450 ming']); assert.deepEqual(splitAnswers('12, 5, 450 ming', 3), ['12', '5', '450 ming']);
  assert.equal(splitAnswers('12\n5', 3), null); assert.equal(splitAnswers('1,5', 2), null, 'o\'nli kasr — ikki javob emas'); assert.equal(splitAnswers('12', 1), null);
});

console.log('Jadval va hisob');
await check('ustunlar: takror nom, variantsiz tanlov va ortiqcha ustun — savol bo\'ladi', () => {
  const bad = (input: Parameters<typeof toColumns>[0]) => assert.equal(toColumns(input).ok, false);
  bad([]); bad([{ name: 'Kofe', type: 'number' }, { name: 'kofe', type: 'money' }]); bad([{ name: "To'lov", type: 'choice', options: ['Naqd'] }]); bad([{ name: 'X', type: 'formula' }]); bad(Array.from({ length: 13 }, (_, i) => ({ name: `U${i}`, type: 'number' })));
  const r = toColumns([{ name: ' <b>Kofe</b> ', type: 'number', unit: 'dona' }, { name: 'Izoh', type: 'text', total: 'sum', unit: 'kg' }]);
  assert.ok(r.ok); assert.equal(r.value[0].name, 'b Kofe /b'); assert.equal(r.value[1].total, 'none'); assert.equal(r.value[1].unit, null);
});
await check('daftar o\'zgarsa: nomi saqlangan ustunning yozuvlari qoladi, turi almashgani — yangi ustun', () => {
  const old = toColumns([{ name: 'Kofe', type: 'number' }, { name: 'Keldi', type: 'yesno' }]); assert.ok(old.ok);
  const next = toColumns([{ name: 'Choy', type: 'number' }, { name: 'KOFE', type: 'number', unit: 'stakan' }, { name: 'Keldi', type: 'number' }, { id: old.value[0].id, name: 'Yana', type: 'number' }], old.value); assert.ok(next.ok);
  const id = Object.fromEntries(next.value.map(c => [c.name, c.id]));
  const was = old.value.map(c => c.id);
  assert.equal(id.KOFE, was[0]); assert.equal(new Set(next.value.map(c => c.id)).size, 4, 'id takrorlanmaydi'); assert.ok(!was.includes(id.Choy)); assert.notEqual(id.Keldi, was[1]);
  const without = toColumns([{ name: 'Kofe', type: 'number' }], old.value); assert.ok(without.ok); const again = toColumns([{ name: 'Kofe', type: 'number' }, { name: 'Choy', type: 'number' }], without.value); assert.ok(again.ok);
  assert.ok(!was.includes(again.value[1].id), "olib tashlangan ustunning id'si qayta ishlatilmaydi: eski sonlari yangi ustunga tushmasin");
});
await check('so\'rash vaqti: soatsiz kun — savol; oyning kuni; hamma kun — «har kuni»', () => {
  assert.equal(toAsk({ days: [1] }).ok, false); assert.equal(toAsk({ at: '25:00' }).ok, false);
  const a = toAsk({ at: '9:00', days: [7, 1, 1], for_yesterday: true }); assert.ok(a.ok); assert.deepEqual(a.value, { at: '09:00', days: [1, 7], yesterday: true }); assert.equal(askText(a.value, 'daily'), 'Du, Ya, 09:00 (kechagi kun haqida)');
  const all = toAsk({ at: '21:00', days: [1, 2, 3, 4, 5, 6, 7] }); assert.ok(all.ok); assert.equal(askText(all.value, 'daily'), 'har kuni, 21:00');
  const none = toAsk({}); assert.ok(none.ok); assert.equal(none.value, null);
});
let n = 0;
const row = (day: string, values: NoteRow['values'], by = 'Dilnoza'): NoteRow => ({ id: `r${++n}`, notebookId: 'n', day, values, personId: by, by, via: 'telegram', createdAt: new Date(2026, 11, 1, 0, n).toISOString(), updatedAt: '', edited: false });
await check('jami, oxirgi holat, o\'rtacha; bo\'sh katak nol deb olinmaydi', () => {
  const un = col({ id: 'c3', name: 'Un', unit: 'kg', total: 'last' }), temp = col({ id: 'c4', name: 'Harorat', unit: '°C', total: 'avg' }), came = col({ id: 'c5', name: 'Keldi', type: 'yesno', unit: null });
  const rows = [row('2026-12-02', { c1: 5, c3: 40, c4: 10, c5: 1 }), row('2026-12-03', { c1: 0.1, c3: 12, c4: null, c5: 0 }), row('2026-12-01', { c1: 0.2, c3: 90, c4: 20, c5: 1 })];
  const t = totalsOf([col(), un, temp, came, col({ id: 'c6', type: 'text', total: 'none' })], rows).map(x => [x.column.name, x.value, x.filled, x.day]);
  assert.deepEqual(t, [['Kofe', 5.3, 3, null], ['Un', 12, 3, '2026-12-03'], ['Harorat', 15, 2, null], ['Keldi', 2, 3, null]]);
  assert.equal(totalsOf([col()], [])[0].value, null, "yozuv yo'q — nol emas, noma'lum");
});
await check('guruhlash: kun, hafta, oy, odam va tanlov bo\'yicha', () => {
  const rows = [row('2026-11-30', { c1: 1, p: 'Naqd' }), row('2026-12-01', { c1: 2, p: 'Karta' }, 'Karim'), row('2026-12-07', { c1: 4, p: 'Naqd' }), row('2026-12-07', { c1: 8, p: 'Naqd' }, 'Karim')];
  const by = (g: string) => Object.fromEntries(groupRows([col()], rows, g).map(x => [x.key, x.totals[0].value]));
  assert.deepEqual(by('day'), { '2026-11-30': 1, '2026-12-01': 2, '2026-12-07': 12 }); assert.deepEqual(by('week'), { '2026-11-30': 3, '2026-12-07': 12 }); assert.deepEqual(by('month'), { '2026-11': 1, '2026-12': 14 });
  assert.deepEqual(by('person'), { Dilnoza: 5, Karim: 10 }); assert.deepEqual(by('p'), { Naqd: 13, Karta: 2 });
  assert.deepEqual(before('2026-12-14', '2026-12-20'), { from: '2026-12-07', to: '2026-12-13' });
});
await check('ko\'rinish: minglar ajratiladi, birlik yoziladi', () => {
  assert.deepEqual([0, 950, 9_999, 12_000, 1_250_000, 3_000_000_000, -45_000].map(shortNumber), ['0', '950', '9 999', '12 ming', '1,3 mln', '3 mlrd', '−45 ming'], "grafik o'qi uchun qisqa son");
  assert.equal(numberText(1234567.5), '1 234 567,5'); assert.equal(valueText(money, 450_000), "450 000 so'm"); assert.equal(valueText(col(), 0), '0 dona'); assert.equal(valueText(col(), null), '—'); assert.equal(valueText(col({ type: 'yesno' }), 0), "yo'q");
});

console.log(failed ? `\n${failed} ta sinov yiqildi` : '\nHammasi joyida');
process.exit(failed ? 1 : 0);
