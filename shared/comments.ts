// Comments: threads of notes beside the content. A thread is about a line, some words of a line, or a page;
// it never changes what it's about, so a line's text, markdown, history and every query read the same with or
// without comments. People and agents use the same threads (the tools in shared/tools.ts call these).
// docs/comments.md has the decisions behind this.
import type { Block, Comment, ID, Member } from './types';
import type { Store } from './store';
import type { Workspace } from './workspace';
import { uid } from './hlc';
import { extractRefs, parseInline, type Inline } from './inline';
import { cellAt, isTable, moved, readGrid, setCells, writeGrid, type CellAt, type Grid, type Order } from './grid';
import { anchorCell, cellName, findCell } from './cell-anchor';
import { cellWords } from './table-view';

// ---------------- a line as it reads ----------------
// The words a thread is about are kept as the line *reads*: without formatting marks, a link as its label, a
// page link as its title. That's what a person selects and what an agent quotes, and it doesn't change when
// someone makes a word bold. Tokens that aren't prose (a tag, a date, a mention, a block reference) read as
// they're written, since how they're shown depends on the day and on who's looking.

/** one piece of a line: a run of text, or a token that is taken whole */
export interface Seg {
  chip: boolean;
  /** how it reads */
  read: string;
  /** where it starts in the line as it reads */
  at: number;
  /** where it sits in the line's stored text */
  raw: number;
  rawEnd: number;
  /** its stored text */
  src: string;
}

export interface ReadMap {
  read: string;
  segs: Seg[];
  /** it holds something that isn't words (a query, an embed): a thread can only be about the whole line */
  opaque: boolean;
}

export function readMap(text: string): ReadMap {
  const segs: Seg[] = [];
  let read = '';
  let opaque = false;
  const add = (chip: boolean, r: string, raw: number, rawEnd: number) => {
    if (!r && !chip) return;
    segs.push({ chip, read: r, at: read.length, raw, rawEnd, src: text.slice(raw, rawEnd) });
    read += r;
  };
  const walk = (nodes: Inline[]) => {
    for (const n of nodes) {
      switch (n.t) {
        case 'text':
        case 'code':
          add(false, n.v, n.o ?? 0, (n.o ?? 0) + n.v.length);
          break;
        case 'bold':
        case 'italic':
        case 'strike':
        case 'mark':
          walk(n.c);
          break;
        case 'page':
          add(true, n.alias ?? n.title, n.o ?? 0, (n.o ?? 0) + (n.n ?? 0));
          break;
        case 'link':
          add(true, n.label, n.o, n.o + n.n);
          break;
        case 'macro':
          opaque = true;
          add(true, text.slice(n.o, n.o + n.n), n.o, n.o + n.n);
          break;
        default:
          // tag, date, mention, block reference: as written
          add(true, text.slice(n.o ?? 0, (n.o ?? 0) + (n.n ?? 0)), n.o ?? 0, (n.o ?? 0) + (n.n ?? 0));
      }
    }
  };
  walk(parseInline(text));
  return { read, segs, opaque };
}

/** a line as it reads: `**bold** [[Page]]` is "bold Page" */
export const readAs = (text: string) => readMap(text).read;

/** where a position in the line as it reads is in its stored text; a position inside a token is its start (or, for the end of a range, its end) */
export function rawAt(map: ReadMap, pos: number, end = false): number {
  for (const s of map.segs) {
    const stop = s.at + s.read.length;
    if (end ? pos > s.at && pos <= stop : pos >= s.at && pos < stop) return s.chip ? (end ? s.rawEnd : s.raw) : s.raw + (pos - s.at);
  }
  const last = map.segs[map.segs.length - 1];
  return last ? last.rawEnd : 0;
}

/** where some words are in a line: in the line as it reads (`a`, `b`) and in its stored text (`start`, `end`) */
export interface Found {
  a: number;
  b: number;
  start: number;
  end: number;
}

/** Find `quote` in a line as it reads; of several places, the one nearest `near` (a position in the stored text). */
export function locate(text: string | ReadMap, quote: string, near?: number | null): Found | null {
  if (!quote) return null;
  const map = typeof text === 'string' ? readMap(text) : text;
  let best: Found | null = null;
  for (let a = map.read.indexOf(quote); a >= 0; a = map.read.indexOf(quote, a + 1)) {
    const hit = { a, b: a + quote.length, start: rawAt(map, a), end: rawAt(map, a + quote.length, true) };
    if (!best || Math.abs(hit.start - (near ?? 0)) < Math.abs(best.start - (near ?? 0))) best = hit;
  }
  return best;
}

