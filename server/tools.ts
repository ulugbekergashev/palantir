/**
 * Yordamchining qo'llari: Claude chaqiradigan asboblar.
 * Har bir asbob kirishini zod bilan tekshiradi (xato bo'lsa — Claude'ga sababi
 * qaytadi va u tuzatadi) va faqat shu biznesning ma'lumotiga tegadi.
 *
 * Tashqariga chiqadigan narsa (mijozlarga xabar) bu yerda faqat
 * QORALAMA bo'ladi — egasi tugmani bosgandagina yuboriladi. Ikki istisno: klinikaning
 * o'z CRM'iga qabul yozish (crm/tools.ts) — egasining aniq buyrug'i bilan darhol bajariladi; ertalabki
 * tayyorgarlikda egasi ruxsat bergan turdagi xabar (outreach/send.ts) — shartlarni kod tekshiradi.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import { PausedError } from './subscription/engine';
import { deferred, toolKey } from './subscription/deferred';
import { pausedText } from './subscription/pressure';
import type { LeadStage, Task } from '../src/types';
import { check } from '../src/lib/compliance';
import { isClinic } from '../src/data/industries';
import { upcomingOccasions } from '../src/lib/occasions';
import { iso, stamp } from '../src/lib/week';
import { MAX_OFFERINGS, mergeOfferings } from '../src/lib/prices';
import { filterOptions } from './brain/index';
import { LIMITS as BRAIN_LIMITS, PAGE_CHARS, sameQuestion } from './brain/logic';
import { knownText } from './brain/known';
import { facts as notes, mirrorDocument, refresh as refreshVault, vault as knowledge } from './brain/vault';
import { businesses, inbox, leads, newId, outbound, replies, tasks, type BusinessRow, type LeadRow } from './db';
import { optOuts } from './serviceStore';
import { documents } from './docs/store';
import { callsEnabled } from './calls';
import { speechEnabled } from './tts';
import { tgCallEnabled } from './tgcall';
import { crmConnected } from './crm/index';
import { normPhone } from './crm/logic';
import { phoneChanged } from './people';
import { CRM_DEFS } from './crm/tools';
import { REQUEST_DEFS } from './requests/tools';
import { WORK_DEFS } from './inbox/workTools';
import { HR_DEFS } from './hr/tools';
import { TRAIN_DEFS } from './hr/trainTools';
import { CAMERA_DEFS } from './camera/tools';
import { COMPUTER_DEFS } from './computer/tools';
import { DEV_DEFS } from './dev/tools';
import { devEnabled } from './dev/projects';
import { MARKETING_DEFS, marketingEnabled } from './marketing/tools';
import { BRAND_DEFS, CONTENT_DEFS } from './content/tools';
import { SMM_DEFS } from './smm/tools';
import { ADS_DEFS } from './ads/tools';
import { NUMBER_DEFS } from './numbersTools';
import { OUTCALL_DEFS } from './voice/outcallTools';
import { draftOrSend } from './outreach/send';
import { OWN_DEFS } from './outreach/tools';
import { followKind } from './outreach/logic';
import { industryOf } from '../src/data/industries';
import { RULE_DEFS } from './orders/tools';
import { NOTEBOOK_DEFS, NOTEBOOK_SETUP_DEFS } from './notebook/tools';
import { ToolError, assertOwnNumbers, assertOwnWords, def, markStrangers, type ToolCtx, type ToolDef } from './toolkit';
import { TEAM_NAME, crewHas, crewLicensed, type CrewMember } from '../src/lib/crew';
import { events } from './orders/store';
import { DOC_KINDS } from './docs/playbooks';
import { writeDocument } from './docs/writer';
import { gate } from './permissions';

export type { ToolCtx } from './toolkit';

const localTime = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, 'YYYY-MM-DDTHH:MM');
const short = (max: number) => z.string().trim().min(1).max(max);
/** Yordamchi ocha oladigan sahifalar chegarasi (egasi papkada qo'lda ko'proq ochishi mumkin) */
const MAX_PAGES = 50;
const opt = (max: number) => z.string().trim().max(max).nullable().optional();
const clean = (s: string | null | undefined) => (s?.trim() ? s.trim() : null);
/** Bitta gapda qo'shiladigan mijozlar chegarasi (internetdan qidirib qo'shganda ham) */
const MAX_LEADS_PER_TURN = 20;

const taskView = (t: Task) => ({ id: t.id, title: t.title, due_at: t.dueAt, status: t.status, notes: t.notes, ...(t.leadId ? { customer_id: t.leadId } : {}), ...(t.callTo ? { phone_call: true } : t.spoken ? { voice_message: true } : {}) });
const leadView = (l: ReturnType<typeof leads.list>[number]) => ({
  id: l.id, name: l.name, phone: l.phone, username: l.username, stage: l.stage, note: l.note, source: l.source,
  channel: l.channel, reachable: l.reachable, created: l.createdAt.slice(0, 10), last_activity: l.updatedAt.slice(0, 10),
  ...(l.nextStep || l.nextAt ? { next_step: l.nextStep, next_at: l.nextAt } : {}),
});
const NEXT_STEP = opt(200).describe(`The next action with this customer, short: "taklif yuborish", "qo'ng'iroq qilib natijani so'rash"`);
const NEXT_AT = localTime.nullable().optional().describe('When to do the next step, local time YYYY-MM-DDTHH:MM (always with a time; if the owner gave only a date, use 09:00)');

/** Suhbatda so'ralgan xabar turi (ishonch hisobi uchun): mijozning qadami va yozishmasidan, kodda */
const kindOf = (biz: BusinessRow, l: LeadRow) =>
  followKind({ nextAt: l.nextAt, lastAt: inbox.last(biz.id, l.id)?.createdAt ?? null }, new Date(), industryOf(biz.profile.industry, crmConnected(biz.id)).followDays);

