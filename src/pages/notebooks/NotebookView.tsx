/**
 * Bitta daftar: davr, ko'rsatkichlar (bosilsa — grafikda), yozilmagan kunlar, kesimlar va yozuvlar. Hamma son serverda hisoblanadi
 * (server/notebook/view.ts) — Telegram'da Palantir aytadigan son bilan bir xil.
 */
import { useEffect, useEffectEvent, useState } from 'react';
import { ArrowLeft, Loader2, MessageCircle, Pause, Play, Search, Trash2 } from 'lucide-react';
import type { NotebookDetail } from '../../types';
import { api } from '../../data/api';
import type { Notify } from '../../components/Artifacts';
import { Button, ButtonLink, Card, PageHeader, controlClass } from '../../components/ui';
import { hrefOf } from '../../lib/nav';
import { addDays, iso } from '../../lib/week';
import { NoteChart } from './NoteChart';
import { Gaps, InviteLinks, KpiTile, Slice } from './NotebookParts';
import { ChangesCard, RowsCard, type RowDraft } from './NoteRows';

const PRESETS = [{ days: 7, label: '7 kun' }, { days: 30, label: '30 kun' }, { days: 90, label: '90 kun' }, { days: 365, label: 'Yil' }] as const;
const DEFAULT_DAYS = 30, LIVE_MS = 30_000;
const BUCKET: Record<NotebookDetail['bucket'], string> = { day: 'Kunma-kun', week: 'Haftama-hafta', month: 'Oyma-oy' };

interface Filter { /** Tayyor davr; null — sanalar qo'lda tanlangan */ preset: number | null; from: string; to: string; person: string; search: string }
const lastDays = (days: number, now = new Date()): Pick<Filter, 'from' | 'to'> => ({ from: iso(addDays(now, 1 - days)), to: iso(now) });

