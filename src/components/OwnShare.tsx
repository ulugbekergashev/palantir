/**
 * «Egasisiz yopilgan ishlar» — oxirgi 7 kunda mijozlarga ketgan ishlarning qanchasi odam tugmasisiz bo'lgani (server/outreach/share.ts).
 * Foiz yonida doim haqiqiy sonlar: kam ish bo'lgan haftada foizning o'zi aldab qo'ymasin
 */
import type { OwnShare as Share } from '../lib/outreach';

export function OwnShare({ share }: { share: Share }) {
  if (share.percent === null) return null;
  return (
    <div data-testid="own-share" className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-glass/[0.08] bg-glass/[0.03] px-4 py-3.5">
      <span className="text-[26px] font-semibold leading-none tabular-nums text-[#3fd6c3]">{share.percent}%</span>
      <span className="min-w-[200px] flex-1">
        <span className="block text-[14px] font-semibold text-[#f2f0ea]">Egasisiz yopilgan ishlar</span>
        <span className="mt-0.5 block text-[13px] text-[#a3a9b5]">
          Oxirgi {share.days} kun, yozishmalar: {share.own} tasini AI o'zi yopdi, {share.human} tasida odam aralashdi
          {share.parts.filter(p => p.own + p.human).map(p => ` · ${p.label.toLowerCase()} ${p.own}/${p.own + p.human}`).join('')}
        </span>
      </span>
      <span className="h-2 w-full overflow-hidden rounded-full bg-glass/10" aria-hidden="true">
        <span className="block h-full rounded-full bg-[#3fd6c3]" style={{ width: `${share.percent}%` }} />
      </span>
    </div>
  );
}
