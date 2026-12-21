/**
 * Daftar grafigi: bitta ustun, vaqt bo'yicha. Yig'iladigan son — ustunchalar, qoldiq va o'rtacha — chiziq.
 * Yozilmagan kun nol bo'lib chizilmaydi: ustuncha yo'q, o'rnida bo'sh halqa — «sotuv bo'lmagan» bilan adashmasin.
 */
import { useEffect, useRef, useState } from 'react';
import type { NotebookDetail, NoteColumn } from '../../types';
import { shortNumber, totalText } from '../../lib/notebook';
import { dayLong, fromIso, weekRange } from '../../lib/week';

/** Panel sirti uchun tanlangan pog'ona (dataviz validatori: qorong'i #111319 da o'tadi) */
export const NOTE_COLOR = '#d97a1a';
const GRID = '#232733', TEXT = '#8a909c', SURFACE = '#111319';
const BAR_MAX = 24, ROUND = 4, LABEL_GAP = 52;

type Bucket = NotebookDetail['bucket'];
const MONTHS = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];
export const pointLabel = (key: string, bucket: Bucket): string => (bucket === 'month' ? `${MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : bucket === 'week' ? weekRange('uz', fromIso(key)) : dayLong('uz', fromIso(key)));
const tickLabel = (key: string, bucket: Bucket): string => (bucket === 'month' ? `${MONTHS[Number(key.slice(5, 7)) - 1]}` : `${Number(key.slice(8))}.${key.slice(5, 7)}`);

/** Yumaloq qadamli o'q: 0, 5, 10, 15… */
function axisOf(values: readonly number[]): number[] {
  const hi = Math.max(0, ...values), lo = Math.min(0, ...values), span = hi - lo || 1, raw = span / 4, p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * p).find(s => s >= raw) ?? 10 * p, from = Math.floor(lo / step), to = Math.max(from + 1, Math.ceil(hi / step));
  return Array.from({ length: to - from + 1 }, (_, i) => Math.round((from + i) * step * 1e6) / 1e6);
}
/** Ustuncha: uchi yumaloq, asosi tekis (manfiy son — pastga qaragan) */
function barPath(x: number, w: number, base: number, top: number): string {
  const r = Math.min(ROUND, w / 2, Math.abs(base - top)), dir = top <= base ? 1 : -1;
  return `M${x},${base} V${top + r * dir} Q${x},${top} ${x + r},${top} H${x + w - r} Q${x + w},${top} ${x + w},${top + r * dir} V${base} Z`;
}

export function NoteChart({ column, points, values, bucket, height = 240 }: { column: NoteColumn; points: NotebookDetail['points']; values: readonly (number | null)[]; bucket: Bucket; height?: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(720);
  const wrap = useRef<HTMLDivElement>(null), svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const n = points.length, W = width, H = W < 500 ? Math.min(height, 200) : height, T = 12, B = 26, R = 8;
  const ticks = axisOf(values.filter((v): v is number => v !== null)), lo = ticks[0], hi = ticks.at(-1)!;
  const L = 12 + Math.max(...ticks.map(t => shortNumber(t).length)) * 6.6;
  const band = (W - L - R) / Math.max(1, n), bar = Math.max(2, Math.min(BAR_MAX, band - 2, band * 0.7));
  const x = (i: number) => L + band * (i + 0.5), y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const line = column.total !== 'sum', known = values.flatMap((v, i) => (v === null ? [] : [{ i, v }]));
  const every = Math.max(1, Math.ceil(LABEL_GAP / band)), anyGap = points.some((p, i) => p.gap && values[i] === null);
  const pick = (clientX: number) => {
    const r = svg.current?.getBoundingClientRect();
    if (r && n) setHover(Math.max(0, Math.min(n - 1, Math.floor((((clientX - r.left) / r.width) * W - L) / band))));
  };
  const at = hover !== null && hover < n ? hover : null, tip = at === null ? 0 : (x(at) / W) * 100;

  return (
    <div ref={wrap} className="relative">
      <svg ref={svg} viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full touch-pan-y select-none" role="img"
        aria-label={`«${column.name}» grafigi: ${known.length} ta nuqta. Sonlar pastdagi jadvalda.`}
        onPointerMove={e => pick(e.clientX)} onPointerDown={e => pick(e.clientX)} onPointerLeave={() => setHover(null)}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={t === 0 ? '#343a48' : GRID} />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill={TEXT} style={{ fontVariantNumeric: 'tabular-nums' }}>{shortNumber(t)}</text>
          </g>
        ))}
        {points.map((p, i) => i % every === 0 && <text key={p.key} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill={TEXT}>{tickLabel(p.key, bucket)}</text>)}
        {at !== null && <rect x={L + band * at} y={T} width={band} height={H - T - B} fill="#f2f0ea" opacity="0.05" />}
        {line ? (
          <>
            {known.length > 1 && <path d={known.map((k, j) => `${j ? 'L' : 'M'}${x(k.i).toFixed(1)},${y(k.v).toFixed(1)}`).join(' ')} fill="none" stroke={NOTE_COLOR} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />}
            {known.filter((k, j) => k.i === at || known.length <= 31 || j === known.length - 1).map(k => <circle key={k.i} cx={x(k.i)} cy={y(k.v)} r="4" fill={NOTE_COLOR} stroke={SURFACE} strokeWidth="2" />)}
          </>
        ) : known.map(k => <path key={k.i} d={k.v === 0 ? `M${x(k.i) - bar / 2},${y(0)} h${bar} v-2 h-${bar} Z` : barPath(x(k.i) - bar / 2, bar, y(0), y(k.v))} fill={NOTE_COLOR} opacity={at === null || at === k.i ? 1 : 0.65} />)}
        {points.map((p, i) => p.gap && values[i] === null && <circle key={p.key} cx={x(i)} cy={y(Math.max(lo, 0)) - 7} r="3.5" fill="none" stroke={TEXT} strokeWidth="1.5" />)}
      </svg>
      {at !== null && (
        <div className="pointer-events-none absolute top-1 z-10 rounded-xl border border-slate-200 bg-white/95 px-3 py-2 text-xs shadow-lift backdrop-blur"
          style={{ left: `${tip}%`, transform: `translateX(${tip > 60 ? 'calc(-100% - 14px)' : '14px'})` }}>
          <p className="text-sm font-bold text-slate-900">{values[at] === null ? (points[at].gap ? 'Yozilmagan' : "Yozuv yo'q") : totalText(column, values[at])}</p>
          <p className="mt-0.5 whitespace-nowrap text-slate-500">{pointLabel(points[at].key, bucket)}{points[at].gap && values[at] !== null ? " · hamma yozmagan" : ''}</p>
        </div>
      )}
      {anyGap && <p className="mt-2 flex items-center gap-2 text-xs text-slate-500"><span className="h-2 w-2 rounded-full border-[1.5px] border-slate-400" aria-hidden="true" /> yozilmagan kun</p>}
    </div>
  );
}
