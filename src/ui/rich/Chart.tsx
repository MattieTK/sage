// A ```chart block, drawn: bars for comparing, columns or a line for a run of values. The same component
// draws it in a line of the page and on a slide, at whatever size its box is given, with its text sized from
// the box's own font, so it scales with a slide's fitted text.
//
// The rules it keeps (they're what make a chart read at a glance):
//   - one hue for one series (the theme's accent); for several, a fixed palette in a fixed order, with a
//     legend, so identity is never colour alone. At most four series.
//   - text is ink, never the series colour. Values sit at the bars' tips, or at a line's end.
//   - thin marks: bars capped in thickness with a rounded data end and a square baseline, 2px lines, an end
//     dot ringed in the surface colour; gridlines are hairlines.
//   - hovering a mark (or the plot, for a line) says its values; nothing is only in the tooltip.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { compactNumber, niceTicks, parseChart, type ChartSpec } from '../../../shared/rich';
import { liveData, type Data, type Contribution } from './liveChart';
import { app } from '../../client/app';
import { cx } from '../util';

/** what a live chart shows, recomputed a moment after the workspace changes (a query scans every line) */
function useLive(spec: ChartSpec, pageId: string | null, interactive: boolean): Data | null {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!spec.live) return;
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = app.store.subscribe(() => {
      if (!t) t = setTimeout(() => ((t = null), setTick((n) => n + 1)), 500);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, [spec.live]);
  return useMemo(() => (spec.live && !spec.error ? liveData(app.ws, spec.live, pageId, interactive) : null), [spec, pageId, tick, interactive]);
}

/** the box's size and the size of its text, read from its own window (a slide in the speaker's window too) */
function useBox() {
  const [el, ref] = useState<HTMLDivElement | null>(null);
  const [box, setBox] = useState({ w: 0, h: 0, fs: 13, font: '' });
  useLayoutEffect(() => {
    const win = el?.ownerDocument.defaultView;
    if (!el || !win) return;
    const read = () => {
      const cs = win.getComputedStyle(el);
      const next = { w: el.clientWidth, h: el.clientHeight, fs: parseFloat(cs.fontSize) || 13, font: cs.fontFamily };
      setBox((b) => (b.w === next.w && b.h === next.h && b.fs === next.fs && b.font === next.font ? b : next));
    };
    read();
    const ro = new win.ResizeObserver(read);
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [ref, box] as const;
}

let canvas: CanvasRenderingContext2D | null | undefined;
/** how wide some text is, in the chart's font (a guess where there's no canvas to ask) */
function textWidth(text: string, fs: number, font: string, weight = 400): number {
  if (canvas === undefined) canvas = typeof document !== 'undefined' ? (document.createElement('canvas').getContext?.('2d') ?? null) : null;
  if (!canvas) return text.length * fs * 0.56;
  canvas.font = `${weight} ${fs}px ${font || 'sans-serif'}`;
  return canvas.measureText(text).width;
}

const shorten = (text: string, room: number, fs: number, font: string) => {
  if (textWidth(text, fs, font) <= room) return text;
  let t = text;
  while (t.length > 1 && textWidth(t + '…', fs, font) > room) t = t.slice(0, -1);
  return t.trimEnd() + '…';
};

interface Tip {
  x: number;
  /** the top of what's pointed at: the tooltip sits above it */
  y: number;
  /** the bottom of what's pointed at, where the tooltip goes when there's no room above */
  below: number;
  title: string;
  rows: { name: string | null; value: string; i: number }[];
}

/** the space between a tooltip and what it points at, and between it and the plot's sides */
const TIP_GAP = 6;
const TIP_EDGE = 4;

/** Where a tooltip of this size goes in the plot: centred on what it points at and inside the plot's sides;
 *  above it, unless the plot has no room there (a title or legend sits above the plot), then below it; where
 *  neither fits, on the side with more room. */
export function placeTip(tip: Pick<Tip, 'x' | 'y' | 'below'>, size: { w: number; h: number }, box: { w: number; h: number }): { left: number; top: number; below: boolean } {
  const half = size.w / 2;
  const left = size.w >= box.w - TIP_EDGE * 2 ? box.w / 2 : Math.min(Math.max(tip.x, half + TIP_EDGE), box.w - half - TIP_EDGE);
  const roomAbove = tip.y - TIP_GAP;
  const roomBelow = box.h - tip.below - TIP_GAP;
  const below = roomAbove < size.h && (roomBelow >= size.h || roomBelow > roomAbove);
  return { left, top: below ? tip.below : tip.y, below };
}

function ChartTooltip({ tip, box, many }: { tip: Tip; box: { w: number; h: number }; many: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; below: boolean }>({ left: tip.x, top: tip.y, below: false });
  // measured before it's painted, so it never shows in the wrong place first
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const next = placeTip(tip, { w: el.offsetWidth, h: el.offsetHeight }, box);
    setPlace((p) => (p.left === next.left && p.top === next.top && p.below === next.below ? p : next));
  }, [tip, box.w, box.h]);
  return (
    <div ref={ref} className={cx('chart-tip', place.below && 'below')} style={{ left: place.left, top: place.top, '--tip-gap': `${TIP_GAP}px` } as React.CSSProperties}>
      <div className="chart-tip-title">{tip.title}</div>
      {tip.rows.map((r) => (
        <div key={r.i} className="chart-tip-row">
          {many && <i className="chart-key stroke" style={{ background: `var(--series-${r.i + 1})` }} />}
          <b>{r.value}</b>
          {r.name && <span>{r.name}</span>}
        </div>
      ))}
    </div>
  );
}

