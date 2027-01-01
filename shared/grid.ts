// A table as rows of cells to change, and its text again. A table's text is Markdown (or, in a ```csv or ```tsv
// block, CSV or TSV): people edit the cells, and only an export shows them the text.
// Rows keep the length they were written with. Reading one long row among short ones doesn't fill the rest out.
import { cellText, copiedRows, delimitedRows, isRule, parseTable, pipeRow, splitPipes, TABLE_LANGS, tableFormat, tableRow, tableWidth, textTable, type Align, type Table } from './rich';

export interface Grid {
  /** the first is the header */
  rows: string[][];
  align: (Align | null)[];
}

export interface CellAt {
  row: number;
  col: number;
}

/** what a table line holds: a line of text that's a Markdown table, or a block in one of `TABLE_LANGS` */
export interface TableText {
  type: string;
  text: string;
  lang?: string | null;
}

const isCode = (b: TableText) => b.type === 'code';

/** whether a line is drawn as a table (unless a plugin draws its language) */
export const isTable = (b: TableText | undefined): boolean => !!b && (isCode(b) ? TABLE_LANGS.includes((b.lang ?? '').toLowerCase()) && !!readTable(b) : b.type === 'text' && !!textTable(b.text));

export const readTable = (b: TableText): Table | null => (isCode(b) ? parseTable(b.text, b.lang) : textTable(b.text));

export function readGrid(b: TableText): Grid | null {
  const table = readTable(b);
  if (!table) return null;
  const format = isCode(b) ? tableFormat(b.text, b.lang) : '|';
  const align = table.align ?? [];
  if (format !== '|') return { rows: delimitedRows(b.text, format).filter((r) => !r.blank).map((r) => r.cells.map(cellText)), align };
  // the rule is the second row of a line of text; a block leaves out any row that's one
  const rule = (l: string, i: number) => i > 0 && (isCode(b) ? isRule(splitPipes(l)) : i === 1);
  return { rows: b.text.trim().split('\n').filter((l) => l.trim()).filter((l, i) => !rule(l, i)).map(pipeRow), align };
}

const RULES = { left: ':--', center: ':-:', right: '--:' };

export function writeGrid(b: TableText, grid: Grid): string {
  const format = isCode(b) ? tableFormat(b.text, b.lang) : '|';
  const rows = grid.rows.map((r) => r.map(cellText));
  if (format !== '|') return rows.map((r) => delimitedRow(r, format, /[,|]/)).join('\n');
  const [head, ...body] = rows;
  const rule = head.map((_, i) => (grid.align[i] ? RULES[grid.align[i]!] : '---'));
  return [tableRow(head, true), `| ${rule.join(' | ')} |`, ...body.map((r) => tableRow(r, isCode(b)))].join('\n');
}

