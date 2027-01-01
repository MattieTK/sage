// Page history. The workspace keeps every op it receives (worker/workspace-do.ts `pageVersions`), and groups a
// page's ops into versions: a stretch of edits by one person or agent, ended by a pause. A version carries the
// fields its ops set, merged by clock, so replaying versions in order rebuilds the page as it was after each one.
// This module does that replay (isomorphic, so it's tested like the rest of the data engine): the page at a
// version, what changed in it and how much, and the writes that put the page back the way it was.
import type { EntityKind, ID, Page } from './types';
import { Store, type EntityState } from './store';
import { isProp, mergeProps } from './page-props';

/** one session of edits to a page, as the server sends it */
export interface Version {
  /** first and last op, ms (when the server received them) */
  from: number;
  to: number;
  actor: string;
  /** how many ops it merges */
  ops: number;
  /** the fields its ops set on the page and its lines, with the clock of each */
  patches: EntityState[];
}

/** an op as the workspace logged it */
export interface LoggedOp {
  kind: string;
  id: string;
  /** the fields it set, as JSON */
  fields: string;
  /** its clock */
  t: string;
  actor: string | null;
  /** when the server received it, ms */
  at: number;
}

/** a pause this long ends a version, and so does another hand or this long of editing */
export const VERSION_GAP = 5 * 60e3;
export const VERSION_SPAN = 30 * 60e3;

/** A page's logged ops, in the order they arrived, as versions. Each keeps the last value of every field it set,
    with its clock, so a burst of typing is one patch per line. */
export function groupVersions(rows: Iterable<LoggedOp>): Version[] {
  const versions: Version[] = [];
  let cur: (Omit<Version, 'patches'> & { byKey: Map<string, EntityState> }) | null = null;
  const close = () => {
    if (!cur) return;
    const { byKey, ...v } = cur;
    versions.push({ ...v, patches: [...byKey.values()] });
  };
  for (const r of rows) {
    const fields = JSON.parse(r.fields) as Record<string, unknown>;
    if (r.kind === 'page' && 'props' in fields) {
      // A version can contain a whole-map write followed by any number of
      // edits. Don't overwrite its baseline with an editor's offline projection.
      if (Object.keys(fields).some(isProp)) delete fields.props;
      else fields.propsBase = null;
    }
    for (const k of STAMPS) delete fields[k];
    const names = Object.keys(fields);
    if (!names.length) continue;
    const actor = r.actor ?? '';
    if (!cur || cur.actor !== actor || r.at - cur.to > VERSION_GAP || r.at - cur.from > VERSION_SPAN) {
      close();
      cur = { from: r.at, to: r.at, actor, ops: 0, byKey: new Map() };
    }
    cur.to = r.at;
    cur.ops++;
    const key = r.kind + ':' + r.id;
    const e = cur.byKey.get(key) ?? { k: r.kind as EntityKind, id: r.id, f: {}, c: {} };
    for (const k of names) {
      if (e.c[k] && e.c[k] >= r.t) continue;
      e.f[k] = fields[k];
      e.c[k] = r.t;
    }
    cur.byKey.set(key, e);
  }
  close();
  return versions;
}

/** what a version changed, compared with the page just before it */
export interface Change {
  /** lines that appeared, disappeared, or whose text changed */
  added: number;
  removed: number;
  edited: number;
  /** lines whose task state changed */
  tasks: number;
  /** lines that moved (indented, outdented, reordered) */
  moved: number;
  /** lines that changed type (heading, quote, …) or their other properties */
  restyled: number;
  /** the page's own fields that changed: title, icon, banner, properties, … */
  page: string[];
  /** characters typed or deleted (inserted plus removed) */
  chars: number;
  /** the version that made the page */
  created?: boolean;
}

/** a version worth showing: one that changed something you can see */
export interface Step {
  /** the version it shows the page after (index into the versions) */
  index: number;
  from: number;
  to: number;
  actor: string;
  change: Change;
  /** how much changed, on one scale: characters, with each line added, removed or reshaped weighing a few */
  size: number;
}

