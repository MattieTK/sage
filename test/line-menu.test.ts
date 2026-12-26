// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { blockMenu } from '../src/ui/outliner/Outliner';
import { outliners } from '../src/ui/outliner/commands';
import { searchMenu, selectable } from '../src/ui/Menu';

const key = 'test:menu';
let pageId: string;
beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
  const collection = app.ws.createCollection({ name: 'Notes' });
  pageId = app.ws.createPage({ collectionId: collection.id, title: 'Survey' }).id;
  outliners.set(key, { pageId, rootId: null, includeRoot: false, canGroup: true, rows: () => app.store.flatten(pageId) });
  app.ui.update({ selection: null, editing: null });
});
afterEach(() => { outliners.delete(key); });

it('exposes relevant actions for each kind of line and keeps formats searchable', () => {
  const plain = app.ws.createBlock({ pageId }, { text: 'Plan' });
  const list = app.ws.createBlock({ pageId }, { type: 'heading', taskProgress: 'top' });
  const task = app.ws.createBlock({ pageId, parentId: list.id }, { type: 'task' });
  const image = app.ws.createBlock({ pageId }, { type: 'image', url: 'data:image/png;base64,AA==' });
  const actions = blockMenu(plain, key);
  expect(selectable(actions)).toHaveLength(11);
  expect(searchMenu(actions, 'heading 2')[0].label).toBe('Heading 2');
  expect(searchMenu(actions, 'markdown')[0].label).toBe('Markdown');
  expect(blockMenu(task, key).map(i => i.id)).toEqual(expect.arrayContaining(['status', 'date', 'assign']));
  expect(blockMenu(list, key).map(i => i.id)).toEqual(expect.arrayContaining(['progress', 'fold']));
  expect(blockMenu(image, key)[0].id).toBe('f-download');
  expect(selectable(blockMenu(list, key, true)).map(i => i.id)).toEqual(['zoom', 'aside', 'copy']);
});

it('applies status and deletion to the selected roots together and excludes unrelated lines', () => {
  const { ws, store } = app;
  const a = ws.createBlock({ pageId }, { type: 'task' });
  const sub = ws.createBlock({ pageId, parentId: a.id }, { type: 'task' });
  const b = ws.createBlock({ pageId }, { type: 'task' });
  const other = ws.createBlock({ pageId }, { text: 'Unselected' });
  app.select(key, [a.id, sub.id, b.id]);
  const items = blockMenu(b, key);
  expect(items.find(i => i.id === 'del')?.label).toBe('Delete 2 lines');
  expect(items.some(i => i.id === 'edit' || i.id === 'turn')).toBe(false);
  expect(blockMenu(other, key).find(i => i.id === 'del')?.label).toBe('Delete');
  searchMenu(items, 'done')[0].run!();
  expect([a, sub, b].map(i => store.block(i.id)?.status)).toEqual(['done', 'todo', 'done']);
  ws.undo();
  expect([a, b].map(i => store.block(i.id)?.status)).toEqual(['todo', 'todo']);
  items.find(i => i.id === 'del')!.run!();
  expect(store.flatten(pageId).map(r => r.block.id)).toEqual([other.id]);
  ws.undo();
  expect(store.flatten(pageId).map(r => r.block.id)).toEqual([a.id, sub.id, b.id, other.id]);
});

it('duplicates selected sibling branches in order with their layout and progress intact', () => {
  const { ws, store } = app;
  const columns = { group: 'pair' };
  const a = ws.createBlock({ pageId }, { text: 'A', type: 'heading', columns, taskProgress: 'leaves', illustration: 'observatory' });
  ws.createBlock({ pageId, parentId: a.id }, { type: 'task', text: 'Pack' });
  const b = ws.createBlock({ pageId }, { text: 'B', type: 'heading', columns });
  app.select(key, [b.id, a.id]);
  blockMenu(a, key).find(i => i.id === 'dup')!.run!();
  const roots = store.childrenOf(pageId, null);
  expect(roots.map(b => b.text)).toEqual(['A', 'B', 'A', 'B']);
  expect(roots[2].taskProgress).toBe('leaves');
  expect(roots[2].illustration).toBe('observatory');
  expect(roots[2].columns?.group).not.toBe('pair');
  expect(roots[2].columns?.group).toBe(roots[3].columns?.group);
  expect(store.childrenOf(pageId, roots[2].id).map(b => b.text)).toEqual(['Pack']);
  ws.undo();
  expect(store.childrenOf(pageId, null).map(b => b.id)).toEqual([a.id, b.id]);
});
