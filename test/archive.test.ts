import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Op } from '../shared/types';
import { archivePages, archivedPagesIn, canArchive, isListed, listedPages, listedPagesIn, preferListed, revertArchive, unarchivePages } from '../shared/archive';
import { checkQuery, filterPages, runQuery } from '../shared/query';
import { runTool, TOOLS, toolAnnotations } from '../shared/tools';
import { subPages } from '../src/ui/sidebarList';
import { FILTERS } from '../src/ui/querySuggest';

function mk(sink: (ops: Op[]) => void = () => {}) {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, sink, () => [{ id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }]);
  return { store, ws };
}

/** Tickets with a Status, five of them closed, each with an open task, plus a Notes page linking to them */
function tickets() {
  const { store, ws } = mk();
  ws.createCollection({ id: 'tickets', name: 'Tickets', order: 'a', fields: [{ id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'open', label: 'Open' }, { id: 'closed', label: 'Closed' }] }] });
  ws.createCollection({ id: 'notes', name: 'Notes', order: 'b' });
  const t = Array.from({ length: 8 }, (_, i) =>
    ws.createPage({ collectionId: 'tickets', title: `TK-${i}`, props: { status: i < 5 ? 'closed' : 'open' }, markdown: `- [ ] follow up on TK-${i}` }),
  );
  const notes = ws.createPage({ collectionId: 'notes', title: 'Standup', markdown: '- see [[TK-0]] and [[TK-6]]' });
  return { store, ws, t, notes, closed: t.slice(0, 5), open: t.slice(5) };
}

const titles = (ps: { title: string }[]) => ps.map((p) => p.title).sort();
const ctx = (store: Store, extra: object = {}) => ({ store, members: [], me: 'u1', ...extra });

describe('archiving a page', () => {
  it('stamps when and by whom, in one undo step, without touching the page’s modified time', () => {
    const { store, ws, closed } = tickets();
    const before = closed.map((p) => store.page(p.id)!.updatedAt);
    const change = archivePages(ws, closed.map((p) => p.id), 1_000);
    expect(change.before.map((b) => b.id)).toEqual(closed.map((p) => p.id));
    for (const [i, p] of closed.entries()) {
      const now = store.page(p.id)!;
      expect(now.archivedAt).toBe(1_000);
      expect(now.archivedBy).toBe('u1');
      expect(now.updatedAt).toBe(before[i]);
    }
    ws.undo();
    expect(closed.every((p) => !store.page(p.id)!.archivedAt)).toBe(true);
  });

  it('never archives a journal day, and leaves pages archived already as they were', () => {
    const { store, ws, t } = tickets();
    const day = ws.journal('2026-11-13', 'u1');
    expect(canArchive(day)).toBe(false);
    archivePages(ws, [t[0].id], 1_000);
    const change = archivePages(ws, [day.id, t[0].id, t[1].id], 2_000);
    expect(change.before.map((b) => b.id)).toEqual([t[1].id]);
    expect(store.page(day.id)!.archivedAt).toBeUndefined();
    expect(store.page(t[0].id)!.archivedAt).toBe(1_000);
  });

  it('takes sub-pages with it, and brings back only the ones that went with it', () => {
    const { store, ws } = tickets();
    const project = ws.createPage({ collectionId: 'notes', title: 'Launch' });
    const spec = ws.createPage({ collectionId: 'notes', title: 'Spec', parentId: project.id });
    const draft = ws.createPage({ collectionId: 'notes', title: 'Draft', parentId: spec.id });
    const old = ws.createPage({ collectionId: 'notes', title: 'Old idea', parentId: project.id });
    archivePages(ws, [old.id], 500);
    archivePages(ws, [project.id], 1_000);
    expect([project, spec, draft].map((p) => store.page(p.id)!.archivedAt)).toEqual([1_000, 1_000, 1_000]);
    expect(store.page(old.id)!.archivedAt).toBe(500);
    const change = unarchivePages(ws, [project.id]);
    expect(change.before.map((b) => b.id).sort()).toEqual([project.id, spec.id, draft.id].sort());
    expect(store.page(old.id)!.archivedAt).toBe(500);
  });

  it('Undo from the toast puts back exactly what it changed, whatever was done since', () => {
    const { store, ws, t } = tickets();
    const change = archivePages(ws, [t[0].id, t[1].id], 1_000);
    ws.updatePage(t[2].id, { title: 'Renamed since' });
    revertArchive(ws, change);
    expect(store.page(t[0].id)!.archivedAt).toBeNull();
    expect(store.page(t[1].id)!.archivedAt).toBeNull();
    expect(store.page(t[2].id)!.title).toBe('Renamed since');
  });

  it('is a field like any other: it syncs and merges last-writer-wins', () => {
    const ops: Op[] = [];
    const a = mk((o) => ops.push(...o));
    a.ws.createCollection({ id: 'c', name: 'C', order: 'a' });
    const p = a.ws.createPage({ collectionId: 'c', title: 'Done thing' });
    archivePages(a.ws, [p.id], 1_000);
    const b = new Store();
    b.applyOps(ops, 'remote');
    expect(b.page(p.id)!.archivedAt).toBe(1_000);
    // a later unarchive wins over the earlier archive, in either order of arrival
    const more: Op[] = [];
    const a2 = new Workspace(a.store, a.ws.clock, a.ws.actor, (o) => more.push(...o));
    unarchivePages(a2, [p.id]);
    const c = new Store();
    c.applyOps([...more, ...ops], 'remote');
    expect(c.page(p.id)!.archivedAt).toBeNull();
  });
});

