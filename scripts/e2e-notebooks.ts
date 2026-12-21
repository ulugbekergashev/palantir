/**
 * Daftarlar paneli — haqiqiy server bilan: suhbatda karta → panelda «Ha» → ro'yxat → yozuv qo'shish, bir kunga ikkinchisi rad, tuzatish va
 * tarix, hisob (jami, oldingi davr, yozilmagan kun), begona biznes, to'xtatish va o'chirish. Telegram tomoni — check-notebook-flow.ts da.
 */
import type { Artifact, NotebookCard, NotebookDetail, NotebookSummary } from '../src/types';
import { addDays, iso } from '../src/lib/week';
import type { Harness } from './e2e-crm';
import { ai } from './fakes';

const SALES = {
  name: 'Panel savdosi', purpose: 'Kunlik savdo va tushum', mode: 'daily', who: ['owner'],
  columns: [{ name: 'Sotildi', type: 'number', unit: 'dona' }, { name: 'Tushum', type: 'money' }, { name: 'Mijoz', type: 'text' }],
};

export async function notebookApiTests(h: Harness): Promise<void> {
  const { ok, api, token, otherToken } = h;
  let call = 0;
  ai.owner = messages => {
    const last = messages[messages.length - 1];
    const answered = Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result');
    return answered ? { content: [{ type: 'text', text: 'Karta tayyor.' }], stop: 'end_turn' } : { content: [{ type: 'tool_use', id: `toolu_nb${++call}`, name: 'propose_notebook', input: SALES }], stop: 'tool_use' };
  };
  const list = async (t = token) => (await api('/api/notebooks', { token: t })).json as { notebooks: NotebookSummary[]; drafts: NotebookCard[] };
  const today = iso(new Date()), yesterday = iso(addDays(new Date(), -1)), from = iso(addDays(new Date(), -6));

  console.log('\n# Daftarlar: panel');
  const asked = await api('/api/chat', { token, body: { text: "Har kuni savdoni yozib boraman, daftar och" } });
  const card = ((asked.json.entries ?? []) as { artifacts?: Artifact[] }[]).flatMap(e => e.artifacts ?? []).flatMap(a => (a.type === 'notebook' ? [a.card] : []))[0];
  ok('suhbatda daftar kartasi: ustunlari, kim, hali ochilmagan', card?.status === 'pending' && card.columns.length === 3 && card.columns[0].includes('Sotildi'), JSON.stringify(card));
  const waiting = await list();
  ok("«Ha»gacha daftar yo'q, karta «kutyapti»da", !waiting.notebooks.some(n => n.name === SALES.name) && waiting.drafts.some(d => d.id === card?.id));
  ok("begona biznes kartani ocholmaydi — 404", (await api(`/api/notebooks/drafts/${card?.id}`, { token: otherToken, body: { yes: true } })).status === 404);
  ok("buzuq so'rov — 400", (await api(`/api/notebooks/drafts/${card?.id}`, { token, body: { yes: 'ha' } })).status === 400);
  const yes = await api(`/api/notebooks/drafts/${card?.id}`, { token, body: { yes: true } });
  const nb = (await list()).notebooks.find(n => n.name === SALES.name);
  ok("panelda «Ha» — ochildi, ro'yxatda bor, karta ketdi", yes.json.ok === true && yes.json.card?.status === 'approved' && !!nb && nb.active && !(await list()).drafts.some(d => d.id === card?.id), JSON.stringify(yes.json));
  ok("ikkinchi bosish — ikkinchi daftar ochilmaydi", (await api(`/api/notebooks/drafts/${card?.id}`, { token, body: { yes: true } })).json.ok === false && (await list()).notebooks.filter(n => n.name === SALES.name).length === 1);
  const id = nb!.id, [sold, cash, client] = nb!.columns.map(c => c.id);
  ok("begona biznes daftarni ko'rmaydi — 404", (await api(`/api/notebooks/${id}?from=${from}&to=${today}`, { token: otherToken })).status === 404 && !(await list(otherToken)).notebooks.some(n => n.id === id));

  const rows = `/api/notebooks/${id}/rows`;
  const add = (day: string, values: Record<string, string | null>) => api(rows, { token, body: { day, personId: 'owner', values } });
  const first = await add(yesterday, { [sold]: '12', [cash]: '450 ming', [client]: 'Ahmad aka' });
  ok("yozuv qo'shildi: «450 ming» → 450 000", first.status === 200 && first.json.row?.values[cash] === 450000 && first.json.row?.via === 'panel', JSON.stringify(first.json));
  ok("kunlik daftarda shu kunga ikkinchi yozuv — 409", (await add(yesterday, { [sold]: '3' })).status === 409);
  ok("ertangi kun — 400", (await add(iso(addDays(new Date(), 1)), { [sold]: '3' })).status === 400);
  ok("bo'sh yozuv — 400", (await add(today, { [sold]: '' })).status === 400);
  ok("noma'lum ustun — 400", (await add(today, { nimadir: '5' })).status === 400);
  ok("sonmas javob — 400 va sababi", (await add(today, { [sold]: "ko'p" })).status === 400);
  const second = await add(today, { [sold]: '8', [client]: 'ahmad aka' });
  ok('bugungi yozuv ham qo‘shildi', second.status === 200);

  const rowId = String(first.json.row?.id);
  ok("yozuvni band kunga ko'chirib bo'lmaydi — 409", (await api(`${rows}/${rowId}`, { token, method: 'PATCH', body: { day: today, values: {} } })).status === 409);
  const fixed = await api(`${rows}/${rowId}`, { token, method: 'PATCH', body: { values: { [sold]: '14' } } });
  ok('tuzatildi: faqat aytilgan katak, qolgani joyida, «tuzatilgan» belgisi', fixed.json.row?.values[sold] === 14 && fixed.json.row?.values[cash] === 450000 && fixed.json.row?.edited === true, JSON.stringify(fixed.json));
  ok("hammasi bo'shatilsa — 400 (o'chirish kerak)", (await api(`${rows}/${rowId}`, { token, method: 'PATCH', body: { values: { [sold]: null, [cash]: null, [client]: null } } })).status === 400);
  ok("begona biznes yozuvni tuzata olmaydi — 404", (await api(`${rows}/${rowId}`, { token: otherToken, method: 'PATCH', body: { values: { [sold]: '1' } } })).status === 404);

  const detail = async (q = '') => (await api(`/api/notebooks/${id}?from=${from}&to=${today}${q}`, { token })).json as NotebookDetail;
  const d = await detail();
  const kpi = (col: string) => d.kpis.find(k => k.column.id === col);
  ok("hisob serverda: jami 22 dona, 450 000 so'm; matn ustuni hisoblanmaydi", kpi(sold)?.value === 22 && kpi(cash)?.value === 450000 && !kpi(client), JSON.stringify(d.kpis.map(k => [k.column.name, k.value])));
  ok("kunma-kun nuqtalar: 7 kun, yozilmagan kun — bo'sh (nol emas)", d.bucket === 'day' && d.points.length === 7 && kpi(sold)?.series.at(-1) === 8 && kpi(sold)?.series.at(-2) === 14 && kpi(sold)?.series[0] === null, JSON.stringify(kpi(sold)?.series));
  ok("oldingi davrda yozuv yo'q — solishtirilmaydi", d.previous === null && kpi(sold)?.prev === null);
  ok("o'zgarishlar tarixi: kim, nima edi", d.changes.length === 1 && d.changes[0].before?.[sold] === 12 && d.changes[0].after?.[sold] === 14, JSON.stringify(d.changes));
  ok('qidiruv: faqat shu mijoz yozuvlari va ularning hisobi', (await detail('&search=AHMAD')).total === 2 && (await detail('&search=Vali')).total === 0);
  ok("buzuq davr — 400", (await api(`/api/notebooks/${id}?from=${today}&to=${from}`, { token })).status === 400);
  ok("ikki yildan uzun davr — 400", (await api(`/api/notebooks/${id}?from=2020-01-01&to=${today}`, { token })).status === 400);

  ok("yozuv o'chirildi — tarixda qoldi", (await api(`${rows}/${rowId}`, { token, method: 'DELETE' })).status === 200 && (await detail()).total === 1 && (await detail()).changes[0].action === 'delete');
  const off = await api(`/api/notebooks/${id}`, { token, method: 'PATCH', body: { active: false } });
  ok("to'xtatildi — yozuvlar joyida", off.json.notebook?.active === false && (await detail()).total === 1);
  ok("begona biznes o'chira olmaydi — 404", (await api(`/api/notebooks/${id}`, { token: otherToken, method: 'DELETE' })).status === 404);
  ok("egasi butunlay o'chirdi — daftar ham, yozuvlari ham yo'q", (await api(`/api/notebooks/${id}`, { token, method: 'DELETE' })).status === 200
    && !(await list()).notebooks.some(n => n.id === id) && (await api(`/api/notebooks/${id}?from=${from}&to=${today}`, { token })).status === 404);
  ai.owner = null;
}
