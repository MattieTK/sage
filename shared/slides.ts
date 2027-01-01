// A page as a deck of slides. The rules need no markup: a page already written as an outline or a document
// presents as it is, and the few markers that exist are things Sage already has (a divider, a tag, a fold).
//
//   - The page's title is the first slide.
//   - A heading starts a slide and owns what follows it, nested under it or not, up to the next heading.
//     A heading with nothing under it is a section slide.
//   - Where no heading is open, a top-level line with lines under it is a slide: its text the title, its
//     children the body. Lines with nothing under them gather into one slide; one such line alone is a
//     statement, set large.
//   - A divider (`---`) ends the slide it's in.
//   - A folded line keeps its children off the slide. Lines more than `depth` levels down are left out.
//   - A line starting `Note:` (or tagged #notes), with everything under it, is the speaker's notes for its slide.
//   - A line tagged #skip is left out, with everything under it; on a heading, the whole slide.
//   - A slide too long to read is continued on the next one, split between top-level lines.
//
// The layout of each slide follows from what's on it (an image beside text, a lone quote, a figure, code).
// Everything here is pure and runs anywhere the store does: the app's presenter, the print view, plugins
// and the `get_slides` tool agents use to see how a page will present (docs/presentations.md).
import type { Block, BlockType, ID, Member, Page, TaskStatus } from './types';
import type { Store } from './store';
import { parseInline, plainText } from './inline';
import { removeTagAt, tagKey, tagSpans } from './tags';
import { journalTitle } from './dates';
import { displayValues, keyFields } from './pagesearch';
import { CHART_LANG, MEDIA_MACROS, TABLE_LANGS, fileKind, isPipeRow, macroMedia, parseTable, pipeTable, textTable, type Media, type Table } from './rich';

export type SlideLayout = 'title' | 'section' | 'statement' | 'fact' | 'bullets' | 'quote' | 'code' | 'image' | 'gallery' | 'split';

export const SLIDE_LAYOUTS: readonly SlideLayout[] = ['title', 'section', 'statement', 'fact', 'bullets', 'quote', 'code', 'image', 'gallery', 'split'];

/** a line on a slide: a block of the page, with the lines shown under it */
export interface SlideLine {
  /** the block it is */
  id: ID;
  type: BlockType;
  /** the block's text, as markdown, without the tags that only steer the deck */
  text: string;
  level?: number;
  status?: TaskStatus | null;
  /** a code block's language, a callout's style */
  lang?: string | null;
  url?: string | null;
  /** HTML content for an `artifact` line */
  html?: string | null;
  w?: number | null;
  h?: number | null;
  /** a numbered line's number in its list (lists keep counting across a continued slide) */
  number?: number;
  /** the step it appears at, when the deck reveals lines one at a time (0: with the slide) */
  step: number;
  /** a picture, a video, a sound or a framed page, in place of text */
  media?: Media;
  /** rows and columns: lines typed as | cells |, or the pages a live query found */
  table?: Table;
  /** the whole line is something drawn (a {{macro}}), so it has no bullet */
  widget?: boolean;
  /** said under its breath: "Nothing matches", "and 4 more" */
  quiet?: boolean;
  children: SlideLine[];
}

export interface SlideNote {
  text: string;
  depth: number;
}

export interface Slide {
  /** stable while the page is edited around it: the block it starts at, with a suffix for a continuation */
  id: string;
  /** the line of the page it starts at (null for the title slide of a whole page) */
  blockId: ID | null;
  layout: SlideLayout;
  /** markdown; null on a slide of loose lines */
  title: string | null;
  /** a heading slide's level, 1 to 6; 0 otherwise */
  level: number;
  /** what it belongs to, set small above the title: the heading over a sub-heading, the page over a zoomed line */
  kicker: string | null;
  lines: SlideLine[];
  /** top-level images and videos, taken out of the lines to stand beside or instead of them */
  images: SlideLine[];
  notes: SlideNote[];
  /** how many steps reveal its lines (0: everything shows at once) */
  steps: number;
  /** a slide continued over several: which part this is, of how many */
  part: [number, number] | null;
  /** lines left out because they sit deeper than the deck shows */
  hidden: number;
}