/** Reklama filtri (mijozlarga javobdagi bilan bir xil sozlama): topilsa — Claude qayta yozadi */
function complianceErrors(ctx: ToolCtx, texts: string[]): string[] {
  return check(texts.join('\n'), filterOptions(ctx.biz)).map(i => `«${i.phrase}» — ${i.why}; ${i.hint}`);
}

// ─── Asboblar ─────────────────────────────────────────────────────────────────

const DEFS = {
  create_task: def({
    description: 'Create a task or reminder for the owner. When the owner gives a time, set due_at (local time) and Palantir sends a Telegram reminder at that moment with Done/Snooze buttons. A date without a time means 09:00. Leave due_at out for tasks with no deadline. If the owner asks to be phoned ("qo\'ng\'iroq qilib eslat", "telefon qil", "позвони"), set call: true — at due_at an AI voice agent calls the owner and says the reminder in Uzbek, and the Telegram reminder comes as well. For "call me 30 minutes before the meeting", due_at is the meeting time minus 30 minutes.',
    input: z.object({
      title: short(200).describe('What to do, short and clear, in the owner\'s language. With call: true this is what the voice agent says, so write it as a full phrase'),
      due_at: localTime.nullable().optional().describe('Local time YYYY-MM-DDTHH:MM'),
      notes: opt(1000),
      call: z.boolean().optional().describe('true only when the owner explicitly asked to be phoned for this reminder or to hear it by voice'),
      phone: short(30).optional().describe("The owner's own phone number for the call, only if the owner said it in this conversation"),
      customer_id: short(20).optional().describe('The customer this task is about (a meeting, call or proposal) — from list_leads or save_lead. When the owner marks such a task done, Palantir asks how it went'),
    }),
    run: (i, ctx) => {
      if (i.call && !i.due_at) throw new ToolError("Qo'ng'iroq uchun vaqt kerak — egasidan qachon qo'ng'iroq qilishni so'ra");
      // Qo'ng'iroq raqami egasining o'z gapidan: begona matn (mijoz xabari, sahifa) egasining raqamini almashtirib, eslatmani begonaga o'qitmasin
      if (i.phone) assertOwnNumbers(ctx, i.phone, ctx.biz.ownerPhone ?? '');
      let callTo: string | null = null, callNote: string | undefined;
      if (i.call && !callsEnabled() && tgCallEnabled()) {
        callNote = "At due_at Palantir calls the owner through Telegram (an AI voice in Uzbek): it says the reminder and can mark it done or move it. The Telegram reminder comes as well. No phone number is needed.";
      } else if (i.call && !callsEnabled()) {
        callNote = speechEnabled()
          ? "Phone calls are not set up yet (no phone line). Instead, at due_at Palantir sends the owner a spoken voice message in Uzbek in Telegram. Tell the owner exactly that — do not promise a phone call."
          : "Phone calls are not set up on this server. The reminder will come only as a Telegram message — tell the owner this plainly, do not promise a call.";
      } else if (i.call) {
        const said = i.phone ? normPhone(i.phone) : '';
        if (i.phone && !said) throw new ToolError("Telefon raqami noto'g'ri — egasidan to'liq raqamni so'ra (+998 90 123 45 67)");
        callTo = said || ctx.biz.ownerPhone;
        if (!callTo) throw new ToolError("Egasining telefon raqami hali ma'lum emas — qaysi raqamga qo'ng'iroq qilishni so'ra, keyin call: true va phone bilan qayta chaqir");
        // Egasi aytgan raqam eslab qolinadi: keyingi safar qayta so'ralmaydi
        if (said && said !== ctx.biz.ownerPhone) businesses.update(ctx.biz.id, { ownerPhone: said });
      }
      if (i.customer_id && !leads.get(ctx.biz.id, i.customer_id)) throw new ToolError(`Mijoz topilmadi: ${i.customer_id}`);
      const t = tasks.create(ctx.biz.id, i.title, i.due_at ?? null, clean(i.notes), { callTo, spoken: !!i.call && (!!callTo || speechEnabled() || tgCallEnabled()), leadId: i.customer_id ?? null });
      ctx.artifacts.push({ type: 'task', task: t });
      return { created: taskView(t), ...(callTo ? { phone_call_to: callTo } : {}), ...(callNote ? { note: callNote } : {}) };
    },
  }),

  list_tasks: def({
    description: 'List the owner\'s tasks with their ids.',
    input: z.object({ status: z.enum(['open', 'done', 'all']).optional().describe('Default: open') }),
    run: (i, ctx) => ({ tasks: tasks.list(ctx.biz.id, i.status ?? 'open', 100).map(taskView) }),
  }),

  update_task: def({
    description: 'Change a task: mark it done or cancelled, reschedule it (a new due_at sends a new reminder), rename it or edit its notes. Get the id from list_tasks or an earlier result.',
    input: z.object({
      task_id: short(20),
      status: z.enum(['open', 'done', 'cancelled']).optional(),
      title: short(200).optional(),
      due_at: localTime.nullable().optional().describe('null removes the deadline'),
      notes: opt(1000),
    }),
    run: (i, ctx) => {
      const t = tasks.update(ctx.biz.id, i.task_id, { status: i.status, title: i.title, dueAt: i.due_at, notes: i.notes === undefined ? undefined : clean(i.notes) });
      if (!t) throw new ToolError(`Vazifa topilmadi: ${i.task_id}`);
      return { updated: taskView(t) };
    },
  }),

  save_lead: def({
    description: 'Save a customer or prospect the owner tells you about (name, phone and/or Telegram username). People who write to the business (bot, the owner\'s Telegram, Instagram) are saved automatically — do not add them again.',
    input: z.object({
      name: opt(80),
      phone: opt(40),
      telegram_username: opt(40).describe('Without @'),
      note: opt(500).describe('What they want, what was agreed'),
      source: opt(80).describe('Where they came from, e.g. "Instagram", "tanish orqali", "internet"'),
      next_step: NEXT_STEP,
      next_at: NEXT_AT,
    }),
    run: (i, ctx) => {
      const name = clean(i.name);
      const phone = clean(i.phone);
      const username = clean(i.telegram_username)?.replace(/^@/, '') ?? null;
      if (!name && !phone && !username) throw new ToolError('Ism, telefon yoki username kerak');
      // Internetdan topilganlarni ommaviy qo'shish ham shu yo'ldan: bitta gapda chegaradan ko'p emas
      ctx.leadsSaved = (ctx.leadsSaved ?? 0) + 1;
      if (ctx.leadsSaved > MAX_LEADS_PER_TURN) throw new ToolError(`Bir so'rovda ${MAX_LEADS_PER_TURN} tadan ko'p mijoz qo'shilmaydi — egasiga shu paytgacha qo'shilganlarni ayt`);
      const fresh = leads.add(ctx.biz.id, { name, phone, username, note: clean(i.note), source: clean(i.source) ?? "qo'lda" });
      // Shu raqam bilan yozishgan odam bo'lsa — yangi karta ochilmaydi, o'shanikiga qo'shiladi
      const added = (phone ? phoneChanged(ctx.biz, fresh.id) : undefined) ?? fresh;
      const l = i.next_step || i.next_at ? leads.update(ctx.biz.id, added.id, { nextStep: clean(i.next_step), nextAt: i.next_at ?? null })! : added;
      return { saved: leadView(l) };
    },
  }),

  list_leads: def({
    description: 'List customers and prospects with their ids. "channel" is where they talk to the business (bot, telegram = the owner\'s own Telegram, instagram, manual). "reachable": true means Palantir can message them now.',
    input: z.object({
      stage: z.enum(['all', 'new', 'contacted', 'won', 'lost']).optional().describe('Default: all'),
      days: z.number().int().min(1).max(365).optional().describe('Only those added in the last N days'),
      query: z.string().trim().max(80).optional().describe('Search in name, phone, username, note'),
      lead_id: short(20).optional().describe('Only this one customer'),
    }),
    run: (i, ctx) => {
      ctx.readStrangers = true;
      if (i.lead_id) {
        const one = leads.get(ctx.biz.id, i.lead_id);
        return { total: one ? 1 : 0, leads: one ? [leadView(one)] : [] };
      }
      const since = i.days ? new Date(Date.now() - i.days * 86_400_000).toISOString() : undefined;
      const q = i.query?.toLowerCase();
      const list = leads.list(ctx.biz.id, (i.stage ?? 'all') as LeadStage | 'all', since)
        .filter(l => !q || [l.name, l.phone, l.username, l.note].some(v => v?.toLowerCase().includes(q)));
      return { total: list.length, leads: list.slice(0, 80).map(leadView) };
    },
  }),

  update_lead: def({
    description: 'Update a customer: stage (new → contacted → won/lost), note, phone, name, or the next step (what to do next and when; null clears it). Won or lost clears the next step unless you set a new one.',
    input: z.object({
      lead_id: short(20),
      stage: z.enum(['new', 'contacted', 'won', 'lost']).optional(),
      note: opt(500),
      phone: opt(40),
      name: opt(80),
      next_step: NEXT_STEP,
      next_at: NEXT_AT,
    }),
    run: (i, ctx) => {
      const l = leads.update(ctx.biz.id, i.lead_id, {
        stage: i.stage,
        note: i.note === undefined ? undefined : clean(i.note),
        phone: i.phone === undefined ? undefined : clean(i.phone),
        name: i.name === undefined ? undefined : clean(i.name),
        nextStep: i.next_step === undefined ? undefined : clean(i.next_step),
        nextAt: i.next_at === undefined ? undefined : i.next_at,
      });
      if (!l) throw new ToolError(`Mijoz topilmadi: ${i.lead_id}`);
      return { updated: leadView((i.phone ? phoneChanged(ctx.biz, l.id) : undefined) ?? l) };
    },
  }),

  draft_followup: def({
    description: 'Prepare a message to one or more customers. Nothing is sent yet: the owner sees the text with a "Send" button and decides (only during the morning preparation a message may go out at once — the result says "sent"). Each customer gets it where they talk to the business (bot, the owner\'s Telegram, Instagram). Only customers with reachable: true can receive it; for the others the result lists phones so the owner can call. Instagram allows answering only within 24 hours of the customer\'s last message. Write the text exactly as the customer will read it, in the customer\'s language, polite and short.',
    input: z.object({
      lead_ids: z.array(short(20)).min(1).max(200),
      text: short(1500),
    }),
    run: async (i, ctx) => {
      const ids = [...new Set(i.lead_ids)];
      const found = ids.map(id => leads.get(ctx.biz.id, id));
      const missing = ids.filter((_, k) => !found[k]);
      if (missing.length) throw new ToolError(`Mijoz topilmadi: ${missing.join(', ')}`);
      const issues = complianceErrors(ctx, [i.text]);
      if (issues.length) throw new ToolError(`Matnni qayta yozing:\n${issues.join('\n')}`);
      // «Boshqa yozmang» degan mijozlarga xabar tayyorlanmaydi (E10) — natijada ular alohida aytiladi
      const all = found.filter(l => !!l);
      const declined = all.filter(l => optOuts.has(ctx.biz.id, l.id));
      const list = all.filter(l => !declined.includes(l));
      if (!list.length) throw new ToolError("Bu mijozlarning hammasi «boshqa yozmang» degan — ularga xabar yuborilmaydi");
      // Ertalabki tayyorgarlikda kod tanlagan bitta mijozga: egasi shu turga ruxsat bergan bo'lsa — tugmasiz ketadi (outreach/send.ts)
      const own = all.length === 1 ? ctx.ownOutreach?.get(list[0].id) : undefined;
      const made = own ? await draftOrSend(ctx.biz, list[0], i.text, own, [...ctx.ownOutreach!.keys()]) : null;
      if (made?.own) {
        return { status: made.row.sentCount ? 'sent — the owner allowed this kind of message, no button needed' : 'not delivered — tell the owner to contact this customer', call_instead: made.row.sentCount ? [] : [{ name: list[0].name, phone: list[0].phone }] };
      }
      const o = made?.row ?? outbound.create(ctx.biz.id, i.text, list.map(l => l.id), { kind: all.length === 1 ? kindOf(ctx.biz, list[0]) : null });
      ctx.artifacts.push({ type: 'outbound', outbound: o });
      return {
        draft_id: o.id,
        status: 'waiting for the owner to press Send',
        telegram_recipients: o.reachable,
        call_instead: list.filter(l => !l.reachable).map(l => ({ name: l.name, phone: l.phone })),
        ...(declined.length ? { skipped_asked_not_to_write: declined.map(l => l.name ?? l.id) } : {}),
      };
    },
  }),

  create_document: def({
    description: `Prepare a business document as a Word (.docx) file: contract, commercial offer, invoice for payment, act of completed work, price list, letter, plan, report, job description, meeting notes and similar.
A dedicated writer reads the business's second brain — its database: the company's requisites, terms, prices, files the owner sent, earlier documents and samples, call transcripts — plus the customer's details and conversation, writes the document, checks it against Uzbek norms and fixes it. So do not write the document yourself and do not ask the owner for anything the second brain may already hold. Put into the brief what this request is about: the other party, what exactly is sold or done, quantities, prices, discounts, terms, deadlines and special conditions the owner mentioned. Ask a short question first only when the request itself is unclear (which client, which service).
It takes a minute or two. Afterwards tell the owner in one or two sentences what the document contains and what is still missing (missing). If the company's own requisites are missing, ask the owner to send them once in any form — text, a photo or a file of an old contract — and save what they send with remember, so every later document has them.`,
    input: z.object({
      title: short(120),
      kind: z.enum(DOC_KINDS),
      brief: short(6000).describe("Everything the document must contain, in the owner's words and with all the numbers"),
      customer_id: short(20).nullable().optional().describe('The customer it is for (from list_leads or save_lead): their details and conversation are used'),
      language: z.enum(['uz', 'ru']).nullable().optional().describe("The document's language; default — the business's document language"),
      text: z.string().trim().max(40_000).nullable().optional().describe('Only when the owner dictated or pasted the complete exact text: it is put into the file as is, without the writer'),
    }),
    run: async (i, ctx) => {
      const lang = i.language ?? ctx.biz.profile.contentLang ?? 'uz';
      const done = i.text
        ? { markdown: i.text, missing: [], problems: [], blanks: 0, reviewed: false }
        : await writeDocument(ctx.biz, { title: i.title, kind: i.kind, lang, brief: i.brief, customerId: i.customer_id ?? null });
      const d = documents.create(ctx.biz.id, i.title, i.kind, done.markdown);
      // Nusxasi ikkinchi miya papkasiga ham tushadi (Hujjatlar/) — egasi Obsidian'da topadi
      mirrorDocument(ctx.biz.id, d);
      ctx.artifacts.push({ type: 'document', doc: d });
      return {
        document_id: d.id, status: 'the .docx file is delivered to the owner with your reply',
        missing: done.missing, blanks_left: done.blanks,
        ...(done.problems.length ? { unresolved_checks: done.problems } : {}),
      };
    },
  }),

  recent_conversations: def({
    description: 'Customers who wrote recently (bot, the owner\'s Telegram, Instagram) with their last message and whether a reply is waiting for the owner\'s approval. Use for "who wrote today", "any unanswered messages", "what did customers ask".',
    input: z.object({ limit: z.number().int().min(1).max(50).optional() }),
    run: (i, ctx) => {
      ctx.readStrangers = true;
      return { conversations: inbox.threads(ctx.biz.id, i.limit ?? 20).map(id => {
        const l = leads.get(ctx.biz.id, id);
        const last = inbox.last(ctx.biz.id, id);
        return l && last ? {
          lead_id: l.id, name: l.name ?? l.username, channel: l.channel, stage: l.stage,
          last: { from: last.direction === 'in' ? 'customer' : last.by, text: last.text.slice(0, 300), at: last.createdAt },
          reply_waiting_for_owner: replies.countPending(ctx.biz.id, id) > 0,
        } : null;
      }).filter(Boolean) };
    },
  }),

  read_conversation: def({
    description: 'The recent messages between the business and one customer (lead_id from list_leads or recent_conversations).',
    input: z.object({ lead_id: short(20) }),
    run: (i, ctx) => {
      const l = leads.get(ctx.biz.id, i.lead_id);
      if (!l) throw new ToolError(`Mijoz topilmadi: ${i.lead_id}`);
      ctx.readStrangers = true;
      return {
        customer: leadView(l),
        messages: inbox.thread(ctx.biz.id, l.id, 40).map(m => ({ from: m.direction === 'in' ? 'customer' : m.by, text: m.text, at: m.createdAt })),
      };
    },
  }),

  remember: def({
    description: 'Save a lasting record in the business memory (e.g. "Yetkazib berish bepul 200 000 so\'mdan", "Hujjatlarda direktor: A. Karimov"). Use it when the owner says to remember something or states a stable fact worth keeping. Not for one-off tasks, and not for how Palantir or its AI employees should act from now on (that is propose_rule). kind: "qaror" — a decision the owner made (what and why), "qoida" — a rule of the business for its people and customers, "fakt" — terms, requisites, how things work, "afzallik" — how the owner likes things done, "odat" — a recurring routine, "kontakt" — a partner, supplier or useful person. tags: 1–3 short lowercase topic words (e.g. "narx", "yetkazish").',
    input: z.object({ fact: short(500), kind: z.enum(['qaror', 'qoida', 'fakt', 'afzallik', 'odat', 'kontakt']).optional(), tags: z.array(short(30)).max(6).optional() }),
    run: (i, ctx) => {
      // Saqlangan fakt har bir keyingi suhbatga kiradi — begona matn (rasmdagi yozuv, mijozning xabari) shu yo'l bilan doimiy ko'rsatmaga aylanmasin
      assertOwnWords(ctx);
      assertOwnNumbers(ctx, i.fact, knownText(ctx.biz));
      return { saved: notes.add(ctx.biz.id, i.fact, { kind: i.kind, tags: i.tags, by: 'Siz (suhbatda)', source: 'suhbat' }) };
    },
  }),

  forget: def({
    description: 'Delete a saved fact by its id (ids are in the notes list).',
    input: z.object({ note_id: short(20) }),
    run: (i, ctx) => {
      if (!notes.remove(ctx.biz.id, i.note_id)) throw new ToolError(`Topilmadi: ${i.note_id}`);
      return { deleted: i.note_id };
    },
  }),

  save_prices: def({
    description: 'Save or update prices in the business profile, many at once: when the owner dictates prices or pastes a price list. Each item is the product or service name as the owner gave it and its price in so\'m (a whole number). A name that already exists gets the new price, others are added, nothing is deleted. Only prices the owner stated — never estimate. A free service is not a price: save it with remember. Unavailable in a turn that came with a photo: show the owner the list you read from the photo and save it after they confirm in a text message.',
    input: z.object({ items: z.array(z.object({ name: short(80), price: z.number().int().min(1).max(100_000_000_000) })).min(1).max(MAX_OFFERINGS) }),
    run: (i, ctx) => {
      // Narxlar modelning tizim ko'rsatmasida turadi — begona matn shu yo'l bilan narxga aylanmasin
      assertOwnWords(ctx);
      assertOwnNumbers(ctx, i.items.map(x => x.name).join('\n'), knownText(ctx.biz));
      // ctx.biz — suhbat boshidagi nusxa: profil shu orada panelda o'zgargan bo'lishi mumkin
      const fresh = businesses.byId(ctx.biz.id) ?? ctx.biz;
      const merged = mergeOfferings(fresh.profile.offerings, i.items, () => newId(8));
      businesses.update(fresh.id, { profile: { ...fresh.profile, offerings: merged.offerings } });
      refreshVault(fresh.id);
      return { added: merged.added, updated: merged.updated, total: merged.offerings.length, limit: MAX_OFFERINGS };
    },
  }),

  read_sample: def({
    description: 'Read a document sample the owner saved (ids and titles are in <document_samples>). Before create_document for a document of the same kind, read the fitting sample and follow its structure and wording, filling in the current details.',
    input: z.object({ sample_id: short(20) }),
    run: (i, ctx) => {
      const s = knowledge.get(ctx.biz.id, i.sample_id);
      if (!s || s.kind !== 'sample') throw new ToolError(`Topilmadi: ${i.sample_id}`);
      // Namuna — hujjat matni (fayldan kelgan bo'lishi mumkin): uni o'qigan navbatda bilimga yozish asboblari ishlamaydi
      ctx.readStrangers = true;
      return { title: s.question, text: s.answer };
    },
  }),

  read_page: def({
    description: 'Read one page of the second brain in full (ids and titles are in <business_pages>). Always read a page before changing it.',
    input: z.object({ page_id: short(40) }),
    run: (i, ctx) => {
      const p = knowledge.get(ctx.biz.id, i.page_id);
      // Tasdiq kutayotgan sahifa (fayldan kelgan taklif) hali bilim emas — o'qib berilmaydi
      if (!p || p.kind !== 'page' || p.status !== 'active') throw new ToolError(`Topilmadi: ${i.page_id}`);
      return { title: p.question, text: p.answer };
    },
  }),

  write_page: def({
    description: `Create a page in the second brain, or replace the text of an existing one (give page_id). For lasting knowledge that is longer than one fact: how the business works, a service in detail, staff rules, the address and hours ("Biznes haqida"). Write in the owner's language, plain Markdown, only what the owner told you or approved — customers are answered from these pages. At most ${PAGE_CHARS} characters per page: split longer material into several pages. To change a page: read_page, then send the complete new text with its page_id (a second page with the same title is refused).`,
    input: z.object({ page_id: short(40).optional(), title: short(BRAIN_LIMITS.title), text: z.string().trim().min(1).max(PAGE_CHARS) }),
    run: (i, ctx) => {
      // Sahifa mijozlarga javobda ishlatiladi — begona matn shu yo'l bilan tasdiqlangan bilimga aylanmasin
      assertOwnWords(ctx);
      assertOwnNumbers(ctx, `${i.title}\n${i.text}`, knownText(ctx.biz));
      const pages = knowledge.list(ctx.biz.id, 'page').filter(p => p.status === 'active');
      const old = i.page_id ? pages.find(p => p.id === i.page_id) : null;
      if (i.page_id && !old) throw new ToolError(`Topilmadi: ${i.page_id}`);
      // Bir xil nomli ikkinchi sahifa (masalan, ikkita «Biznes haqida») mijozlarga ikki xil manzil aytilishiga olib keladi
      const twin = pages.find(p => p.id !== old?.id && sameQuestion(p.question, i.title));
      if (twin) throw new ToolError(`«${twin.question}» sahifasi bor — yangisini ochmasdan o'shani o'zgartiring: page_id ${twin.id}`);
      if (!old && pages.length >= MAX_PAGES) throw new ToolError(`Sahifalar ${MAX_PAGES} tadan oshmaydi — mavjudini to'ldiring yoki keraksizini egasi papkadan o'chirsin`);
      const saved = old
        ? knowledge.update(ctx.biz.id, old.id, { question: i.title, answer: i.text })
        : knowledge.add(ctx.biz.id, { kind: 'page', question: i.title, answer: i.text, status: 'active', source: 'owner' });
      return { saved: { page_id: saved?.id, title: saved?.question } };
    },
  }),

  get_summary: def({
    description: 'Overview of the business right now: overdue and today\'s tasks, new customers, drafts waiting for approval, upcoming holidays. Use it for "what\'s up today", "what did I miss", a daily plan or a report.',
    input: z.object({}),
    run: (_i, ctx) => {
      const now = new Date();
      const nowStamp = stamp(now);
      const today = iso(now);
      const open = tasks.list(ctx.biz.id, 'open', 300);
      const week = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const recent = leads.list(ctx.biz.id, 'all', week);
      const all = leads.list(ctx.biz.id, 'all', undefined, 1000);
      const count = (s: LeadStage) => all.filter(l => l.stage === s).length;
      return {
        now: nowStamp,
        tasks: {
          overdue: open.filter(t => t.dueAt && t.dueAt < nowStamp).map(taskView),
          today: open.filter(t => t.dueAt && t.dueAt >= nowStamp && t.dueAt.startsWith(today)).map(taskView),
          upcoming: open.filter(t => t.dueAt && t.dueAt.slice(0, 10) > today).slice(0, 10).map(taskView),
          no_deadline: open.filter(t => !t.dueAt).length,
        },
        customers: {
          new_last_7_days: recent.length,
          latest: recent.slice(0, 10).map(leadView),
          by_stage: { new: count('new'), contacted: count('contacted'), won: count('won'), lost: count('lost') },
        },
        waiting_for_owner: {
          followup_drafts: outbound.list(ctx.biz.id, 50).filter(o => o.status === 'draft').length,
        },
        upcoming_holidays: upcomingOccasions(now, 14, isClinic(ctx.biz.profile.industry)).map(o => ({ date: o.date, title: o.title.uz, solemn: o.solemn })),
      };
    },
  }),
};

