import { storageNamespace } from '../../../shared/identity';
// What the comments UI is showing: the thread in focus, a thread being started, and, where there's no room
// for threads in the margin, the popover that shows a line's threads instead.
import { app } from '../../client/app';
import { Observable } from '../../client/observable';
import { quoteOfSelection } from './anchors';
import { rowContent } from './highlights';
import { colorFor } from '../../../shared/protocol';
import { anchorOf, commentAssignees, gridOf, threadOf, type Thread } from '../../../shared/comments';
import { anchorCell, findCell } from '../../../shared/cell-anchor';
import type { CellAt } from '../../../shared/grid';
import type { Block, CellAnchor } from '../../../shared/types';

/** A connected agent can share its display name with another person's agent. */
export function assignmentChoices() {
  const members = app.members();
  const names = new Map(members.map(m => [m.id, m.name]));
  return commentAssignees(members).map(m => {
    const [, person, client] = m.id.split(':');
    // a background agent is the workspace's, not one person's
    const owner = m.isAgent && !client?.startsWith('bg-') && names.get(person);
    const suffix = owner ? ` (agent for ${owner})` : m.isAgent ? ' (agent)' : '';
    return { id: m.id, label: `${m.id === app.me.id ? 'Me' : m.name}${suffix} · @${m.handle}` };
  });
}

export interface Draft {
  /** the outline it was started from */
  key: string;
  pageId: string;
  blockId: string | null;
  quote: string | null;
  at: number | null;
  /** the cell it's about, in a table; it may move while the comment is being written */
  cell?: CellAnchor | null;
}

export interface Pop {
  key: string;
  pageId: string;
  blockId: string | null;
  /** in a table, whose threads: a cell's, or (null) those on the table as a whole. Not given: all the line's. */
  cell?: CellAnchor | null;
  x: number;
  y: number;
  /** the top of what it opens under, to open above that instead where there's no room below */
  top?: number;
}

export interface CommentsUI {
  /** the thread whose card is in focus */
  active: string | null;
  /** the thread whose reply box should take the keyboard (it was asked for from a line's marker or the shortcut; a click in a line's words leaves the keyboard in the line) */
  focus: string | null;
  draft: Draft | null;
  /** no room for the margin: a popover of one line's threads (or all the page's, without a line) */
  pop: Pop | null;
  /** pages (by id) whose resolved threads are showing too */
  resolved: string[];
  /** outlines (by key) whose margin of threads is open */
  open: Record<string, boolean>;
}

export const commentsUI = new Observable<CommentsUI>({ active: null, focus: null, draft: null, pop: null, resolved: [], open: {} });

// ---- the margin: open, or collapsed to a strip of markers ----
// A panel with room for the page and its threads side by side is `roomy`. In a `narrow` one the page narrows
// to make room for an open margin; in a `slim` one (two pages side by side on a laptop) the margin is
// narrower too. Below that it's `tight`: there's no margin, and a line's threads open over the page (a
// popover, or a sheet on a phone). The widths are the ones the stylesheet uses (--page-w, --margin-room).

export type Room = 'roomy' | 'narrow' | 'slim' | 'tight';
const PAGE_W = 820;
const MARGIN = 300;
const MARGIN_SLIM = 264;
/** the narrowest a page gets beside an open margin: about a phone's width */
const PAGE_MIN = 320;
export const roomFor = (width: number): Room => (width >= PAGE_W + MARGIN ? 'roomy' : width >= 420 + MARGIN ? 'narrow' : width >= PAGE_MIN + MARGIN_SLIM ? 'slim' : 'tight');
/** which of the two remembered choices a panel's room falls under: plenty, or the page has to give some up */
export const prefKey = (room: Room): 'roomy' | 'narrow' => (room === 'roomy' ? 'roomy' : 'narrow');

const PREF = `${storageNamespace}:comments:margin`;
/** How this device last left the margin, for each amount of room: open where there's plenty, collapsed where the page would have to shrink. */
export function marginPref(): { roomy: boolean; narrow: boolean } {
  try {
    const v = JSON.parse(localStorage.getItem(PREF) ?? '{}') as Record<string, unknown>;
    return { roomy: typeof v.roomy === 'boolean' ? v.roomy : true, narrow: typeof v.narrow === 'boolean' ? v.narrow : false };
  } catch {
    return { roomy: true, narrow: false };
  }
}

function marginRoom(key: string): Room {
  // Earlier days in the journal share today's panel but have no margin of their own.
  // Only a mounted rail for this outline can show a draft. Otherwise use the popover.
  const rail = document.querySelector<HTMLElement>(`.crail[data-key="${CSS.escape(key)}"]`);
  return roomFor(rail?.closest<HTMLElement>('.panel-scroll')?.clientWidth ?? 0);
}

/**
 * Open or collapse an outline's margin. `remember`: it's the person's own choice, kept for panels with this
 * much room (the margin opening for a new thread of theirs, or closing because the panel got too small, isn't).
 */
