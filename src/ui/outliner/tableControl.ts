// What can be done to a table's cells, whoever asks: the keyboard, the mouse, a cell's menu or the touch bar.
// The table's text is read again for every change and only the cells asked for differ in what's written.
import { app, type CellSpot, type Editing } from '../../client/app';
import { attach } from '../../client/uploads';
import { copyText } from '../actions';
import type { MenuItem } from '../Menu';
import { isMac, MOD } from '../util';
import type { Align } from '../../../shared/rich';
import { alignColumns, arrange, cellAt, cellsToCsv, cellsToHtml, cellsToText, emptyTable, followCell, gridWidth, inserted, moved, pastedCells, readGrid, setCells, shifted, without, writeGrid, type CellAt, type Grid, type Order } from '../../../shared/grid';
import { cellWords, choices, columnKind, filterOf, hiddenRows, keepFilters, sortRows, withFilter, type Choice, type ColumnKind } from '../../../shared/table-view';
import { keepCells } from '../../../shared/comments';
import { parseInline, plainText } from '../../../shared/inline';
import type { Block, ColumnFilter } from '../../../shared/types';
import { Observable } from '../../client/observable';
import { cellThreads, openTableComments } from '../comments/state';
import { copiedCells, focusBlock, focusSibling, hasFileOrHtml, outliners, rowsOf } from './commands';
import { activeEditor } from './active';
import { blockRefLabel, displayText } from './tokens';

/** the selected cells, corner to corner */
export interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export function boxOf(cell: CellSpot): Box {
  const row = cell.toRow ?? cell.row;
  const col = cell.toCol ?? cell.col;
  return { top: Math.min(cell.row, row), bottom: Math.max(cell.row, row), left: Math.min(cell.col, col), right: Math.max(cell.col, col) };
}

/** the column whose filter is open, and where */
export const filterOpen = new Observable<{ key: string; id: string; col: number; anchor: DOMRect } | null>(null);

const NONE: ReadonlySet<number> = new Set();
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);

const controls = new Map<string, TableControl>();
/** the table being edited in an outline, for controls outside it (a shortcut for its menu) */
export const tableControl = (key: string, id: string) => controls.get(key + '\n' + id);

/** The menu of the cell something is in, which is selected for it, or none: it isn't in a table, or is in the cell being edited. */
export function cellMenuAt(el: Element): MenuItem[] {
  const cell = el.closest<HTMLTableCellElement>('.table-line td, .table-line th');
  const line = cell?.closest<HTMLElement>('.row[data-id][data-key]');
  const control = line && tableControl(line.dataset.key!, line.dataset.id!);
  if (!cell || !control || el.closest('.cell.lex')) return [];
  const row = (cell.parentElement as HTMLTableRowElement).rowIndex;
  const col = cell.cellIndex;
  const at = control.at();
  const box = at && !at.typing && boxOf(at);
  if (!box || row < box.top || row > box.bottom || col < box.left || col > box.right) control.select(row, col);
  return control.menu();
}

export class TableControl {
  /** the text the selected cell's place was right for */
  private seen: { text: string; seq?: number };
  /**
   * Rows shown although the filter leaves them out, while the table is being worked in: a row just added, or one whose
   * cell was just changed, mustn't vanish from under the hands on it. `text` is the table their numbers are right for.
   */
  private held: { text: string; rows: Set<number> } = { text: '', rows: new Set() };
  private filtered: { text: string; filter: unknown; rows: Set<number> } | null = null;
  /** whether its cells can be commented on here: on its own page, not in a query's results */
  comments = false;

  constructor(
    readonly key: string,
    readonly id: string,
  ) {
    this.seen = { text: this.block()?.text ?? '' };
  }

  mount() {
    const name = this.key + '\n' + this.id;
    controls.set(name, this);
    return () => {
      if (controls.get(name) === this) controls.delete(name);
    };
  }

  private get ws() {
    return app.editorWorkspace(this.key);
  }

  block(): Block | undefined {
    return this.ws.store.block(this.id);
  }

  private grid(): Grid | null {
    const b = this.block();
    return b ? readGrid(b) : null;
  }

  private editing(): Editing | null {
    const e = app.ui.get().editing;
    return e?.key === this.key && e.blockId === this.id ? e : null;
  }

  at(): CellSpot | null {
    return this.editing()?.cell ?? null;
  }