function FilterBar({ d, f, onChange }: { d: NotebookDetail; f: Filter; onChange: (p: Partial<Filter>) => void }) {
  const [typed, setTyped] = useState(f.search), searchable = d.notebook.columns.some(c => c.type === 'text' || c.type === 'choice');
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Saralash">
      <div role="group" aria-label="Davr" className="flex rounded-xl bg-slate-200/70 p-1">
        {PRESETS.map(p => (
          <button key={p.days} type="button" aria-pressed={f.preset === p.days} onClick={() => onChange({ preset: p.days, ...lastDays(p.days) })}
            className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors ${f.preset === p.days ? 'bg-white text-slate-900 shadow-sheet' : 'text-slate-600 hover:text-slate-900'}`}>{p.label}</button>
        ))}
      </div>
      <input type="date" aria-label="Boshlanishi" value={f.from} max={f.to} onChange={e => { if (e.target.value) onChange({ preset: null, from: e.target.value }); }} className={controlClass} />
      <span className="text-slate-400" aria-hidden="true">—</span>
      <input type="date" aria-label="Oxiri" value={f.to} min={f.from} max={d.today} onChange={e => { if (e.target.value) onChange({ preset: null, to: e.target.value }); }} className={controlClass} />
      {d.writers.length > 1 && (
        <select aria-label="Kim yozgan" value={f.person} onChange={e => onChange({ person: e.target.value })} className={controlClass}>
          <option value="">Hamma</option>
          {d.writers.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}
        </select>
      )}
      {searchable && (
        <form className="relative" onSubmit={e => { e.preventDefault(); onChange({ search: typed.trim() }); }}>
          <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" aria-hidden="true" />
          <input type="search" aria-label="Yozuvlardan qidirish" placeholder="Mijoz, mahsulot…" value={typed} maxLength={60}
            onChange={e => { setTyped(e.target.value); if (!e.target.value) onChange({ search: '' }); }} className={`${controlClass} w-48 pl-9`} />
        </form>
      )}
    </div>
  );
}

function Head({ d, owner, notify, onChange }: { d: NotebookDetail; owner: boolean; notify: Notify; onChange: () => void }) {
  const n = d.notebook, fail = (e: unknown) => notify((e as Error).message, true);
  const toggle = () => { api.switchNotebook(n.id, !n.active).then(() => { notify(n.active ? "To'xtatildi — endi hech kimdan so'ralmaydi" : "Yoqildi — vaqti kelganda so'rayman"); onChange(); }).catch(fail); };
  const remove = () => {
    if (!window.confirm(`«${n.name}» daftari va undagi ${n.entries} ta yozuv butunlay o'chadi. Qaytarib bo'lmaydi. O'chirilsinmi?`)) return;
    api.deleteNotebook(n.id).then(() => { notify("Daftar o'chirildi"); window.location.hash = hrefOf('daftarlar'); }).catch(fail);
  };
  return (
    <PageHeader title={n.name} description={<>{n.purpose && <p>{n.purpose}</p>}<p>{n.people.map(p => p.name).join(', ') || "To'ldiruvchi yo'q"} · {n.when}{n.active ? '' : " · to'xtatilgan"}</p></>}>
      <ButtonLink size="sm" href={hrefOf('yordamchi', 'suhbat')} title="Ustun, vaqt yoki odamni o'zgartirish — Palantir'ga ayting"><MessageCircle className="h-3.5 w-3.5" aria-hidden="true" /> O'zgartirish</ButtonLink>
      <Button size="sm" onClick={toggle}>{n.active ? <><Pause className="h-3.5 w-3.5" aria-hidden="true" /> To'xtatish</> : <><Play className="h-3.5 w-3.5" aria-hidden="true" /> Yoqish</>}</Button>
      {owner && <Button size="sm" variant="danger" onClick={remove}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> O'chirish</Button>}
    </PageHeader>
  );
}

const Back = () => <a href={hrefOf('daftarlar')} className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-500 hover:text-slate-900"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> Hamma daftarlar</a>;

export function NotebookView({ id, owner, notify }: { id: string; owner: boolean; notify: Notify }) {
  const [filter, setFilter] = useState<Filter>(() => ({ preset: DEFAULT_DAYS, ...lastDays(DEFAULT_DAYS), person: '', search: '' }));
  const [d, setD] = useState<NotebookDetail | null>(null), [error, setError] = useState(''), [loading, setLoading] = useState(true), [tick, setTick] = useState(0);
  const [column, setColumn] = useState<string | null>(null), [form, setForm] = useState<RowDraft | null>(null);

  // Panel yarim tundan oshib ochiq tursa ham «7 kun» — bugungacha
  const get = () => api.notebook(id, { person: filter.person, search: filter.search, ...(filter.preset ? lastDays(filter.preset) : { from: filter.from, to: filter.to }) });
  const getNow = useEffectEvent(get);
  useEffect(() => {
    let stale = false;
    const load = (quiet: boolean) => getNow().then(v => { if (!stale) { setD(v); setError(''); } }).catch(e => { if (!stale && !quiet) setError((e as Error).message); }).finally(() => { if (!stale) setLoading(false); });
    void load(false);
    const t = setInterval(() => { if (!document.hidden) void load(true); }, LIVE_MS);
    return () => { stale = true; clearInterval(t); };
  }, [id, filter, tick]);
  const refresh = () => setTick(t => t + 1);
  const change = (p: Partial<Filter>) => { setLoading(true); setFilter(f => ({ ...f, ...p })); };

  if (!d) return <div className="space-y-4"><Back />{error ? <p role="alert" className="text-sm text-rose-700">{error}</p> : <Loader2 className="h-6 w-6 animate-spin text-slate-400" aria-label="Yuklanmoqda" />}</div>;
  const k = d.kpis.find(x => x.column.id === column) ?? d.kpis[0] ?? null, since = d.previous?.since ?? null;
  return (
    <div className="space-y-5">
      <Back />
      <Head d={d} owner={owner} notify={notify} onChange={refresh} />
      <FilterBar d={d} f={filter} onChange={change} />
      {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
      <div className={`space-y-5 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
        <InviteLinks links={d.notebook.links} notify={notify} />
        {k && <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{d.kpis.map(x => <KpiTile key={x.column.id} k={x} active={x === k} since={since} onClick={() => setColumn(x.column.id)} />)}</div>}
        <Gaps list={d.missing} writable={d.notebook.active} onWrite={g => setForm({ row: null, day: g.day, personId: g.personId })} />
        {k && d.total > 0 && <Card title={k.column.name} description={BUCKET[d.bucket]}><NoteChart column={k.column} points={d.points} values={k.series} bucket={d.bucket} /></Card>}
        {k && d.groups.length > 0 && <div className="grid gap-5 lg:grid-cols-2">{d.groups.map(g => <Slice key={g.by} g={g} k={k} />)}</div>}
        <RowsCard d={d} notify={notify} form={form} onForm={setForm} onDone={refresh} />
        <ChangesCard d={d} />
      </div>
    </div>
  );
}
