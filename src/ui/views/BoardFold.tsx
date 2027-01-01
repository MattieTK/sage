// Folding a board's columns: the control in a column's head, the strip a folded column becomes, the head's
// menu, and where the folded set is kept.
import { useMemo } from 'react';
import type { Collection, View } from '../../../shared/types';
import { foldOthers, toggleFold, type BoardGroup } from '../../../shared/board';
import { app } from '../../client/app';
import { Observable, useObservable } from '../../client/observable';
import type { MenuItem } from '../Menu';

// Which columns are folded is part of the view, so it syncs like the view's other options. Read-only
// members can't change a view: what they fold is kept here, for the session.
const sessionFolds = new Observable<Record<string, string[]>>({});

/** a change to the folded set, given the set as it is when the change is made */
export type FoldChange = (now: string[]) => string[];

export function useFolded(c: Collection, view: View): { folded: Set<string>; change: (fn: FoldChange) => void } {
  const readOnly = useObservable(app.readOnly);
  const key = c.id + '/' + view.id;
  const own = useObservable(sessionFolds, (s) => s[key]);
  const ids = (readOnly ? own : undefined) ?? view.foldedGroups;
  const folded = useMemo(() => new Set(ids), [ids]);
  // a menu can stay open while the view changes (another device folds a column): read the set when it's used
  const change = (fn: FoldChange) => {
    const saved = app.store.collection(c.id)?.views.find((v) => v.id === view.id)?.foldedGroups ?? [];
    if (app.readOnly.get()) return sessionFolds.update({ [key]: fn(sessionFolds.get()[key] ?? saved) });
    const next = fn(saved);
    app.ws.updateView(c.id, view.id, { foldedGroups: next.length ? next : undefined });
  };
  return { folded, change };
}

/** a column head's right-click menu; `shown` are the columns on the board now, `groups` every column it can have */
export function columnMenu(g: BoardGroup, groups: BoardGroup[], shown: BoardGroup[], folded: Set<string>, change: (fn: FoldChange) => void): MenuItem[] {
  const others = shown.filter((x) => x.id !== g.id);
  const isFolded = folded.has(g.id);
  return [
    { id: 'fold', label: isFolded ? 'Unfold column' : 'Fold column', icon: isFolded ? 'ti-arrows-diagonal-2' : 'ti-arrows-diagonal-minimize-2', run: () => change((now) => toggleFold(now, g.id)) },
    // with one other column open, folding the others is just folding that one
    ...(others.filter((x) => !folded.has(x.id)).length > 1 ? [{ id: 'others', label: 'Fold all others', icon: 'ti-arrows-minimize', run: () => change(() => foldOthers(groups, g.id)) }] : []),
    ...(others.some((x) => folded.has(x.id)) ? [{ id: 'all', label: 'Unfold all', icon: 'ti-arrows-maximize', run: () => change(() => []) }] : []),
  ];
}

/** a column's name, as its head and its folded strip both show it */
export function GroupLabel({ g }: { g: BoardGroup }) {
  return g.color ? <span className="chip colored" style={{ ['--c' as string]: g.color } as React.CSSProperties}>{g.label}</span> : <span className="name">{g.label}</span>;
}

/** the fold control in a column's head: it lies over the head's free space, so showing it on hover moves nothing */
export function FoldButton({ g, onFold, focus }: { g: BoardGroup; onFold: () => void; focus?: boolean }) {
  return (
    <span className="board-fold">
      <button className="icon-btn" title="Fold column" aria-label={`Fold column ${g.label}`} aria-expanded autoFocus={focus} onClick={onFold}>
        <i aria-hidden="true" className="ti ti-arrows-diagonal-minimize-2" />
      </button>
    </span>
  );
}

/** what a folded column shows instead of its head and cards: a strip that opens it, with its name and count written down it */
export function FoldedColumn({ g, count, onUnfold, focus }: { g: BoardGroup; count: number; onUnfold: () => void; focus?: boolean }) {
  return (
    <button className="board-col-strip" title="Unfold column" aria-label={`Unfold column ${g.label}, ${count} ${count === 1 ? 'card' : 'cards'}`} aria-expanded={false} autoFocus={focus} onClick={onUnfold}>
      {/* the size of the buttons in the heads beside it, so the names below start level whatever that size is */}
      <span className="icon-btn" aria-hidden="true">
        <i aria-hidden="true" className="ti ti-arrows-diagonal-2" />
      </span>
      <GroupLabel g={g} />
      <span className="n">{count}</span>
    </button>
  );
}
