// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { PageView } from '../src/ui/PageView';
import { LiveQuery } from '../src/ui/outliner/Embeds';
import { revealLine } from '../src/ui/outliner/reveal';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('device'), app.me, () => {}, () => [app.me]);
  app.ws.createCollection({ name: 'Notes' });
  app.navigate({ kind: 'journal' });
  root = createRoot(document.body.appendChild(document.createElement('div')));
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

const renderPage = (pageId: string) => act(async () => root.render(createElement(PageView, { pageId, panelId: app.activePanel.id })));

it.each([
  ['task', 40, 520],
  ['task', 700, 800],
  ['heading', 40, 776],
] as const)('shows context around a %s of height %i without hiding its start', async (type, height, expected) => {
  const page = app.ws.createPage({ title: 'Field notes' });
  const line = app.ws.createBlock({ pageId: page.id }, { type, text: 'Check the tide chart' });
  await renderPage(page.id);
  const row = document.querySelector<HTMLElement>(`.hang .row[data-id="${line.id}"]`)!;
  const panel = row.closest<HTMLElement>('.outliner')!;
  panel.classList.add('panel-scroll');
  panel.getBoundingClientRect = () => new DOMRect(0, 50, 480, 600);
  row.getBoundingClientRect = () => new DOMRect(0, 850, 480, height);
  revealLine(row.dataset.key!, line.id);
  await new Promise(requestAnimationFrame);
  expect(panel.scrollTop).toBe(expected);
});

it('Upcoming keeps completion separate from revealing a task in its unfolded source page', async () => {
  const day = app.ws.journal();
  const page = app.ws.createPage({ title: 'Launch' });
  const parent = app.ws.createBlock({ pageId: page.id }, { text: 'Schedule', collapsed: true });
  const task = app.ws.createBlock({ pageId: page.id, parentId: parent.id }, { type: 'task', status: 'important', text: 'Book venue' });
  await renderPage(day.id);

  const row = document.querySelector<HTMLElement>(`.found-box .row[data-id="${task.id}"]`)!;
  const button = row.querySelector<HTMLButtonElement>('button[aria-label="Show in Launch"]')!;
  expect(button.title).toContain('Launch');
  await act(async () => row.querySelector<HTMLElement>('.checkbox')!.click());
  expect(app.store.block(task.id)?.status).toBe('done');
  expect(app.activePanel.route.kind).toBe('journal');
  expect(app.store.block(parent.id)?.collapsed).toBe(true);

  await act(async () => void app.ws.renamePage(page.id, 'Autumn launch'));
  expect(button.getAttribute('aria-label')).toBe('Show in Autumn launch');
  await act(async () => button.click());
  expect(app.activePanel.route).toEqual({ kind: 'page', pageId: page.id, focus: null });
  expect(app.store.block(parent.id)?.collapsed).toBeFalsy();
  expect(app.store.block(task.id)?.status).toBe('done');
  await renderPage(page.id);
  await new Promise(requestAnimationFrame);
  const original = document.querySelector<HTMLElement>(`.hang .row[data-id="${task.id}"]`)!;
  expect(original.classList.contains('flash')).toBe(true);
  expect(original.querySelector('button[aria-label^="Show in"]')).toBeNull();
});

it('live queries offer the action on nested tasks only and open journal tasks on their day', async () => {
  const day = app.ws.journal('2025-01-04');
  const parent = app.ws.createBlock({ pageId: day.id }, { text: 'Garden' });
  app.ws.createBlock({ pageId: day.id, parentId: parent.id }, { type: 'task', text: 'Plant bulbs' });
  await act(async () => root.render(createElement(LiveQuery, { query: 'Garden', depth: 1 })));
  const buttons = document.querySelectorAll<HTMLButtonElement>('.query-body .row > button');
  expect(buttons).toHaveLength(1);
  expect(buttons[0].closest('.row')?.textContent).toContain('Plant bulbs');
  await act(async () => buttons[0].click());
  expect(app.activePanel.route).toEqual({ kind: 'journal', date: day.journalDate });
  await renderPage(day.id);
  await new Promise(requestAnimationFrame);
  expect(document.querySelector('.hang .row.flash')?.textContent).toContain('Plant bulbs');
});

it('Related keeps button keys out of the block selection shortcuts', async () => {
  const source = app.ws.createPage({ title: 'Workshop' });
  const task = app.ws.createBlock({ pageId: source.id }, { type: 'task', status: 'todo', text: 'Send invites' });
  const c = app.ws.createCollection({ name: 'Projects', related: '@todo' });
  const project = app.ws.createPage({ collectionId: c.id, title: 'Events' });
  await renderPage(project.id);
  const button = document.querySelector<HTMLButtonElement>('.found-box button[aria-label="Show in Workshop"]')!;
  const key = button.closest<HTMLElement>('.row')!.dataset.key!;
  await act(async () => app.select(key, [task.id]));
  button.focus();
  // The shell normally handles these on window to indent, edit or replace selected blocks.
  const onKey = (e: KeyboardEvent) => e.preventDefault();
  window.addEventListener('keydown', onKey);
  try {
    for (const key of ['Tab', 'Enter', ' ']) {
      expect(button.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))).toBe(true);
    }
  } finally {
    window.removeEventListener('keydown', onKey);
  }
  expect(app.ui.get().selection?.ids).toEqual([task.id]);
});