export function setMargin(key: string, open: boolean, remember = false) {
  const room = marginRoom(key);
  if (open && room === 'tight') return false;
  if (remember && room !== 'tight') {
    try {
      localStorage.setItem(PREF, JSON.stringify({ ...marginPref(), [prefKey(room)]: open }));
    } catch {
      /* private mode: it just isn't remembered */
    }
  }
  const cur = commentsUI.get();
  if (!!cur.open[key] !== open) commentsUI.update({ open: { ...cur.open, [key]: open } });
  return true;
}

export function setActive(id: string | null) {
  if (commentsUI.get().active !== id) commentsUI.update({ active: id, focus: null });
}

export function cancelDraft() {
  if (commentsUI.get().draft) commentsUI.update({ draft: null });
}

const rowEl = (key: string, blockId: string) =>
  [...document.querySelectorAll<HTMLElement>(`.row[data-id="${CSS.escape(blockId)}"]`)].find((r) => r.dataset.key === key) ?? null;

/** Return from a draft or reply without replacing a live widget with its source or title. */
export function returnToCommentLine(key: string, blockId: string, cell?: CellAnchor | null) {
  const row = rowEl(key, blockId);
  if (!row || app.readOnly.get()) return;
  const grid = gridOf(app.store.block(blockId));
  if (grid) {
    const at = cell && findCell(grid, cell);
    return at ? app.editCell(key, blockId, at) : app.select(key, [blockId]);
  }
  const content = row.querySelector('.content');
  if (content?.matches('.widget, .code-drawn')) {
    row.querySelector<HTMLButtonElement>(':scope > .cmark')?.focus({ preventScroll: true });
    return;
  }
  app.edit(key, blockId, -1);
}

/** where a line's popover opens: under its marker, or under the line */
function anchorPoint(key: string, blockId: string | null): { x: number; y: number } {
  const row = blockId ? rowEl(key, blockId) : null;
  const r = (row?.querySelector('.cmark') ?? row ?? document.querySelector('.title-menu'))?.getBoundingClientRect();
  return r ? { x: Math.max(8, r.right - 340), y: r.bottom + 4 } : { x: innerWidth / 2 - 170, y: 120 };
}

/**
 * The words highlighted in a line (and the row they're in), as a thread keeps them. Null when nothing is
 * highlighted, or what is isn't in one line of a page that takes comments.
 */
export function pickedWords(): { key: string; blockId: string; quote: string; at: number; range: Range } | null {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || sel.isCollapsed) return null;
  const rowOf = (n: Node | null) => (n instanceof Element ? n : n?.parentElement)?.closest<HTMLElement>('.row[data-id][data-key]') ?? null;
  const row = rowOf(sel.anchorNode);
  // lines that take comments draw a marker (Outliner.tsx): an embedded query's rows, say, don't
  if (!row || rowOf(sel.focusNode) !== row || !row.querySelector(':scope > .cmark')) return null;
  const key = row.dataset.key!;
  const block = app.store.block(row.dataset.id);
  const host = block && rowContent(key, block.id);
  if (!block || !host || !host.contains(sel.anchorNode)) return null;
  const picked = quoteOfSelection(host, block.text ?? '', sel);
  return picked && { key, blockId: block.id, ...picked, range: sel.getRangeAt(0) };
}

/**
 * Show a line's threads: in the margin when the page has one (the line's first thread takes focus, or a new
 * one is started when it has none), otherwise in a popover under the line. With words of the line
 * highlighted, it's a new thread about those words.
 */
export function openLineComments(key: string, pageId: string, blockId: string, opts: { quote?: string | null; at?: number | null; fresh?: boolean } = {}) {
  if (opts.quote === undefined && !app.readOnly.get()) {
    const picked = pickedWords();
    if (picked && picked.key === key && picked.blockId === blockId) opts = { quote: picked.quote, at: picked.at, fresh: true };
  }
  const block = app.store.block(blockId);
  if (block && gridOf(block)) return openTableComments(key, block, null, { fresh: opts.fresh });
  const open = app.store.threadStarts({ blockId }).filter((c) => !c.resolvedAt);
  const draft: Draft | null = opts.fresh || !open.length ? (app.readOnly.get() ? null : { key, pageId, blockId, quote: opts.quote ?? null, at: opts.at ?? null }) : null;
  // pressing a line's marker (or starting a thread) is asking to see threads: the margin opens where there's room for one
  const active = draft ? null : open[0].id;
  if (setMargin(key, true, true)) commentsUI.update({ draft, active, focus: active, pop: null });
  else commentsUI.update({ draft, active, focus: active, pop: { key, pageId, blockId, ...anchorPoint(key, blockId) } });
}

// ---- in a table: on one cell, or on the whole of it. There's no button beside one: they're started from its menus. ----

