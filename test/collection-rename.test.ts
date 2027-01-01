import { beforeEach, describe, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { renameCollectionInQuery } from '../shared/queryRename';
import { savedSearchesSetting } from '../shared/searches';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';

let store: Store;
let ws: Workspace;
beforeEach(() => {
  store = new Store();
  ws = new Workspace(store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
});

describe('renaming a collection in a query', () => {
  const to = (q: string, name = 'Client work') => renameCollectionInQuery(q, 'Projects', name);
  it('follows every way a query names a collection', () => {
    expect(to('@Projects @todo')).toBe('@"Client work" @todo');
    expect(to('@projects.Status="In progress" OR #x')).toBe('@"Client work".Status="In progress" OR #x');
    expect(to('@Projects."Due date"<today', 'Jobs')).toBe('@Jobs."Due date"<today');
    expect(to('@"Projects".Status=Done', 'Jobs')).toBe('@Jobs.Status=Done');
    expect(to('@collection=Projects')).toBe('@collection="Client work"');
    expect(to('@page @sort=Projects.Due:desc', 'Jobs')).toBe('@page @sort=Jobs.Due:desc');
    expect(to('@page @sort=-Projects.Due')).toBe('@page @sort="-Client work.Due"');
    // on its own a keyword is a filter, so the collection has to be asked for in full
    expect(to('@Projects', 'Task')).toBe('@collection=Task');
  });
  it('leaves everything else that says the same word', () => {
    for (const q of ['Projects', '"@Projects"', '#Projects', '@linkto=Projects', '@Notes.Status=Projects', '@Projects2', '@todo'])
      expect(to(q), q).toBeNull();
  });
});

describe('renaming a collection in a workspace', () => {
  it('keeps live queries, charts, filters, related queries and saved searches working, in one undo step', () => {
    const c = ws.createCollection({ name: 'Projects', views: [{ id: 'v', label: 'All', type: 'table', query: '@Projects.Title=Shed' }] });
    const notes = ws.createCollection({ name: 'Notes', related: '@Projects @linkto=$currentpage' });
    ws.createPage({ collectionId: c.id, title: 'Shed' });
    const p = ws.createPage({ collectionId: notes.id, title: 'Overview' });
    const query = ws.createBlock({ pageId: p.id }, { text: 'Now: **{{query @Projects @page}}** in Projects' });
    const chart = ws.createBlock({ pageId: p.id }, { type: 'code', lang: 'chart', text: 'bar\nquery: @Projects @page\nby: Status' });
    const code = ws.createBlock({ pageId: p.id }, { type: 'code', text: 'query: @Projects' });
    ws.setSetting(savedSearchesSetting('a'), [{ q: '@Projects @todo', name: 'Open' }, { q: '@done' }]);
    const before = [query, chart, code].map((b) => store.block(b.id)!.text);

    ws.updateCollection(c.id, { name: 'Client work' });
    expect(store.block(query.id)!.text).toBe('Now: **{{query @"Client work" @page}}** in Projects');
    expect(store.block(chart.id)!.text).toBe('bar\nquery: @"Client work" @page\nby: Status');
    expect(store.block(code.id)!.text).toBe('query: @Projects');
    expect(store.collection(c.id)).toMatchObject({ name: 'Client work', views: [{ query: '@"Client work".Title=Shed' }] });
    expect(store.collection(notes.id)!.related).toBe('@"Client work" @linkto=$currentpage');
    expect(store.setting(savedSearchesSetting('a'))).toEqual([{ q: '@"Client work" @todo', name: 'Open' }, { q: '@done' }]);
    const found = ws.query('@"Client work" @page');
    expect(found.error).toBeUndefined();
    expect(found.pages.map((x) => x.title)).toEqual(['Shed']);

    ws.undo();
    expect([query, chart, code].map((b) => store.block(b.id)!.text)).toEqual(before);
    expect(store.collection(c.id)!.name).toBe('Projects');
    expect(store.collection(notes.id)!.related).toBe('@Projects @linkto=$currentpage');
  });

  it('leaves queries alone while another collection still has the old name', () => {
    const c = ws.createCollection({ name: 'Projects' });
    ws.createCollection({ name: 'Projects' });
    const p = ws.createPage({ collectionId: c.id, title: 'Overview' });
    const b = ws.createBlock({ pageId: p.id }, { text: '{{query @Projects}}' });
    ws.updateCollection(c.id, { name: 'Jobs' });
    expect(store.block(b.id)!.text).toBe('{{query @Projects}}');
  });
});

describe('renaming a page', () => {
  it('follows #[[Title]] links on lines that link to it no other way', () => {
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Garden studio' });
    const other = ws.createPage({ collectionId: c.id, title: 'Log' });
    const lines = ['Order glass #[[Garden studio]]', 'See [[Garden studio]] #[[garden studio]]', '#[[Garden studio 2]]'].map((text) => ws.createBlock({ pageId: other.id }, { text }));
    ws.renamePage(p.id, 'Garden office');
    expect(lines.map((b) => store.block(b.id)!.text)).toEqual(['Order glass #[[Garden office]]', 'See [[Garden office]] #[[Garden office]]', '#[[Garden studio 2]]']);
  });
});
