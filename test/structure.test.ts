import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { applyFolds, canNestUnder, duplicatePage, foldChanges, foldTo, moveToPage, titleFromText, turnIntoPage, unfoldTo } from '../shared/structure';
import { groupVersions, timeline, VERSION_GAP, type LoggedOp } from '../shared/history';
import type { Op } from '../shared/types';

function mk() {
  const store = new Store();
  const log: Op[] = [];
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, (ops) => log.push(...ops), () => [{ id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }]);
  const c = ws.createCollection({ name: 'Notes' });
  return { store, ws, c, log };
}

/** a page's outline as indented text, `▸` on folded lines with children */
const draw = (store: Store, pageId: string, rootId: string | null = null) => store.flatten(pageId, rootId).map((r) => '  '.repeat(r.depth) + (r.block.collapsed ? '▸ ' : '') + r.block.text);
const visible = (store: Store, pageId: string) => store.flatten(pageId, null, { skipCollapsed: true }).length;

const OUTLINE = `- A
  - A1
    - A1a
      - A1a-i
  - A2
- B
  - B1
- C`;

describe('fold to a level', () => {
  it('shows only the top level, then two levels, then everything, one undo step each', () => {
    const { store, ws, c } = mk();
    const p = ws.createPage({ collectionId: c.id, title: 'Long' });
    ws.insertMarkdown(p.id, OUTLINE);
    expect(visible(store, p.id)).toBe(8);

    foldTo(ws, p.id, null, 1);
    expect(visible(store, p.id)).toBe(3);
    expect(draw(store, p.id)).toEqual(['▸ A', '  A1', '    A1a', '      A1a-i', '  A2', '▸ B', '  B1', 'C']);

    foldTo(ws, p.id, null, 2);
    expect(visible(store, p.id)).toBe(6);
    expect(draw(store, p.id)).toEqual(['A', '  ▸ A1', '    A1a', '      A1a-i', '  A2', 'B', '  B1', 'C']);

    foldTo(ws, p.id, null, 'none');
    expect(visible(store, p.id)).toBe(8);

    // three folds, three steps back
    ws.undo();
    expect(visible(store, p.id)).toBe(6);
    ws.undo();
    expect(visible(store, p.id)).toBe(3);
    ws.undo();
    expect(visible(store, p.id)).toBe(8);
  });

  it('collapse all folds every line with children, and leaves lines without them alone', () => {
    const { store, ws, c } = mk();
    const p = ws.createPage({ collectionId: c.id, title: 'Long' });
    ws.insertMarkdown(p.id, OUTLINE);
    foldTo(ws, p.id, null, 'all');
    expect(draw(store, p.id)).toEqual(['▸ A', '  ▸ A1', '    ▸ A1a', '      A1a-i', '  A2', '▸ B', '  B1', 'C']);
    // nothing left to change writes nothing
    expect(foldChanges(store, p.id, null, 'all')).toEqual([]);
    expect(applyFolds(ws, [])).toBe(0);
  });

  it('counts levels from a zoomed-in line, and opens that line if it was folded', () => {
    const { store, ws, c } = mk();
    const p = ws.createPage({ collectionId: c.id, title: 'Long' });
    ws.insertMarkdown(p.id, OUTLINE);
    const a = store.childrenOf(p.id, null)[0];
    ws.updateBlock(a.id, { collapsed: true });
    foldTo(ws, p.id, a.id, 1);
    expect(store.block(a.id)!.collapsed).toBeFalsy();
    expect(draw(store, p.id, a.id)).toEqual(['▸ A1', '  A1a', '    A1a-i', 'A2']);
    // B, outside the zoom, is untouched
    expect(store.childrenOf(p.id, null)[1].collapsed).toBeFalsy();
  });

  it('leaves no version in page history and no modified time on the lines', () => {
    const { store, ws, c, log } = mk();
    const p = ws.createPage({ collectionId: c.id, title: 'Long' });
    ws.insertMarkdown(p.id, OUTLINE);
    // logged the way the Durable Object logs ops, the fold well after the writing
    const at = Date.UTC(2026, 10, 13, 9);
    const rows = (): LoggedOp[] => log.map((op, i) => ({ kind: op.k, id: op.id, fields: JSON.stringify(op.f), t: op.t, actor: op.a ?? 'u1', at: at + (i >= written ? VERSION_GAP * 2 : 0) }));
    const written = log.length;
    const before = timeline(p.id, groupVersions(rows())).length;
    const stamp = store.childrenOf(p.id, null)[0].updatedAt;
    foldTo(ws, p.id, null, 1);
    expect(log.length).toBeGreaterThan(written);
    expect(timeline(p.id, groupVersions(rows())).length).toBe(before);
    expect(store.childrenOf(p.id, null)[0].updatedAt).toBe(stamp);
  });

  it('unfolds the lines above one so it can be shown', () => {
    const { store, ws, c } = mk();
    const p = ws.createPage({ collectionId: c.id, title: 'Long' });
    ws.insertMarkdown(p.id, OUTLINE);
    foldTo(ws, p.id, null, 'all');
    const deep = store.blocksOfPage(p.id).find((b) => b.text === 'A1a-i')!;
    unfoldTo(ws, deep.id);
    expect(draw(store, p.id)).toEqual(['A', '  A1', '    A1a', '      A1a-i', '  A2', '▸ B', '  B1', 'C']);
  });
});

