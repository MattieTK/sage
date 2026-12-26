import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Op, Page } from '../shared/types';
import { LIST_CAP, capList, pathTo, subPages, topLevel } from '../src/ui/sidebarList';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: 'p' + i }));
const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

describe('a collection’s list in the sidebar', () => {
  it('shows a short list whole, with nothing to expand', () => {
    for (const n of [0, 3, 9, LIST_CAP]) {
      expect(capList(rows(n), false)).toEqual({ rows: rows(n), extra: null, toggle: null });
      // a remembered "Show all" changes nothing while the list is short
      expect(capList(rows(n), true)).toEqual({ rows: rows(n), extra: null, toggle: null });
    }
  });

  it('never hides a single row: "Show all" would take its place', () => {
    expect(capList(rows(LIST_CAP + 1), false)).toEqual({ rows: rows(LIST_CAP + 1), extra: null, toggle: null });
  });

  it('cuts a long list to its first rows and offers the rest', () => {
    const l = capList(rows(455), false);
    expect(ids(l.rows)).toEqual(ids(rows(LIST_CAP)));
    expect(l.extra).toBeNull();
    expect(l.toggle).toBe('all');
  });

  it('shows every row once expanded, and offers to fold again', () => {
    const l = capList(rows(455), true, 'p300');
    expect(l.rows).toHaveLength(455);
    expect(l.extra).toBeNull();
    expect(l.toggle).toBe('fewer');
  });

  it('keeps the open page in sight when it ranks beyond the cap', () => {
    const l = capList(rows(455), false, 'p300');
    expect(l.rows).toHaveLength(LIST_CAP);
    expect(l.extra).toEqual({ id: 'p300' });
    expect(l.toggle).toBe('all');
  });

  it('adds no extra row for a page already listed, or one that isn’t in this list', () => {
    expect(capList(rows(455), false, 'p4').extra).toBeNull();
    expect(capList(rows(455), false, 'elsewhere').extra).toBeNull();
    expect(capList(rows(455), false, null).extra).toBeNull();
  });

  it('takes the cap it is given', () => {
    expect(ids(capList(rows(6), false, 'p5', 3).rows)).toEqual(['p0', 'p1', 'p2']);
    expect(capList(rows(6), false, 'p5', 3).extra).toEqual({ id: 'p5' });
  });
});

describe('sub-pages in the sidebar', () => {
  const page = (id: string, parentId?: string) => ({ id, parentId }) as Page;

  it('lists only pages that aren’t a sub-page of a page that exists', () => {
    const pages = [page('a'), page('b', 'a'), page('c', 'b'), page('d', 'gone'), page('e')];
    const exists = (id: string) => pages.some((p) => p.id === id);
    expect(ids(topLevel(pages, exists))).toEqual(['a', 'd', 'e']);
  });

  it('finds the pages above a page, outermost first', () => {
    const parent: Record<string, string> = { c: 'b', b: 'a' };
    const parentOf = (id: string) => parent[id];
    expect(pathTo('c', parentOf)).toEqual(['a', 'b']);
    expect(pathTo('b', parentOf)).toEqual(['a']);
    expect(pathTo('a', parentOf)).toEqual([]);
    expect(pathTo(undefined, parentOf)).toEqual([]);
  });

  it('stops at a loop of parents instead of following it forever', () => {
    const parent: Record<string, string> = { a: 'b', b: 'a' };
    expect(pathTo('a', (id) => parent[id])).toEqual(['b']);
  });

  it('indexes sub-pages once per change, and follows the store', () => {
    const store = new Store();
    const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, (_: Op[]) => {}, () => []);
    const c = ws.createCollection({ name: 'Projects' });
    const a = ws.createPage({ collectionId: c.id, title: 'A' });
    const b = ws.createPage({ collectionId: c.id, title: 'B', parentId: a.id });
    const d = ws.createPage({ collectionId: c.id, title: 'D', parentId: a.id });
    expect(ids(subPages(store, a.id))).toEqual([b.id, d.id]);
    expect(subPages(store, b.id)).toEqual([]);
    // the same list, not a copy, until something changes: rows comparing it don't re-render
    expect(subPages(store, a.id)).toBe(subPages(store, a.id));
    expect(subPages(store, b.id)).toBe(subPages(store, d.id));

    ws.trashPage(b.id);
    expect(ids(subPages(store, a.id))).toEqual([d.id]);
    const e = ws.createPage({ collectionId: c.id, title: 'E', parentId: d.id });
    expect(ids(subPages(store, d.id))).toEqual([e.id]);
  });
});