/** fields every write stamps; they say nothing about what changed */
export const STAMPS = new Set(['updatedAt', 'updatedBy']);
/** line fields a person sees change (`collapsed` is a view of the line; task times follow the status) */
const BLOCK_STYLE = ['type', 'level', 'taskProgress', 'illustration', 'columns', 'lang', 'url', 'html', 'props', 'scheduled'] as const;
const PAGE_SEEN = ['title', 'icon', 'banner', 'props', 'docMode', 'collectionId', 'parentId', 'deleted'] as const;
/** what restoring a version writes back */
const BLOCK_RESTORE = ['pageId', 'parentId', 'order', 'text', 'type', 'level', 'taskProgress', 'illustration', 'columns', 'status', 'lang', 'url', 'html', 'props', 'closedAt', 'timeLog', 'scheduled', 'collapsed', 'filter'] as const;
const PAGE_RESTORE = ['title', 'icon', 'banner', 'props', 'docMode'] as const;

type Fields = Record<string, unknown>;

const same = (a: unknown, b: unknown) => a === b || ((a ?? null) === null && (b ?? null) === null) || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** characters inserted plus removed between two texts (what's between their common start and end) */
export function textDelta(a: string, b: string): number {
  let p = 0;
  const n = Math.min(a.length, b.length);
  while (p < n && a[p] === b[p]) p++;
  let s = 0;
  while (s < n - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return a.length - p - s + (b.length - p - s);
}

const onPage = (pageId: ID, f: Fields | undefined): f is Fields => !!f && !f.deleted && f.pageId === pageId;

/** what changed on a page between two states of its entities (by `kind:id`) */
function compare(pageId: ID, keys: Iterable<string>, before: (key: string) => Fields | undefined, after: (key: string) => Fields | undefined): Change {
  const c: Change = { added: 0, removed: 0, edited: 0, tasks: 0, moved: 0, restyled: 0, page: [], chars: 0 };
  for (const key of keys) {
    const a = before(key);
    const b = after(key);
    if (key.startsWith('page:')) {
      if (!a && b) c.created = true;
      else for (const f of PAGE_SEEN) if (!same(a?.[f], b?.[f])) c.page.push(f);
      if (!same(a?.title, b?.title)) c.chars += textDelta(String(a?.title ?? ''), String(b?.title ?? ''));
      continue;
    }
    if (!key.startsWith('block:')) continue;
    const was = onPage(pageId, a);
    const is = onPage(pageId, b);
    if (!was && is) {
      c.added++;
      c.chars += String(b.text ?? '').length;
    } else if (was && !is) {
      c.removed++;
      c.chars += String(a.text ?? '').length;
    } else if (was && is) {
      const d = textDelta(String(a.text ?? ''), String(b.text ?? ''));
      if (d) {
        c.edited++;
        c.chars += d;
      }
      if (!same(a.status, b.status)) c.tasks++;
      if (!same(a.parentId, b.parentId) || !same(a.order, b.order)) c.moved++;
      if (BLOCK_STYLE.some((f) => !same(a[f], b[f]))) c.restyled++;
    }
  }
  return c;
}

const others = (c: Change) => c.tasks + c.moved + c.restyled + c.page.length;
export const changeSize = (c: Change) => c.chars + 8 * (c.added + c.removed + others(c));
const changed = (c: Change) => c.created || c.added + c.removed + c.edited + others(c) > 0;

/** the versions that changed something visible, with what each changed. A version that changed nothing you
    can see (a line folded, text typed and taken back) has no step; its writes are part of the next one's state. */
export function timeline(pageId: ID, versions: Version[]): Step[] {
  const cur = new Map<string, { f: Fields; c: Record<string, string> }>();
  const steps: Step[] = [];
  versions.forEach((v, index) => {
    const before = new Map<string, Fields | undefined>();
    for (const p of v.patches) {
      const key = p.k + ':' + p.id;
      const e = cur.get(key);
      if (!before.has(key)) before.set(key, e ? { ...e.f } : undefined);
      const next = e ?? { f: {}, c: {} };
      if (p.k === 'page') {
        const props = mergeProps(p, next.f, next.c);
        if (props) next.f.props = props;
      }
      for (const [field, value] of Object.entries(p.f)) {
        if (p.k === 'page' && (field === 'props' || field === 'propsBase' || isProp(field))) continue;
        const t = p.c[field];
        if (!t || (next.c[field] && next.c[field] >= t)) continue;
        next.f[field] = value;
        next.c[field] = t;
      }
      cur.set(key, next);
    }
    const change = compare(pageId, before.keys(), (k) => before.get(k), (k) => cur.get(k)?.f);
    if (changed(change)) steps.push({ index, from: v.from, to: v.to, actor: v.actor, change, size: changeSize(change) });
  });
  return steps;
}

/** the page and its lines as they were after a version, as a store of their own (empty before the first) */
export function storeAt(versions: Version[], index: number): Store {
  const s = new Store();
  const states: EntityState[] = [];
  for (let i = 0; i <= index && i < versions.length; i++) states.push(...versions[i].patches);
  s.mergeStates(states, 'load');
  return s;
}

/** a version laid out to read: the page as it was, with the lines that changed since the version before marked */
export interface VersionView {
  store: Store;
  page: Page | undefined;
  added: Set<ID>;
  /** edited lines, with their text before */
  edited: Map<ID, string>;
  /** lines this version deleted, put back where they were so they can be shown struck out */
  removed: Set<ID>;
}

export function versionView(pageId: ID, versions: Version[], index: number, prevIndex: number, opts: { showRemoved: boolean }): VersionView {
  const store = storeAt(versions, index);
  const prev = storeAt(versions, prevIndex);
  const added = new Set<ID>();
  const edited = new Map<ID, string>();
  const removed = new Set<ID>();
  const ids = new Set<ID>([...store.blocks.keys(), ...prev.blocks.keys()]);
  const restored: EntityState[] = [];
  for (const id of ids) {
    const a = prev.blocks.get(id) as unknown as Fields | undefined;
    const b = store.blocks.get(id) as unknown as Fields | undefined;
    const was = onPage(pageId, a);
    const is = onPage(pageId, b);
    if (is && !was) added.add(id);
    else if (is && was && a.text !== b.text) edited.set(id, String(a.text ?? ''));
    else if (was && !is) {
      removed.add(id);
      if (opts.showRemoved) {
        const st = prev.state('block', id)!;
        // newer than anything in the version, so the line is back exactly where it was
        const c = Object.fromEntries(Object.keys(st.f).map((k) => [k, '~']));
        restored.push({ k: 'block', id, f: { ...st.f, deleted: null }, c: { ...c, deleted: '~' } });
      }
    }
  }
  if (restored.length) store.mergeStates(restored, 'load');
  return { store, page: store.pages.get(pageId), added, edited, removed };
}

/** The writes that put a page back the way it was at a version: a patch for the page (title, icon, banner,
    properties; apply it with `updatePage`, so a title change also updates links to it) and one per line. Lines
    added since are deleted; lines that have since moved to another page stay there. */
export function restoreWrites(pageId: ID, version: Store, live: Store): { page: Fields | null; blocks: { id: ID; f: Fields }[] } {
  const diff = (fields: readonly string[], from: Fields | undefined, to: Fields) => {
    const f: Fields = {};
    for (const k of fields) if (!same(from?.[k], to[k])) f[k] = to[k] ?? null;
    return f;
  };
  const vp = version.pages.get(pageId) as unknown as Fields | undefined;
  const lp = live.pages.get(pageId) as unknown as Fields | undefined;
  let page: Fields | null = null;
  if (vp && lp) {
    page = diff(PAGE_RESTORE, lp, vp);
    // a page always has a title; one that was never set is the one it has
    if (!vp.title) delete page.title;
    if (!Object.keys(page).length) page = null;
  }
  const blocks: { id: ID; f: Fields }[] = [];
  const ids = new Set<ID>();
  for (const b of version.blocks.values()) if (b.pageId === pageId) ids.add(b.id);
  for (const b of live.blocks.values()) if (b.pageId === pageId) ids.add(b.id);
  for (const id of ids) {
    const v = version.blocks.get(id) as unknown as Fields | undefined;
    const l = live.blocks.get(id) as unknown as Fields | undefined;
    const was = onPage(pageId, v);
    const is = onPage(pageId, l);
    if (was) {
      // it lives on another page now: that page's history, not this one's
      if (l && !l.deleted && l.pageId !== pageId) continue;
      const f = diff(BLOCK_RESTORE, l, v);
      if (l?.deleted) f.deleted = null;
      // a status write would otherwise stamp new task times
      if ('status' in f) Object.assign(f, { closedAt: v.closedAt ?? null, timeLog: v.timeLog ?? null });
      if (Object.keys(f).length) blocks.push({ id, f });
    } else if (is) blocks.push({ id, f: { deleted: true } });
  }
  return { page, blocks };
}