describe('move lines to another page', () => {
  it('keeps their order, their depth under them, their ids and the references to them', () => {
    const { store, ws, c } = mk();
    const from = ws.createPage({ collectionId: c.id, title: 'From' });
    const to = ws.createPage({ collectionId: c.id, title: 'To' });
    ws.insertMarkdown(from.id, `- keep\n- one\n  - one.a\n    - one.a.i\n- two\n  - two.a\n- stays`);
    ws.insertMarkdown(to.id, `- already here`);
    const [, one, two] = store.childrenOf(from.id, null);
    const deep = store.blocksOfPage(from.id).find((b) => b.text === 'one.a.i')!;
    const elsewhere = ws.createPage({ collectionId: c.id, title: 'Elsewhere' });
    ws.createBlock({ pageId: elsewhere.id }, { text: `see ((${deep.id}))` });
    const refs = store.linkingBlocks({ blockId: deep.id }).length;

    // selected out of order, and with a child that's implied by its parent
    moveToPage(ws, [two.id, store.childrenOf(from.id, one.id)[0].id, one.id], to.id);

    expect(draw(store, to.id)).toEqual(['already here', 'one', '  one.a', '    one.a.i', 'two', '  two.a']);
    expect(draw(store, from.id)).toEqual(['keep', 'stays']);
    expect(store.block(deep.id)!.pageId).toBe(to.id);
    expect(store.linkingBlocks({ blockId: deep.id }).length).toBe(refs);
    expect(store.blocksOfPage(to.id).every((b) => b.pageId === to.id)).toBe(true);
  });

  it('is one step to undo', () => {
    const { store, ws, c } = mk();
    const from = ws.createPage({ collectionId: c.id, title: 'From' });
    const to = ws.createPage({ collectionId: c.id, title: 'To' });
    ws.insertMarkdown(from.id, `- one\n  - one.a\n- two`);
    const ids = store.childrenOf(from.id, null).map((b) => b.id);
    moveToPage(ws, ids, to.id);
    expect(draw(store, from.id)).toEqual([]);
    ws.undo();
    expect(draw(store, from.id)).toEqual(['one', '  one.a', 'two']);
    expect(draw(store, to.id)).toEqual([]);
  });
});

