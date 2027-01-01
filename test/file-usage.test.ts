// Where uploaded files are used (shared/fileUsage.ts): what the Files page shows as "Used in N" and Unused,
// and what the server checks before it deletes anything. Plus a file line being found by its file's name.
import { describe, expect, it } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Member } from '../shared/types';
import { fileName, fileRef, fileUsage } from '../shared/fileUsage';

const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];
const WS = 'w_test';
const url = (id: string, name = 'a.png') => `/files/${WS}/${id}/${name}`;

function mk() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  return { store, ws };
}

describe('reading a file address', () => {
  it('knows a file by its id, whatever form the address takes', () => {
    expect(fileRef(url('id-1', 'my file.png'))).toEqual({ ws: WS, id: 'id-1', key: 'id-1/my file.png', name: 'my file.png' });
    expect(fileRef(`https://sage.tk.gg/files/${WS}/id-1/my%20file.png`)?.key).toBe('id-1/my file.png');
    expect(fileRef(`/files/${WS}/id-1/a.png?download=1`)?.name).toBe('a.png');
    expect(fileRef('data:image/png;base64,AAAA')).toBeNull();
    expect(fileRef('https://example.com/pic.png')).toBeNull();
    expect(fileName(url('x', 'screenshot-012.png'))).toBe('screenshot-012.png');
    expect(fileName(null)).toBe('');
  });
});

describe('file usage', () => {
  it('finds files in lines, text links, banners, properties and collections', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Tickets' });
    ws.addField(c.id, { label: 'Photo', type: 'image' });
    ws.addField(c.id, { label: 'Attachments', type: 'file', many: true });
    const photo = store.collection(c.id)!.fields.find((f) => f.label === 'Photo')!;
    const atts = store.collection(c.id)!.fields.find((f) => f.label === 'Attachments')!;
    const p = ws.createPage({ collectionId: c.id, title: 'T-1', props: { [photo.id]: url('prop-1'), [atts.id]: [url('many-1', 'a.pdf'), url('many-2', 'b.pdf')] } });
    ws.updatePage(p.id, { banner: url('banner-1') });
    const img = ws.createBlock({ pageId: p.id }, { type: 'image', url: url('line-1') });
    // a link in text, inside bold, and a bare address: each file once for the line
    const text = ws.createBlock({ pageId: p.id }, { text: `see **[the report](${url('text-1', 'r.pdf')})** and ${url('text-2', 'x.txt')} and [again](${url('text-1', 'r.pdf')})` });
    ws.updateCollection(c.id, { banner: url('coll-1'), template: { markdown: `- [spec](${url('tmpl-1', 's.pdf')})` } });

    const uses = fileUsage(store, WS);
    expect(uses.get('line-1')).toEqual([{ pageId: p.id, blockId: img.id, where: 'line', trashed: false }]);
    expect(uses.get('text-1')).toEqual([{ pageId: p.id, blockId: text.id, where: 'text', trashed: false }]);
    expect(uses.get('text-2')?.length).toBe(1);
    expect(uses.get('banner-1')).toEqual([{ pageId: p.id, where: 'banner', trashed: false }]);
    expect(uses.get('prop-1')).toEqual([{ pageId: p.id, where: 'property', fieldId: photo.id, trashed: false }]);
    expect(uses.get('many-1')?.[0].fieldId).toBe(atts.id);
    expect(uses.get('many-2')?.length).toBe(1);
    expect(uses.get('coll-1')?.[0]).toMatchObject({ collectionId: c.id, where: 'collection' });
    expect(uses.get('tmpl-1')?.[0]).toMatchObject({ collectionId: c.id, where: 'collection' });
  });

  it('counts each place a file is used', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const a = ws.createPage({ collectionId: c.id, title: 'A' });
    const b = ws.createPage({ collectionId: c.id, title: 'B' });
    ws.createBlock({ pageId: a.id }, { type: 'image', url: url('shared') });
    ws.createBlock({ pageId: b.id }, { type: 'image', url: url('shared') });
    ws.createBlock({ pageId: b.id }, { text: `[link](${url('shared')})` });
    expect(fileUsage(store, WS).get('shared')?.map((u) => u.pageId)).toEqual([a.id, b.id, b.id]);
  });

  it('leaves out deleted lines and other workspaces, and marks what is in the trash', () => {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'P' });
    const gone = ws.createBlock({ pageId: p.id }, { type: 'image', url: url('deleted-line') });
    ws.deleteBlock(gone.id);
    ws.createBlock({ pageId: p.id }, { type: 'file', url: `/files/w_other/elsewhere/x.pdf`, text: 'x.pdf' });
    ws.createBlock({ pageId: p.id }, { type: 'image', url: 'data:image/png;base64,AAAA' });
    const t = ws.createPage({ collectionId: c.id, title: 'Trashed' });
    ws.createBlock({ pageId: t.id }, { type: 'image', url: url('in-trash') });
    ws.trashPage(t.id);
    const uses = fileUsage(store, WS);
    expect(uses.has('deleted-line')).toBe(false);
    expect(uses.has('elsewhere')).toBe(false);
    expect(uses.size).toBe(1);
    // restoring the page would show the file again, so it still counts as used
    expect(uses.get('in-trash')).toEqual([expect.objectContaining({ pageId: t.id, trashed: true })]);
  });
});

describe('search', () => {
  it('finds an image or file line by its file name', () => {
    const { ws } = mk();
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'Assets' });
    const img = ws.createBlock({ pageId: p.id }, { type: 'image', url: url('abc', 'screenshot-012.png'), text: '' });
    ws.createBlock({ pageId: p.id }, { type: 'image', url: url('def', 'screenshot-013.png'), text: '' });
    // the name is only in the address; a text line merely holding a link is found by its text, not the address
    ws.createBlock({ pageId: p.id }, { text: `[a link](${url('ghi', 'screenshot-012-copy.png')})` });
    expect(ws.query('screenshot-012').blocks.map((b) => b.id)).toEqual([img.id]);
  });
});
