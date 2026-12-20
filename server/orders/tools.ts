/**
 * Gapdan qoida: egasi suhbatda (Telegram, ovoz, panel) doimiy istagini aytadi — Palantir uni AI xodimning qoidasiga aylantiradi.
 * Model faqat TAKLIF qiladi; nima mumkinligini kod hal qiladi:
 *   - kerakli ma'lumot bormi va shu xodim uni o'qiy oladimi — sources.ts (bo'lmasa qoida tuzilmaydi, sababi aytiladi);
 *   - hodisa, chegara va jimlik shartlari — signals/ (tekshiradigani kod, AI emas);
 *   - vaqt, kamera, zona, sonlar — logic.ts toSpec; sig'adimi — create.ts;
 *   - egasi aytmagan telefon, karta, havola — rad (assertOwnNumbers); aytmagan summa, foiz va va'da — kartada «tekshiring» (unsaid.ts);
 *   - yoqish — faqat egasining «Ha»si bilan: karta tugmasi yoki keyingi gapdagi aniq rozilik (consent.ts).
 */
import { z } from 'zod';
import type { AgentOrder, Camera, OrderMember, OrderSpec, RuleState } from '../../src/types';
import { stamp } from '../../src/lib/week';
import { TEAM_NAME, crewHas, crewLicensed } from '../../src/lib/crew';
import { ALERT_HAS, KIND_LABEL, RULE_ACTION, RULE_VIA, metricValue, specDetails } from '../../src/lib/orders';
import { knownText, toldText } from '../brain/known';
import { businesses, cameras, type BusinessRow } from '../db';
import { PHOTO_REFUSAL, ToolError, UNATTENDED_REFUSAL, assertOwnNumbers, assertOwnWords, def, type ToolCtx } from '../toolkit';
import { saidYes } from './consent';
import { orderProblem, ordersChanged } from './create';
import { MAX_DRAFTS, decideRule, ruleDrafts } from './drafts';
import { ownerBy, ruleHistory } from './history';
import { KINDS, MIN_LOOK_EVERY, toSpec } from './logic';
import { previewSignal } from './signals/preview';
import { MAX_CUSTOMER_SILENCE_MIN, REQUEST_KINDS, SIGNAL_EVENTS, SIGNAL_METRICS, SILENCE_OF, isSignal, signalNeeds } from './signals/spec';
import { BUILT_IN, SOURCE_IDS, hintsFor, missingFor, overlapHint, sourceStates } from './sources';
import { orders } from './store';
import { saidNumbers, unsaidNumbers, unsaidOffers } from './unsaid';
import { forgetWatchCache } from './watch';

const MEMBERS = ['yordamchi', 'qabulxona', 'tahlilchi', 'kuzatuvchi', 'marketolog', 'kontent', 'target'] as const satisfies readonly OrderMember[];
/** Dastur yozadigan xabarda bor narsalar: qoida matni va xulosa shundan ortig'ini va'da qilmasin */
const ALERT_CONTENT = [...Object.entries(ALERT_HAS.event), ...Object.entries(ALERT_HAS.silence).map(([k, v]) => [`silent ${k}`, v] as const)].map(([k, v]) => `${k} — ${v}`).join('; ');
/** Og'zaki «ha» shuncha vaqtgacha kartaga tegishli deb olinadi; keyin — faqat tugma (gap boshqa narsaga tegishli bo'lishi mumkin) */
const CONFIRM_MS = 60 * 60_000;
const RULE_TEXT_SHOWN = 200;
const ZONES = (c: Camera) => c.zones.map(z => `${z.name} (zone_id ${z.id})`).join(', ');
const camList = (cams: Camera[]) => cams.map(c => `${c.name} (camera_id ${c.id})${c.zones.length ? `: ${ZONES(c)}` : ''}`).join('; ');

const NOT_HERE: Partial<Record<OrderMember, string>> = { tahlilchi: " Raqam va hisobotni Palantir'ning o'zi (employee: yordamchi) ham beradi — shunday taklif qiling." };
/** Xodim ishlay oladimi: tarifda va jamoada */
function assertOnTeam(biz: BusinessRow, m: OrderMember): void {
  if (!crewLicensed(m)) throw new ToolError(`${TEAM_NAME[m]} tarifda yo'q — qo'shish uchun egasi sotuvchiga murojaat qilsin.${NOT_HERE[m] ?? ''}`);
  if (!crewHas(biz, m)) throw new ToolError(`${TEAM_NAME[m]} jamoada yo'q — egasi uni panelda «+ Xodim qo'shish» orqali olsin, keyin qoida tuziladi.${NOT_HERE[m] ?? ''}`);
}