export interface DeckOptions {
  /** reveal each slide's top-level lines one at a time */
  steps: boolean;
  /** leave done and cancelled tasks out */
  hideDone: boolean;
  /** how many levels of lines a slide shows under its title */
  depth: number;
  /** begin with a slide of the page's title */
  titleSlide: boolean;
  /** the deck's theme (src/ui/present/themes.ts, or a plugin's) */
  theme: string;
}

export const DECK_DEFAULTS: DeckOptions = { steps: false, hideDone: false, depth: 3, titleSlide: true, theme: 'auto' };

export interface Deck {
  pageId: ID;
  /** the line presented, when it isn't the whole page */
  rootId: ID | null;
  /** plain text */
  title: string;
  icon: string | null;
  /** the page is a document: its lines are paragraphs, not bullets */
  doc: boolean;
  slides: Slide[];
  options: DeckOptions;
}

/** a page's deck options are a workspace setting, so a deck looks the same for everyone who presents it */
export const deckSettingId = (pageId: ID) => 'deck:' + pageId;

export function deckOptions(store: Store, pageId: ID, over: Partial<DeckOptions> = {}): DeckOptions {
  const saved = store.setting<Partial<DeckOptions>>(deckSettingId(pageId));
  const o = { ...DECK_DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}), ...over };
  return {
    steps: o.steps === true,
    hideDone: o.hideDone === true,
    depth: Number.isFinite(o.depth) ? Math.max(1, Math.min(6, Math.round(Number(o.depth)))) : DECK_DEFAULTS.depth,
    titleSlide: o.titleSlide !== false,
    theme: typeof o.theme === 'string' && o.theme ? o.theme : DECK_DEFAULTS.theme,
  };
}

// ---------------- reading the page ----------------

const SKIP = 'skip';
const NOTES = 'notes';
const NOTE_PREFIX = /^\s*notes?:\s*/i;

/** a line of the page as the deck sees it */
interface Node {
  b: Block;
  text: string;
  note: boolean;
  number?: number;
  media?: Media;
  table?: Table;
  widget?: boolean;
  quiet?: boolean;
  kids: Node[];
}

/** what reading a page needs beyond the page: how to run a live query, and who the members are (for people's names) */
export interface DeckSources {
  /** the lines and pages a `{{query …}}` line finds; without it such a line is shown as written */
  query?: (q: string) => { pages: Page[]; blocks: Block[]; total: number; error?: string };
  members?: Member[];
}

interface Reading extends DeckSources {
  store: Store;
  opts: DeckOptions;
  /** how many embeds deep this is: an embed of a page that embeds a page stops there */
  depth: number;
}

/** how many of a query's results a slide lists, and how many rows of a table it shows */
const RESULTS = 10;

const plain = (text: string) => plainText(parseInline(text)).replace(/\s+/g, ' ').trim();

/** a line's text without the tags that steer the deck, and what they said */
function readMarkers(text: string): { text: string; skip: boolean; note: boolean } {
  let skip = false;
  let note = false;
  let out = text;
  if (text.includes('#')) {
    // from the end, so the spans found first stay where they were
    for (const span of tagSpans(text).reverse()) {
      const k = tagKey(span.v);
      if (k !== SKIP && k !== NOTES) continue;
      if (k === SKIP) skip = true;
      else note = true;
      out = removeTagAt(out, span) ?? out;
    }
  }
  if (NOTE_PREFIX.test(out)) {
    note = true;
    out = out.replace(NOTE_PREFIX, '');
  }
  return { text: out.trim() === '' ? '' : out, skip, note };
}

const hasContent = (b: Block, text: string) =>
  b.type === 'image' || b.type === 'file' ? !!b.url : b.type === 'artifact' ? !!b.html : b.type === 'divider' ? true : text.trim() !== '';

/** the macro a line is, when it's nothing else: `{{query @todo}}` */
function wholeMacro(text: string): { name: string; arg: string } | null {
  if (!text.includes('{{')) return null;
  const nodes = parseInline(text.trim());
  return nodes.length === 1 && nodes[0].t === 'macro' ? { name: nodes[0].name, arg: nodes[0].arg } : null;
}