describe('selectors', () => {
  it('lists pages that aren’t archived, and finds archived ones only when asked', () => {
    const { store, ws, closed, open } = tickets();
    archivePages(ws, closed.map((p) => p.id));
    expect(titles(listedPagesIn(store, 'tickets'))).toEqual(titles(open));
    expect(titles(archivedPagesIn(store, 'tickets'))).toEqual(titles(closed));
    expect(listedPages(store)).toHaveLength(store.livePages().length - 5);
    expect(isListed(store.page(closed[0].id))).toBe(false);
    expect(isListed(store.page(open[0].id))).toBe(true);
    // links still find an archived page by its title
    expect(store.pageByTitle('TK-0')?.id).toBe(closed[0].id);
  });

  it('a picker looks through archived pages only when nothing else matches', () => {
    const { store, ws, closed } = tickets();
    archivePages(ws, closed.map((p) => p.id));
    const rank = (q: string) => (pool: { title: string }[]) => pool.filter((p) => p.title.includes(q)).map((p) => p.title);
    expect(preferListed(store.livePages(), rank('TK-'))).toEqual({ hits: ['TK-5', 'TK-6', 'TK-7'], archived: [] });
    expect(preferListed(store.livePages(), rank('TK-1'))).toEqual({ hits: [], archived: ['TK-1'] });
    expect(preferListed(store.livePages(), rank('nothing'))).toEqual({ hits: [], archived: [] });
  });

  it('the sidebar lists a page’s sub-pages without the archived ones', () => {
    const { store, ws } = tickets();
    const parent = ws.createPage({ collectionId: 'notes', title: 'Parent' });
    const a = ws.createPage({ collectionId: 'notes', title: 'A', parentId: parent.id });
    const b = ws.createPage({ collectionId: 'notes', title: 'B', parentId: parent.id });
    archivePages(ws, [b.id]);
    expect(subPages(store, parent.id).map((p) => p.id)).toEqual([a.id]);
  });
});

