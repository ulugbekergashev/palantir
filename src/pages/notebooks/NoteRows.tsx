/**
 * Daftar yozuvlari: jadval (grafikdagi har son shu yerda bor), panelda qo'shish, tuzatish, o'chirish va o'zgarishlar tarixi.
 */
import { useState } from 'react';
import { Check, History, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { NotebookDetail, NoteColumn, NoteRow, NoteValue } from '../../types';
import { api } from '../../data/api';
import type { Notify } from '../../components/Artifacts';
import { Button, Card, EmptyState, Field, IconButton, TextInput, inputClass } from '../../components/ui';
import { dayText, numberText, unitOf, valueText } from '../../lib/notebook';
import { localDay } from '../../lib/week';

const PAGE = 30;
const VIA: Record<NoteRow['via'], string> = { telegram: 'Telegram', chat: 'Palantir orqali', panel: 'panelda', import: 'fayldan' };
const pad = (n: number): string => String(n).padStart(2, '0');
const stampText = (at: string): string => { const d = new Date(at); return `${dayText(localDay(at))} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

/** Ochiq yozuv shakli: row yo'q — yangi yozuv */
export interface RowDraft { row: NoteRow | null; day: string; personId: string }

/** Maydondagi yozuv: son — «1 200 000» (server «1,2 mln» ni ham tushunadi) */
const editText = (c: NoteColumn, v: NoteValue | undefined): string => {
  if (v === null || v === undefined) return '';
  if (c.type === 'yesno') return v ? 'ha' : "yo'q";
  return typeof v === 'number' ? numberText(v).replace('−', '-') : v;
};

function ValueField({ c, value, onChange }: { c: NoteColumn; value: string; onChange: (v: string) => void }) {
  const unit = unitOf(c), options = c.type === 'choice' ? c.options : c.type === 'yesno' ? ['ha', "yo'q"] : null;
  return (
    <Field label={unit ? `${c.name}, ${unit}` : c.name}>
      {options ? (
        <select value={value} onChange={e => onChange(e.target.value)} className={inputClass}>
          <option value="">—</option>
          {options.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
      ) : <TextInput value={value} onChange={e => onChange(e.target.value)} inputMode={c.type === 'text' ? undefined : 'decimal'} maxLength={400} />}
    </Field>
  );
}

/** Yangi yozuv yoki bittasini tuzatish. Faqat o'zgargan kataklar yuboriladi: boshqasi shu orada o'zgargan bo'lsa, ustiga yozilmaydi */
function RowForm({ d, draft, notify, onDone, onClose }: { d: NotebookDetail; draft: RowDraft; notify: Notify; onDone: () => void; onClose: () => void }) {
  const { columns, id } = d.notebook, { row } = draft;
  const [was] = useState(() => Object.fromEntries(columns.map(c => [c.id, editText(c, row?.values[c.id])])));
  const [day, setDay] = useState(draft.day), [person, setPerson] = useState(draft.personId), [values, setValues] = useState(was), [busy, setBusy] = useState(false);
  const save = async () => {
    const changed = Object.fromEntries(Object.entries(values).filter(([k, v]) => v.trim() !== was[k]).map(([k, v]) => [k, v.trim() || null]));
    setBusy(true);
    try {
      if (row) await api.editNoteRow(id, row.id, { values: changed, ...(day === row.day ? {} : { day }) });
      else await api.addNoteRow(id, { day, personId: person, values: changed });
      notify(row ? 'Tuzatildi' : 'Yozildi');
      onDone();
    } catch (e) { notify((e as Error).message, true); } finally { setBusy(false); }
  };
  return (
    <form aria-label={row ? 'Yozuvni tuzatish' : "Yozuv qo'shish"} className="mb-4 rounded-2xl border border-slate-200 bg-slate-50 p-4" onSubmit={e => { e.preventDefault(); void save(); }}>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Kun"><input type="date" value={day} max={d.today} required onChange={e => setDay(e.target.value)} className={inputClass} /></Field>
        {row ? (
          <div><span className="mb-1 block text-xs font-semibold text-slate-600">Kim</span><p className="flex h-10 items-center text-sm font-semibold text-slate-800">{row.by}</p></div>
        ) : (
          <Field label="Kim">
            <select value={person} onChange={e => setPerson(e.target.value)} className={inputClass}>{d.writers.map(w => <option key={w.id} value={w.id}>{w.name}</option>)}</select>
          </Field>
        )}
        {columns.map(c => <ValueField key={c.id} c={c} value={values[c.id] ?? ''} onChange={v => setValues(x => ({ ...x, [c.id]: v }))} />)}
      </div>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" disabled={busy}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Check className="h-3.5 w-3.5" aria-hidden="true" />} Saqlash</Button>
        <Button size="sm" variant="ghost" onClick={onClose}><X className="h-3.5 w-3.5" aria-hidden="true" /> Bekor</Button>
      </div>
    </form>
  );
}

const numeric = (c: NoteColumn): boolean => c.type === 'number' || c.type === 'money';

function RowLine({ r, columns, onEdit, onRemove }: { r: NoteRow; columns: NoteColumn[]; onEdit: () => void; onRemove: () => void }) {
  return (
    <tr className="align-top">
      <td className="whitespace-nowrap py-2.5 pr-4 font-semibold text-slate-800">{dayText(r.day)}</td>
      <td className="whitespace-nowrap py-2.5 pr-4 text-slate-600">{r.by}<span className="block text-xs text-slate-400">{VIA[r.via]}{r.edited ? ' · tuzatilgan' : ''}</span></td>
      {columns.map(c => <td key={c.id} className={`max-w-72 py-2.5 pr-4 text-slate-800 ${numeric(c) ? 'whitespace-nowrap text-right tabular-nums' : 'whitespace-pre-line break-words'}`}>{valueText(c, r.values[c.id])}</td>)}
      <td className="whitespace-nowrap py-1.5 text-right">
        <IconButton label={`Tuzatish: ${dayText(r.day)}, ${r.by}`} className="mr-1.5" onClick={onEdit}><Pencil className="h-3.5 w-3.5" aria-hidden="true" /></IconButton>
        <IconButton label={`O'chirish: ${dayText(r.day)}, ${r.by}`} onClick={onRemove}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" /></IconButton>
      </td>
    </tr>
  );
}