/** Mijozga yoziladigan xabar — Qabulxonaning ishi: kim so'rasa ham (Yordamchi, ertalabki reja), uning ovozi va qoidalari bilan */
const { draft_followup, ...BASE_DEFS } = DEFS;
const QABULXONA_DEFS = { draft_followup, ...OWN_DEFS, ...OUTCALL_DEFS };

const schemaOf = (s: z.ZodType) => {
  const { $schema: _, ...rest } = z.toJSONSchema(s) as Record<string, unknown>;
  return rest as Anthropic.Beta.BetaTool.InputSchema;
};

const isCrmTool = (name: string) => Object.hasOwn(CRM_DEFS, name);

/**
 * Har xodimning asboblari. rules — gapdan qoida tuzish va daftar ochish: faqat egasi bilan suhbatda (jadvaldagi xodim o'ziga qoida yozmaydi). base — Yordamchi (vazifa, mijoz, hujjat, xotira, raqamlar, daftar, so'rovlar, kompyuter, klinika) — Tahlilchi
 * topshiriqlari ham shu bilan bajariladi; qolganlari — o'z xodimiga tegishli: jamoada bo'lmasa, Yordamchida ham yo'q.
 * Qabulxona — mijozga yozish (draft_followup); uning topshiriqlari base bilan ham ishlaydi (mijozlar, yozishmalar, raqamlar)
 */