/** what a line is besides its text: an image, an uploaded video or sound, a player or a framed page */
function mediaOf(b: Block, macro: { name: string; arg: string } | null): Media | undefined {
  if (b.type === 'image') return b.url ? { kind: 'image', src: b.url } : undefined;
  if (b.type === 'file') {
    const kind = fileKind(b.url) ?? fileKind(b.text);
    return b.url && (kind === 'video' || kind === 'audio') ? { kind, src: b.url, label: b.text || undefined } : undefined;
  }
  return macro && MEDIA_MACROS.includes(macro.name) ? (macroMedia(macro.name, macro.arg) ?? undefined) : undefined;
}

/** a line that isn't on the page, said quietly where something was asked for and there's nothing (or more) to show */
const quietly = (at: Block, text: string): Node => ({ b: at, text, note: false, quiet: true, kids: [] });

/** the pages a query found, as a table: the page, then what its collection shows about a page in a list */
function pagesTable(r: Reading, pages: Page[], total: number): Table {
  const shown = pages.slice(0, RESULTS);
  const collections = new Set(shown.map((p) => p.collectionId));
  const c = collections.size === 1 ? r.store.collection(shown[0].collectionId) : undefined;
  const title = (p: Page) => (p.journalDate ? journalTitle(p.journalDate) : p.title || 'Untitled');
  const fields = c ? keyFields(c).filter((f) => f.type !== 'formula' && f.type !== 'file').slice(0, 4) : [];
  const cap = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);
  const head = c ? [cap(c.itemName || 'page'), ...fields.map((f) => f.label)] : ['Page', 'Collection'];
  const rows = shown.map((p) => (c ? [title(p), ...fields.map((f) => displayValues(f, p.props?.[f.id], r.store, r.members ?? []).join(', '))] : [title(p), r.store.collection(p.collectionId)?.name ?? '']));
  // a column nothing is written in says nothing
  const keep = head.map((_, i) => i === 0 || rows.some((row) => row[i]));
  const numeric = fields.map((f) => f.type === 'number');
  return {
    head: head.filter((_, i) => keep[i]),
    rows: rows.map((row) => row.filter((_, i) => keep[i])),
    numeric: [false, ...(c ? numeric : [false])].filter((_, i) => keep[i]),
    note: total > shown.length ? `and ${total - shown.length} more` : undefined,
  };
}

function readLines(r: Reading, pageId: ID, parentId: ID | null, seen = new Set<ID>()): Node[] {
  const { store, opts } = r;
  const out: Node[] = [];
  let n = 0;
  for (const b of store.childrenOf(pageId, parentId)) {
    if (seen.has(b.id)) continue; // a cycle left by a merge
    seen.add(b.id);
    // a code block's text is code: `#notes { … }` in CSS or `notes:` in YAML steers nothing
    const m = b.type === 'code' ? { text: b.text ?? '', skip: false, note: false } : readMarkers(b.text ?? '');
    if (m.skip) continue;
    if (opts.hideDone && b.type === 'task' && (b.status === 'done' || b.status === 'canceled')) continue;
    const macro = b.type === 'text' && !m.note ? wholeMacro(m.text) : null;
    // a live query shows what it finds: lines as lines, pages as a table
    if (macro?.name === 'query' && r.query) {
      const res = r.query(macro.arg.trim() || '@today');
      if (res.error) out.push(quietly(b, `This query can’t be read: ${res.error}`));
      else if (res.pages.length) out.push({ b, text: '', note: false, table: pagesTable(r, res.pages, res.blocks.length ? res.pages.length : res.total), kids: [] });
      if (!res.error && res.blocks.length) {
        // a result under another result is shown under it on the page; here each line stands alone, once
        const found = res.blocks.filter((x) => !x.deleted).slice(0, RESULTS);
        for (const x of found) out.push({ b: x, text: readMarkers(x.text ?? '').text, note: false, kids: [] });
        const more = res.total - res.pages.length - found.length;
        if (more > 0) out.push(quietly(b, `and ${more} more`));
      }
      if (!res.error && !res.pages.length && !res.blocks.length) out.push(quietly(b, 'Nothing matches this query'));
      n = 0;
      continue;
    }
    // an embed shows what it embeds, as if it were written here
    if (macro?.name === 'embed') {
      const target = parseInline(macro.arg)[0];
      const page = target?.t === 'page' ? store.pageByTitle(target.title) : undefined;
      const block = target?.t === 'ref' ? store.block(target.id) : undefined;
      if (r.depth >= 2) continue;
      const deeper = { ...r, depth: r.depth + 1 };
      if (page) out.push(...readLines(deeper, page.id, null));
      else if (block && !block.deleted) out.push({ b: block, text: readMarkers(block.text ?? '').text, note: false, media: mediaOf(block, null), kids: block.collapsed ? [] : readLines(deeper, block.pageId, block.id) });
      else out.push(quietly(b, 'What this embeds isn’t there'));
      n = 0;
      continue;
    }
    // a note takes everything under it, folded or not: the fold is how the page reads, the notes are the speaker's
    const kids = b.collapsed && !m.note ? [] : readLines(r, pageId, b.id, seen);
    if (!hasContent(b, m.text) && !kids.length) continue;
    // a note isn't on the slide, so the list it sits in goes on counting past it
    if (!m.note) n = b.type === 'numbered' ? n + 1 : 0;
    const media = m.note ? undefined : mediaOf(b, macro);
    // a line that is a player has no words of its own: what was typed is its address
    out.push({ b, text: media && macro ? '' : m.text, note: m.note, number: b.type === 'numbered' ? n : undefined, media, widget: !!macro && !media, kids });
  }
  return gatherTables(out);
}

