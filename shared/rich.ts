// What a line can hold besides text: a video or a sound, a table, a chart, a page from the web. Reading
// them out of what was written is pure and lives here, so the page, a slide, a printed deck and the tools
// agents use all agree on what a line is.
//
//   media    an uploaded video or audio file, {{youtube url}}, {{video url}} (YouTube, Vimeo, Loom or a
//            file's address), {{iframe url}} (any page that allows being framed)
//   tables   a ```csv / ```tsv / ```table block, or rows of | cells | typed as lines
//   charts   a ```chart block: a kind (bar, column, line), then `label: value` rows or CSV with a header;
//            or `query:` and `by:` to count pages by a property, live

// ---------------- media ----------------

export type MediaKind = 'image' | 'video' | 'audio' | 'youtube' | 'vimeo' | 'frame';

export interface Media {
  kind: MediaKind;
  /** what to load: the file, or the address of the player to frame */
  src: string;
  /** a still to show where nothing should load or play (a thumbnail, a printed page) */
  poster?: string;
  /** where it's from, for the same places */
  label?: string;
}

const EXT = /\.([a-z0-9]{2,5})(?:[?#].*)?$/i;
const VIDEO = new Set(['mp4', 'webm', 'mov', 'm4v', 'ogv']);
const AUDIO = new Set(['mp3', 'wav', 'm4a', 'ogg', 'oga', 'aac', 'flac', 'opus']);
const IMAGE = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg']);

/** a file's kind by its name: what an upload or a direct address is */
export function fileKind(url: string | null | undefined): 'image' | 'video' | 'audio' | null {
  const ext = EXT.exec(url ?? '')?.[1]?.toLowerCase();
  if (!ext) return null;
  return VIDEO.has(ext) ? 'video' : AUDIO.has(ext) ? 'audio' : IMAGE.has(ext) ? 'image' : null;
}

const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

/** only addresses a browser fetches over the network, or the app's own files */
const safeUrl = (url: string) => /^https?:\/\//i.test(url) || /^\/files\//.test(url) || /^(blob|data):/i.test(url);

/**
 * What a {{youtube …}}, {{video …}} or {{iframe …}} macro shows, or null when its address isn't one that can
 * be shown (the line then reads as the text it is).
 */
export function macroMedia(name: string, arg: string): Media | null {
  const url = arg.trim();
  if (!url) return null;
  if (name === 'youtube' || name === 'video') {
    const yt = /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{6,})/.exec(url) ?? (name === 'youtube' ? /^([\w-]{6,})$/.exec(url) : null);
    if (yt) {
      const start = /[?&#](?:t|start)=(\d+)/.exec(url)?.[1];
      return { kind: 'youtube', src: `https://www.youtube-nocookie.com/embed/${yt[1]}?enablejsapi=1&rel=0${start ? '&start=' + start : ''}`, poster: `https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg`, label: 'YouTube' };
    }
    const vimeo = /vimeo\.com\/(?:video\/)?(\d+)/.exec(url);
    if (vimeo) return { kind: 'vimeo', src: `https://player.vimeo.com/video/${vimeo[1]}?api=1`, label: 'Vimeo' };
    const loom = /loom\.com\/(?:share|embed)\/([0-9a-f]{16,})/.exec(url);
    if (loom) return { kind: 'frame', src: `https://www.loom.com/embed/${loom[1]}`, label: 'Loom' };
    const kind = fileKind(url);
    if ((kind === 'video' || kind === 'audio') && safeUrl(url)) return { kind, src: url };
    return null;
  }
  if (name === 'iframe') return /^https:\/\//i.test(url) ? { kind: 'frame', src: url, label: host(url) } : null;
  return null;
}

/** the macros that are a piece of media when they're the whole line */
export const MEDIA_MACROS: readonly string[] = ['youtube', 'video', 'iframe'];

// ---------------- tables ----------------

export interface Table {
  /** null when the table has no header row */
  head: string[] | null;
  rows: string[][];
  /** per column: its cells are numbers, so they're set to the right */
  numeric: boolean[];
  /** said under the table: "and 14 more" */
  note?: string;
}

export const TABLE_LANGS: readonly string[] = ['table', 'csv', 'tsv'];

/** a number as people write one: 1,284 · $4.2 · 12% · -3.5 */
const NUMBERISH = /^[-+−]?[$€£¥]?\s?\d[\d,.]*\s?(%|[kmb]|bn)?$/i;

export const isPipeRow = (text: string) => /^\s*\|.*\|\s*$/.test(text) && text.trim().length > 2;
const isRule = (cells: string[]) => cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.trim()));

function splitPipes(line: string): string[] {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  // a \| inside a cell is a pipe, not a column
  return inner.split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
}

