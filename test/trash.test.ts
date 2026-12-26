import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Store, trashedTime } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';

// openPageByTitle reaches the running app; give it this test's workspace instead
const fake = vi.hoisted(() => ({ app: { ws: null as unknown as Workspace, store: null as unknown as Store, opened: [] as string[], openPage(id: string) { this.opened.push(id); }, navigate() {} } }));
vi.mock('../src/client/app', () => ({ app: fake.app }));
const { openPageByTitle } = await import('../src/ui/actions');

function setup() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => [{ id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }]);
  const c = ws.createCollection({ name: 'Projects' });
  Object.assign(fake.app, { ws, store, opened: [] });
  return { store, ws, c };
}

describe('trashing records when and by whom', () => {
  beforeEach(() => vi.useRealTimers());

  it('sets trashedAt and trashedBy in the same write as deleted, and clears them on restore', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'Rebuild depot map' });
    vi.useFakeTimers({ now: new Date('2026-11-10T09:00:00Z') });
    ws.trashPage(p.id);
    const t = store.pages.get(p.id)!;
    expect(t).toMatchObject({ deleted: true, trashedAt: Date.parse('2026-11-10T09:00:00Z'), trashedBy: 'u1' });
    // one write: the clocks of deleted and trashedAt are the same op's
    const clocks = store.clocks.get('page:' + p.id)!;
    expect(clocks.trashedAt).toBe(clocks.deleted);
    ws.restorePage(p.id);
    expect(store.pages.get(p.id)).toMatchObject({ deleted: null, trashedAt: null, trashedBy: null });
  });

  it('keeps the trashed time when a later write changes the page', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'Old', markdown: '- a #wip line' });
    vi.useFakeTimers({ now: new Date('2026-11-01T09:00:00Z') });
    ws.trashPage(p.id);
    vi.setSystemTime(new Date('2026-11-12T09:00:00Z'));
    ws.renameTag('wip', 'doing'); // rewrites lines on trashed pages too
    ws.updatePage(p.id, { icon: 'ti-star' });
    const t = store.pages.get(p.id)!;
    expect(t.updatedAt).toBe(Date.parse('2026-11-12T09:00:00Z'));
    expect(trashedTime(store, t)).toBe(Date.parse('2026-11-01T09:00:00Z'));
  });

  it('falls back to the last change for pages trashed before trashedAt existed', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'Legacy' });
    ws.writeRaw('page', p.id, { deleted: true });
    const t = store.pages.get(p.id)!;
    expect(t.trashedAt).toBeUndefined();
    expect(trashedTime(store, t)).toBe(t.updatedAt);
  });

  it('records it on a collection too, and its pages take its time', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'In it' });
    vi.useFakeTimers({ now: new Date('2026-11-05T09:00:00Z') });
    ws.trashCollection(c.id);
    expect(store.collections.get(c.id)).toMatchObject({ deleted: true, trashedAt: Date.parse('2026-11-05T09:00:00Z'), trashedBy: 'u1' });
    expect(trashedTime(store, store.pages.get(p.id)!)).toBe(Date.parse('2026-11-05T09:00:00Z'));
    ws.restoreCollection(c.id);
    expect(store.collections.get(c.id)).toMatchObject({ deleted: null, trashedAt: null });
    expect(store.page(p.id)).toBeTruthy();
  });

  it('undoes in one step', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'Undo me' });
    ws.trashPage(p.id);
    ws.undo();
    expect(store.pages.get(p.id)).toMatchObject({ deleted: null, trashedAt: null, trashedBy: null });
  });
});