// ─── Taklif ───────────────────────────────────────────────────────────────────

const short = (max: number) => z.string().trim().max(max);
const Proposal = z.object({
  employee: z.enum(MEMBERS).describe('Who will do it (rules_overview lists who is on the team and what each can read)'),
  kind: z.enum(['standing', 'schedule', 'event', 'limit', 'silence', 'watch', 'look']).describe(
    'standing — how to behave in every reply or task, nothing is scheduled; schedule — a report or a check that needs judgement, once a day at a fixed time; '
    + 'event — the moment something happens (`on`); limit — a number went over or stayed under a threshold (`metric`); silence — something expected did NOT happen for `minutes` (`silent`). '
    + 'These three are checked by the program every half a minute, free and exact: prefer them to schedule whenever the wish fits one of their conditions; '
    + 'watch — camera person detector, instant and free; look — AI looks at a camera frame and checks something counting people cannot tell'),
  rule: short(600).min(3).describe("The instruction the employee gets every time, complete on its own, in the owner's language: what to check or do, what counts as a problem, what to write. Only what the owner wants plus the details you chose"),
  summary: short(300).min(3).describe('One sentence for the owner: exactly what will happen and when'),
  needs: z.array(z.enum(SOURCE_IDS)).max(8).describe('EVERY kind of data and ACTION this rule depends on, honestly. If the owner\'s wish needs something that is listed as unavailable, still list it — the tool will explain why not. Empty only when nothing has to be looked up'),
  needs_other: short(120).optional().describe('Data or an action the rule depends on that is in no item of the list, a few words in the owner\'s language'),
  act: z.boolean().optional().describe('event, limit, silence: true — the employee DOES something each time (prepares a reply or a list, opens a request; costs AI limit, at most a few times a day); omit when the owner only wants to be told — then the program writes a fixed short message itself. It contains ONLY: ' + ALERT_CONTENT + '; limit waiting, open_requests, overdue_tasks — ' + ALERT_HAS.limit_now + '; any other limit — ' + ALERT_HAS.limit + '. Promise nothing beyond that in rule, summary or your reply'),
  on: z.enum(SIGNAL_EVENTS).optional().describe("event: new_customer — somebody wrote or called for the first time; message — a customer wrote (`words` narrows it); missed_call; request — a new request card from a customer (`request_kind`); booking — a customer was booked; payment — a payment in DentaCRM (`min_amount`)"),
  words: z.array(short(40)).max(24).optional().describe('event message: alert only if the text contains one of these. Give word stems in every spelling customers use: Uzbek Latin, Uzbek Cyrillic, Russian ("qimmat", "қиммат", "дорог")'),
  request_kind: z.enum(REQUEST_KINDS).optional().describe('event request: only this kind'), min_amount: z.number().min(0).optional().describe("event payment: at least this many so'm"),
  metric: z.enum(SIGNAL_METRICS).optional().describe("limit: inquiries — customers who wrote or called; new_customers; missed_calls; bookings; requests — counted per `period`; waiting — customers without a reply right now; open_requests, overdue_tasks — right now; revenue (so'm), appointments, no_shows — from DentaCRM"),
  op: z.enum(['above', 'below']).optional().describe('limit: above — strictly more than value, below — strictly less. "10 tadan kam bo\'lmasin" = below 10. below needs `at`: in the morning every number is still small'),
  value: z.number().min(0).optional().describe('limit: the threshold the owner named; with compare "usual" — how many percent away from a usual day'),
  compare: z.enum(['number', 'usual']).optional().describe('limit: usual — against the average of the same weekday of the last four weeks ("odatdagidan kam", "birdan tushib ketsa"); only for period today'),
  period: z.enum(['today', 'week', 'month']).optional().describe('limit: counted since the start of the day (default), week or month'),
  silent: z.enum(SILENCE_OF).optional().describe('silence: reply — we have not answered a customer; inquiries — nobody wrote or called; request — a request card stays open; task — a task is overdue; customer — the customer does not answer our last message (1–60 days)'),
  any_time: z.boolean().optional().describe('event, limit, silence: true — also at night. By default only in working hours; what happened at night comes in one message in the morning'),
  at: z.string().optional().describe('schedule, limit checked once a day, or look at a fixed time: "HH:MM"'),
  days: z.array(z.number().int().min(1).max(7)).max(7).optional().describe('1=Monday … 7=Sunday; empty — every day'),
  month_day: z.number().int().min(1).max(31).optional().describe('schedule or limit once a month: the day of the month, 31 — the last day'),
  only_if_needed: z.boolean().optional().describe('schedule: true — the owner is written to only when the condition is met or there is something to report; otherwise silence. Use it for "… bo\'lsa ayt" wishes'),
  camera_id: short(20).optional().describe('watch, look: from rules_overview; omit — all cameras'), zone_id: short(20).optional(),
  condition: z.enum(['crowd', 'linger', 'empty', 'presence']).optional().describe('watch: crowd — at least `people` persons, linger — somebody stays, empty — nobody, presence — any person appears'),
  people: z.number().int().min(1).max(40).optional(), minutes: z.number().int().min(0).max(MAX_CUSTOMER_SILENCE_MIN).optional().describe('watch: how long the condition holds before the alert, 0 — at once, at most 1440; silence: how long to wait (3 days = 4320)'),
  from: z.string().optional().describe('watch, look, event, limit, silence: only between from and to, "HH:MM" (give both). Without them watch and look run day AND night, the others only in working hours — the advice must match what you set'), to: z.string().optional(),
  every_min: z.number().int().min(MIN_LOOK_EVERY).max(1440).optional().describe('look: every N minutes instead of `at`'),
  look_question: short(400).optional().describe('look: a yes/no question where "yes" means something is wrong'),
  advice: short(300).optional().describe('Shown on the card, in the owner\'s language: the defaults you chose yourself, a risk, or a better variant. One or two sentences'),
  replaces: short(20).optional().describe('The rule_id of an existing rule this one changes, or the draft_id of the card the owner asked to correct'),
});
type ProposalInput = z.infer<typeof Proposal>;