/**
 * Words as they should be kept for a line: as given when the line reads that way, else with the markdown
 * they were copied with taken off (an agent quoting `**all** sign-ups` from the page's markdown). Null when
 * the line doesn't have them either way.
 */
export function quoteFor(text: string, quote: string): string | null {
  const map = readMap(text);
  for (const q of [quote, quote.trim(), readAs(quote), readAs(quote.trim())]) if (q && map.read.includes(q)) return q;
  return null;
}

/** how a thread's quote relates to its line now */
export type AnchorState =
  /** about the whole line (or the page) */
  | 'line'
  /** its words are still in the line */
  | 'words'
  /** the line was edited and no longer has those words: the thread stays on the line and keeps the quote it was written about */
  | 'detached'
  /** the line was deleted */
  | 'gone';

export interface Anchor extends Partial<Found> {
  state: AnchorState;
  /** the cell it's on, in a table; the places of its words are then places in that cell's text */
  cell?: CellAt;
}

/** a table's cells; read once for all the threads on it */
let lastGrid: { text: string; type: string; lang?: string | null; grid: Grid | null } | null = null;
export function gridOf(b: Block | undefined): Grid | null {
  if (!b) return null;
  const { text = '', type, lang } = b;
  if (lastGrid?.text !== text || lastGrid.type !== type || lastGrid.lang !== lang) lastGrid = { text, type, lang, grid: isTable(b) ? readGrid(b) : null };
  return lastGrid.grid;
}

export function anchorOf(block: Block | undefined, c: Pick<Comment, 'blockId' | 'quote' | 'at' | 'cell'>): Anchor {
  if (c.blockId && !block) return { state: 'gone' };
  if (!block) return { state: 'line' };
  const cell = c.cell ? cellOf(block, c) : undefined;
  if (cell === null) return { state: 'detached' };
  const on = cell && { cell };
  if (!c.quote) return { state: 'line', ...on };
  const text = subject(block, cell);
  const q = quoteFor(text, c.quote);
  const hit = q ? locate(text, q, c.at) : null;
  return hit ? { state: 'words', ...hit, ...on } : { state: 'detached', ...on };
}

function cellOf(block: Block, c: Pick<Comment, 'cell'>): CellAt | null {
  const g = gridOf(block);
  return g && c.cell ? findCell(g, c.cell) : null;
}

/** the text a comment's words are in: its cell's, or the whole line's */
function subject(block: Block | undefined, cell: CellAt | null | undefined): string {
  const g = cell ? gridOf(block) : null;
  return g && cell ? cellAt(g, cell) : (block?.text ?? '');
}

/** what to call the cell a thread is on ("Paint · Cost"), or null when it isn't on one */
export const threadCellName = (t: Pick<Thread, 'start' | 'block' | 'anchor'>, read = cellWords) =>
  t.start.cell ? cellName(t.start.cell, gridOf(t.block), t.anchor.cell ?? null, read) : null;

export interface Thread {
  id: ID;
  start: Comment;
  replies: Comment[];
  /** the line it's on, if it's on one and the line still exists */
  block?: Block;
  /** Read alongside the block, so the preview describes the same version as the text. */
  textClock?: string;
  /** the page it's on now: its line's page, which changes when the line moves */
  pageId: ID;
  anchor: Anchor;
  /** the text its words are in: the line's, or its cell's */
  subject: string;
  open: boolean;
  /** when anything was last said in it */
  last: number;
}

export function threadOf(store: Store, id: ID): Thread | undefined {
  const c = store.comment(id);
  if (!c) return undefined;
  const start = c.threadId ? store.comment(c.threadId) : c;
  if (!start) return undefined;
  const block = start.blockId ? store.block(start.blockId) : undefined;
  const replies = store.repliesTo(start.id);
  const anchor = anchorOf(block, start);
  return {
    id: start.id,
    start,
    replies,
    block,
    textClock: block && store.clocks.get('block:' + block.id)?.text,
    pageId: block?.pageId ?? start.pageId,
    anchor,
    subject: subject(block, anchor.cell),
    open: !start.resolvedAt,
    last: replies.length ? replies[replies.length - 1].createdAt : start.createdAt,
  };
}