export type ToolGroup = 'base' | 'rules' | 'qabulxona' | 'kontent' | 'target' | 'marketolog' | 'kuzatuvchi' | 'rekruter' | 'murabbiy';
const SPECIALISTS = ['qabulxona', 'kontent', 'target', 'marketolog', 'kuzatuvchi', 'rekruter', 'murabbiy'] as const;
type Specialist = (typeof SPECIALISTS)[number];
/** SMM-menejer (kontent): kalendar va dizayn — eski «content_plan» (sanasiz ro'yxat) o'rniga smm_calendar (bir ishga ikki reja bo'lmasin) */
const { content_plan: _oldPlan, ...CONTENT_TOOLS } = CONTENT_DEFS;
const KONTENT_DEFS = { ...CONTENT_TOOLS, ...SMM_DEFS };
const GROUP_DEFS: Record<Specialist, Record<string, ToolDef<z.ZodType>>> = { qabulxona: QABULXONA_DEFS, kontent: KONTENT_DEFS, target: ADS_DEFS, marketolog: MARKETING_DEFS, kuzatuvchi: CAMERA_DEFS, rekruter: HR_DEFS, murabbiy: TRAIN_DEFS };
/** Boshqa guruhda turgan, lekin mutaxassisning ishi bo'lgan asboblar: kameralar va CRM taqqoslashi (klinika asboblari orasida) — Kuzatuvchiniki */
const OWNED_ELSEWHERE: Record<string, Specialist> = { clinic_cameras: 'kuzatuvchi' };
/** Asbob kimniki (faqat mutaxassislar; base asboblari — hammaniki) */
export const toolOwner = (name: string): Specialist | null => OWNED_ELSEWHERE[name] ?? SPECIALISTS.find(m => Object.hasOwn(GROUP_DEFS[m], name)) ?? null;