/** `also`: what else to quote. How a ```table block separates its cells is read from its text, which a comma could change. */
function delimitedRow(cells: string[], sep: string, also?: RegExp): string {
  const quote = (c: string) => (c.includes(sep) || /["\n]/.test(c) || also?.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
  // a row of nothing would be read as a blank line
  return cells.every((c) => !c) ? ['""', ...cells.slice(1)].join(sep) : cells.map(quote).join(sep);
}

/** Cells to put on the clipboard for a spreadsheet, and the same as a web page's table. */
export const cellsToText = (rows: string[][]) => rows.map((r) => delimitedRow(r, '\t')).join('\n');
export const cellsToCsv = (rows: string[][]) => rows.map((r) => delimitedRow(r, ',')).join('\n');
export function cellsToHtml(rows: string[][]): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');
  return `<table>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
}

/** Copied text as cells to paste into a table: a Markdown table, tab-separated rows, or a cell for each line. */
export function pastedCells(text: string): string[][] {
  const table = readGrid({ type: 'text', text });
  return table ? table.rows : copiedRows(text);
}

export const emptyTable = (rows = 3, cols = 3) => writeGrid({ type: 'text', text: '' }, { rows: Array.from({ length: rows }, () => Array<string>(cols).fill('')), align: [] });

export const cellAt = (g: Grid, at: CellAt) => g.rows[at.row]?.[at.col] ?? '';
/** as many columns as the table is drawn with */
export const gridWidth = (g: Grid) => tableWidth(g.rows.slice(1), g.rows[0]);

const fill = (r: string[], n: number) => (r.length >= n ? r.slice() : [...r, ...Array<string>(n - r.length).fill('')]);
const splice = <T,>(list: T[], at: number, item: T) => [...list.slice(0, at), item, ...list.slice(at)];
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

/** Put cells at a place. Those past the last row or column add rows and columns. */
export function setCells(g: Grid, at: CellAt, cells: string[][]): Grid {
  const rows = g.rows.slice();
  const width = Math.max(gridWidth(g), at.col + cells.reduce((n, r) => Math.max(n, r.length), 0));
  while (rows.length < at.row + cells.length) rows.push(Array<string>(gridWidth(g)).fill(''));
  cells.forEach((r, i) => {
    const row = fill(rows[at.row + i], at.col + r.length);
    r.forEach((c, j) => (row[at.col + j] = c));
    rows[at.row + i] = row;
  });
  // the header names every column there is
  rows[0] = fill(rows[0], width);
  return { ...g, rows };
}

/**
 * A change that only puts rows and columns in another order, adds blank ones or drops some: for each row (or column)
 * there will be, the place it has now, or NEW. Left out, they stay as they are. Whatever sits on a cell (a comment, a
 * filter, the selection) can follow it exactly.
 */
export interface Order {
  rows?: number[];
  cols?: number[];
}
export const NEW = -1;

const upTo = (n: number) => range(0, n - 1);

/** null when nothing is left */
export function arrange(g: Grid, { rows, cols }: Order): Grid | null {
  if (rows?.length === 0 || cols?.length === 0) return null;
  const width = gridWidth(g);
  const from = (rows ?? upTo(g.rows.length)).map((i) => (i === NEW ? Array<string>(width).fill('') : g.rows[i]));
  if (!cols) return { ...g, rows: from };
  // a short row stays short: it ends at the last cell it had, and the new ones right after
  const pick = (r: string[]) => {
    let n = cols.reduce((m, c, i) => (c !== NEW && c < r.length ? i + 1 : m), 0);
    while (cols[n] === NEW) n++;
    return cols.slice(0, n).map((c) => r[c] ?? '');
  };
  return { rows: from.map((r, i) => pick(i ? r : fill(r, width))), align: cols.map((c) => g.align[c] ?? null) };
}

/** where a cell goes; null when it's dropped */
export function moved(order: Order, at: CellAt): CellAt | null {
  const row = order.rows ? order.rows.indexOf(at.row) : at.row;
  const col = order.cols ? order.cols.indexOf(at.col) : at.col;
  return row < 0 || col < 0 ? null : { row, col };
}

export const inserted = (n: number, at: number) => splice(upTo(n), at, NEW);
export const without = (n: number, gone: number[]) => upTo(n).filter((i) => !gone.includes(i));
/** `picked` go one place up or down past the next of `shown` (the others are filtered out). Null at the edge. */
export function shifted(n: number, picked: number[], dir: -1 | 1, shown = upTo(n)): number[] | null {
  const edge = shown.indexOf(dir < 0 ? picked[0] : picked[picked.length - 1]) + dir;
  if (edge < 0 || edge >= shown.length) return null;
  const rest = without(n, picked);
  rest.splice(rest.indexOf(shown[edge]) + (dir < 0 ? 0 : 1), 0, ...picked);
  return rest;
}

export const insertRow = (g: Grid, at: number): Grid => arrange(g, { rows: inserted(g.rows.length, at) })!;
export const insertColumn = (g: Grid, at: number): Grid => arrange(g, { cols: inserted(gridWidth(g), at) })!;
export const removeRows = (g: Grid, from: number, to: number) => arrange(g, { rows: without(g.rows.length, range(from, to)) });
export const removeColumns = (g: Grid, from: number, to: number) => arrange(g, { cols: without(gridWidth(g), range(from, to)) });
/** Move the rows (or columns) `from`…`to` one place. Null when they're already at the edge. */
export function shiftRows(g: Grid, from: number, to: number, dir: -1 | 1): Grid | null {
  const rows = shifted(g.rows.length, range(from, to), dir);
  return rows && arrange(g, { rows });
}
export function shiftColumns(g: Grid, from: number, to: number, dir: -1 | 1): Grid | null {
  const cols = shifted(gridWidth(g), range(from, to), dir);
  return cols && arrange(g, { cols });
}

export function alignColumns(g: Grid, from: number, to: number, align: Align | null): Grid {
  const width = gridWidth(g);
  return { rows: [fill(g.rows[0], width), ...g.rows.slice(1)], align: range(0, width - 1).map((i) => (i >= from && i <= to ? align : (g.align[i] ?? null))) };
}

/**
 * Where a cell went when someone else changed the table: its text is one field, so a row added above the cell being
 * edited arrives as other text, and typing on by number would write in the wrong row. Null when it's gone.
 */
export function followCell(before: Grid, after: Grid, at: CellAt): CellAt | null {
  const widths = [gridWidth(before), gridWidth(after)];
  const column = (g: Grid, i: number, rows: number) => g.rows.slice(0, rows).map((r) => r[i] ?? '');
  // whole columns can be told apart while the rows are the same ones; otherwise by their headers
  const rows = before.rows.length === after.rows.length ? before.rows.length : 1;
  const columns = (g: Grid, n: number) => range(0, n - 1).map((i) => column(g, i, rows));
  const col = follow(columns(before, widths[0]), columns(after, widths[1]), at.col);
  const row = follow(before.rows, after.rows, at.row);
  return col < 0 || row < 0 ? null : { row, col };
}

function follow(before: string[][], after: string[][], i: number): number {
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, k) => x === b[k]);
  if (!before[i]) return -1;
  if (after[i] && same(before[i], after[i]) && before.length === after.length) return i;
  const n = before.length;
  const m = after.length;
  let head = 0;
  while (head < Math.min(n, m) && same(before[head], after[head])) head++;
  if (i < head) return i;
  let tail = 0;
  while (tail < Math.min(n, m) - head && same(before[n - 1 - tail], after[m - 1 - tail])) tail++;
  if (i >= n - tail) return i + m - n;
  // among the rows that changed: the same row somewhere else, or the one most like it
  const words = before[i].filter(Boolean);
  let best = -1;
  let most = 0;
  for (let j = head; j < m - tail; j++) {
    if (words.length && same(before[i], after[j])) return j;
    const shared = words.filter((w) => after[j].includes(w)).length;
    if (shared > most) (best = j), (most = shared);
  }
  return best >= 0 ? best : n === m ? i : -1;
}
