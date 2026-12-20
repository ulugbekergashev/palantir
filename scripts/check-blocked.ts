/**
 * Mijoz botni bloklasa (2026-12-19: egasi «Mijozga yozish»ni bosib, «403: Forbidden: bot was blocked by the user» oynasini ko'rdi):
 *   Telegram xatosi egasiga o'zbekcha sabab bo'lib chiqadi;
 *   bloklagan mijoz kartasi belgilanadi — bot unga yoza olmaydi, «Mijozga yozish» tugmasi yo'qoladi, kartada «🚫 Botni bloklagan»;
 *   qaytib /start bosgan yoki yozgan — blok yechiladi;
 *   botni havolasiz (Telegram qidiruvidan) ochgan odam kartada «qidiruvdan topgan» deb ko'rinadi;
 *   yordamchi ko'rsatmasida bot nomi bor — «qayerga yozgan?» savoliga aniq javob.
 * Ishga tushirish: npm run test:blocked
 */
import './isolate';
import assert from 'node:assert/strict';

const { businesses, leads } = await import('../server/db');
const { emptyBusiness } = await import('../server/validate');
const { hashPassword } = await import('../server/auth');
const { tgErrorText, isBlockedError } = await import('../server/inbox/tgErrors');
const { requestHtml, keyboard } = await import('../server/requests/index');
const { NO_LINK_SOURCE, botBlock, setBotIdentity } = await import('../server/botIdentity');

let failed = 0;
function check(name: string, fn: () => void): void {
  try {
    fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).stack?.split('\n').slice(0, 3).join('\n    ')}`);
  }
}

console.log('\n# Telegram xatosi — o\'zbekcha');
const BLOCKED = new Error('403: Forbidden: bot was blocked by the user');
check('bloklagan — ism bilan, «bloklagan» deb', () => {
  const t = tgErrorText(BLOCKED, 'Бахор');
  assert.ok(t.startsWith('Бахор botni bloklagan'), t);
  assert.ok(!/Forbidden/.test(t), t);
});
check('bloklash xatosi taniladi, boshqasi — yo\'q', () => {
  assert.equal(isBlockedError(BLOCKED), true);
  assert.equal(isBlockedError(new Error('400: Bad Request: chat not found')), false);
});
check('akkaunt o\'chirilgan, botni ochmagan, cheklov — tushunarli', () => {
  assert.match(tgErrorText(new Error('403: Forbidden: user is deactivated'), 'Ali'), /akkaunti o'chirilgan/);
  assert.match(tgErrorText(new Error('400: Bad Request: chat not found'), 'Ali'), /botni ochmagan/);
  assert.match(tgErrorText(new Error('429: Too Many Requests: retry after 17'), 'Ali'), /17 soniyadan keyin/);
});
check('notanish xato — o\'zgarishsiz', () => assert.equal(tgErrorText(new Error('ETIMEDOUT')), 'ETIMEDOUT'));

console.log('\n# Bloklagan mijoz kartasi');
const biz = businesses.create('sinov-blok', hashPassword('sinov-parol-1'), emptyBusiness('Palantir', 'Xizmat'));
const lead = leads.fromTelegram(biz.id, '647202923', 'Бахор', 'AbdurasulovaBahor', NO_LINK_SOURCE, null);
const req = {
  id: 'r1', leadId: lead.id, kind: 'callback', status: 'open', phone: null, name: null, summary: "Mijoz telefon orqali bog'lana olmadi",
  whenText: null, dueAt: null, quote: null, source: 'bot', attempts: 1, result: null, doneBy: null, createdAt: '', updatedAt: '', closedAt: null,
} as const;
const buttons = (l = leads.get(biz.id, lead.id)) => (keyboard(req as never, l)?.inline_keyboard ?? []).flat().map(b => b.text);

check('yangi mijoz — bot yoza oladi, «Mijozga yozish» bor', () => {
  assert.equal(lead.reachable, true);
  assert.ok(buttons().includes('💬 Mijozga yozish'), buttons().join(', '));
});
check('havolasiz kelgan — kartada «qidiruvdan topgan»', () => assert.match(requestHtml(req as never, lead), /Telegram bot \(qidiruvdan topgan\)/));
check('blokladi — belgilanadi, yozib bo\'lmaydi, tugma yo\'q, kartada aytiladi', () => {
  const changed = leads.setBotBlocked('647202923', true);
  assert.equal(changed.length, 1);
  const l = leads.get(biz.id, lead.id)!;
  assert.ok(l.botBlockedAt);
  assert.equal(l.reachable, false);
  assert.ok(!buttons(l).includes('💬 Mijozga yozish'), buttons(l).join(', '));
  assert.match(requestHtml(req as never, l), /🚫 <b>Botni bloklagan<\/b>/);
});
check('qayta bloklash — o\'zgargan karta yo\'q (kartalar bekorga yangilanmaydi)', () => assert.equal(leads.setBotBlocked('647202923', true).length, 0));
check('botga yana yozdi — blok yechiladi', () => {
  leads.fromChannel(biz.id, 'bot', { tgUserId: '647202923', name: 'Бахор', username: 'AbdurasulovaBahor' }, NO_LINK_SOURCE);
  const l = leads.get(biz.id, lead.id)!;
  assert.equal(l.botBlockedAt, null);
  assert.equal(l.reachable, true);
});
check('/start (Telegram\'da «Restart») — blok yechiladi', () => {
  leads.setBotBlocked('647202923', true);
  leads.fromTelegram(biz.id, '647202923', 'Бахор', 'AbdurasulovaBahor', NO_LINK_SOURCE, null);
  assert.equal(leads.get(biz.id, lead.id)!.botBlockedAt, null);
});
check('blokdan chiqardi (Telegram aytdi) — yechiladi', () => {
  leads.setBotBlocked('647202923', true);
  assert.equal(leads.setBotBlocked('647202923', false).length, 1);
  assert.equal(leads.get(biz.id, lead.id)!.reachable, true);
});

console.log('\n# Yordamchi o\'z botini biladi');
check('bot ulanmagan — blok yo\'q', () => { setBotIdentity(null); assert.equal(botBlock(), ''); });
check('bot nomi va @username, qidiruvdan topilishi — ko\'rsatmada', () => {
  setBotIdentity({ username: 'ulugbekassistantaibot', name: 'Palantir' });
  const t = botBlock();
  assert.ok(t.includes('@ulugbekassistantaibot') && t.includes('«Palantir»'), t);
  assert.ok(t.includes(NO_LINK_SOURCE) && /Telegram search/.test(t), t);
});

console.log(failed ? `\n✗ ${failed} ta tekshiruv o'tmadi` : "\n✓ hammasi o'tdi");
process.exit(failed ? 1 : 0);