describe('turn a line into a page', () => {
  it('makes a sub-page titled by the line, with its children as the body, and links it in its place', () => {
    const { store, ws, c } = mk();
    const host = ws.createPage({ collectionId: c.id, title: 'Handbook' });
    ws.insertMarkdown(host.id, `- intro\n- ## **Onboarding** for [[Ada]]\n  - day one\n    - laptop\n  - day two\n- outro`);
    const line = store.childrenOf(host.id, null)[1];
    const kid = store.childrenOf(host.id, line.id)[0];
    const p = turnIntoPage(ws, line.id)!;
    expect(p.title).toBe('Onboarding for Ada');
    expect(p.parentId).toBe(host.id);
    expect(p.collectionId).toBe(c.id);
    expect(draw(store, p.id)).toEqual(['day one', '  laptop', 'day two']);
    expect(store.block(kid.id)!.pageId).toBe(p.id);
    expect(draw(store, host.id)).toEqual(['intro', '[[Onboarding for Ada]]', 'outro']);
    expect(store.block(line.id)!.type).toBe('heading');
    ws.undo();
    expect(store.page(p.id)).toBeUndefined();
    expect(draw(store, host.id)).toEqual(['intro', '## **Onboarding** for [[Ada]]', '  day one', '    laptop', '  day two', 'outro'].map((t) => t.replace('## ', '')));
  });

  it('takes a free title when one is in use, and refuses an empty line', () => {
    const { store, ws, c } = mk();
    ws.createPage({ collectionId: c.id, title: 'Plans' });
    const host = ws.createPage({ collectionId: c.id, title: 'Host' });
    const b = ws.createBlock({ pageId: host.id }, { text: 'Plans' });
    const e = ws.createBlock({ pageId: host.id }, { text: '  ' });
    expect(turnIntoPage(ws, b.id)!.title).toBe('Plans (2)');
    expect(store.block(b.id)!.text).toBe('[[Plans (2)]]');
    expect(turnIntoPage(ws, e.id)).toBeNull();
    expect(titleFromText('Call `x[0]` re #billing')).toBe('Call x0 re #billing');
  });

  it('from a journal day, makes a top-level page in the default collection', () => {
    const { store, ws, c } = mk();
    const day = ws.journal('2026-11-13', 'u1');
    const b = ws.createBlock({ pageId: day.id }, { text: 'Offsite ideas' });
    const p = turnIntoPage(ws, b.id)!;
    expect(p.parentId).toBeNull();
    expect(p.collectionId).toBe(c.id);
    expect(store.page(p.id)!.journalDate).toBeFalsy();
  });
});

describe('sub-pages', () => {
  it('a page can’t go under itself or one of its own sub-pages', () => {
    const { store, ws, c } = mk();
    const a = ws.createPage({ collectionId: c.id, title: 'A' });
    const b = ws.createPage({ collectionId: c.id, title: 'B', parentId: a.id });
    const cc = ws.createPage({ collectionId: c.id, title: 'C', parentId: b.id });
    const d = ws.createPage({ collectionId: c.id, title: 'D' });
    expect(canNestUnder(store, a.id, cc.id)).toBe(false);
    expect(canNestUnder(store, a.id, a.id)).toBe(false);
    expect(canNestUnder(store, cc.id, a.id)).toBe(true);
    expect(canNestUnder(store, a.id, d.id)).toBe(true);
    expect(canNestUnder(store, a.id, null)).toBe(true);
    expect(() => ws.updatePage(a.id, { parentId: cc.id })).toThrow(/sub-page/);
    expect(store.page(a.id)!.parentId).toBeNull();
    ws.updatePage(a.id, { parentId: d.id });
    expect(store.page(a.id)!.parentId).toBe(d.id);
    ws.updatePage(a.id, { parentId: null });
    expect(store.page(a.id)!.parentId).toBeNull();
  });

  it('duplicates a page with its lines and properties, and its sub-pages when asked', () => {
    const { store, ws, c } = mk();
    const a = ws.createPage({ collectionId: c.id, title: 'A', icon: 'ti-star' });
    ws.updatePage(a.id, { props: { f1: 'x' } });
    ws.insertMarkdown(a.id, `- one\n  - one.a\n- [ ] task`);
    store.childrenOf(a.id, null).forEach((b, i) => i === 0 && ws.updateBlock(b.id, { collapsed: true }));
    const sub = ws.createPage({ collectionId: c.id, title: 'A: notes', parentId: a.id });
    ws.createBlock({ pageId: sub.id }, { text: 'note' });

    const lone = duplicatePage(ws, a.id);
    expect(lone.title).toBe('A (copy)');
    expect(lone.icon).toBe('ti-star');
    expect(store.page(lone.id)!.props).toEqual({ f1: 'x' });
    expect(draw(store, lone.id)).toEqual(['▸ one', '  one.a', 'task']);
    expect(store.childrenOf(lone.id, null)[1].status).toBe('todo');
    expect(store.livePages().filter((p) => p.parentId === lone.id)).toEqual([]);
    // new lines, not the same ones
    expect(store.childrenOf(lone.id, null)[0].id).not.toBe(store.childrenOf(a.id, null)[0].id);

    const deep = duplicatePage(ws, a.id, { subPages: true });
    expect(deep.title).toBe('A (copy) (2)');
    const subs = store.livePages().filter((p) => p.parentId === deep.id);
    expect(subs.map((p) => p.title)).toEqual(['A: notes (copy)']);
    expect(draw(store, subs[0].id)).toEqual(['note']);
    ws.undo();
    expect(store.page(deep.id)).toBeUndefined();
    expect(store.page(subs[0].id)).toBeUndefined();
  });
});

