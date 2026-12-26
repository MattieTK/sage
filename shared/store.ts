// Isomorphic in-memory database: entity maps, per-field LWW clocks and derived indexes.
// Runs in the browser (backed by IndexedDB) and inside the Workspace Durable Object (backed by SQLite).
import type { Block, Collection, Comment, Entity, EntityKind, EntityMap, ID, Op, Page, Plugin, Setting } from './types';
import { KNOWN_KINDS, validKind } from './types';
import { agentCollectionView, agentPageView } from './agents';
import { compareOrder } from './order';
import { HLC } from './hlc';
import { fieldValue, isProp, mergeProps } from './page-props';
import { extractRefs, type Refs } from './inline';
import { blank, shaped } from './shape';

/** full state of an entity, with a clock per field */
export interface EntityState {
  k: EntityKind;
  id: ID;
  f: Record<string, unknown>;
  c: Record<string, string>;
  /** server sequence number (set by the server) */
  s?: number;
}

export interface ChangeSet {
  kinds: Set<EntityKind>;
  ids: Set<ID>;
  pages: Set<ID>; // pages whose content (blocks) or fields changed
  origin: 'local' | 'remote' | 'load';
}

type Listener = (c: ChangeSet) => void;

/** When something went to the trash: recorded since trashing wrote `trashedAt`; before that, its last change is
    the best guess (a later write, such as a tag renamed across pages, moves it). */
export function trashedTime(store: Store, e: { trashedAt?: number | null; updatedAt: number; collectionId?: ID; deleted?: boolean | null }): number {
  if (e.trashedAt) return e.trashedAt;
  if (!e.deleted && e.collectionId) {
    const c = store.collections.get(e.collectionId);
    if (c?.deleted) return c.trashedAt ?? c.updatedAt;
  }
  return e.updatedAt;
}


/** the latest remote timestamp one `mergeStates` or `applyOps` call has merged */
type Seen = { t?: string };

export class Store {
  readonly collections = new Map<ID, Collection>();
  readonly pages = new Map<ID, Page>();
  readonly blocks = new Map<ID, Block>();
  readonly plugins = new Map<ID, Plugin>();
  readonly settings = new Map<ID, Setting>();
  readonly comments = new Map<ID, Comment>();
  /**
   * Entities of kinds this build doesn't know (a newer build's), by kind. They merge by the same per-field
   * clocks and come out of `state` and `allStates` like the rest, so they're stored and synced onward
   * untouched; nothing here reads what's in them.
   */
  readonly others = new Map<string, Map<ID, Record<string, unknown>>>();
  readonly clocks = new Map<string, Record<string, string>>();

  // derived indexes
  private children = new Map<string, Set<ID>>(); // parentKey -> block ids
  private byPage = new Map<ID, Set<ID>>();
  private byCollection = new Map<ID, Set<ID>>();
  private refs = new Map<ID, Refs>(); // block id -> refs
  private titleIndex = new Map<string, Set<ID>>(); // lower title -> page ids
  private trashTitleIndex = new Map<string, Set<ID>>(); // lower title -> ids of pages in the trash
  private journalIndex = new Map<string, ID>(); // `${date}|${user}` -> page id
  private refIndex = new Map<string, Set<ID>>(); // `p:${lowertitle}` | `b:${id}` | `t:${tag}` -> block ids
  private sortedCache = new Map<string, Block[]>();
  private threadIndex = new Map<string, Set<ID>>(); // `b:${blockId}` | `p:${pageId}` -> ids of the comments that start threads there
  private replyIndex = new Map<ID, Set<ID>>(); // thread id -> reply ids

  version = 0;
  /** called with remote timestamps so the local clock stays ahead of them: in a batch of them, only the latest */
  observer?: (t: string) => void;
  private listeners = new Set<Listener>();
  private batchDepth = 0;
  private pending: ChangeSet | null = null;