/** Egasi ko'rsatgan kamera aniq topilishi shart: topilmasa jim «hamma kamera»ga aylanib qolmasin */
function assertCameras(i: ProposalInput, cams: Camera[]): void {
  if (i.kind !== 'watch' && i.kind !== 'look') return;
  const cam = i.camera_id ? cams.find(c => c.id === i.camera_id) : null;
  if (i.camera_id && !cam) throw new ToolError(`Bunday kamera yo'q. Bor kameralar: ${camList(cams)}`);
  if (i.zone_id && !cam?.zones.some(z => z.id === i.zone_id)) throw new ToolError(cam?.zones.length ? `Bu kamerada bunday zona yo'q. Zonalari: ${ZONES(cam)}` : "Zona uchun camera_id kerak; bu kamerada zona belgilanmagan bo'lsa — zonasiz taklif qiling yoki egasi zonani kamera sahifasida belgilasin");
  if (i.kind === 'look' && !(cam ? [cam] : cams).some(c => c.ip)) throw new ToolError("Kadrni AI bilan tekshirish faqat IP kamerada ishlaydi, bu esa kompyuter (brauzer) kamerasi. Odam sonini kuzatish (watch) ishlaydi.");
}

/** Nimaning o'rniga: topshiriq yoki hali yoqilmagan karta (uning o'rnini bosadigani ham meros bo'ladi) */
function replacedBy(bizId: string, id: string | undefined): { order: AgentOrder | null; draftId: string | null } {
  if (!id) return { order: null, draftId: null };
  const order = orders.get(bizId, id);
  if (order) return { order, draftId: null };
  const draft = ruleDrafts.row(bizId, id);
  if (!draft) throw new ToolError("Almashtiriladigan qoida topilmadi — rules_overview'dan rule_id yoki draft_id oling");
  // Karta allaqachon yoqilgan bo'lsa: undan chiqqan topshiriqni almashtirish kerak — id si boshqa
  if (draft.status === 'approved') throw new ToolError("Bu karta allaqachon yoqilgan — o'zgartirish uchun rules_overview'dagi rule_id ni bering");
  return { order: draft.replacesId ? orders.get(bizId, draft.replacesId) : null, draftId: draft.id };
}