export type ThreadFilter = 'open' | 'resolved' | 'all';

/** A page's threads in the order of its lines (threads on the page itself first). Threads whose line was deleted are left out. */
export function threadsOnPage(store: Store, pageId: ID, show: ThreadFilter = 'open'): Thread[] {
  const out: Thread[] = [];
  const take = (c: Comment) => {
    if (show !== 'all' && (show === 'open') !== !c.resolvedAt) return;
    const t = threadOf(store, c.id);
    if (t && t.anchor.state !== 'gone') out.push(t);
  };
  for (const c of store.threadStarts({ pageId })) take(c);
  for (const { block } of store.flatten(pageId)) for (const c of store.threadStarts({ blockId: block.id })) take(c);
  return out;
}

/** every thread in the workspace, the one last spoken in first */
export function allThreads(store: Store, show: ThreadFilter = 'open', include?: (start: Comment) => boolean): Thread[] {
  const out: Thread[] = [];
  for (const c of store.comments.values()) {
    if (c.deleted || c.threadId || (include && !include(c))) continue;
    if (show !== 'all' && (show === 'open') !== !c.resolvedAt) continue;
    const t = threadOf(store, c.id);
    if (t && t.anchor.state !== 'gone' && store.page(t.pageId)) out.push(t);
  }
  return out.sort((a, b) => b.last - a.last);
}

// ---------------- writes ----------------
// Comments aren't steps in the undo history of the content: ⌘Z in a line shouldn't take back a note left
// beside it a minute ago. They sync and are attributed like any other write, and never touch a page's
// modified time (nothing on the page changed).

const stamp = (ws: Workspace, isNew: boolean) => {
  const now = Date.now();
  return isNew ? { createdAt: now, updatedAt: now, createdBy: ws.actor.id, updatedBy: ws.actor.id } : { updatedAt: now, updatedBy: ws.actor.id };
};

/** Agent memberships can outlive the person who connected them. Real agent ids
 * carry that principal, while the offline garden sample has a standalone id. */
export function commentAssignees(members: Member[]) {
  const editors = new Set(members.filter(m => !m.isAgent && m.role !== 'reader').map(m => m.id));
  return members.filter(m => {
    if (m.role === 'reader') return false;
    const [, principal, client] = m.id.split(':');
    return !m.isAgent || !client || editors.has(principal);
  });
}

/** Mentions store handles, assignments store ids. Two people may have connected
 * the same client. In that case only the id-based picker can choose between them. */
export function mentionableAssignees(members: Member[]) {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const member of members) {
    const handle = member.handle.toLowerCase();
    if (seen.has(handle)) duplicates.add(handle);
    seen.add(handle);
  }
  return commentAssignees(members).filter(m => !duplicates.has(m.handle.toLowerCase()));
}

export function mentionedAssignees(text: string, members: Member[]) {
  if (!text.includes('@')) return [];
  const handles = new Set(extractRefs(text).mentions.map(h => h.toLowerCase()));
  return mentionableAssignees(members).filter(m => handles.has(m.handle.toLowerCase()));
}

function checkAssignee(ws: Workspace, id: ID) {
  if (!commentAssignees(ws.members).some(m => m.id === id)) throw new Error('Choose a workspace editor or a connected agent');
}

export interface NewThread {
  assignee?: ID;
  /** the line it's about; or `pageId` alone for the page as a whole */
  blockId?: ID | null;
  pageId?: ID;
  text: string;
  quote?: string | null;
  at?: number | null;
  suggest?: string | null;
  /** the cell it's about, in a table */
  cell?: CellAt | null;
}

