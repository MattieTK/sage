// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import type { Page } from '../shared/types';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { matchPages, PagePickerHost, pickPage } from '../src/ui/PagePicker';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const page = (id: string, title: string, archivedAt: number | null = null) => ({ id, title, archivedAt, props: {} }) as unknown as Page;

it('offers archived pages only when no other page matches, as the other pickers do', () => {
  const pages = [page('a', 'Legacy notes', 1), page('b', 'Legacy plan'), page('c', 'Q1 archive', 1)];
  expect(matchPages('legacy', pages).map((p) => p.id)).toEqual(['b']);
  expect(matchPages('archive', pages).map((p) => p.id)).toEqual(['c']);
  expect(matchPages('nothing', pages)).toEqual([]);
});

it('leaves Escape to a palette opened over the picker, and takes it otherwise', async () => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('local'), app.me, () => {});
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const escape = () =>
    act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
  try {
    await act(async () => root.render(createElement(PagePickerHost)));
    let picked: Page | null | undefined;
    await act(async () => void pickPage({ placeholder: 'Move to…', verb: 'move here' }).then((p) => (picked = p)));
    expect(document.querySelector('.page-picker')).not.toBeNull();
    // the picker's own .palette class isn't another overlay; a palette opened over it is
    const palette = document.body.appendChild(document.createElement('div'));
    palette.className = 'palette';
    await escape();
    expect(picked).toBeUndefined();
    palette.remove();
    await escape();
    expect(picked).toBeNull();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