describe('sub-pages', () => {
  const tree = () => {
    const s = setup();
    const parent = s.ws.createPage({ collectionId: s.c.id, title: 'Scale' });
    const a = s.ws.createPage({ collectionId: s.c.id, title: 'Scale: Spec', parentId: parent.id });
    const b = s.ws.createPage({ collectionId: s.c.id, title: 'Scale: Research', parentId: parent.id });
    const draft = s.ws.createPage({ collectionId: s.c.id, title: 'Scale: Research (draft)', parentId: b.id });
    const other = s.ws.createPage({ collectionId: s.c.id, title: 'Website' });
    return { ...s, parent, a, b, draft, other };
  };

  it('finds them at every depth', () => {
    const { ws, parent, a, b, draft } = tree();
    expect(ws.subPagesOf(parent.id).map((p) => p.id).sort()).toEqual([a.id, b.id, draft.id].sort());
  });

  it('go with their parent when asked, marked as trashed with it, in one undo step', () => {
    const { store, ws, parent, a, b, draft, other } = tree();
    const done = ws.trashPage(parent.id, { withSubPages: true });
    expect(done.length).toBe(4);
    for (const p of [a, b, draft]) expect(store.pages.get(p.id)).toMatchObject({ deleted: true, trashedWith: parent.id });
    expect(store.pages.get(parent.id)!.trashedWith).toBeNull();
    expect(store.page(other.id)).toBeTruthy();
    ws.undo();
    for (const p of [parent, a, b, draft]) expect(store.page(p.id)).toBeTruthy();
  });

  it('stay when not asked', () => {
    const { store, ws, parent, a } = tree();
    ws.trashPage(parent.id);
    expect(store.page(a.id)).toBeTruthy();
  });

  it('come back with their parent, but not ones trashed on their own before', () => {
    const { store, ws, parent, a, b, draft } = tree();
    ws.trashPage(a.id); // on its own, earlier
    ws.trashPage(parent.id, { withSubPages: true });
    expect(store.pages.get(a.id)!.trashedWith).toBeNull();
    expect(ws.trashedWith(parent.id).map((p) => p.id).sort()).toEqual([b.id, draft.id].sort());
    const back = ws.restorePage(parent.id, { withSubPages: true });
    expect(back.sort()).toEqual([parent.id, b.id, draft.id].sort());
    expect(store.page(a.id)).toBeUndefined();
    expect(store.pages.get(b.id)).toMatchObject({ deleted: null, trashedWith: null, trashedAt: null });
  });

  it('can stay in the trash when only the parent is restored', () => {
    const { store, ws, parent, b } = tree();
    ws.trashPage(parent.id, { withSubPages: true });
    ws.restorePage(parent.id);
    expect(store.page(parent.id)).toBeTruthy();
    expect(store.page(b.id)).toBeUndefined();
  });
});

describe('a link to a page in the trash', () => {
  it('finds the trashed page by its title, never a live page', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'Rebuild depot map' });
    expect(store.trashedByTitle('rebuild depot map')).toBeUndefined();
    ws.trashPage(p.id);
    expect(store.pageByTitle('Rebuild depot map')).toBeUndefined();
    expect(store.trashedByTitle(' rebuild depot map ')?.id).toBe(p.id);
    ws.restorePage(p.id);
    expect(store.trashedByTitle('Rebuild depot map')).toBeUndefined();
  });

  it('finds a page whose collection is in the trash', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'Old wiki home' });
    ws.trashCollection(c.id);
    expect(store.trashedByTitle('Old wiki home')?.id).toBe(p.id);
    expect(store.trashOf(store.pages.get(p.id))).toMatchObject({ by: 'collection' });
  });

  it('opens it and creates nothing', () => {
    const { store, ws, c } = setup();
    const p = ws.createPage({ collectionId: c.id, title: 'Rebuild depot map' });
    ws.trashPage(p.id);
    const before = store.pages.size;
    openPageByTitle('Rebuild depot map');
    expect(store.pages.size).toBe(before);
    expect(fake.app.opened).toEqual([p.id]);
  });

  it('opens a live page with the title first', () => {
    const { store, ws, c } = setup();
    const old = ws.createPage({ collectionId: c.id, title: 'Plan' });
    ws.trashPage(old.id);
    const live = ws.createPage({ collectionId: c.id, title: 'Plan' });
    openPageByTitle('Plan');
    expect(fake.app.opened).toEqual([live.id]);
    expect(store.pagesByTitle('Plan').length).toBe(1);
  });

  it('still makes a page for a title nobody has', () => {
    const { store } = setup();
    const before = store.pages.size;
    openPageByTitle('Brand new');
    expect(store.pages.size).toBe(before + 1);
  });
});
