// A table on a page: its cells are selected and edited where they are, never through the text it's stored as.
// A cell is either selected (the arrows move, typing replaces) or being edited (the arrows move the caret), as
// in a spreadsheet. What's selected is part of the outline's editing state, so undo and other lines can say it.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { app, type Editing } from '../../client/app';
import { useObservable } from '../../client/observable';
import { byTouch, isTouch } from '../../client/media';
import type { Table } from '../../../shared/rich';
import type { Block } from '../../../shared/types';
import { isPrivateOutline } from '../../client/private-outline';
import { isMac } from '../util';
import { menuState, openMenu } from '../Menu';
import { DataTable } from '../rich/DataTable';
import { InlineContext } from './Inline';
import { CellEditor } from './CellEditor';
import { revealIfHidden } from './BlockEditor';
import { activeEditor, type ActiveEditor } from './active';
import { caretAt } from './caret';
import { displayText } from './tokens';
import { press } from './commands';
import { boxOf, cellMenuAt, filterOpen, TableControl } from './tableControl';
import { filterColumn, hiddenRows } from '../../../shared/table-view';
import { readGrid } from '../../../shared/grid';
import { commentsUI } from '../comments/state';
import { useTableNotes } from './TableNotes';

const cellOf = (t: EventTarget | null) => (t as Element | null)?.closest?.<HTMLTableCellElement>('.rich-table.live td, .rich-table.live th') ?? null;
const placeOf = (cell: HTMLTableCellElement) => ({ row: (cell.parentElement as HTMLTableRowElement).rowIndex, col: cell.cellIndex });
const inEditor = (t: EventTarget | null) => !!(t as Element | null)?.closest?.('.cell.lex');

/** what a filter leaves, and a way to see the rest */
function FilterNote({ hidden, rows, onAll, label }: { hidden: number; rows: number; onAll: () => void; label: string }) {
  return (
    <div className="table-foot">
      <i aria-hidden="true" className="ti ti-filter" />
      <span role="status">{hidden ? `Showing ${rows - hidden} of ${rows} row${rows === 1 ? '' : 's'}` : `All ${rows} rows`}</span>
      <button type="button" className="bare-btn" onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())} onClick={onAll}>{label}</button>
    </div>
  );
}

/** A table where it can only be read. A filter set by someone who can edit applies; the reader can look past it. */
export function TableRead({ block: b, table, instanceKey, comments, version, personal, onMouseDown }: { block: Block; table: Table; instanceKey: string; comments: boolean; version: boolean; personal: boolean; onMouseDown: (e: React.MouseEvent) => void }) {
  const [all, setAll] = useState(false);
  const notes = useTableNotes(b, instanceKey, comments);
  const hidden = useMemo(() => {
    const g = !version && b.filter?.length ? readGrid({ ...b, text: b.text ?? '' }) : null;
    return g ? hiddenRows(g, b.filter, displayText) : new Set<number>();
  }, [b, version]);
  return (
    <div className="content code-drawn" onMouseDown={onMouseDown}>
      <InlineContext.Consumer>
        {(ctx) => (
          <InlineContext.Provider value={{ ...ctx, blockId: undefined, editable: false, personal }}>
            <DataTable table={table} notes={notes} hidden={all ? undefined : hidden} foot={hidden.size > 0 && <FilterNote hidden={all ? 0 : hidden.size} rows={table.rows.length} onAll={() => setAll(!all)} label={all ? 'Filter' : 'Show all'} />} />
          </InlineContext.Provider>
        )}
      </InlineContext.Consumer>
    </div>
  );
}