/** A line that holds a markdown table is a table, and so are lines typed as rows of | cells |, one after another. */
function gatherTables(nodes: Node[]): Node[] {
  const isRow = (n: Node) => n.b.type === 'text' && !n.note && !n.kids.length && !n.media && !n.table && isPipeRow(n.text);
  const out: Node[] = [];
  for (let i = 0; i < nodes.length; i++) {
    if (!isRow(nodes[i])) {
      const n = nodes[i];
      const own = n.b.type === 'text' && !n.note && !n.media && !n.table ? textTable(n.text) : null;
      out.push(own ? { ...n, text: '', table: own } : n);
      continue;
    }
    let j = i;
    while (j < nodes.length && isRow(nodes[j])) j++;
    const table = j - i >= 2 ? pipeTable(nodes.slice(i, j).map((n) => n.text)) : null;
    if (table) out.push({ ...nodes[i], text: '', table });
    else out.push(...nodes.slice(i, j));
    i = j - 1;
  }
  return out;
}

// ---------------- slides ----------------

interface Draft {
  id: string;
  blockId: ID | null;
  kind: 'title' | 'heading' | 'line' | 'loose';
  title: string | null;
  level: number;
  kicker: string | null;
  nodes: Node[];
  notes: SlideNote[];
}

/** what a line with children must be for its text to title a slide; anything else is content */
const TITLES: ReadonlySet<BlockType> = new Set<BlockType>(['text', 'task', 'numbered']);

function noteLines(n: Node, depth = 0, out: SlideNote[] = []): SlideNote[] {
  if (n.text.trim()) out.push({ text: n.text, depth });
  for (const k of n.kids) noteLines(k, n.text.trim() ? depth + 1 : depth, out);
  return out;
}