  map<K extends EntityKind>(k: K): Map<ID, EntityMap[K]> {
    switch (k) {
      case 'collection':
        return this.collections as Map<ID, EntityMap[K]>;
      case 'page':
        return this.pages as Map<ID, EntityMap[K]>;
      case 'block':
        return this.blocks as Map<ID, EntityMap[K]>;
      case 'plugin':
        return this.plugins as Map<ID, EntityMap[K]>;
      case 'setting':
        return this.settings as Map<ID, EntityMap[K]>;
      case 'comment':
        return this.comments as Map<ID, EntityMap[K]>;
    }
    // a kind from a newer build: held as it is
    let m = this.others.get(k);
    if (!m) this.others.set(k, (m = new Map()));
    return m as unknown as Map<ID, EntityMap[K]>;
  }

  /** the entities of a kind, without making room for a kind that has none */
  private held(k: string): Map<ID, Record<string, unknown>> | undefined {
    return (KNOWN_KINDS as readonly string[]).includes(k) ? (this.map(k as EntityKind) as unknown as Map<ID, Record<string, unknown>>) : this.others.get(k);
  }

  subscribe(fn: Listener) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  batch<T>(fn: () => T, origin: ChangeSet['origin'] = 'local'): T {
    this.batchDepth++;
    try {
      return fn();
    } finally {
      this.batchDepth--;
      if (this.batchDepth === 0 && this.pending) {
        const c = this.pending;
        c.origin = origin === 'local' ? c.origin : origin;
        this.pending = null;
        this.emit(c);
      }
    }
  }

  private emit(c: ChangeSet) {
    this.version++;
    for (const l of this.listeners) {
      try {
        l(c);
      } catch (e) {
        console.error(e);
      }
    }
  }

  /** apply ops (all fields share the op's clock). Returns ops that actually changed something. */
  applyOps(ops: Op[], origin: ChangeSet['origin'] = 'local'): Op[] {
    const applied: Op[] = [];
    this.batch(() => {
      const seen: Seen = {};
      try {
        for (const op of ops) {
          const c: Record<string, string> = {};
          for (const k of Object.keys(op.f)) c[k] = op.t;
          if (this.merge({ k: op.k, id: op.id, f: op.f, c }, origin, seen, false)) applied.push(op);
        }
      } finally {
        if (seen.t) this.observer?.(seen.t);
      }
    }, origin);
    return applied;
  }

  /** merge full entity states (from sync / storage) */
  mergeStates(states: EntityState[], origin: ChangeSet['origin'] = 'remote') {
    this.batch(() => {
      const seen: Seen = {};
      try {
        for (const s of states) this.merge(s, origin, seen);
      } finally {
        if (seen.t) this.observer?.(seen.t);
      }
    }, origin);
  }

  /**
   * LWW merge of one entity state. Returns true if anything changed. With `seen`, the latest remote timestamp is
   * kept there for the caller to observe once, before anything can read the clock; without it, each is observed here.
   */
  merge(s: EntityState, origin: ChangeSet['origin'], seen?: Seen, snapshot = true): boolean {
    // not an entity at all (a kind is a short lower-case name): nothing to keep
    if (!validKind(s.k) || typeof s.id !== 'string' || !s.id) return false;
    const key = s.k + ':' + s.id;
    const map = this.map(s.k) as unknown as Map<ID, Record<string, unknown>>;
    const prev = map.get(s.id);
    const clocks = this.clocks.get(key) ?? {};
    let next: Record<string, unknown> | undefined;
    if (s.k === 'page') {
      if ('props' in s.f && shaped('page', s.id, 'props', s.f.props) !== s.f.props) s = { ...s, f: { ...s.f, props: {} } };
      const props = mergeProps(s, prev, clocks, snapshot);
      if (props) next = { ...(prev ?? blank(s.k)), id: s.id, props };
    }
    for (const field of Object.keys(s.f)) {
      const t = s.c[field];
      if (!t) continue;
      if (origin !== 'local') {
        // timestamps are fixed width, so the greatest string is the latest time (the comparison below relies on it too)
        if (seen && typeof t === 'string') {
          if (!seen.t || t > seen.t) seen.t = t;
        } else this.observer?.(t);
      }
      if (s.k === 'page' && (field === 'props' || field === 'propsBase' || isProp(field))) continue;
      const cur = clocks[field];
      if (cur && cur >= t) continue;
      if (!next) next = prev ? { ...prev } : { ...blank(s.k), id: s.id };
      next[field] = shaped(s.k, s.id, field, s.f[field]);
      clocks[field] = t;
    }
    if (!next) return false;
    this.clocks.set(key, clocks);
    next.id = s.id;
    this.unindex(s.k, prev as Entity | undefined);
    map.set(s.id, next);
    this.index(s.k, next as unknown as Entity);
    this.note(s.k, s.id, prev as Entity | undefined, next as unknown as Entity, origin);
    return true;
  }

