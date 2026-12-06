/**
 * AI administrator asbobi: egasi «falonchiga qo'ng'iroq qilib, …ni so'ra» desa — qo'ng'iroq rejasi (outcalls.ts). Qo'ng'iroq faqat
 * egasi Telegram kartasida «📞 Qo'ng'iroq qilish»ni bosganda bo'ladi; AI o'zi hech kimga qo'ng'iroq qilmaydi.
 */
import { z } from 'zod';
import { leads } from '../db';
import { ToolError, def } from '../toolkit';
import { OutcallError, planOutcall, uzPhone } from './outcalls';

export const OUTCALL_DEFS = {
  plan_phone_call: def({
    description: 'Plan a phone call that the AI voice agent will make from the business\'s city number, when the owner asks to call someone and ask, remind or agree on something ("Sardorga qo\'ng\'iroq qilib, ertangi qabulni tasdiqlat"). Nothing is dialed now: the owner gets a card in Telegram with a "Call" button and decides. Afterwards the summary, the transcript and the recording come to the owner. Only Uzbekistan numbers. Give customer_id when the person is a known customer (list_leads), else phone. Write goal in Uzbek as a clear instruction for the voice agent: what to say, what to find out. The voice agent never promises payments, discounts or money transfers.',
    input: z.object({
      customer_id: z.string().trim().max(20).optional(),
      phone: z.string().trim().max(40).optional(),
      name: z.string().trim().max(80).optional().describe('How to address the person (first name)'),
      goal: z.string().trim().min(5).max(500),
    }),
    run: async (i, ctx) => {
      if (ctx.unattended) throw new ToolError("Jadval bo'yicha qo'ng'iroq rejasi tuzilmaydi — egasiga yozing, u o'zi aytsin");
      const lead = i.customer_id ? leads.get(ctx.biz.id, i.customer_id) : undefined;
      if (i.customer_id && !lead) throw new ToolError(`Mijoz topilmadi: ${i.customer_id}`);
      const phone = i.phone || lead?.phone || '';
      if (!phone) throw new ToolError('Raqam kerak: mijozda raqam yo\'q — egasidan so\'rang');
      if (!uzPhone(phone)) throw new ToolError("Faqat O'zbekiston raqamiga qo'ng'iroq qilinadi (+998 va 9 ta raqam)");
      try {
        const o = await planOutcall(ctx.biz, { phone, name: i.name || lead?.name || null, goal: i.goal, leadId: lead?.id ?? null });
        return { plan_id: o.id, phone: o.phone, status: 'waiting for the owner to press "Call" in Telegram' };
      } catch (e) {
        if (e instanceof OutcallError) throw new ToolError(e.message);
        throw e;
      }
    },
  }),
};
