// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { closeMenu, ContextMenuHost } from '../src/ui/Menu';
import { Outliner } from '../src/ui/outliner/Outliner';
import { illustrationAction, menuTargets, outliners, splitBlock, startSection, taskListAction } from '../src/ui/outliner/commands';
import { checklist } from '../src/ui/views/taskProgress';

const key = 'test:page';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

it('keeps successive tasks as siblings under the list heading when typing with Enter', () => {
  const { ws, store } = app;
  const list = ws.createBlock({ pageId }, { type: 'heading', text: 'Plan', taskProgress: 'top' });
  const next = ws.createBlock({ pageId }, { type: 'heading', text: 'Notes' });
  splitBlock(key, list, list.text, '');
  const current = () => store.block(app.ui.get().editing!.blockId)!;
  splitBlock(key, current(), 'Pack', '');
  splitBlock(key, current(), 'Travel', '');
  ws.updateBlock(current().id, { text: 'Unpack' });
  expect(store.childrenOf(pageId, null).map(b => b.id)).toEqual([list.id, next.id]);
  expect(store.childrenOf(pageId, list.id).map(b => [b.type, b.text, b.status])).toEqual([
    ['task', 'Pack', 'todo'], ['task', 'Travel', 'todo'], ['task', 'Unpack', 'todo'],
  ]);
});

it('groups selected branches in outline order and undoes it in one step', () => {
  const { ws, store } = app;
  const before = ws.createBlock({ pageId });
  const a = ws.createBlock({ pageId }, { type: 'task', status: 'done', collapsed: true });
  const child = ws.createBlock({ pageId, parentId: a.id }, { type: 'task' });
  const b = ws.createBlock({ pageId }, { type: 'task' });
  const after = ws.createBlock({ pageId });
  app.select(key, [b.id, child.id, a.id]);
  taskListAction(key, menuTargets(b, key))!.run();
  const list = store.childrenOf(pageId, null)[1];
  expect(list).toMatchObject({ type: 'heading', taskProgress: 'top' });
  expect(store.childrenOf(pageId, null).map(x => x.id)).toEqual([before.id, list.id, after.id]);
  expect(store.childrenOf(pageId, list.id).map(x => x.id)).toEqual([a.id, b.id]);
  expect(store.block(child.id)?.parentId).toBe(a.id);
  expect(store.block(a.id)?.collapsed).toBe(true);
  expect(checklist(store.flatten(pageId, list.id), 'top')).toMatchObject({ done: 1, total: 2 });
  expect(checklist(store.flatten(pageId, list.id), 'leaves')).toMatchObject({ done: 0, total: 2 });
  ws.undo();
  expect(store.childrenOf(pageId, null).map(x => x.id)).toEqual([before.id, a.id, b.id, after.id]);
  expect(store.block(child.id)?.parentId).toBe(a.id);
  ws.redo();
  expect(store.block(list.id)?.taskProgress).toBe('top');
});

it('rejects unrelated branches and rechecks a stale selection before moving anything', () => {
  const { ws, store } = app;
  const a = ws.createBlock({ pageId });
  const b = ws.createBlock({ pageId });
  const c = ws.createBlock({ pageId });
  const child = ws.createBlock({ pageId, parentId: a.id });
  expect(taskListAction(key, [a, c])).toBeUndefined();
  expect(taskListAction(key, [child, b])).toBeUndefined();
  const stale = taskListAction(key, [a, b])!;
  ws.moveBlock(b.id, { pageId, parentId: c.id });
  stale.run();
  expect(store.childrenOf(pageId, null).map(x => x.id)).toEqual([a.id, c.id]);
  expect(store.block(b.id)?.parentId).toBe(c.id);
});

it('adds a meter to an existing heading, then starts a task under it on Enter', () => {
  const { ws, store } = app;
  const heading = ws.createBlock({ pageId }, { type: 'heading', level: 2, text: 'Plan', collapsed: true });
  const child = ws.createBlock({ pageId, parentId: heading.id }, { type: 'task' });
  taskListAction(key, [heading])!.run();
  splitBlock(key, store.block(heading.id)!, 'Plan', '');
  const tasks = store.childrenOf(pageId, heading.id);
  expect(tasks).toHaveLength(2);
  expect(tasks[0]).toMatchObject({ type: 'task', status: 'todo' });
  expect(tasks[1].id).toBe(child.id);
  expect(store.block(heading.id)).toMatchObject({ level: 2, taskProgress: 'top', collapsed: null });
  expect(app.ui.get().editing?.blockId).toBe(tasks[0].id);
  ws.updateBlock(heading.id, { type: 'text' });
  expect(store.block(heading.id)?.taskProgress).toBeNull();
});

