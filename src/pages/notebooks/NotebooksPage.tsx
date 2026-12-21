/**
 * «Daftarlar» — egasi gap bilan ochgan o'z jadvallari: savdo, xarajat, qoldiq, davomat… Ochish va o'zgartirish — Palantir bilan suhbatda
 * (karta va «Ha»), bu yerda — natija: kim yozdi, nechta, o'zgarish. Bosilsa — daftarning o'zi (NotebookView).
 */
import { useEffect, useEffectEvent, useState } from 'react';
import { ChevronRight, Loader2, MessageCircle, NotebookPen } from 'lucide-react';
import type { NotebookCard, NotebookSummary } from '../../types';
import { api } from '../../data/api';
import { NotebookCardView, type Notify } from '../../components/Artifacts';
import { ButtonLink, EmptyState, PageHeader } from '../../components/ui';
import { hrefOf } from '../../lib/nav';
import { dayText, totalText } from '../../lib/notebook';
import { Change, InviteLinks, Trend } from './NotebookParts';
import { NotebookView } from './NotebookView';

const LIVE_MS = 30_000, KPIS = 3;
const EXAMPLES = [
  "Har kuni soat 21:00 da Azizdan nechta kofe sotilganini va qancha tushum bo'lganini so'rab, yozib bor",
  'Xarajatlarni yozib boraman: nimaga, qancha. Oy oxirida jamini ayt',
  "Har dushanba ombordagi qoldiqni Dilnozadan so'ra",
];

const NEUTRAL = 'bg-slate-100 text-slate-600';
function status(n: NotebookSummary): { text: string; tone: string } {
  if (!n.active) return { text: "To'xtatilgan", tone: NEUTRAL };
  if (n.today) return n.today.done >= n.today.expected ? { text: 'Bugungisi yozildi', tone: 'bg-emerald-50 text-emerald-700' } : { text: `Bugun ${n.today.expected} kishidan ${n.today.done} tasi yozdi`, tone: 'bg-amber-50 text-amber-800' };
  return { text: n.lastDay ? `Oxirgisi ${dayText(n.lastDay)}` : "Hali yozuv yo'q", tone: NEUTRAL };
}

function NotebookTile({ n }: { n: NotebookSummary }) {
  const s = status(n);
  return (
    <a href={hrefOf('daftarlar', n.id)} className={`group block rounded-2xl border border-slate-200 bg-white p-5 no-underline shadow-sheet transition-colors hover:border-slate-300 ${n.active ? '' : 'opacity-70'}`}>
      <span className="flex flex-wrap items-start justify-between gap-2">
        <span className="min-w-0"><span className="block text-base font-bold tracking-tight text-slate-900">{n.name}</span><span className="mt-0.5 block text-xs text-slate-500">{n.people.map(p => p.name).join(', ')} · {n.when}</span></span>
        <span className={`shrink-0 rounded-lg px-2 py-1 text-xs font-semibold ${s.tone}`}>{s.text}</span>
      </span>
      {n.kpis.length > 0 && n.entries > 0 && (
        <span className="mt-3 block divide-y divide-slate-100">
          {n.kpis.slice(0, KPIS).map(k => (
            <span key={k.column.id} className="flex items-center justify-between gap-3 py-2.5">
              <span className="min-w-0"><span className="block truncate text-xs text-slate-500">{k.column.name}</span><span className="block text-xl font-extrabold tracking-tight text-slate-900">{totalText(k.column, k.value)}</span><Change k={k} /></span>
              <Trend k={k} />
            </span>
          ))}
        </span>
      )}
      <span className="mt-3 flex items-center justify-between gap-2 text-xs text-slate-500">
        <span>{n.entries} ta yozuv · oxirgi 30 kun hisobi{n.missing > 0 && <span className="font-semibold text-amber-800"> · {n.missing} ta yozuv yetishmayapti</span>}</span>
        <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
      </span>
    </a>
  );
}

const Examples = () => (
  <div className="rounded-2xl border border-slate-200 bg-white">
    <EmptyState icon={NotebookPen} title="Hali daftar yo'q">Palantir'ga oddiy gap bilan ayting. Masalan:</EmptyState>
    <ul className="mx-auto max-w-xl space-y-2 px-5 pb-8 text-sm text-slate-700">{EXAMPLES.map(x => <li key={x} className="rounded-xl bg-slate-50 px-4 py-3">«{x}»</li>)}</ul>
  </div>
);

function List({ notify }: { notify: Notify }) {
  const [data, setData] = useState<{ notebooks: NotebookSummary[]; drafts: NotebookCard[] } | null>(null), [error, setError] = useState('');
  const load = () => api.notebooks().then(v => { setData(v); setError(''); }).catch(e => setError((e as Error).message));
  const loadNow = useEffectEvent(load);
  useEffect(() => { void loadNow(); const t = setInterval(() => { if (!document.hidden) void loadNow(); }, LIVE_MS); return () => clearInterval(t); }, []);
  // «Ha» bosilgan karta ro'yxatdan ketadi, yangi daftar paydo bo'ladi; ochilmagan bo'lsa (sababi xabarda) — karta joyida qoladi
  const decided = (c: NotebookCard) => { setData(d => d && { ...d, drafts: d.drafts.map(x => (x.id === c.id ? c : x)) }); if (c.status !== 'pending') void load(); };
  const links = [...new Map((data?.notebooks ?? []).flatMap(n => n.links).map(l => [l.url, l])).values()];
  return (
    <div className="space-y-5">
      <PageHeader title="Daftarlar" description="O'z jadvallaringiz. Nimani yozib borishni Palantir'ga ayting — xodimdan Telegram'da o'zi so'raydi, yozadi va hisoblaydi.">
        <ButtonLink variant="primary" href={hrefOf('yordamchi', 'suhbat')}><MessageCircle className="h-4 w-4" aria-hidden="true" /> Yangi daftar ochish</ButtonLink>
      </PageHeader>
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      {!data && !error && <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-label="Yuklanmoqda" />}
      {data && (
        <>
          {data.drafts.length > 0 && (
            <section aria-label="Tasdig'ingizni kutyapti" className="space-y-3">
              <h2 className="text-sm font-bold text-slate-900">Tasdig'ingizni kutyapti</h2>
              {data.drafts.map(c => <NotebookCardView key={c.id} card={c} notify={notify} onChange={decided} />)}
            </section>
          )}
          <InviteLinks links={links} notify={notify} />
          {data.notebooks.length > 0 ? <div className="grid gap-4 lg:grid-cols-2">{data.notebooks.map(n => <NotebookTile key={n.id} n={n} />)}</div> : !data.drafts.length && <Examples />}
        </>
      )}
    </div>
  );
}

export function NotebooksArea({ tab, owner, notify }: { tab: string | null; owner: boolean; notify: Notify }) {
  return tab ? <NotebookView key={tab} id={tab} owner={owner} notify={notify} /> : <List notify={notify} />;
}
