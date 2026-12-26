import { useMemo, useRef } from 'react';
import type { Store } from '../../shared/store';

/**
 * Merge a fresh result list into the one on screen without moving what's already there. Shown ids keep
 * their place, even once they stop matching, as long as `keep` says they still exist (a ticked task stays
 * where it was). Ids that start matching go first, in the order given.
 */
export function stableOrder(prev: readonly string[], next: readonly string[], keep: (id: string) => boolean, sorted = false): string[] {
  const shown = new Set(prev);
  const now = new Set(next);
  const held = prev.filter((id) => now.has(id) || keep(id));
  if (!sorted) return [...next.filter((id) => !shown.has(id)), ...held];
  // The query sorts its results (@sort): a new match goes where the sort puts it, after the nearest result
  // before it that's already shown, instead of first. What's shown still holds still.
  const out = [...held];
  let at = -1; // where the last result seen in `next` sits in `out`
  for (const id of next) {
    if (shown.has(id)) {
      const i = out.indexOf(id);
      if (i >= 0) at = i;
      continue;
    }
    out.splice(++at, 0, id);
  }
  return out;
}

/**
 * A live result list whose order is fixed when the query runs, so editing a result (which makes it the
 * newest) doesn't reshuffle the list under the cursor. Changing `reset` (a new query) ranks from scratch.
 * `sorted`: the query orders its own results, so new matches take their place in that order.
 */
export function useStableOrder(ids: readonly string[], reset: string, keep: (id: string) => boolean, sorted = false): string[] {
  const last = useRef<{ reset: string; ids: string[] } | null>(null);
  return useMemo(() => {
    const prev = last.current;
    const out = prev && prev.reset === reset ? stableOrder(prev.ids, ids, keep, sorted) : [...ids];
    const same = prev && prev.reset === reset && prev.ids.length === out.length && prev.ids.every((id, i) => id === out[i]);
    const res = same ? prev.ids : out;
    last.current = { reset, ids: res };
    return res;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids, reset, sorted]);
}

/** a page's lines in the order they appear in its outline */
export function outlineOrder(store: Store, pageId: string, ids: readonly string[]): string[] {
  const pos = new Map(store.flatten(pageId).map((x, i) => [x.block.id, i]));
  const at = (id: string) => pos.get(id) ?? Number.MAX_SAFE_INTEGER;
  return [...ids].sort((a, b) => at(a) - at(b));
}
