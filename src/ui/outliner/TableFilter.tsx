// Which rows of a table to show, by one column: its values to tick, and for words, numbers or dates what they must
// have or lie between. The table's rows change as it's set.
import { useEffect, useRef } from 'react';
import { app } from '../../client/app';
import { useData, useObservable } from '../../client/observable';
import { ticked, toggled } from '../../../shared/table-view';
import type { ColumnFilter } from '../../../shared/types';
import { Popover } from '../Menu';
import { displayText } from './tokens';
import { filterOpen, tableControl, type TableControl } from './tableControl';

/** more values than this are found by typing */
const LISTED = 200;

/** Drawn once for the app: inside the table, what's pressed in it would be the table's to handle. */
export function TableFilterHost() {
  const open = useObservable(filterOpen);
  // what there is to tick changes with the table
  useData(app.store, () => app.store.block(open?.id ?? null), [open?.id]);
  const control = open && tableControl(open.key, open.id);
  return control ? <TableFilter key={open.key + open.id + open.col} control={control} col={open.col} anchor={open.anchor} /> : null;
}

function TableFilter({ control, col, anchor }: { control: TableControl; col: number; anchor: DOMRect }) {
  const box = useRef<HTMLDivElement>(null);
  const close = () => filterOpen.set(null);
  const about = control.columnFilter(col);
  useEffect(() => {
    // not on touch: the sheet would open under a keyboard nobody asked for
    if (!matchMedia('(pointer: coarse)').matches) box.current?.querySelector('input')?.focus({ preventScroll: true });
  }, []);
  // its column went while it was open
  useEffect(() => {
    if (!about) close();
  }, [about]);
  if (!about) return null;
  const { filter, kind, choices, name } = about;
  const set = (patch: Partial<ColumnFilter>) => control.filter(col, patch);
  const field = (label: string, key: 'has' | 'min' | 'max', type: string) => (
    <label className="table-filter-field">
      <span>{label}</span>
      <input className="input" type={type} inputMode={kind === 'number' ? 'decimal' : undefined} value={filter?.[key] ?? ''} onChange={(e) => set({ [key]: e.target.value })} />
    </label>
  );
  return (
    <Popover x={anchor.left} y={anchor.bottom + 4} anchorBottom={anchor.top} width={272} onClose={close} className="table-filter" stableTop>
      <div
        ref={box}
        role="dialog"
        aria-label={`Filter ${name}`}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key !== 'Escape' && (e.key !== 'Enter' || (e.target as HTMLElement).closest('button'))) return;
          e.preventDefault();
          close();
        }}
      >
        <div className="table-filter-head">
          <span>Show rows by {name}</span>
          {filter && <button type="button" className="btn small ghost" onClick={() => control.filter(col)}>Clear</button>}
        </div>
        <div className="table-filter-fields">
          {kind === 'text' ? field('Contains', 'has', 'text') : kind === 'number' ? <>{field('At least', 'min', 'text')}{field('At most', 'max', 'text')}</> : <>{field('From', 'min', 'date')}{field('To', 'max', 'date')}</>}
        </div>
        <div className="table-filter-bar">
          <span>{choices.length === 1 ? '1 value' : `${choices.length} values`}</span>
          <button type="button" className="btn small ghost" onClick={() => set({ is: undefined, not: undefined })}>All</button>
          <button type="button" className="btn small ghost" onClick={() => set({ is: [], not: undefined })}>None</button>
        </div>
        <div className="table-filter-list">
          {choices.slice(0, LISTED).map(({ words, cell, count }) => (
            <label key={words}>
              <input type="checkbox" checked={ticked(filter, words)} onChange={() => set(toggled(filter, words))} />
              <span className={words ? 'words' : 'words blank'}>{displayText(cell).trim() || 'Blank'}</span>
              <span className="n">{count}</span>
            </label>
          ))}
          {choices.length > LISTED && <div className="muted small">{choices.length - LISTED} more. Narrow them down above.</div>}
        </div>
      </div>
    </Popover>
  );
}
