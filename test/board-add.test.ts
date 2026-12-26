import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Field, View } from '../shared/types';
import { addCard, besideComposer, columnValue, placeInOrder } from '../src/ui/views/boardAdd';

/** a column as a board in custom order shows it: listed pages by their place in the order, then the rest, newest first */
function shown(order: string[] | undefined, column: { id: string; createdAt: number }[]): string[] {
  const at = new Map((order ?? []).map((id, i) => [id, i]));
  return [...column].sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9) || b.createdAt - a.createdAt).map((p) => p.id);
}
const cards = (...ids: string[]) => ids.map((id, i) => ({ id, createdAt: 100 - i })); // as shown when nothing is listed: newest first

describe('a new card’s place in a custom order', () => {
  it('goes before the column’s first card, leaving other columns alone', () => {
    const order = ['x1', 'a', 'x2', 'b', 'x3'];
    const next = placeInOrder(order, ['a', 'b'], 'new', 'top');
    expect(next).toEqual(['x1', 'new', 'a', 'x2', 'b', 'x3']);
    expect(shown(next, [...cards('a', 'b'), { id: 'new', createdAt: 999 }])).toEqual(['new', 'a', 'b']);
  });

  it('goes after the column’s last card, not to the end of the whole order', () => {
    const order = ['x1', 'a', 'x2', 'b', 'x3'];
    expect(placeInOrder(order, ['a', 'b'], 'new', 'bottom')).toEqual(['x1', 'a', 'x2', 'b', 'new', 'x3']);
  });

  it('ends a column whose cards the order doesn’t list yet', () => {
    // nothing listed: the view shows newest first, and a new page would otherwise land on top
    const column = cards('c', 'b', 'a');
    const next = placeInOrder(undefined, column.map((p) => p.id), 'new', 'bottom');
    expect(next).toEqual(['c', 'b', 'a', 'new']);
    expect(shown(next, [...column, { id: 'new', createdAt: 999 }])).toEqual(['c', 'b', 'a', 'new']);
  });

  it('ends a column that is partly listed', () => {
    const column = [{ id: 'a', createdAt: 1 }, { id: 'u2', createdAt: 9 }, { id: 'u1', createdAt: 5 }];
    const order = ['x', 'a'];
    expect(shown(order, column)).toEqual(['a', 'u2', 'u1']);
    const next = placeInOrder(order, ['a', 'u2', 'u1'], 'new', 'bottom');
    expect(next).toEqual(['x', 'a', 'u2', 'u1', 'new']);
    expect(shown(next, [...column, { id: 'new', createdAt: 999 }])).toEqual(['a', 'u2', 'u1', 'new']);
  });

  it('starts a column whose cards the order doesn’t list', () => {
    const column = cards('b', 'a');
    const next = placeInOrder(['x'], ['b', 'a'], 'new', 'top');
    expect(next).toEqual(['x', 'new']);
    // even when the new page is not the newest (an undo redone, a clock behind)
    expect(shown(next, [...column, { id: 'new', createdAt: 0 }])).toEqual(['new', 'b', 'a']);
  });

  it('handles an empty column and a page already in the order', () => {
    expect(placeInOrder(undefined, [], 'new', 'top')).toEqual(['new']);
    expect(placeInOrder(['x'], [], 'new', 'bottom')).toEqual(['x', 'new']);
    expect(placeInOrder(['new', 'a', 'b'], ['new', 'a', 'b'], 'new', 'bottom')).toEqual(['a', 'b', 'new']);
  });

  it('keeps typed order at the bottom and puts the newest first at the top, card after card', () => {
    let order: string[] | undefined;
    let column = ['a', 'b'];
    for (const id of ['n1', 'n2', 'n3']) {
      order = placeInOrder(order, column, id, 'bottom');
      column = [...column, id];
    }
    expect(order).toEqual(['a', 'b', 'n1', 'n2', 'n3']);
    for (const id of ['t1', 't2']) {
      order = placeInOrder(order, column, id, 'top');
      column = [id, ...column];
    }
    expect(order).toEqual(['t2', 't1', 'a', 'b', 'n1', 'n2', 'n3']);
  });
});

describe('the value a column gives its cards', () => {
  it('is the column’s own, true or false for a checkbox, and nothing for “No …”', () => {
    expect(columnValue('choice', 'doing')).toBe('doing');
    expect(columnValue('choice', '')).toBe(null);
    expect(columnValue('checkbox', 'true')).toBe(true);
    expect(columnValue('checkbox', '')).toBe(false);
  });
});