function segment(nodes: Node[], first: Draft | null): Draft[] {
  const drafts: Draft[] = first ? [first] : [];
  /** the slide lines are being added to: a heading's until the next heading or divider, or a run of loose lines */
  let cur: Draft | null = null;
  /** notes written before any slide exists go on the first one */
  let early: SlideNote[] = [];
  const open = (d: Draft, keep: boolean) => {
    if (early.length) (d.notes.push(...early), (early = []));
    drafts.push(d);
    cur = keep ? d : null;
  };
  const walk = (list: Node[], kicker: string | null) => {
    for (const n of list) {
      if (n.note) {
        const to = cur ?? drafts[drafts.length - 1];
        if (to) to.notes.push(...noteLines(n));
        else early.push(...noteLines(n));
        continue;
      }
      if (n.b.type === 'divider') {
        cur = null;
        continue;
      }
      if (n.b.type === 'heading') {
        open({ id: n.b.id, blockId: n.b.id, kind: 'heading', title: n.text, level: n.b.level ?? 1, kicker, nodes: [], notes: [] }, true);
        walk(n.kids, plain(n.text) || kicker);
        continue;
      }
      if (cur?.kind === 'heading') {
        cur.nodes.push(n);
        continue;
      }
      if (n.kids.length && TITLES.has(n.b.type) && n.text.trim()) {
        // its children may hold notes for it; a heading among them is a line here, not a slide
        const notes: SlideNote[] = [];
        const body = n.kids.filter((k) => (k.note ? (notes.push(...noteLines(k)), false) : true));
        open({ id: n.b.id, blockId: n.b.id, kind: 'line', title: n.text, level: 0, kicker, nodes: body, notes }, false);
        continue;
      }
      // loose lines gather; text after an image starts a new slide, so an image closes what it illustrates
      const last = cur?.nodes[cur.nodes.length - 1];
      if (cur?.kind === 'loose' && !(last?.b.type === 'image' && n.b.type !== 'image')) cur.nodes.push(n);
      else open({ id: '~' + n.b.id, blockId: n.b.id, kind: 'loose', title: null, level: 0, kicker, nodes: [n], notes: [] }, true);
    }
  };
  walk(nodes, null);
  if (early.length && drafts[0]) drafts[0].notes.push(...early);
  return drafts;
}

/** the lines a slide shows: at most `depth` levels, counting what's left out */
function toLines(nodes: Node[], depth: number, hidden: { n: number }, level = 0): SlideLine[] {
  const out: SlideLine[] = [];
  for (const n of nodes) {
    if (n.note) continue;
    if (n.b.type === 'divider') continue;
    if (level >= depth) {
      hidden.n += 1 + countAll(n.kids);
      continue;
    }
    out.push({
      id: n.b.id,
      type: n.b.type,
      text: n.text,
      level: n.b.type === 'heading' ? (n.b.level ?? 1) : undefined,
      status: n.b.type === 'task' ? (n.b.status ?? 'todo') : undefined,
      lang: n.b.lang ?? undefined,
      url: n.b.url ?? undefined,
      ...(n.b.type === 'artifact' ? { html: n.b.html ?? null } : {}),
      w: n.b.w ?? undefined,
      h: n.b.h ?? undefined,
      number: n.number,
      step: 0,
      ...(n.media ? { media: n.media } : {}),
      ...(n.table ? { table: n.table } : {}),
      ...(n.widget ? { widget: true } : {}),
      ...(n.quiet ? { quiet: true } : {}),
      children: toLines(n.kids, depth, hidden, level + 1),
    });
  }
  return out;
}

const countAll = (nodes: Node[]): number => nodes.reduce((s, n) => s + (n.note ? 0 : 1 + countAll(n.kids)), 0);

/** notes written under one of a slide's lines, at any depth: they're the slide's too */
function nestedNotes(nodes: Node[], out: SlideNote[] = []): SlideNote[] {
  for (const n of nodes) {
    if (n.note) noteLines(n, 0, out);
    else nestedNotes(n.kids, out);
  }
  return out;
}

/** a figure that stands for itself: 42%, $1.2M, 3×, 10k+ */
const FACT = /^[~≈<>±+\-−]?\s?[$€£¥]?\d[\d.,]*\s?(%|[kmb]|bn|x|×|pp|ms|s|h|d)?\+?$/i;

/** a statement stays a statement up to here; longer and it's a paragraph on a slide */
const STATEMENT_MAX = 280;

function layoutOf(s: Slide, kind: Draft['kind']): SlideLayout {
  if (kind === 'title') return 'title';
  const { lines, images } = s;
  // images and no text: they are the slide, under its title if it has one; with text, they stand beside it
  if (images.length && !lines.length) return images.length === 1 ? 'image' : 'gallery';
  if (images.length) return 'split';
  if (!lines.length) return kind === 'heading' ? 'section' : 'statement';
  const flat = lines.every((l) => !l.children.length);
  if (s.title && flat && lines.length <= 2 && FACT.test(plain(s.title)) && plain(s.title).length <= 12) return 'fact';
  if (lines.length === 1 && lines[0].type === 'quote') return 'quote';
  if (lines.some((l) => l.type === 'code')) return 'code';
  return 'bullets';
}