export function RowsCard({ d, notify, form, onForm, onDone }: { d: NotebookDetail; notify: Notify; form: RowDraft | null; onForm: (f: RowDraft | null) => void; onDone: () => void }) {
  const [shown, setShown] = useState(PAGE), { columns, id, active } = d.notebook, list = d.rows.slice(0, shown);
  const remove = (r: NoteRow) => {
    if (!window.confirm(`${dayText(r.day)}, ${r.by}: yozuv o'chirilsinmi?`)) return;
    api.deleteNoteRow(id, r.id).then(() => { notify("O'chirildi"); onDone(); }).catch(e => notify((e as Error).message, true));
  };
  return (
    <Card title="Yozuvlar" description={d.total ? `${d.total} ta yozuv${d.total > d.rows.length ? `, oxirgi ${d.rows.length} tasi ko'rinyapti` : ''}` : undefined}
      action={active ? <Button size="sm" onClick={() => onForm({ row: null, day: d.today, personId: d.writers[0].id })}><Plus className="h-3.5 w-3.5" aria-hidden="true" /> Yozuv qo'shish</Button> : undefined}>
      {form && <RowForm key={form.row?.id ?? `${form.day}|${form.personId}`} d={d} draft={form} notify={notify} onDone={() => { onForm(null); onDone(); }} onClose={() => onForm(null)} />}
      {!list.length ? <EmptyState compact icon={History} title="Bu davrda yozuv yo'q">Xodim Telegram'da javob bersa yoki Palantir'ga aytsangiz, shu yerda ko'rinadi.</EmptyState> : (
        <div className="-mx-5 overflow-x-auto px-5 sm:-mx-6 sm:px-6">
          <table className="w-full min-w-max text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                <th scope="col" className="py-2 pr-4 font-semibold">Kun</th>
                <th scope="col" className="py-2 pr-4 font-semibold">Kim</th>
                {columns.map(c => <th key={c.id} scope="col" className={`py-2 pr-4 font-semibold ${numeric(c) ? 'text-right' : ''}`}>{c.name}</th>)}
                <th scope="col"><span className="sr-only">Amallar</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {list.map(r => <RowLine key={r.id} r={r} columns={columns} onEdit={() => onForm({ row: r, day: r.day, personId: r.personId })} onRemove={() => remove(r)} />)}
            </tbody>
          </table>
        </div>
      )}
      {d.rows.length > shown && <Button size="sm" variant="ghost" className="mt-3" onClick={() => setShown(s => s + PAGE)}>Yana {Math.min(PAGE, d.rows.length - shown)} ta</Button>}
    </Card>
  );
}

/** Kim, qachon, nimani o'zgartirdi — son «o'zi» o'zgarib qolmagani ko'rinsin */
export function ChangesCard({ d }: { d: NotebookDetail }) {
  if (!d.changes.length) return null;
  const columns = d.notebook.columns;
  const what = (c: NotebookDetail['changes'][number]): string => {
    if (c.action === 'delete') return `o'chirdi: ${columns.filter(x => c.before?.[x.id] != null).map(x => `${x.name} ${valueText(x, c.before![x.id])}`).join(', ') || "bo'sh yozuv"}`;
    const diff = columns.filter(x => (c.before?.[x.id] ?? null) !== (c.after?.[x.id] ?? null)).map(x => `${x.name}: ${valueText(x, c.before?.[x.id])} → ${valueText(x, c.after?.[x.id])}`);
    return diff.join(', ') || 'kunini almashtirdi';
  };
  return (
    <details className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sheet">
      <summary className="cursor-pointer text-sm font-bold text-slate-900">O'zgarishlar tarixi ({d.changes.length})</summary>
      <ul className="mt-3 divide-y divide-slate-100 text-sm">
        {d.changes.map((c, i) => (
          <li key={`${c.rowId}-${c.at}-${i}`} className="flex flex-wrap gap-x-3 gap-y-0.5 py-2">
            <span className="text-slate-400">{stampText(c.at)}</span><span className="font-semibold text-slate-800">{c.by}</span>
            <span className="min-w-0 text-slate-600">{dayText(c.day)} yozuvi — {what(c)}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