describe('unfolding in a zoom', () => {
  it('opens only the zoomed-into line and those under it', () => {
    const { store, ws, c } = mk();
    const p = ws.createPage({ collectionId: c.id, title: 'Long' });
    ws.insertMarkdown(p.id, OUTLINE);
    foldTo(ws, p.id, null, 'all');
    const a1 = store.blocksOfPage(p.id).find((b) => b.text === 'A1')!;
    const deep = store.blocksOfPage(p.id).find((b) => b.text === 'A1a-i')!;
    unfoldTo(ws, deep.id, a1.id);
    expect(draw(store, p.id)).toEqual(['▸ A', '  A1', '    A1a', '      A1a-i', '  A2', '▸ B', '  B1', 'C']);
  });
});

describe('a toast’s Undo reverses its own change only', () => {
  it('puts moved lines back after other edits, and keeps those edits', () => {
    const { store, ws, c } = mk();
    const from = ws.createPage({ collectionId: c.id, title: 'From' });
    const to = ws.createPage({ collectionId: c.id, title: 'To' });
    ws.insertMarkdown(from.id, `- one\n  - one.a\n- two\n- three`);
    const [one, two, three] = store.childrenOf(from.id, null);
    const { change } = ws.record(() => moveToPage(ws, [one.id, two.id], to.id));
    // afterwards: an edit elsewhere, and an edit to a moved line
    ws.updateBlock(three.id, { text: 'three!' });
    ws.updateBlock(store.childrenOf(to.id, one.id)[0].id, { text: 'one.a!' });
    expect(ws.revert(change!)).toBeGreaterThan(0);
    expect(draw(store, from.id)).toEqual(['one', '  one.a!', 'two', 'three!']);
    expect(draw(store, to.id)).toEqual([]);
    // the move left the undo stack: ⌘Z now takes back the last edit, not the move
    ws.undo();
    expect(draw(store, from.id)).toEqual(['one', '  one.a', 'two', 'three!']);
  });

  it('leaves alone what has been changed since, and does nothing after ⌘Z took it back', () => {
    const { store, ws, c } = mk();
    const a = ws.createPage({ collectionId: c.id, title: 'A' });
    const b = ws.createPage({ collectionId: c.id, title: 'B' });
    const z = ws.createPage({ collectionId: c.id, title: 'Z' });
    ws.insertMarkdown(a.id, `- one\n- two`);
    const [one, two] = store.childrenOf(a.id, null);
    const { change } = ws.record(() => moveToPage(ws, [one.id, two.id], b.id));
    // "one" moved on again by hand: it stays where it was put
    ws.moveBlock(one.id, { pageId: z.id, parentId: null });
    ws.revert(change!);
    expect(draw(store, a.id)).toEqual(['two']);
    expect(draw(store, z.id)).toEqual(['one']);

    const { change: again } = ws.record(() => moveToPage(ws, [two.id], b.id));
    ws.undo();
    expect(draw(store, a.id)).toEqual(['two']);
    expect(ws.revert(again!)).toBe(0);
    expect(draw(store, a.id)).toEqual(['two']);
  });

  it('takes back a page made from a line, keeping a title typed into it since', () => {
    const { store, ws, c } = mk();
    const host = ws.createPage({ collectionId: c.id, title: 'Host' });
    ws.insertMarkdown(host.id, `- Plans\n  - first`);
    const line = store.childrenOf(host.id, null)[0];
    const { result: p, change } = ws.record(() => turnIntoPage(ws, line.id));
    ws.createBlock({ pageId: host.id }, { text: 'later' });
    ws.revert(change!);
    expect(store.page(p!.id)).toBeUndefined();
    expect(draw(store, host.id)).toEqual(['Plans', '  first', 'later']);
  });
});