  size(): { rows: number; cols: number } {
    const g = this.grid();
    return { rows: g?.rows.length ?? 0, cols: g ? gridWidth(g) : 0 };
  }

  // ---------------- what's shown ----------------

  /** the rows a filter leaves out of what's drawn */
  hidden(): ReadonlySet<number> {
    const b = this.block();
    const at = this.at();
    if (!at) this.held.rows.clear();
    if (!b?.filter?.length) return NONE;
    if (this.filtered?.text !== b.text || this.filtered.filter !== b.filter) {
      const g = this.grid();
      this.filtered = { text: b.text, filter: b.filter, rows: g ? hiddenRows(g, b.filter, displayText) : new Set() };
    }
    const { rows } = this.filtered;
    if (!at || !rows.size) return rows;
    const keep = this.heldRows(b);
    return keep.size || rows.has(at.row) ? new Set([...rows].filter((r) => !keep.has(r) && r !== at.row)) : rows;
  }

  private heldRows(b: Block): Set<number> {
    if (this.held.text !== b.text) {
      const before = this.held.rows.size ? readGrid({ ...b, text: this.held.text }) : null;
      const after = before && readGrid(b);
      const rows = before && after ? [...this.held.rows].map((row) => followCell(before, after, { row, col: 0 })?.row).filter((r) => r !== undefined) : [];
      this.held = { text: b.text, rows: new Set(rows) };
    }
    return this.held.rows;
  }

  private shown(): number[] {
    const hidden = this.hidden();
    return range(0, this.size().rows - 1).filter((r) => !hidden.has(r));
  }

  /** the rows of a selection there are to see: what's done to it leaves the others alone */
  private rowsIn(box: Box): number[] {
    const hidden = this.hidden();
    return range(box.top, box.bottom).filter((r) => !hidden.has(r));
  }

  /** Go to a cell from elsewhere (its comment), past a filter if need be. */
  show(at: CellAt) {
    const b = this.block();
    if (b && this.hidden().has(at.row)) this.heldRows(b).add(at.row);
    this.put({ row: at.row, col: at.col });
  }

  /** When someone else has changed the table, the selection goes with the cell it's on. */
  sync() {
    const b = this.block();
    const editing = this.editing();
    if (!b) return;
    const was = this.seen;
    this.seen = { text: b.text, seq: editing?.seq };
    // a place chosen since then was chosen in the text as it is now
    if (b.text === was.text || editing?.seq !== was.seq || !editing?.cell) return;
    const before = readGrid({ ...b, text: was.text });
    const after = readGrid(b);
    if (!before || !after) return;
    const { cell } = editing;
    const to = followCell(before, after, cell);
    if (!to) return this.select(cell.row, cell.col);
    const corner = cell.toRow === undefined ? null : followCell(before, after, { row: cell.toRow, col: cell.toCol! });
    if (to.row === cell.row && to.col === cell.col && (!corner || (corner.row === cell.toRow && corner.col === cell.toCol))) return;
    const caret = cell.typing ? activeEditor.get()?.caret() : undefined;
    app.ui.update({ editing: { ...editing, caret, cell: { ...cell, ...to, toRow: corner?.row, toCol: corner?.col, fresh: undefined } } });
  }

  private put(cell: CellSpot, caret?: number) {
    app.editCell(this.key, this.id, cell, caret);
    this.seen = { text: this.block()?.text ?? '', seq: app.ui.get().editing?.seq };
  }

  /** Select a cell, or the cells from it to another; the nearest there is, past the table's edge. */
  select(row: number, col: number, to?: CellAt) {
    const { cols } = this.size();
    const shown = this.shown();
    const r = (n: number) => shown.find((k) => k >= n) ?? shown[shown.length - 1] ?? 0;
    const c = (n: number) => Math.max(0, Math.min(cols - 1, n));
    const one = !to || (r(to.row) === r(row) && c(to.col) === c(col));
    this.put({ row: r(row), col: c(col), ...(one ? {} : { toRow: r(to.row), toCol: c(to.col) }) });
  }

  /** Edit a cell: its text with the caret at `caret`, or what's typed in its place (`fresh`). */
  type(row: number, col: number, { caret = -1, fresh }: { caret?: number; fresh?: string } = {}) {
    if (app.readOnly.get()) return;
    this.put({ row, col, typing: true, ...(fresh === undefined ? {} : { fresh }) }, caret);
  }

