import { storageNamespace } from '../identity';
// Starter content: a guided tutorial (what a new workspace starts with) and sample data (to try features and
// test changes on). Everything a set creates is marked with its name (EntityBase.seed), so it can be removed
// later without touching what people wrote, even on the tutorial's own pages or the journal.
//
// Removing and erasing are ordinary edits, not a wipe: pages go to the trash (restorable), lines are
// deleted, and the ops sync like any other change, so every device's copy converges on the result.
import type { Workspace } from '../workspace';
import type { Store } from '../store';
import type { Block, Collection, EntityBase, SeedSet } from '../types';
import { AGENTS_COLLECTION } from '../agents';
import { ensureBasics, NOTES_COLLECTION } from './basics';
import { tutorial } from './tutorial';
import { sample, HELLO_PLUGIN } from './sample';

export { ensureBasics, HELLO_PLUGIN };

export const SEED_SETS: Record<SeedSet, { label: string; build: (ws: Workspace) => void }> = {
  tutorial: { label: 'Tutorial', build: tutorial },
  sample: { label: 'Sample data', build: sample },
};

/** add a starter set (on top of whatever the workspace holds) */
export function seedWorkspace(ws: Workspace, set: SeedSet = 'tutorial') {
  ws.transact(() => {
    ensureBasics(ws);
    const prev = ws.seed;
    ws.seed = set;
    try {
      SEED_SETS[set].build(ws);
    } finally {
      ws.seed = prev;
    }
  }, 'seed');
}

/**
 * Which set an entity belongs to, if any. Workspaces made before content was marked have the old sample in
 * them unmarked: it was all created in one go with the original welcome page, within a few milliseconds of
 * it, which nothing a person does can match.
 */
function starterOf(store: Store): (e: EntityBase) => SeedSet | null {
  const originalTitle = storageNamespace === 'sage' ? null : 'Welcome to ' + storageNamespace[0].toUpperCase() + storageNamespace.slice(1);
  const welcome = originalTitle && [...store.pages.values()].find((p) => p.title === originalTitle && !p.seed && !p.journalDate);
  const from = welcome ? welcome.createdAt - 2000 : Infinity;
  const to = welcome ? welcome.createdAt + 2000 : -Infinity;
  return (e) => e.seed ?? (welcome && e.createdBy === welcome.createdBy && e.createdAt >= from && e.createdAt <= to ? 'sample' : null);
}

const builtIn = (c: Collection) => c.kind === 'journal' || c.id === AGENTS_COLLECTION || c.id === NOTES_COLLECTION;
const livePage = (store: Store, id: string) => {
  const p = store.pages.get(id);
  return !!p && !p.deleted;
};

/** how many live pages each starter set still has (Settings shows what removing would take away) */
export function starterContent(store: Store): Record<SeedSet, number> {
  const of = starterOf(store);
  const n: Record<SeedSet, number> = { tutorial: 0, sample: 0 };
  for (const p of store.livePages()) {
    const s = of(p);
    if (s && !p.journalDate) n[s]++;
  }
  return n;
}

/**
 * Remove starter content and keep everything people made:
 * - starter pages go to the trash, except journal days, which belong to the person;
 * - starter lines on pages that stay (journal days, people's own pages) are deleted, unless someone wrote
 *   under them, so their words stay in context;
 * - people's pages filed under a starter page move to the top level;
 * - starter collections go to the trash once no one's pages are left in them;
 * - starter plugins are deleted, and pins to pages that went are dropped.
 */
export function removeStarterContent(ws: Workspace, sets: SeedSet[] = ['tutorial', 'sample']) {
  const store = ws.store;
  const of = starterOf(store);
  const going = (e: EntityBase) => {
    const s = of(e);
    return !!s && sets.includes(s);
  };
  let pages = 0;
  ws.transact(() => {
    const trash = new Set(store.livePages().filter((p) => !p.journalDate && going(p)).map((p) => p.id));
    for (const p of store.livePages()) if (!trash.has(p.id) && p.parentId && trash.has(p.parentId)) ws.updatePage(p.id, { parentId: null });
    for (const id of trash) ws.trashPage(id);
    pages = trash.size;

    const lines = [...store.blocks.values()].filter((b) => !b.deleted && going(b) && livePage(store, b.pageId));
    const keepsTheirs = (b: Block) => store.descendants(b.id).some((d) => !d.deleted && !going(d));
    for (const b of lines) if (!store.block(b.id)?.deleted && !keepsTheirs(b)) ws.deleteBlock(b.id);

    for (const c of store.liveCollections()) {
      if (builtIn(c) || !going(c)) continue;
      if (!store.pagesIn(c.id).length) ws.trashCollection(c.id);
    }
    for (const p of store.plugins.values()) if (!p.deleted && going(p)) ws.deletePlugin(p.id);
    dropDeadPins(ws);
    ensureBasics(ws);
  }, 'removeStarterContent');
  return { pages };
}

/**
 * Start over: every page goes to the trash and every journal line is deleted (a journal day stays, since
 * opening that date again would bring a trashed one back with its old lines). Collections other than the
 * journal, Agents and Notes go to the trash, plugins are deleted, pins are cleared. Members, settings and
 * the trash itself stay.
 */
export function eraseWorkspace(ws: Workspace) {
  const store = ws.store;
  let pages = 0;
  ws.transact(() => {
    for (const p of store.livePages()) {
      if (p.journalDate) {
        for (const b of store.childrenOf(p.id, null)) ws.deleteBlock(b.id);
      } else {
        ws.trashPage(p.id);
        pages++;
      }
    }
    for (const c of store.liveCollections()) if (!builtIn(c)) ws.trashCollection(c.id);
    for (const p of store.plugins.values()) if (!p.deleted) ws.deletePlugin(p.id);
    ws.setSetting('pins', []);
    ensureBasics(ws);
  }, 'eraseWorkspace');
  return { pages };
}

function dropDeadPins(ws: Workspace) {
  const pins = ws.store.setting<string[]>('pins') ?? [];
  const live = pins.filter((id) => livePage(ws.store, id));
  if (live.length !== pins.length) ws.setSetting('pins', live);
}