export function Chart({ source, pageId, interactive = false }: { interactive?: boolean; source: string; pageId: string | null }) {
  const spec = useMemo(() => parseChart(source), [source]);
  const live = useLive(spec, pageId, interactive);
  const [selected, select] = useState<string | null>(null);
  const items = selected !== null ? live?.groups?.get(selected) : undefined;
  useEffect(() => { if (!items) select(null); }, [items]);
  const data: Data = live ?? { labels: spec.labels, series: spec.series, error: spec.error };
  const [ref, box] = useBox();
  const [tip, setTip] = useState<Tip | null>(null);
  const inspect = live?.groups?.size ? (label: string) => { setTip(null); select(label); } : undefined;
  const many = data.series.length > 1;
  // bars are as tall as what they hold; a plot with a value axis has a height of its own (its box's)
  const rows = data.labels.length;
  const rowH = many ? data.series.length * 1.15 + 0.9 : inspect && rows <= 6 ? 2.5 : 1.9;
  const height = spec.kind === 'bar' && !data.error ? `${rows * rowH + 0.2}em` : undefined;
  if (data.error)
    return (
      <div className="chart chart-empty" role="note">
        <i aria-hidden="true" className="ti ti-chart-bar-off" /> {data.error}
      </div>
    );
  const summary = `${spec.title ? spec.title + '. ' : ''}${spec.kind === 'line' ? 'Line' : 'Bar'} chart${many ? ` of ${data.series.map((s) => s.name ?? 'series').join(', ')}` : ''}: ${data.labels
    .slice(0, 12)
    .map((l, i) => `${l} ${data.series.map((s) => (s.values[i] === null ? 'none' : compactNumber(s.values[i]!))).join(' / ')}`)
    .join('; ')}`;
  return (
    <figure className={cx('chart', 'chart-' + spec.kind, many && 'many')}>
      {spec.title && <figcaption className="chart-title">{spec.title}</figcaption>}
      {many && (
        <div className="chart-legend" aria-hidden="true">
          {data.series.map((s, i) => (
            <span key={i}>
              <i className={cx('chart-key', spec.kind === 'line' && 'stroke')} style={{ background: `var(--series-${i + 1})` }} />
              {s.name ?? `Series ${i + 1}`}
            </span>
          ))}
        </div>
      )}
      <div className="chart-plot" ref={ref} style={height ? { height } : undefined} role={inspect ? 'group' : 'img'} aria-label={summary} onMouseLeave={() => setTip(null)}>
        {box.w > 0 && box.h > 0 && (spec.kind === 'bar' ? <Bars data={data} box={box} inspect={inspect} setTip={setTip} /> : <Plot kind={spec.kind} data={data} box={box} inspect={inspect} setTip={setTip} />)}
        {tip && !items && <ChartTooltip tip={tip} box={box} many={many} />}
      </div>
      {inspect && <div className="chart-hint"><i className="ti ti-list-details" aria-hidden="true" /> Select a {spec.kind === 'line' ? 'point' : spec.kind} to see details</div>}
      {items && selected !== null && <ChartDetails label={selected} items={items} close={() => select(null)} />}
    </figure>
  );
}

