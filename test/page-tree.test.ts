import { describe, it, expect } from 'vitest';
import { buildPageTree, parentPages, treeRows } from '../shared/pageTree';
import type { Page } from '../shared/types';

let clock = 0;
const page = (id: string, parentId?: string | null, collectionId = 'c'): Page => ({ id, title: id, collectionId, parentId: parentId ?? null, createdAt: ++clock, updatedAt: clock }) as Page;

/** a view's rows as text: indented by depth, with ▸/▾ on rows that have sub-pages, their count, and crumbs */
const draw = (pages: Page[], all: Page[] = pages, open: string[] | 'all' = []) =>
  treeRows(buildPageTree(pages, all), (id) => open === 'all' || open.includes(id)).map(
    (r) => '  '.repeat(r.depth) + (r.kids ? (r.open ? '▾ ' : '▸ ') : '') + (r.crumb.length ? r.crumb.map((p) => p.title).join(' › ') + ' › ' : '') + r.page.title + (r.kids ? ` (${r.kids})` : ''),
  );

// a project with five sub-pages, one of which has a draft of its own, and two plain projects
const scale = [
  page('Audit'),
  page('Scale'),
  page('Scale: Research', 'Scale'),
  page('Scale: Research (draft)', 'Scale: Research'),
  page('Scale: Retro', 'Scale'),
  page('Scale: Risks', 'Scale'),
  page('Scale: Rollout', 'Scale'),
  page('Scale: Spec', 'Scale'),
  page('Website'),
];

describe('sub-pages nest under their parent', () => {
  it('shows only top-level rows until a parent is opened', () => {
    expect(draw(scale)).toEqual(['Audit', '▸ Scale (5)', 'Website']);
  });

  it('opens a parent with five sub-pages and a grandchild, each level one step in', () => {
    expect(draw(scale, scale, ['Scale'])).toEqual(['Audit', '▾ Scale (5)', '  ▸ Scale: Research (1)', '  Scale: Retro', '  Scale: Risks', '  Scale: Rollout', '  Scale: Spec', 'Website']);
    expect(draw(scale, scale, ['Scale', 'Scale: Research'])).toEqual([
      'Audit',
      '▾ Scale (5)',
      '  ▾ Scale: Research (1)',
      '    Scale: Research (draft)',
      '  Scale: Retro',
      '  Scale: Risks',
      '  Scale: Rollout',
      '  Scale: Spec',
      'Website',
    ]);
  });

  it('keeps a remembered open row closed while its own parent is closed', () => {
    expect(draw(scale, scale, ['Scale: Research'])).toEqual(['Audit', '▸ Scale (5)', 'Website']);
  });

  it('says which row each row nests under', () => {
    const rows = treeRows(buildPageTree(scale), () => true);
    expect(rows.find((r) => r.page.id === 'Scale: Research (draft)')).toMatchObject({ depth: 2, parentId: 'Scale: Research', kids: 0, open: false });
    expect(rows.find((r) => r.page.id === 'Scale')).toMatchObject({ depth: 0, parentId: null, kids: 5, open: true });
  });

  it('leaves a collection without sub-pages exactly as it came', () => {
    const flat = [page('b'), page('a'), page('c')];
    const tree = buildPageTree(flat);
    expect(tree.roots).toEqual(flat);
    expect(tree.kids.size).toBe(0);
    expect(draw(flat)).toEqual(['b', 'a', 'c']);
  });
});

describe('sorting', () => {
  it('orders sub-pages among themselves by the order the view gave', () => {
    // the view sorted everything Z to A: parents and sub-pages interleaved
    const sorted = [...scale].sort((a, b) => (a.title < b.title ? 1 : -1));
    expect(draw(sorted, sorted, 'all')).toEqual([
      'Website',
      '▾ Scale (5)',
      '  Scale: Spec',
      '  Scale: Rollout',
      '  Scale: Risks',
      '  Scale: Retro',
      '  ▾ Scale: Research (1)',
      '    Scale: Research (draft)',
      'Audit',
    ]);
  });

  it('nests a sub-page that sorts before its parent', () => {
    expect(draw([page('a child', 'z parent'), page('m'), page('z parent')], undefined, 'all')).toEqual(['m', '▾ z parent (1)', '  a child']);
  });
});