// How much of a slide a line takes, in lines of text at the size a slide is set in. It decides where a long
// slide is continued; the presenter then fits each slide's text to its stage, so this only needs to be about
// right, and the same everywhere (the app, print, the `get_slides` tool).
const WIDTH = { full: 60, half: 36 };

function weight(l: SlideLine, chars: number, depth = 0): number {
  let w: number;
  if (l.table) w = Math.min(12, l.table.rows.length + (l.table.head ? 1 : 0)) * 1.15 + 0.5;
  else if (l.media) w = l.media.kind === 'audio' ? 1.5 : 5;
  // a chart is as tall as it's drawn, however few rows of data it's written as; a table is a row a line
  else if (l.type === 'code' && l.lang?.toLowerCase() === CHART_LANG) w = 8;
  else if (l.type === 'code' && TABLE_LANGS.includes(l.lang?.toLowerCase() ?? '')) w = Math.min(12, parseTable(l.text, l.lang)?.rows.length ?? 3) * 1.15 + 1.5;
  else if (l.type === 'code') w = Math.min(14, l.text.split('\n').length) + 1;
  else if (l.type === 'image') w = 5;
  else if (l.type === 'artifact') w = 8;
  else w = Math.max(1, Math.ceil(plain(l.text).length / Math.max(16, chars - depth * 4))) * (depth ? 0.85 : 1);
  for (const c of l.children) w += weight(c, chars, depth + 1);
  return w;
}

/** what a slide holds before it's continued, and how far over that it may run before it is */
const CAPACITY = { titled: 9, untitled: 11, code: 15, slack: 1.35 };

function parts(s: Slide): SlideLine[][] {
  const chars = s.images.length ? WIDTH.half : WIDTH.full;
  // code is set small, so a slide holds more of it; a chart or a table written as a code block is drawn, and
  // weighs what it's drawn as
  const drawn = (l: SlideLine) => [CHART_LANG, ...TABLE_LANGS].includes(l.lang?.toLowerCase() ?? '');
  const cap = s.lines.some((l) => l.type === 'code' && !drawn(l)) ? CAPACITY.code : s.title ? CAPACITY.titled : CAPACITY.untitled;
  const ws = s.lines.map((l) => weight(l, chars));
  const total = ws.reduce((a, b) => a + b, 0);
  if (s.lines.length < 2 || total <= cap * CAPACITY.slack) return [s.lines];
  // Each part takes an even share of what's left, worked out again after every part: one line too heavy for
  // any slide takes a part to itself and the rest are still shared out evenly, not one line to a slide.
  const share = (left: number) => left / (left <= cap * CAPACITY.slack ? 1 : Math.ceil(left / cap));
  const out: SlideLine[][] = [];
  let done = 0;
  let acc = 0;
  let target = share(total);
  let cur: SlideLine[] = [];
  s.lines.forEach((l, i) => {
    // close the part when this line would carry it further past its share than leaving it out falls short
    if (cur.length && acc + ws[i] / 2 > target) {
      out.push(cur);
      done += acc;
      cur = [];
      acc = 0;
      target = share(total - done);
    }
    cur.push(l);
    acc += ws[i];
  });
  out.push(cur);
  return out;
}

