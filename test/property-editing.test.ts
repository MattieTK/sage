// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import type { Collection, Field, Page } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { DialogHost, promptDialog } from '../src/ui/Dialogs';
import { ContextMenuHost } from '../src/ui/Menu';
import { PagePickerHost, pickPage } from '../src/ui/PagePicker';
import { PageView } from '../src/ui/PageView';
import { PageProperties, PropEditor, PropInput, typedNumber } from '../src/ui/Properties';
import { newCollectionMenu } from '../src/ui/Sidebar';
import { CollectionView } from '../src/ui/views/CollectionView';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let collection: Collection;
let page: Page;

beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => app.members());
  collection = app.ws.createCollection({
    name: 'Projects',
    fields: [
      { id: 'budget', label: 'Budget', type: 'number' },
      { id: 'owner', label: 'Owner', type: 'user' },
      { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'active', label: 'Active', color: '#eee' }] },
      { id: 'about', label: 'About', type: 'record' },
    ],
  });
  page = app.ws.createPage({ collectionId: collection.id, title: 'Studio' });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  app.ui.update({ toasts: [], editing: null, selection: null });
  vi.restoreAllMocks();
});

const render = (el: ReactElement) => act(async () => root.render(el));
const field = (id: string) => app.store.collection(collection.id)!.fields.find((f) => f.id === id) as Field;
const prop = (id: string) => app.store.page(page.id)!.props?.[id];
const key = (el: Element, k: string, init: KeyboardEventInit = {}) => act(async () => void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...init })));
const fill = (el: HTMLInputElement | HTMLTextAreaElement, value: string) =>
  act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('a number property', () => {
  const save = async (text: string) => {
    await render(createElement(PropInput, { key: text, field: field('budget'), page: app.store.page(page.id)!, onClose: () => {} }));
    const input = host.querySelector('input')!;
    await fill(input, text);
    await key(input, 'Enter');
  };

  it('takes a number the way people write one', async () => {
    await save('18,000');
    expect(prop('budget')).toBe(18000);
    for (const [text, n] of [['450.50', 450.5], ['£1,200', 1200], ['1 250 000', 1250000], ['-3', -3], ['12%', 12], ['1e3', 1000]] as const) expect(typedNumber(text), text).toBe(n);
    for (const text of ['about 5', '4,5', '1,20,0', '', 'Infinity']) expect(typedNumber(text), text).toBeNull();
  });

  it('says so when it cannot read one, and keeps the old value', async () => {
    await save('18,000');
    await save('eighteen');
    expect(prop('budget')).toBe(18000);
    expect(app.ui.get().toasts.at(-1)).toMatchObject({ title: '“eighteen” isn’t a number', kind: 'error' });
  });
});

describe('searching a property’s values', () => {
  it.each([['owner', 'a'], ['status', 'active'], ['about', 'other']])('does not clear %s when Enter finds nothing', async (id, value) => {
    const other = app.ws.createPage({ collectionId: collection.id, title: 'Other' });
    const stored = value === 'other' ? other.id : value;
    app.ws.setProp(page.id, id, stored);
    const was = prop(id);
    expect(was).toBeTruthy();
    await render(createElement(PropEditor, { field: field(id), page: app.store.page(page.id)!, anchor: new DOMRect(), onClose: () => {} }));
    const input = document.querySelector<HTMLInputElement>('.popover input')!;
    const rows = () => [...document.querySelectorAll('.popover .menu-item')].map((x) => x.textContent);
    expect(rows()).toContain('Clear');
    await fill(input, 'nobody at all');
    expect(rows()).not.toContain('Clear');
    if (id !== 'owner') return; // the others offer to create it
    await key(input, 'Enter');
    expect(prop(id)).toEqual(was);
  });
});

it('keeps a property just added to a page in sight, ready to fill in', async () => {
  const Props = () => createElement(PageProperties, { page: app.store.page(page.id)!, collection: app.store.collection(collection.id)! });
  const all = () => createElement('div', null, createElement(Props), createElement(ContextMenuHost), createElement(DialogHost));
  await render(all());
  const add = [...host.querySelectorAll<HTMLElement>('.prop-add')].find((x) => x.textContent?.includes('Add property'))!;
  await act(async () => add.click());
  const text = [...document.querySelectorAll<HTMLElement>('.context-menu .menu-item')].find((x) => x.textContent?.trim() === 'Text')!;
  expect(text).toBeTruthy();
  await act(async () => void (text.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })), text.click()));
  const name = document.querySelector<HTMLInputElement>('.dialog input')!;
  await fill(name, 'Supplier');
  await key(name, 'Enter');
  await render(all());
  expect([...host.querySelectorAll('.prop-label')].map((x) => x.textContent?.trim())).toEqual(['Supplier']);
  const input = host.querySelector<HTMLInputElement>('.prop-input')!;
  await fill(input, 'Oak & Co');
  await key(input, 'Enter');
  expect(prop(app.store.collection(collection.id)!.fields.at(-1)!.id)).toBe('Oak & Co');
});