describe('filtering and search', () => {
  const only = (...ids: string[]) => scale.filter((p) => ids.includes(p.id));

  it('shows a match whose parent does not match at the top level, with the parent as a crumb', () => {
    expect(draw(only('Scale: Retro', 'Website'), scale)).toEqual(['Scale › Scale: Retro', 'Website']);
  });

  it('gives the whole path when several ancestors do not match', () => {
    expect(draw(only('Scale: Research (draft)'), scale)).toEqual(['Scale › Scale: Research › Scale: Research (draft)']);
  });

  it('nests a match under an ancestor that also matches', () => {
    expect(draw(only('Scale', 'Scale: Retro', 'Scale: Spec'), scale, 'all')).toEqual(['▾ Scale (2)', '  Scale: Retro', '  Scale: Spec']);
  });

  it('nests under the nearest matching ancestor and names the ones skipped', () => {
    expect(draw(only('Scale', 'Scale: Research (draft)'), scale, 'all')).toEqual(['▾ Scale (1)', '  Scale: Research › Scale: Research (draft)']);
  });

  it('counts only the sub-pages that match', () => {
    const rows = treeRows(buildPageTree(only('Scale', 'Scale: Retro'), scale), () => false);
    expect(rows.map((r) => [r.page.id, r.kids])).toEqual([['Scale', 1]]);
  });

  it('never loses a match, whatever is open', () => {
    const matches = only('Scale: Research', 'Scale: Research (draft)', 'Scale: Spec', 'Audit');
    const rows = treeRows(buildPageTree(matches, scale), () => true);
    expect(rows.map((r) => r.page.id).sort()).toEqual(matches.map((p) => p.id).sort());
  });
});

describe('parents that do not count', () => {
  it('treats a sub-page of a page in another collection as top-level', () => {
    const here = [page('a'), page('b', 'elsewhere')];
    expect(draw(here)).toEqual(['a', 'b']);
    expect(buildPageTree(here).crumb.size).toBe(0);
  });

  it('treats a sub-page of a trashed page as top-level', () => {
    // a trashed page is not among the collection's pages, so the view never passes it in
    const live = [page('kept', 'binned'), page('other')];
    expect(draw(live)).toEqual(['kept', 'other']);
  });

  it('stops a crumb at the last ancestor that is in the collection', () => {
    const all = [page('top', 'elsewhere'), page('mid', 'top'), page('leaf', 'mid')];
    expect(draw([all[2]], all)).toEqual(['top › mid › leaf']);
  });
});

describe('bad data', () => {
  it('shows a page that is its own parent', () => {
    expect(draw([page('a', 'a'), page('b', 'a')], undefined, 'all')).toEqual(['▾ a (1)', '  b']);
  });

  it('shows every page of a loop at the top level instead of hanging', () => {
    const loop = [page('a', 'c'), page('b', 'a'), page('c', 'b'), page('d', 'c'), page('e', 'd')];
    expect(draw(loop, undefined, 'all')).toEqual(['a', 'b', '▾ c (1)', '  ▾ d (1)', '    e']);
  });

  it('shows a match under a loop it is not part of', () => {
    const all = [page('a', 'b'), page('b', 'a'), page('leaf', 'a')];
    // the loop is filtered out: the page's ancestry is broken, so it gets no crumb
    expect(draw([all[2]], all)).toEqual(['leaf']);
    // the loop is showing: the page nests under its parent as usual
    expect(draw(all, all, 'all')).toEqual(['▾ a (1)', '  leaf', 'b']);
  });

  it('accounts for every page exactly once', () => {
    // 2,000 pages whose parents are picked at random, loops included
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const pages = Array.from({ length: 2000 }, (_, i) => page('p' + i, rnd(3) ? 'p' + rnd(2000) : null));
    const t0 = performance.now();
    const rows = treeRows(buildPageTree(pages), () => true);
    expect(performance.now() - t0).toBeLessThan(500);
    expect(rows.length).toBe(pages.length);
    expect(new Set(rows.map((r) => r.page.id)).size).toBe(pages.length);
    for (const r of rows) expect(r.depth === 0).toBe(r.parentId === null);
  });
});

describe('flat views', () => {
  it('names each sub-page\'s parent', () => {
    const parents = parentPages(scale);
    expect(parents.get('Scale: Retro')?.id).toBe('Scale');
    expect(parents.get('Scale: Research (draft)')?.id).toBe('Scale: Research');
    expect(parents.has('Scale')).toBe(false);
    expect(parents.size).toBe(6);
  });

  it('has none for parents that do not count', () => {
    expect(parentPages([page('a', 'elsewhere'), page('b', 'b'), page('c', 'd'), page('d', 'c')]).size).toBe(0);
    expect(parentPages([page('a'), page('b')]).size).toBe(0);
  });
});
