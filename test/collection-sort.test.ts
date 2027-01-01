// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { sortPages } from '../src/ui/views/CollectionView';

function setup() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('test'), { id: 'u_z', name: 'Alice' }, () => {});
  app.store = store;
  app.ws = ws;
  vi.spyOn(app, 'members').mockReturnValue([
    { id: 'u_z', name: 'Alice', handle: 'alice', email: 'a@example.com', role: 'owner' },
    { id: 'u_a', name: 'Zara', handle: 'zara', email: 'z@example.com', role: 'member' },
  ]);
  return { store, ws };
}

afterEach(() => vi.restoreAllMocks());

describe('sortPages', () => {
  it('sorts numbers correctly with empty and negative values in both directions', () => {
    const { ws } = setup();
    const col = ws.createCollection({
      name: 'Metrics',
      fields: [{ id: 'n', label: 'Value', type: 'number' }],
    });
    const pages = [
      ws.createPage({ title: 'High', collectionId: col.id, props: { n: 100 } }),
      ws.createPage({ title: 'Blank', collectionId: col.id, props: {} }),
      ws.createPage({ title: 'Neg', collectionId: col.id, props: { n: -5 } }),
      ws.createPage({ title: 'Low', collectionId: col.id, props: { n: 2 } }),
      ws.createPage({ title: 'Mid', collectionId: col.id, props: { n: 10 } }),
    ];
    expect(sortPages(col, { sortFieldId: 'n', sortDir: 'asc' }, pages).map((p) => p.title)).toEqual([
      'Neg',
      'Low',
      'Mid',
      'High',
      'Blank',
    ]);
    expect(sortPages(col, { sortFieldId: 'n', sortDir: 'desc' }, pages).map((p) => p.title)).toEqual([
      'High',
      'Mid',
      'Low',
      'Neg',
      'Blank',
    ]);
  });

  it('sorts choices by option order with empty values last in both directions', () => {
    const { ws } = setup();
    const col = ws.createCollection({
      name: 'Work',
      fields: [
        {
          id: 'st',
          label: 'Status',
          type: 'choice',
          choices: [
            { id: 'c0', label: 'Idea', color: 'gray' },
            { id: 'c1', label: 'Active', color: 'blue' },
            { id: 'c2', label: 'Done', color: 'green' },
          ],
        },
      ],
    });
    const pages = [
      ws.createPage({ title: 'Done', collectionId: col.id, props: { st: 'c2' } }),
      ws.createPage({ title: 'Empty', collectionId: col.id, props: {} }),
      ws.createPage({ title: 'Idea', collectionId: col.id, props: { st: 'c0' } }),
      ws.createPage({ title: 'Active', collectionId: col.id, props: { st: 'c1' } }),
    ];
    expect(sortPages(col, { sortFieldId: 'st', sortDir: 'asc' }, pages).map((p) => p.title)).toEqual([
      'Idea',
      'Active',
      'Done',
      'Empty',
    ]);
    expect(sortPages(col, { sortFieldId: 'st', sortDir: 'desc' }, pages).map((p) => p.title)).toEqual([
      'Done',
      'Active',
      'Idea',
      'Empty',
    ]);
  });

  it('keeps unchecked and never-checked checkbox rows together', () => {
    const { ws } = setup();
    const col = ws.createCollection({
      name: 'Checks',
      fields: [{ id: 'chk', label: 'Done', type: 'checkbox' }],
    });
    const pages = [
      ws.createPage({ title: 'Checked', collectionId: col.id, props: { chk: true } }),
      ws.createPage({ title: 'Never', collectionId: col.id, props: {} }),
      ws.createPage({ title: 'Unchecked', collectionId: col.id, props: { chk: false } }),
    ];
    const asc = sortPages(col, { sortFieldId: 'chk', sortDir: 'asc' }, pages).map((p) => p.title);
    expect(asc[2]).toBe('Checked');
    expect(asc.slice(0, 2).sort()).toEqual(['Never', 'Unchecked']);
  });

  it('sorts user properties by display name rather than internal id', () => {
    const { ws } = setup();
    const col = ws.createCollection({
      name: 'Owners',
      fields: [{ id: 'owner', label: 'Owner', type: 'user' }],
    });
    const pages = [
      ws.createPage({ title: 'Zara item', collectionId: col.id, props: { owner: 'u_a' } }),
      ws.createPage({ title: 'Alice item', collectionId: col.id, props: { owner: 'u_z' } }),
      ws.createPage({ title: 'No owner', collectionId: col.id, props: {} }),
    ];
    expect(sortPages(col, { sortFieldId: 'owner', sortDir: 'asc' }, pages).map((p) => p.title)).toEqual([
      'Alice item',
      'Zara item',
      'No owner',
    ]);
  });
});
