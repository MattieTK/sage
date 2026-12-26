// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import type { Collection, Field, View } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { CollectionSettings } from '../src/ui/CollectionSettings';
import { layoutPatch } from '../src/ui/views/ViewOptions';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const coll = (fields: Pick<Field, 'id' | 'type'>[]) => ({ id: 'c', fields }) as unknown as Collection;
const view = (v: Partial<View> = {}) => ({ id: 'v', label: 'V', type: 'table', ...v }) as View;

describe('layoutPatch', () => {
  it('groups a new board by the first choice property, else the first groupable one', () => {
    expect(layoutPatch(coll([{ id: 'tags', type: 'tag' }, { id: 'stage', type: 'choice' }]), view(), 'board')).toEqual({ type: 'board', groupFieldId: 'stage' });
    expect(layoutPatch(coll([{ id: 'due', type: 'datetime' }, { id: 'tags', type: 'tag' }]), view(), 'board')).toEqual({ type: 'board', groupFieldId: 'tags' });
  });
  it('keeps a grouping or date the view already has', () => {
    const c = coll([{ id: 'stage', type: 'choice' }, { id: 'due', type: 'datetime' }]);
    expect(layoutPatch(c, view({ groupFieldId: 'other' }), 'board')).toEqual({ type: 'board' });
    expect(layoutPatch(c, view(), 'calendar')).toEqual({ type: 'calendar', dateFieldId: 'due' });
    expect(layoutPatch(c, view({ dateFieldId: 'x' }), 'calendar')).toEqual({ type: 'calendar' });
  });
  it('sets nothing extra when there is no property to use', () => {
    expect(layoutPatch(coll([{ id: 'n', type: 'number' }]), view(), 'board')).toEqual({ type: 'board' });
  });
});

describe('Escape in collection settings', () => {
  let host: HTMLDivElement;
  let root: Root;
  let collectionId: string;
  beforeEach(() => {
    app.store = new Store();
    app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
    collectionId = app.ws.createCollection({ name: 'Notes' }).id;
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });
  const escape = () => act(async () => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  const type = (el: HTMLTextAreaElement | HTMLInputElement, value: string) => act(async () => {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('closes when nothing is being edited', async () => {
    const onClose = vi.fn();
    await act(async () => root.render(createElement(CollectionSettings, { collectionId, onClose })));
    await escape();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open over unsaved code, even once focus has left the box', async () => {
    const onClose = vi.fn();
    await act(async () => root.render(createElement(CollectionSettings, { collectionId, tab: 'code', onClose })));
    const box = host.querySelector('textarea')!;
    await type(box, 'class Plugin extends CollectionPlugin {}');
    await act(async () => box.blur());
    await escape();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('stays open while a name is typed but not yet committed', async () => {
    const onClose = vi.fn();
    await act(async () => root.render(createElement(CollectionSettings, { collectionId, onClose })));
    const name = host.querySelector<HTMLInputElement>('.modal-body input.input')!;
    name.focus();
    await type(name, 'Notebook');
    await escape();
    expect(onClose).not.toHaveBeenCalled();
  });
});