export function addThread(ws: Workspace, input: NewThread): Comment {
  if (input.assignee !== undefined) checkAssignee(ws, input.assignee);
  const block = input.blockId ? ws.store.block(input.blockId) : undefined;
  if (input.blockId && !block) throw new Error('No such line ' + input.blockId);
  const pageId = block?.pageId ?? input.pageId;
  if (!pageId || !ws.store.pages.get(pageId)) throw new Error('A comment needs a line or a page');
  const grid = gridOf(block);
  const cell = grid && (input.cell ?? (input.quote ? cellsWith(grid, input.quote)[0] : null));
  const text = subject(block, cell);
  // a suggestion for a whole cell is for what it says now
  const asked = input.quote?.trim() ? input.quote : cell && input.suggest != null ? readAs(text) : null;
  // kept as the line reads; words the line doesn't have are kept as given (the thread starts out detached)
  const quote = asked?.trim() ? ((block && quoteFor(text, asked)) ?? asked) : null;
  const id = uid();
  ws.untracked(() =>
    ws.writeRaw('comment', id, {
      pageId,
      blockId: block?.id ?? null,
      ...(cell ? { cell: anchorCell(grid, cell) } : {}),
      threadId: null,
      ...(input.assignee ? { assignee: input.assignee } : {}),
      text: input.text.trim(),
      quote,
      at: quote && block ? (locate(text, quote, input.at)?.start ?? input.at ?? null) : null,
      suggest: input.suggest ?? null,
      // A quote already names the words to replace. For a whole line keep only its version.
      suggestTextClock: block && !cell && !quote && input.suggest != null ? ws.store.clocks.get('block:' + block.id)?.text : undefined,
      resolvedAt: null,
      resolvedBy: null,
      deleted: null,
      ...stamp(ws, true),
    }),
  );
  return ws.store.comments.get(id)!;
}

/** the cells that have some words, as they read: those saying exactly that, if any do */
export function cellsWith(g: Grid, quote: string): CellAt[] {
  const all = g.rows.flatMap((r, row) => r.flatMap((text, col) => (quoteFor(text, quote) ? [{ row, col }] : [])));
  const exact = all.filter((at) => readAs(cellAt(g, at)).trim() === readAs(quote).trim());
  return exact.length ? exact : all;
}

/**
 * As a table changes on this device: comments go with their cells. Most are found again by their words as they are; one
 * that would now be taken for another cell's, or lost, gets the words around it now. Unlike what a comment says, that's
 * part of the edit, so undoing the edit puts it back too.
 */
export function keepCells(ws: Workspace, blockId: ID, before: Grid, after: Grid, order: Order) {
  for (const c of ws.store.threadStarts({ blockId })) {
    if (!c.cell) continue;
    const was = findCell(before, c.cell);
    const to = was && moved(order, was);
    if (!to) continue;
    const found = findCell(after, c.cell);
    if (found?.row !== to.row || found.col !== to.col) ws.writeRaw('comment', c.id, { cell: anchorCell(after, to) });
  }
}

/** Reply in a thread (`threadId` may be any comment in it). Replying to a resolved thread reopens it. */
export function addReply(ws: Workspace, threadId: ID, text: string, assignee?: ID): Comment {
  if (assignee !== undefined) checkAssignee(ws, assignee);
  const t = threadOf(ws.store, threadId);
  if (!t) throw new Error('No such comment thread ' + threadId);
  const id = uid();
  ws.untracked(() => {
    ws.writeRaw('comment', id, { pageId: t.start.pageId, blockId: t.start.blockId, threadId: t.id, text: text.trim(), deleted: null, ...stamp(ws, true) });
    // A reply may hand the thread back. Omission leaves even a concurrent assignment alone.
    if (t.start.resolvedAt || assignee) ws.writeRaw('comment', t.id, {
      ...(t.start.resolvedAt ? { resolvedAt: null, resolvedBy: null } : {}),
      ...(assignee ? { assignee } : {}),
    });
  });
  return ws.store.comments.get(id)!;
}

export function assignThread(ws: Workspace, threadId: ID, assignee: ID | null) {
  const t = threadOf(ws.store, threadId);
  if (!t || !t.open) throw new Error('Choose an open thread');
  if (assignee !== null) checkAssignee(ws, assignee);
  ws.untracked(() => ws.writeRaw('comment', t.id, { assignee }));
}

export function setResolved(ws: Workspace, threadId: ID, resolved: boolean) {
  const t = threadOf(ws.store, threadId);
  if (!t || !t.start.resolvedAt === !resolved) return;
  ws.untracked(() => ws.writeRaw('comment', t.id, resolved ? { resolvedAt: Date.now(), resolvedBy: ws.actor.id } : { resolvedAt: null, resolvedBy: null }));
}

