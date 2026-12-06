/**
 * AI chiquvchi qo'ng'iroq (server/voice/outcalls.ts) — Asterisk, Telegram va AI'siz:
 *   faqat O'zbekiston raqami; reja — hali hech kimga qo'ng'iroq qilinmaydi; «📞» bosilsa bir marta teriladi (ikkinchi bosish — yo'q),
 *   terib bo'lmasa — reja qayta bosiladigan bo'lib qoladi; bekor qilingani terilmaydi; ko'tarilmasa — «ko'tarmadi»;
 *   AI maqsadni faqat terilayotgan qo'ng'iroqda oladi (boshqa biznes kaliti, eski kod — yo'q); natija qo'ng'iroq jurnaliga
 *   (chiquvchi, mijoz kartasi bilan); yozuv — faqat WAV, bir marta, panelda tinglanadi; asbob — faqat egasi kuzatganda.
 * Ishga tushirish: npm run test:outcalls
 */
import './isolate';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { Request, Response } from 'express';

process.env.OUTCALL_NO_ANSWER_MS = '400';
process.env.OUTCALL_TALK_MAX_MS = '1500';

const express = (await import('express')).default;
const { businesses, calls, leads } = await import('../server/db');
const { emptyBusiness } = await import('../server/validate');
const { newVoiceKey, voiceKeyOwner } = await import('../server/voice/agentKey');
const { mountOutcalls, outcalls, planOutcall, setDialer, startOutcall, cancelOutcall, outcallButton, uzPhone } = await import('../server/voice/outcalls');
const { OUTCALL_DEFS } = await import('../server/voice/outcallTools');
const { phoneCalls, RECORDINGS_DIR } = await import('../server/phone/store');