  /**
   * Give every field written later than `limit` (ms) a new timestamp, and return them as ops to send again,
   * with the timestamp each field had (by `kind:id:field`). For writes the server refused as too far ahead: no other copy has them, so their clocks can go back.
   */
  redate(limit: number, now: () => string): { ops: Op[]; was: Map<string, string> } {
    const ops: Op[] = [];
    const was = new Map<string, string>();
    for (const [key, clocks] of this.clocks) {
      const early = Object.keys(clocks).filter((field) => HLC.parse(clocks[field]).wall > limit);
      if (!early.length) continue;
      const at = key.indexOf(':');
      const k = key.slice(0, at) as EntityKind;
      const id = key.slice(at + 1);
      const { f } = this.state(k, id)!;
      const t = now();
      for (const field of early) {
        was.set(key + ':' + field, clocks[field]);
        clocks[field] = t;
      }
      // If creation and edits were all early, the new whole-map write already
      // covers them at the same clock. Keep the same canonical clocks as a peer.
      if (k === 'page' && early.includes('propsBase')) {
        for (const field of early) if (isProp(field)) delete clocks[field];
      }
      ops.push({ k, id, f: Object.fromEntries(early.filter(field => field in clocks).map((field) => [field, f[field]])), t });
    }
    return { ops, was };
  }

  /** export entity state for persistence / sync */
  state(k: EntityKind, id: ID): EntityState | null {
    const e = this.held(k)?.get(id);
    if (!e) return null;
    const c = { ...this.clocks.get(k + ':' + id) };
    const f: Record<string, unknown> = {};
    for (const key of Object.keys(c)) f[key] = fieldValue(k, e, key) ?? null;
    return { k, id, f, c };
  }

  allStates(): EntityState[] {
    const out: EntityState[] = [];
    for (const k of KNOWN_KINDS) for (const id of this.map(k).keys()) out.push(this.state(k, id)!);
    for (const [k, m] of this.others) for (const id of m.keys()) out.push(this.state(k as EntityKind, id)!);
    return out;
  }

  private note(k: EntityKind, id: ID, prev: Entity | undefined, next: Entity, origin: ChangeSet['origin']) {
    if (!this.pending) this.pending = { kinds: new Set(), ids: new Set(), pages: new Set(), origin };
    const p = this.pending;
    p.kinds.add(k);
    p.ids.add(id);
    if (k === 'block') {
      p.pages.add((next as Block).pageId);
      if (prev && (prev as Block).pageId !== (next as Block).pageId) p.pages.add((prev as Block).pageId);
    } else if (k === 'page') p.pages.add(id);
    if (this.batchDepth === 0) {
      this.pending = null;
      this.emit(p);
    }
  }

  // ---------- indexes ----------

  private parentKey(b: Block) {
    return b.parentId ? 'b:' + b.parentId : 'p:' + b.pageId;
  }

