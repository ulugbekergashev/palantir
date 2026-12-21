/** Daftar sahifalarining bo'laklari: ko'rsatkich kartasi, yozilmagan kunlar, kesim va Telegram havolalari. */
import { useState } from 'react';
import { ArrowDownRight, ArrowUpRight, CircleAlert, Copy } from 'lucide-react';
import type { NotebookDetail, NotebookSummary, NoteGap, NoteKpi } from '../../types';
import type { Notify } from '../../components/Artifacts';
import { Button, Card } from '../../components/ui';
import { copyText } from '../../lib/clipboard';
import { dayText, totalText } from '../../lib/notebook';
import { Sparkline } from '../dashboard/Charts';
import { NOTE_COLOR } from './NoteChart';

const TOP = 8, GAPS = 6;

/** Kichik chiziq uchun: qoldiq — yozilmagan kun oldingisicha, yig'indi — nol */
const trendOf = (k: NoteKpi): number[] => k.series.reduce<number[]>((out, v) => [...out, v ?? (k.column.total === 'sum' ? 0 : out.at(-1) ?? 0)], []);
export const Trend = ({ k }: { k: NoteKpi }) => <Sparkline values={trendOf(k)} color={NOTE_COLOR} className="shrink-0" />;

/** O'zgarish: yaxshi yoki yomonligini dastur bilmaydi (xarajat ham, savdo ham bo'lishi mumkin) — rangsiz */
export function Change({ k, since = null }: { k: NoteKpi; since?: string | null }) {
  if (k.prev === null || k.value === null) return <span className="text-xs text-slate-500">{since ? "Oldingi davr to'liq emas" : "Solishtirishga oldingi yozuv yo'q"}</span>;
  if (k.column.total === 'last' || !k.prev) return <span className="text-xs text-slate-500">oldin: {totalText(k.column, k.prev)}</span>;
  const pct = Math.round(((k.value - k.prev) / Math.abs(k.prev)) * 100), Icon = pct >= 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
      <span className="inline-flex items-center gap-0.5 rounded-md bg-slate-100 px-1.5 py-0.5 font-bold text-slate-700">{pct !== 0 && <Icon className="h-3.5 w-3.5" role="img" aria-label={pct > 0 ? "ko'paydi" : 'kamaydi'} />}{Math.abs(pct)}%</span>
      oldin {totalText(k.column, k.prev)}
    </span>
  );
}

const CAPTION: Record<NoteKpi['column']['total'], string> = { sum: 'jami', last: 'oxirgi holat', avg: "o'rtacha", none: '' };

/** Bosilsa — grafik va kesimlar shu ko'rsatkichga o'tadi */
export function KpiTile({ k, active, since, onClick }: { k: NoteKpi; active: boolean; since: string | null; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={active} onClick={onClick} className={`rounded-2xl border bg-white p-4 text-left shadow-sheet transition-colors ${active ? 'border-brand-600' : 'border-slate-200 hover:border-slate-300'}`}>
      <span className="flex items-baseline justify-between gap-2 text-sm"><span className="min-w-0 truncate font-semibold text-slate-600">{k.column.name}</span><span className="shrink-0 text-xs text-slate-400">{CAPTION[k.column.total]}</span></span>
      <span className="mt-2.5 flex items-end justify-between gap-3">
        <span className="min-w-0 break-words text-2xl font-extrabold leading-tight tracking-tight text-slate-900">{totalText(k.column, k.value)}</span>
        <Trend k={k} />
      </span>
      <span className="mt-2 block"><Change k={k} since={since} /></span>
      {k.by.length > 0 && <span className="mt-2 block border-t border-slate-100 pt-2 text-xs leading-relaxed text-slate-600">{k.by.map(b => `${b.name}: ${totalText(k.column, b.value)}`).join(' · ')}</span>}
      {k.column.total === 'last' && k.day && !k.by.length && <span className="mt-1 block text-xs text-slate-400">{dayText(k.day)} holati</span>}
    </button>
  );
}

