// The comments on a table, drawn on the table: a mark in the corner of a cell that has one, as a spreadsheet does, and
// under the table's first column who commented on it as a whole. Neither takes any room, and there's nothing for a
// table without comments: they're started from its menus (tableControl.ts).
import { useMemo, type ReactNode } from 'react';
import { anchorOf, gridOf, readAs } from '../../../shared/comments';
import { findCell } from '../../../shared/cell-anchor';
import type { CellAt } from '../../../shared/grid';
import type { Block } from '../../../shared/types';
import { app } from '../../client/app';
import { useData, useObservable } from '../../client/observable';
import { author, commentsUI, openTableComments } from '../comments/state';
import { cx } from '../util';

export interface TableNotes {
  /** by `row:col` */
  cells: Map<string, ReactNode>;
  table: ReactNode;
  /** the cell whose thread is in focus, or being written; '' when it's one on the whole table */
  on: string | null;
}

interface Note {
  id: string;
  at: CellAt | null;
  by: string;
  text: string;
}

const placeOf = (at: CellAt | null | undefined) => (at ? at.row + ':' + at.col : null);

export function useTableNotes(b: Block, instanceKey: string, enabled: boolean): TableNotes | null {
  // as one value, so a table is drawn again only when what its marks say changes
  const found = useData(
    app.store,
    () => {
      const block = enabled ? app.store.block(b.id) : undefined;
      const starts = block ? app.store.threadStarts({ blockId: b.id }).filter((c) => !c.resolvedAt) : [];
      return starts.length ? JSON.stringify(starts.map((c): Note => ({ id: c.id, at: anchorOf(block, c).cell ?? null, by: c.createdBy ?? '', text: readAs(c.text).slice(0, 140) }))) : '';
    },
    [b.id, enabled],
  );
  const notes = useMemo(() => (found ? (JSON.parse(found) as Note[]) : []), [found]);
  const on = useObservable(commentsUI, (u) => {
    if (!enabled) return null;
    if (u.draft?.blockId === b.id) {
      const g = u.draft.key === instanceKey ? gridOf(b) : null;
      return g ? (placeOf(u.draft.cell && findCell(g, u.draft.cell)) ?? '') : null;
    }
    const note = u.active ? notes.find((n) => n.id === u.active) : undefined;
    return note ? (placeOf(note.at) ?? '') : null;
  });

  return useMemo(() => {
    if (!notes.length && on === null) return null;
    const by = new Map<string, Note[]>();
    for (const n of notes) by.set(placeOf(n.at) ?? '', [...(by.get(placeOf(n.at) ?? '') ?? []), n]);
    const cells = new Map<string, ReactNode>();
    let table: ReactNode = null;
    for (const [place, list] of by) {
      const who = author(list[0].by);
      const more = list.length > 1 ? ` (and ${list.length - 1} more)` : '';
      const label = `${list.length > 1 ? `${list.length} comments` : 'Comment'} on this ${place ? 'cell' : 'table'}, ${list.length > 1 ? 'the first ' : ''}by ${who.name}`;
      const mark = (
        <button
          type="button"
          className={place ? 'cell-mark' : 'table-mark'}
          data-thread={list[0].id}
          title={`${who.name}: ${list[0].text}${more}`}
          aria-label={label}
          // a cell that's being edited stays open
          onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())}
          onClick={(e) => {
            e.stopPropagation();
            const block = app.store.block(b.id);
            if (block) openTableComments(instanceKey, block, list[0].at);
          }}
        >
          {!place && (
            <>
              <span className={cx('cavatar', who.agent && 'agent')} style={{ background: who.color }} aria-hidden="true">
                {who.agent ? '✦' : who.name.slice(0, 1).toUpperCase()}
              </span>
              {list.length > 1 && <span aria-hidden="true">{list.length}</span>}
            </>
          )}
        </button>
      );
      if (place) cells.set(place, mark);
      else table = mark;
    }
    return { cells, table, on };
  }, [notes, on, b.id, instanceKey]);
}
