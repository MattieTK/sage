// The words a thread is about are tinted with the CSS Custom Highlight API: ranges over the text that's
// already on the page, in a line being read and in the line being edited alike. Nothing is added to the DOM
// or to the line's text, so the editor, copy and paste, and the stored markdown never see a comment.
//
import { lineMap, rangeOf } from './anchors';

export interface Tint {
  thread: string;
  key: string;
  blockId: string;
  /** the line's stored text, which `a` and `b` are places in (as it reads) */
  text: string;
  /** the words; without them the whole line, which is only tinted while its thread is in focus */
  a?: number;
  b?: number;
  /** the cell the words are in, in a table; `text` is then the cell's. A whole cell, or a whole table, is marked by the table itself (TableNotes.tsx). */
  cell?: { row: number; col: number };
  active: boolean;
}

interface Painted {
  thread: string;
  range: Range;
  active: boolean;
}

const owners = new Map<string, Painted[]>();
const supported = typeof CSS !== 'undefined' && 'highlights' in CSS && typeof Highlight !== 'undefined';

export function rowContent(key: string, blockId: string): HTMLElement | null {
  for (const row of document.querySelectorAll<HTMLElement>(`.row[data-id="${CSS.escape(blockId)}"]`)) if (row.dataset.key === key) return row.querySelector<HTMLElement>('.content');
  return null;
}

function rangeFor(host: HTMLElement, t: Tint): Range | null {
  if (t.a === undefined || t.b === undefined) {
    const range = document.createRange();
    range.selectNodeContents(host);
    return range.collapsed ? null : range;
  }
  const lm = lineMap(host, t.text);
  return lm && rangeOf(lm, t.a, t.b);
}

function repaint() {
  if (!supported) return;
  const all = new Highlight();
  const active = new Highlight();
  for (const list of owners.values()) for (const p of list) (p.active ? active : all).add(p.range);
  CSS.highlights.set('sage-comment', all);
  CSS.highlights.set('sage-comment-active', active);
}

/** Tint an owner's threads (a page in a panel). Lines that aren't on screen (folded away) are skipped. */
export function paint(owner: string, tints: Tint[]) {
  const list: Painted[] = [];
  for (const t of tints) {
    if (t.a === undefined && !t.active) continue;
    const line = rowContent(t.key, t.blockId);
    if (t.a === undefined && line?.querySelector(':scope > .rich-table')) continue;
    const host = t.cell ? line?.querySelector('table')?.rows[t.cell.row]?.cells[t.cell.col]?.querySelector<HTMLElement>('.cell') : line;
    const range = host && rangeFor(host, t);
    if (range) list.push({ thread: t.thread, range, active: t.active });
  }
  owners.set(owner, list);
  repaint();
}

export function unpaint(owner: string) {
  owners.delete(owner);
  repaint();
}

/** the thread whose words are under a point, if any (a click in commented text brings its thread forward) */
export function threadAtPoint(owner: string, x: number, y: number): string | null {
  const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  let node: Node | null = null;
  let off = 0;
  const p = doc.caretPositionFromPoint?.(x, y);
  if (p) (node = p.offsetNode), (off = p.offset);
  else {
    const r = doc.caretRangeFromPoint?.(x, y);
    if (r) (node = r.startContainer), (off = r.startOffset);
  }
  if (!node) return null;
  for (const p of owners.get(owner) ?? []) {
    try {
      if (p.range.isPointInRange(node, off)) return p.thread;
    } catch {
      /* a range whose nodes were replaced since */
    }
  }
  return null;
}
