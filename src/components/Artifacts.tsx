import { useState } from 'react';
import { Banknote, Cctv, Check, CheckCircle2, Copy, Download, Eye, FileText, Loader2, NotebookPen, RotateCcw, ScrollText, Send, Users, X } from 'lucide-react';
import type { Artifact, CameraShot, Doc, MoneyEntry, MoneyStatus, NotebookCard, Outbound, RuleDraft, RuleDraftStatus, Task } from '../types';
import { api } from '../data/api';
import { TEAM_NAME } from '../lib/crew';
import { copyText } from '../lib/clipboard';
import { download } from '../lib/download';
import { dueLabel } from '../lib/week';
import { useEventImage } from './Journal';
import { Markdown } from './Markdown';
import { Button } from './ui';

export type Notify = (text: string, error?: boolean) => void;

export const DOC_KINDS: Record<string, string> = {
  contract: 'Shartnoma', offer: 'Tijorat taklifi', invoice: 'Hisob-faktura', price_list: "Narxlar ro'yxati",
  letter: 'Xat', plan: 'Reja', report: 'Hisobot', other: 'Hujjat',
};

const fileName = (title: string, ext: string) => `${title.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60) || 'palantir'}.${ext}`;

/** Bitta amal: tugma bosilganda kutish belgisi, xato — bildirishnomada */
function useAction(notify: Notify) {
  const [busy, setBusy] = useState<string | null>(null);
  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key);
    try { await fn(); } catch (e) { notify((e as Error).message, true); } finally { setBusy(null); }
  };
  return [busy, run] as const;
}

export function DocCard({ doc, notify, compact = false }: { doc: Doc; notify: Notify; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [busy, run] = useAction(notify);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-blue-700"><FileText className="h-5 w-5" /></div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-bold">{doc.title}</div>
          <div className="text-xs text-slate-400">{DOC_KINDS[doc.kind] ?? 'Hujjat'} · Word (.docx)</div>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setOpen(o => !o)} aria-expanded={open}><Eye className="h-3.5 w-3.5" /> {open ? 'Yopish' : "Ko'rish"}</Button>
        <Button size="sm" variant="primary" disabled={!!busy} onClick={() => run('dl', async () => download(await api.documentFile(doc.id), fileName(doc.title, 'docx')))}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />} {compact ? '' : 'Yuklab olish'}
        </Button>
      </div>
      {open && <Markdown text={doc.markdown} className="mt-3 max-h-[480px] overflow-y-auto rounded-xl bg-slate-50 p-4 text-sm leading-relaxed" />}
    </div>
  );
}

const MONEY_STATE: Record<Exclude<MoneyStatus, 'draft'>, { text: string; tone: string }> = {
  running: { text: 'Yozilmoqda…', tone: 'text-slate-500' },
  done: { text: "DentaCRM'ga yozildi", tone: 'text-emerald-700' },
  cancelled: { text: 'Bekor qilingan', tone: 'text-slate-400' },
  failed: { text: 'Yozilmadi', tone: 'text-rose-600' },
  unknown: { text: "Yozilgan-yozilmagani noma'lum — DentaCRM'da tekshiring", tone: 'text-amber-700' },
  undone: { text: "Ortga qaytarildi (CRM'dan o'chirildi)", tone: 'text-slate-500' },
};