/** one line of CSV into cells: quotes hold commas, a doubled quote is a quote */
function splitDelimited(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') (cur += '"'), i++;
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && cur.trim() === '') quoted = true;
    else if (ch === sep) (out.push(cur.trim()), (cur = ''));
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** every row is filled out to the widest, so one long row among many short ones could ask for billions of cells; a
    table whose rows are about as wide as each other is never cut, however large */
const MAX_CELLS = 100_000;

function finishTable(rows: string[][], head: string[] | null): Table | null {
  const widest = rows.reduce((n, r) => Math.max(n, r.length), head?.length ?? 0);
  const written = rows.reduce((n, r) => n + r.length, head?.length ?? 0);
  const width = Math.min(widest, Math.max(1, Math.floor(Math.max(MAX_CELLS, 2 * written) / (rows.length + 1))));
  if (!width || (!rows.length && !head)) return null;
  const pad = (r: string[]) => Array.from({ length: width }, (_, i) => r[i] ?? '');
  const body = rows.map(pad);
  const numeric = Array.from({ length: width }, (_, i) => body.length > 0 && body.every((r) => r[i] === '' || NUMBERISH.test(r[i])) && body.some((r) => r[i] !== ''));
  return { head: head ? pad(head) : null, rows: body, numeric };
}

/** Rows written as | cells |. A rule (|---|---|) under the first row makes it the header; without one there's none. */
export function pipeTable(lines: string[]): Table | null {
  const rows = lines.filter((l) => l.trim()).map(splitPipes);
  if (!rows.length) return null;
  const ruled = rows.length > 1 && isRule(rows[1]);
  const body = rows.filter((r, i) => !(isRule(r) && i > 0));
  return ruled ? finishTable(body.slice(1), body[0]) : finishTable(body, null);
}

/**
 * A table from a block of text: rows of | cells |, tab-separated, or comma-separated (`lang` settles it for
 * csv and tsv; a `table` block is read as whichever it looks like). The first row is the header.
 */
export function parseTable(text: string, lang?: string | null): Table | null {
  const lines = text.split('\n').filter((l) => l.trim());
  if (!lines.length) return null;
  const kind = (lang ?? '').toLowerCase();
  if (kind !== 'csv' && kind !== 'tsv' && lines.every(isPipeRow)) {
    const t = pipeTable(lines);
    // a block's first row is its header, ruled or not
    return t && !t.head && t.rows.length > 1 ? finishTable(t.rows.slice(1), t.rows[0]) : t;
  }
  const sep = kind === 'tsv' || (kind !== 'csv' && lines[0].includes('\t')) ? '\t' : ',';
  const rows = lines.map((l) => splitDelimited(l, sep));
  return rows.length > 1 ? finishTable(rows.slice(1), rows[0]) : finishTable(rows, null);
}

// ---------------- charts ----------------

export type ChartKind = 'bar' | 'column' | 'line';

export interface ChartSpec {
  kind: ChartKind;
  title: string | null;
  /** the categories, along the axis */
  labels: string[];
  /** one or more series of values, a value per label (null where there's none) */
  series: { name: string | null; values: (number | null)[] }[];
  /** drawn from the workspace instead of from rows: count the pages a query finds, by a property */
  live: { query: string; by: string | null; sum: string | null; details?: string[] } | null;
  /** what couldn't be read, to say so in place of the chart */
  error: string | null;
}

export const CHART_LANG = 'chart';
/** more series than this can't be told apart by colour alone: the rest aren't drawn */
export const MAX_SERIES = 4;

/** a written number as a number: thousands separators, a currency sign, a percent sign and k/m/b are read through */
export function readNumber(s: string): number | null {
  const t = s.trim().replace(/−/g, '-');
  if (!NUMBERISH.test(t)) return null;
  const mult = /k$/i.test(t) ? 1e3 : /m$/i.test(t) ? 1e6 : /(b|bn)$/i.test(t) ? 1e9 : 1;
  const n = Number(t.replace(/[$€£¥%\s,]|[kmb]$|bn$/gi, ''));
  return Number.isFinite(n) ? n * mult : null;
}

const KINDS: Record<string, ChartKind> = { bar: 'bar', bars: 'bar', column: 'column', columns: 'column', line: 'line', lines: 'line' };

/**
 * A ```chart block. Its first line may name the kind; then come settings (`title:`, `query:`, `by:`,
 * `sum:`, `details:`) and the data: `label: value` rows, or CSV whose first row names the series.
 */