/** the open threads on a cell, or with null on the table itself (those whose cell is gone too) */
export function cellThreads(b: Block, at: CellAt | null): Thread[] {
  return app.store.threadStarts({ blockId: b.id }).filter((c) => {
    if (c.resolvedAt) return false;
    const { cell } = anchorOf(b, c);
    return at ? cell?.row === at.row && cell.col === at.col : !cell;
  }).map((c) => threadOf(app.store, c.id)!);
}

/** what's drawn of a table in an outline: a cell, or the mark of the comments on all of it, or the table */
export function tablePart(key: string, blockId: string, at: CellAt | null): HTMLElement | null {
  const host = rowEl(key, blockId)?.querySelector<HTMLElement>('.rich-table');
  const table = host?.querySelector('table');
  const el = at ? table?.rows[at.row]?.cells[at.col] : (host?.querySelector<HTMLElement>('.table-mark') ?? table);
  // a row that's filtered out has no place on the page
  return (el?.getClientRects().length ? el : table) ?? null;
}

/**
 * Show the comments on a cell or on a whole table, or start one. They open beside what they're about: the page doesn't
 * narrow for them, which would squeeze the table. A margin that's open already shows them there.
 */
export function openTableComments(key: string, b: Block, at: CellAt | null, opts: { fresh?: boolean; thread?: string } = {}) {
  const grid = gridOf(b);
  if (!grid) return;
  const here = cellThreads(b, at);
  const cell = at && anchorCell(grid, at);
  const start = (opts.fresh || !here.length) && !app.readOnly.get();
  if (!start && !here.length) return;
  const draft: Draft | null = start ? { key, pageId: b.pageId, blockId: b.id, quote: null, at: null, cell } : null;
  const active = start ? null : (opts.thread ?? here[0].id);
  const r = tablePart(key, b.id, at)?.getBoundingClientRect();
  const margin = commentsUI.get().open[key];
  // a table taller than the window: at its top, where it's being read from
  const long = r && !at && r.height > innerHeight / 2;
  commentsUI.update({
    draft, active, focus: active,
    pop: margin ? null : { key, pageId: b.pageId, blockId: b.id, cell, x: r?.left ?? innerWidth / 2 - 170, y: r ? (long ? Math.max(60, r.top) + 32 : r.bottom + 4) : 120, top: long ? undefined : r?.top },
  });
}

/** Show a page's threads (the page menu's Comments, the strip's button): the margin where there's room, else all of them over the page. */
export function openPageComments(key: string, pageId: string) {
  if (setMargin(key, true, true)) commentsUI.update({ pop: null });
  else commentsUI.update({ pop: { key, pageId, blockId: null, ...anchorPoint(key, null) }, draft: null });
}

/** start a thread on the page as a whole */
export function commentOnPage(key: string, pageId: string) {
  if (app.readOnly.get()) return;
  const draft: Draft = { key, pageId, blockId: null, quote: null, at: null };
  if (setMargin(key, true, true)) commentsUI.update({ draft, active: null, pop: null });
  else commentsUI.update({ draft, active: null, pop: { key, pageId, blockId: null, ...anchorPoint(key, null) } });
}

/**
 * Comment on what's selected (⌘⌥M): the words highlighted in a line, else the line being edited, else the
 * first selected line.
 */
export function commentOnSelection(): boolean {
  if (app.readOnly.get()) return false;
  const picked = pickedWords();
  if (picked) {
    const block = app.store.block(picked.blockId)!;
    openLineComments(picked.key, block.pageId, block.id, { quote: picked.quote, at: picked.at, fresh: true });
    return true;
  }
  const ui = app.ui.get();
  if (ui.editing?.cell) {
    // where cells take comments their table says so
    const { key, blockId, cell } = ui.editing;
    const table = app.store.block(blockId);
    if (!table || !rowEl(key, blockId)?.querySelector('.table-line[data-comments]')) return false;
    openTableComments(key, table, cell, { fresh: true });
    return true;
  }
  const node = window.getSelection()?.anchorNode;
  const row = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('.row[data-id][data-key]');
  let key = row?.dataset.key;
  let blockId = row?.dataset.id;
  if (!blockId && ui.editing) ({ key, blockId } = ui.editing);
  if (!blockId && ui.selection?.ids.length) (key = ui.selection.key), (blockId = ui.selection.ids[0]);
  const block = app.store.block(blockId);
  if (!block || !key) return false;
  openLineComments(key, block.pageId, block.id, { quote: null, fresh: true });
  return true;
}

/** who wrote something, as a person reads it */
export function author(actor: string | undefined): { name: string; agent: boolean; color: string; me: boolean } {
  const id = actor ?? '';
  const agent = id.startsWith('agent:');
  const m = app.members().find((x) => x.id === id);
  const me = id === app.me.id;
  const name = m?.name ?? (me ? app.me.name : agent ? (id.split(':').pop() ?? 'Agent') : 'Someone');
  return { name, agent: agent || !!m?.isAgent, color: agent || m?.isAgent ? '#8e4ec6' : (m?.color ?? colorFor(id)), me };
}