function finish(d: Draft, opts: DeckOptions): Slide[] {
  const hidden = { n: 0 };
  let lines = toLines(d.nodes, opts.depth, hidden);
  let title = d.title;
  const notes = [...d.notes, ...nestedNotes(d.nodes)];
  // top-level pictures, videos, framed pages and HTML artifacts stand beside the text (or alone), not in the list
  const shown = (l: SlideLine) => (!!l.media && l.media.kind !== 'audio') || (l.type === 'artifact' && !!l.html);
  const images = lines.filter(shown);
  if (images.length) lines = lines.filter((l) => !shown(l));
  // one loose line is the slide: a statement, a quote, or left as it is (code, a callout, a file)
  if (d.kind === 'loose' && !images.length && lines.length === 1 && !lines[0].children.length && TITLES.has(lines[0].type) && !lines[0].widget && !lines[0].table && !lines[0].media && !lines[0].quiet && plain(lines[0].text).length <= STATEMENT_MAX) {
    title = lines[0].text;
    lines = [];
  }
  const base: Slide = { id: d.id, blockId: d.blockId, layout: 'bullets', title, level: d.level, kicker: d.kicker, lines, images, notes, steps: 0, part: null, hidden: hidden.n };
  if (d.kind !== 'title' && !title && !lines.length && !images.length) return [];
  const split = parts(base);
  return split.map((ls, i) => {
    const s: Slide = {
      ...base,
      id: i ? `${d.id}.${i + 1}` : d.id,
      lines: ls,
      // the image goes with the first part; notes and the count of what's hidden with the last
      images: i ? [] : images,
      notes: i === split.length - 1 ? notes : [],
      hidden: i === split.length - 1 ? hidden.n : 0,
      part: split.length > 1 ? [i + 1, split.length] : null,
    };
    s.layout = layoutOf(s, d.kind);
    if (opts.steps && s.lines.length > 1 && (s.layout === 'bullets' || s.layout === 'split' || s.layout === 'code')) {
      s.lines = s.lines.map((l, j) => ({ ...l, step: j + 1 }));
      s.steps = s.lines.length;
    }
    return s;
  });
}

/**
 * The deck a page presents as. `rootId` presents one line and what's under it (a zoomed-in line); `over`
 * overrides the page's saved options.
 */
export function buildDeck(store: Store, pageId: ID, o: { rootId?: ID | null; options?: Partial<DeckOptions> } & DeckSources = {}): Deck {
  const page = store.page(pageId) as Page | undefined;
  const options = deckOptions(store, pageId, o.options);
  const root = o.rootId ? store.block(o.rootId) : undefined;
  const rootId = root && root.pageId === pageId && !root.deleted ? root.id : null;
  const pageTitle = page ? (page.journalDate ? journalTitle(page.journalDate) : page.title.trim() || 'Untitled') : 'Untitled';
  const rootText = root && rootId ? readMarkers(root.text ?? '').text : '';
  const title = rootId ? plain(rootText) || pageTitle : pageTitle;
  const collection = page ? store.collection(page.collectionId) : undefined;
  const parent = page?.parentId ? store.page(page.parentId) : undefined;
  const kicker = rootId ? pageTitle : parent ? parent.title : (collection?.name ?? null);

  const nodes = readLines({ store, opts: options, depth: 0, query: o.query, members: o.members }, pageId, rootId);
  const first: Draft | null = options.titleSlide ? { id: 'title', blockId: rootId, kind: 'title', title: rootId ? rootText || pageTitle : pageTitle, level: 0, kicker, nodes: [], notes: [] } : null;
  const drafts = segment(nodes, first);
  // a page that opens with its own title as a heading doesn't say it twice
  if (first && drafts[1]?.kind === 'heading' && plain(drafts[1].title ?? '').toLowerCase() === title.toLowerCase()) {
    if (drafts[1].nodes.length) (drafts[1].notes.unshift(...first.notes), drafts.shift());
    else (first.notes.push(...drafts[1].notes), drafts.splice(1, 1));
  }
  const slides = drafts.flatMap((d) => finish(d, options));
  return { pageId, rootId, title, icon: page?.icon ?? null, doc: !!page?.docMode, slides, options };
}

/**
 * The slide a line is on: its own, or the one showing it. A line the deck leaves out (a note, a skipped line,
 * one too deep or under a fold) goes to the nearest line before it in the page that is shown.
 */
export function slideOfBlock(deck: Deck, store: Store, blockId: ID): number {
  const holds = (ls: SlideLine[], id: ID): boolean => ls.some((l) => l.id === id || holds(l.children, id));
  const find = (id: ID) => deck.slides.findIndex((s) => s.blockId === id || holds(s.lines, id) || holds(s.images, id));
  const at = find(blockId);
  if (at >= 0) return at;
  const b = store.block(blockId);
  if (!b || b.pageId !== deck.pageId) return -1;
  const order = store.flatten(deck.pageId, deck.rootId).map((r) => r.block.id);
  for (let i = order.indexOf(blockId) - 1; i >= 0; i--) {
    const found = find(order[i]);
    if (found >= 0) return found;
  }
  // nothing shown comes before it: it belongs with the start of the deck
  return order.includes(blockId) || blockId === deck.rootId ? 0 : -1;
}