  /** The caret came from outside: from the line above or below, or by undoing. */
  enter(editing: Editing, columnAt: (x: number) => number) {
    const up = editing.goal ? editing.goal.up : editing.caret !== 0;
    this.select(up ? Infinity : 0, editing.goal ? columnAt(editing.goal.x) : up ? Infinity : 0);
  }

  move(rows: number, cols: number, { extend = false, far = false, x }: { extend?: boolean; far?: boolean; x?: number } = {}) {
    const at = this.at();
    if (!at) return;
    const shown = this.shown();
    const last = this.size().cols - 1;
    const from = extend ? { row: at.toRow ?? at.row, col: at.toCol ?? at.col } : at;
    const i = far && rows ? (rows < 0 ? 0 : shown.length - 1) : shown.indexOf(from.row) + rows;
    const col = far && cols ? (cols < 0 ? 0 : last) : from.col + cols;
    if (extend) return this.select(at.row, at.col, { row: shown[Math.max(0, Math.min(shown.length - 1, i))], col });
    if (i < 0 || i >= shown.length) return this.leave(rows < 0 ? -1 : 1, x);
    this.select(shown[i], col);
  }

  /** to the line above or below the table; below the last line of a page, a new one */
  leave(dir: -1 | 1, x?: number) {
    const b = this.block();
    if (b && !focusSibling(this.key, b, dir, dir < 0 ? 'end' : 'start', false, x) && dir > 0) this.lineBelow();
  }

  lineBelow() {
    const b = this.block();
    const h = outliners.get(this.key);
    if (!b || h?.filtered) return;
    const root = !!h?.includeRoot && h.rootId === b.id;
    app.recordEdit(this.here(), () => {
      focusBlock(this.key, this.ws.createBlock({ pageId: b.pageId, parentId: root ? b.id : b.parentId, after: root ? null : b.id }).id, 0);
    });
  }

  /** Tab goes through the cells, and past the last one makes a row. */
  next(dir: -1 | 1) {
    const at = this.at();
    if (!at) return;
    const { rows, cols } = this.size();
    const shown = this.shown();
    const i = shown.indexOf(at.row) * cols + at.col + dir;
    if (i < 0) return this.select(0, 0);
    if (i < shown.length * cols) return this.select(shown[Math.floor(i / cols)], i % cols);
    this.arrange({ rows: inserted(rows, rows) }, { row: rows, col: 0 });
  }

  // ---------------- changing cells ----------------

  private here(): Editing {
    const at = this.at();
    return { key: this.key, blockId: this.id, ...(at ? { cell: at } : { caret: 0 }) };
  }

  /**
   * One change to the table and one step to undo. `run` gets the cells as they are now and gives what they become:
   * null when nothing's left, which deletes the line. `then` is what's selected afterwards. `order` says where the
   * cells went, for what goes with them: comments, filters and the rows a filter leaves out.
   */
  change(run: (g: Grid) => Grid | null, then?: CellSpot, how: { before?: Editing; end?: Editing; group?: string; order?: Order } = {}) {
    this.sync();
    const b = this.block();
    const grid = b && readGrid(b);
    if (!b || !grid || app.readOnly.get()) return;
    const next = run(grid);
    if (!next) return this.remove();
    const text = next === grid ? b.text : writeGrid(b, next);
    const { order = {} } = how;
    const filter = b.filter?.length ? keepFilters(grid, next, b.filter, order) : null;
    if (filter) {
      // still out of sight: the rows that were. Any other the filter would leave out is one just added or changed.
      const out = new Set([...this.hidden()].map((r) => (order.rows ? order.rows.indexOf(r) : r)));
      this.held = { text, rows: new Set([...hiddenRows(next, filter, displayText)].filter((r) => !out.has(r))) };
    }
    const same = (filter?.length ?? 0) === (b.filter?.length ?? 0) && !filter?.some((f, i) => f !== b.filter![i]);
    const patch: Partial<Block> = same ? { text } : { text, filter };
    app.recordEdit(
      how.before ?? this.here(),
      () => {
        if (text !== b.text) {
          this.ws.updateBlock(b.id, patch);
          keepCells(this.ws, b.id, grid, next, order);
        }
        this.seen.text = text;
        if (then) this.put(then);
      },
      how.end,
      how.group,
    );
  }

  /** put the rows or columns in another order, or add or drop some */
  private arrange(order: Order, then?: CellSpot) {
    this.change((g) => arrange(g, order), then, { order });
  }