function ChartDetails({ label, items, close }: { label: string; items: Contribution[]; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [limit, setLimit] = useState(30);
  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog ref={dialog} className="chart-details" aria-label={label} onCancel={close}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div className="chart-details-body">
        <header>
          <strong>{label}</strong><span>{items.length} {items.length === 1 ? 'page' : 'pages'}</span>
          <button aria-label="Close details" onClick={close}><i className="ti ti-x" /></button>
        </header>
        <ul>
          {items.slice(0, limit).map((item, index) => (
            <li key={index}>
              <strong>{item.title}</strong>
              <dl>{item.fields.map((field, i) => <div key={i}><dt>{field.label}</dt><dd>{field.value}</dd></div>)}</dl>
            </li>
          ))}
        </ul>
        {limit < items.length && <button onClick={() => setLimit(limit + 30)}>Show more ({items.length - limit} remaining)</button>}
      </div>
    </dialog>
  );
}

interface DrawProps {
  inspect?: (label: string) => void;
  data: Data;
  box: { w: number; h: number; fs: number; font: string };
  setTip: (t: Tip | null) => void;
}

const colour = (many: boolean, i: number) => (many ? `var(--series-${i + 1})` : 'var(--chart-one)');

/** a bar from the baseline: its data end rounded, its baseline end square */
function barPath(x: number, y: number, w: number, h: number, r: number, horizontal: boolean, negative: boolean): string {
  const k = Math.max(0, Math.min(r, (horizontal ? w : h) / 2, (horizontal ? h : w) / 2));
  if (horizontal) return negative ? `M${x + w},${y}H${x + k}a${k},${k} 0 0 0 ${-k},${k}V${y + h - k}a${k},${k} 0 0 0 ${k},${k}H${x + w}Z` : `M${x},${y}H${x + w - k}a${k},${k} 0 0 1 ${k},${k}V${y + h - k}a${k},${k} 0 0 1 ${-k},${k}H${x}Z`;
  return negative ? `M${x},${y}V${y + h - k}a${k},${k} 0 0 0 ${k},${k}H${x + w - k}a${k},${k} 0 0 0 ${k},${-k}V${y}Z` : `M${x},${y + h}V${y + k}a${k},${k} 0 0 1 ${k},${-k}H${x + w - k}a${k},${k} 0 0 1 ${k},${k}V${y + h}Z`;
}

/** the values' reach from zero, and round steps along it that take in every value (the last tick is at or past the largest) */
function domain(data: Data): { min: number; max: number; lo: number; hi: number; ticks: number[] } {
  const vals = data.series.flatMap((s) => s.values.filter((v): v is number => v !== null));
  const max = Math.max(0, ...vals);
  const min = Math.min(0, ...vals);
  const up = niceTicks(Math.max(max, -min, 1e-9));
  const step = up[1] - up[0];
  const ticks: number[] = [Number((Math.floor(min / step) * step).toPrecision(12))];
  while (ticks.length < 2 || ticks[ticks.length - 1] < max) ticks.push(Number((ticks[ticks.length - 1] + step).toPrecision(12)));
  return { min, max, lo: ticks[0], hi: ticks[ticks.length - 1], ticks };
}

