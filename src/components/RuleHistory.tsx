/**
 * Topshiriqlar tarixi: kim, qachon, qayerdan nimani o'zgartirdi va oldin nima edi. O'zgartirilgan yoki o'chirilgan qoida bir bosishda
 * oldingi holatiga qaytadi (qaytarish ham tarixga yoziladi). Ochilganda yuklanadi — har sahifada so'rov ketmasin.
 */
import { useEffect, useState } from 'react';
import { ChevronDown, History, Loader2, RotateCcw } from 'lucide-react';
import type { AgentOrder, Camera, OrderMember, RuleHistoryItem, RuleState } from '../types';
import { api } from '../data/api';
import { RULE_ACTION, RULE_VIA, specDetails } from '../lib/orders';
import { shortDate, stamp } from '../lib/week';
import type { Notify } from './Artifacts';
import { TEAM } from './team';

const when = (iso: string) => `${shortDate(iso)}, ${stamp(new Date(iso)).slice(11)}`;
/** Qaytarsa bo'ladigan o'zgarishlar: to'xtatish va yoqish — kartochkadagi tugmaning o'zi */
const canRestore = (h: RuleHistoryItem) => !!h.before && (h.action === 'changed' || h.action === 'deleted');

function Was({ s, member, cams }: { s: RuleState; member: OrderMember; cams: Camera[] }) {
  return (
    <p className="mt-1 text-[13px] text-[#8a909c]">
      Oldin: {s.summary} <span className="text-[#7d838f]">({s.member === member ? '' : `${TEAM[s.member].name} · `}{specDetails(s.spec, cams)})</span>
    </p>
  );
}

export function RuleHistory({ member, cameras, notify, version, onRestored }: {
  member: OrderMember; cameras: Camera[]; notify: Notify; /** Ro'yxat o'zgardi — ochiq turgan tarix yangilansin */ version: string; onRestored: (o: AgentOrder) => void;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<RuleHistoryItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let stale = false;
    api.orderHistory(member).then(r => { if (!stale) setItems(r.items); }).catch(e => notify((e as Error).message, true));
    return () => { stale = true; };
  }, [open, member, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const restore = async (h: RuleHistoryItem) => {
    setBusy(h.id);
    try {
      const { order } = await api.restoreOrder(h.id);
      onRestored(order);
      notify(order.member === member ? 'Oldingi holatiga qaytarildi' : `Qaytarildi — endi ${TEAM[order.member].name} bajaradi`);
    } catch (e) { notify((e as Error).message, true); } finally { setBusy(null); }
  };

  return (
    <section aria-label="Topshiriqlar tarixi" className="rounded-[22px] border border-glass/[0.07] bg-[#0b0c10]">
      <button type="button" onClick={() => setOpen(v => !v)} aria-expanded={open} className="flex min-h-12 w-full items-center gap-2.5 rounded-[22px] px-5 text-left text-[14px] font-medium text-[#d9dbe1] hover:bg-glass/[0.03]">
        <History className="h-4 w-4 text-[#8a909c]" aria-hidden="true" />Tarix
        <span className="text-[12.5px] font-normal text-[#7d838f]">kim, qachon, nimani o'zgartirdi</span>
        <ChevronDown className={`ml-auto h-4 w-4 text-[#8a909c] transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (items === null ? <Loader2 className="mx-5 mb-4 h-5 w-5 animate-spin text-[#7d838f]" aria-label="Yuklanmoqda" />
        : !items.length ? <p className="px-5 pb-4 text-[13px] text-[#8a909c]">Hali o'zgarish yo'q.</p>
          : (
            <ul className="flex flex-col divide-y divide-glass/[0.06] px-5 pb-2">
              {items.map(h => (
                <li key={h.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="text-[12px] text-[#8a909c]"><span className="font-semibold text-[#d9dbe1]">{RULE_ACTION[h.action]}</span> · {h.by}{h.via === 'palantir' ? '' : ` (${RULE_VIA[h.via]})`} · {when(h.at)}</p>
                    <p className="mt-1 text-[14px] leading-snug text-[#f2f0ea]">{(h.after ?? h.before)?.summary}</p>
                    {h.action === 'changed' && h.before && <Was s={h.before} member={member} cams={cameras} />}
                    {h.note && <p className="mt-1 text-[13px] text-[#8a909c]">{h.note}</p>}
                  </div>
                  {canRestore(h) && (
                    <button type="button" disabled={!!busy} onClick={() => { void restore(h); }} aria-label={`Qaytarish: ${h.before!.summary}`}
                      className="flex min-h-9 shrink-0 items-center gap-1.5 rounded-xl border border-glass/10 px-3 text-[13px] text-[#d9dbe1] hover:bg-glass/5 disabled:opacity-40">
                      {busy === h.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}Qaytarish
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ))}
    </section>
  );
}
