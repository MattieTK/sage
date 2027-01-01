// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { duplicatePage, pairedHeadings } from '../shared/structure';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { Outliner } from '../src/ui/outliner/Outliner';
import { columnAction, startColumns } from '../src/ui/outliner/columns';
import { blocksToMarkdown, outliners, rowsOf, splitBlock } from '../src/ui/outliner/commands';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const key = 'columns:page';
let pageId: string;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
  const collection = app.ws.createCollection({ name: 'Notes' });
  pageId = app.ws.createPage({ collectionId: collection.id, title: 'Trip' }).id;
  app.ui.update({ editing: null, selection: null });
  outliners.set(key, { pageId, rootId: null, includeRoot: false, canGroup: true, rows: () => app.store.flatten(pageId) });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  outliners.delete(key);
});

const render = (readOnly = false) => act(async () => {
  root.render(createElement(Outliner, { pageId, instanceKey: key, readOnly }));
});
const heading = (text: string) => app.ws.createBlock({ pageId }, { text, type: 'heading', level: 3 });
const roots = () => app.store.childrenOf(pageId, null);

it('lays out whole branches without changing navigation, Markdown, or the surrounding lines', async () => {
  const { ws } = app;
  const intro = ws.createBlock({ pageId }, { text: 'Intro' });
  const a = heading('Route');
  const note = ws.createBlock({ pageId, parentId: a.id }, { text: 'North' });
  const b = ws.createBlock({ pageId }, { type: 'heading', text: 'Kit', taskProgress: 'top' });
  const task = ws.createBlock({ pageId, parentId: b.id }, { type: 'task', text: 'Pack' });
  const sub = ws.createBlock({ pageId, parentId: task.id }, { type: 'task', text: 'Map' });
  const outro = ws.createBlock({ pageId }, { text: 'End' });
  const markdown = blocksToMarkdown(roots());
  await render();
  await act(async () => columnAction(key, [a, b])!.run());
  const ids = [intro, a, note, b, task, sub, outro].map(block => block.id);
  expect(rowsOf(key).map(row => row.block.id)).toEqual(ids);
  expect([...host.querySelectorAll<HTMLElement>('.row')].map(el => el.dataset.id)).toEqual(ids);
  const columns = host.querySelectorAll('.outline-column');
  expect(columns).toHaveLength(2);
  expect(columns[0].textContent).toContain('North');
  expect(columns[1].textContent).toContain('Map');
  expect(blocksToMarkdown(roots())).toBe(markdown);
  await act(async () => columns[1].querySelector<HTMLElement>('.checkbox')!.click());
  expect(columns[1].querySelector('[role=progressbar]')?.textContent).toBe('1/1');
  expect(app.store.block(sub.id)?.status).toBe('todo');
  await act(async () => ws.updateBlock(a.id, { collapsed: true }));
  expect(columns[0].textContent).not.toContain('North');
  expect(columns[1].textContent).toContain('Map');
  await act(async () => columnAction(key, [b])!.run());
  expect(host.querySelector('.outline-pair')).toBeNull();
  await act(async () => { ws.undo(); });
  expect(host.querySelectorAll('.outline-column')).toHaveLength(2);
  expect(app.store.block(a.id)?.collapsed).toBe(true);
});

it('starts notes and tasks in place and Enter stays inside each section', () => {
  const { ws, store } = app;
  const blank = ws.createBlock({ pageId });
  const after = heading('Later');
  startColumns(key, blank.id);
  const [left, right, next] = roots();
  expect(left).toMatchObject({ id: blank.id, text: 'Notes', type: 'heading' });
  expect(right).toMatchObject({ text: 'Tasks', type: 'heading', taskProgress: 'top' });
  expect(next.id).toBe(after.id);
  expect(pairedHeadings(left, right)).toBe(true);
  splitBlock(key, left, left.text, '');
  splitBlock(key, right, right.text, '');
  expect(store.childrenOf(pageId, left.id).map(b => b.type)).toEqual(['text']);
  expect(store.childrenOf(pageId, right.id).map(b => b.type)).toEqual(['task']);
  expect(roots().map(b => b.id)).toEqual([left.id, right.id, after.id]);
});

it('rejects stale and overlapping pairs and never substitutes an intervening heading', async () => {
  const a = heading('A'), b = heading('B'), c = heading('C');
  expect(columnAction(key, [a, c])).toBeUndefined();
  const stale = columnAction(key, [a])!;
  columnAction(key, [b, c])!.run();
  stale.run();
  expect(app.store.block(a.id)?.columns).toBeFalsy();
  expect(columnAction(key, [a, b])).toBeUndefined();
  await render();
  let inserted = '';
  await act(async () => {
    inserted = app.ws.createBlock({ pageId, after: b.id }, { type: 'heading', text: 'New' }).id;
  });
  expect(host.querySelector('.outline-pair')).toBeNull();
  await act(async () => app.ws.deleteBlock(inserted));
  expect(host.querySelectorAll('.outline-pair')).toHaveLength(1);
});

it('saves keyboard resizing, balances the divider and keeps copied pages independent', async () => {
  const a = heading('A'), b = heading('B');
  columnAction(key, [a, b])!.run();
  await render();
  const divider = host.querySelector<HTMLElement>('[role=separator]')!;
  const press = (key: string) => act(async () => {
    divider.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
  });
  await press('ArrowRight');
  expect(divider.getAttribute('aria-valuenow')).toBe('55');
  await press('End');
  await press('ArrowRight');
  expect(app.store.block(a.id)?.columns?.width).toBe(65);
  let copy = '';
  await act(async () => { copy = duplicatePage(app.ws, pageId).id; });
  const [left, right] = app.store.childrenOf(copy, null);
  expect(pairedHeadings(left, right)).toBe(true);
  expect(left.columns?.group).not.toBe(app.store.block(a.id)?.columns?.group);
  await press('Enter');
  expect(app.store.block(a.id)?.columns?.width).toBe(50);
  expect(app.store.block(left.id)?.columns?.width).toBe(65);
  await render(true);
  expect(host.querySelectorAll('.outline-column')).toHaveLength(2);
  expect(host.querySelector('[role=separator]')).toBeNull();
  expect(columnAction(key, [a])).toBeUndefined();
});