/** horizontal bars: a name, a bar, its value at the tip. The form for comparing things with names. */
function Bars({ data, box, setTip, inspect }: DrawProps) {
  const { w, h, fs, font } = box;
  const n = data.series.length;
  const many = n > 1;
  // bars carry their own values and have no axis: the longest one runs the full width
  const { min: lo, max: peak } = domain(data);
  const hi = peak > lo ? peak : lo + 1;
  const labelW = Math.min(w * 0.34, Math.max(...data.labels.map((l) => textWidth(l, fs, font))) + fs * 0.7);
  const valueW = Math.max(...data.series.flatMap((s) => s.values.map((v) => (v === null ? 0 : textWidth(compactNumber(v), fs, font, 600))))) + fs * 0.5;
  const x0 = labelW + (lo < 0 ? valueW : 0);
  const plotW = Math.max(10, w - x0 - valueW);
  const sx = (v: number) => x0 + ((v - lo) / (hi - lo || 1)) * plotW;
  const band = h / Math.max(1, data.labels.length);
  // thin marks: a bar never fills its band
  const thick = Math.max(1, Math.min(fs * 1.25, (band - fs * 0.5) / n - (many ? 2 : 0)));
  const group = n * thick + (n - 1) * 2;
  const tipFor = (i: number): Tip => ({
    x: x0 + plotW / 2,
    y: i * band,
    below: (i + 1) * band,
    title: data.labels[i],
    rows: data.series.map((s, k) => ({ name: s.name, value: s.values[i] === null ? '–' : compactNumber(s.values[i]!), i: k })),
  });
  return (
    <><svg width={w} height={h} className="chart-svg">
      {lo < 0 && <line x1={sx(0)} x2={sx(0)} y1={0} y2={h} className="chart-axis" />}
      {data.labels.map((label, i) => {
        const top = i * band + (band - group) / 2;
        return (
          <g key={i} className="chart-mark" onMouseEnter={() => setTip(tipFor(i))}>
            {/* the whole row answers the pointer, not only the painted bar */}
            <rect x={0} y={i * band} width={w} height={band} fill="transparent" />
            <text x={labelW - fs * 0.7} y={i * band + band / 2} className="chart-label" textAnchor="end" dominantBaseline="central">
              {shorten(label, labelW - fs * 0.7, fs, font)}
            </text>
            {data.series.map((s, k) => {
              const v = s.values[i];
              if (v === null) return null;
              const y = top + k * (thick + 2);
              const a = sx(Math.min(0, v));
              const b = sx(Math.max(0, v));
              return (
                <g key={k}>
                  <path d={barPath(a, y, Math.max(1, b - a), thick, fs * 0.28, true, v < 0)} fill={colour(many, k)} />
                  <text x={v < 0 ? a - fs * 0.4 : b + fs * 0.4} y={y + thick / 2} className="chart-value" textAnchor={v < 0 ? 'end' : 'start'} dominantBaseline="central">
                    {compactNumber(v)}
                  </text>
                </g>
              );
            })}
          </g>
        );
      })}
    </svg>
    {inspect && data.labels.map((label, i) => {
      const v = data.series[0].values[i];
      return (
        <button key={label} className="chart-hit" style={{ top: band * i, height: band, left: 0, width: '100%' }}
          aria-label={`${label}, ${v === null ? 'none' : compactNumber(v)}. Show details`} aria-haspopup="dialog" onClick={() => inspect(label)}
          onMouseEnter={() => setTip(tipFor(i))} onMouseLeave={() => setTip(null)} />
      );
    })}</>
  );
}