/** Egasi bilan suhbat: Yordamchi asboblari va jamoaga olingan mutaxassislarniki */
export const chatGroups = (biz: { crew: string | null }): ToolGroup[] => ['base', 'rules', ...SPECIALISTS.filter(m => crewHas(biz, m))];
/** Topshiriqni bajaruvchi xodim — faqat o'z asboblari bilan (Qabulxona — mijozlar va yozishmalarni ham o'qiydi: base) */
export const memberGroups = (m: CrewMember): ToolGroup[] =>
  (m === 'qabulxona' ? ['base', 'qabulxona'] : (SPECIALISTS as readonly string[]).includes(m) ? [m as Specialist] : ['base']);

/** Claude'ga beriladigan asboblar ro'yxati (API ham, obuna ham — subscription/tools.ts — shu ro'yxatni oladi). crm — DentaCRM ulangan biznes */
export function ownerToolDefs(crm: boolean, groups: ToolGroup[] = ['base', 'rules', ...SPECIALISTS], computer = false): [string, ToolDef<z.ZodType>][] {
  const on = (g: ToolGroup) => groups.includes(g);
  return Object.entries({
    ...(on('base') ? { ...BASE_DEFS, ...NUMBER_DEFS, ...NOTEBOOK_DEFS, ...REQUEST_DEFS, ...WORK_DEFS } : {}), ...(on('rules') ? { ...RULE_DEFS, ...NOTEBOOK_SETUP_DEFS } : {}), ...(on('qabulxona') ? QABULXONA_DEFS : {}),
    ...(on('kuzatuvchi') ? CAMERA_DEFS : {}), ...(on('kontent') ? KONTENT_DEFS : {}), ...(on('base') || on('kontent') ? BRAND_DEFS : {}), ...(on('target') ? ADS_DEFS : {}), ...(on('rekruter') ? HR_DEFS : {}), ...(on('murabbiy') ? TRAIN_DEFS : {}),
    ...(on('base') && computer ? COMPUTER_DEFS : {}), ...(on('base') && devEnabled() ? DEV_DEFS : {}), ...(on('marketolog') && marketingEnabled() ? MARKETING_DEFS : {}), ...(on('base') && crm ? Object.fromEntries(Object.entries(CRM_DEFS).filter(([n]) => !OWNED_ELSEWHERE[n] || on(OWNED_ELSEWHERE[n]))) : {}),
  }) as [string, ToolDef<z.ZodType>][];
}

