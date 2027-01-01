// Which cell of a table a comment is on. A table is one text, so its cells have no ids: a cell is kept as the words
// of its row and the name of its column, and found again by them, as a comment on some words of a line finds its words.
// Sorting, moving and adding rows, and most edits, lead back to the same cell by themselves. Where they wouldn't, the
// device making the change knows where the cell went and writes down its words again (`keepCells` in comments.ts).
import type { CellAnchor } from './types';
import { cellAt, gridWidth, type CellAt, type Grid } from './grid';

/** a row is kept to be recognised, not to be read */
const WIDE = 24;
const LONG = 120;
const words = (row: string[]) => row.slice(0, WIDE).map((c) => c.trim().slice(0, LONG));

export function anchorCell(g: Grid, at: CellAt): CellAnchor {
  return { row: at.row ? words(g.rows[at.row] ?? []) : [], head: (g.rows[0]?.[at.col] ?? '').trim(), at: [at.row, at.col], size: [g.rows.length, gridWidth(g)] };
}

/** the entry nearest `i` that passes, or -1 */
export function nearest(n: number, i: number, test: (k: number) => boolean): number {
  let best = -1;
  for (let k = 0; k < n; k++) if (test(k) && (best < 0 || Math.abs(k - i) < Math.abs(best - i))) best = k;
  return best;
}

/** null when its row or column can't be told any more: it was deleted, or rewritten by something that didn't say */
export function findCell(g: Grid, a: CellAnchor): CellAt | null {
  const width = gridWidth(g);
  let col = nearest(width, a.at[1], (i) => (g.rows[0][i] ?? '').trim() === a.head);
  if (col < 0 && width === a.size[1]) col = a.at[1];
  if (col < 0 || col >= width) return null;
  // the header is the header, whatever it says now
  if (!a.at[0]) return { row: 0, col };
  const row = findRow(g, a);
  return row < 0 ? null : { row, col };
}

function findRow(g: Grid, a: CellAnchor): number {
  const kept = a.row.filter(Boolean);
  const rows = g.rows.map(words);
  const body = (test: (r: string[]) => boolean) => nearest(rows.length, a.at[0], (i) => i > 0 && test(rows[i]));
  if (!kept.length) {
    const blank = body((r) => !r.some(Boolean));
    if (blank >= 0) return blank;
  } else {
    // the first cell usually names its row, so it counts twice
    const weight = (r: string[]) => kept.reduce((n, w, i) => n + (r.includes(w) ? (i ? 1 : 2) : 0), 0);
    const best = rows.reduce((n, r, i) => (i ? Math.max(n, weight(r)) : n), 0);
    if (best * 2 > kept.length + 1) return body((r) => weight(r) === best);
  }
  // rewritten where it stood
  return g.rows.length === a.size[0] && a.at[0] < g.rows.length ? a.at[0] : -1;
}

/** what to call a cell: its row by its first words, and its column */
export function cellName(a: CellAnchor, g: Grid | null, at: CellAt | null, read: (cell: string) => string): string {
  const row = at && g ? g.rows[at.row] : a.row;
  const head = read(at && g ? cellAt(g, { row: 0, col: at.col }) : a.head) || `Column ${(at?.col ?? a.at[1]) + 1}`;
  if (!(at?.row ?? a.at[0])) return head;
  const first = row.map((c) => read(c).trim()).find(Boolean);
  return `${first ?? `Row ${at?.row ?? a.at[0]}`} · ${head}`;
}
