import { describe, it, expect } from 'vitest';
import { boardGroups, foldOthers, groupKey, groupPages, shownGroups, sortGroups, toggleFold, type BoardNames } from '../shared/board';
import type { Field, Page } from '../shared/types';

const page = (id: string, props: Record<string, unknown> = {}): Page => ({ id, collectionId: 'c', title: id, props, createdAt: 0, updatedAt: 0 }) as Page;
const names: BoardNames = {
  members: [
    { id: 'u2', name: 'Zoë' },
    { id: 'u1', name: 'ada' },
    { id: 'u3', name: 'Marcus' },
  ],
  title: (id) => ({ p1: 'Viktor Kowalski', p2: 'hugo Bergström', p3: 'Noor Bergström', p4: 'Émile Zola' })[id] ?? 'Untitled',
};
const labels = (f: Field, pages: Page[]) => boardGroups(f, pages, names).map((g) => g.label);

describe('board columns', () => {
  it('keeps a choice property’s option order, with the "No" column last', () => {
    const f: Field = { id: 's', label: 'Status', type: 'choice', choices: [{ id: 'todo', label: 'To do' }, { id: 'doing', label: 'Doing' }, { id: 'done', label: 'Done' }] };
    expect(labels(f, [page('a', { s: 'done' })])).toEqual(['To do', 'Doing', 'Done', 'No Status']);
  });

  it('keeps Checked before Unchecked for a checkbox, and has no "No" column', () => {
    const f: Field = { id: 'x', label: 'Escalated', type: 'checkbox' };
    const groups = boardGroups(f, [page('a')], names);
    expect(groups.map((g) => g.label)).toEqual(['Checked', 'Unchecked']);
    expect(groups.some((g) => g.none)).toBe(false);
  });

  it('sorts linked-page columns by title, ignoring case and accents, whatever order the cards come in', () => {
    const f: Field = { id: 'who', label: 'Assignee', type: 'record' };
    const pages = [page('a', { who: 'p1' }), page('b', { who: 'p3' }), page('c', { who: 'p2' }), page('d', { who: 'p4' }), page('e', { who: 'p1' }), page('f')];
    expect(labels(f, pages)).toEqual(['Émile Zola', 'hugo Bergström', 'Noor Bergström', 'Viktor Kowalski', 'No Assignee']);
    expect(labels(f, [...pages].reverse())).toEqual(labels(f, pages));
  });

  it('sorts text columns the way a person reads them: Q2 before Q10', () => {
    const f: Field = { id: 'q', label: 'Quarter', type: 'text' };
    expect(labels(f, [page('a', { q: 'Q10' }), page('b', { q: 'q2' }), page('c', { q: 'Q1' })])).toEqual(['Q1', 'q2', 'Q10', 'No Quarter']);
  });

  it('sorts number columns by value', () => {
    const f: Field = { id: 'n', label: 'Estimate', type: 'number' };
    expect(labels(f, [page('a', { n: 10 }), page('b', { n: 1.5 }), page('c', { n: 1.25 }), page('d', { n: -2 })])).toEqual(['-2', '1.25', '1.5', '10', 'No Estimate']);
  });

  it('sorts people by name, with Unassigned last', () => {
    const f: Field = { id: 'o', label: 'Owner', type: 'user' };
    expect(labels(f, [])).toEqual(['ada', 'Marcus', 'Zoë', 'Unassigned']);
  });

  it('makes a value column only where a card sits: a second tag is not a column of its own', () => {
    const f: Field = { id: 't', label: 'Labels', type: 'tag', many: true };
    const pages = [page('a', { t: ['bug', 'billing'] }), page('b', { t: ['api'] }), page('c', { t: [] })];
    const groups = boardGroups(f, pages, names);
    expect(groups.map((g) => g.label)).toEqual(['api', 'bug', 'No Labels']);
    const by = groupPages(groups, f, pages);
    expect(groups.map((g) => by.get(g.id)!.map((p) => p.id))).toEqual([['b'], ['a'], ['c']]);
  });

  it('sorts stably when two columns have the same name', () => {
    expect(sortGroups([{ id: 'b', label: 'Same' }, { id: 'a', label: 'same' }]).map((g) => g.id)).toEqual(['a', 'b']);
  });
});

describe('board cards', () => {
  const f: Field = { id: 's', label: 'Status', type: 'choice', choices: [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }] };

  it('puts each card in its column, in the order given', () => {
    const pages = [page('a', { s: 'done' }), page('b', { s: 'todo' }), page('c'), page('d', { s: 'done' })];
    const by = groupPages(boardGroups(f, pages, names), f, pages);
    expect(by.get('todo')!.map((p) => p.id)).toEqual(['b']);
    expect(by.get('done')!.map((p) => p.id)).toEqual(['a', 'd']);
    expect(by.get('')!.map((p) => p.id)).toEqual(['c']);
  });

  it('keeps a card whose option was deleted, in the "No" column', () => {
    const pages = [page('a', { s: 'gone' })];
    expect(groupPages(boardGroups(f, pages, names), f, pages).get('')!.map((p) => p.id)).toEqual(['a']);
  });

  it('reads a checkbox as checked or not, and the first of several values', () => {
    expect(groupKey({ id: 'x', label: 'X', type: 'checkbox' }, page('a', { x: true }))).toBe('true');
    expect(groupKey({ id: 'x', label: 'X', type: 'checkbox' }, page('a', { x: false }))).toBe('');
    expect(groupKey({ id: 't', label: 'T', type: 'tag' }, page('a', { t: ['one', 'two'] }))).toBe('one');
    expect(groupKey({ id: 't', label: 'T', type: 'tag' }, page('a'))).toBe('');
  });
});

describe('the "No <property>" column', () => {
  const f: Field = { id: 's', label: 'Status', type: 'choice', choices: [{ id: 'todo', label: 'To do' }, { id: 'done', label: 'Done' }] };
  const shown = (pages: Page[], dragging: boolean, field: Field = f) => {
    const groups = boardGroups(field, pages, names);
    const by = groupPages(groups, field, pages);
    return shownGroups(groups, (id) => by.get(id)?.length ?? 0, dragging).map((g) => g.label);
  };

  it('is hidden while it has no cards; empty option columns stay', () => {
    expect(shown([page('a', { s: 'todo' })], false)).toEqual(['To do', 'Done']);
  });

  it('shows while a card is dragged, so the property can be cleared by dropping there', () => {
    expect(shown([page('a', { s: 'todo' })], true)).toEqual(['To do', 'Done', 'No Status']);
  });

  it('shows while it has cards', () => {
    expect(shown([page('a', { s: 'todo' }), page('b')], false)).toEqual(['To do', 'Done', 'No Status']);
  });

  it('shows when it would otherwise leave the board with no column at all', () => {
    expect(shown([], false, { id: 'who', label: 'Assignee', type: 'record' })).toEqual(['No Assignee']);
  });

  it('leaves a checkbox’s Unchecked column alone', () => {
    expect(shown([page('a', { x: true })], false, { id: 'x', label: 'Escalated', type: 'checkbox' })).toEqual(['Checked', 'Unchecked']);
  });
});

describe('folding columns', () => {
  const groups = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }, { id: '', label: 'No X', none: true }];

  it('folds an open column and opens a folded one', () => {
    expect(toggleFold([], 'a')).toEqual(['a']);
    expect(toggleFold(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleFold(['a'], '')).toEqual(['a', '']);
  });

  it('folds every column but one', () => {
    expect(foldOthers(groups, 'b')).toEqual(['a', '']);
  });
});