it('puts a collection’s name back when its title is emptied', async () => {
  await render(createElement(CollectionView, { collectionId: collection.id }));
  const input = host.querySelector<HTMLInputElement>('.title-input')!;
  for (const typed of ['', '  ', ' Projects ']) {
    await act(async () => {
      input.focus();
      input.value = typed;
      input.blur();
    });
    expect(input.value).toBe('Projects');
  }
  expect(app.store.collection(collection.id)!.name).toBe('Projects');
});

it('makes what the Projects board template says', async () => {
  const go = vi.spyOn(app, 'navigate').mockImplementation(() => {});
  const item = newCollectionMenu().find((x) => x.id === 'tpl')!;
  expect(item.label).toBe('From template: Projects board');
  item.run!();
  const { collectionId } = go.mock.calls[0][0] as { collectionId: string };
  expect(app.store.collection(collectionId)).toMatchObject({ name: 'Projects', itemName: 'Project', views: [{ type: 'board' }, {}, {}] });
});

// The Enter that accepts a word from an input method (Japanese, Chinese, Korean) isn't the one that submits.
// Safari reports it after the composition is over, with only the key code to tell.
describe.each([
  ['while composing', { isComposing: true }],
  ['as Safari reports it', { keyCode: 229 }],
])('Enter from an input method, %s', (_when, init) => {
  it('leaves a dialog open', async () => {
    await render(createElement(DialogHost));
    let answer: string | null | undefined;
    await act(async () => void promptDialog({ title: 'New collection' }).then((v) => (answer = v)));
    const input = document.querySelector<HTMLInputElement>('.dialog input')!;
    await fill(input, 'にわ');
    await key(input, 'Enter', init);
    await key(input, 'Escape', init);
    expect(answer).toBeUndefined();
    await key(input, 'Enter');
    expect(answer).toBe('にわ');
  });

  it('leaves the caret in a page’s title', async () => {
    await render(createElement(PageView, { pageId: page.id, panelId: 'p' }));
    const title = host.querySelector<HTMLTextAreaElement>('textarea.title-input')!;
    await act(async () => title.focus());
    await fill(title, 'にわ');
    await key(title, 'Enter', init);
    expect(app.store.page(page.id)!.title).toBe('Studio');
    expect(app.store.childrenOf(page.id, null)).toEqual([]);
    await key(title, 'Enter');
    expect(app.store.page(page.id)!.title).toBe('にわ');
  });

  it('leaves the caret in a collection’s title', async () => {
    await render(createElement(CollectionView, { collectionId: collection.id }));
    const title = host.querySelector<HTMLInputElement>('input.title-input')!;
    await act(async () => title.focus());
    title.value = 'にわ';
    await key(title, 'Enter', init);
    expect(app.store.collection(collection.id)!.name).toBe('Projects');
    await key(title, 'Enter');
    expect(app.store.collection(collection.id)!.name).toBe('にわ');
  });

  it('picks nothing from a list and saves no property', async () => {
    await render(createElement(PagePickerHost));
    let picked: Page | null | undefined;
    await act(async () => void pickPage({ placeholder: 'Move to…', verb: 'move here' }).then((p) => (picked = p)));
    const search = document.querySelector<HTMLInputElement>('.page-picker input')!;
    await fill(search, 'Studio');
    await key(search, 'Enter', init);
    expect(picked).toBeUndefined();
    await key(search, 'Enter');
    expect(picked).toMatchObject({ id: page.id });

    await render(createElement(PropInput, { field: field('budget'), page, onClose: () => {} }));
    const input = host.querySelector<HTMLInputElement>('.prop-input')!;
    await fill(input, '5');
    await key(input, 'Enter', init);
    expect(prop('budget')).toBeUndefined();
    await key(input, 'Enter');
    expect(prop('budget')).toBe(5);
  });
});