describe('cards beside the composer', () => {
  const c = (...ids: string[]) => ids.map((id) => ({ id }));
  it('stay under a composer at the top, newest first, wherever the sort has them', () => {
    expect(besideComposer(c('a', 'n1', 'b', 'n2'), c('n1', 'n2'), 'top').map((p) => p.id)).toEqual(['n2', 'n1', 'a', 'b']);
  });
  it('stay above a composer at the bottom, in the order typed, even when a filter hides them', () => {
    expect(besideComposer(c('n2', 'a', 'b'), c('n1', 'n2'), 'bottom').map((p) => p.id)).toEqual(['a', 'b', 'n1', 'n2']);
  });
  it('leaves the column as it is when nothing was added', () => {
    const column = c('a', 'b');
    expect(besideComposer(column, [], 'top')).toBe(column);
  });
});

describe('adding a card to a board column', () => {
  function mk(template?: { props?: Record<string, unknown>; icon?: string }) {
    const store = new Store();
    const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => [{ id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }]);
    const c = ws.createCollection({
      name: 'Projects',
      fields: [
        { id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'idea', label: 'Idea' }, { id: 'done', label: 'Done' }] },
        { id: 'flag', label: 'Flagged', type: 'checkbox' },
        { id: 'effort', label: 'Effort', type: 'number' },
      ],
      views: [
        { id: 'custom', label: 'Board', type: 'board', groupFieldId: 'status', sortFieldId: 'custom' },
        { id: 'sorted', label: 'By title', type: 'board', groupFieldId: 'status', sortFieldId: 'title', sortDir: 'asc' },
      ],
      template,
    });
    const field = (id: string) => store.collection(c.id)!.fields.find((f) => f.id === id) as Field;
    const view = (id: string) => store.collection(c.id)!.views.find((v) => v.id === id) as View;
    const add = (o: { view?: string; field?: string; columnId: string; column?: string[]; title: string; at?: 'top' | 'bottom' }) =>
      addCard(ws, { collectionId: c.id, view: view(o.view ?? 'custom'), field: field(o.field ?? 'status'), columnId: o.columnId, column: o.column ?? [], title: o.title, at: o.at ?? 'bottom' });
    return { store, ws, c, view, add };
  }

  it('gives the page the column’s value and its place in a custom order, as one step to undo', () => {
    const { store, ws, view, add } = mk();
    const a = add({ columnId: 'idea', title: 'A' });
    const b = add({ columnId: 'idea', column: [a.id], title: 'B' });
    const top = add({ columnId: 'idea', column: [a.id, b.id], title: 'Top', at: 'top' });
    expect(store.page(b.id)?.props.status).toBe('idea');
    expect(view('custom').customOrder).toEqual([top.id, a.id, b.id]);
    // each card is its own step, however quickly they were typed
    expect(ws.undo()).toBe(true);
    expect(store.page(top.id)).toBeUndefined();
    expect(store.page(b.id)).toBeDefined();
    expect(view('custom').customOrder).toEqual([a.id, b.id]);
    ws.undo();
    expect(store.page(b.id)).toBeUndefined();
    expect(view('custom').customOrder).toEqual([a.id]);
    ws.redo();
    expect(store.page(b.id)?.title).toBe('B');
    expect(view('custom').customOrder).toEqual([a.id, b.id]);
  });

  it('leaves a view that isn’t in custom order as it is', () => {
    const { view, add } = mk();
    const before = view('sorted');
    add({ view: 'sorted', columnId: 'done', title: 'A' });
    expect(view('sorted')).toEqual(before);
    expect(view('custom').customOrder).toBeUndefined();
  });

  it('keeps what the template gives, except a value that would move the card to another column', () => {
    const { store, add } = mk({ props: { status: 'idea', flag: true, effort: 3 }, icon: 'ti-bulb' });
    const none = add({ columnId: '', title: 'No status' });
    expect(store.page(none.id)?.props).toEqual({ flag: true, effort: 3 });
    expect(none.icon).toBe('ti-bulb');
    const done = add({ columnId: 'done', title: 'Done' });
    expect(store.page(done.id)?.props).toEqual({ status: 'done', flag: true, effort: 3 });
    const unchecked = add({ field: 'flag', columnId: '', title: 'Unchecked' });
    expect(store.page(unchecked.id)?.props.flag).toBe(false);
    const checked = add({ field: 'flag', columnId: 'true', title: 'Checked' });
    expect(store.page(checked.id)?.props.flag).toBe(true);
  });

  it('adds nothing for a read-only member', () => {
    const { store, ws, c, add } = mk();
    ws.readOnly = true;
    expect(() => add({ columnId: 'idea', title: 'A' })).toThrow();
    expect(store.pagesIn(c.id)).toEqual([]);
  });
});