let failed = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${(e as Error).stack?.split('\n').slice(0, 3).join('\n    ')}`);
  }
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const biz = businesses.create('qongiroq-sinov', 'x', emptyBusiness('Sinov klinika', 'stomatologiya'));
const other = businesses.create('qongiroq-boshqa', 'x', emptyBusiness('Boshqa', 'stomatologiya'));
const key = newVoiceKey(biz.id), otherKey = newVoiceKey(other.id);

const dialed: { dial: string; code: string }[] = [];
let dialError: string | null = null;
setDialer(async (_b, dial, code) => {
  if (dialError) throw new Error(dialError);
  dialed.push({ dial, code });
});

// Ovozli agent darvozasi (routes.ts asAgent bilan bir xil)
const app = express();
app.use(express.json());
const asAgent = (fn: (req: Request, res: Response, b: typeof biz) => unknown) => (req: Request, res: Response) => {
  const id = voiceKeyOwner(req.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '');
  const b = id ? businesses.byId(id) : undefined;
  if (!b) return res.status(401).json({ error: "Kalit noto'g'ri" });
  return fn(req, res, b);
};
mountOutcalls(app, { asAgent, bad: (res, e) => res.status(400).json({ error: e.message }), who: b => b.profile.name });
const server = app.listen(0, '127.0.0.1');
await new Promise(r => server.once('listening', r));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const api = (p: string, init: RequestInit = {}, k = key) => fetch(base + p, { ...init, headers: { authorization: `Bearer ${k}`, ...(init.body && typeof init.body === 'string' ? { 'content-type': 'application/json' } : {}), ...init.headers } });

console.log('\n# Raqam');
await check("faqat O'zbekiston raqami", () => {
  assert.equal(uzPhone('+998 90 123 45 67'), '+998901234567');
  assert.equal(uzPhone('901234567'), '+998901234567');
  assert.equal(uzPhone('0901234567'), '+998901234567');
  assert.equal(uzPhone('+7 916 123 45 67'), null);
  assert.equal(uzPhone('+44 20 7946 0958'), null);
  assert.equal(uzPhone('12345'), null);
});

console.log('\n# Reja va tugmalar');
await check("reja — hali hech kimga qo'ng'iroq qilinmaydi, kod faqat raqamlardan", async () => {
  const o = await planOutcall(biz, { phone: '90 123 45 67', name: 'Sardor', goal: "Ertangi qabulni tasdiqlat", leadId: null });
  assert.equal(o.status, 'draft');
  assert.match(o.id, /^\d{10}$/);
  assert.equal(o.phone, '+998901234567');
  assert.equal(dialed.length, 0);
});
await check('chet el raqamiga reja tuzilmaydi', async () => {
  await assert.rejects(planOutcall(biz, { phone: '+79161234567', name: null, goal: 'Salom ayt', leadId: null }), /O'zbekiston/);
});
await check("«📞» bir marta teriladi: ikkinchi bosish — yo'q", async () => {
  const o = await planOutcall(biz, { phone: '901112233', name: null, goal: 'Narxni ayt', leadId: null });
  const said = await outcallButton(biz, 'qc', o.id);
  assert.match(said ?? '', /qilyapman/);
  assert.deepEqual(dialed.at(-1), { dial: '998901112233', code: o.id });
  assert.match(await startOutcall(biz, o.id), /allaqachon/);
  assert.equal(dialed.filter(d => d.code === o.id).length, 1);
});
await check("terib bo'lmasa — sababi aytiladi, reja qayta bosiladigan bo'lib qoladi", async () => {
  const o = await planOutcall(biz, { phone: '901112244', name: null, goal: 'Narxni ayt', leadId: null });
  dialError = 'raqam ulanmadi';
  assert.match(await startOutcall(biz, o.id), /raqam ulanmadi/);
  dialError = null;
  assert.equal(outcalls.get(biz.id, o.id)?.status, 'draft');
  assert.match(await startOutcall(biz, o.id), /qilyapman/);
});
await check('bekor qilingani terilmaydi', async () => {
  const o = await planOutcall(biz, { phone: '901112255', name: null, goal: 'Narxni ayt', leadId: null });
  assert.equal(await cancelOutcall(biz, o.id), 'Bekor qilindi');
  assert.match(await startOutcall(biz, o.id), /bekor/);
  assert.equal(dialed.some(d => d.code === o.id), false);
});
await check("boshqa biznesning rejasini bosib bo'lmaydi", async () => {
  const o = await planOutcall(biz, { phone: '901112266', name: null, goal: 'Narxni ayt', leadId: null });
  assert.match(await startOutcall(other, o.id), /allaqachon/);
  assert.equal(outcalls.get(biz.id, o.id)?.status, 'draft');
});
await check("ko'tarilmasa — «ko'tarmadi»", async () => {
  const o = await planOutcall(biz, { phone: '901112277', name: null, goal: 'Narxni ayt', leadId: null });
  await startOutcall(biz, o.id);
  await sleep(700);
  assert.equal(outcalls.get(biz.id, o.id)?.status, 'no_answer');
});

console.log('\n# AI ovoz xizmati darvozasi');
const lead = leads.add(biz.id, { name: 'Malika', phone: '+998935554433', note: null, source: 'sinov' });
const talk = await planOutcall(biz, { phone: lead.phone ?? '', name: 'Malika', goal: 'Ertaga 10:00 ga kelishini tasdiqlat', leadId: lead.id });
await check("terilmagan qo'ng'iroqning maqsadi berilmaydi", async () => {
  assert.equal((await api(`/api/voice/outcall/${talk.id}`)).status, 404);
});
await startOutcall(biz, talk.id);
await check('boshqa biznes kaliti bilan — yo\'q', async () => {
  assert.equal((await api(`/api/voice/outcall/${talk.id}`, {}, otherKey)).status, 404);
  assert.equal((await api(`/api/voice/outcall/${talk.id}`, {}, 'notogri')).status, 401);
});
await check('ko\'tarildi: maqsad, ism, kimning yordamchisi; ikkinchi marta — yo\'q', async () => {
  const r = await api(`/api/voice/outcall/${talk.id}`);
  assert.equal(r.status, 200);
  const body = await r.json() as { goal: string; name: string; who: string; phone: string };
  assert.equal(body.goal, 'Ertaga 10:00 ga kelishini tasdiqlat');
  assert.equal(body.name, 'Malika');
  assert.equal(body.who, 'Sinov klinika');
  assert.equal((await api(`/api/voice/outcall/${talk.id}`)).status, 404);
});
await check('ko\'tarilgan qo\'ng\'iroq «ko\'tarmadi» bo\'lib qolmaydi', async () => {
  await sleep(600);
  assert.equal(outcalls.get(biz.id, talk.id)?.status, 'talking');
});
let callId = '';
await check("natija: qo'ng'iroq jurnaliga (chiquvchi), mijoz kartasiga; ikkinchi natija — yo'q", async () => {
  const body = JSON.stringify({ summary: 'Ertaga 10:00 da keladi', success: true, durationSec: 47, transcript: [{ who: 'ai', text: 'Assalomu alaykum' }, { who: 'caller', text: 'Va alaykum' }] });
  const r = await api(`/api/voice/outcall/${talk.id}/result`, { method: 'POST', body });
  assert.equal(r.status, 200);
  callId = ((await r.json()) as { call: { id: string } }).call.id;
  const c = phoneCalls.get(biz.id, callId)!;
  assert.equal(c.direction, 'out');
  assert.equal(c.leadId, lead.id);
  assert.match(calls.recent(biz.id).find(x => x.id === callId)!.outcome, /10:00/);
  const o = outcalls.get(biz.id, talk.id)!;
  assert.equal(o.status, 'done');
  assert.equal(o.success, true);
  assert.equal(o.callId, callId);
  assert.equal((await api(`/api/voice/outcall/${talk.id}/result`, { method: 'POST', body })).status, 404);
});

await check("ko'tardi, AI band — «ko'tarmadi» emas, «AI band»; keyin AI maqsadni ololmaydi", async () => {
  const o = await planOutcall(biz, { phone: '901112288', name: null, goal: 'Narxni ayt', leadId: null });
  await startOutcall(biz, o.id);
  assert.equal((await api(`/api/voice/outcall/${o.id}/busy`, { method: 'POST' }, otherKey)).status, 404);
  assert.equal((await api(`/api/voice/outcall/${o.id}/busy`, { method: 'POST' })).status, 200);
  await sleep(600);
  assert.equal(outcalls.get(biz.id, o.id)?.status, 'failed');
  assert.equal((await api(`/api/voice/outcall/${o.id}`)).status, 404);
});
await check("AI natija yubormay qolsa — «gaplashyapti»da qolib ketmaydi", async () => {
  const o = await planOutcall(biz, { phone: '901112299', name: null, goal: 'Narxni ayt', leadId: null });
  await startOutcall(biz, o.id);
  assert.equal((await api(`/api/voice/outcall/${o.id}`)).status, 200);
  await sleep(1_900);
  assert.equal(outcalls.get(biz.id, o.id)?.status, 'failed');
  assert.equal((await api(`/api/voice/outcall/${o.id}/result`, { method: 'POST', body: JSON.stringify({ summary: 'kech', success: true, durationSec: 1, transcript: [] }) })).status, 404);
});

console.log('\n# Yozuv');
const wav = (() => {
  const data = Buffer.alloc(16_000);
  const h = Buffer.alloc(44);
  h.write('RIFF', 0, 'latin1'); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8, 'latin1'); h.write('fmt ', 12, 'latin1');
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(2, 22); h.writeUInt32LE(8000, 24); h.writeUInt32LE(32000, 28); h.writeUInt16LE(4, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36, 'latin1'); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
})();
const upload = (id: string, body: Buffer, k = key) => api(`/api/voice/calls/${id}/audio`, { method: 'POST', body: new Uint8Array(body), headers: { 'content-type': 'audio/wav' } }, k);
await check('kalitsiz yuborilgan fayl o\'qilmaydi (401)', async () => {
  assert.equal((await upload(callId, wav, 'notogri')).status, 401);
});
await check('WAV bo\'lmagan fayl olinmaydi', async () => {
  assert.equal((await upload(callId, Buffer.from('salom dunyo, bu wav emas, bu matn: '.repeat(4)))).status, 400);
});
await check("boshqa biznes kaliti bilan yozuv qo'yib bo'lmaydi", async () => {
  assert.equal((await upload(callId, wav, otherKey)).status, 404);
});
await check('yozuv saqlanadi, panelda tinglanadi, tahlil navbatiga tushmaydi; ikkinchisi — yo\'q', async () => {
  assert.equal((await upload(callId, wav)).status, 200);
  const c = phoneCalls.get(biz.id, callId)!;
  assert.equal(c.recording, `${callId}.wav`);
  assert.notEqual(c.review, 'pending');
  assert.ok(fs.existsSync(path.join(RECORDINGS_DIR, `${callId}.wav`)));
  assert.equal(calls.recent(biz.id).find(x => x.id === callId)!.hasRecording, true);
  assert.equal((await upload(callId, wav)).status, 409);
});

console.log('\n# Asbob (plan_phone_call)');
const ctx = (extra: object = {}) => ({ biz, artifacts: [], ...extra });
await check("mijoz kartasidan raqam olinadi, reja tuziladi", async () => {
  const r = await OUTCALL_DEFS.plan_phone_call.run({ customer_id: lead.id, goal: 'Ertangi qabulni eslat' }, ctx()) as { plan_id: string; phone: string };
  assert.equal(r.phone, '+998935554433');
  assert.equal(outcalls.get(biz.id, r.plan_id)?.status, 'draft');
});
await check("jadvaldagi ishda (egasi kuzatmayapti) — tuzilmaydi", async () => {
  await assert.rejects(Promise.resolve().then(() => OUTCALL_DEFS.plan_phone_call.run({ phone: '901234567', goal: 'Salom ayt' }, ctx({ unattended: true }))), /Jadval/);
});
await check("chet el raqami va noma'lum mijoz — tuzilmaydi", async () => {
  await assert.rejects(Promise.resolve().then(() => OUTCALL_DEFS.plan_phone_call.run({ phone: '+79161234567', goal: 'Salom ayt' }, ctx())), /O'zbekiston/);
  await assert.rejects(Promise.resolve().then(() => OUTCALL_DEFS.plan_phone_call.run({ customer_id: 'yoq', goal: 'Salom ayt' }, ctx())), /topilmadi/);
});

server.close();
console.log(failed ? `\n✗ ${failed} ta tekshiruv o'tmadi` : "\n✓ Hammasi o'tdi");
process.exit(failed ? 1 : 0);