/** columns or a line over a value axis: the forms for a run of values in order */
function Plot({ kind, data, box, setTip, inspect }: DrawProps & { kind: 'column' | 'line' }) {
  const { w, h, fs, font } = box;
  const n = data.series.length;
  const many = n > 1;
  const count = data.labels.length;
  const { lo, hi, ticks } = domain(data);
  const marks = count * n;
  // few marks carry their own values, where each value fits over its own column; otherwise they're read off the axis
  const widestValue = Math.max(0, ...data.series.flatMap((s) => s.values.map((v) => (v === null ? 0 : textWidth(compactNumber(v), fs, font, 600)))));
  const slotFor = (plotW: number) => {
    const b = plotW / Math.max(1, count);
    return n > 1 ? Math.min(fs * 1.5, (b * 0.72) / n - 2) + 2 : b;
  };
  const direct = kind === 'column' && marks <= 12 && widestValue + fs * 0.3 <= slotFor(w);
  const tickW = direct ? 0 : Math.max(...ticks.map((t) => textWidth(compactNumber(t), fs * 0.92, font))) + fs * 0.6;
  const endW = kind === 'line' ? Math.max(...data.series.map((s) => textWidth(compactNumber(s.values.filter((v) => v !== null).at(-1) ?? 0), fs, font, 600))) + fs * 0.9 : 0;
  const left = tickW;
  const right = w - endW;
  const top = fs * (direct ? 1.5 : 0.7);
  const bottom = h - fs * (direct && lo < 0 ? 3 : 1.7);
  const sy = (v: number) => bottom - ((v - lo) / (hi - lo || 1)) * (bottom - top);
  const band = (right - left) / Math.max(1, kind === 'line' ? count - 1 || 1 : count);
  const cx0 = (i: number) => (kind === 'line' ? left + (count === 1 ? (right - left) / 2 : i * band) : left + i * band + band / 2);
  // x labels that don't fit side by side are thinned to every second, third… and shortened to their slot
  const widest = Math.max(...data.labels.map((l) => textWidth(l, fs * 0.92, font)));
  const every = Math.max(1, Math.ceil((Math.min(widest, band * 2) + fs * 0.6) / Math.max(1, band)));
  const slot = band * every - fs * 0.4;
  const thick = Math.max(1, Math.min(fs * 1.5, (band * 0.72) / n - (many ? 2 : 0)));
  const group = n * thick + (n - 1) * 2;
  // each line's last point; where two end close together only one carries its value (the legend and the
  // tooltip have the other), since labels nudged apart no longer sit by their lines
  const ends = data.series.map((s) => {
    const i = s.values.reduce<number>((a, v, j) => (v === null ? a : j), -1);
    return i < 0 ? null : { i, x: cx0(i), y: sy(s.values[i]!), v: s.values[i]! };
  });
  const labelled = new Set<number>();
  for (const k of ends.map((_, k) => k).filter((k) => ends[k]).sort((a, b) => ends[a]!.y - ends[b]!.y)) {
    if ([...labelled].every((j) => Math.abs(ends[j]!.y - ends[k]!.y) >= fs * 1.15)) labelled.add(k);
  }
  const dot = Math.max(4, fs * 0.28);
  // what the tooltip points at: the tallest column with its value over it, or the highest point (its dot)
  const at = (i: number): Tip => {
    let above = Infinity;
    let under = -Infinity;
    for (const s of data.series) {
      const v = s.values[i];
      if (v === null) continue;
      if (kind === 'column') {
        const a = sy(Math.max(0, v));
        // a value over its column: its baseline sits fs * 0.45 up, its text an em above that
        above = Math.min(above, direct && v >= 0 ? a - fs * 0.45 - fs : a);
        under = Math.max(under, a);
      } else {
        above = Math.min(above, sy(v) - dot);
        under = Math.max(under, sy(v) + dot);
      }
    }
    // nothing at this position: point at the plot's top
    if (above === Infinity) {
      above = top;
      under = top;
    }
    return { x: cx0(i), y: above, below: under, title: data.labels[i], rows: data.series.map((s, k) => ({ name: s.name, value: s.values[i] === null ? '–' : compactNumber(s.values[i]!), i: k })) };
  };
  const [hover, setHover] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null);
  const onMove = (e: React.MouseEvent) => {
    const r = ref.current?.getBoundingClientRect();
    if (!r || !count || band <= 0) return;
    // the pointer finds the nearest position along the axis: nobody has to land on a 2px line
    const x = ((e.clientX - r.left) / r.width) * w;
    const i = Math.max(0, Math.min(count - 1, Math.round(kind === 'line' ? (x - left) / band : (x - left - band / 2) / band)));
    setHover(i);
    setTip(at(i));
  };
  return (
    <><svg ref={ref} width={w} height={h} className="chart-svg" onMouseMove={onMove} onMouseLeave={() => (setHover(null), setTip(null))}>
      {!direct &&
        ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={right} y1={sy(t)} y2={sy(t)} className={t === 0 ? 'chart-axis' : 'chart-grid'} />
            <text x={left - fs * 0.5} y={sy(t)} className="chart-tick" textAnchor="end" dominantBaseline="central">
              {compactNumber(t)}
            </text>
          </g>
        ))}
      {direct && <line x1={left} x2={right} y1={sy(0)} y2={sy(0)} className="chart-axis" />}
      {data.labels.map((label, i) =>
        i % every === 0 ? (
          <text key={i} x={cx0(i)} y={h - fs * 0.55} className="chart-tick" textAnchor={kind === 'line' && i === 0 ? 'start' : kind === 'line' && i === count - 1 && !endW ? 'end' : 'middle'}>
            {shorten(label, slot, fs * 0.92, font)}
          </text>
        ) : null,
      )}
      {hover !== null && kind === 'line' && <line x1={cx0(hover)} x2={cx0(hover)} y1={top} y2={bottom} className="chart-cross" />}
      {kind === 'column'
        ? data.labels.map((_, i) => (
            <g key={i} opacity={hover === null || hover === i ? 1 : 0.55}>
              {data.series.map((s, k) => {
                const v = s.values[i];
                if (v === null) return null;
                const x = cx0(i) - group / 2 + k * (thick + 2);
                const a = sy(Math.max(0, v));
                const b = sy(Math.min(0, v));
                return (
                  <g key={k}>
                    <path d={barPath(x, a, thick, Math.max(1, b - a), fs * 0.28, false, v < 0)} fill={colour(many, k)} />
                    {direct && (
                      <text x={x + thick / 2} y={v < 0 ? b + fs * 1.05 : a - fs * 0.45} className="chart-value" textAnchor="middle">
                        {compactNumber(v)}
                      </text>
                    )}
                  </g>
                );
              })}
            </g>
          ))
        : data.series.map((s, k) => {
            const pts = s.values.map((v, i) => (v === null ? null : ([cx0(i), sy(v)] as const)));
            // a gap in the data is a gap in the line
            const d = pts.reduce((acc, p, i) => (p ? acc + (i > 0 && pts[i - 1] ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1) : acc), '');
            const end = ends[k];
            const last = end ? ([end.x, end.y] as const) : null;
            const first = pts.find(Boolean);
            return (
              <g key={k}>
                {/* one series: a wash under the line, so the eye has a shape to read */}
                {!many && first && last && <path d={`${d}L${last[0]},${sy(Math.max(lo, 0))}L${first[0]},${sy(Math.max(lo, 0))}Z`} fill={colour(many, k)} opacity={0.1} />}
                <path d={d} fill="none" stroke={colour(many, k)} strokeWidth={Math.max(2, fs * 0.11)} strokeLinejoin="round" strokeLinecap="round" />
                {hover !== null && pts[hover] && <circle cx={pts[hover]![0]} cy={pts[hover]![1]} r={4} fill={colour(many, k)} className="chart-dot" />}
                {last && (
                  <>
                    <circle cx={last[0]} cy={last[1]} r={Math.max(4, fs * 0.28)} fill={colour(many, k)} className="chart-dot" />
                    {labelled.has(k) && (
                      <text x={last[0] + fs * 0.6} y={last[1]} className="chart-value" dominantBaseline="central">
                        {compactNumber(end!.v)}
                      </text>
                    )}
                  </>
                )}
              </g>
            );
          })}
    </svg>
    {inspect && data.labels.map((label, i) => {
      const start = i === 0 ? 0 : cx0(i) - band / 2;
      const end = i === count - 1 ? w : cx0(i) + band / 2;
      const v = data.series[0].values[i];
      return <button key={label} className="chart-hit" style={{ left: start, width: end - start, top: 0, height: '100%' }}
        aria-label={`${label}, ${v === null ? 'none' : compactNumber(v)}. Show details`} aria-haspopup="dialog" onClick={() => inspect(label)}
        onMouseEnter={() => { setHover(i); setTip(at(i)); }} onMouseLeave={() => { setHover(null); setTip(null); }} />;
    })}</>
  );
}
