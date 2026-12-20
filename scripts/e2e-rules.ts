/**
 * Gapdan qoida — to'liq yo'l (haqiqiy server, soxta Telegram va model): egasi gapiradi → karta tugmalari bilan → «Ha» → qoida ishlaydi.
 * Telegram tugmasi, og'zaki «ha», panel, begona biznes, yo'q ma'lumot, «faqat gap bo'lsa yoz»; shartli qoida o'zi ishlaydi (kod xabari va xodim
 * ishi), tarix va qaytarish. Mayda qoidalar — check-rules.ts va check-signals.ts da.
 */
import type { AgentOrder, Artifact, RuleDraft, RuleHistoryItem } from '../src/types';
import { stamp } from '../src/lib/week';
import type { Harness } from './e2e-crm';
import { OWNER, ai, press, say, sent, waitFor, type Sent } from './fakes';

const textOf = (s: Sent | undefined) => String(s?.params.text ?? '');
const buttons = (s: Sent | undefined) => ((s?.params.reply_markup as { inline_keyboard?: { callback_data?: string; text: string }[][] } | undefined)?.inline_keyboard ?? []).flat();
const toOwner = (mark: number, pred: (s: Sent) => boolean) => sent.slice(mark).find(s => s.method === 'sendMessage' && Number(s.params.chat_id) === OWNER && pred(s));

const CALLS_RULE = {
  employee: 'yordamchi', kind: 'schedule', rule: "Bugungi ochiq vazifalarni tekshir: muddati o'tgani bo'lsa — nomi va necha kun kechikkanini yoz",
  summary: "Har kuni 19:00 da muddati o'tgan vazifalarni tekshiradi, bo'lsa — aytadi", needs: ['tasks'], at: '19:00', only_if_needed: true,
  advice: "Soat 19:00 ni o'zim tanladim.",
};