// ---------------- for agents, plugins and export ----------------

export interface SlideSummary {
  n: number;
  layout: SlideLayout;
  title: string | null;
  /** the line it starts at, for update_block and insert_markdown */
  block: ID | null;
  /** its lines as plain text, indented two spaces a level */
  lines: string[];
  images?: number;
  notes?: string[];
  part?: string;
  hiddenLines?: number;
}

function summaryLines(ls: SlideLine[], depth = 0, out: string[] = []): string[] {
  for (const l of ls) {
    const lang = l.lang?.toLowerCase() ?? '';
    const what = l.table ? 'table' : l.type === 'artifact' ? 'artifact' : l.media ? l.media.kind : l.type === 'code' ? (lang === CHART_LANG ? 'chart' : TABLE_LANGS.includes(lang) ? 'table' : 'code') : '';
    const mark = l.type === 'task' && !what ? (l.status === 'done' ? '[x] ' : '[ ] ') : l.type === 'numbered' ? `${l.number ?? 1}. ` : what ? `(${what}) ` : '';
    const body = l.table
      ? `${(l.table.head ?? l.table.rows[0] ?? []).join(' | ')} · ${l.table.rows.length} row${l.table.rows.length === 1 ? '' : 's'}${l.table.note ? ', ' + l.table.note : ''}`
      : l.media
        ? plain(l.text) || l.media.label || l.media.src.replace(/^https?:\/\//, '').slice(0, 60)
        : l.type === 'code'
          ? l.text.split('\n')[0]
          : plain(l.text);
    out.push('  '.repeat(depth) + mark + body);
    summaryLines(l.children, depth + 1, out);
  }
  return out;
}

/** a deck as plain data: what's on each slide, for an agent checking how a page presents */
export function deckSummary(deck: Deck): { title: string; count: number; slides: SlideSummary[] } {
  return {
    title: deck.title,
    count: deck.slides.length,
    slides: deck.slides.map((s, i) => ({
      n: i + 1,
      layout: s.layout,
      title: s.title === null ? null : plain(s.title),
      block: s.blockId,
      lines: summaryLines(s.lines),
      ...(s.images.length ? { images: s.images.length } : {}),
      ...(s.notes.length ? { notes: s.notes.map((x) => '  '.repeat(x.depth) + plain(x.text)) } : {}),
      ...(s.part ? { part: `${s.part[0]} of ${s.part[1]}` } : {}),
      ...(s.hidden ? { hiddenLines: s.hidden } : {}),
    })),
  };
}

/** how a page becomes slides, for anyone writing one: people (the presenter's help), agents (`get_slides`) and plugin authors */
export const SLIDE_RULES = `A page presents as slides with no extra markup:
- The page title is the first slide.
- A heading starts a slide; what follows it (nested under it or not) is that slide, up to the next heading. A heading with nothing under it is a section slide.
- Where no heading is open, a top-level line with lines under it is a slide (its text is the title, its children the body). Top-level lines with nothing under them share one slide; one alone is a big statement.
- A divider (---) ends a slide.
- A slide shows three levels of lines; a folded line keeps its children off the slide.
- “Note: …” (or a line tagged #notes), with everything under it, is speaker notes for its slide.
- A line tagged #skip is left out with everything under it; on a heading, the whole slide.
- A long slide is continued on the next. Keep a slide to about six lines.
- Layout follows content: one image or video beside text, a lone one full-slide, several as a grid, a lone quote, a figure like 42% as the title with a line under it, a code block.
- Rich lines: an image; an uploaded video or audio file; {{youtube url}}, {{video url}} or {{iframe url}}; an HTML artifact (\`create_artifact\`, or a \`\`\`artifact Title block). A \`\`\`chart block (first line bar, column or line; then "label: value" rows, or CSV under a row of series names; or "query: @Projects @page" and "by: Status" to count pages live). A \`\`\`csv or \`\`\`table block, or lines typed as | cells |, is a table. {{query …}} shows what it finds (lines as lines, pages as a table of their properties) and {{embed …}} shows what it embeds.`;