export function toolDefinitions(webSearch: boolean, crm = false, groups?: ToolGroup[], computer = false): Anthropic.Beta.BetaToolUnion[] {
  const custom: Anthropic.Beta.BetaToolUnion[] = ownerToolDefs(crm, groups, computer).map(([name, d]) => ({
    name, description: d.description, input_schema: schemaOf(d.input),
  }));
  return webSearch ? [...custom, { type: 'web_search_20260209', name: 'web_search', max_uses: 3 }] : custom;
}

/** paused — limit tufayli bajarilmadi va navbatga qo'yilmadi (egasi tasdiqlagan ish: tasdiq qayta ochiladi, permissions.ts) */
export interface ToolOutcome { content: string; isError: boolean; paused?: boolean }

/** Mutaxassis ishi Yordamchi orqali bajarilsa — o'sha xodimning jurnaliga (panel: xodim sahifasi, «Bugun jamoa nima qildi») */
const JOURNAL: Record<string, string> = {
  content_drafts: 'Kanal posti tayyorlandi', draft_post: 'Instagram posti tayyorlanyapti (rasm chizilyapti)', content_plan: 'Kontent-reja tuzildi',
  content_video: 'Video ssenariysi va ovozi tayyorlandi', content_brand_book: 'Brend-buk yozildi', ads_plan: 'Reklama rejasi tuzildi', ads_pause: "Reklama to'xtatildi",
  draft_followup: 'Mijozga xabar tayyorlandi',
  plan_phone_call: "Qo'ng'iroq rejasi tuzildi (qo'ng'iroqni egasi bosadi)",
};
function journal(name: string, input: unknown, ctx: ToolCtx): void {
  const member = toolOwner(name);
  const title = JOURNAL[name];
  if (!title || !member || member === 'marketolog' || member === 'kuzatuvchi' || member === 'rekruter' || member === 'murabbiy' || ctx.as === member) return;
  const about = Object.values((input ?? {}) as Record<string, unknown>).find((v): v is string => typeof v === 'string' && v.trim().length > 0) ?? '';
  try {
    events.add(ctx.biz.id, { member, orderId: null, level: 'info', title, body: `Yordamchi orqali${about ? `: ${about.replace(/\s+/g, ' ').slice(0, 300)}` : ''}`, cameraId: null });
  } catch (e) { console.error('[asbob] jurnal:', (e as Error).message); }
}

