import { describe, it, expect, vi, afterEach } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Member } from '../shared/types';
import { checkQuery, filterPages, runQuery, splitSorts, parseQuery } from '../shared/query';
import { stableOrder } from '../src/ui/stableOrder';

const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];

function setup() {
  vi.useFakeTimers({ toFake: ['Date'] });
  let t = Date.UTC(2026, 10, 1);
  const tick = () => vi.setSystemTime((t += 60_000));
  tick();
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  const notes = ws.createCollection({ name: 'Notes' });
  const projects = ws.createCollection({
    name: 'Projects',
    fields: [
      { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'idea', label: 'Idea' }, { id: 'ip', label: 'In progress' }, { id: 'done', label: 'Done' }] },
      { id: 'prio', label: 'Priority', type: 'number' },
    ],
  });
  const page = ws.createPage({ collectionId: notes.id, title: 'Tasks' });
  const line = (text: string) => {
    tick();
    return ws.createBlock({ pageId: page.id }, { type: 'task', status: 'todo', text });
  };
  const ctx = { store, members, me: 'u1', now: new Date(Date.UTC(2026, 10, 1)) };
  const q = (src: string, mode?: 'search') => runQuery(src, ctx, { mode });
  const texts = (src: string) => q(src).blocks.map((b) => b.text);
  return { ws, store, notes, projects, page, line, tick, ctx, q, texts };
}

afterEach(() => vi.useRealTimers());