describe('the query language and @archived', () => {
  it('leaves archived pages and their lines out by default', () => {
    const { store, ws, closed, open } = tickets();
    archivePages(ws, closed.map((p) => p.id));
    expect(titles(runQuery('@Tickets @page', ctx(store), { limit: 100 }).pages)).toEqual(titles(open));
    // Tasks and Upcoming are queries: the open tasks on archived tickets aren't listed
    const tasks = runQuery('@todo', ctx(store), { limit: 100 }).blocks;
    expect(tasks.map((b) => store.page(b.pageId)!.title).sort()).toEqual(titles(open));
    // `NOT @archived` is the default spelled out
    expect(titles(runQuery('@Tickets @page NOT @archived', ctx(store), { limit: 100 }).pages)).toEqual(titles(open));
  });

  it('@archived returns only archived pages, and the lines on them', () => {
    const { store, ws, closed } = tickets();
    archivePages(ws, closed.map((p) => p.id));
    expect(titles(runQuery('@Tickets @archived @page', ctx(store), { limit: 100 }).pages)).toEqual(titles(closed));
    expect(runQuery('@Tickets @archived', ctx(store), { limit: 100 }).total).toBe(5);
    expect(runQuery('@archived OR NOT @archived', ctx(store), { limit: 0, mode: 'pages' }).total).toBe(store.livePages().length);
    expect(checkQuery('@archived', ctx(store))).toBeNull();
  });

  it('includeArchived (Search’s chip) adds them back', () => {
    const { store, ws, closed } = tickets();
    archivePages(ws, closed.map((p) => p.id));
    expect(runQuery('follow up', ctx(store), { limit: 100, mode: 'search' }).total).toBe(3);
    expect(runQuery('follow up', ctx(store, { includeArchived: true }), { limit: 100, mode: 'search' }).total).toBe(8);
    expect(ws.query('follow up', { mode: 'search', includeArchived: true }).total).toBe(8);
  });

  it('a view leaves them out unless it shows archived pages, or its filter says @archived', () => {
    const { store, ws, closed, open } = tickets();
    archivePages(ws, closed.map((p) => p.id));
    // the pages as the store has them now (a view reads them fresh on every change)
    const t = store.pagesIn('tickets');
    expect(titles(filterPages(undefined, t, ctx(store)).pages)).toEqual(titles(open));
    expect(titles(filterPages('', t, ctx(store, { includeArchived: true })).pages)).toEqual(titles(t));
    expect(titles(filterPages('@archived', t, ctx(store)).pages)).toEqual(titles(closed));
    expect(titles(filterPages('@Tickets.Status=Open', t, ctx(store, { includeArchived: true })).pages)).toEqual(titles(open));
    // a filter that doesn't parse still leaves archived pages out
    expect(filterPages('@nosuchfilter', t, ctx(store)).pages).toHaveLength(3);
  });

  it('links, backlinks and linked references still reach archived pages', () => {
    const { store, ws, closed, notes } = tickets();
    archivePages(ws, [closed[0].id, notes.id]);
    // the Standup note is archived, and its line still shows under TK-6's linked references
    expect(ws.backlinks(store.pageByTitle('TK-6')!.id).map((b) => b.pageId)).toEqual([notes.id]);
    expect(store.linkingBlocks({ pageTitle: 'TK-0' }).map((b) => b.pageId)).toEqual([notes.id]);
  });

  it('the query box suggests it', () => {
    expect(FILTERS.some((f) => f.insert === '@archived')).toBe(true);
  });
});

describe('agent tools', () => {
  it('search and list_pages follow the default; @archived asks for them', async () => {
    const { ws, closed } = tickets();
    archivePages(ws, closed.map((p) => p.id));
    const s = (await runTool(ws, 'search', { query: '@Tickets @page' })) as { total: number };
    expect(s.total).toBe(3);
    const a = (await runTool(ws, 'search', { query: '@Tickets @archived @page' })) as { total: number; pages: { archived?: boolean }[] };
    expect(a.total).toBe(5);
    expect(a.pages.every((p) => p.archived)).toBe(true);
    expect(((await runTool(ws, 'list_pages', { collection: 'Tickets' })) as { total: number }).total).toBe(3);
    expect(((await runTool(ws, 'list_pages', { collection: 'Tickets', filter: '@archived' })) as { total: number }).total).toBe(5);
    const overview = (await runTool(ws, 'get_workspace_overview', {})) as { collections: { name: string; pageCount: number; archivedCount?: number }[] };
    expect(overview.collections.find((c) => c.name === 'Tickets')).toMatchObject({ pageCount: 3, archivedCount: 5 });
  });

  it('get_page still reads an archived page, and says so', async () => {
    const { ws, closed } = tickets();
    archivePages(ws, [closed[0].id]);
    const p = (await runTool(ws, 'get_page', { page: 'TK-0' })) as { archived?: boolean; archivedAt?: string; markdown: string };
    expect(p.archived).toBe(true);
    expect(p.archivedAt).toMatch(/^\d{4}-/);
    expect(p.markdown).toContain('follow up on TK-0');
  });

  it('archive_page archives and unarchives, one page or several, and refuses journal days', async () => {
    const { store, ws, closed } = tickets();
    const r = (await runTool(ws, 'archive_page', { pages: closed.map((p) => p.title) })) as { archived: { title: string }[] };
    expect(titles(r.archived)).toEqual(titles(closed));
    expect(closed.every((p) => store.page(p.id)!.archivedAt)).toBe(true);
    await runTool(ws, 'archive_page', { page: 'TK-0', unarchive: true });
    expect(store.page(closed[0].id)!.archivedAt).toBeNull();
    ws.journal('2026-11-13', 'u1');
    await expect(runTool(ws, 'archive_page', { page: '2026-11-13' })).rejects.toThrow(/Journal days/);
    // a write, and a read-only connection can't call it
    await expect(runTool(ws, 'archive_page', { page: 'TK-1' }, {}, { readOnly: true })).rejects.toThrow(/read-only/);
    const tool = TOOLS.find((t) => t.name === 'archive_page')!;
    expect(toolAnnotations(tool)).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  });
});
