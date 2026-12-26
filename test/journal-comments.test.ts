// @vitest-environment happy-dom
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { addThread } from '../shared/comments';
import { addDays, iso, today, todayIso } from '../shared/dates';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { JournalStream } from '../src/ui/PageView';
import { CommentsHost } from '../src/ui/comments/Comments';
import { commentOnSelection, commentsUI } from '../src/ui/comments/state';
import { typeaheadVisible } from '../src/ui/outliner/active';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const initial = commentsUI.get();
let panel: HTMLDivElement;
let root: Root;
let older: string;
let current: string;

beforeEach(async () => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), app.me, () => {});
  app.ui.update({ panels: [{ id: 'journal', route: { kind: 'journal' }, back: [], fwd: [] }], active: 0, editing: null, selection: null });
  current = app.ws.createBlock({ pageId: app.ws.journal().id }, { text: 'New entry' }).id;
  older = app.ws.createBlock({ pageId: app.ws.journal(iso(addDays(today(), -1))).id }, { text: 'Watch the tide' }).id;
  panel = document.body.appendChild(document.createElement('div'));
  panel.className = 'panel-scroll';
  Object.defineProperty(panel, 'clientWidth', { value: 1280 });
  root = createRoot(panel);
  await act(async () =>
    root.render(
      createElement(Fragment, null, createElement(JournalStream, { date: todayIso(), panelId: 'journal' }), createElement(CommentsHost)),
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  panel.remove();
  document.getSelection()?.removeAllRanges();
  localStorage.removeItem('sage:comments:margin');
  commentsUI.set(initial);
});

const row = (id: string) => panel.querySelector<HTMLElement>(`.row[data-id="${id}"]`)!;
const clickMarker = (id: string) => act(async () => row(id).querySelector<HTMLButtonElement>('.cmark')!.click());

it('opens a composer on the older line even with enough space for the top day’s margin', async () => {
  await clickMarker(older);
  expect(document.querySelector('.cpop .ccomposer-input')).toBeTruthy();
  expect(commentsUI.get().draft).toMatchObject({ pageId: app.store.block(older)!.pageId, blockId: older, quote: null });
  expect(localStorage.getItem('sage:comments:margin')).toBeNull();
  await act(async () => document.querySelector<HTMLButtonElement>('.cpop .ccomposer-actions .ghost')!.click());
  expect(document.querySelector('.cpop')).toBeNull();
  expect(commentsUI.get().draft).toBeNull();
});

it('opens existing threads for the right day and keeps them visible after canceling a second comment', async () => {
  await act(async () => {
    addThread(app.ws, { blockId: current, text: 'Today’s note' });
    addThread(app.ws, { blockId: older, text: 'Check the tide table' });
  });
  await clickMarker(older);
  expect(document.querySelector('.cpop .ccomment-text')?.textContent).toBe('Check the tide table');
  expect(document.querySelector('.cpop')?.textContent).not.toContain('Today’s note');
  await act(async () => document.querySelector<HTMLButtonElement>('.cpop-add')!.click());
  await act(async () => document.querySelector<HTMLButtonElement>('.cpop .draft .ccomposer-actions .ghost')!.click());
  expect(document.querySelector('.cpop .ccomment-text')?.textContent).toBe('Check the tide table');
});

it('closes the comments popover on Escape, after anything opened over it', async () => {
  await act(async () => { addThread(app.ws, { blockId: older, text: 'Check the tide table' }); });
  await clickMarker(older);
  const escape = () => act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  const own = Number(document.querySelector<HTMLElement>('.popover.cpop')!.dataset.seq);
  // a popover opened later (a picker, a sheet) takes the first Escape
  const later = document.body.appendChild(document.createElement('div'));
  later.className = 'popover';
  later.dataset.seq = String(own + 1);
  await escape();
  expect(document.querySelector('.cpop')).toBeTruthy();
  later.remove();
  // so does a typeahead menu that's showing
  typeaheadVisible.set(true);
  await escape();
  expect(document.querySelector('.cpop')).toBeTruthy();
  typeaheadVisible.set(false);
  await escape();
  expect(document.querySelector('.cpop')).toBeNull();
});

it('keeps the selected words and their offset in a past entry', async () => {
  const text = document.createTreeWalker(row(older).querySelector('.content')!, NodeFilter.SHOW_TEXT).nextNode()!;
  const range = document.createRange();
  range.setStart(text, 10);
  range.setEnd(text, 14);
  window.getSelection()!.addRange(range);
  await act(async () => {
    expect(commentOnSelection()).toBe(true);
  });
  expect(document.querySelector('.cpop .cthread-quote')?.textContent).toBe('tide');
  expect(commentsUI.get().draft).toMatchObject({ blockId: older, quote: 'tide', at: 10 });
});

it('keeps the full comment margin for today on a wide panel', async () => {
  await clickMarker(current);
  expect(panel.querySelector('.crail.open .ccomposer-input')).toBeTruthy();
  expect(commentsUI.get().pop).toBeNull();
});
