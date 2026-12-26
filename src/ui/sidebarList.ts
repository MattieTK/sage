import type { Page } from '../../shared/types';
import type { Store } from '../../shared/store';

/**
 * How many of a collection's pages the sidebar lists before "Show all". The list is for getting back to
 * what you're working on (the first pages by the collection's own sidebar sort), not for browsing: the
 * collection's views do that. Ten keeps several collections in sight at once.
 */
export const LIST_CAP = 10;

export interface CappedList<T> {
  /** the rows to list, in order */
  rows: T[];
  /** a row from beyond the cap that shows anyway, after the others: the page that's open */
  extra: T | null;
  /** the row that ends the list: "Show all", "Show fewer", or nothing when the list is short */
  toggle: 'all' | 'fewer' | null;
}

/**
 * A long list cut to its first `cap` rows. A list that's only one row over shows whole: "Show all" would
 * take the room of the row it hides. `keepId` is the row that must stay in sight wherever it ranks.
 */
export function capList<T extends { id: string }>(rows: readonly T[], expanded: boolean, keepId?: string | null, cap = LIST_CAP): CappedList<T> {
  if (rows.length <= cap + 1) return { rows: [...rows], extra: null, toggle: null };
  if (expanded) return { rows: [...rows], extra: null, toggle: 'fewer' };
  const extra = keepId ? (rows.slice(cap).find((r) => r.id === keepId) ?? null) : null;
  return { rows: rows.slice(0, cap), extra, toggle: 'all' };
}

/** the pages a collection lists itself: those that aren't a sub-page of a page that still exists */
export function topLevel(pages: readonly Page[], exists: (id: string) => boolean): Page[] {
  return pages.filter((p) => !p.parentId || !exists(p.parentId));
}

/** the pages above `id`, outermost first: the rows that have to be open for it to show in a tree */
export function pathTo(id: string | null | undefined, parentOf: (id: string) => string | null | undefined): string[] {
  const path: string[] = [];
  const seen = new Set<string>(id ? [id] : []);
  let cur = id ? parentOf(id) : undefined;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    path.unshift(cur);
    cur = parentOf(cur);
  }
  return path;
}

const NONE: Page[] = [];
const indexes = new WeakMap<Store, { version: number; kids: Map<string, Page[]> }>();

/**
 * A page's sub-pages, archived ones left out. Every row of a tree asks after every change, so the pages are walked once per
 * change for all of them, not once per row.
 */
export function subPages(store: Store, parentId: string): Page[] {
  let ix = indexes.get(store);
  if (!ix || ix.version !== store.version) {
    const kids = new Map<string, Page[]>();
    for (const p of store.livePages()) {
      // an archived sub-page isn't listed under its parent (shared/archive.ts)
      if (!p.parentId || p.archivedAt) continue;
      const list = kids.get(p.parentId);
      if (list) list.push(p);
      else kids.set(p.parentId, [p]);
    }
    ix = { version: store.version, kids };
    indexes.set(store, ix);
  }
  return ix.kids.get(parentId) ?? NONE;
}
