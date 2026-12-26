// @vitest-environment happy-dom
import { beforeEach, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { handleSelectionKey, insertAfterRoot, outliners } from '../src/ui/outliner/commands';

beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {});
  app.ui.update({ selection: null, editing: null });
});

function trashedPage(trash: (pageId: string, collectionId: string) => void) {
  const c = app.ws.createCollection({ name: 'Notes' });
  const page = app.ws.createPage({ collectionId: c.id, title: 'Old', markdown: '- One\n- Two' });
  trash(page.id, c.id);
  const key = 'p:' + page.id + ':';
  outliners.set(key, { pageId: page.id, rootId: null, includeRoot: false, rows: () => app.store.flatten(page.id) });
  return { key, pageId: page.id };
}

for (const [label, trash] of [
  ['a trashed page', (id: string) => void app.ws.trashPage(id)],
  ['a page in a trashed collection', (_: string, c: string) => app.ws.trashCollection(c)],
] as const) {
  it(`leaves the lines of ${label} alone when a selection is deleted, cut, typed over or moved`, () => {
    const { key, pageId } = trashedPage(trash);
    const ids = app.store.flatten(pageId).map((r) => r.block.id);
    expect(ids).toHaveLength(2);
    const before = app.store.version;
    for (const init of [{ key: 'Backspace' }, { key: 'x', metaKey: true }, { key: 'a' }, { key: 'Tab' }, { key: 'l', metaKey: true }]) {
      app.select(key, ids);
      handleSelectionKey(new KeyboardEvent('keydown', init));
    }
    insertAfterRoot(key);
    expect(app.store.version).toBe(before);
    expect(ids.every((id) => app.store.block(id) && !app.store.block(id)!.deleted)).toBe(true);
  });
}
