/** Sozlamalar → Ruxsatlar: Palantir o'zi yuboradigan xabar turlari va kunlik chegara — faqat egasi */
import type { Express, Request, Response } from 'express';
import { z } from 'zod';
import { FOLLOW_KINDS, type FollowKind } from '../../src/lib/outreach';
import type { BusinessRow } from '../db';
import { OwnSendingError, ownSending } from './store';

type Handler = (req: Request, res: Response) => unknown;
interface Deps {
  asOwner: (fn: (req: Request, res: Response, biz: BusinessRow) => unknown) => Handler;
  bad: (res: Response, error: z.ZodError) => unknown;
}

const Body = z.union([
  z.object({ kind: z.enum(FOLLOW_KINDS as unknown as [FollowKind, ...FollowKind[]]), on: z.boolean() }),
  z.object({ perDay: z.number().int() }),
]);

export function mountOwnSending(app: Express, { asOwner, bad }: Deps): void {
  app.get('/api/own-sending', asOwner((_req, res, biz) => { res.json(ownSending.view(biz.id)); }));
  app.put('/api/own-sending', asOwner((req, res, biz) => {
    const p = Body.safeParse(req.body);
    if (!p.success) return bad(res, p.error);
    try {
      if ('kind' in p.data) ownSending.set(biz.id, p.data.kind, p.data.on);
      else ownSending.setPerDay(biz.id, p.data.perDay);
    } catch (e) {
      if (e instanceof OwnSendingError) return res.status(409).json({ error: e.message });
      throw e;
    }
    res.json(ownSending.view(biz.id));
  }));
}