describe('@sort', () => {
  it('orders lines by due date, soonest first, undated last', () => {
    const { line, texts } = setup();
    line('late @2026-12-01');
    line('none');
    line('soon @2026-11-05');
    line('mid @2026-11-20');
    expect(texts('@todo @sort=due')).toEqual(['soon @2026-11-05', 'mid @2026-11-20', 'late @2026-12-01', 'none']);
    // the other way round keeps the undated last
    expect(texts('@todo @sort=due:desc')).toEqual(['late @2026-12-01', 'mid @2026-11-20', 'soon @2026-11-05', 'none']);
    expect(texts('@todo @sort=-due')).toEqual(texts('@todo @sort=due:desc'));
  });

  it('orders by when lines were made, newest first, and by text A to Z', () => {
    const { line, texts } = setup();
    line('banana');
    line('apple');
    line('cherry');
    expect(texts('@todo @sort=created')).toEqual(['cherry', 'apple', 'banana']);
    expect(texts('@todo @sort=created:asc')).toEqual(['banana', 'apple', 'cherry']);
    expect(texts('@todo @sort=text')).toEqual(['apple', 'banana', 'cherry']);
  });

  it('says it sorted, and matches nothing by itself', () => {
    const { line, q } = setup();
    line('one');
    expect(q('@todo').sorted).toBe(false);
    expect(q('@todo @sort=due').sorted).toBe(true);
    expect(q('@todo @sort=due').total).toBe(1);
    expect(q('@sort=due').blocks).toEqual([]);
  });

  it("doesn't count as a filter, so plain words still find pages", () => {
    const { ws, notes, q } = setup();
    ws.createPage({ collectionId: notes.id, title: 'Kickoff notes' });
    expect(q('kickoff @sort=title', 'search').pageTotal).toBe(1);
  });

  it('orders pages by a property: choices in their options’ order, numbers by size, empty last', () => {
    const { ws, projects, tick, q } = setup();
    const mk = (title: string, props: Record<string, unknown>) => (tick(), ws.createPage({ collectionId: projects.id, title, props }));
    mk('B', { status: 'done', prio: 2 });
    mk('A', { status: 'idea', prio: 10 });
    mk('C', { status: 'ip' });
    mk('D', {});
    const titles = (src: string) => q(src).pages.map((p) => p.title);
    expect(titles('@Projects @page @sort=Status')).toEqual(['A', 'C', 'B', 'D']);
    // pages without a value keep the order they had before (newest first)
    expect(titles('@Projects @page @sort=Projects.Priority')).toEqual(['B', 'A', 'D', 'C']);
    expect(titles('@Projects @page @sort=Priority:desc')).toEqual(['A', 'B', 'D', 'C']);
    expect(titles('@Projects @page @sort=title:desc')).toEqual(['D', 'C', 'B', 'A']);
  });

  it('breaks ties with the next @sort', () => {
    const { ws, projects, tick, q } = setup();
    const mk = (title: string, props: Record<string, unknown>) => (tick(), ws.createPage({ collectionId: projects.id, title, props }));
    mk('Y', { status: 'idea' });
    mk('X', { status: 'idea' });
    mk('Z', { status: 'done' });
    expect(q('@Projects @page @sort=Status @sort=title').pages.map((p) => p.title)).toEqual(['X', 'Y', 'Z']);
  });

  it('takes a quoted property with a direction after it', () => {
    const { ws, ctx } = setup();
    ws.createCollection({ name: 'Books', fields: [{ id: 'r', label: 'Read on', type: 'datetime' }] });
    expect(checkQuery('@page @sort="Read on":desc', ctx)).toBeNull();
    expect(checkQuery('@page @sort="Read on:desc"', ctx)).toBeNull();
  });

  it('explains what is wrong, with a fix', () => {
    const { ctx } = setup();
    const p = checkQuery('@todo @sort=modifed', ctx)!;
    expect(p.problem).toBe(`Can't sort by "modifed".`);
    expect(p.fix?.insert).toBe('modified');
    expect(checkQuery('@todo @sort', ctx)?.fix?.label).toBe('@sort=due');
    expect(checkQuery('@todo @sort=Projects.Statsu', ctx)?.fix?.label).toBe('Status');
    expect(checkQuery('@todo OR @due @sort=due', ctx)?.problem).toMatch(/whole query/);
    expect(checkQuery('(@todo OR @due) @sort=due', ctx)).toBeNull();
    expect(checkQuery('@todo @sort=Status', ctx)).toBeNull();
    // a near miss of the keyword itself
    expect(checkQuery('@todo @srot=due', ctx)?.fix?.insert).toBe('sort');
  });

  it('is set aside in a view’s filter, which has its own order', () => {
    const { ws, projects, store, ctx } = setup();
    ws.createPage({ collectionId: projects.id, title: 'A', props: { status: 'idea' } });
    ws.createPage({ collectionId: projects.id, title: 'B', props: { status: 'done' } });
    const r = filterPages('@Projects.Status=Idea @sort=title', store.pagesIn(projects.id), ctx);
    expect(r.error).toBeUndefined();
    expect(r.pages.map((p) => p.title)).toEqual(['A']);
  });

  it('comes out of the top level only', () => {
    expect(splitSorts(parseQuery('@todo @sort=due')).ast).toEqual(parseQuery('@todo'));
    expect(splitSorts(parseQuery('@sort=due')).ast).toBeNull();
    expect(splitSorts(parseQuery('@todo OR @sort=due')).sorts).toEqual([]);
  });
});

describe('stableOrder, sorted', () => {
  const keep = () => false;
  it('puts a new match where the sort puts it, and leaves the rest where they are', () => {
    expect(stableOrder(['a', 'c'], ['a', 'b', 'c'], keep, true)).toEqual(['a', 'b', 'c']);
    expect(stableOrder(['a', 'c'], ['n', 'a', 'c'], keep, true)).toEqual(['n', 'a', 'c']);
    expect(stableOrder(['a', 'c'], ['a', 'c', 'z'], keep, true)).toEqual(['a', 'c', 'z']);
    // a shown line whose key changed holds still
    expect(stableOrder(['a', 'b', 'c'], ['b', 'c', 'a'], keep, true)).toEqual(['a', 'b', 'c']);
  });
  it('keeps a line that stopped matching, as unsorted lists do', () => {
    expect(stableOrder(['a', 'b'], ['a'], (id) => id === 'b', true)).toEqual(['a', 'b']);
    expect(stableOrder(['a', 'b'], ['a'], keep, true)).toEqual(['a']);
  });
  it('leaves unsorted lists as they were: new matches first', () => {
    expect(stableOrder(['a', 'c'], ['a', 'b', 'c'], keep)).toEqual(['b', 'a', 'c']);
  });
});
