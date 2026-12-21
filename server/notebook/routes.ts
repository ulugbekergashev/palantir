/**
 * «Daftarlar» sahifasi — panel yo'llari. Ustun, jadval va odamlar bu yerda o'zgarmaydi: egasi Palantir'ga aytadi, karta keladi, «Ha» bosadi
 * (drafts.ts) — bitta yo'l. Panelda: ko'rish, yozuv qo'shish/tuzatish/o'chirish, to'xtatish, butunlay o'chirish.
 */
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import type { BotService } from '../bot';
import type { BusinessRow } from '../db';
import { MAX_COLUMNS } from '../../src/lib/notebook';
import { iso } from '../../src/lib/week';
import { ownerBy } from '../orders/history';
import { writtenByOwner } from './ask';
import { decideNotebook, notebookDrafts } from './drafts';
import { realDay, toValues } from './spec';
import { notebooks, personOf, rows, type Editor, type NotebookRecord } from './store';
import { daysBetween } from './totals';
import { detailOf, summaryOf } from './view';

type Handler = (req: Request, res: Response) => unknown;
interface Deps {
  asBiz: (fn: (req: Request, res: Response, biz: BusinessRow) => unknown) => Handler;
  bad: (res: Response, error: z.ZodError) => unknown;
  bot: BotService;
}

/** Bir ko'rinishda ko'pi bilan ikki yil */
const MAX_DAYS = 732;
const Day = z.string().refine(realDay, { message: "Sana noto'g'ri" });
const Values = z.record(z.string().max(20), z.union([z.number(), z.string().max(400), z.boolean(), z.null()])).refine(v => Object.keys(v).length <= MAX_COLUMNS, { message: 'Ustunlar juda ko‘p' });
const NewRow = z.object({ day: Day, personId: z.string().min(1).max(20), values: Values });
const EditRow = z.object({ day: Day.optional(), values: Values });
const Query = z.object({ from: Day, to: Day, person: z.string().max(20).optional(), search: z.string().trim().max(60).optional() }).refine(q => q.from <= q.to && daysBetween(q.from, q.to).length <= MAX_DAYS, { message: "Davr noto'g'ri" });

export function mountNotebooks(app: Express, { asBiz, bad, bot }: Deps): void {
  /** Kim o'zgartirdi: o'z kirishi bilan kirgan xodim, Palantir jamoasi yoki egasi */
  const who = (biz: BusinessRow, res: Response): Editor => {
    const s = res.locals.staff as { name: string } | null | undefined;
    return { by: s ? s.name : res.locals.support ? 'Palantir jamoasi' : ownerBy(biz, 'panel').by, via: 'panel' };
  };
  const asNotebook = (fn: (req: Request, res: Response, biz: BusinessRow, n: NotebookRecord) => unknown): Handler => asBiz((req, res, biz) => {
    const n = notebooks.get(biz.id, String(req.params.id));
    return n ? fn(req, res, biz, n) : res.status(404).json({ error: 'Daftar topilmadi' });
  });
  const no = (res: Response, error: string, code = 400) => res.status(code).json({ error });

  app.get('/api/notebooks', asBiz((_req, res, biz) => res.json({
    notebooks: notebooks.list(biz.id).map(n => summaryOf(n)),
    drafts: notebookDrafts.pending(biz.id).map(d => notebookDrafts.get(biz.id, d.id)!),
  })));

  app.post('/api/notebooks/drafts/:id', asBiz((req, res, biz) => {
    const p = z.object({ yes: z.boolean() }).safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const d = decideNotebook(biz.id, String(req.params.id), p.data.yes);
    if (!d.card) return no(res, d.text, 404);
    void bot.refreshNotebook(biz.id, d.card.id);
    res.json({ ok: d.ok, text: d.text, card: d.card });
  }));

  app.get('/api/notebooks/:id', asNotebook((req, res, _biz, n) => {
    const q = Query.safeParse(req.query);
    if (!q.success) return bad(res, q.error);
    res.json(detailOf(n, q.data.from, q.data.to, { personId: q.data.person || undefined, search: q.data.search || undefined }));
  }));

  app.patch('/api/notebooks/:id', asNotebook((req, res, biz, n) => {
    const p = z.object({ active: z.boolean() }).safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    if (n.active !== p.data.active) notebooks.setActive(biz.id, n.id, p.data.active);
    res.json({ notebook: summaryOf(notebooks.get(biz.id, n.id)!) });
  }));

  // Hamma yozuvi bilan, qaytarib bo'lmaydi — boshqaruvchi ham emas, faqat egasi
  app.delete('/api/notebooks/:id', asNotebook((_req, res, biz, n) => {
    if (res.locals.staff) return no(res, "Daftarni butunlay faqat egasi o'chiradi — to'xtatib qo'yishingiz mumkin", 403);
    notebooks.remove(biz.id, n.id);
    res.json({ ok: true });
  }));

  app.post('/api/notebooks/:id/rows', asNotebook((req, res, biz, n) => {
    const p = NewRow.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    const person = personOf(biz.id, p.data.personId), values = toValues(n.columns, p.data.values);
    if (!person) return no(res, 'Bunday xodim yo‘q', 404);
    if (!values.ok) return no(res, values.question);
    if (p.data.day > iso(new Date())) return no(res, "Kelajakdagi kun bo'lmaydi");
    if (!Object.values(values.value).some(v => v !== null)) return no(res, "Yozuvda birorta ham qiymat yo'q");
    if (n.mode === 'daily' && rows.of(n.id, person.id, p.data.day)) return no(res, `${person.name} bu kunni yozgan — jadvaldagi yozuvni tuzating`, 409);
    const row = rows.add(biz.id, n.id, p.data.day, values.value, person, 'panel');
    writtenByOwner(n, row);
    res.json({ row });
  }));

  app.patch('/api/notebooks/:id/rows/:rowId', asNotebook((req, res, biz, n) => {
    const p = EditRow.safeParse(req.body), old = rows.get(biz.id, String(req.params.rowId));
    if (!p.success) return bad(res, p.error);
    if (!old || old.notebookId !== n.id) return no(res, "Yozuv topilmadi — o'chirilgan bo'lishi mumkin", 404);
    const values = toValues(n.columns, p.data.values), day = p.data.day ?? old.day;
    if (!values.ok) return no(res, values.question);
    if (day > iso(new Date())) return no(res, "Kelajakdagi kun bo'lmaydi");
    if (n.columns.every(c => ({ ...old.values, ...values.value })[c.id] == null)) return no(res, "Bo'sh yozuv bo'lib qoladi — kerak bo'lmasa o'chiring");
    if (n.mode === 'daily' && rows.twin(old, day)) return no(res, `${old.by}ning bu kunga yozuvi bor`, 409);
    const row = rows.edit(biz.id, old.id, values.value, who(biz, res), day)!;
    writtenByOwner(n, row);
    res.json({ row });
  }));

  app.delete('/api/notebooks/:id/rows/:rowId', asNotebook((req, res, biz, n) => {
    const old = rows.get(biz.id, String(req.params.rowId));
    if (!old || old.notebookId !== n.id) return no(res, 'Yozuv topilmadi', 404);
    rows.remove(biz.id, old.id, who(biz, res));
    res.json({ ok: true });
  }));
}