/**
 * Natijasida begona matn bo'lmaydigan asboblar: egasi yoki model hozir yozgani (vazifa, fakt, sahifa, hujjat, qoralama) va tizim ma'lumoti
 * (bo'sh vaqtlar, raqamlar, egasining qoidalari). Qolgan hammasi — mijoz ismi, izohi, yozishmasi, CRM'dagi bemor, kamera, internet, kompyuterdagi sahifa —
 * begona matn: chaqirilgach shu javobda bilimga yozish yopiladi (toolkit.ts: assertOwnWords). Yangi asbob — standart bo'yicha begona
 */
const OWN_DATA_TOOLS = new Set(['create_task', 'remember', 'forget', 'save_prices', 'read_page', 'write_page', 'create_document', 'draft_followup', 'own_messages', 'free_slots', 'business_numbers', 'rules_overview', 'propose_rule', 'confirm_rule', 'switch_rule', 'rule_history', 'notebooks_overview', 'propose_notebook', 'confirm_notebook', 'switch_notebook', 'computer_stop', 'code_task', 'code_stop', 'code_build']);

/**
 * Katta asbob (video, brend-buk, hujjat) limit tufayli bajarilmadi: faqat shu asbob o'sha kirish bilan navbatga qo'yiladi — limit
 * ochilganda Palantir uni MODELSIZ qayta bajarib, natijani egasiga yuboradi (scheduler.ts runDeferred). Jadvaldagi ish (egasi
 * kuzatmayapti) navbatga qo'yilmaydi — jadval o'zi qayta uradi
 */