it('starts an illustrated heading in place and writes a plain child on Enter', () => {
  const { ws, store } = app;
  const line = ws.createBlock({ pageId });
  startSection(key, line.id);
  const heading = store.block(line.id)!;
  expect(heading).toMatchObject({ type: 'heading', level: 2, illustration: 'auto' });
  splitBlock(key, heading, 'Trail', '');
  expect(store.childrenOf(pageId, line.id)).toMatchObject([{ type: 'text' }]);
  expect(store.block(line.id)?.text).toBe('Trail');
  ws.updateBlock(line.id, { type: 'text' });
  expect(store.block(line.id)?.illustration).toBeNull();
  ws.undo();
  expect(store.block(line.id)).toMatchObject({ type: 'heading', illustration: 'auto' });
});

it('wraps adjacent branches in an illustrated section and undoes the whole move', () => {
  const { ws, store } = app;
  const first = ws.createBlock({ pageId }, { text: 'Trail', collapsed: true });
  const child = ws.createBlock({ pageId, parentId: first.id }, { text: 'Map' });
  const second = ws.createBlock({ pageId }, { type: 'task', text: 'Pack' });
  const last = ws.createBlock({ pageId }, { text: 'Home' });
  expect(illustrationAction(key, [first, last])).toBeUndefined();
  illustrationAction(key, [first, second])!.run();
  const section = store.childrenOf(pageId, null)[0];
  expect(section).toMatchObject({ type: 'heading', illustration: 'auto' });
  expect(store.childrenOf(pageId, section.id).map(b => b.id)).toEqual([first.id, second.id]);
  expect(store.block(child.id)?.parentId).toBe(first.id);
  expect(store.block(first.id)?.collapsed).toBe(true);
  ws.undo();
  expect(store.childrenOf(pageId, null).map(b => b.id)).toEqual([first.id, second.id, last.id]);
  ws.redo();
  expect(store.block(section.id)?.illustration).toBe('auto');
});

