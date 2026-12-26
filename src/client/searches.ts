import { storageNamespace } from '../../shared/identity';
// The searches a person comes back to. Recent ones are kept on this device, per workspace, like recently
// opened pages. Saved ones are a workspace setting of the person's own (`searches:<their id>`), so they
// sync to the person's other devices and no one else's list changes. The list logic is in shared/searches.ts.
import { useMemo, useSyncExternalStore } from 'react';
import { addRecent, parseRecent, parseSaved, removeRecent, renameSaved, savedSearchesSetting, toggleSaved, type SavedSearch } from '../../shared/searches';
import { app } from './app';
import { useData } from './observable';

/** + the workspace's id; removed with the workspace (app.ts), like its recently opened pages */
const LS_RECENT = `${storageNamespace}.searches.`;
const LS_GUIDE = `${storageNamespace}.search.guide`;

// ---------------- recent, on this device ----------------

const listeners = new Set<() => void>();
const changed = () => listeners.forEach((fn) => fn());
/** this tab's own writes, and other tabs' (the `storage` event), so every open search page stays current */
function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener('storage', fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener('storage', fn);
  };
}

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage is full or switched off: the search still ran, it just isn't remembered
  }
  changed();
}

const recentKey = () => LS_RECENT + app.workspaceId;

export const recentSearches = () => parseRecent(read(recentKey()));

/** a search that was used (run with Enter, or one of its results opened) becomes the newest recent one */
export function rememberSearch(q: string) {
  const cur = recentSearches();
  const next = addRecent(cur, q);
  if (next.length !== cur.length || next[0] !== cur[0]) write(recentKey(), JSON.stringify(next));
}

export function forgetSearch(q: string) {
  const next = removeRecent(recentSearches(), q);
  write(recentKey(), next.length ? JSON.stringify(next) : null);
}

export function clearRecentSearches() {
  write(recentKey(), null);
}

export function useRecentSearches(): string[] {
  const raw = useSyncExternalStore(subscribe, () => read(recentKey()));
  return useMemo(() => parseRecent(raw), [raw]);
}

// ---------------- saved, with the person ----------------

const savedKey = () => savedSearchesSetting(app.me.id);
/** read from the store at the time of writing, never from what a view was rendered with */
const savedNow = () => parseSaved(app.store.setting(savedKey()));

export function useSavedSearches(): SavedSearch[] {
  const key = savedKey();
  const value = useData(app.store, () => app.store.setting(key), [key]);
  return useMemo(() => parseSaved(value), [value]);
}

/** save a search, or un-save it when it's saved already */
export function toggleSavedSearch(q: string) {
  app.ws.setSetting(savedKey(), toggleSaved(savedNow(), q));
}

export function renameSavedSearch(q: string, name: string) {
  app.ws.setSetting(savedKey(), renameSaved(savedNow(), q, name));
}

// ---------------- the query language guide: folded or not, on this device ----------------

/** `null` until the person has folded or unfolded it themselves */
export function useGuideOpen(): boolean | null {
  const raw = useSyncExternalStore(subscribe, () => read(LS_GUIDE));
  return raw === null ? null : raw === '1';
}

export function setGuideOpen(open: boolean) {
  write(LS_GUIDE, open ? '1' : '0');
}