export function editComment(ws: Workspace, id: ID, text: string) {
  if (!ws.store.comment(id)) return;
  ws.untracked(() => ws.writeRaw('comment', id, { text: text.trim(), editedAt: Date.now(), ...stamp(ws, false) }));
}

/** Delete one comment; deleting the one that starts a thread deletes the thread. */
export function removeComment(ws: Workspace, id: ID) {
  if (!ws.store.comment(id)) return;
  ws.untracked(() => ws.writeRaw('comment', id, { deleted: true, ...stamp(ws, false) }));
}

export interface SuggestionReview {
  /** Exact markdown being replaced, or the original quote when it no longer matches. */
  before: string;
  /** The resulting line, including everything outside the replacement. */
  next: string | null;
  problem?: 'legacy' | 'changed' | 'detached' | 'ambiguous' | 'formatting';
}

export function reviewSuggestion(t: Thread): SuggestionReview | null {
  const { suggest, quote, suggestTextClock } = t.start;
  if (suggest == null || !t.block) return null;
  const text = t.subject;
  if (t.start.cell) {
    // the cell is changed on its own, and the rest of the table stays as it is now
    const { cell } = t.anchor;
    if (!cell) return { before: quote ?? '', next: null, problem: 'detached' };
    const inCell = quote ? replaceQuote(t, text, quote, suggest) : text.trim() ? { before: text, next: null, problem: 'changed' as const } : { before: '', next: suggest };
    return { ...inCell, next: inCell.next === null ? null : writeGrid(t.block, setCells(gridOf(t.block)!, cell, [[inCell.next]])) };
  }
  if (!quote) {
    // Never infer a base from the time a comment was posted or first viewed on this device.
    if (!suggestTextClock) return { before: text, next: null, problem: 'legacy' };
    if (suggestTextClock !== t.textClock) return { before: text, next: null, problem: 'changed' };
    return { before: text, next: suggest };
  }
  return replaceQuote(t, text, quote, suggest);
}

function replaceQuote(t: Thread, text: string, quote: string, suggest: string): SuggestionReview {
  const { state, start, end } = t.anchor;
  const read = readAs(text);
  if (state !== 'words' || start === undefined || end === undefined || read.slice(t.anchor.a, t.anchor.b) !== quote)
    return { before: quote, next: null, problem: 'detached' };
  // The nearest match is enough to draw a highlight, but not to edit repeated words.
  if (read.indexOf(quote) !== read.lastIndexOf(quote)) return { before: quote, next: null, problem: 'ambiguous' };

  // Include paired marks when a quote crosses a formatting boundary. Check the result too:
  // deleting all the words inside **bold** must not leave four bare asterisks.
  const expected = read.slice(0, t.anchor.a) + readAs(suggest) + read.slice(t.anchor.b);
  const marks = /[*_~=`]/;
  for (let l = 0; l <= 2; l++) {
    for (let r = 0; r <= 2; r++) {
      const from = start - l;
      const to = end + r;
      if (from < 0 || to > text.length) continue;
      if ([...text.slice(from, start), ...text.slice(end, to)].some((ch) => !marks.test(ch))) continue;
      const before = text.slice(from, to);
      if (readAs(before) !== quote) continue;
      const next = text.slice(0, from) + suggest + text.slice(to);
      if (readAs(next) === expected) return { before, next };
    }
  }
  return { before: quote, next: null, problem: 'formatting' };
}

export function suggestedText(t: Thread): string | null {
  return reviewSuggestion(t)?.next ?? null;
}

/** Recheck against the live replica, even when the button was drawn before the last edit. */
export function acceptSuggestion(ws: Workspace, threadId: ID, reviewed?: { before: string; suggest: string }): boolean {
  const t = threadOf(ws.store, threadId);
  if (!t?.open || !t.block || ws.readOnly) return false;
  const review = reviewSuggestion(t);
  if (review?.next == null || (reviewed && (review.before !== reviewed.before || t.start.suggest !== reviewed.suggest))) return false;
  ws.updateBlock(t.block.id, { text: review.next }, 'suggestion:' + t.id);
  setResolved(ws, t.id, true);
  return true;
}