  /** what's typed in a cell, as it's typed */
  write(text: string, how: { before: Editing; end: Editing; group?: string }) {
    this.sync();
    const at = this.at();
    if (at) this.change((g) => (cellAt(g, at) === text ? g : setCells(g, at, [[text]])), undefined, how);
  }

  remove() {
    const b = this.block();
    if (!b) return;
    const rows = rowsOf(this.key);
    const i = rows.findIndex((r) => r.block.id === b.id);
    const next = rows.slice(i + 1).find((r) => !this.ws.store.ancestors(r.block.id).some((a) => a.id === b.id)) ?? rows[i - 1];
    app.recordEdit(this.here(), () => {
      this.ws.deleteBlock(b.id);
      if (next) app.select(this.key, [next.block.id]);
      else app.stopEditing();
    });
  }

  clear() {
    const at = this.at();
    if (!at) return;
    const box = boxOf(at);
    const none = Array<string>(box.right - box.left + 1).fill('');
    this.change((g) => this.rowsIn(box).reduce((n, row) => setCells(n, { row, col: box.left }, [none]), g), { ...at, typing: undefined, fresh: undefined });
  }

  // ---------------- the clipboard ----------------

  private cells(box: Box): string[][] {
    const g = this.grid();
    if (!g) return [];
    return this.rowsIn(box).map((row) => range(box.left, box.right).map((col) => cellAt(g, { row, col })));
  }

  copy(cut = false) {
    const at = this.at();
    if (!at) return;
    const rows = this.cells(boxOf(at));
    const one = rows.length === 1 && rows[0].length === 1;
    // one cell is its words; more are a table wherever they're pasted
    if (one) copyText(rows[0][0]);
    else void copyTable(rows);
    if (cut) this.clear();
  }

  /** false when there's nothing on the clipboard a table can take */
  paste(data: DataTransfer): boolean {
    const at = this.at();
    const b = this.block();
    if (!at || !b || app.readOnly.get()) return false;
    if (data.files.length && !copiedCells(data)) {
      if (this.ws !== app.ws) return false;
      attach([...data.files], { kind: 'lines', pageId: b.pageId, parentId: b.parentId, after: b.id });
      return true;
    }
    const text = data.getData('text/plain');
    if (!text) return false;
    const cells = pastedCells(text);
    const box = boxOf(at);
    const one = cells.length === 1 && cells[0].length === 1;
    // one value goes in every selected cell
    const put = one ? this.rowsIn(box).map(() => Array<string>(box.right - box.left + 1).fill(cells[0][0])) : cells;
    const wide = put.reduce((n, r) => Math.max(n, r.length), 0);
    // down the rows there are to see, then on into new ones
    const { rows } = this.size();
    const below = this.shown().filter((r) => r >= box.top);
    const into = put.map((_, i) => below[i] ?? rows + i - below.length);
    const to = { toRow: into[into.length - 1], toCol: box.left + wide - 1 };
    const single = put.length === 1 && wide === 1;
    this.change((g) => put.reduce((n, r, i) => setCells(n, { row: into[i], col: box.left }, [r]), g), { row: box.top, col: box.left, ...(single ? {} : to) });
    return true;
  }

  // ---------------- rows and columns ----------------

  addRow(at: number) {
    this.arrange({ rows: inserted(this.size().rows, at) }, { row: at, col: this.at()?.col ?? 0 });
  }

  addColumn(at: number) {
    this.arrange({ cols: inserted(this.size().cols, at) }, { row: this.at()?.row ?? 0, col: at });
  }

  /** the selected rows (or columns) go one place up or down */
  shift(what: 'row' | 'col', dir: -1 | 1) {
    const at = this.at();
    if (!at) return;
    const box = boxOf(at);
    const { rows, cols } = this.size();
    const list = what === 'row' ? shifted(rows, this.rowsIn(box), dir, this.shown()) : shifted(cols, range(box.left, box.right), dir);
    if (list) this.follow(what === 'row' ? { rows: list } : { cols: list }, at);
  }

  /** another order, with the selection going along */
  private follow(order: Order, at: CellSpot) {
    const near = moved(order, at)!;
    const far = at.toRow === undefined ? null : moved(order, { row: at.toRow, col: at.toCol! });
    this.arrange(order, { ...near, ...(far ? { toRow: far.row, toCol: far.col } : {}) });
  }