async function propose(i: ProposalInput, ctx: ToolCtx) {
  if (ctx.fromPhoto) throw new ToolError(PHOTO_REFUSAL);
  if (ctx.unattended) throw new ToolError(UNATTENDED_REFUSAL);
  const biz = businesses.byId(ctx.biz.id) ?? ctx.biz, member = i.employee;
  // Avval ma'lumot: u yo'q bo'lsa, xodimni jamoaga olish ham yordam bermaydi
  const missing = [...(i.needs_other ? [`«${i.needs_other}» — bunday ma'lumot yoki imkoniyat Palantir'da yo'q.`] : []), ...missingFor(biz, member, i.needs, i.kind)];
  if (missing.length && (crewHas(biz, member) || i.needs_other || missingFor(biz, member, i.needs, 'standing').length)) {
    throw new ToolError(`Qoida tuzilmadi, sababi:\n- ${missing.join('\n- ')}\nEgasiga shuni halol va qisqa ayting. Yaqin yo'li bo'lsa — taklif qiling (egasi rozi bo'lsa, o'shani alohida qoida qilib tuzasiz).`);
  }
  assertOnTeam(biz, member);
  if (i.only_if_needed && member === 'marketolog') throw new ToolError("Marketolog hisoboti doim yuboriladi — only_if_needed'siz taklif qiling");
  const cams = cameras.list(biz.id);
  assertCameras(i, cams);
  const parsed = toSpec(member, { ...i, quiet: i.only_if_needed }, cams);
  if (!parsed.ok) throw new ToolError(`${parsed.question} ${TEAM_NAME[member]} uchun turlari: ${KINDS[member].join(', ')}.`);
  const signal = isSignal(parsed.spec) ? parsed.spec : null, needs = [...new Set([...i.needs, ...(signal ? signalNeeds(signal) : [])])];
  assertOwnNumbers(ctx, [i.rule, i.summary, i.advice].join('\n'), [knownText(biz), ...orders.list(biz.id).map(o => o.text)].join('\n'));
  const { order: old, draftId } = replacedBy(biz.id, i.replaces);
  const same = (x: { id: string; member: OrderMember; text: string; spec: OrderSpec }) => x.member === member && x.text === i.rule && JSON.stringify(x.spec) === JSON.stringify(parsed.spec);
  if (orders.list(biz.id, member).some(o => o.active && same(o))) throw new ToolError('Aynan shunday qoida allaqachon yoqilgan — egasiga shuni ayting');
  const problem = orderProblem(biz.id, member, i.rule, parsed.spec, old);
  if (problem) throw new ToolError(problem);
  const waiting = ruleDrafts.pending(biz.id).filter(d => d.id !== draftId && !same(d));
  if (waiting.length >= MAX_DRAFTS) throw new ToolError(`Egasining «Ha»sini kutayotgan kartalar ko'p (${waiting.length} ta) — avval ularni hal qilsin`);

  const written = `${i.rule}\n${i.summary}`, told = `${ctx.ownerSaid ?? ''}\n${toldText(biz)}`;
  // Chegaraning o'zi ham egasining soni bo'lishi shart: matnda yozilmasa ham kartada «tekshiring» deb turadi
  const limit = signal?.kind === 'limit' ? { n: signal.value, text: signal.compare === 'usual' ? `${signal.value}%` : metricValue(signal.metric, signal.value) }
    : signal?.kind === 'event' && signal.minAmount ? { n: signal.minAmount, text: metricValue('revenue', signal.minAmount) } : null;
  const unsaidLimit = limit?.n && !saidNumbers(told).has(limit.n) && !unsaidNumbers(written, told).some(x => saidNumbers(x).has(limit.n)) ? [limit.text] : [];
  const numbers = [...unsaidNumbers(written, told), ...unsaidLimit], offers = unsaidOffers(written, told), unsaid = [...numbers, ...offers];
  const hints = [...hintsFor(biz, needs), signal && overlapHint(biz, signal)].filter((h): h is string => !!h), past = signal && await previewSignal(biz.id, signal);
  const note = [i.advice, ...hints, past, numbers.length ? `Raqamni tekshiring, uni siz aytmagansiz: ${numbers.join(', ')}.` : '',
    offers.length ? `Mijozga va'dani tekshiring, uni siz aytmagansiz: ${offers.join(', ')}.` : ''].filter(Boolean).join('\n') || null;
  if (draftId) ruleDrafts.supersede(draftId);
  for (const d of ruleDrafts.pending(biz.id).filter(same)) ruleDrafts.supersede(d.id);
  const rule = ruleDrafts.create(biz.id, { member, text: i.rule, spec: parsed.spec, summary: parsed.summary, note, replaces: old, guarded: !!ctx.readStrangers });
  ctx.ruleDrafts = [...(ctx.ruleDrafts ?? []), rule.id];
  ctx.artifacts.push({ type: 'rule', rule });
  return {
    draft_id: rule.id, status: 'waiting_for_owner', employee: TEAM_NAME[member], when: rule.when,
    ...(unsaid.length ? { check_with_owner: unsaid } : {}), ...(hints.length ? { hints } : {}), ...(past ? { last_days: past } : {}),
    other_rules_of_this_employee: orders.list(biz.id, member).filter(o => o.active && o.id !== old?.id).slice(-10).map(o => o.summary),
    note: "The card with the «Ha, yoqilsin» button is shown under your reply with all details — do not repeat them. The rule is NOT on yet: say in one or two sentences what you understood, the advice or risk if any, and that it starts after their «Ha».",
  };
}

