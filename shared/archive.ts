// Archiving. A page that's finished (a closed ticket, a shipped project) can leave every *list* of pages
// while staying reachable through every *link*:
// - hidden by default from the sidebar, ⌘K and [[ (unless nothing else matches), collection views, Tasks,
//   Upcoming, Related, live queries and the query language as a whole (agents included);
// - still there for links, property chips, backlinks and linked references, and for any query that says
//   @archived (only archived) or asks for them (Search's "Include archived").
// It's one field on the page, last-writer-wins like any other, independent of the trash. Journal days are
// never archived: a day isn't something you finish.
import type { ID, Page } from './types';
import type { Store } from './store';
import type { Workspace } from './workspace';
import type { QNode } from './query';

export const isArchived = (p: Page | null | undefined): boolean => !!p?.archivedAt;

/** whether a page lists itself: it exists and isn't archived */
export const isListed = (p: Page | null | undefined): p is Page => !!p && !p.deleted && !p.archivedAt;

/** whether a page can be archived: a live page that isn't a journal day */
export const canArchive = (p: Page | null | undefined): p is Page => !!p && !p.deleted && !p.journalDate;

/** every live page that lists itself */
export function listedPages(store: Store): Page[] {
  return store.livePages().filter((p) => !p.archivedAt);
}

/** a collection's pages that list themselves */
export function listedPagesIn(store: Store, collectionId: ID): Page[] {
  return store.pagesIn(collectionId).filter((p) => !p.archivedAt);
}

/** a collection's archived pages */
export function archivedPagesIn(store: Store, collectionId: ID): Page[] {
  return store.pagesIn(collectionId).filter((p) => !!p.archivedAt);
}

/**
 * Pick pages from a pool the way a picker should (⌘K, [[, the page-link pickers): what `rank` finds among the
 * pages that list themselves, and only when that's nothing, what it finds among the archived ones. The ranking
 * is the caller's own; this only decides which pages it looks through.
 */
export function preferListed<T>(pool: readonly Page[], rank: (pages: Page[]) => T[]): { hits: T[]; archived: T[] } {
  const listed: Page[] = [];
  const archived: Page[] = [];
  for (const p of pool) (p.archivedAt ? archived : listed).push(p);
  const hits = rank(listed);
  return { hits, archived: hits.length || !archived.length ? [] : rank(archived) };
}

// ---------------- the query language ----------------

/** whether a query says anything about @archived, positively or not: then it decides, not the default */
export function mentionsArchived(n: QNode | null): boolean {
  if (!n) return false;
  if (n.type === 'filter') return n.prop === undefined && n.name.toLowerCase() === 'archived';
  if (n.type === 'not') return mentionsArchived(n.item);
  if (n.type === 'and' || n.type === 'or') return n.items.some(mentionsArchived);
  return false;
}

/** whether a query run leaves archived pages (and their lines) out: unless asked for, or the query names @archived */
export const hidesArchived = (ast: QNode | null, includeArchived?: boolean) => !includeArchived && !mentionsArchived(ast);

// ---------------- writes ----------------

/** what an archive or unarchive changed, so Undo can put exactly that back, whatever happened since */
export interface ArchiveChange {
  /** the pages it changed, with the values they had before */
  before: { id: ID; archivedAt: number | null; archivedBy: string | null }[];
}

/** a page's sub-pages, all the way down, among the pages that are live */
function descendants(store: Store, ids: ID[]): Page[] {
  const kids = new Map<ID, Page[]>();
  for (const p of store.livePages()) if (p.parentId) kids.set(p.parentId, [...(kids.get(p.parentId) ?? []), p]);
  const out: Page[] = [];
  const seen = new Set<ID>(ids);
  const walk = (id: ID) => {
    for (const k of kids.get(id) ?? []) {
      if (seen.has(k.id)) continue;
      seen.add(k.id);
      out.push(k);
      walk(k.id);
    }
  };
  ids.forEach(walk);
  return out;
}

function write(ws: Workspace, pages: Page[], f: { archivedAt: number | null; archivedBy: string | null }): ArchiveChange {
  const before = pages.map((p) => ({ id: p.id, archivedAt: p.archivedAt ?? null, archivedBy: p.archivedBy ?? null }));
  // one undo step, and the page's "modified" time stays: archiving changes where a page is listed, not what it says
  if (pages.length) ws.transact(() => pages.forEach((p) => ws.writeRaw('page', p.id, f)));
  return { before };
}

/**
 * Archive pages, and their sub-pages with them: a project's specs and drafts are finished when it is. Journal
 * days and pages already archived are left as they are. Everything archived together gets one time stamp, so
 * unarchiving the page brings back what went with it.
 */
export function archivePages(ws: Workspace, ids: ID[], now = Date.now()): ArchiveChange {
  const s = ws.store;
  const roots = ids.map((id) => s.page(id)).filter(canArchive);
  const pages = [...roots, ...descendants(s, roots.map((p) => p.id))].filter((p, i, a) => canArchive(p) && !p.archivedAt && a.indexOf(p) === i);
  return write(ws, pages, { archivedAt: now, archivedBy: ws.actor.id });
}

/** Unarchive pages, and the sub-pages that were archived with them (the same time stamp); a sub-page archived
    on its own before stays archived. */
export function unarchivePages(ws: Workspace, ids: ID[]): ArchiveChange {
  const s = ws.store;
  const roots = ids.map((id) => s.page(id)).filter((p): p is Page => !!p?.archivedAt);
  const stamps = new Map(roots.map((p) => [p.id, p.archivedAt]));
  // the nearest ancestor being unarchived: a sub-page went with it if it has that page's time stamp
  const rootOf = (k: Page): Page | undefined => {
    const seen = new Set<ID>();
    for (let up = s.page(k.parentId); up && !seen.has(up.id); up = s.page(up.parentId)) {
      if (stamps.has(up.id)) return up;
      seen.add(up.id);
    }
    return undefined;
  };
  const withThem = descendants(s, roots.map((p) => p.id)).filter((k) => !!k.archivedAt && k.archivedAt === rootOf(k)?.archivedAt);
  const pages = [...roots, ...withThem].filter((p, i, a) => a.indexOf(p) === i);
  return write(ws, pages, { archivedAt: null, archivedBy: null });
}

/** put back what an archive or unarchive changed: the toast's Undo, which undoes that and nothing typed since */
export function revertArchive(ws: Workspace, change: ArchiveChange) {
  const pages = change.before.filter((b) => ws.store.page(b.id));
  if (pages.length) ws.transact(() => pages.forEach((b) => ws.writeRaw('page', b.id, { archivedAt: b.archivedAt, archivedBy: b.archivedBy })));
}
