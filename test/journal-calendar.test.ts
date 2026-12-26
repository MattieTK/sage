// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { DatePicker } from '../src/ui/DatePicker';
import { journalEntry } from '../src/ui/journalEntry';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const day = '2026-12-31';
const preview = () => journalEntry(app.store, app.me.id, day);
const onPick = vi.fn();
const onClose = vi.fn();
let root: Root;
let ws: Workspace;

beforeEach(() => {
  app.store = new Store();
  ws = app.ws = new Workspace(app.store, new HLC('test'), app.me, () => {});
  root = createRoot(document.createElement('div'));
});
afterEach(() => {
  act(() => root.unmount());
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('ignores empty days, scheduling shells, whitespace, dividers and deleted lines, pages and collections', () => {
  const task = ws.createBlock({ pageId: ws.journal('2026-12-01').id }, { type: 'task', text: 'Outside task' });
  ws.schedule(task.id, day);
  const page = ws.journal(day);
  const pageId = page.id;
  expect(preview()).toBeUndefined();
  ws.createBlock({ pageId }, { text: '   ' });
  ws.createBlock({ pageId }, { type: 'divider' });
  ws.deleteBlock(ws.createBlock({ pageId }, { text: 'Gone' }).id);
  expect(preview()).toBeUndefined();
  ws.createBlock({ pageId }, { text: 'Here' });
  expect(preview()).toEqual({ first: 'Here', lines: 1 });
  ws.trashCollection(page.collectionId);
  expect(preview()).toBeUndefined();
  ws.restoreCollection(page.collectionId);
  ws.trashPage(pageId);
  expect(preview()).toBeUndefined();
});

it('uses outline order including folded children, skips starter text and never follows a reference into another journal', () => {
  const other = ws.journal(day, 'someone');
  const secret = ws.createBlock({ pageId: other.id }, { text: 'Private' });
  expect(preview()).toBeUndefined();
  const pageId = ws.journal(day).id;
  ws.seed = 'tutorial';
  ws.createBlock({ pageId }, { text: 'Try the tutorial' });
  ws.seed = null;
  const heading = ws.createBlock({ pageId }, { text: '', collapsed: true });
  ws.createBlock({ pageId }, { text: 'Later' });
  ws.createBlock({ pageId, parentId: heading.id }, { text: `**First** [[Garden|herbs]] ((${secret.id}))` });
  ws.actor = { id: 'someone', name: 'Someone' };
  ws.createBlock({ pageId, after: null }, { text: 'Their note' });
  expect(preview()).toEqual({ first: 'First herbs', lines: 2 });
  expect(journalEntry(new Store(), app.me.id, day)).toBeUndefined();
});

function render(navigate = true) {
  act(() => root.render(createElement(DatePicker, {
    anchor: new DOMRect(), value: day, navigate, allowClear: false, onPick, onClose,
  })));
}
const key = (key: string) => act(() => {
  document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
});
const button = (label: string) => document.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!;
const status = () => document.querySelector('.journal-peek [role=status]')?.textContent;

it('browses by keyboard and preview buttons across years without navigating or writing, and opens on Enter', () => {
  const pageId = ws.journal(day).id;
  ws.createBlock({ pageId }, { text: 'Last day' });
  const version = app.store.version;
  const lookup = vi.spyOn(app.store, 'journalPage');
  const scan = vi.spyOn(app.store, 'livePages');
  ws.readOnly = true;
  render();
  expect(status()).toContain('Last day');
  expect(document.querySelectorAll('.dp-day.written')).toHaveLength(1);
  expect(document.querySelectorAll('.dp-day[tabindex="0"]')).toHaveLength(1);
  expect(lookup).toHaveBeenCalledTimes(42);
  key('ArrowLeft');
  expect(status()).toContain('Nothing written');
  expect(lookup).toHaveBeenCalledTimes(42);
  key('ArrowRight');
  key('ArrowRight');
  expect(status()).toContain('Jan 1');
  act(() => button('Preview previous day').click());
  expect(status()).toContain('Last day');
  act(() => document.querySelector<HTMLButtonElement>('.dp-day.cursor')!.focus());
  key('ArrowRight');
  expect(document.activeElement).toBe(document.querySelector('.dp-day.cursor'));
  expect(onPick).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();
  expect(app.store.version).toBe(version);
  expect(scan).not.toHaveBeenCalled();
  act(() => document.querySelector<HTMLInputElement>('.dp-input')!.focus());
  key('Enter');
  expect(onPick).toHaveBeenCalledWith({ date: '2027-01-01', time: null });
  expect(onClose).toHaveBeenCalledOnce();
});

it('refreshes a preview after edits and trash, and keeps single-click opening on empty days', () => {
  render();
  act(() => { ws.createBlock({ pageId: ws.journal(day).id }, { text: 'New note' }); });
  expect(status()).toContain('New note');
  act(() => { ws.trashPage(ws.journal(day).id); });
  expect(status()).toContain('Nothing written');
  act(() => document.querySelector<HTMLButtonElement>('.dp-day.cursor')!.click());
  expect(onPick).toHaveBeenCalledWith({ date: day, time: null });
  expect(app.store.journalPage(day, app.me.id)).toBeUndefined();
});

it('keeps ordinary date pickers free of journal lookups and previews', () => {
  const lookup = vi.spyOn(app.store, 'journalPage');
  render(false);
  key('ArrowLeft');
  expect(lookup).not.toHaveBeenCalled();
  expect(document.querySelector('.journal-peek')).toBeNull();
  expect(document.querySelector('.dp-time')).not.toBeNull();
  key('Escape');
  expect(onClose).toHaveBeenCalledOnce();
  expect(onPick).not.toHaveBeenCalled();
});