// ─── Asboblar ─────────────────────────────────────────────────────────────────

export const RULE_DEFS = {
  rules_overview: def({
    description: "What lasting rules are possible here and which exist: the AI employees and the kinds of rule each takes, what data and actions are available (and what is NOT, with the reason), cameras with zones, the owner's current rules (rule_id, on/off), cards waiting for the owner's «Ha», and the messages Palantir already sends by itself. "
      + "Call it before propose_rule and whenever the owner asks what rules or automatic checks they have.",
    input: z.object({}),
    run: (_i, ctx) => {
      const biz = businesses.byId(ctx.biz.id) ?? ctx.biz, cams = cameras.list(biz.id), states = sourceStates(biz);
      return {
        employees: MEMBERS.map(m => ({ id: m, name: TEAM_NAME[m], on_team: crewHas(biz, m), kinds: KINDS[m] })),
        available: states.filter(s => s.ready).map(s => ({ id: s.id, what: s.what, employees: s.employees })),
        unavailable: states.filter(s => !s.ready).map(s => ({ id: s.id, what: s.what, why: s.why })),
        cameras: cams.map(c => ({ camera_id: c.id, name: c.name, ai_look: !!c.ip, zones: c.zones.map(z => ({ zone_id: z.id, name: z.name })) })),
        rules: orders.list(biz.id).map(o => ({
          rule_id: o.id, employee: TEAM_NAME[o.member], when: `${KIND_LABEL[o.spec.kind]} · ${specDetails(o.spec, cams)}`, on: o.active, summary: o.summary,
          text: o.text.slice(0, RULE_TEXT_SHOWN), ...(o.lastRunAt ? { last_run: o.lastRunAt } : {}),
        })),
        waiting_cards: ruleDrafts.pending(biz.id).map(d => ({ draft_id: d.id, summary: d.summary })),
        sent_without_rules: BUILT_IN,
      };
    },
  }),

  propose_rule: def({
    description: "Turn a lasting wish of the owner into a rule of an AI employee: a regular check or report, a condition to be told about, a way to always behave or answer customers, a camera watch. It only prepares a card; the rule starts after the owner's «Ha». "
      + 'If the data does not exist the tool refuses and says why — pass that on honestly, never rephrase the wish to get past it. To correct a card or change an existing rule call it again with replaces. Several different wishes — several calls.',
    input: Proposal,
    run: propose,
  }),

  confirm_rule: def({
    description: "Turn on a rule card after the owner agreed in words (\"ha\", \"yoqaver\", \"да\") in their CURRENT message. Never in the same turn as propose_rule, never when the owner asked a question or wanted a change. If it refuses, ask them to press the button on the card.",
    input: z.object({ draft_id: short(20).min(1) }),
    run: (i, ctx) => {
      assertOwnWords(ctx);
      const row = ruleDrafts.row(ctx.biz.id, i.draft_id);
      if (!row) throw new ToolError("Bunday karta yo'q — rules_overview'dagi waiting_cards'dan oling");
      const button = "egasi kartadagi «✅ Ha, yoqilsin» tugmasini bossin";
      if (ctx.ruleDrafts?.includes(row.id)) throw new ToolError(`Karta hozirgina tuzildi, egasi uni hali ko'rmagan — ${button} yoki keyingi gapida «ha» desin`);
      if (row.guarded) throw new ToolError(`Bu qoida boshqa odamlar yozgan matn o'qilgan javobda tuzilgan — faqat tugma bilan yoqiladi: ${button}`);
      if (Date.now() - Date.parse(row.createdAt) > CONFIRM_MS) throw new ToolError(`Karta ancha oldin tuzilgan — ${button}`);
      const said = saidYes(ctx.ownerNow);
      if (said !== 'yes') throw new ToolError(said === 'no' ? 'Egasi rozi bo\'lmadi — qoida yoqilmaydi. Nimani o\'zgartirish kerakligini bilib, yangi karta taklif qiling yoki qoldiring.' : `Gapda aniq rozilik yo'q (o'zgartirish, savol yoki boshqa gap bo'lishi mumkin). O'zgartirish bo'lsa — propose_rule replaces bilan; rozi bo'lsa — ${button}`);
      const d = decideRule(ctx.biz.id, row.id, true, ownerBy(ctx.biz, 'chat'));
      if (!d.ok || !d.rule) throw new ToolError(d.text);
      if (d.order?.spec.kind === 'standing' || row.replacesId) ctx.newSession = true;
      ctx.artifacts.push({ type: 'rule', rule: d.rule });
      return { on: true, summary: d.rule.summary, when: d.rule.when };
    },
  }),

  switch_rule: def({
    description: "Stop a rule (on: false) or start a stopped one again (on: true) when the owner asks. A stopped rule stays in the list; deleting it for good is in the panel, on the employee's page → Topshiriqlar.",
    input: z.object({ rule_id: short(20).min(1), on: z.boolean() }),
    run: (i, ctx) => {
      assertOwnWords(ctx);
      const o = orders.get(ctx.biz.id, i.rule_id);
      if (!o) throw new ToolError("Bunday qoida yo'q — rules_overview'dagi rule_id ni bering");
      if (i.on) {
        assertOnTeam(businesses.byId(ctx.biz.id) ?? ctx.biz, o.member);
        const problem = orderProblem(ctx.biz.id, o.member, o.text, o.spec, o);
        if (problem) throw new ToolError(problem);
      }
      orders.setActive(ctx.biz.id, o.id, i.on, ownerBy(ctx.biz, 'chat'));
      if (o.spec.kind === 'standing') { ordersChanged(ctx.biz.id, o.id); ctx.newSession = true; } else forgetWatchCache(o.id);
      return { rule: o.summary, on: i.on };
    },
  }),

  rule_history: def({
    description: "The log of the owner's rules: who created, changed, stopped or deleted a rule, when, and what it said before. For questions like \"who changed this rule\", \"what was it before\", \"why did the alerts stop\". "
      + 'To bring an old version back, call propose_rule with that text and settings (replaces: the rule_id if the rule still exists), or tell the owner to press «Qaytarish» in the panel: the employee\'s page → Topshiriqlar → Tarix.',
    input: z.object({ rule_id: short(20).optional().describe('From rules_overview; omit — all rules') }),
    run: (i, ctx) => {
      const cams = cameras.list(ctx.biz.id), seen = (s: RuleState | null) => s && { employee: TEAM_NAME[s.member], summary: s.summary, rule: s.text.slice(0, RULE_TEXT_SHOWN), when: `${KIND_LABEL[s.spec.kind]} · ${specDetails(s.spec, cams)}`, on: s.active };
      return { changes: ruleHistory.list(ctx.biz.id, { orderId: i.rule_id, limit: 20 }).map(h => ({ rule_id: h.orderId, what: RULE_ACTION[h.action], by: h.by, from: RULE_VIA[h.via], at: stamp(new Date(h.at)), before: seen(h.before), after: seen(h.after), ...(h.note ? { note: h.note } : {}) })) };
    },
  }),
};
