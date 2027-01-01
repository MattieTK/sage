// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app, type Panel } from '../src/client/app';
import { SplitPagePicker } from '../src/ui/SplitPagePicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let source: Panel;
let first: string;
let second: string;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  app.store = new Store();
  app.workspaceId = 'split-test';
  localStorage.clear();
  app.ws = new Workspace(
    app.store,
    new HLC('test'),
    { id: 'a', name: 'Ada' },
    () => {},
    () => [],
  );
  const collectionId = app.ws.createCollection({ name: 'Notes' }).id;
  const page = (title: string) => app.ws.createPage({ collectionId, title }).id;
  first = page('Tidal pools');
  second = page('Tidal marsh');
  source = { id: 'left', route: { kind: 'page', pageId: page('Forest walk') }, back: [{ kind: 'tasks' }], fwd: [] };
  app.ui.update({ panels: [source], active: 0, editing: null, selection: null });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const render = async () => {
  app.splitPanel();
  await act(async () => root.render(createElement(SplitPagePicker, { idx: 1, active: true })));
  const input = host.querySelector('input')!;
  expect(document.activeElement).toBe(input);
  return {
    type: (text: string) =>
      act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }),
    press: (key: string) =>
      act(async () => {
        input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      }),
    rows: () => [...host.querySelectorAll<HTMLElement>('[role=option]')],
  };
};

it('splits into a focused page picker and opens a keyboard selection only in that split', async () => {
  app.select('left', ['line']);
  const picker = await render();
  expect(app.activePanel.route.kind).toBe('pick-page');
  expect(app.ui.get().selection).toBeNull();
  expect(picker.rows()).toHaveLength(2);
  expect(picker.rows().some((row) => row.textContent?.includes('Forest walk'))).toBe(false);
  await picker.type('Tidal');
  expect(picker.rows()).toHaveLength(2);
  await picker.press('ArrowDown');
  const selected = picker.rows()[1];
  expect(selected.getAttribute('aria-selected')).toBe('true');
  expect(selected.querySelector('mark')?.textContent).toBe('Tidal');
  const expected = selected.textContent?.includes('marsh') ? second : first;
  await picker.press('Enter');
  expect(app.ui.get().panels[0]).toBe(source);
  expect(app.activePanel).toMatchObject({ route: { kind: 'page', pageId: expected }, back: [], fwd: [] });
  expect(app.recentPages()[0]).toBe(expected);
});

it('does not open anything on an empty match and allows an explicit second view of the same page', async () => {
  const picker = await render();
  await picker.type('no such match');
  await picker.press('Enter');
  expect(picker.rows()).toHaveLength(0);
  expect(app.activePanel.route.kind).toBe('pick-page');
  await picker.type('Forest walk');
  await act(async () => picker.rows()[0].click());
  expect(app.activePanel.route).toMatchObject(source.route);
  expect(app.activePanel.id).not.toBe(source.id);
});

it('closes an unused split with Escape without disturbing the panel to its right', async () => {
  app.openPage(first, { aside: true });
  const right = app.activePanel;
  expect(right.route).toMatchObject({ kind: 'page', pageId: first });
  app.setActivePanel(0);
  const picker = await render();
  await picker.press('Escape');
  expect(app.ui.get().panels).toEqual([source, right]);
  expect(app.activePanel).toBe(source);
});

it('replaces the picker on navigation from elsewhere and keeps normal Back behaviour afterwards', () => {
  app.splitPanel();
  app.openPage(first, { panel: 1 });
  app.openPage(second);
  app.back();
  expect(app.activePanel.route).toMatchObject({ kind: 'page', pageId: first });
  expect(app.activePanel.back).toEqual([]);
  app.forward();
  expect(app.activePanel.route).toMatchObject({ kind: 'page', pageId: second });
});