  private index(k: EntityKind, e: Entity) {
    if (k === 'block') {
      const b = e as Block;
      if (b.deleted) return;
      addTo(this.children, this.parentKey(b), b.id);
      addTo(this.byPage, b.pageId, b.id);
      this.sortedCache.delete(this.parentKey(b));
      // a code block's text is shown as written, so a `#tag` or `[[link]]` in it is code, not a reference
      const r = b.type === 'code' ? extractRefs('') : extractRefs(b.text ?? '');
      this.refs.set(b.id, r);
      for (const t of r.pages) addTo(this.refIndex, 'p:' + t.toLowerCase(), b.id);
      for (const id of r.blocks) addTo(this.refIndex, 'b:' + id, b.id);
      for (const t of r.tags) addTo(this.refIndex, 't:' + t.toLowerCase(), b.id);
      for (const sid of b.scheduled ?? []) addTo(this.refIndex, 's:' + sid, b.id);
    } else if (k === 'page') {
      const p = e as Page;
      if (p.deleted) {
        addTo(this.trashTitleIndex, (p.title ?? '').toLowerCase(), p.id);
        return;
      }
      addTo(this.byCollection, p.collectionId, p.id);
      addTo(this.titleIndex, (p.title ?? '').toLowerCase(), p.id);
      if (p.journalDate) this.journalIndex.set(p.journalDate + '|' + (p.journalUser ?? ''), p.id);
    } else if (k === 'comment') {
      const c = e as Comment;
      if (c.deleted) return;
      if (c.threadId) addTo(this.replyIndex, c.threadId, c.id);
      else addTo(this.threadIndex, c.blockId ? 'b:' + c.blockId : 'p:' + c.pageId, c.id);
    }
  }

  private unindex(k: EntityKind, e: Entity | undefined) {
    if (!e) return;
    if (k === 'block') {
      const b = e as Block;
      delFrom(this.children, this.parentKey(b), b.id);
      delFrom(this.byPage, b.pageId, b.id);
      this.sortedCache.delete(this.parentKey(b));
      const r = this.refs.get(b.id);
      if (r) {
        for (const t of r.pages) delFrom(this.refIndex, 'p:' + t.toLowerCase(), b.id);
        for (const id of r.blocks) delFrom(this.refIndex, 'b:' + id, b.id);
        for (const t of r.tags) delFrom(this.refIndex, 't:' + t.toLowerCase(), b.id);
      }
      for (const sid of b.scheduled ?? []) delFrom(this.refIndex, 's:' + sid, b.id);
      this.refs.delete(b.id);
    } else if (k === 'page') {
      const p = e as Page;
      delFrom(this.byCollection, p.collectionId, p.id);
      delFrom(this.titleIndex, (p.title ?? '').toLowerCase(), p.id);
      delFrom(this.trashTitleIndex, (p.title ?? '').toLowerCase(), p.id);
      if (p.journalDate) {
        const key = p.journalDate + '|' + (p.journalUser ?? '');
        if (this.journalIndex.get(key) === p.id) this.journalIndex.delete(key);
      }
    } else if (k === 'comment') {
      const c = e as Comment;
      if (c.threadId) delFrom(this.replyIndex, c.threadId, c.id);
      else delFrom(this.threadIndex, c.blockId ? 'b:' + c.blockId : 'p:' + c.pageId, c.id);
    }
  }

  // ---------- queries ----------

  page(id: ID | null | undefined) {
    if (!id) return undefined;
    const p = this.pages.get(id);
    return p && !p.deleted ? agentPageView(p) : undefined;
  }
  block(id: ID | null | undefined) {
    if (!id) return undefined;
    const b = this.blocks.get(id);
    return b && !b.deleted ? b : undefined;
  }
  collection(id: ID | null | undefined) {
    if (!id) return undefined;
    const c = this.collections.get(id);
    return c && !c.deleted ? agentCollectionView(c) : undefined;
  }

  liveCollections(): Collection[] {
    return [...this.collections.values()].filter((c) => !c.deleted).map(agentCollectionView).sort(compareOrder);
  }

  collectionByName(name: string) {
    const n = name.toLowerCase();
    return this.liveCollections().find((c) => c.name.toLowerCase() === n || c.id === name);
  }

  journalCollection() {
    return this.liveCollections().find((c) => c.kind === 'journal');
  }

  pagesIn(collectionId: ID): Page[] {
    const ids = this.byCollection.get(collectionId);
    if (!ids) return [];
    const out: Page[] = [];
    for (const id of ids) {
      const p = this.pages.get(id);
      if (p && !p.deleted) out.push(agentPageView(p));
    }
    return out;
  }

  livePages(): Page[] {
    const out: Page[] = [];
    for (const p of this.pages.values()) if (!p.deleted && this.collection(p.collectionId)) out.push(agentPageView(p));
    return out;
  }