/** DentaCRM'ga pul yozuvi: tasdiqlanmaguncha hech narsa yozilmaydi */
export function MoneyCard({ entry, notify, onChange }: { entry: MoneyEntry; notify: Notify; onChange: (e: MoneyEntry) => void }) {
  const [busy, run] = useAction(notify);
  const act = (verb: 'confirm' | 'cancel' | 'undo') => run(verb, async () => onChange((await api.money(entry.id, verb)).entry));
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
      <div className="mb-2 flex items-center gap-2 text-sm font-bold text-slate-800"><Banknote className="h-4 w-4 text-emerald-600" /> {entry.title}</div>
      <ul className="space-y-0.5 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{entry.details.map(d => <li key={d}>{d}</li>)}</ul>
      {entry.note && <p className="mt-2 text-xs text-slate-500">{entry.note}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {entry.status === 'draft' ? (
          <>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => act('confirm')}>
              {busy === 'confirm' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Tasdiqlash
            </Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act('cancel')}><X className="h-3.5 w-3.5" /> Bekor qilish</Button>
            <span className="text-xs text-slate-400">Tasdiqlasangiz — DentaCRM'ga yoziladi. So'ramagan bo'lsangiz — bekor qiling</span>
          </>
        ) : (
          <>
            <span className={`text-xs font-bold ${MONEY_STATE[entry.status].tone}`}>{MONEY_STATE[entry.status].text}</span>
            {entry.canUndo && (
              <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => act('undo')}>
                {busy === 'undo' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Ortga qaytarish
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const RULE_STATE: Record<Exclude<RuleDraftStatus, 'pending'>, { text: string; tone: string }> = {
  approved: { text: "Yoqildi — xodim sahifasidagi «Topshiriqlar»da ko'rinadi", tone: 'text-emerald-700' },
  rejected: { text: 'Yoqilmadi', tone: 'text-slate-400' },
  expired: { text: 'Eskirgan — qoidani qaytadan ayting', tone: 'text-slate-400' },
  superseded: { text: 'Tuzatildi — yangi karta pastda', tone: 'text-slate-400' },
};

/** Egasining gapidan tuzilgan qoida: «Ha» bosilmaguncha ishlamaydi. Xodimga boradigan matn to'liq ko'rinadi */
export function RuleCard({ rule, notify, onChange }: { rule: RuleDraft; notify: Notify; onChange: (r: RuleDraft) => void }) {
  const [busy, run] = useAction(notify);
  const decide = (yes: boolean) => run(yes ? 'yes' : 'no', async () => {
    const r = await api.decideRule(rule.id, yes);
    onChange(r.rule);
    notify(r.text, !r.ok);
  });
  return (
    <section aria-label={`Qoida: ${rule.summary}`} className="rounded-2xl border border-slate-200 bg-white p-3.5">
      <div className="flex items-start gap-2 text-sm font-bold text-slate-800"><ScrollText className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" /><span>{rule.summary}</span></div>
      <dl className="mt-2 space-y-1 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">Kim</dt><dd>{TEAM_NAME[rule.member]}</dd></div>
        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">Qachon</dt><dd>{rule.when}</dd></div>
        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">Matni</dt><dd className="whitespace-pre-line">{rule.text}</dd></div>
        {rule.replaces && <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">O'rniga</dt><dd>{rule.replaces}</dd></div>}
      </dl>
      {rule.note && <p className="mt-2 whitespace-pre-line text-xs text-amber-700">{rule.note}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {rule.status === 'pending' ? (
          <>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => decide(true)}>
              {busy === 'yes' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Ha, yoqilsin
            </Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => decide(false)}><X className="h-3.5 w-3.5" /> Yo'q</Button>
            <span className="text-xs text-slate-400">Hali ishlamayapti. O'zgartirish uchun shu yerga yozing</span>
          </>
        ) : <span className={`text-xs font-bold ${RULE_STATE[rule.status].tone}`}>{RULE_STATE[rule.status].text}</span>}
      </div>
    </section>
  );
}

/** Egasining gapidan tuzilgan daftar: «Ha» bosilmaguncha ochilmaydi va hech kimdan hech narsa so'ralmaydi */
export function NotebookCardView({ card, notify, onChange }: { card: NotebookCard; notify: Notify; onChange: (c: NotebookCard) => void }) {
  const [busy, run] = useAction(notify);
  const decide = (yes: boolean) => run(yes ? 'yes' : 'no', async () => {
    const r = await api.decideNotebook(card.id, yes);
    onChange(r.card);
    notify(r.text, !r.ok);
  });
  const copy = (url: string) => run(url, async () => { await copyText(url); notify('Havola nusxalandi — xodimga yuboring'); });
  const done: Record<Exclude<RuleDraftStatus, 'pending'>, { text: string; tone: string }> = {
    approved: { text: `${card.replaces ? "O'zgartirildi" : 'Ochildi'} — hisobi «Daftarlar» sahifasida`, tone: 'text-emerald-700' },
    rejected: { text: card.replaces ? "O'zgartirilmadi" : 'Ochilmadi', tone: 'text-slate-400' },
    expired: { text: 'Eskirgan — daftarni qaytadan ayting', tone: 'text-slate-400' },
    superseded: { text: 'Tuzatildi — yangi karta pastda', tone: 'text-slate-400' },
  };
  return (
    <section aria-label={`Daftar: ${card.name}`} className="rounded-2xl border border-slate-200 bg-white p-3.5">
      <div className="flex items-start gap-2 text-sm font-bold text-slate-800"><NotebookPen className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden="true" /><span>{card.name}{card.purpose && <span className="block font-normal text-slate-500">{card.purpose}</span>}</span></div>
      <dl className="mt-2 space-y-1.5 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">
        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">Nima</dt><dd><ol className="list-inside list-decimal space-y-0.5">{card.columns.map(c => <li key={c}>{c}</li>)}</ol></dd></div>
        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">Kim</dt><dd>{card.who.join(', ')}</dd></div>
        <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">Qachon</dt><dd>{card.when}</dd></div>
        {card.replaces && <div className="flex gap-2"><dt className="w-16 shrink-0 text-slate-400">O'rniga</dt><dd>{card.replaces}</dd></div>}
      </dl>
      {card.note && <p className="mt-2 whitespace-pre-line text-xs text-amber-700">{card.note}</p>}
      {card.status === 'approved' && !!card.links?.length && (
        <div className="mt-3 text-xs text-slate-500">
          <p>Telegram'ga hali ulanmagan — havolani o'ziga yuboring, «Start»ni bosgach savollar boradi:</p>
          <div className="mt-2 flex flex-wrap gap-2">{card.links.map(l => <Button key={l.url} size="sm" disabled={!!busy} onClick={() => copy(l.url)}><Copy className="h-3.5 w-3.5" aria-hidden="true" /> {l.name}</Button>)}</div>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {card.status === 'pending' ? (
          <>
            <Button size="sm" variant="primary" disabled={!!busy} onClick={() => decide(true)}>
              {busy === 'yes' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} {card.replaces ? "Ha, o'zgarsin" : 'Ha, ochilsin'}
            </Button>
            <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => decide(false)}><X className="h-3.5 w-3.5" /> Yo'q</Button>
            <span className="text-xs text-slate-400">{card.replaces ? "Hali o'zgarmagan" : 'Hali ochilmagan'}. Tuzatish uchun Palantir'ga ayting</span>
          </>
        ) : <span className={`text-xs font-bold ${done[card.status].tone}`}>{done[card.status].text}</span>}
      </div>
    </section>
  );
}

export function FollowupCard({ outbound, notify, onChange }: { outbound: Outbound; notify: Notify; onChange: (o: Outbound) => void }) {
  const [busy, run] = useAction(notify);
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-3.5">
      <div className="mb-2 flex items-center gap-2 text-xs font-bold text-slate-500">
        <Send className="h-3.5 w-3.5" /> Mijozlarga xabar · {outbound.leadIds.length} kishi
        {outbound.reachable < outbound.leadIds.length && <span className="font-medium text-slate-400">({outbound.reachable} tasiga Telegram orqali boradi)</span>}
      </div>
      <p className="whitespace-pre-line rounded-xl bg-slate-50 p-3 text-sm text-slate-800">{outbound.text}</p>
      {outbound.status === 'draft' && outbound.note && <p className="mt-2 text-xs text-slate-500">Palantir o'zi yubormadi: {outbound.note}.</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {outbound.status === 'sent' ? <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700"><CheckCircle2 className="h-4 w-4" /> Yuborildi: {outbound.sentCount} ta</span>
          : outbound.status === 'cancelled' ? <span className="text-xs font-bold text-slate-400">Bekor qilingan</span>
            : (
              <>
                {outbound.reachable > 0 && (
                  <Button size="sm" variant="primary" disabled={!!busy} onClick={() => run('send', async () => {
                    const r = await api.sendFollowup(outbound.id);
                    onChange(r.followup);
                    notify(r.failed ? `Yuborildi: ${r.sent}, yetmadi: ${r.failed}` : `Yuborildi: ${r.sent} ta`, r.failed > 0);
                  })}>
                    {busy === 'send' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Yuborish ({outbound.reachable})
                  </Button>
                )}
                <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => run('cancel', async () => onChange((await api.cancelFollowup(outbound.id)).followup))}>
                  <X className="h-3.5 w-3.5" /> Bekor qilish
                </Button>
                {outbound.reachable === 0 && <span className="text-xs text-slate-400">Bu mijozlar botga yozmagan — qo'ng'iroq qiling yoki matnni nusxalab yuboring.</span>}
              </>
            )}
      </div>
    </div>
  );
}

export function TaskChip({ task, notify, onChange, now }: { task: Task; notify: Notify; onChange: (t: Task) => void; now: Date }) {
  const [busy, run] = useAction(notify);
  const done = task.status === 'done';
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5">
      <button
        type="button"
        aria-label={done ? 'Qayta ochish' : 'Bajarildi'}
        disabled={!!busy || task.status === 'cancelled'}
        onClick={() => run('t', async () => onChange((await api.updateTask(task.id, { status: done ? 'open' : 'done' })).task))}
        className={`relative flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 before:absolute before:-inset-2.5 before:content-[''] transition ${done ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 hover:border-brand-500'}`}
      >
        {done && <Check className="h-3.5 w-3.5" />}
      </button>
      <div className="min-w-0 flex-1">
        <div className={`truncate text-sm font-semibold ${done ? 'text-slate-400 line-through' : ''}`}>{task.title}</div>
        <div className="text-xs text-slate-400">{task.status === 'cancelled' ? 'Bekor qilingan' : task.dueAt ? `⏰ ${dueLabel('uz', task.dueAt, now)}` : 'Muddatsiz'}</div>
      </div>
    </div>
  );
}

/** Kamera kadri: yordamchi egasi so'raganda kameraga qaradi — rasm, odamlar soni va savolga javob */
export function ShotCard({ shot }: { shot: CameraShot }) {
  const { src, lost } = useEventImage(shot.eventId);
  const time = new Date(shot.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', hour12: false });
  return (
    <figure className="max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white">
      {src
        ? <img src={src} alt={`«${shot.cameraName}» kamerasi kadri, ${time}`} className="aspect-video w-full bg-slate-900 object-contain" />
        : !lost && <div className="aspect-video w-full animate-pulse bg-slate-100" aria-hidden="true" />}
      <figcaption className="space-y-1.5 p-3.5">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Cctv className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          <span className="truncate">{shot.cameraName}</span>
          <span className="ml-auto text-xs font-normal tabular-nums text-slate-400">{time}</span>
        </div>
        {shot.people !== null && (
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <Users className="h-3.5 w-3.5" aria-hidden="true" />{shot.people ? `Hozir ${shot.people} kishi ko'rinyapti` : "Hozir hech kim ko'rinmayapti"}
          </div>
        )}
        {shot.answer && <p className="text-sm leading-relaxed text-slate-700">{shot.answer}</p>}
        {shot.problem && <p className="text-xs text-amber-700">{shot.problem}</p>}
        {lost && shot.eventId && <p className="text-xs text-slate-400">Kadr o'chirilgan — eski kadrlar bir necha kundan keyin o'chadi.</p>}
      </figcaption>
    </figure>
  );
}

/** Suhbatdagi narsa */
export function ArtifactView({ a, notify, onChange, now }: {
  a: Artifact; notify: Notify; onChange: (a: Artifact) => void; now: Date;
}) {
  switch (a.type) {
    case 'document': return <DocCard doc={a.doc} notify={notify} />;
    case 'outbound': return <FollowupCard outbound={a.outbound} notify={notify} onChange={o => onChange({ type: 'outbound', outbound: o })} />;
    case 'money': return <MoneyCard entry={a.entry} notify={notify} onChange={e => onChange({ type: 'money', entry: e })} />;
    case 'task': return <TaskChip task={a.task} notify={notify} now={now} onChange={t => onChange({ type: 'task', task: t })} />;
    case 'camera': return <ShotCard shot={a.shot} />;
    case 'rule': return <RuleCard rule={a.rule} notify={notify} onChange={r => onChange({ type: 'rule', rule: r })} />;
    case 'notebook': return <NotebookCardView card={a.card} notify={notify} onChange={c => onChange({ type: 'notebook', card: c })} />;
    // Eski yozuvlardagi olib tashlangan turlar (post) — ko'rsatilmaydi
    default: return null;
  }
}
