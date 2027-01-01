// Sorting and filtering a table. Sorting puts the rows in another order for everyone, as a spreadsheet does. A filter
// only leaves rows out of what's drawn: the text keeps every row, and so do copies, exports and agents.
import type { ColumnFilter } from './types';
import { parseDate } from './dates';
import { parseInline, plainText } from './inline';
import { readNumber } from './rich';
import { cellAt, gridWidth, type CellAt, type Grid, type Order, moved } from './grid';
import { nearest } from './cell-anchor';

/** what a cell says, without its marks */
export const cellWords = (cell: string) => plainText(parseInline(cell)).replace(/\s+/g, ' ').trim();

export type ColumnKind = 'number' | 'date' | 'text';
const KINDS = ['number', 'date', 'text'] as const;

interface Value {
  /** place in KINDS */
  kind: number;
  /** the number, or the date as YYYY-MM-DD */
  key: number | string;
  words: string;
}

function valueOf(cell: string): Value | null {
  const words = cellWords(cell);
  if (!words) return null;
  const n = readNumber(words);
  if (n !== null) return { kind: 0, key: n, words };
  // Only with its year. "May" is a name as often as a month, and "Friday" is another day next week.
  const day = /\b\d{4}\b/.test(words) ? parseDate(words)?.from : undefined;
  return day ? { kind: 1, key: day, words } : { kind: 2, key: words, words };
}

const column = (g: Grid, col: number) => g.rows.slice(1).map((r) => r[col] ?? '');

/** what a column holds, when every cell with something in it is one */
export function columnKind(g: Grid, col: number): ColumnKind {
  const kinds = new Set(column(g, col).map(valueOf).filter((v) => v !== null).map((v) => v.kind));
  return kinds.size === 1 ? KINDS[[...kinds][0]] : 'text';
}

const letters = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** numbers, then dates, then words */
const compare = (a: Value, b: Value) => a.kind - b.kind || (a.kind === 2 ? letters.compare(a.words, b.words) : a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

/** The rows in order of a column. The header stays, rows that are equal keep their order, and blanks go last either way. */
export function sortRows(g: Grid, col: number, desc: boolean): number[] {
  const rows = column(g, col).map((c, i) => ({ i: i + 1, v: valueOf(c) }));
  rows.sort((a, b) => (a.v && b.v ? (desc ? -1 : 1) * compare(a.v, b.v) : a.v ? -1 : b.v ? 1 : 0) || a.i - b.i);
  return [0, ...rows.map((r) => r.i)];
}

// ---------------- filtering ----------------

/** the column a filter is on, or -1 when there's none by that name any more: then it hides nothing */
export const filterColumn = (g: Grid, f: ColumnFilter) => nearest(gridWidth(g), f.at, (i) => (g.rows[0][i] ?? '').trim() === f.head);

export const filterOf = (g: Grid, filters: ColumnFilter[] | null | undefined, col: number) => filters?.find((f) => filterColumn(g, f) === col);

/** whether a value is ticked in a filter's list */
export const ticked = (f: ColumnFilter | undefined, words: string) => (f?.is ? f.is.includes(words) : !f?.not?.includes(words));

/** how a cell reads where it's shown: a person's name rather than their handle, say */
type Read = (cell: string) => string;

function within(f: ColumnFilter, cell: string, read: Read): boolean {
  if (f.has && !read(cell).toLowerCase().includes(f.has.trim().toLowerCase())) return false;
  if (!f.min && !f.max) return true;
  const v = valueOf(cell);
  if (!v || v.kind === 2) return false;
  const edge = (s: string) => (v.kind ? s : (readNumber(s) ?? NaN));
  return !(f.min && !(v.key >= edge(f.min))) && !(f.max && !(v.key <= edge(f.max)));
}

/** the rows left out; never the header */
export function hiddenRows(g: Grid, filters: ColumnFilter[] | null | undefined, read: Read = cellWords): Set<number> {
  const out = new Set<number>();
  for (const f of filters ?? []) {
    const col = filterColumn(g, f);
    if (col < 0) continue;
    for (let i = 1; i < g.rows.length; i++) {
      const cell = g.rows[i][col] ?? '';
      if (!out.has(i) && !(ticked(f, cellWords(cell)) && within(f, cell, read))) out.add(i);
    }
  }
  return out;
}

export interface Choice {
  words: string;
  /** one of the cells that says it */
  cell: string;
  count: number;
}

/** The values of a column to tick, in order, blank last: those in rows the other filters and this one's words or range leave. */
export function choices(g: Grid, filters: ColumnFilter[] | null | undefined, col: number, read: Read = cellWords): Choice[] {
  const own = filterOf(g, filters, col);
  const rest = [...(filters ?? []).filter((f) => f !== own), ...(own ? [{ ...own, is: undefined, not: undefined }] : [])];
  const hidden = hiddenRows(g, rest, read);
  const found = new Map<string, Choice>();
  for (const i of sortRows(g, col, false)) {
    if (!i || hidden.has(i)) continue;
    const cell = cellAt(g, { row: i, col });
    const words = cellWords(cell);
    found.set(words, { words, cell, count: (found.get(words)?.count ?? 0) + 1 });
  }
  return [...found.values()];
}

/** a column's filter with some of it changed; one that no longer asks for anything is dropped */
export function withFilter(g: Grid, filters: ColumnFilter[] | null | undefined, col: number, patch: Partial<ColumnFilter> | null): ColumnFilter[] | null {
  const own = filterOf(g, filters, col);
  const next: ColumnFilter = { ...own, head: cellAt(g, { row: 0, col }).trim(), at: col, ...patch };
  for (const k of ['is', 'not', 'has', 'min', 'max'] as const) if (next[k] === undefined || next[k] === '' || (k === 'not' && !next.not?.length)) delete next[k];
  // those whose column is gone go too
  const rest = (filters ?? []).filter((f) => f !== own && filterColumn(g, f) >= 0);
  const out = patch && Object.keys(next).length > 2 ? [...rest, next] : rest;
  return out.length ? out : null;
}

export function toggled(f: ColumnFilter | undefined, words: string): Partial<ColumnFilter> {
  const on = ticked(f, words);
  if (f?.is) return { is: on ? f.is.filter((w) => w !== words) : [...f.is, words] };
  return { not: on ? [...(f?.not ?? []), words] : (f?.not ?? []).filter((w) => w !== words) };
}

/** Filters after a change to the table: each goes with its column, renamed or moved, and is dropped with it. */
export function keepFilters(before: Grid, after: Grid, filters: ColumnFilter[], order: Order): ColumnFilter[] | null {
  const out = filters.flatMap((f) => {
    const col = filterColumn(before, f);
    const to: CellAt | null = col < 0 ? null : moved({ cols: order.cols }, { row: 0, col });
    if (!to) return [];
    const head = cellAt(after, { row: 0, col: to.col }).trim();
    return head === f.head && to.col === f.at ? [f] : [{ ...f, head, at: to.col }];
  });
  return out.length ? out : null;
}
