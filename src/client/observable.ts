import { useCallback, useRef, useSyncExternalStore } from 'react';
import { Store as TStore, useSelector } from '@tanstack/react-store';
import type { Store } from '../../shared/store';

/** UI state container backed by TanStack Store */
export class Observable<T> {
  readonly store: TStore<T>;
  constructor(value: T) {
    this.store = new TStore<T>(value as never);
  }
  get = () => this.store.get();
  set = (next: T | ((prev: T) => T)) => {
    const prev = this.store.get();
    const v = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
    if (Object.is(v, prev)) return;
    this.store.setState(() => v);
  };
  update = (patch: Partial<T>) => this.set((p) => ({ ...p, ...patch }));
  subscribe = (fn: () => void) => {
    const sub = this.store.subscribe(() => fn());
    return () => sub.unsubscribe();
  };
}

export function useObservable<T, S = T>(o: Observable<T>, select?: (v: T) => S): S {
  return useSelector(o.store, (select ?? ((v: T) => v as unknown as S)) as (v: T) => S, { compare: shallowEqual });
}

export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false;
  return true;
}

/**
 * Subscribe to the data store and recompute `fn` after every change. Re-renders only when the
 * result changes (shallow compare), so selectors should return stable entity objects.
 */
export function useData<S>(store: Store, fn: () => S, deps: unknown[]): S {
  const cache = useRef<{ version: number; deps: unknown[]; s: S } | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const compute = useCallback(fn, deps);
  const get = () => {
    const c = cache.current;
    if (c && c.version === store.version && shallowEqual(c.deps, deps)) return c.s;
    const s = compute();
    if (c && shallowEqual(c.s, s)) {
      cache.current = { version: store.version, deps, s: c.s };
      return c.s;
    }
    cache.current = { version: store.version, deps, s };
    return s;
  };
  const sub = useCallback((cb: () => void) => store.subscribe(cb), [store]);
  return useSyncExternalStore(sub, get, get);
}