  pagesByTitle(title: string): Page[] {
    const ids = this.titleIndex.get(title.trim().toLowerCase());
    if (!ids) return [];
    return [...ids].map((id) => this.pages.get(id)!).filter((p) => p && !p.deleted && this.collection(p.collectionId)).map(agentPageView);
  }

  pageByTitle(title: string): Page | undefined {
    const ps = this.pagesByTitle(title);
    if (ps.length <= 1) return ps[0];
    // prefer non-journal, oldest
    return ps.sort((a, b) => a.createdAt - b.createdAt)[0];
  }

  /**
   * The page a title names when no live page has it but one in the trash does: trashed itself, or in a
   * collection that is. A link to it keeps pointing there (it says the page is in the trash) instead of
   * making a new page with that title. The most recently trashed wins.
   */
  trashedByTitle(title: string): Page | undefined {
    const key = title.trim().toLowerCase();
    const out: Page[] = [];
    for (const id of this.trashTitleIndex.get(key) ?? []) {
      const p = this.pages.get(id);
      if (p?.deleted) out.push(p);
    }
    for (const id of this.titleIndex.get(key) ?? []) {
      const p = this.pages.get(id);
      if (p && !p.deleted && !this.collection(p.collectionId) && this.collections.has(p.collectionId)) out.push(p);
    }
    return out.sort((a, b) => trashedTime(this, b) - trashedTime(this, a))[0];
  }

  /** where a page that can't be reached is: in the trash itself, or in a collection that's in the trash */
  trashOf(p: Page | undefined): { by: 'page' } | { by: 'collection'; collection: Collection } | null {
    if (!p) return null;
    if (p.deleted) return { by: 'page' };
    const c = this.collections.get(p.collectionId);
    return c?.deleted ? { by: 'collection', collection: c } : null;
  }

  journalPage(date: string, user: string): Page | undefined {
    const id = this.journalIndex.get(date + '|' + user);
    return this.page(id);
  }

  /** ordered children of a block (or the top level of a page when parentId is null) */
  childrenOf(pageId: ID, parentId: ID | null): Block[] {
    const key = parentId ? 'b:' + parentId : 'p:' + pageId;
    const cached = this.sortedCache.get(key);
    if (cached) return cached;
    const ids = this.children.get(key);
    const out: Block[] = [];
    if (ids)
      for (const id of ids) {
        const b = this.blocks.get(id);
        if (b && !b.deleted && (parentId || b.pageId === pageId)) out.push(b);
      }
    out.sort(compareOrder);
    this.sortedCache.set(key, out);
    return out;
  }

  hasChildren(id: ID) {
    const s = this.children.get('b:' + id);
    if (!s) return false;
    for (const cid of s) if (!this.blocks.get(cid)?.deleted) return true;
    return false;
  }

  blocksOfPage(pageId: ID): Block[] {
    const ids = this.byPage.get(pageId);
    if (!ids) return [];
    return [...ids].map((id) => this.blocks.get(id)!).filter((b) => b && !b.deleted);
  }

  /** depth-first, ordered list of a page's blocks */
  flatten(pageId: ID, rootParent: ID | null = null, opts: { skipCollapsed?: boolean } = {}): { block: Block; depth: number }[] {
    const out: { block: Block; depth: number }[] = [];
    const seen = new Set<ID>();
    const walk = (parent: ID | null, depth: number) => {
      for (const b of this.childrenOf(pageId, parent)) {
        if (seen.has(b.id)) continue; // cycle guard
        seen.add(b.id);
        out.push({ block: b, depth });
        if (!(opts.skipCollapsed && b.collapsed)) walk(b.id, depth + 1);
      }
    };
    walk(rootParent, 0);
    return out;
  }

  /** descendants of a block, depth-first */
  descendants(id: ID): Block[] {
    const b = this.block(id);
    if (!b) return [];
    return this.flatten(b.pageId, id).map((x) => x.block);
  }