describe('sections in the rendered outline', () => {
  let host: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => { root.unmount(); closeMenu(); });
    host.remove();
  });

  const render = (readOnly = false) => act(async () => {
    root.render(createElement(Fragment, null,
      createElement(Outliner, { pageId, instanceKey: key, readOnly }),
      createElement(ContextMenuHost)));
  });
  const row = (id: string) => host.querySelector<HTMLElement>(`.row[data-id="${id}"]`)!;
  const click = (id: string, selector: string) => act(async () => {
    row(id).querySelector<HTMLElement>(selector)!.click();
  });
  const meter = (id: string) => row(id).querySelector('[role="progressbar"]')?.textContent;
  const option = (label: string) => [...document.querySelectorAll<HTMLElement>('.context-menu .menu-item')]
    .find(item => item.textContent?.startsWith(label))!;
  const choose = (label: string) => act(async () => {
    option(label).dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  });
  const heading = (text: string) => app.ws.createBlock({ pageId }, { type: 'heading', text, taskProgress: 'top' });
  const task = (parentId: string, text: string) => app.ws.createBlock({ pageId, parentId }, { type: 'task', text });

  const picture = (label: string) => act(async () => {
    const btn = [...document.querySelectorAll<HTMLButtonElement>('.scene-picker button')]
      .find(b => b.textContent?.startsWith(label) || b.getAttribute('aria-label') === label);
    btn!.click();
  });

  it('follows title edits until a scene is pinned, then lets the author restore matching', async () => {
    const h = heading('Tidal pools');
    illustrationAction(key, [h])!.run();
    await render();
    const current = () => row(h.id).querySelector('.section-band')?.getAttribute('data-scene');
    expect(current()).toBe('arch');
    await click(h.id, 'button.section-picture');
    const names = Array.from(document.querySelectorAll('.scene-tile')).slice(0, 3).map(b => b.textContent);
    expect(names).toEqual(['Sea arch', 'Coral reef', 'Surf break']);
    await picture('Coral reef');
    await act(async () => app.ws.updateBlock(h.id, { text: 'Winter holiday' }));
    expect(current()).toBe('reef');
    await click(h.id, 'button.section-picture');
    await picture('Match title');
    expect(current()).toBe('festive');
    await act(async () => app.ws.updateBlock(h.id, { text: 'Quarterly budget' }));
    expect(current()).toBe('bank');
    expect(app.store.block(h.id)?.illustration).toBe('auto');
  });

  it('changes and removes the picture without changing the task list, even when folded', async () => {
    const list = heading('Pack');
    const boots = task(list.id, 'Boots');
    task(list.id, 'Camera');
    app.ws.toggleTask(boots.id);
    app.ws.updateBlock(list.id, { collapsed: true });
    const original = app.store.flatten(pageId, list.id);
    illustrationAction(key, [list])!.run();
    await render();
    expect(meter(list.id)).toBe('1/2');
    await click(list.id, 'button.section-picture');
    await picture('Lighthouse');
    expect(row(list.id).querySelector('.section-band')?.getAttribute('data-scene')).toBe('coast');
    await render(true);
    expect(row(list.id).querySelector('.section-picture')).not.toBeNull();
    expect(row(list.id).querySelector('button.section-picture')).toBeNull();
    await render();
    await click(list.id, 'button.section-picture');
    await picture('Remove illustration');
    expect(row(list.id).querySelector('.section-picture')).toBeNull();
    expect(meter(list.id)).toBe('1/2');
    expect(app.store.block(list.id)).toMatchObject({ text: 'Pack', collapsed: true, taskProgress: 'top', illustration: null });
    expect(app.store.flatten(pageId, list.id)).toEqual(original);
  });

  it('tracks only the tasks inside each heading, even when folded or moved between lists', async () => {
    const first = heading('Before');
    const pack = task(first.id, 'Pack');
    const call = task(first.id, 'Call');
    const second = heading('After');
    task(second.id, 'Unpack');
    await render();
    expect(meter(first.id)).toBe('0/2');
    await click(pack.id, '.checkbox');
    expect(meter(first.id)).toBe('1/2');
    expect(meter(second.id)).toBe('0/1');
    await click(first.id, '.gutter');
    expect(row(call.id)).toBeNull();
    await act(async () => app.ws.toggleTask(call.id));
    expect(meter(first.id)).toBe('2/2');
    await act(async () => app.ws.moveBlock(pack.id, { pageId, parentId: second.id }));
    expect(meter(first.id)).toBe('1/1');
    expect(meter(second.id)).toBe('1/2');
    expect(app.store.block(first.id)?.collapsed).toBe(true);
  });

  it('previews all three counts and lets each heading count subtasks independently', async () => {
    const list = heading('Plan');
    const parent = task(list.id, 'Pack');
    const child = task(parent.id, 'Camera');
    task(parent.id, 'Batteries');
    task(list.id, 'Travel');
    const other = heading('Notes');
    task(other.id, 'Review');
    await render();
    await click(parent.id, '.checkbox');
    expect(meter(list.id)).toBe('1/2');
    expect(app.store.block(child.id)?.status).toBe('todo');
    await click(list.id, '[aria-label="Task list progress"]');
    expect(option('All tasks').querySelector('.sub')?.textContent).toBe('1/4');
    expect(option('Top-level tasks').querySelector('.sub')?.textContent).toBe('1/2');
    expect(option('Tasks without subtasks').querySelector('.sub')?.textContent).toBe('0/3');
    await choose('All tasks');
    expect(meter(list.id)).toBe('1/4');
    await click(list.id, '[aria-label="Task list progress"]');
    await choose('Tasks without subtasks');
    expect(meter(list.id)).toBe('0/3');
    await click(child.id, '.checkbox');
    expect(meter(list.id)).toBe('1/3');
    expect(app.store.block(parent.id)?.status).toBe('done');
    expect(app.store.block(list.id)?.taskProgress).toBe('leaves');
    expect(app.store.block(other.id)?.taskProgress).toBe('top');
    await render(true);
    expect(meter(list.id)).toBe('1/3');
    expect(row(list.id).querySelector('.list-controls button')).toBeNull();
  });

  it('hides and restores progress without changing the heading or its task branches', async () => {
    const list = heading('Plan');
    const parent = task(list.id, 'Pack');
    task(parent.id, 'Camera');
    task(list.id, 'Travel');
    app.ws.toggleTask(parent.id);
    const original = app.store.flatten(pageId, list.id);
    await render();
    await click(list.id, '[aria-label="Task list progress"]');
    await choose('Hide progress');
    expect(meter(list.id)).toBeUndefined();
    expect(app.store.block(list.id)).toMatchObject({ type: 'heading', text: 'Plan', taskProgress: null });
    expect(app.store.flatten(pageId, list.id)).toEqual(original);
    await act(async () => {
      row(list.id).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
    });
    await choose('Show task progress');
    expect(meter(list.id)).toBe('1/2');
    expect(app.store.flatten(pageId, list.id)).toEqual(original);
  });

  it('appends a sibling after the last branch and opens a folded heading for editing', async () => {
    const list = heading('Plan');
    const last = task(list.id, 'Pack');
    const subtask = task(last.id, 'Camera');
    app.ws.updateBlock(list.id, { collapsed: true });
    await render();
    await click(list.id, '[aria-label="Add task"]');
    const children = app.store.childrenOf(pageId, list.id);
    expect(children).toHaveLength(2);
    expect(children[0].id).toBe(last.id);
    expect(children[1]).toMatchObject({ type: 'task', status: 'todo' });
    expect(app.store.block(subtask.id)?.parentId).toBe(last.id);
    expect(app.ui.get().editing?.blockId).toBe(children[1].id);
    expect(row(last.id)).not.toBeNull();
    expect(meter(list.id)).toBe('0/2');
  });
});