  drop(what: 'row' | 'col') {
    const at = this.at();
    if (!at) return;
    const box = boxOf(at);
    const { rows, cols } = this.size();
    if (what === 'col') {
      const left = without(cols, range(box.left, box.right));
      return this.arrange({ cols: left }, { row: at.row, col: Math.max(0, Math.min(box.left, left.length - 1)) });
    }
    const gone = this.rowsIn(box);
    const shown = this.shown();
    const left = without(rows, gone);
    // the row that takes their place, or the last there is
    const next = shown.find((r) => r > box.bottom) ?? shown.filter((r) => r < box.top).pop();
    this.arrange({ rows: left }, { row: next === undefined ? 0 : left.indexOf(next), col: at.col });
  }

  // ---------------- sorting and filtering ----------------

  /** Put the rows in order of a column. The header stays where it is. */
  sort(col: number, desc: boolean) {
    const g = this.grid();
    if (!g) return;
    const rows = sortRows(g, col, desc);
    const at = this.at() ?? { row: 0, col };
    // one cell is followed to its new place; a whole column, or some of it, stays selected where it is
    if (at.toRow === undefined || at.toRow === at.row) return this.follow({ rows }, { row: at.row, col: at.col, ...(at.toRow === undefined ? {} : { toRow: at.toRow, toCol: at.toCol }) });
    this.arrange({ rows }, { ...at, typing: undefined, fresh: undefined });
  }

  columnFilter(col: number): { filter: ColumnFilter | undefined; kind: ColumnKind; choices: Choice[]; name: string } | null {
    const g = this.grid();
    const b = this.block();
    if (!g || !b || col >= gridWidth(g)) return null;
    return { filter: filterOf(g, b.filter, col), kind: columnKind(g, col), choices: choices(g, b.filter, col, displayText), name: displayText(cellAt(g, { row: 0, col })).trim() || `Column ${col + 1}` };
  }

  /** Change what a column's filter asks for; null takes it off. Without a column, every filter comes off. */
  filter(col: number | null, patch: Partial<ColumnFilter> | null = null) {
    const g = this.grid();
    const b = this.block();
    if (!g || !b || app.readOnly.get()) return;
    const filter = col === null ? null : withFilter(g, b.filter, col, patch);
    if (!filter && !b.filter?.length) return;
    this.held = { text: b.text, rows: new Set() };
    // looking at fewer rows isn't an edit of the page, so its modified time stays, but ⌘Z takes it back
    app.recordEdit(this.here(), () => this.ws.writeRaw('block', b.id, { filter }), undefined, `filter:${b.id}:${col}`);
    const at = this.at();
    if (at && hiddenRows(g, filter, displayText).has(at.row)) this.select(0, col ?? at.col);
  }

  openFilter(col: number, anchor: DOMRect) {
    this.select(0, col);
    filterOpen.set({ key: this.key, id: this.id, col, anchor });
  }

  /** a cell's comments, or with null the whole table's: those there are, or (`fresh`) a new one */
  comment(at: CellAt | null, fresh = true) {
    const b = this.block();
    if (b) openTableComments(this.key, b, at, { fresh });
  }

  selectAll(what?: 'row' | 'col') {
    const at = this.at();
    if (!at) return;
    const { rows, cols } = this.size();
    const box = boxOf(at);
    if (what === 'row') this.select(box.top, 0, { row: box.bottom, col: cols - 1 });
    else if (what === 'col') this.select(0, box.left, { row: rows - 1, col: box.right });
    else this.select(0, 0, { row: rows - 1, col: cols - 1 });
  }

  private sortItems(col: number, anchor?: () => DOMRect | undefined): MenuItem[] {
    const g = this.grid();
    if (!g) return [];
    const [up, down] = { number: ['smallest first', 'largest first'], date: ['oldest first', 'newest first'], text: ['A to Z', 'Z to A'] }[columnKind(g, col)];
    const filter = filterOf(g, this.block()?.filter, col);
    return [
      ...(g.rows.length > 2
        ? [
            { id: 'asc', label: `Sort ${up}`, icon: 'ti-sort-ascending', keywords: 'order ascending', run: () => this.sort(col, false) },
            { id: 'desc', label: `Sort ${down}`, icon: 'ti-sort-descending', keywords: 'order descending', run: () => this.sort(col, true) },
          ]
        : []),
      { id: 'filter', label: filter ? 'Change filter…' : 'Filter…', icon: 'ti-filter', keywords: 'hide rows', run: () => this.openFilter(col, anchor?.() ?? this.cellRect({ row: 0, col })) },
      ...(filter ? [{ id: 'unfilter', label: 'Clear filter', icon: 'ti-filter-off', run: () => this.filter(col) }] : []),
    ];
  }