  ancestors(id: ID): Block[] {
    const out: Block[] = [];
    const seen = new Set<ID>();
    let b = this.block(id);
    while (b?.parentId && !seen.has(b.parentId)) {
      seen.add(b.parentId);
      const p = this.block(b.parentId);
      if (!p) break;
      out.unshift(p);
      b = p;
    }
    return out;
  }

  refsOf(blockId: ID): Refs | undefined {
    return this.refs.get(blockId);
  }

  /** blocks that link to a page (by title) or reference a block id */
  linkingBlocks(target: { pageTitle?: string; blockId?: string; tag?: string; scheduledOn?: string }): Block[] {
    let key = '';
    if (target.pageTitle !== undefined) key = 'p:' + target.pageTitle.toLowerCase();
    else if (target.blockId) key = 'b:' + target.blockId;
    else if (target.tag) key = 't:' + target.tag.toLowerCase();
    else if (target.scheduledOn) key = 's:' + target.scheduledOn;
    const ids = this.refIndex.get(key);
    if (!ids) return [];
    const out: Block[] = [];
    for (const id of ids) {
      const b = this.block(id);
      if (b && this.page(b.pageId)) out.push(b);
    }
    return out;
  }

  /** lines tagged `tag` or a tag nested under it (`tag/…`), in any case; on trashed pages too, as `allTags` counts them */
  blocksUnderTag(tag: string): Block[] {
    const k = 't:' + tag.toLowerCase();
    const out = new Set<Block>();
    for (const [key, ids] of this.refIndex) {
      if (key !== k && !key.startsWith(k + '/')) continue;
      for (const id of ids) {
        const b = this.block(id);
        if (b) out.add(b);
      }
    }
    return [...out];
  }

  allTags(): { tag: string; count: number }[] {
    const out: { tag: string; count: number }[] = [];
    for (const [k, v] of this.refIndex) {
      if (!k.startsWith('t:')) continue;
      let n = 0;
      for (const id of v) if (this.block(id)) n++;
      if (n) out.push({ tag: k.slice(2), count: n });
    }
    return out.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
  }

  // ---------- comments (shared/comments.ts reads these) ----------

  comment(id: ID | null | undefined) {
    if (!id) return undefined;
    const c = this.comments.get(id);
    return c && !c.deleted ? c : undefined;
  }

  /** the comments that start threads on a line (or, with `pageId`, on the page as a whole), oldest first */
  threadStarts(at: { blockId: ID } | { pageId: ID }): Comment[] {
    const ids = this.threadIndex.get('blockId' in at ? 'b:' + at.blockId : 'p:' + at.pageId);
    if (!ids) return [];
    const out: Comment[] = [];
    for (const id of ids) {
      const c = this.comment(id);
      if (c) out.push(c);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  }

  /**
   * What a line's marker shows of its open threads, as one value a row can compare: how many there are and
   * who started the first (`2|agent:u1:claude`), or '' when it has none.
   */
  openThreadMark(blockId: ID): string {
    const ids = this.threadIndex.get('b:' + blockId);
    if (!ids) return '';
    let n = 0;
    let first: Comment | undefined;
    for (const id of ids) {
      const c = this.comments.get(id);
      if (!c || c.deleted || c.resolvedAt) continue;
      n++;
      if (!first || c.createdAt < first.createdAt) first = c;
    }
    return n ? `${n}|${first!.createdBy ?? ''}` : '';
  }

  repliesTo(threadId: ID): Comment[] {
    const ids = this.replyIndex.get(threadId);
    if (!ids) return [];
    const out: Comment[] = [];
    for (const id of ids) {
      const c = this.comment(id);
      if (c) out.push(c);
    }
    return out.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
  }

  setting<T = unknown>(id: string): T | undefined {
    const s = this.settings.get(id);
    return s && !s.deleted ? (s.value as T) : undefined;
  }
}

function addTo(m: Map<string, Set<ID>>, k: string, v: ID) {
  let s = m.get(k);
  if (!s) m.set(k, (s = new Set()));
  s.add(v);
}
function delFrom(m: Map<string, Set<ID>>, k: string, v: ID) {
  const s = m.get(k);
  if (!s) return;
  s.delete(v);
  if (!s.size) m.delete(k);
}
