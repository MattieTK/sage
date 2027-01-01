// Page structure: folding a whole outline to a level, moving lines to another page, turning a line into a
// page, and moving or duplicating pages. Each is one write to the workspace, so one step to undo.
import { uid } from './hlc';
import type { Store } from './store';
import type { Workspace } from './workspace';
import type { Block, ID, Page } from './types';
import { parseInline, plainText } from './inline';

export function pairedHeadings(a?: Block, b?: Block) {
  return !!a?.columns?.group && a.type === 'heading' && b?.type === 'heading' &&
    a.columns.group === b.columns?.group && a.pageId === b.pageId && !a.parentId && !b.parentId;
}

// ---------------- folds ----------------

/** Collapse every line with children (`all`), expand every one (`none`), or show `n` levels: lines above
    level n open, lines at level n folded, deeper lines left as they were (they're hidden either way, and
    keep their own folds for when their parent is opened). */
export type FoldTarget = number | 'all' | 'none';

/** The lines whose fold changes for `target`, in an outline (`rootId`: a zoomed-in line's, counted from its
    children). Lines already folded the way the target wants aren't written. */
export function foldChanges(store: Store, pageId: ID, rootId: ID | null, target: FoldTarget): [ID, boolean][] {
  const out: [ID, boolean][] = [];
  if (rootId) {
    // a zoomed-in line folded shows nothing under it
    const root = store.block(rootId);
    if (root?.collapsed && target !== 'all') out.push([rootId, false]);
  }
  for (const { block, depth } of store.flatten(pageId, rootId)) {
    if (!store.hasChildren(block.id)) continue;
    const want = target === 'all' ? true : target === 'none' ? false : depth < target - 1 ? false : depth === target - 1 ? true : undefined;
    if (want !== undefined && !!block.collapsed !== want) out.push([block.id, want]);
  }
  return out;
}

/** Write folds as one undo step. A fold is how the outline is shown, not an edit: it touches no modified
    time (so lines don't become "newest" in queries) and page history doesn't show it. Unlabelled, so it never
    merges with a fold made just before it. */
export function applyFolds(ws: Workspace, changes: [ID, boolean][]): number {
  if (!changes.length) return 0;
  ws.transact(() => {
    for (const [id, on] of changes) ws.writeRaw('block', id, { collapsed: on || null });
  });
  return changes.length;
}

export function foldTo(ws: Workspace, pageId: ID, rootId: ID | null, target: FoldTarget): number {
  return applyFolds(ws, foldChanges(ws.store, pageId, rootId, target));
}

/** Open the lines a line is folded away under, so it can be shown. */
export function unfoldTo(ws: Workspace, blockId: ID, rootId: ID | null = null): number {
  // ancestors come outermost first; in a zoom, only the zoomed-into line and those under it count
  const anc = ws.store.ancestors(blockId);
  const from = rootId ? Math.max(0, anc.findIndex((a) => a.id === rootId)) : 0;
  const changes: [ID, boolean][] = anc.slice(from).filter((a) => a.collapsed).map((a) => [a.id, false]);
  return applyFolds(ws, changes);
}

// ---------------- lines ----------------

/** The lines of the loop a line is in, or [] when it isn't in one: following parents from it leads back to it.
    Deleted lines count, since restoring one mustn't close a loop. */
export function loopOf(store: Store, id: ID): Block[] {
  const out: Block[] = [];
  const seen = new Set<ID>();
  for (let b = store.blocks.get(id); b && !seen.has(b.id); b = b.parentId ? store.blocks.get(b.parentId) : undefined) {
    seen.add(b.id);
    out.push(b);
    if (b.parentId === id) return out;
  }
  return [];
}

/** Lines in the order an outline shows them: top-level selected lines (their children come along). */
export function outlineRoots(store: Store, ids: ID[]): Block[] {
  const set = new Set(ids);
  const blocks = ids.map((id) => store.block(id)).filter((b): b is Block => !!b && !store.ancestors(b.id).some((a) => set.has(a.id)));
  if (blocks.length < 2) return blocks;
  const pageId = blocks[0].pageId;
  const pos = new Map(store.flatten(pageId).map((r, i) => [r.block.id, i]));
  return blocks.sort((a, b) => (a.pageId === b.pageId ? (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0) : 0));
}

/** Move lines (each with its children) to the end of another page, in their order. The lines keep their
    ids, so ((references)) to them and their backlink counts stay as they were. */
export function moveToPage(ws: Workspace, ids: ID[], pageId: ID): Block[] {
  const store = ws.store;
  if (!store.page(pageId)) throw new Error('No such page');
  const roots = outlineRoots(store, ids).filter((b) => b.pageId !== pageId || b.parentId !== null);
  if (!roots.length) return [];
  ws.transact(() => {
    let after: ID | undefined = store.childrenOf(pageId, null).slice(-1)[0]?.id;
    for (const b of roots) {
      ws.moveBlock(b.id, after ? { pageId, parentId: null, after } : { pageId, parentId: null });
      after = b.id;
    }
  });
  return roots.map((b) => store.block(b.id)!).filter(Boolean);
}

/** A line's text as a page title: what it reads as, without markup, and without brackets (a title is
    linked as [[Title]]). */
export function titleFromText(text: string): string {
  return cleanTitle(plainText(parseInline(text ?? '')));
}

