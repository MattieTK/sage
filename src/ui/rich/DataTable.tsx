// A table: a ```csv / ```tsv / ```table block, a line holding a markdown table, lines typed as | cells |, or the pages a live query found
// on a slide. Cells are read as a line of text is (bold, links, tags, dates), and columns of numbers are set
// to the right with figures of equal width, so they can be compared down the column.
// The same component draws a table being edited (`TableLine`), which says what's selected and what goes in its cell.
import { memo, type ReactNode } from 'react';
import type { Align, Table } from '../../../shared/rich';
import { InlineText } from '../outliner/Inline';
import type { TableNotes } from '../outliner/TableNotes';
import { cx } from '../util';

/** How a table that can be edited is drawn. Row 0 is the first one there is: the header, when there's one. */
export interface GridState {
  /** the cell the keyboard is on, and the cells selected with it */
  at: { row: number; col: number } | null;
  box: { top: number; bottom: number; left: number; right: number } | null;
  /** in place of the text of the cell at `at` */
  editor: ReactNode;
  /** the buttons of the row and column at `at`, and those adding one */
  buttons: { row: ReactNode; col: ReactNode; add: ReactNode } | null;
  /** a button in each column's header, for what's done by column */
  heads: ReactNode[];
}

interface CellProps {
  text: string;
  head?: boolean;
  num: boolean;
  align?: Align | null;
  /** can be selected */
  live?: boolean;
  selected?: boolean;
  at?: boolean;
  editor?: ReactNode;
  /** says there's a comment on it */
  mark?: ReactNode;
  /** that comment is the one being read */
  noted?: boolean;
  more?: ReactNode;
  children?: ReactNode;
}

const Cell = memo(function Cell({ text, head, num, align, live, selected, at, editor, mark, noted, more, children }: CellProps) {
  const Tag = head ? 'th' : 'td';
  return (
    <Tag
      scope={head ? 'col' : undefined}
      className={cx(num && 'num', selected && 'sel', at && 'at', noted && 'noted') || undefined}
      style={align ? { textAlign: align } : undefined}
      tabIndex={live ? -1 : undefined}
      aria-selected={live ? !!selected : undefined}
    >
      {editor ?? <div className="cell">{text ? <InlineText text={text} /> : null}</div>}
      {more}
      {mark}
      {children}
    </Tag>
  );
});

interface DataTableProps {
  table: Table;
  className?: string;
  grid?: GridState;
  notes?: TableNotes | null;
  /** rows a filter leaves out, numbered as in GridState. They keep their place in the table, so every row has the same number either way. */
  hidden?: ReadonlySet<number>;
  /** under the table */
  foot?: ReactNode;
}

export function DataTable({ table, className, grid, notes, hidden, foot }: DataTableProps) {
  const first = table.head ? 1 : 0;
  // the last row there is to see has no line under it
  let last = hidden?.size ? table.rows.length + first - 1 : -1;
  while (last >= first && hidden!.has(last)) last--;
  const row = (cells: string[], r: number, head?: boolean) => (
    <tr key={r} hidden={hidden?.has(r) || undefined} className={r === last ? 'last' : undefined}>
      {cells.map((text, c) => {
        const at = !!grid?.at && grid.at.row === r && grid.at.col === c;
        const box = grid?.box;
        const buttons = grid?.at && grid.buttons;
        const rowButton = buttons && c === 0 && grid.at!.row === r && buttons.row;
        const colButton = buttons && r === 0 && grid.at!.col === c && buttons.col;
        return (
          // where the table says a column goes, else to the right for figures
          <Cell
            key={c}
            text={text}
            head={head}
            num={table.numeric[c]}
            align={table.align?.[c]}
            live={!!grid}
            selected={!!box && r >= box.top && r <= box.bottom && c >= box.left && c <= box.right}
            at={at}
            editor={(at && grid?.editor) || undefined}
            mark={notes?.cells.get(r + ':' + c)}
            noted={!!notes && notes.on === r + ':' + c}
            more={r === 0 ? grid?.heads[c] : undefined}
          >
            {rowButton || colButton ? <>{rowButton}{colButton}</> : undefined}
          </Cell>
        );
      })}
    </tr>
  );
  const drawn = (
    <table role={grid ? 'grid' : undefined} aria-multiselectable={grid ? true : undefined}>
      {table.head && <thead>{row(table.head, 0, true)}</thead>}
      <tbody>{table.rows.map((r, i) => row(r, i + first))}</tbody>
    </table>
  );
  return (
    <div className={cx('rich-table', grid && 'live', grid?.at && 'on', notes && 'has-notes', className)}>
      {grid || notes ? (
        <div className={cx('table-frame', notes?.on === '' && 'noted')}>
          {drawn}
          {notes?.table}
          {grid?.at && grid.buttons?.add}
        </div>
      ) : drawn}
      {foot}
      {table.note && <div className="rich-table-note">{table.note}</div>}
    </div>
  );
}
