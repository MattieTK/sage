// Searches a person comes back to: the ones they ran lately (kept on the device) and the ones they
// saved (a workspace setting of their own, so they follow the person to every device). The lists are
// plain data and these functions never mutate them, so the same code serves the store and the tests.

export interface SavedSearch {
  q: string;
  /** a label, for people who want one; without it the query is its own name */
  name?: string;
}

/** how many recent searches the search page lists */
export const RECENT_SHOWN = 8;
/** how many are remembered: more than are listed, so forgetting one or saving one doesn't leave a short list */
export const RECENT_KEPT = 24;

/** the workspace setting that holds one person's saved searches */
export const savedSearchesSetting = (userId: string) => 'searches:' + userId;

/** a query as it's remembered: what was typed, without the space around it */
export const cleanQuery = (q: string) => q.trim();

/** `q` as the newest recent search; one used before moves to the front instead of appearing twice */
export function addRecent(list: readonly string[], q: string, keep = RECENT_KEPT): string[] {
  const c = cleanQuery(q);
  if (!c) return [...list];
  return [c, ...list.filter((x) => x !== c)].slice(0, keep);
}

export function removeRecent(list: readonly string[], q: string): string[] {
  return list.filter((x) => x !== q);
}

/** the recent searches to list: the newest ones that aren't shown as saved already */
export function shownRecent(recent: readonly string[], saved: readonly SavedSearch[], n = RECENT_SHOWN): string[] {
  const kept = new Set(saved.map((s) => s.q));
  return recent.filter((q) => !kept.has(q)).slice(0, n);
}

/** recent searches as stored on the device; anything unreadable is an empty list */
export function parseRecent(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    if (!Array.isArray(v)) return [];
    const out: string[] = [];
    for (const x of v) {
      const q = typeof x === 'string' ? cleanQuery(x) : '';
      if (q && !out.includes(q)) out.push(q);
    }
    return out.slice(0, RECENT_KEPT);
  } catch {
    return [];
  }
}

/** saved searches as stored in the setting, which another device or an older build may have written */
export function parseSaved(value: unknown): SavedSearch[] {
  if (!Array.isArray(value)) return [];
  const out: SavedSearch[] = [];
  for (const x of value) {
    if (!x || typeof x !== 'object') continue;
    const { q, name } = x as { q?: unknown; name?: unknown };
    const c = typeof q === 'string' ? cleanQuery(q) : '';
    if (!c || out.some((s) => s.q === c)) continue;
    const label = typeof name === 'string' ? name.trim() : '';
    out.push(label && label !== c ? { q: c, name: label } : { q: c });
  }
  return out;
}

export function isSaved(list: readonly SavedSearch[], q: string): boolean {
  const c = cleanQuery(q);
  return list.some((s) => s.q === c);
}

/** save `q` (newest last, so saved searches keep their places), or un-save it when it's saved already */
export function toggleSaved(list: readonly SavedSearch[], q: string): SavedSearch[] {
  const c = cleanQuery(q);
  if (!c) return [...list];
  return isSaved(list, c) ? list.filter((s) => s.q !== c) : [...list, { q: c }];
}

/** label a saved search; an empty label, or the query itself, goes back to showing the query */
export function renameSaved(list: readonly SavedSearch[], q: string, name: string): SavedSearch[] {
  const label = name.trim();
  return list.map((s) => (s.q !== q ? s : label && label !== s.q ? { q: s.q, name: label } : { q: s.q }));
}