/** Text fit to be a page title: one line, no brackets. */
export function cleanTitle(s: string): string {
  return s.replace(/[[\]]/g, '').replace(/\s+/g, ' ').trim();
}

/** `title`, or `title (2)`, `title (3)`… whichever no live page has yet. */
export function freeTitle(store: Store, title: string): string {
  if (!store.pageByTitle(title)) return title;
  for (let n = 2; ; n++) {
    const t = `${title} (${n})`;
    if (!store.pageByTitle(t)) return t;
  }
}

/**
 * Turn a line into a page: its text becomes the title, its children the body (the same lines, so references
 * to them still work), and a [[link]] to the new page takes its place. The page is a sub-page of the one the
 * line was on, in the same collection; a line in the journal makes a page in the default collection, since a
 * journal day's collection holds only days. One undo step.
 */
export function turnIntoPage(ws: Workspace, blockId: ID, opts: { title?: string } = {}): Page | null {
  const store = ws.store;
  const b = store.block(blockId);
  const host = b && store.page(b.pageId);
  if (!b || !host) return null;
  // the app passes the line as a reader sees it (dates and people worded); agents get the raw text
  const base = cleanTitle(opts.title ?? '') || titleFromText(b.text);
  if (!base) return null;
  const title = freeTitle(store, base);
  const inJournal = !!host.journalDate || store.collection(host.collectionId)?.kind === 'journal';
  const collectionId = inJournal ? ws.defaultCollection()?.id : host.collectionId;
  return ws.transact(() => {
    // no template body: the page's body is the line's children
    const p = ws.createPage({ collectionId, title, parentId: inJournal ? null : host.id, markdown: '' });
    let after: ID | undefined;
    for (const k of store.childrenOf(b.pageId, b.id)) {
      ws.moveBlock(k.id, after ? { pageId: p.id, parentId: null, after } : { pageId: p.id, parentId: null });
      after = k.id;
    }
    ws.updateBlock(b.id, { text: `[[${title}]]`, collapsed: null });
    return store.page(p.id)!;
  });
}

// ---------------- pages ----------------

/** Whether `pageId` may become a sub-page of `parentId`: not of itself, nor of one of its own sub-pages. */
export function canNestUnder(store: Store, pageId: ID, parentId: ID | null): boolean {
  if (!parentId) return true;
  const seen = new Set<ID>();
  for (let p: ID | null | undefined = parentId; p && !seen.has(p); p = store.page(p)?.parentId) {
    if (p === pageId) return false;
    seen.add(p);
  }
  return true;
}

// Page and line duplication both keep folds, attachments, list settings and
// paired headings. Give copies their own column groups and fresh block ids.
function copyBranches(ws: Workspace, lines: Block[], pageId: ID, parentId: ID | null, after?: ID) {
  const groups = new Map<ID, ID>();
  const walk = (branches: Block[], parentId: ID | null, after?: ID) => {
    for (const b of branches) {
      if (b.columns && !groups.has(b.columns.group)) groups.set(b.columns.group, uid());
      const columns = b.columns && { ...b.columns, group: groups.get(b.columns.group)! };
      const copy = ws.createBlock({ pageId, parentId, after }, {
        text: b.text, type: b.type, level: b.level, taskProgress: b.taskProgress, illustration: b.illustration, columns,
        status: b.status, lang: b.lang, url: b.url, w: b.w, h: b.h, html: b.html,
        collapsed: b.collapsed, props: b.props ? structuredClone(b.props) : null,
      });
      walk(ws.store.childrenOf(b.pageId, b.id), copy.id);
      after = copy.id;
    }
  };
  walk(lines, parentId, after);
}

export function duplicateLines(ws: Workspace, lines: Block[]) {
  const last = lines.at(-1);
  if (!last || lines.some(b => b.pageId !== last.pageId || b.parentId !== last.parentId)) return;
  ws.transact(() => copyBranches(ws, lines, last.pageId, last.parentId, last.id));
}

/** Copy a page: its properties, icon, banner and lines (folds included), and with `subPages` its sub-pages,
    each copied under the copy. Lines get new ids; references in them still point to the lines they did. */
export function duplicatePage(ws: Workspace, pageId: ID, opts: { subPages?: boolean; title?: string } = {}): Page {
  const store = ws.store;
  const copy = (src: Page, parentId: ID | null, title: string): Page => {
    const p = ws.createPage({ collectionId: src.collectionId, title, parentId, icon: src.icon ?? null, banner: src.banner ?? null, docMode: src.docMode ?? null, markdown: '' });
    // values as stored: going through createPage would read page links as titles (see setRelation)
    ws.updatePage(p.id, { props: structuredClone(src.props ?? {}) });
    copyBranches(ws, store.childrenOf(src.id, null), p.id, null);
    if (opts.subPages) for (const s of store.livePages().filter((x) => x.parentId === src.id)) copy(s, p.id, freeTitle(store, `${s.title || 'Untitled'} (copy)`));
    return p;
  };
  const src = store.page(pageId);
  if (!src) throw new Error('No such page');
  return ws.transact(() => store.page(copy(src, src.parentId ?? null, opts.title ?? freeTitle(store, `${src.title || 'Untitled'} (copy)`)).id)!);
}
