// @vitest-environment happy-dom
import { beforeEach, expect, it, vi } from 'vitest';
import { AGENTS_COLLECTION, ensureAgentsCollection } from '../shared/agents';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { acceptedOp } from '../worker/replica-input';
import { app } from '../src/client/app';
import { instructionNodes, privateOutline } from '../src/client/private-outline';
import { handleSelectionKey, indent, outliners, pasteOverSelection, splitBlock } from '../src/ui/outliner/commands';
import { blockMenu } from '../src/ui/outliner/Outliner';

beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {});
  app.ui.update({ selection: null, editing: null });
});

it('protects the built-in collection from the UI, plugins and older replicas', () => {
  const { id } = ensureAgentsCollection(app.ws);
  const version = app.store.version;
  app.ws.trashCollection(id);
  app.ws.updateCollection(id, { deleted: true });
  app.ws.updateCollection(id, { sidebar: { display: 'hidden' } });
  ensureAgentsCollection(app.ws);
  expect(app.store.version).toBe(version);
  expect(app.store.collection(id)?.name).toBe('Agents');
  const op = { k: 'collection' as const, id, t: app.ws.clock.now(), f: { deleted: true } };
  expect(acceptedOp(op)).toBe(false);
  expect(acceptedOp({ ...op, id: 'books' })).toBe(true);
});

it('repairs a pre-existing trashed collection without losing custom fields or reviving deleted agents', () => {
  const { ws, store } = app;
  const { id } = ensureAgentsCollection(ws);
  const page = ws.createPage({ collectionId: id, title: 'Old scheduled agent' });
  const field = ws.addField(id, { label: 'Team', type: 'text' });
  store.applyOps([{ k: 'collection', id, t: ws.clock.now(), f: { deleted: true, trashedAt: 123, trashedBy: 'a' } }]);
  expect(store.collection(id)).toBeUndefined();
  const restored = ensureAgentsCollection(ws);
  expect(restored.id).toBe(AGENTS_COLLECTION);
  expect(restored.fields).toContainEqual(field);
  expect(store.pagesIn(id)).toHaveLength(0);
  expect(store.pages.get(page.id)).toMatchObject({ deleted: true, trashedAt: 123, trashedBy: 'a' });
});

it('scopes editing, selection, Markdown paste, undo and redo to the private outliner', () => {
  const shared = ensureAgentsCollection(app.ws);
  app.ws.createPage({ title: 'Team', collectionId: shared.id });
  const before = app.store.allStates();
  const save = vi.fn();
  const { key, ws, pageId } = privateOutline('- # Morning', save);
  const close = app.registerPrivateEditor(key, ws);
  const rows = () => ws.store.flatten(pageId);
  outliners.set(key, { pageId, rootId: null, includeRoot: false, rows });
  try {
    expect(ws.canUndo()).toBe(false);
    expect(save).not.toHaveBeenCalled();
    splitBlock(key, rows()[0].block, 'Morning', 'Decisions');
    const line = rows()[1].block;
    indent(key, line, 0);
    app.select(key, [line.id]);
    handleSelectionKey(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true }));
    expect(rows()[1].block.type).toBe('task');
    expect(app.undo()).toBe(true);
    expect(rows()[1].block.type).toBe('text');
    expect(app.redo()).toBe(true);
    expect(blockMenu(rows()[1].block, key).map(i => i.id)).toEqual(['type', 'copy', 'dup', 's-delete', 'del']);
    const paste = new DataTransfer();
    paste.setData('text/plain', '- [ ] Check **notes**\n  - List decisions');
    expect(pasteOverSelection(paste)).toBe(true);
    const body = save.mock.lastCall![0];
    expect(body).toBe('- # Morning\n  - [ ] Check **notes**\n    - List decisions');
    const copy = privateOutline(body, () => {});
    expect(copy.ws.store.flatten(copy.pageId).map(r => r.depth)).toEqual([0, 1, 2]);
    expect(app.store.allStates()).toEqual(before);
  } finally {
    close();
    outliners.delete(key);
  }
  expect(app.ui.get().editing).toBeNull();
  expect(() => app.editorWorkspace(key)).toThrow(/closed/);
});

it('keeps frontmatter and literal IDs in the instructions and makes embeds inert', () => {
  const nodes = instructionNodes('---\ntopic: summary\n---\n- Review ^abcdefg\n- ![plot](https://example.org/image)\n- ```artifact\n  <p>hello</p>\n  ```');
  expect(nodes.map(n => n.text)).toContain('topic: summary');
  expect(nodes.map(n => n.text)).toContain('Review ^abcdefg');
  expect(nodes.every(n => !n.id && !n.html && !n.url)).toBe(true);
  expect(nodes.at(-1)).toMatchObject({ type: 'code', lang: 'html', text: '<p>hello</p>' });
});
