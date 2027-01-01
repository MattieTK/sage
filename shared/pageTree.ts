// Sub-pages in a collection view: turns the flat list of pages a view shows into rows nested under their
// parent pages. No store and no UI in here, so it can be tested on plain data.
import type { ID, Page } from './types';

export interface PageTree {
  /** rows at the top level, in the order the view gave */
  roots: Page[];
  /** the rows nested under a page, in the order the view gave */
  kids: Map<ID, Page[]>;
  /** the row a page nests under */
  parent: Map<ID, ID>;
  /**
   * The ancestors a row has that the view doesn't show (filtered out, or not matching the search), outermost
   * first: the ones between it and the row it nests under, or all of them when it sits at the top level.
   */
  crumb: Map<ID, Page[]>;
}

export interface TreeRow {
  page: Page;
  depth: number;
  /** how many rows nest directly under this one, shown or not */
  kids: number;
  open: boolean;
  crumb: Page[];
  parentId: ID | null;
}

/**
 * Nest `pages` (what the view shows, already filtered and sorted) under their parents.
 *
 * `all` is every page the view could show before filtering. A page nests under its nearest ancestor that is
 * shown; ancestors that aren't shown become its crumb, so a match is never hidden behind a page that didn't
 * match. A parent that isn't in `all` (another collection, the trash) doesn't count: its sub-pages sit at the
 * top level. So does a page that is its own ancestor, which only bad data can produce.
 *
 * Sorting needs no work here. `pages` arrives in the view's order, and taking each parent's sub-pages out of
 * it in that order sorts them by the same rule among themselves.
 */
export function buildPageTree(pages: readonly Page[], all: readonly Page[] = pages): PageTree {
  const tree: PageTree = { roots: [], kids: new Map(), parent: new Map(), crumb: new Map() };
  // most collections have no sub-pages at all: nothing to look up
  if (!pages.some((p) => p.parentId)) {
    tree.roots = [...pages];
    return tree;
  }
  const shown = new Set<ID>();
  for (const p of pages) shown.add(p.id);
  const known = new Map<ID, Page>();
  for (const p of all) known.set(p.id, p);
  for (const p of pages) known.set(p.id, p);

  for (const p of pages) {
    const at = place(p, shown, known);
    if (at.crumb.length) tree.crumb.set(p.id, at.crumb);
    if (!at.parent) {
      tree.roots.push(p);
      continue;
    }
    tree.parent.set(p.id, at.parent);
    const sibs = tree.kids.get(at.parent);
    if (sibs) sibs.push(p);
    else tree.kids.set(at.parent, [p]);
  }
  return tree;
}

const TOP: { parent: ID | null; crumb: Page[] } = { parent: null, crumb: [] };

/** walk up from a page to the nearest ancestor that is shown, collecting the ones passed on the way */
function place(p: Page, shown: ReadonlySet<ID>, known: ReadonlyMap<ID, Page>): { parent: ID | null; crumb: Page[] } {
  if (!p.parentId) return TOP;
  const seen = new Set<ID>([p.id]);
  const passed: Page[] = [];
  let parent: ID | null = null;
  let cur = p;
  // The walk goes on past the row it nests under, to the top: a page that turns out to be its own ancestor
  // must not nest at all, or it and the pages in its loop would hold each other and none would be a root.
  for (;;) {
    const up = cur.parentId ? known.get(cur.parentId) : undefined;
    if (!up) break;
    if (up.id === p.id) return TOP;
    if (seen.has(up.id)) {
      // a loop further up that this page isn't part of: what it nests under still stands
      if (!parent) return TOP;
      break;
    }
    seen.add(up.id);
    if (!parent) {
      if (shown.has(up.id)) parent = up.id;
      else passed.unshift(up);
    }
    cur = up;
  }
  return { parent, crumb: passed };
}

/** The rows on screen, top to bottom: each open row is followed by the rows under it. */
export function treeRows(tree: PageTree, isOpen: (id: ID) => boolean): TreeRow[] {
  const rows: TreeRow[] = [];
  const add = (p: Page, depth: number, parentId: ID | null) => {
    const kids = tree.kids.get(p.id);
    const open = !!kids && isOpen(p.id);
    rows.push({ page: p, depth, kids: kids?.length ?? 0, open, crumb: tree.crumb.get(p.id) ?? NONE, parentId });
    if (open) for (const k of kids!) add(k, depth + 1, p.id);
  };
  for (const p of tree.roots) add(p, 0, null);
  return rows;
}

const NONE: Page[] = [];

/**
 * Each sub-page's parent, for views that show pages flat (boards, galleries, calendars). The same parents
 * count as above: a page in `all` that isn't the sub-page's own descendant.
 */
export function parentPages(all: readonly Page[]): Map<ID, Page> {
  const out = new Map<ID, Page>();
  const tree = buildPageTree(all);
  if (!tree.parent.size) return out;
  const byId = new Map<ID, Page>();
  for (const p of all) byId.set(p.id, p);
  for (const [id, parentId] of tree.parent) out.set(id, byId.get(parentId)!);
  return out;
}