export function TableLine({ block: b, table, instanceKey, editing, comments, onMouseDown }: { block: Block; table: Table; instanceKey: string; editing: Editing | null; comments: boolean; onMouseDown: (e: React.MouseEvent) => void }) {
  const control = useMemo(() => new TableControl(instanceKey, b.id), [instanceKey, b.id]);
  const host = useRef<HTMLDivElement>(null);
  const cell = editing?.cell ?? null;
  const typing = !!cell?.typing;
  const personal = isPrivateOutline(instanceKey);
  const rows = table.head ? [table.head, ...table.rows] : table.rows;
  control.comments = comments;
  const notes = useTableNotes(b, instanceKey, comments);
  const hidden = control.hidden();
  const filter = useObservable(filterOpen, (f) => f?.key === instanceKey && f.id === b.id);

  useEffect(() => control.mount(), [control]);
  // its filter doesn't outlive it
  useEffect(() => () => {
    const f = filterOpen.get();
    if (f?.key === instanceKey && f.id === b.id) filterOpen.set(null);
  }, [instanceKey, b.id]);
  // before the focus below: someone else's change can move the selected cell
  useLayoutEffect(() => control.sync(), [control, b.text]);

  const td = (row: number, col: number) => host.current?.querySelector('table')?.rows[row]?.cells[col];
  /** the column nearest an x on screen */
  const columnAt = (x: number) => {
    const cells = [...(host.current?.querySelector('table')?.rows[0]?.cells ?? [])];
    const i = cells.findIndex((c) => x < c.getBoundingClientRect().right);
    return i < 0 ? cells.length - 1 : i;
  };

  useLayoutEffect(() => {
    if (!editing) return;
    if (!cell) return control.enter(editing, columnAt);
    const far = td(cell.toRow ?? cell.row, cell.toCol ?? cell.col);
    if (!cell.typing) td(cell.row, cell.col)?.focus({ preventScroll: true });
    if (!far) return;
    revealIfHidden(far);
    const scroller = far.closest<HTMLElement>('.rich-table');
    if (!scroller) return;
    const r = far.getBoundingClientRect();
    const v = scroller.getBoundingClientRect();
    // the room around the table is for its buttons, not a place to leave a cell
    const room = parseFloat(getComputedStyle(scroller).paddingLeft) || 0;
    const left = r.left - v.left - room;
    const right = r.right - v.right + room;
    if (left < 0) scroller.scrollLeft += left;
    else if (right > 0) scroller.scrollLeft += Math.min(right, left);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [control, editing?.seq, cell?.row, cell?.col, cell?.toRow, cell?.toCol, typing]);

  // a menu that took the keyboard gives it back to the selected cell
  const menu = useObservable(menuState, (m) => !!m) || filter;
  const reading = useObservable(commentsUI, (u) => !!u.pop);
  useEffect(() => {
    if (!menu && !reading && cell && !typing && document.activeElement === document.body) td(cell.row, cell.col)?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menu, reading]);

  // the touch bar acts on the selected cell; one being edited says so itself (CellEditor)
  const selected = !!cell && !typing;
  useEffect(() => {
    if (!selected) return;
    // the bar's [[ and # open the cell and go at its end
    const into = (words: string) => {
      const at = control.at();
      if (!at) return;
      flushSync(() => control.type(at.row, at.col));
      setTimeout(() => activeEditor.get()?.type(words), 0);
    };
    const handle: ActiveEditor = { key: instanceKey, block: () => control.block() ?? b, caret: () => 0, type: into, format: () => {}, table: control };
    activeEditor.set(handle);
    return () => {
      if (activeEditor.get() === handle) activeEditor.set(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, control, instanceKey]);

  // ---------------- the mouse, or a finger ----------------

  /** the cell pressed, until it's let go */
  const down = useRef<{ row: number; col: number; again: boolean; dragged: boolean } | null>(null);

  const mouseDown = (e: React.MouseEvent) => {
    if (inEditor(e.target) || (e.target as Element).closest('button')) return;
    const el = cellOf(e.target);
    down.current = null;
    if (e.button !== 0) return;
    // the cell being edited keeps the keyboard until it's known what the press does
    e.preventDefault();
    if (el && e.shiftKey && cell) return control.select(cell.row, cell.col, placeOf(el));
    onMouseDown(e);
    if (!el || e.shiftKey) return;
    const at = placeOf(el);
    down.current = { ...at, again: !!cell && !typing && cell.toRow === undefined && cell.row === at.row && cell.col === at.col, dragged: false };
  };
  const mouseOver = (e: React.MouseEvent) => {
    const from = down.current;
    const el = from && e.buttons & 1 && !press.current?.rows ? cellOf(e.target) : null;
    if (!from || !el) return;
    const to = placeOf(el);
    if (!from.dragged && to.row === from.row && to.col === from.col) return;
    from.dragged = true;
    control.select(from.row, from.col, to);
  };
  const mouseUp = (e: React.MouseEvent) => {
    const from = down.current;
    const rows = press.current?.rows;
    down.current = null;
    if (inEditor(e.target)) return;
    press.current = null;
    if (!from || rows || from.dragged) return;
    const el = cellOf(e.target);
    if (!el) return;
    // A second click edits. So does a tap on another cell while the on-screen keyboard is up, which would close.
    if (!from.again && !(typing && byTouch(e))) return control.select(from.row, from.col);
    const words = el.querySelector<HTMLElement>('.cell');
    control.type(from.row, from.col, { caret: words ? caretAt(words, e.clientX, e.clientY) : -1 });
  };

  const contextMenu = (e: React.MouseEvent) => {
    const el = cellOf(e.target);
    if (inEditor(e.target) || !el) return;
    e.preventDefault();
    e.stopPropagation();
    // from the keyboard there's no pointer to open it at
    openMenu(e.clientX || e.clientY ? e : el.getBoundingClientRect(), cellMenuAt(el));
  };

  // ---------------- the keyboard, on a selected cell ----------------

  const keyDown = (e: React.KeyboardEvent) => {
    if (!cell || typing || inEditor(e.target) || (e.target as Element).closest('button')) return;
    const mod = isMac ? e.metaKey : e.ctrlKey;
    const k = e.key;
    const done = () => {
      e.preventDefault();
      e.stopPropagation();
    };
    const arrow = ({ ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] } as Record<string, [number, number]>)[k];
    if (arrow) {
      done();
      const [dr, dc] = arrow;
      if (e.shiftKey && (mod || e.altKey)) return control.shift(dr ? 'row' : 'col', (dr || dc) as -1 | 1);
      const x = td(cell.row, cell.col)?.querySelector('.cell')?.getBoundingClientRect().left;
      return control.move(dr, dc, { extend: e.shiftKey, far: mod, x });
    }
    if (mod) {
      const key = k.toLowerCase();
      if (key === 'c' || key === 'x') return done(), control.copy(key === 'x');
      if (key === 'z') return done(), void (e.shiftKey ? app.redo() : app.undo());
      if (key === 'a') {
        done();
        const box = boxOf(cell);
        const all = box.top === 0 && box.left === 0 && box.bottom === rows.length - 1 && box.right === rows[0].length - 1;
        return all ? app.select(instanceKey, [b.id]) : control.selectAll();
      }
      if (k === 'Enter') return done(), control.lineBelow();
      return;
    }
    if (k === 'Tab') return done(), control.next(e.shiftKey ? -1 : 1);
    if (k === 'Enter' || k === 'F2') return done(), control.type(cell.row, cell.col);
    if (k === 'Escape') return done(), app.select(instanceKey, [b.id]);
    if (k === 'Backspace' || k === 'Delete') return done(), control.clear();
    if (k === 'Home' || k === 'End') return done(), control.move(0, k === 'Home' ? -1 : 1, { far: true, extend: e.shiftKey });
    if (e.ctrlKey || e.metaKey) return;
    // The first key of a composed character (´ then e, or a word in Japanese) is the browser's to handle: the
    // editor opens and takes the keyboard before it does.
    if (k === 'Dead' || k === 'Process' || k === 'Unidentified' || e.nativeEvent.isComposing) {
      e.stopPropagation();
      flushSync(() => control.type(cell.row, cell.col, { fresh: '' }));
      host.current?.querySelector<HTMLElement>('.cell.lex')?.focus({ preventScroll: true });
      return;
    }
    if (k.length === 1) return done(), control.type(cell.row, cell.col, { fresh: k });
  };

  const paste = (e: React.ClipboardEvent) => {
    if (!cell || typing || inEditor(e.target)) return;
    if (control.paste(e.clipboardData)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  const blur = (e: React.FocusEvent) => {
    const to = e.relatedTarget as HTMLElement | null;
    if (to?.closest('.popover, .typeahead') || host.current?.contains(to)) return;
    setTimeout(() => {
      const now = document.activeElement;
      if (host.current && control.at() && !host.current.contains(now) && !now?.closest('.popover, .typeahead') && !menuState.get()) app.stopEditing();
    }, 0);
  };

  // what's scrolled past the table's left edge isn't drawn over the bullet there
  const scrolled = (e: React.UIEvent) => {
    const el = e.target as HTMLElement;
    if (el.classList.contains('rich-table')) el.toggleAttribute('data-scrolled', el.scrollLeft > 0);
  };

  const button = (part: 'row' | 'col', label: string) => (
    <button
      type="button"
      className={'cell-handle by-' + part}
      tabIndex={-1}
      aria-label={label}
      title={label}
      onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())}
      onClick={(e) => {
        e.stopPropagation();
        const target = e.currentTarget;
        control.selectAll(part);
        openMenu(target.getBoundingClientRect(), control.menu(part), { target });
      }}
    >
      <i aria-hidden="true" className={'ti ' + (part === 'row' ? 'ti-grip-vertical' : 'ti-grip-horizontal')} />
    </button>
  );
  const add = (part: 'row' | 'col', label: string) => (
    <button type="button" className={'table-add by-' + part} tabIndex={-1} aria-label={label} title={label} onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())} onClick={() => (part === 'row' ? control.addRow(rows.length) : control.addColumn(rows[0].length))}>
      <i aria-hidden="true" className="ti ti-plus" />
    </button>
  );

  // A column's own button: its menu, or its filter while there's one, which says that rows are missing.
  const grid = useMemo(() => (b.filter?.length ? readGrid({ ...b, text: b.text ?? '' }) : null), [b]);
  const filteredBy = grid ? b.filter!.map((f) => filterColumn(grid, f)).filter((c) => c >= 0).join() : '';
  const wide = rows[0]?.length ?? 0;
  const heads = useMemo(() => {
    const by = filteredBy.split(',').filter(Boolean).map(Number);
    return Array.from({ length: wide }, (_, c) => {
      const on = by.includes(c);
      return (
        <button
          key={c}
          type="button"
          className={'col-menu' + (on ? ' on' : '')}
          tabIndex={-1}
          aria-label={on ? 'Change this column’s filter' : 'Sort, filter and more'}
          title={on ? 'Filtered' : 'Sort, filter and more'}
          onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())}
          onClick={(e) => {
            e.stopPropagation();
            const target = e.currentTarget;
            const r = target.closest('th, td')!.getBoundingClientRect();
            if (on) return control.openFilter(c, r);
            control.select(0, c);
            openMenu(r, control.menu('col'), { target });
          }}
        >
          <i aria-hidden="true" className={'ti ' + (on ? 'ti-filter-filled' : 'ti-chevron-down')} />
        </button>
      );
    });
  }, [control, wide, filteredBy]);

  return (
    <div ref={host} className="content table-line" data-comments={comments || undefined} onMouseDown={mouseDown} onMouseOver={mouseOver} onMouseUp={mouseUp} onContextMenu={contextMenu} onKeyDown={keyDown} onPaste={paste} onBlur={blur} onScrollCapture={scrolled}>
      {/* chips in a cell open and give their menus, but don't rewrite the line: their places are the cell's, not its */}
      <InlineContext.Consumer>
        {(ctx) => (
          <InlineContext.Provider value={{ ...ctx, blockId: undefined, editable: false, personal }}>
            <DataTable
              table={table}
              notes={notes}
              hidden={hidden}
              foot={filteredBy !== '' && <FilterNote hidden={hidden.size} rows={table.rows.length} onAll={() => control.filter(null)} label="Clear filter" />}
              grid={{
                heads,
                at: cell,
                box: cell && boxOf(cell),
                editor: cell && typing ? <CellEditor key={cell.row + ':' + cell.col} control={control} block={b} instanceKey={instanceKey} editing={editing!} text={rows[cell.row]?.[cell.col] ?? ''} touch={isTouch()} /> : null,
                buttons: cell && { row: button('row', 'Row actions'), col: button('col', 'Column actions'), add: <>{add('row', 'Add a row')}{add('col', 'Add a column')}</> },
              }}
            />
          </InlineContext.Provider>
        )}
      </InlineContext.Consumer>
    </div>
  );
}