/** Yozilmagan kunlar: jami shu kunlarsiz — yashirilmaydi; bosilsa o'sha kunga yozuv ochiladi */
export function Gaps({ list, writable, onWrite }: { list: NoteGap[]; writable: boolean; onWrite: (g: NoteGap) => void }) {
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  const latest = [...list].reverse(), shown = all ? latest : latest.slice(0, GAPS);
  return (
    <section aria-label="Yozilmagan kunlar" className="rounded-2xl border border-amber-200 bg-amber-50 p-4">
      <p className="flex items-start gap-2 text-sm font-semibold text-amber-900"><CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /> {list.length} ta yozuv yetishmayapti — hisob shu kunlarsiz chiqqan</p>
      <ul className="mt-3 flex flex-wrap gap-2">
        {shown.map(g => (
          <li key={`${g.day}|${g.personId}`}>
            <button type="button" disabled={!writable} onClick={() => onWrite(g)} title={writable ? "Shu kunni yozib qo'yish" : undefined} className="min-h-9 rounded-lg border border-amber-200 px-2.5 py-1 text-xs text-amber-900 enabled:hover:border-amber-400">{dayText(g.day)} · {g.name}</button>
          </li>
        ))}
        {latest.length > GAPS && <li><button type="button" onClick={() => setAll(v => !v)} className="min-h-9 rounded-lg px-2.5 py-1 text-xs font-semibold text-amber-800 hover:underline">{all ? 'Kamroq' : `Yana ${latest.length - GAPS} ta`}</button></li>}
      </ul>
    </section>
  );
}

/** Kesim: kim yoki nima bo'yicha — tanlangan ko'rsatkichning ulushlari */
export function Slice({ g, k }: { g: NotebookDetail['groups'][number]; k: NoteKpi }) {
  const of = (r: typeof g.rows[number]) => r.values[k.column.id] ?? null;
  const rows = [...g.rows].sort((a, b) => (of(b) ?? -Infinity) - (of(a) ?? -Infinity)), max = Math.max(...rows.map(r => Math.abs(of(r) ?? 0))) || 1;
  const [all, setAll] = useState(false), shown = all ? rows : rows.slice(0, TOP);
  return (
    <Card title={g.name} description={k.column.name}>
      <ul className="space-y-3">
        {shown.map(r => (
          <li key={r.key}>
            <p className="flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 truncate text-slate-700">{r.key}</span><span className="shrink-0 font-bold tabular-nums text-slate-900">{totalText(k.column, of(r))}</span></p>
            <div className="mt-1.5 h-2" aria-hidden="true"><div className="h-2 rounded-r" style={{ width: `${(Math.abs(of(r) ?? 0) / max) * 100}%`, background: NOTE_COLOR }} /></div>
          </li>
        ))}
      </ul>
      {rows.length > TOP && <Button size="sm" variant="ghost" className="mt-3" onClick={() => setAll(v => !v)}>{all ? 'Kamroq' : `Yana ${rows.length - TOP} ta`}</Button>}
    </Card>
  );
}

export function InviteLinks({ links, notify }: { links: NotebookSummary['links']; notify: Notify }) {
  if (!links.length) return null;
  const copy = (url: string) => copyText(url).then(() => notify('Havola nusxalandi — xodimga yuboring')).catch(() => notify(url));
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-600">
      <p>Telegram'ga hali ulanmagan — savol bormaydi. Havolani o'ziga yuboring, «Start»ni bosgach savollar boradi:</p>
      <div className="mt-2.5 flex flex-wrap gap-2">{links.map(l => <Button key={l.url} size="sm" onClick={() => void copy(l.url)}><Copy className="h-3.5 w-3.5" aria-hidden="true" /> {l.name}</Button>)}</div>
    </div>
  );
}