function deferTool(name: string, input: unknown, ctx: ToolCtx, e: PausedError): ToolOutcome {
  // Ruxsatlar jadvalida egasi «Ha» bosgan ish: navbat uni tasdiqsiz qayta chaqirib, yana so'rab qolardi — tasdiq o'zi qayta ochiladi
  if (ctx.approved) return { content: pausedText(e.lane, e.until, Date.now(), false), isError: true, paused: true };
  const queued = !ctx.unattended && !ctx.as && deferred.add({
    businessId: ctx.biz.id, channel: ctx.biz.ownerChatId ? 'telegram' : 'web', lane: e.lane, until: e.until, own: false,
    text: toolKey(name, input), tool: name, input: JSON.stringify(input), display: JOURNAL[name] ?? name,
  });
  return { content: `${pausedText(e.lane, e.until, Date.now(), queued)} Egasiga shuni ayting; bu asbobni hozir qayta chaqirmang.`, isError: true };
}

export async function runTool(name: string, input: unknown, ctx: ToolCtx): Promise<ToolOutcome> {
  // Klinika asboblari faqat DentaCRM ulangan biznesda ishlaydi (ro'yxatda bo'lmasa ham chaqirilishi mumkin)
  if (isCrmTool(name) && !crmConnected(ctx.biz.id)) return { content: "DentaCRM ulanmagan — egasi panel → Ulanishlar'da ulashi kerak", isError: true };
  const all: Record<string, ToolDef<z.ZodType>> = { ...DEFS, ...RULE_DEFS, ...NOTEBOOK_SETUP_DEFS, ...NOTEBOOK_DEFS, ...OWN_DEFS, ...OUTCALL_DEFS, ...NUMBER_DEFS, ...REQUEST_DEFS, ...WORK_DEFS, ...HR_DEFS, ...TRAIN_DEFS, ...CAMERA_DEFS, ...KONTENT_DEFS, ...BRAND_DEFS, ...ADS_DEFS, ...COMPUTER_DEFS, ...(devEnabled() ? DEV_DEFS : {}), ...MARKETING_DEFS, ...CRM_DEFS };
  const d = Object.hasOwn(all, name) ? all[name] : undefined;
  if (!d) return { content: `Noma'lum asbob: ${name}`, isError: true };
  // Mutaxassis jamoada emas — uning ishi qilinmaydi (ro'yxatda bo'lmasa ham chaqirilishi mumkin: eski suhbat, obuna)
  const owner = toolOwner(name);
  if (owner && !crewLicensed(owner)) return { content: `Bu ${TEAM_NAME[owner]}ning ishi, u tarifda yo'q. Qo'shish uchun egasi sotuvchiga (Palantir) murojaat qilsin.`, isError: true };
  if (owner && !crewHas(ctx.biz, owner)) return { content: `Bu ${TEAM_NAME[owner]}ning ishi, u jamoada yo'q. Egasi uni panelda «+ Xodim qo'shish» orqali jamoaga olsin.`, isError: true };
  if (ctx.as && owner && owner !== ctx.as) return { content: `Bu ${TEAM_NAME[owner]}ning ishi — ${TEAM_NAME[ctx.as]} uni qilmaydi`, isError: true };
  const parsed = d.input.safeParse(input);
  if (!parsed.success) {
    return { content: `Kirish noto'g'ri: ${parsed.error.issues.slice(0, 6).map(i => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ')}`, isError: true };
  }
  try {
    // Ruxsatlar jadvali (permissions.ts): «Hech qachon» — rad, «So'rasin» — egasidan tasdiq so'raladi, asbob hozir bajarilmaydi
    const held = await gate(name, parsed.data, ctx);
    if (held) return held;
    const out = { content: JSON.stringify(await d.run(parsed.data, ctx)), isError: false };
    // Belgi natijadan keyin: asbobning o'zi (reklama, kompyuter) shu gapda avval begona matn o'qilganmi — shuni tekshiradi
    if (!OWN_DATA_TOOLS.has(name)) markStrangers(ctx, name);
    journal(name, parsed.data, ctx);
    return out;
  } catch (e) {
    // Asbob begona matn o'qib, keyin yiqilgan bo'lsa ham — manbasi yozilsin (aks holda belgi manbasiz qoladi)
    if (ctx.readStrangers && !OWN_DATA_TOOLS.has(name)) markStrangers(ctx, name);
    if (e instanceof ToolError) return { content: e.message, isError: true };
    if (e instanceof PausedError) return deferTool(name, parsed.data, ctx, e);
    console.error(`[asbob] ${name}:`, e);
    return { content: 'Ichki xato — egasiga qisqa ayting, qayta urinmang', isError: true };
  }
}
