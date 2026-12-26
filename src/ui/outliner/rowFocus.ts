import type { Editing, UIState } from '../../client/app';
import { shallowEqual } from '../../client/observable';

/**
 * The line being edited and the selected lines of one outline. The outline reads them from the UI state with
 * one listener and wakes only the rows whose state changed. A row listening to the UI state itself made every
 * UI change run a selector per line (6,000 on a 3,000-line page), and passing the state down as props made
 * every caret move re-render the whole outline.
 */
export class RowFocus {
  private editing: Editing | null = null;
  private ids: string[] | null = null;
  private selected: ReadonlySet<string> = new Set();
  private subs = new Map<string, Set<() => void>>();

  constructor(readonly key: string) {}

  /** this line's editing state while it's being edited (the same object until it changes) */
  editingOf(id: string): Editing | null {
    return this.editing?.blockId === id ? this.editing : null;
  }

  isSelected(id: string): boolean {
    return this.selected.has(id);
  }

  /** take the outline's part of the UI state and wake the rows it changes; returns how many */
  read(u: Pick<UIState, 'editing' | 'selection'>): number {
    const changed = new Set<string>();
    const ed = u.editing?.key === this.key ? u.editing : null;
    if (!shallowEqual(ed, this.editing)) {
      if (this.editing) changed.add(this.editing.blockId);
      if (ed) changed.add(ed.blockId);
      this.editing = ed;
    }
    const ids = u.selection?.key === this.key ? u.selection.ids : null;
    if (ids !== this.ids) {
      this.ids = ids;
      const next = new Set(ids);
      for (const id of this.selected) if (!next.has(id)) changed.add(id);
      for (const id of next) if (!this.selected.has(id)) changed.add(id);
      this.selected = next;
    }
    for (const id of changed) this.subs.get(id)?.forEach((fn) => fn());
    return changed.size;
  }

  subscribe(id: string, fn: () => void): () => void {
    let s = this.subs.get(id);
    if (!s) this.subs.set(id, (s = new Set()));
    s.add(fn);
    return () => {
      s.delete(fn);
      if (!s.size) this.subs.delete(id);
    };
  }
}
