// Merging remote states moves the local clock past them by observing only the latest timestamp, once per call,
// not one per field (84k calls for a 5k-entity workspace). These pin that, and that nothing can read the clock
// before it has moved.
import { describe, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store, type EntityState } from '../shared/store';
import type { Op } from '../shared/types';

/** a timestamp `min` minutes from now, from another device; "now" is read once, so two of them compare by what was asked for */
const start = Date.now();
const ahead = (min: number, counter = 5) => HLC.format(start + min * 60_000, counter, 'remote');

function watched() {
  const store = new Store();
  const clock = new HLC('me');
  const observed: string[] = [];
  store.observer = (t) => {
    observed.push(t);
    clock.observe(t);
  };
  return { store, clock, observed };
}

describe('observing remote timestamps', () => {
  it('observes the latest timestamp of a mergeStates once, wherever it is in the batch', () => {
    const { store, clock, observed } = watched();
    const latest = ahead(30, 7);
    const states: EntityState[] = [];
    for (let i = 0; i < 200; i++) {
      const t = i === 77 ? latest : ahead(i % 20, i % 9);
      states.push({ k: 'block', id: 'b' + i, f: { text: 'x', pageId: 'p', order: 'a' }, c: { text: t, pageId: ahead(0, 1), order: t } });
    }
    store.mergeStates(states, 'remote');
    expect(observed).toEqual([latest]);
    expect(clock.now() > latest).toBe(true);
  });

  it('observes the latest timestamp of remote ops once, and none of local ones', () => {
    const { store, observed } = watched();
    const op = (id: string, t: string): Op => ({ k: 'page', id, f: { title: id }, t });
    const latest = ahead(10, 3);
    store.applyOps([op('a', ahead(1)), op('b', latest), op('c', ahead(10, 2))], 'remote');
    expect(observed).toEqual([latest]);
    store.applyOps([op('d', ahead(20))], 'local');
    expect(observed).toEqual([latest]);
  });

  it('observes even what loses to a newer field already here', () => {
    const { store, clock, observed } = watched();
    const old = ahead(5);
    store.mergeStates([{ k: 'page', id: 'p', f: { title: 'new' }, c: { title: ahead(10) } }], 'load');
    store.mergeStates([{ k: 'page', id: 'p', f: { title: 'old' }, c: { title: old } }], 'remote');
    expect(observed.at(-1)).toBe(old);
    expect(store.pages.get('p')!.title).toBe('new');
    expect(clock.now() > ahead(10)).toBe(true);
  });

  it('moves the clock on a merge outside a batch before a listener writes', () => {
    const { store, clock } = watched();
    let stamped = '';
    store.subscribe(() => {
      stamped ||= clock.now();
    });
    const t = ahead(10);
    store.merge({ k: 'page', id: 'p', f: { title: 'x' }, c: { title: t } }, 'remote');
    expect(stamped > t).toBe(true);
  });

  it('moves the clock on a remote merge inside an outer batch before the batch writes', () => {
    const { store, clock } = watched();
    const t = ahead(10);
    let local = '';
    store.batch(() => {
      store.mergeStates([{ k: 'page', id: 'p', f: { title: 'x' }, c: { title: t } }], 'remote');
      local = clock.now();
    });
    expect(local > t).toBe(true);
  });

  it('moves the clock past what merged before a timestamp that throws, and announces it', () => {
    const { store, clock } = watched();
    let events = 0;
    store.subscribe(() => events++);
    const t = ahead(10);
    expect(() =>
      store.mergeStates([
        { k: 'page', id: 'ok', f: { title: 'y' }, c: { title: t } },
        { k: 'page', id: 'bad', f: { title: 'x' }, c: { title: 5 as unknown as string } },
      ], 'remote'),
    ).toThrow();
    expect(store.pages.has('ok')).toBe(true);
    expect(events).toBe(1);
    expect(clock.now() > t).toBe(true);
  });

  it('announces what merged when the observer throws', () => {
    const store = new Store();
    store.observer = () => {
      throw new Error('observer failed');
    };
    let events = 0;
    store.subscribe(() => events++);
    expect(() => store.mergeStates([{ k: 'page', id: 'p', f: { title: 'x' }, c: { title: ahead(0) } }], 'remote')).toThrow('observer failed');
    expect(store.pages.has('p')).toBe(true);
    expect(events).toBe(1);
  });
});