export function parseChart(text: string): ChartSpec {
  const spec: ChartSpec = { kind: 'bar', title: null, labels: [], series: [], live: null, error: null };
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  let kindGiven = false;
  if (lines.length && KINDS[lines[0].toLowerCase()]) (spec.kind = KINDS[lines.shift()!.toLowerCase()]), (kindGiven = true);
  const data: string[] = [];
  let query: string | null = null;
  let by: string | null = null;
  let sum: string | null = null;
  let details: string[] = [];
  for (const l of lines) {
    const m = /^(title|query|by|sum|details)\s*:\s*(.*)$/i.exec(l);
    // `by: 3` is a row of data whose label happens to be a setting's name
    if (m && readNumber(m[2]) === null) {
      const k = m[1].toLowerCase();
      if (k === 'title') spec.title = m[2];
      else if (k === 'query') query = m[2];
      else if (k === 'by') by = m[2];
      else if (k === 'details') details = m[2].split(',').map(name => name.trim()).filter(Boolean);
      else sum = m[2];
    } else data.push(l);
  }
  if (query !== null) {
    spec.live = { query, by: by || null, sum: sum || null };
    if (details.length) spec.live.details = details;
    if (!query.trim()) spec.error = 'Give the chart a query: “query: @Projects @page”.';
    return spec;
  }
  if (!data.length) {
    spec.error = 'A chart needs rows of “label: value”, or “query:” and “by:” to count pages.';
    return spec;
  }
  // `label: value` rows (one series), unless the rows read as CSV with more than one value
  const pairs = data.map((l) => /^(.*\S)\s*:\s*(\S.*)$/.exec(l));
  if (pairs.every((p) => p && readNumber(p[2]) !== null)) {
    spec.labels = pairs.map((p) => p![1]);
    spec.series = [{ name: null, values: pairs.map((p) => readNumber(p![2])) }];
  } else {
    const sep = data[0].includes('\t') ? '\t' : ',';
    const rows = data.map((l) => splitDelimited(l, sep));
    const headed = rows[0].slice(1).every((c) => readNumber(c) === null);
    const body = headed ? rows.slice(1) : rows;
    const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
    if (width < 2 || !body.length) {
      spec.error = 'Write each row as “label: value”, or as “label, value, value” under a row of names.';
      return spec;
    }
    spec.labels = body.map((r) => r[0] ?? '');
    spec.series = Array.from({ length: Math.min(MAX_SERIES, width - 1) }, (_, i) => ({ name: headed ? (rows[0][i + 1] ?? null) : null, values: body.map((r) => (r[i + 1] === undefined ? null : readNumber(r[i + 1]))) }));
  }
  if (!spec.series.some((s) => s.values.some((v) => v !== null))) spec.error = 'None of the values are numbers.';
  // time runs left to right: a trend reads as a line unless a kind was asked for
  if (!kindGiven && spec.series.length > 1 && spec.labels.length > 6) spec.kind = 'line';
  return spec;
}

/** a value as a chart prints it: whole numbers in full to 9,999, then 12.9K, 4.2M */
export function compactNumber(n: number): string {
  const a = Math.abs(n);
  if (a >= 1e9) return trim(n / 1e9) + 'B';
  if (a >= 1e6) return trim(n / 1e6) + 'M';
  if (a >= 1e4) return trim(n / 1e3) + 'K';
  return Number.isInteger(n) ? n.toLocaleString('en-US') : trim(n);
}
const trim = (n: number) => (Math.abs(n) >= 100 ? n.toFixed(0) : Math.abs(n) >= 10 ? n.toFixed(1) : n.toFixed(2)).replace(/\.?0+$/, '');

/** round axis steps: about `count` of them, at 1, 2 or 5 times a power of ten, from zero to past the largest value */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? 10 * pow;
  const out: number[] = [];
  for (let v = 0; v < max + step * 0.999; v += step) out.push(Number(v.toPrecision(12)));
  return out;
}

// ---------------- HTML artifacts ----------------

/** wrap user/agent HTML in a full document with injected theme CSS and a token-scoped height reporter */
export function buildArtifactSrcDoc(html: string, token: string | null, opts: { full?: boolean; themeCss?: string } = {}): string {
  const baseCss = `<style data-sage-theme>${opts.themeCss ?? ''}${opts.full ? 'body{padding:16px;}' : 'body{padding:12px;}'}</style>`;
  const resizeScript = token
    ? `<script>(function(){var T=${JSON.stringify(token)};function send(){var h=Math.max(document.documentElement.scrollHeight,document.body?document.body.scrollHeight:0);parent.postMessage({type:'sage:artifact:h',token:T,h:h},'*');}if(typeof ResizeObserver!=='undefined'){new ResizeObserver(send).observe(document.documentElement);}window.addEventListener('load',send);setTimeout(send,0);setTimeout(send,120);})();</script>`
    : '';
  const raw = html || '';
  if (/<html[\s>]/i.test(raw)) {
    let doc = /<head[\s>]/i.test(raw) ? raw.replace(/<head([^>]*)>/i, `<head$1>${baseCss}`) : raw.replace(/<html([^>]*)>/i, `<html$1><head>${baseCss}</head>`);
    if (resizeScript) doc = /<\/body>/i.test(doc) ? doc.replace(/<\/body>/i, `${resizeScript}</body>`) : doc + resizeScript;
    return doc;
  }
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${baseCss}</head><body>${raw}${resizeScript}</body></html>`;
}