export async function ruleApiTests(h: Harness): Promise<void> {
  const { ok, api, token, otherToken } = h;
  let call = 0;
  let toolAnswer: { text: string; isError: boolean } | null = null;
  /** Model shu navbatda bitta asbob chaqiradi, natijasini ko'rib — tayyor gap aytadi */
  const scripted = (name: string, input: unknown, text = 'Karta tayyor.') => {
    toolAnswer = null;
    ai.owner = messages => {
      const last = messages[messages.length - 1];
      const result = Array.isArray(last.content) ? last.content.find(b => b.type === 'tool_result') : undefined;
      if (!result) return { content: [{ type: 'tool_use', id: `toolu_rule${++call}`, name, input }], stop: 'tool_use' };
      toolAnswer = { text: JSON.stringify(result.content), isError: !!result.is_error };
      return { content: [{ type: 'text', text }], stop: 'end_turn' };
    };
  };
  const speaks = (text: string) => { ai.owner = () => ({ content: [{ type: 'text', text }], stop: 'end_turn' }); };
  const list = async (t = token) => ((await api('/api/orders', { token: t })).json.orders ?? []) as AgentOrder[];
  const ruleIn = (json: { entries?: { artifacts?: Artifact[] }[] }): RuleDraft | undefined =>
    (json.entries ?? []).flatMap(e => e.artifacts ?? []).flatMap(a => (a.type === 'rule' ? [a.rule] : []))[0];
  const before = await list();

  try {
    console.log('\n# Gapdan qoida: Telegram');
    let mark = sent.length;
    scripted('propose_rule', CALLS_RULE);
    say(OWNER, "Har kuni kechqurun muddati o'tgan vazifa bo'lsa menga ayt");
    const card = await waitFor('qoida kartasi', () => toOwner(mark, s => buttons(s).some(b => b.callback_data?.startsWith('yq|'))));
    const id = buttons(card)[0]?.callback_data?.split('|')[1] ?? '';
    ok("egasi gapirdi — karta keldi: nima, kim, qachon va ikkita tugma", buttons(card).map(b => b.callback_data).join() === `yq|${id},yr|${id}`
      && textOf(card).includes('19:00') && textOf(card).includes('Hali ishlamayapti') && textOf(card).includes("Soat 19:00 ni o'zim tanladim"), textOf(card).slice(0, 300));
    ok("«Ha» bosilmaguncha qoida yo'q", (await list()).length === before.length);

    mark = sent.length;
    press(OWNER, `yq|${id}`, card!.id!);
    const edited = await waitFor('karta yangilandi', () => sent.slice(mark).find(s => s.method === 'editMessageText' && Number(s.params.message_id) === card!.id && textOf(s).includes('Yoqildi')));
    const made = (await list()).filter(o => !before.some(b => b.id === o.id));
    ok("«Ha» bosildi: qoida yoqildi, karta «Yoqildi»ga aylandi, tugmalari yo'qoldi", made.length === 1 && made[0].active && made[0].member === 'yordamchi'
      && made[0].spec.kind === 'schedule' && made[0].spec.at === '19:00' && made[0].spec.quiet === true && !!edited && !buttons(edited).length, JSON.stringify(made));

    mark = sent.length;
    press(OWNER, `yq|${id}`, card!.id!);
    const again = await waitFor('ikkinchi bosish', () => sent.slice(mark).find(s => s.method === 'answerCallbackQuery'));
    ok("ikkinchi marta bosilsa — ikkinchi qoida chiqmaydi, «allaqachon yoqilgan»", String(again?.params.text).includes('allaqachon yoqilgan') && (await list()).length === before.length + 1, String(again?.params.text));

    console.log("\n# Gapdan qoida: og'zaki «ha»");
    mark = sent.length;
    scripted('propose_rule', { ...CALLS_RULE, rule: 'Haftalik ochiq vazifalar ro‘yxatini yoz', summary: 'Har dushanba 09:00 da ochiq vazifalar ro‘yxati', at: '09:00', days: [1], only_if_needed: false, advice: undefined });
    say(OWNER, "Har dushanba ochiq vazifalarni yozib tur");
    const card2 = await waitFor('ikkinchi karta', () => toOwner(mark, s => buttons(s).some(b => b.callback_data?.startsWith('yq|'))));
    const id2 = buttons(card2)[0]?.callback_data?.split('|')[1] ?? '';
    mark = sent.length;
    scripted('confirm_rule', { draft_id: id2 }, 'Hali yoqmadim.');
    say(OWNER, 'Soatini 10 ga o‘zgartirsak-chi?');
    await waitFor('savolga javob', () => toOwner(mark, s => textOf(s).includes('Hali yoqmadim')));
    ok("savol yoki tuzatish rozilik emas: model yoqmoqchi bo'lsa ham kod rad etadi", !!toolAnswer && (toolAnswer as { isError: boolean }).isError && (await list()).length === before.length + 1, JSON.stringify(toolAnswer));
    mark = sent.length;
    scripted('confirm_rule', { draft_id: id2 }, 'Yoqdim.');
    say(OWNER, 'ha, yoqaver');
    await waitFor('yoqildi', () => toOwner(mark, s => textOf(s).includes('Yoqdim')));
    const closed = await waitFor('ikkinchi karta yangilandi', () => sent.slice(mark).find(s => s.method === 'editMessageText' && Number(s.params.message_id) === card2!.id));
    ok("«ha, yoqaver» — qoida yoqildi; yangi karta kelmadi, eskisi «Yoqildi» bo'ldi", (await list()).length === before.length + 2 && textOf(closed).includes('Yoqildi') && !buttons(closed).length
      && !toOwner(mark, s => buttons(s).some(b => b.callback_data?.startsWith('yq|'))), textOf(closed).slice(0, 120));

    console.log('\n# Gapdan qoida: panel');
    scripted('propose_rule', { employee: 'yordamchi', kind: 'standing', rule: 'Hisobotlarda avval eng muhim bitta raqamni yoz', summary: 'Hisobotlar eng muhim raqam bilan boshlanadi', needs: [] });
    const asked = await api('/api/chat', { token, body: { text: 'Bundan keyin hisobotni eng muhim raqamdan boshla' } });
    const rule = ruleIn(asked.json);
    ok('panelda ham karta: kutyapti, kim va qachon yozilgan', asked.status === 200 && rule?.status === 'pending' && rule.member === 'yordamchi' && !!rule.when, JSON.stringify(rule));
    const path = `/api/orders/drafts/${rule?.id}`;
    ok("begona biznes kartani yoqa olmaydi — 404", (await api(path, { token: otherToken, body: { yes: true } })).status === 404 && (await list(otherToken)).every(o => o.text !== rule?.text));
    ok("buzuq so'rov — 400", (await api(path, { token, body: { yes: 'ha' } })).status === 400);
    const yes = await api(path, { token, body: { yes: true } });
    ok("panelda «Ha» — yoqildi", yes.status === 200 && yes.json.ok === true && yes.json.rule?.status === 'approved' && (await list()).some(o => o.text === rule?.text && o.active), JSON.stringify(yes.json));
    const shown = ((await api('/api/chat', { token })).json.entries as { artifacts: Artifact[] }[]).flatMap(e => e.artifacts).flatMap(a => (a.type === 'rule' && a.rule.id === rule?.id ? [a.rule] : []))[0];
    ok("sahifa yangilanganda karta hozirgi holatda (yoqilgan), tugmasiz", shown?.status === 'approved', shown?.status);
    speaks('Xo‘p.');
    await api('/api/chat', { token, body: { text: 'Davom etamiz' } });
    const owner = ai.requests.filter(q => JSON.stringify(q.messages.at(-1)).includes('Davom etamiz')).at(-1);
    ok("doimiy ko'rsatma keyingi suhbatda modelga yetib boradi", !!owner?.system.includes('Hisobotlarda avval eng muhim bitta raqamni yoz'));

    scripted('propose_rule', { ...CALLS_RULE, rule: 'Kerak emas', summary: 'Kerak bo‘lmagan qoida' });
    const no = ruleIn((await api('/api/chat', { token, body: { text: 'Har kuni tekshir' } })).json);
    const count = (await list()).length;
    const declined = await api(`/api/orders/drafts/${no?.id}`, { token, body: { yes: false } });
    ok("«Yo'q» — qoida yozilmadi, keyin «Ha» bosilsa ham yoqilmaydi", declined.json.rule?.status === 'rejected' && (await api(`/api/orders/drafts/${no?.id}`, { token, body: { yes: true } })).json.ok === false && (await list()).length === count);

    console.log("\n# Gapdan qoida: ma'lumot yo'q bo'lsa — halol");
    scripted('propose_rule', { ...CALLS_RULE, rule: 'Ombordagi qoldiq 10 tadan kamaysa ayt', summary: 'Ombor qoldig‘ini kuzatadi', needs: ['stock'] }, "Omborni ko'ra olmayman.");
    const stock = await api('/api/chat', { token, body: { text: 'Omborda tovar 10 tadan kamaysa ayt' } });
    ok("ombor ma'lumoti yo'q: karta chiqmadi, modelga sababi aytildi", !ruleIn(stock.json) && !!toolAnswer && (toolAnswer as { isError: boolean }).isError && (toolAnswer as { text: string }).text.includes('Qoida tuzilmadi'), JSON.stringify(toolAnswer));

    console.log("\n# Faqat aytadigan gap bo'lsa yozadi");
    const quiet = (await list()).find(o => o.spec.kind === 'schedule' && o.spec.quiet)!;
    const logSize = ((await api('/api/chat', { token })).json.entries as unknown[]).length;
    mark = sent.length;
    speaks('JIM');
    const silent = await api(`/api/orders/${quiet.id}/run`, { token, body: {} });
    speaks("2 ta vazifa kechikkan: «Bank» — 3 kun.");
    const loud = await api(`/api/orders/${quiet.id}/run`, { token, body: {} });
    const told = await waitFor('kechikkan vazifa xabari', () => toOwner(mark, s => textOf(s).includes('2 ta vazifa kechikkan')));
    ok("gap bo'lmasa — egasiga hech narsa bormaydi, suhbatga ham yozilmaydi; gap bo'lsa — xabar boradi", silent.status === 200 && String(silent.json.result).includes("aytadigan narsa yo'q") && loud.status === 200 && !!told
      && !sent.slice(mark).some(s => textOf(s).includes('JIM')) && ((await api('/api/chat', { token })).json.entries as unknown[]).length === Math.min(100, logSize + 2), JSON.stringify(silent.json));

    console.log("\n# Shartli qoida: gapdan boshlab o'zi ishlagunicha");
    const ago = (hours: number) => stamp(new Date(Date.now() - hours * 3_600_000));
    const late = { employee: 'yordamchi', kind: 'silence', silent: 'task', minutes: 60, any_time: true, rule: "Vazifa muddatidan bir soat o'tib ham bajarilmasa ayt", summary: "Vazifa muddatidan 1 soat o'tsa yozaman", needs: ['tasks'] };
    mark = sent.length;
    scripted('propose_rule', late);
    say(OWNER, "Vazifa muddatidan bir soat o'tib ketsa menga ayt");
    const lateCard = await waitFor('shartli qoida kartasi', () => toOwner(mark, s => buttons(s).some(b => b.callback_data?.startsWith('yq|'))));
    ok("kartada shart odam tilida va kecha-yu kunduz ishlashi yozilgan", textOf(lateCard).includes("vazifa muddatidan 1 soat o'tib ham bajarilmasa") && textOf(lateCard).includes('kecha-yu kunduz'), textOf(lateCard));
    const bank = (await api('/api/tasks', { token, body: { title: 'Bankka <b>hujjat</b>', dueAt: ago(2) } })).json.task;
    press(OWNER, buttons(lateCard)[0].callback_data!, lateCard!.id!);
    const asks = ai.requests.length;
    const alert = await waitFor('kechikkan vazifa — kod xabari', () => toOwner(mark, s => textOf(s).includes('Vazifa bajarilmadi')));
    ok("yoqilgach o'zi ishladi: nima bo'lgani va qaysi qoida — AI'siz; begona tegi zararsiz", textOf(alert).includes('Bankka &lt;b&gt;hujjat&lt;/b&gt;') && textOf(alert).includes('Qoida: ') && alert?.params.parse_mode === 'HTML' && ai.requests.length === asks, textOf(alert));
    const lateRule = (await list()).find(o => o.spec.kind === 'silence')!;
    const tried = await api(`/api/orders/${lateRule.id}/run`, { token, body: {} });
    ok("«Hozir tekshirish» — hozirgi holat", tried.status === 200 && String(tried.json.result).includes('Bankka'), JSON.stringify(tried.json));

    speaks("Bitta vazifa kechikkan, so'rov ochdim.");
    const acting = await api('/api/orders', { token, body: { member: 'yordamchi', text: "Vazifa kechiksa sababini so'rab so'rov och", spec: { ...lateRule.spec, minutes: 30, act: true }, summary: "Vazifa kechiksa so'rov ochaman" } });
    const acted = await waitFor('xodim ishining natijasi', () => toOwner(mark, s => textOf(s).includes('Bitta vazifa kechikkan')));
    const prompt = JSON.stringify(ai.requests.filter(q => JSON.stringify(q.messages.at(-1)).includes('Egasining qoidasi ishladi')).at(-1)?.messages.at(-1));
    ok("xodim bajaradigan qoida: unga id boradi, vazifa matni bormaydi; natijasi egasida", acting.status === 200 && !!acted && prompt.includes(bank.id) && !prompt.includes('Bankka'), prompt);
    ok("pul o'tkazadigan qoida panelda ham saqlanmaydi", (await api('/api/orders', { token, body: { member: 'yordamchi', text: "Kechiksa qarz pulini o'tkazib yubor", spec: lateRule.spec, summary: 'x x x' } })).status === 400);
    await api(`/api/tasks/${bank.id}`, { method: 'PATCH', token, body: { status: 'done' } });

    console.log('\n# Qoidalar tarixi');
    mark = sent.length;
    scripted('propose_rule', { ...late, minutes: 180, summary: "Vazifa muddatidan 3 soat o'tsa yozaman", replaces: lateRule.id });
    say(OWNER, 'Bir soat emas, 3 soatdan keyin ayt');
    const changeCard = await waitFor("o'zgartirish kartasi", () => toOwner(mark, s => buttons(s).some(b => b.callback_data?.startsWith('yq|'))));
    press(OWNER, buttons(changeCard)[0].callback_data!, changeCard!.id!);
    await waitFor("o'zgartirish kartasi yopildi", () => sent.slice(mark).find(s => s.method === 'editMessageText' && Number(s.params.message_id) === changeCard!.id && textOf(s).includes('Yoqildi')));
    const after = (await list()).find(o => o.id === lateRule.id);
    ok("o'zgartirish — o'sha qoidaning o'zida (id bir xil), yangi muddat bilan", after?.spec.kind === 'silence' && after.spec.minutes === 180, JSON.stringify(after));
    await api(`/api/orders/${lateRule.id}`, { method: 'DELETE', token });
    const past = async (t = token) => ((await api('/api/orders/history?member=yordamchi', { token: t })).json.items ?? []) as RuleHistoryItem[];
    const [gone, changed, born] = (await past()).filter(i => i.orderId === lateRule.id);
    ok("tarix: yaratildi va o'zgardi (Telegram), o'chirildi (panel) — kim va oldin nima edi", gone?.action === 'deleted' && gone.via === 'panel' && changed?.action === 'changed' && changed.via === 'telegram' && born?.action === 'created'
      && changed.by === 'Aziz' && changed.before?.spec.kind === 'silence' && changed.before.spec.minutes === 60, JSON.stringify([gone, changed, born]));
    ok("begona biznes tarixni ko'rmaydi va qaytara olmaydi", !(await past(otherToken)).length && (await api(`/api/orders/history/${gone.id}/restore`, { token: otherToken, body: {} })).status === 400);
    const back = await api(`/api/orders/history/${changed.id}/restore`, { token, body: {} });
    ok("qaytarish: o'chirilgan qoida o'zgarishdan oldingi holatida, o'z id'si bilan", back.status === 200 && back.json.order?.id === lateRule.id && back.json.order.spec.minutes === 60 && (await past())[0].note?.includes('Tarixdan'), JSON.stringify(back.json));
  } finally {
    ai.owner = null;
    for (const o of await list()) if (!before.some(b => b.id === o.id)) await api(`/api/orders/${o.id}`, { method: 'DELETE', token });
  }
}
