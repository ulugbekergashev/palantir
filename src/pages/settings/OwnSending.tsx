/**
 * «O'zi yozadigan xabarlar» (server/outreach/): egasi bir turdagi xabarni ketma-ket 10 marta o'zgartirmay yuborsa, shu turni Palantir'ga
 * topshirishi mumkin. Har tur uchun — ishonch necha/10 yig'ilgani yoki yoqish tugmasi; pastda — kunlik chegara. Faqat egasi ko'radi.
 */
import { useEffect, useState } from 'react';
import { Loader2, Send } from 'lucide-react';
import { api } from '../../data/api';
import type { Notify } from '../../components/Artifacts';
import { FOLLOW_KIND, PER_DAY_CHOICES, type OwnSendingRow, type OwnSendingView } from '../../lib/outreach';

function Progress({ row }: { row: OwnSendingRow }) {
  return (
    <span className="flex shrink-0 items-center gap-2 text-[12.5px] text-[#a3a9b5]">
      <span className="h-1.5 w-24 overflow-hidden rounded-full bg-glass/10" aria-hidden="true">
        <span className="block h-full rounded-full bg-[#3fd6c3]" style={{ width: `${(row.approved / row.need) * 100}%` }} />
      </span>
      <span className="tabular-nums">{row.approved}/{row.need} tasdiq</span>
    </span>
  );
}

export function OwnSending({ notify }: { notify: Notify }) {
  const [view, setView] = useState<OwnSendingView | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => { api.ownSending().then(setView).catch(() => {}); }, []);
  // Xodim yoki jamoa kirishi: tepadagi jadval sababini aytadi — bu yerda takror yo'q
  if (!view) return null;

  const save = async (key: string, body: Parameters<typeof api.setOwnSending>[0]) => {
    setBusy(key);
    try { setView(await api.setOwnSending(body)); } catch (e) { notify((e as Error).message, true); } finally { setBusy(null); }
  };

  return (
    <section aria-labelledby="ozi-yozadi" className="mt-5 rounded-[22px] border border-glass/[0.07] bg-[#0b0c10] p-5">
      <h3 id="ozi-yozadi" className="flex items-center gap-2 text-[16px] font-semibold text-[#f2f0ea]"><Send className="h-[18px] w-[18px] text-[#3fd6c3]" aria-hidden="true" />O'zi yozadigan xabarlar</h3>
      <p className="mt-0.5 text-[13px] leading-snug text-[#8a909c]">
        Shu turdagi xabarni ketma-ket 10 marta o'zgartirmay yuborsangiz, uni Palantir'ning o'ziga topshirsa bo'ladi: ertalab tugmangizsiz yuboradi va
        kechqurun kimga nima yozganini aytadi. Siz aytmagan narx, havola yoki pul gapi bo'lsa — baribir sizdan so'raydi.
      </p>
      <ul className="mt-4 divide-y divide-glass/[0.06] rounded-2xl border border-glass/[0.07]">
        {view.rows.map(r => (
          <li key={r.kind} className="flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <span className="min-w-0">
              <span className="block text-[13.5px] text-[#f2f0ea]">{FOLLOW_KIND[r.kind].title}</span>
              <span className="block text-[12px] leading-snug text-[#7d838f]">{r.stopped ? `Palantir o'zi to'xtatdi: ${r.stopped}` : FOLLOW_KIND[r.kind].hint}</span>
            </span>
            {r.on || r.canEnable ? (
              <button type="button" role="switch" aria-checked={r.on} aria-label={FOLLOW_KIND[r.kind].title} disabled={!!busy} onClick={() => { void save(r.kind, { kind: r.kind, on: !r.on }); }}
                className={`flex min-h-9 shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 text-[12.5px] font-semibold transition-colors disabled:opacity-60 ${r.on ? 'border-emerald-400/50 bg-emerald-400/[0.12] text-emerald-700' : 'border-glass/[0.08] text-[#a3a9b5] hover:border-glass/20 hover:text-[#f2f0ea]'}`}>
                {busy === r.kind && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}{r.on ? "O'zi yozadi" : 'Siz tasdiqlaysiz'}
              </button>
            ) : <Progress row={r} />}
          </li>
        ))}
      </ul>
      {view.rows.some(r => r.on) && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-[13px] text-[#a3a9b5]">
          <span id="kunlik-chegara">Kuniga ko'pi bilan</span>
          <span role="radiogroup" aria-labelledby="kunlik-chegara" className="flex gap-1.5">
            {/* Gap bilan qo'yilgan boshqa son (masalan 7) ham ko'rinib tursin */}
            {[...new Set([...PER_DAY_CHOICES, view.perDay])].sort((a, b) => a - b).map(n => (
              <button key={n} type="button" role="radio" aria-checked={view.perDay === n} disabled={!!busy} onClick={() => { if (view.perDay !== n) void save('perDay', { perDay: n }); }}
                className={`min-h-9 min-w-9 rounded-xl border px-2.5 text-[12.5px] font-semibold tabular-nums transition-colors ${view.perDay === n ? 'border-[#3fd6c3]/50 bg-[#3fd6c3]/[0.12] text-[#3fd6c3]' : 'border-glass/[0.08] hover:border-glass/20 hover:text-[#f2f0ea]'}`}>{n}</button>
            ))}
          </span>
          <span>ta mijozga{view.sentToday ? ` · bugun ${view.sentToday} ta yozdi` : ''}</span>
        </div>
      )}
    </section>
  );
}