  private cellRect(at: CellAt): DOMRect {
    const row = [...document.querySelectorAll<HTMLElement>(`.row[data-id="${CSS.escape(this.id)}"]`)].find((r) => r.dataset.key === this.key);
    return (row?.querySelector('table')?.rows[at.row]?.cells[at.col] ?? row)?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, 120, 0, 0);
  }

  /** The menu of the selected cells, or only what's about their rows or their columns. */
  menu(part?: 'row' | 'col'): MenuItem[] {
    const at = this.at();
    const b = this.block();
    const g = this.grid();
    if (!at || !b || !g) return [];
    const box = boxOf(at);
    const { rows, cols } = this.size();
    const shown = this.shown();
    const picked = this.rowsIn(box);
    const many = (n: number, one: string) => (n > 1 ? `${n} ${one}s` : one);
    const high = many(picked.length, 'row');
    const wide = many(box.right - box.left + 1, 'column');
    const align = (label: string, icon: string, value: Align | null): MenuItem => ({ id: 'align-' + value, label, icon, run: () => this.change((g) => alignColumns(g, box.left, box.right, value), at) });
    const row: MenuItem[] = [
      { id: 'above', label: 'Insert row above', icon: 'ti-row-insert-top', run: () => this.addRow(box.top) },
      { id: 'below', label: 'Insert row below', icon: 'ti-row-insert-bottom', run: () => this.addRow(box.bottom + 1) },
      ...(box.top > 0 ? [{ id: 'up', label: `Move ${high} up`, icon: 'ti-arrow-up', kbd: `${MOD}⇧↑`, run: () => this.shift('row', -1) }] : []),
      ...(box.bottom < shown[shown.length - 1] ? [{ id: 'down', label: `Move ${high} down`, icon: 'ti-arrow-down', kbd: `${MOD}⇧↓`, run: () => this.shift('row', 1) }] : []),
      // all of them is the whole table, which says so itself
      ...(picked.length < rows ? [{ id: 'delrow', label: `Delete ${high}`, icon: 'ti-row-remove', danger: true, run: () => this.drop('row') }] : []),
    ];
    const col: MenuItem[] = [
      { id: 'left', label: 'Insert column left', icon: 'ti-column-insert-left', run: () => this.addColumn(box.left) },
      { id: 'right', label: 'Insert column right', icon: 'ti-column-insert-right', run: () => this.addColumn(box.right + 1) },
      ...(box.left > 0 ? [{ id: 'toleft', label: `Move ${wide} left`, icon: 'ti-arrow-left', kbd: `${MOD}⇧←`, run: () => this.shift('col', -1) }] : []),
      ...(box.right < cols - 1 ? [{ id: 'toright', label: `Move ${wide} right`, icon: 'ti-arrow-right', kbd: `${MOD}⇧→`, run: () => this.shift('col', 1) }] : []),
      // CSV has nowhere to say it
      ...(b.type === 'code' ? [] : [{
        id: 'align', label: 'Align', icon: 'ti-align-left', submenu: [
          align('Left', 'ti-align-left', 'left'), align('Centre', 'ti-align-center', 'center'), align('Right', 'ti-align-right', 'right'), align('Automatic', 'ti-wand', null),
        ],
      }]),
      ...(box.left > 0 || box.right < cols - 1 ? [{ id: 'delcol', label: `Delete ${wide}`, icon: 'ti-column-remove', danger: true, run: () => this.drop('col') }] : []),
    ];
    if (part === 'row') return row;
    if (part) return [...this.sortItems(at.col), { id: 's-sort', sep: true }, ...col];
    const all = { top: 0, bottom: rows - 1, left: 0, right: cols - 1 };
    const some = shown.length < rows;
    const copied = (as: string) => app.toast({ title: `${some ? 'Shown rows' : 'Table'} copied as ${as}`, ttl: 1500 });
    const words = at.row ? cellWords(cellAt(g, at)) : '';
    const said = displayText(cellAt(g, at)).trim();
    const threads = this.comments ? cellThreads(b, at).length : 0;
    // a cell with comments has its mark to press; this is for the keyboard and for touch
    const comment: MenuItem[] = !this.comments ? [] : [
      { id: 's-comment', sep: true },
      ...(threads ? [{ id: 'comments', label: threads > 1 ? `Show ${threads} comments` : 'Show comment', icon: 'ti-message', run: () => this.comment(at, false) }] : []),
      { id: 'comment', label: 'Comment on cell', icon: 'ti-message-plus', kbd: isMac ? '⌘⌥M' : 'Ctrl+Alt+M', run: () => this.comment(at) },
      { id: 'comment-table', label: 'Comment on table', icon: 'ti-table', keywords: 'comment', run: () => this.comment(null) },
    ];
    return [
      { id: 'edit', label: 'Edit cell', icon: 'ti-pencil', kbd: '↵', run: () => this.type(at.row, at.col) },
      { id: 'copy', label: 'Copy', icon: 'ti-copy', kbd: `${MOD}C`, run: () => this.copy() },
      { id: 'cut', label: 'Cut', icon: 'ti-cut', kbd: `${MOD}X`, run: () => this.copy(true) },
      { id: 'clear', label: 'Clear', icon: 'ti-eraser', kbd: '⌫', run: () => this.clear() },
      ...comment,
      { id: 's-sort', sep: true },
      ...this.sortItems(at.col),
      ...(words ? [{ id: 'only', label: `Show only “${said.length > 24 ? said.slice(0, 23).trimEnd() + '…' : said}”`, icon: 'ti-filter-check', keywords: 'filter', run: () => this.filter(at.col, { is: [words], not: undefined }) }] : []),
      { id: 's-parts', sep: true },
      { id: 'row', label: picked.length > 1 ? 'Rows' : 'Row', icon: 'ti-table-row', submenu: row },
      { id: 'col', label: box.right > box.left ? 'Columns' : 'Column', icon: 'ti-table-column', submenu: col },
      { id: 's-table', sep: true },
      {
        id: 'copyas', label: some ? 'Copy shown rows as' : 'Copy table as', icon: 'ti-table-export', submenu: [
          { id: 'cells', label: 'Cells for a spreadsheet', icon: 'ti-table', run: () => (void copyTable(this.cells(all)), copied('cells')) },
          { id: 'md', label: 'Markdown', icon: 'ti-markdown', run: () => (copyText(writeGrid({ type: 'text', text: '' }, { rows: this.cells(all), align: g.align })), copied('Markdown')) },
          { id: 'csv', label: 'CSV', icon: 'ti-file-type-csv', run: () => (copyText(cellsToCsv(this.cells(all))), copied('CSV')) },
        ],
      },
      { id: 'deltable', label: 'Delete table', icon: 'ti-trash', danger: true, run: () => this.remove() },
    ];
  }
}

/** Cells for the clipboard. A spreadsheet takes the HTML, so there the words are as they read here; Sage takes the text,
    which keeps their links and formats. */
async function copyTable(rows: string[][]) {
  const text = cellsToText(rows);
  const words = rows.map((r) => r.map((c) => plainText(parseInline(c), blockRefLabel)));
  try {
    const blob = (type: string, value: string) => new Blob([value], { type });
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': blob('text/plain', text), 'text/html': blob('text/html', cellsToHtml(words)) })]);
  } catch {
    copyText(text);
  }
}

/** A new table with its first cell ready to type in: in the line itself when it's empty, otherwise under it. */
export function insertTable(key: string, id: string, from?: { before: Editing; replace: boolean }) {
  const ws = app.editorWorkspace(key);
  const b = ws.store.block(id);
  const h = outliners.get(key);
  if (!b || !h) return;
  const reuse = from?.replace || (!b.text.trim() && !hasFileOrHtml(b));
  if (!reuse && h.filtered) return app.toast({ title: 'Add a table on the page itself: a line added here wouldn’t show.' });
  const root = h.includeRoot && h.rootId === b.id;
  app.recordEdit(from?.before ?? { key, blockId: id, caret: -1 }, () => {
    const text = emptyTable();
    const line = reuse
      ? (ws.updateBlock(id, { type: 'text', status: null, level: null, lang: null, text }), id)
      : ws.createBlock({ pageId: b.pageId, parentId: root ? b.id : b.parentId, after: root ? null : b.id }, { text }).id;
    app.editCell(key, line, { row: 0, col: 0, typing: true }, 0);
  });
}
