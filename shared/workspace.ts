// The Workspace API: every mutation (from the UI, plugins, agents, MCP or the server) goes through
// here. It turns intents into field-level ops, applies them to the store and hands them to a sink
// (IndexedDB+sync on the client, SQLite+broadcast in the Durable Object).
import { shaped } from './shape';
import type { Actor, Block, BlockType, Choice, Collection, Field, ID, Member, Op, Page, Plugin, SeedSet, TaskStatus, View, EntityKind } from './types';
import { HLC, uid } from './hlc';
import { Store } from './store';
import { fieldValue, isProp, propField } from './page-props';
import { AGENTS_COLLECTION, AGENT_FIELDS, isAgentChoice } from './agents';
import { between, spread } from './order';
import { parseMarkdown, treeToMarkdown, frontmatterBlock, type MdNode, type TreeBlock } from './markdown';
import { renamePageLinks } from './inline';
import { renameTagInText, renameTagInQuery, renamedTag, underTag, tagKey, tagNameProblem } from './tags';
import { parseDate, todayIso, journalTitle } from './dates';
import { runQuery, type QueryMode, type QueryResult } from './query';
import { renameCollectionInChart, renameCollectionInQuery, renameCollectionInText } from './queryRename';
import { CHART_LANG } from './rich';
import { parseSaved, savedSearchesSetting } from './searches';
import { statusTiming } from './taskTime';
import { canNestUnder } from './structure';

export type Sink = (ops: Op[]) => void;

/** max size of an HTML artifact stored on a block (512 KiB) */
export const MAX_ARTIFACT_BYTES = 512 * 1024;

/** thrown by every write when the actor only has read access (e.g. a "reader" member) */
export class ReadOnlyError extends Error {
  constructor() {
    super('You have read-only access to this workspace');
    this.name = 'ReadOnlyError';
  }
}

// Consecutive local writes (including replays) share a guard. A different field clock
// means another replica or another Workspace over this Store broke that chain.
interface FieldGuard {
  clocks: Record<string, string>;
  name: string;
  expected: string | undefined;
}
const current = (guard: FieldGuard) => guard.clocks[guard.name] === guard.expected;

interface UndoEntry {
  guards: Set<FieldGuard>;
  created: Set<string>;
  ops: { k: EntityKind; id: ID; f: Record<string, unknown> }[];
  redo: { k: EntityKind; id: ID; f: Record<string, unknown> }[];
  label?: string;
}

/** One change, as `record` returns it, to reverse on its own later with `revert`. */
export type Change = Readonly<UndoEntry>;

/** who and when: not something a person changed, so never a reason to keep or skip a field */
const STAMP_FIELDS = new Set(['updatedAt', 'updatedBy', 'createdAt', 'createdBy']);
const sameValue = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export interface Position {
  pageId: ID;
  parentId?: ID | null;
  /** insert after this sibling (null = first) */
  after?: ID | null;
  /** insert before this sibling */
  before?: ID | null;
  /** default: append at end */
}

/** one incoming relationship of a page: the pages of `collection` whose page-link property `field` points at it */
export interface RelationGroup {
  collection: Collection;
  field: Field;
  pages: Page[];
}

/** what renaming a tag changes: lines (their `#tags` and `{{query}}` macros), tag properties, and the pages they're on */
export interface TagRenameCount {
  lines: number;
  properties: number;
  pages: number;
}

export interface NewBlock {
  taskProgress?: Block['taskProgress'];
  illustration?: Block['illustration'];
  columns?: Block['columns'];
  text?: string;
  type?: BlockType;
  level?: number | null;
  status?: TaskStatus | null;
  lang?: string | null;
  url?: string | null;
  html?: string | null;
  collapsed?: boolean | null;
  props?: Record<string, string> | null;
  /** an image's natural size */
  w?: number | null;
  h?: number | null;
  id?: ID;
}

export class Workspace {
  private tx: Op[] | null = null;
  private txUndo: UndoEntry | null = null;
  private localFields = new WeakMap<Record<string, string>, Map<string, FieldGuard>>();
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  /** group consecutive text edits on the same block into one undo step */
  private lastUndoKey: string | null = null;
  private lastUndoAt = 0;
  private replaying = false;
  private untracking = false;
  private restricted = false;
  /** An acting agent may narrow the current member's permissions, never widen them. */
  get readOnly() {
    return this.restricted || this.inheritReadOnly();
  }
  set readOnly(value: boolean) {
    this.restricted = value;
  }
  /** while set, everything created is marked as this starter content (shared/seed) */
  seed: SeedSet | null = null;

  constructor(
    public readonly store: Store,
    public readonly clock: HLC,
    public actor: Actor,
    private sink: Sink,
    public getMembers: () => Member[] = () => [],
    private inheritReadOnly: () => boolean = () => false,
  ) {
    store.observer = (t) => clock.observe(t);
  }

  get members() {
    return this.getMembers();
  }

  /** the person an actor works for: agents ("agent:<userId>:<client>") act on behalf of a user */
  get principal(): string {
    const id = this.actor.id;
    return id.startsWith('agent:') ? id.split(':')[1] : id;
  }

  // ---------------- transactions ----------------

  transact<T>(fn: () => T, label?: string): T {
    if (this.tx) return fn();
    this.tx = [];
    this.txUndo = { ops: [], redo: [], label, guards: new Set(), created: new Set() };
    let result: T;
    try {
      result = this.store.batch(fn);
    } finally {
      const ops = this.tx;
      const undo = this.txUndo!;
      this.tx = null;
      this.txUndo = null;
      if (ops.length) {
        this.sink(ops);
        if (!this.replaying && !this.untracking) {
          this.pushUndo(undo, label);
          this.lastChange = this.undoStack.at(-1) ?? null;
        }
      }
    }
    return result!;
  }

  private lastChange: UndoEntry | null = null;

  /**
   * Run `fn` as one undo step and return the change it made, so it can be reversed on its own later
   * (`revert`), whatever has been done since. By default nothing merges into it.
   * Typing supplies a group and gets the same change back while the group continues.
   */
  record<T>(fn: () => T, group?: string): { result: T; change: Change | null } {
    if (this.tx) return { result: fn(), change: null };
    this.lastChange = null;
    const result = this.transact(fn, group);
    return { result, change: this.lastChange };
  }

  /**
   * Reverse one change and nothing else: a toast's Undo after other edits. Each field it wrote goes back to
   * what it was before, unless something has changed that field since (that later edit wins and stays). The
   * change leaves the undo and redo stacks, so ⌘Z doesn't reverse it a second time. Returns how many fields
   * went back, as writes: 0 when everything it did has been changed since, or undone already.
   */
  revert(c: Change): number {
    if (this.readOnly || !this.undoStack.includes(c) || this.hasDependents(c)) return 0;
    const key = (k: EntityKind, id: ID, f: string) => `${k}\u0000${id}\u0000${f}`;
    // what the change left each field at, and which of those have moved on since
    const left = new Map<string, unknown>();
    for (const op of c.redo) for (const [f, v] of Object.entries(op.f)) left.set(key(op.k, op.id, f), v);
    const moved = new Set<string>();
    for (const op of c.redo) {
      const cur = (this.store.map(op.k) as unknown as Map<ID, Record<string, unknown>>).get(op.id);
      for (const f of Object.keys(op.f)) if (!STAMP_FIELDS.has(f) && !sameValue(fieldValue(op.k, cur, f), left.get(key(op.k, op.id, f)))) moved.add(key(op.k, op.id, f));
    }
    const restore = [...c.ops].reverse();
    if (!this.validOutlineAfter(restore, (id, name) => !moved.has(key('block', id, name)))) return 0;
    let n = 0;
    this.replaying = true;
    try {
      this.transact(() => {
        // newest first, as undo does, so each field ends at the value from before the change
        for (const op of restore) {
          const cur = (this.store.map(op.k) as unknown as Map<ID, Record<string, unknown>>).get(op.id);
          const f: Record<string, unknown> = {};
          // a field that already reads as it did before (the change wrote it unchanged) needs no write
          for (const [name, v] of Object.entries(op.f)) if (!STAMP_FIELDS.has(name) && !moved.has(key(op.k, op.id, name)) && !sameValue(fieldValue(op.k, cur, name), v)) f[name] = v;
          if (Object.keys(f).length) {
            this.write(op.k, op.id, f);
            n++;
          }
        }
      });
    } finally {
      this.replaying = false;
    }
    this.undoStack = this.undoStack.filter((u) => u !== c);
    this.redoStack = this.redoStack.filter((u) => u !== c);
    this.lastUndoKey = null;
    return n;
  }

  /**
   * Writes that aren't a step anyone took, so undo passes over them: what an upload learns after its line
   * was made (an image's size, that it has finished). They sync like any other write.
   */
  untracked<T>(fn: () => T): T {
    if (this.tx) throw new Error('untracked() inside a transaction');
    this.untracking = true;
    try {
      return this.transact(fn);
    } finally {
      this.untracking = false;
    }
  }

  private pushUndo(u: UndoEntry, label?: string) {
    if (!u.ops.length) return;
    const now = Date.now();
    if (label && label === this.lastUndoKey && now - this.lastUndoAt < 1500 && this.undoStack.length && this.isCurrent(this.undoStack[this.undoStack.length - 1])) {
      // merge: keep the oldest inverse values, newest redo values
      const prev = this.undoStack[this.undoStack.length - 1];
      for (const op of u.ops) {
        const existing = prev.ops.find((o) => o.k === op.k && o.id === op.id);
        if (existing) {
          for (const [k, v] of Object.entries(op.f)) if (!(k in existing.f)) existing.f[k] = v;
        } else prev.ops.push(op);
      }
      for (const guard of u.guards) prev.guards.add(guard);
      for (const key of u.created) prev.created.add(key);
      prev.redo.push(...u.redo);
    } else {
      this.undoStack.push(u);
      if (this.undoStack.length > 200) this.undoStack.shift();
    }
    this.lastUndoKey = label ?? null;
    this.lastUndoAt = now;
    this.redoStack = [];
  }

  private write(k: EntityKind, id: ID, f: Record<string, unknown>) {
    if (this.readOnly) throw new ReadOnlyError();
    const clean: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(f)) if (v !== undefined) clean[key] = shaped(k, id, key, v);
    if (k === 'page') delete clean.propsBase; // snapshot clock, never a user edit
    if (!Object.keys(clean).length) return;
    const run = () => {
      const prev = (this.store.map(k) as unknown as Map<ID, Record<string, unknown>>).get(id);
      // Bulk changes (collection moves, restores and tag renames) only own the keys they changed.
      if (k === 'page' && prev && 'props' in clean) {
        const props = (clean.props ?? {}) as Record<string, unknown>;
        delete clean.props;
        for (const name of new Set([...Object.keys(prev.props ?? {}), ...Object.keys(props)])) {
          const field = propField(name);
          const value = Object.hasOwn(props, name) ? props[name] : null;
          if (!sameValue(fieldValue(k, prev, field), value)) clean[field] = value;
        }
        if (!Object.keys(clean).length) return;
      }
      // every status change, from any path, records when the task closed and its time in progress;
      // replays (undo, redo) and writes that set these themselves carry their own values
      if (k === 'block' && prev && 'status' in clean && !this.replaying && !('closedAt' in clean) && !('timeLog' in clean)) {
        Object.assign(clean, statusTiming(prev as unknown as Block, clean.status as TaskStatus | null, Date.now()));
      }
      if (this.txUndo) {
        const inv: Record<string, unknown> = {};
        for (const key of Object.keys(clean)) inv[key] = fieldValue(k, prev, key) ?? null;
        if (!prev) {
          inv.deleted = true;
          this.txUndo.created.add(k + ':' + id);
        }
        this.txUndo.ops.push({ k, id, f: inv });
        this.txUndo.redo.push({ k, id, f: clean });
      }
      const op: Op = { k, id, f: clean, t: this.clock.now(), a: this.actor.id };
      const before = this.store.clocks.get(k + ':' + id);
      const fields = (before && this.localFields.get(before)) ?? new Map<string, FieldGuard>();
      // A replay that deletes a restored line must also protect its content, even when the
      // delete itself only toggled the tombstone.
      const watched = clean.deleted && before ? new Set([...Object.keys(clean), ...Object.keys(before)]) : Object.keys(clean);
      // Test ownership before merge mutates the clock record in place.
      for (const name of watched) {
        const guard = fields.get(name);
        if (guard && !current(guard)) fields.delete(name);
      }
      const editProps = k === 'page' && Object.keys(clean).some(isProp);
      const wholeMap = editProps && fields.get('props');
      const ownsMap = wholeMap && current(wholeMap);
      this.store.applyOps([op], 'local');
      const clocks = this.store.clocks.get(k + ':' + id)!;
      if (wholeMap && ownsMap) wholeMap.expected = clocks.props;
      this.localFields.set(clocks, fields);
      for (const name of watched) {
        const guard = fields.get(name) ?? { clocks, name, expected: clocks[name] };
        guard.expected = clocks[name];
        fields.set(name, guard);
        this.txUndo?.guards.add(guard);
      }
      // Older readers need the full map, but it must never be an undo or redo target for this edit.
      this.tx!.push(editProps ? { ...op, f: { ...clean, props: this.store.pages.get(id)!.props } } : op);
    };
    if (this.tx) run();
    else this.transact(run);
  }

  /** low-level field write (imports, reverts) */
  writeRaw(k: EntityKind, id: ID, f: Record<string, unknown>) {
    this.write(k, id, f);
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  /** the pages the last undo or redo changed, so the app can say where when it's off screen */
  replayedPages: ID[] = [];

  private pagesOf(u: UndoEntry): ID[] {
    const out = new Set<ID>();
    for (const op of u.ops) {
      if (op.k === 'page') out.add(op.id);
      else if (op.k === 'block') {
        const pid = this.store.blocks.get(op.id)?.pageId;
        if (pid) out.add(pid);
      }
    }
    return [...out];
  }

  private isCurrent(entry: UndoEntry) {
    for (const guard of entry.guards) if (!STAMP_FIELDS.has(guard.name) && !current(guard)) return false;
    return true;
  }

  // A new child or discussion is a separate entity. No field of its parent needs to change.
  private hasDependents(entry: UndoEntry) {
    if (!entry.created.size) return false;
    const moved = new Set(entry.ops.filter(o => o.k === 'block' && 'parentId' in o.f).map(o => o.id));
    const relocated = new Set(entry.ops.filter(o => o.k === 'block' && 'pageId' in o.f).map(o => o.id));
    for (const key of entry.created) {
      const id = key.slice(key.indexOf(':') + 1);
      if (key.startsWith('block:')) {
        const b = this.store.block(id);
        if (b && (this.store.threadStarts({ blockId: id }).length ||
          this.store.childrenOf(b.pageId, id).some(child => !entry.created.has('block:' + child.id) &&
            !moved.has(child.id)))) return true;
      } else if (key.startsWith('page:')) {
        if (this.store.threadStarts({ pageId: id }).length ||
          this.store.blocksOfPage(id).some(b => !entry.created.has('block:' + b.id) &&
            !relocated.has(b.id))) return true;
      } else if (key.startsWith('collection:') && this.store.pagesIn(id).some(p => !entry.created.has('page:' + p.id))) return true;
    }
    return false;
  }

  // A collaborator can change the destination without touching any field we
  // recorded. Check the final tree, since a step may also restore the parent
  // or move it out of the way. Refuse before writing even the first field.
  private validOutlineAfter(ops: UndoEntry['ops'], keep?: (id: ID, field: string) => boolean): boolean {
    const changed = new Map<ID, Block>();
    const after = (id: ID) => changed.get(id) ?? this.store.blocks.get(id);
    for (const { k, id, f } of ops) {
      if (k !== 'block') continue;
      for (const field of ['parentId', 'pageId', 'deleted']) {
        if (!(field in f) || (keep && !keep(id, field))) continue;
        const b = after(id);
        if (!b) return false;
        changed.set(id, { ...b, [field]: f[field] });
      }
    }
    const checked = new Set<ID>();
    for (const [id, b] of changed) {
      const before = this.store.blocks.get(id)!;
      // A newly attached child would be stranded by a delete or cross-page move.
      if (b.deleted || b.pageId !== before.pageId) {
        for (const child of this.store.childrenOf(before.pageId, id)) {
          if (!changed.has(child.id)) return false;
        }
      }
      if (b.deleted) continue;
      const path = new Set<ID>();
      let line = b;
      while (line.parentId && !checked.has(line.id)) {
        if (path.has(line.id)) return false;
        path.add(line.id);
        const parent = after(line.parentId);
        if (!parent || parent.deleted || parent.pageId !== line.pageId) return false;
        line = parent;
      }
      for (const visited of path) checked.add(visited);
    }
    return true;
  }

  /** Identity of the step just replayed, for local editor state attached to a recorded change. */
  replayedChange: Change | null = null;
  replayConflict = false;

  private replay(redo: boolean): boolean {
    this.replayedChange = null;
    this.replayedPages = [];
    this.replayConflict = false;
    if (this.readOnly) return false;
    const entry = (redo ? this.redoStack : this.undoStack).pop();
    if (!entry) return false;
    this.lastUndoKey = null;
    // Refuse the step as a unit. Half a split, move or merge can orphan an entire branch.
    const ops = redo ? entry.redo : [...entry.ops].reverse();
    if (!this.isCurrent(entry) || (!redo && this.hasDependents(entry)) || !this.validOutlineAfter(ops)) {
      this.replayConflict = true;
      return false;
    }
    this.replayedPages = this.pagesOf(entry);
    const staleStamps = new Set([...entry.guards].filter(g => !current(g)).map(g => g.clocks));
    this.replaying = true;
    try {
      this.transact(() => {
        for (const op of ops) {
          const clocks = this.store.clocks.get(op.k + ':' + op.id)!;
          const patch = staleStamps.has(clocks)
            ? Object.fromEntries(Object.entries(op.f).filter(([name]) => !STAMP_FIELDS.has(name)))
            : op.f;
          this.write(op.k, op.id, patch);
        }
      });
    } finally {
      this.replaying = false;
    }
    (redo ? this.undoStack : this.redoStack).push(entry);
    this.replayedChange = entry;
    return true;
  }

  undo(): boolean {
    return this.replay(false);
  }

  redo(): boolean {
    return this.replay(true);
  }

  private stamp(isNew: boolean, seedable = true) {
    const now = Date.now();
    return isNew
      ? { createdAt: now, updatedAt: now, createdBy: this.actor.id, updatedBy: this.actor.id, ...(seedable && this.seed ? { seed: this.seed } : {}) }
      : { updatedAt: now, updatedBy: this.actor.id };
  }

  /** touch a page's modified time (content edits) */
  private touchPage(pageId: ID) {
    if (this.store.pages.has(pageId)) this.write('page', pageId, this.stamp(false));
  }

  // ---------------- collections ----------------

  createCollection(input: Partial<Collection> & { name: string }): Collection {
    const id = input.id ?? uid();
    const first = this.store.liveCollections()[0];
    const fields = input.fields ?? [];
    const views: View[] = input.views ?? [
      { id: uid(8), label: 'List', type: 'list', sortFieldId: 'modified', sortDir: 'desc', showPreviews: true },
      { id: uid(8), label: 'Table', type: 'table', fieldIds: fields.map((f) => f.id), sortFieldId: 'title', sortDir: 'asc' },
    ];
    this.write('collection', id, {
      name: input.name,
      icon: input.icon ?? 'ti-folder',
      description: input.description ?? null,
      itemName: input.itemName ?? null,
      kind: input.kind ?? 'normal',
      fields,
      views,
      sidebar: input.sidebar ?? { display: 'list', sortFieldId: 'modified', sortDir: 'desc' },
      related: input.related ?? null,
      code: input.code ?? null,
      css: input.css ?? null,
      order: input.order ?? between(null, first?.order ?? null),
      docMode: input.docMode ?? null,
      template: input.template ?? null,
      deleted: null,
      ...this.stamp(true),
    });
    return this.store.collections.get(id)!;
  }

  updateCollection(id: ID, patch: Partial<Collection>) {
    if (id === AGENTS_COLLECTION && (patch.deleted || patch.sidebar?.display === 'hidden')) return;
    const { id: _ignore, codeBy: _by, ...rest } = patch;
    // a collection's code has an author of its own, apart from whoever last renamed it or added a property
    const code = 'code' in rest || 'css' in rest ? { codeBy: this.actor.id } : {};
    const was = this.store.collection(id)?.name;
    this.transact(() => {
      this.write('collection', id, { ...rest, ...code, ...this.stamp(false) });
      if (was && rest.name && rest.name !== was) this.renameInQueries(was, rest.name);
    });
  }

  /** Queries name a collection rather than hold its id, so a rename follows through to all of them: live
      queries and charts on pages (trashed ones too), views' filters, related queries and saved searches. */
  private renameInQueries(from: string, to: string) {
    // another collection still has the name: queries may mean that one
    if (this.store.collectionByName(from)) return;
    for (const b of [...this.store.blocks.values()]) {
      if (b.deleted || !b.text) continue;
      const chart = b.type === 'code' && b.lang?.toLowerCase() === CHART_LANG;
      if (!chart && !this.store.refsOf(b.id)?.macros.some((m) => m.name === 'query')) continue;
      const text = (chart ? renameCollectionInChart : renameCollectionInText)(b.text, from, to);
      if (text !== null) this.write('block', b.id, { text, ...this.stamp(false) });
    }
    for (const c of this.store.collections.values()) {
      if (c.deleted) continue;
      const views = c.views.map((v) => {
        const query = v.query ? renameCollectionInQuery(v.query, from, to) : null;
        return query === null ? v : { ...v, query };
      });
      const related = c.related ? renameCollectionInQuery(c.related, from, to) : null;
      const patch = { ...(views.some((v, i) => v !== c.views[i]) ? { views } : {}), ...(related === null ? {} : { related }) };
      if (Object.keys(patch).length) this.write('collection', c.id, { ...patch, ...this.stamp(false) });
    }
    for (const s of this.store.settings.values()) {
      if (s.deleted || !s.id.startsWith(savedSearchesSetting(''))) continue;
      let changed = false;
      const saved = parseSaved(s.value).map((x) => {
        const q = renameCollectionInQuery(x.q, from, to);
        if (q === null) return x;
        changed = true;
        return { ...x, q };
      });
      if (changed) this.setSetting(s.id, saved);
    }
  }

  addField(collectionId: ID, field: Partial<Field> & { label: string; type: Field['type'] }): Field {
    const c = this.store.collection(collectionId);
    if (!c) throw new Error('No such collection');
    const f: Field = { id: field.id ?? slug(field.label) + '_' + uid(4), ...field } as Field;
    if (f.type === 'choice' && !f.choices) f.choices = [];
    const views = c.views.map((v) => (v.type === 'table' ? { ...v, fieldIds: [...(v.fieldIds ?? []), f.id] } : v));
    this.updateCollection(collectionId, { fields: [...c.fields, f], views });
    return f;
  }

  updateField(collectionId: ID, fieldId: string, patch: Partial<Field>) {
    const c = this.store.collection(collectionId);
    if (!c) return;
    this.updateCollection(collectionId, { fields: c.fields.map((f) => (f.id === fieldId ? { ...f, ...patch, id: f.id } : f)) });
  }

  /** Add an option to a choice property, read from the store as it is now (a field object held
      since earlier would drop options added in between). The id comes from the label but never
      repeats one already taken, so a new option can't stand in for an old one. */
  addChoice(collectionId: ID, fieldId: string, label: string): Choice {
    const f = this.store.collection(collectionId)?.fields.find((x) => x.id === fieldId);
    if (!f) throw new Error('No such property');
    if (isAgentChoice(collectionId, fieldId) && fieldId === AGENT_FIELDS.via) throw new Error('Choose Sage or MCP event.');
    if (isAgentChoice(collectionId, fieldId)) throw new Error(fieldId === AGENT_FIELDS.reasoning
      ? 'Choose a supported reasoning level.'
      : 'Choose a Workers AI model or an OpenAI model with a server key.');
    const choices = f.choices ?? [];
    const base = slug(label) || uid(4);
    let id = base;
    for (let n = 2; choices.some((c) => c.id === id); n++) id = base + '_' + n;
    const choice: Choice = { id, label, color: CHOICE_COLORS[choices.length % CHOICE_COLORS.length] };
    this.updateField(collectionId, fieldId, { choices: [...choices, choice] });
    return choice;
  }

  removeField(collectionId: ID, fieldId: string) {
    const c = this.store.collection(collectionId);
    if (!c) return;
    this.updateCollection(collectionId, {
      fields: c.fields.filter((f) => f.id !== fieldId),
      views: c.views.map((v) => ({ ...v, fieldIds: v.fieldIds?.filter((x) => x !== fieldId) })),
    });
  }

  addView(collectionId: ID, view: Partial<View> & { type: View['type'] }): View {
    const c = this.store.collection(collectionId);
    if (!c) throw new Error('No such collection');
    const v: View = { id: uid(8), label: view.label ?? cap(view.type), ...view } as View;
    if (v.type === 'table' && !v.fieldIds) v.fieldIds = c.fields.map((f) => f.id);
    if (v.type === 'board' && !v.groupFieldId) v.groupFieldId = c.fields.find((f) => f.type === 'choice')?.id;
    if (v.type === 'calendar' && !v.dateFieldId) v.dateFieldId = c.fields.find((f) => f.type === 'datetime')?.id;
    this.updateCollection(collectionId, { views: [...c.views, v] });
    return v;
  }

  updateView(collectionId: ID, viewId: string, patch: Partial<View>) {
    const c = this.store.collection(collectionId);
    if (!c) return;
    this.updateCollection(collectionId, { views: c.views.map((v) => (v.id === viewId ? { ...v, ...patch, id: v.id } : v)) });
  }

  removeView(collectionId: ID, viewId: string) {
    const c = this.store.collection(collectionId);
    if (!c || c.views.length <= 1) return;
    this.updateCollection(collectionId, { views: c.views.filter((v) => v.id !== viewId) });
  }

  /** Its pages go with it without being trashed themselves: restoring the collection brings back every page in it
      that wasn't trashed on its own. */
  trashCollection(id: ID) {
    if (id === AGENTS_COLLECTION) return;
    this.write('collection', id, { deleted: true, trashedAt: Date.now(), trashedBy: this.actor.id, ...this.stamp(false) });
  }

  restoreCollection(id: ID) {
    this.write('collection', id, { deleted: null, trashedAt: null, trashedBy: null, ...this.stamp(false) });
  }

  // ---------------- pages ----------------

  defaultCollection(): Collection | undefined {
    const id = this.store.setting<string>('defaultCollection');
    return this.store.collection(id) ?? this.store.liveCollections().find((c) => c.kind === 'normal');
  }

  createPage(input: {
    collectionId?: ID;
    title: string;
    props?: Record<string, unknown>;
    parentId?: ID | null;
    icon?: string | null;
    banner?: string | null;
    journalDate?: string | null;
    journalUser?: string | null;
    markdown?: string;
    id?: ID;
    docMode?: boolean | null;
  }): Page {
    const collectionId = input.collectionId ?? this.defaultCollection()?.id;
    if (!collectionId) throw new Error('No collection to create the page in');
    const c = this.store.collection(collectionId);
    const id = input.id ?? uid();
    const template = c?.template;
    return this.transact(() => {
      const props: Record<string, unknown> = {};
      if (input.props && c) for (const [k, v] of Object.entries(input.props)) {
        const f = this.resolveField(c, k);
        props[f?.id ?? k] = f ? this.normalizeValue(f, v) : v;
      }
      // the collection's template fills in whatever the creator didn't say
      if (template?.props && c) for (const [k, v] of Object.entries(template.props)) {
        const f = this.resolveField(c, k);
        const key = f?.id ?? k;
        if (!(key in props)) props[key] = templateValue(v);
      }
      this.write('page', id, {
        collectionId,
        title: input.title,
        props,
        parentId: input.parentId ?? null,
        icon: input.icon ?? template?.icon ?? null,
        banner: input.banner ?? null,
        journalDate: input.journalDate ?? null,
        journalUser: input.journalUser ?? null,
        docMode: input.docMode ?? c?.docMode ?? null,
        deleted: null,
        ...this.stamp(true),
      });
      const markdown = input.markdown ?? template?.markdown;
      if (markdown) this.insertMarkdown(id, markdown);
      return this.store.pages.get(id)!;
    }, 'createPage');
  }

  updatePage(id: ID, patch: Partial<Page>) {
    const p = this.store.pages.get(id);
    if (!p) throw new Error('No such page');
    // every path that re-parents a page (the menu, agents, imports) refuses a loop of sub-pages
    if (patch.parentId && !canNestUnder(this.store, id, patch.parentId)) throw new Error('A page can’t be a sub-page of itself or of one of its own sub-pages');
    this.transact(() => {
      const { id: _i, ...rest } = patch;
      if (rest.title !== undefined && rest.title !== p.title) this.renameLinks(p.title, rest.title);
      this.write('page', id, { ...rest, ...this.stamp(false) });
    });
  }

  renamePage(id: ID, title: string) {
    this.updatePage(id, { title });
  }

  private renameLinks(oldTitle: string, newTitle: string) {
    if (!oldTitle || this.store.pagesByTitle(oldTitle).length > 1) return;
    // `#[[Title]]` links to the page too, but it's indexed as a tag
    const lines = new Set([...this.store.linkingBlocks({ pageTitle: oldTitle }), ...this.store.linkingBlocks({ tag: oldTitle })]);
    for (const b of lines) {
      const t = renamePageLinks(b.text, oldTitle, newTitle);
      if (t !== null) this.write('block', b.id, { text: t, ...this.stamp(false) });
    }
  }

  /**
   * Rename tag `from` to `to` everywhere, in one undo step: every line's `#from` (as the parser finds it, so
   * not in code or an address), tags nested under it (`from/x` becomes `to/x`), `{{query}}` macros and saved
   * view filters that ask for it, and tag-property values. Case doesn't matter, as in the index. A `to` that's
   * already a tag merges the two. Lines on trashed pages change too, so restoring one doesn't bring the old tag back.
   */
  renameTag(from: string, to: string): TagRenameCount {
    const problem = tagNameProblem(to);
    if (problem) throw new Error(problem);
    if (!from || from === to) return { lines: 0, properties: 0, pages: 0 };
    const plan = this.tagRenamePlan(from, to);
    this.transact(() => {
      for (const [id, text] of plan.blocks) this.write('block', id, { text, ...this.stamp(false) });
      for (const [id, props] of plan.props) this.write('page', id, { props, ...this.stamp(false) });
      for (const [id, views] of plan.views) this.write('collection', id, { views, ...this.stamp(false) });
    });
    return plan.count;
  }

  /** what `renameTag(from, …)` would change, before a new name is chosen */
  tagUsage(from: string): TagRenameCount & { nested: number } {
    // any name that isn't `from` changes the same lines; `\u0001` can't be in a tag, so nothing matches it by accident
    const { count } = this.tagRenamePlan(from, '\u0001');
    const nested = new Set(this.store.blocksUnderTag(from).flatMap((b) => (this.store.refsOf(b.id)?.tags ?? []).map(tagKey)));
    for (const p of this.store.pages.values()) for (const t of this.tagValues(p)) nested.add(tagKey(t));
    return { ...count, nested: [...nested].filter((t) => t !== tagKey(from) && underTag(t, from)).length };
  }

  private tagValues(p: Page): string[] {
    const c = this.store.collection(p.collectionId);
    const out: string[] = [];
    for (const f of c?.fields ?? []) if (f.type === 'tag') for (const v of [p.props?.[f.id] ?? []].flat()) out.push(String(v).replace(/^#/, ''));
    return out;
  }

  private tagRenamePlan(from: string, to: string) {
    const blocks = new Map<ID, string>();
    const pages = new Set<ID>();
    const consider = (b: Block) => {
      if (blocks.has(b.id) || b.type === 'code') return;
      const text = renameTagInText(b.text ?? '', from, to);
      if (text === null) return;
      blocks.set(b.id, text);
      pages.add(b.pageId);
    };
    for (const b of this.store.blocksUnderTag(from)) consider(b);
    // `{{query #from}}` isn't a tag on its line, so those lines aren't in the tag index
    for (const b of this.store.blocks.values()) if (!b.deleted && this.store.refsOf(b.id)?.macros.some((m) => m.name === 'query' && m.arg.includes('#'))) consider(b);

    const props = new Map<ID, Record<string, unknown>>();
    let properties = 0;
    for (const p of this.store.pages.values()) {
      const c = this.store.collection(p.collectionId);
      if (!c || !p.props) continue;
      let next: Record<string, unknown> | null = null;
      for (const f of c.fields) {
        if (f.type !== 'tag' || p.props[f.id] === undefined) continue;
        const was = [p.props[f.id]].flat().map(String);
        if (!was.some((v) => renamedTag(v.replace(/^#/, ''), from, to) !== null)) continue;
        // renaming onto a tag the page already has leaves it once
        const seen = new Set<string>();
        const now: string[] = [];
        for (const v of was) {
          const t = renamedTag(v.replace(/^#/, ''), from, to) ?? v;
          if (!seen.has(tagKey(t))) (seen.add(tagKey(t)), now.push(t));
        }
        properties++;
        next ??= { ...p.props };
        next[f.id] = Array.isArray(p.props[f.id]) ? now : now[0];
      }
      if (next) (props.set(p.id, next), pages.add(p.id));
    }

    const views = new Map<ID, View[]>();
    for (const c of this.store.collections.values()) {
      let changed = false;
      const vs = c.views.map((v) => {
        const q = v.query ? renameTagInQuery(v.query, from, to) : null;
        if (q === null) return v;
        changed = true;
        return { ...v, query: q };
      });
      if (changed) views.set(c.id, vs);
    }
    return { blocks, props, views, count: { lines: blocks.size, properties, pages: pages.size } };
  }

  setProp(pageId: ID, fieldIdOrLabel: string, value: unknown) {
    const p = this.store.page(pageId);
    if (!p) throw new Error('No such page');
    const c = this.store.collection(p.collectionId);
    const f = c ? this.resolveField(c, fieldIdOrLabel) : undefined;
    const key = f?.id ?? fieldIdOrLabel;
    const v = f ? this.normalizeValue(f, value) : value;
    const clear = v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
    this.write('page', pageId, { [propField(key)]: clear ? null : v, ...this.stamp(false) });
  }

  resolveField(c: Collection, idOrLabel: string): Field | undefined {
    const l = idOrLabel.toLowerCase();
    return c.fields.find((f) => f.id === idOrLabel) ?? c.fields.find((f) => f.label.toLowerCase() === l);
  }

  /** convert user/agent-provided values (labels, names, natural dates) to stored values */
  normalizeValue(f: Field, value: unknown): unknown {
    if (value === null || value === undefined || value === '') return null;
    const many = f.many || f.type === 'tag';
    const arr = Array.isArray(value) ? value : many && typeof value === 'string' && f.type !== 'text' ? value.split(/\s*,\s*/).filter(Boolean) : [value];
    let choices = f.choices ?? []; // grows as options are created, so a label given twice is created once
    const one = (v: unknown): unknown => {
      switch (f.type) {
        case 'number': {
          const n = typeof v === 'number' ? v : Number(String(v).replace(/[^0-9.eE+-]/g, ''));
          return Number.isFinite(n) ? n : null;
        }
        case 'checkbox':
          return v === true || ['true', 'yes', '1', 'checked', 'on'].includes(String(v).toLowerCase());
        case 'choice': {
          const s = String(v);
          const ch = choices.find((c) => c.id === s || c.label.toLowerCase() === s.toLowerCase());
          if (ch) return ch.id;
          // create the option on the fly
          const c = [...this.store.collections.values()].find((c) => c.fields.some((x) => x.id === f.id));
          if (!c) return slug(s) || s;
          const created = this.addChoice(c.id, f.id, s);
          choices = [...choices, created];
          return created.id;
        }
        case 'user': {
          const s = String(v).replace(/^@/, '').toLowerCase();
          const m = this.members.find((m) => m.id === v || m.handle.toLowerCase() === s || m.name.toLowerCase() === s || m.email?.toLowerCase() === s || (s === 'me' && m.id === this.actor.id));
          return m?.id ?? String(v);
        }
        case 'record': {
          const s = String(v).replace(/^\[\[|\]\]$/g, '');
          if (this.store.page(s)) return s;
          let p = this.store.pagesByTitle(s).find((p) => !f.filterCollection || p.collectionId === f.filterCollection);
          if (!p) p = this.createPage({ title: s, collectionId: f.filterCollection ?? undefined });
          return p.id;
        }
        case 'datetime': {
          const s = String(v);
          if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
          const r = parseDate(s);
          if (!r) return s;
          if (r.time) {
            const h = Math.floor(r.time.from / 60);
            const m = r.time.from % 60;
            return `${r.from}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
          }
          return r.from;
        }
        case 'tag':
          return String(v).replace(/^#/, '');
        default:
          return String(v);
      }
    };
    const vals = arr.map(one).filter((x) => x !== null && x !== undefined && x !== '');
    if (many) return vals;
    return vals[0] ?? null;
  }

  /** a page's live sub-pages, at every depth, parents before their children */
  subPagesOf(id: ID): Page[] {
    const kids = new Map<ID, Page[]>();
    for (const p of this.store.pages.values()) {
      if (p.deleted || !p.parentId) continue;
      const list = kids.get(p.parentId);
      if (list) list.push(p);
      else kids.set(p.parentId, [p]);
    }
    const out: Page[] = [];
    const seen = new Set<ID>([id]);
    const walk = (pid: ID) => {
      for (const k of kids.get(pid) ?? []) {
        if (seen.has(k.id)) continue; // a cycle in parentId must not loop
        seen.add(k.id);
        out.push(k);
        walk(k.id);
      }
    };
    walk(id);
    return out;
  }

  /** the pages in the trash because this one was trashed with its sub-pages */
  trashedWith(id: ID): Page[] {
    const out: Page[] = [];
    for (const p of this.store.pages.values()) if (p.deleted && p.trashedWith === id) out.push(p);
    return out;
  }

  /**
   * Move a page to the trash, recording when and by whom in the same write. With `withSubPages`, its live
   * sub-pages (at every depth) go too, each marked as trashed with it, so restoring it can bring them back.
   * Returns the ids trashed.
   */
  trashPage(id: ID, opts: { withSubPages?: boolean } = {}): ID[] {
    const p = this.store.pages.get(id);
    if (!p) return [];
    return this.transact(() => {
      const at = Date.now();
      const mark = { deleted: true, trashedAt: at, trashedBy: this.actor.id, ...this.stamp(false) };
      const done: ID[] = [];
      if (!p.deleted) {
        this.write('page', id, { ...mark, trashedWith: null });
        done.push(id);
      }
      if (opts.withSubPages)
        for (const k of this.subPagesOf(id)) {
          this.write('page', k.id, { ...mark, trashedWith: id });
          done.push(k.id);
        }
      return done;
    });
  }

  /**
   * Take a page out of the trash. With `withSubPages`, the pages trashed with it come back too. A page whose
   * collection is in the trash stays out of reach until the collection is restored. Returns the ids restored.
   */
  restorePage(id: ID, opts: { withSubPages?: boolean } = {}): ID[] {
    const p = this.store.pages.get(id);
    if (!p) return [];
    return this.transact(() => {
      const clear = { deleted: null, trashedAt: null, trashedBy: null, trashedWith: null, ...this.stamp(false) };
      const done: ID[] = [];
      if (p.deleted) {
        this.write('page', id, clear);
        done.push(id);
      }
      if (opts.withSubPages)
        for (const k of this.trashedWith(id)) {
          this.write('page', k.id, clear);
          done.push(k.id);
        }
      return done;
    });
  }

  movePageToCollection(id: ID, collectionId: ID) {
    const p = this.store.page(id);
    const target = this.store.collection(collectionId);
    if (!p || !target) throw new Error('Not found');
    const src = this.store.collection(p.collectionId);
    // map props by label so values survive; unknown ones are carried over
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(p.props ?? {})) {
      const srcField = src?.fields.find((f) => f.id === k);
      const dst = srcField ? target.fields.find((f) => f.label.toLowerCase() === srcField.label.toLowerCase() && f.type === srcField.type) : undefined;
      props[dst?.id ?? (srcField ? srcField.label : k)] = v;
    }
    this.write('page', id, { collectionId, props, ...this.stamp(false) });
  }

  /** the journal's collection, made (or restored) when missing */
  ensureJournalCollection(): Collection {
    let jc = this.store.journalCollection();
    if (!jc) jc = this.store.collections.get('journal') ?? this.createCollection({ id: 'journal', name: 'Journal', icon: 'ti-calendar-event', kind: 'journal', sidebar: { display: 'none' }, views: [{ id: 'v_list', label: 'Days', type: 'list', sortFieldId: 'created', sortDir: 'desc' }] });
    if (jc.deleted) this.restoreCollection(jc.id);
    return this.store.collections.get(jc.id)!;
  }

  /** get (or create) the journal page for a date and user */
  journal(date: string = todayIso(), userId: string = this.principal): Page {
    const existing = this.store.journalPage(date, userId);
    if (existing) return existing;
    const jc = this.ensureJournalCollection();
    const id = this.journalPageId(date, userId);
    const dead = this.store.pages.get(id);
    if (dead) {
      this.restorePage(id);
      return this.store.pages.get(id)!;
    }
    return this.createPage({ id, collectionId: jc.id, title: date, journalDate: date, journalUser: userId });
  }

  // ---------------- blocks ----------------

  private keyFor(pos: Position): string {
    const parentId = pos.parentId ?? null;
    const sibs = this.store.childrenOf(pos.pageId, parentId);
    if (pos.before !== undefined && pos.before !== null) {
      const i = sibs.findIndex((s) => s.id === pos.before);
      if (i >= 0) return between(sibs[i - 1]?.order ?? null, sibs[i].order);
    }
    if (pos.after !== undefined) {
      if (pos.after === null) return between(null, sibs[0]?.order ?? null);
      const i = sibs.findIndex((s) => s.id === pos.after);
      if (i >= 0) return between(sibs[i].order, sibs[i + 1]?.order ?? null);
    }
    return between(sibs[sibs.length - 1]?.order ?? null, null);
  }

  createBlock(pos: Position, input: NewBlock = {}): Block {
    const id = input.id && !this.store.blocks.has(input.id) ? input.id : uid();
    this.transact(() => {
      this.write('block', id, {
        pageId: pos.pageId,
        parentId: pos.parentId ?? null,
        order: this.keyFor(pos),
        text: input.text ?? '',
        type: input.type ?? 'text',
        level: input.level ?? null,
        status: input.type === 'task' ? (input.status ?? 'todo') : null,
        lang: input.lang ?? null,
        url: input.url ?? null,
        ...(input.html !== undefined ? { html: input.html } : {}),
        collapsed: input.collapsed ?? null,
        props: input.props ?? null,
        ...(input.columns ? { columns: input.columns } : {}),
        ...(input.illustration ? { illustration: input.illustration } : {}),
        ...(input.taskProgress ? { taskProgress: input.taskProgress } : {}),
        scheduled: null,
        deleted: null,
        ...(input.w && input.h ? { w: input.w, h: input.h } : {}),
        ...this.stamp(true),
      });
      this.touchPage(pos.pageId);
    }, 'createBlock');
    return this.store.blocks.get(id)!;
  }

  updateBlock(id: ID, patch: Partial<Block>, undoLabel?: string) {
    const b = this.store.blocks.get(id);
    if (!b) throw new Error('No such block ' + id);
    const { id: _i, pageId: _p, parentId: _pa, order: _o, ...rest } = patch;
    if (rest.type && rest.type !== 'heading') {
      if (b.taskProgress) rest.taskProgress = null;
      if (b.illustration) rest.illustration = null;
      if (b.columns) rest.columns = null;
    }
    if (rest.type === 'task' && !b.status && rest.status === undefined) rest.status = 'todo';
    this.transact(() => {
      this.write('block', id, { ...rest, ...this.stamp(false) });
      this.touchPage(b.pageId);
    }, undoLabel ?? 'edit:' + id);
  }

  /** create an HTML artifact block (512 KiB limit) */
  createArtifact(pos: Position, content: { title?: string; html: string }): Block {
    const html = String(content.html ?? '');
    if (html.length > MAX_ARTIFACT_BYTES) throw new Error(`Artifact HTML exceeds ${MAX_ARTIFACT_BYTES / 1024} KiB limit.`);
    return this.createBlock(pos, { type: 'artifact', text: (content.title ?? 'Artifact').trim() || 'Artifact', html });
  }

  /** replace an artifact block's HTML (and optionally its title) in place */
  updateArtifact(id: ID, content: { html?: string; title?: string }): Block {
    const b = this.store.block(id);
    if (!b) throw new Error('No such block ' + id);
    const patch: Partial<Block> = { type: 'artifact' };
    if (content.html !== undefined) {
      const html = String(content.html);
      if (html.length > MAX_ARTIFACT_BYTES) throw new Error(`Artifact HTML exceeds ${MAX_ARTIFACT_BYTES / 1024} KiB limit.`);
      patch.html = html;
    }
    if (content.title !== undefined) patch.text = content.title.trim() || 'Artifact';
    this.updateBlock(id, patch, 'artifact');
    return this.store.blocks.get(id)!;
  }

  setTaskStatus(id: ID, status: TaskStatus | null) {
    const b = this.store.block(id);
    if (!b) return;
    if (status === null) this.updateBlock(id, { type: 'text', status: null }, 'status');
    else this.updateBlock(id, { type: 'task', status }, 'status');
  }

  toggleTask(id: ID) {
    const b = this.store.block(id);
    if (!b) return;
    if (b.type !== 'task') this.setTaskStatus(id, 'todo');
    else this.setTaskStatus(id, b.status === 'done' ? 'todo' : 'done');
  }

  /** move a block (and its subtree) to a new position, possibly on another page */
  moveBlock(id: ID, pos: Position) {
    const b = this.store.block(id);
    if (!b) return;
    // A stale drop target may have been removed or moved to another page.
    if (pos.parentId) {
      if (pos.parentId === id || this.store.block(pos.parentId)?.pageId !== pos.pageId) return;
      if (this.store.ancestors(pos.parentId).some((a) => a.id === id)) return;
    }
    this.transact(() => {
      const order = this.keyFor({ ...pos });
      this.write('block', id, { pageId: pos.pageId, parentId: pos.parentId ?? null, order, ...this.stamp(false) });
      if (pos.pageId !== b.pageId) {
        for (const d of this.store.descendants(id)) this.write('block', d.id, { pageId: pos.pageId });
        // descendants were indexed under the old page; descendants() walks by parent so this is fine
        this.touchPage(b.pageId);
      }
      this.touchPage(pos.pageId);
    }, 'move');
  }

  /** delete block and its children */
  deleteBlock(id: ID) {
    const b = this.store.block(id);
    if (!b) return;
    this.transact(() => {
      // A large delete can span sync batches. Delete leaves first so no
      // intermediate batch looks like a live branch under a deleted parent.
      for (const d of this.store.descendants(id).reverse()) this.write('block', d.id, { deleted: true });
      this.write('block', id, { deleted: true, ...this.stamp(false) });
      this.touchPage(b.pageId);
    }, 'delete');
  }

  /** outliner indent: make the block (with its children) the last child of its previous sibling */
  indent(id: ID): boolean {
    const b = this.store.block(id);
    if (!b) return false;
    const sibs = this.store.childrenOf(b.pageId, b.parentId);
    const i = sibs.findIndex((s) => s.id === id);
    if (i <= 0) return false;
    const prev = sibs[i - 1];
    const kids = this.store.childrenOf(b.pageId, prev.id);
    this.transact(() => {
      if (prev.collapsed) this.write('block', prev.id, { collapsed: null });
      this.moveBlock(id, { pageId: b.pageId, parentId: prev.id, after: kids[kids.length - 1]?.id ?? null });
    }, 'indent');
    return true;
  }

  /** outliner outdent: move after the parent; following siblings stay with the parent (Logseq "logical outdenting" off) */
  outdent(id: ID): boolean {
    const b = this.store.block(id);
    if (!b?.parentId) return false;
    const parent = this.store.block(b.parentId);
    if (!parent) return false;
    this.transact(() => {
      // siblings after b become b's children so the visual order is preserved
      const sibs = this.store.childrenOf(b.pageId, b.parentId);
      const i = sibs.findIndex((s) => s.id === id);
      const following = sibs.slice(i + 1);
      this.moveBlock(id, { pageId: b.pageId, parentId: parent.parentId, after: parent.id });
      let last = this.store.childrenOf(b.pageId, id).slice(-1)[0]?.id ?? null;
      for (const f of following) {
        this.moveBlock(f.id, { pageId: b.pageId, parentId: id, after: last });
        last = f.id;
      }
    }, 'outdent');
    return true;
  }

  /** move a block up/down among its siblings (crossing into the neighbouring parent like Logseq) */
  shift(id: ID, dir: -1 | 1): boolean {
    const b = this.store.block(id);
    if (!b) return false;
    const sibs = this.store.childrenOf(b.pageId, b.parentId);
    const i = sibs.findIndex((s) => s.id === id);
    const j = i + dir;
    if (j >= 0 && j < sibs.length) {
      if (dir < 0) this.moveBlock(id, { pageId: b.pageId, parentId: b.parentId, before: sibs[j].id });
      else this.moveBlock(id, { pageId: b.pageId, parentId: b.parentId, after: sibs[j].id });
      return true;
    }
    // at the edge: hop out to the parent's level
    if (b.parentId) {
      const parent = this.store.block(b.parentId)!;
      if (dir < 0) this.moveBlock(id, { pageId: b.pageId, parentId: parent.parentId, before: parent.id });
      else this.moveBlock(id, { pageId: b.pageId, parentId: parent.parentId, after: parent.id });
      return true;
    }
    return false;
  }

  /** schedule a task on a journal day (Thymer: Cmd+Shift+J) */
  schedule(blockId: ID, date: string = todayIso(), userId: string = this.principal, on = true) {
    const b = this.store.block(blockId);
    if (!b) return;
    const jp = this.journal(date, userId);
    const cur = new Set(b.scheduled ?? []);
    if (on) cur.add(jp.id);
    else cur.delete(jp.id);
    this.updateBlock(blockId, { scheduled: [...cur] }, 'schedule');
  }

  // ---------------- markdown ----------------

  insertMarkdown(pageId: ID, md: string, at: { parentId?: ID | null; after?: ID | null } = {}): Block[] {
    const parsed = parseMarkdown(md);
    return this.insertNodes(pageId, parsed.nodes, at);
  }

  insertNodes(pageId: ID, nodes: MdNode[], at: { parentId?: ID | null; after?: ID | null } = {}): Block[] {
    const created: Block[] = [];
    this.transact(() => {
      const parentId = at.parentId ?? null;
      const sibs = this.store.childrenOf(pageId, parentId);
      let lo: string | null;
      let hi: string | null;
      if (at.after === undefined) {
        lo = sibs[sibs.length - 1]?.order ?? null;
        hi = null;
      } else if (at.after === null) {
        lo = null;
        hi = sibs[0]?.order ?? null;
      } else {
        const i = sibs.findIndex((s) => s.id === at.after);
        lo = sibs[i]?.order ?? null;
        hi = sibs[i + 1]?.order ?? null;
      }
      const keys = spread(lo, hi, nodes.length);
      const walk = (ns: MdNode[], parent: ID | null, ks: string[]) => {
        ns.forEach((n, idx) => {
          const id = n.id && !this.store.blocks.has(n.id) ? n.id : uid();
          this.write('block', id, {
            pageId,
            parentId: parent,
            order: ks[idx],
            text: n.text,
            type: n.type,
            level: n.level ?? null,
            status: n.type === 'task' ? (n.status ?? 'todo') : null,
            lang: n.lang ?? null,
            url: n.url ?? null,
            ...(n.html !== undefined ? { html: n.html } : {}),
            collapsed: null,
            props: null,
            scheduled: null,
            deleted: null,
            ...this.stamp(true),
          });
          created.push(this.store.blocks.get(id)!);
          if (n.children.length) walk(n.children, id, spread(null, null, n.children.length));
        });
      };
      walk(nodes, parentId, keys);
      this.touchPage(pageId);
    }, 'insert');
    return created;
  }

  /** replace a page's content with markdown; blocks carrying ^ids are updated in place */
  replaceContent(pageId: ID, md: string) {
    const parsed = parseMarkdown(md);
    const prior = this.store.blocksOfPage(pageId);
    // Compare with the representation the caller actually read. Markdown can describe a file
    // as a link or a literal "# Title" as a heading. Preserve the original fields in those cases.
    const original = new Map<ID, MdNode>();
    const index = (nodes: MdNode[], parent: ID | null) => {
      for (const n of nodes) {
        const b = n.id && this.store.block(n.id);
        if (!b || b.parentId !== parent || b.pageId !== pageId || original.has(b.id))
          throw new Error('This outline cannot round-trip through Markdown. Use update_block or insert_markdown instead.');
        original.set(b.id, n);
        index(n.children, b.id);
      }
    };
    index(parseMarkdown(this.pageMarkdown(pageId, { ids: true, frontmatter: false })).nodes, null);
    if (original.size !== prior.length) throw new Error('Missing block ids in this outline. Use update_block or insert_markdown instead.');
    // Validate the entire tree before opening a transaction. A repeated id could otherwise
    // become its own parent, and a moved or deleted id could be resurrected in the wrong place.
    const keep = new Set<ID>();
    const check = (nodes: MdNode[]) => {
      for (const n of nodes) {
        if (n.id) {
          const b = this.store.blocks.get(n.id);
          if (keep.has(n.id) || (b && (b.deleted || b.pageId !== pageId)))
            throw new Error('Duplicate, deleted or misplaced block id. Read the page again with get_page.');
          if (b && b.type !== original.get(b.id)?.type &&
              (n.type !== original.get(b.id)?.type || n.text !== original.get(b.id)?.text))
            throw new Error('This line has ambiguous Markdown. Use update_block to edit it.');
          keep.add(n.id);
        }
        check(n.children);
      }
    };
    check(parsed.nodes);
    // A missing closing fence can swallow other lines as code. An id still in the new
    // document must never silently become a deletion.
    const written = new Set(Array.from(md.matchAll(/\s\^([A-Za-z0-9_-]{6,})\s*$/gm), match => match[1]));
    if (prior.some(b => !keep.has(b.id) && written.has(b.id)))
      throw new Error('A block id was swallowed by Markdown formatting. Check indentation and closing fences.');
    this.transact(() => {
      let changed = false;
      const walk = (ns: MdNode[], parent: ID | null) => {
        const siblings = this.store.childrenOf(pageId, parent);
        const sameOrder = siblings.length === ns.length && ns.every((n, i) => siblings[i].id === n.id);
        const keys = sameOrder ? siblings.map(b => b.order) : spread(null, null, ns.length);
        ns.forEach((n, i) => {
          const existing = n.id ? this.store.block(n.id) : undefined;
          if (existing) {
            const old = original.get(existing.id)!;
            const fields: Partial<Block> = { parentId: parent, order: keys[i] };
            for (const name of ['text', 'type', 'level', 'status', 'lang', 'url', 'html'] as const) {
              if (old[name] !== n[name]) Object.assign(fields, { [name]: n[name] ?? null });
            }
            // Writing unchanged text would invalidate suggestions and claim someone else's work.
            const patch = Object.fromEntries(Object.entries(fields).filter(([key, value]) => !sameValue(existing[key as keyof Block], value)));
            if (Object.keys(patch).length) {
              this.write('block', existing.id, { ...patch, ...this.stamp(false) });
              changed = true;
            }
            walk(n.children, existing.id);
          } else {
            const [b] = this.insertNodes(pageId, [{ ...n, children: [] }], { parentId: parent });
            if (b.order !== keys[i]) this.write('block', b.id, { order: keys[i] });
            walk(n.children, b.id);
          }
        });
      };
      walk(parsed.nodes, null);
      // The Markdown index is parent-first. As in deleteBlock, remove leaves first.
      for (const id of [...original.keys()].reverse()) if (!keep.has(id)) {
        this.write('block', id, { deleted: true });
        changed = true;
      }
      if (parsed.frontmatter.title && parsed.frontmatter.title !== this.store.page(pageId)?.title) this.updatePage(pageId, { title: parsed.frontmatter.title });
      else if (changed) this.touchPage(pageId);
    }, 'replace');
  }

  tree(pageId: ID, rootId: ID | null = null): TreeBlock[] {
    const build = (parent: ID | null, seen: Set<ID>): TreeBlock[] =>
      this.store.childrenOf(pageId, parent).flatMap((b) => {
        if (seen.has(b.id)) return [];
        seen.add(b.id);
        return [{ id: b.id, type: b.type, text: b.text, status: b.status, level: b.level, url: b.url, lang: b.lang, html: b.html, children: build(b.id, seen) }];
      });
    return build(rootId, new Set());
  }

  pageMarkdown(pageId: ID, opts: { ids?: boolean; frontmatter?: boolean; flat?: boolean } = {}): string {
    const p = this.store.page(pageId) ?? this.store.pages.get(pageId);
    if (!p) throw new Error('No such page');
    const body = treeToMarkdown(this.tree(pageId), { ids: opts.ids, docMode: !!p.docMode && !opts.ids, flat: opts.flat });
    if (opts.frontmatter === false) return body;
    return frontmatterBlock(this.pageFrontmatter(p)) + '\n' + body + '\n';
  }

  pageFrontmatter(p: Page): Record<string, unknown> {
    const c = this.store.collection(p.collectionId);
    const fm: Record<string, unknown> = { id: p.id, title: p.journalDate ? journalTitle(p.journalDate) : p.title, collection: c?.name };
    if (p.parentId) fm['Sub-page of'] = this.store.page(p.parentId)?.title;
    for (const [k, v] of Object.entries(p.props ?? {})) {
      const f = c?.fields.find((f) => f.id === k);
      fm[f?.label ?? k] = this.displayValue(f, v);
    }
    return fm;
  }

  displayValue(f: Field | undefined, v: unknown): string | string[] {
    const one = (x: unknown): string => {
      if (!f) return String(x);
      switch (f.type) {
        case 'choice':
          return f.choices?.find((c) => c.id === x)?.label ?? String(x);
        case 'user':
          return this.members.find((m) => m.id === x)?.name ?? String(x);
        case 'record':
          return this.store.pages.get(String(x))?.title ?? String(x);
        default:
          return String(x);
      }
    };
    return Array.isArray(v) ? v.map(one) : one(v);
  }

  // ---------------- reads ----------------

  query(q: string, opts: { limit?: number; mode?: QueryMode; vars?: Record<string, string>; includeArchived?: boolean } = {}): QueryResult {
    return runQuery(q, { store: this.store, members: this.members, me: this.principal, vars: opts.vars, includeArchived: opts.includeArchived }, opts);
  }

  /** linked references for a page: blocks that [[link]] it, mention it as a tag, or are scheduled on it */
  backlinks(pageId: ID): Block[] {
    const p = this.store.page(pageId);
    return p ? this.backlinksTo({ id: p.id, title: p.title, journalDate: p.journalDate }) : [];
  }

  /** Blocks linking to a page by title, tag or scheduling, and for a day, by date. The page needn't exist yet:
      a journal day nobody has written in still has lines due on it or linking to it. */
  backlinksTo(target: { id: ID; title: string; journalDate?: string | null }): Block[] {
    const set = new Map<ID, Block>();
    for (const b of this.store.linkingBlocks({ pageTitle: target.title })) if (b.pageId !== target.id) set.set(b.id, b);
    for (const b of this.store.linkingBlocks({ tag: target.title })) if (b.pageId !== target.id) set.set(b.id, b);
    for (const b of this.store.linkingBlocks({ scheduledOn: target.id })) set.set(b.id, b);
    const day = target.journalDate;
    if (day) {
      // blocks mentioning this date with @YYYY-MM-DD
      for (const pg of this.store.livePages())
        for (const b of this.store.blocksOfPage(pg.id)) if (b.pageId !== target.id && this.store.refsOf(b.id)?.dates.includes(day)) set.set(b.id, b);
    }
    return [...set.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  /** the id a journal day gets when it's written in: deterministic, so devices creating it at once converge */
  journalPageId(date: string, userId: string = this.principal): ID {
    return 'j' + date.replace(/-/g, '') + '_' + userId.replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
  }

  /** pages whose page-link properties point here */
  relatedPages(pageId: ID): Page[] {
    const out: Page[] = [];
    for (const p of this.store.livePages()) {
      const c = this.store.collection(p.collectionId);
      for (const f of c?.fields ?? []) {
        if (f.type !== 'record') continue;
        const v = p.props?.[f.id];
        if ((Array.isArray(v) ? v : [v]).includes(pageId)) {
          out.push(p);
          break;
        }
      }
    }
    return out;
  }

  /** The pages whose page-link properties point here, one group per collection and property: a person's
      "Projects · People" and "Tickets · Assignee". Groups follow the collections' order, then each
      collection's property order; a group's pages come in no particular order. A page that links here
      through two properties is in both groups. Trashed pages and collections are left out, and so are
      values under keys that aren't a page-link property of the page's collection, such as ones carried
      over by a move. Only collections that have a page-link property are read. */
  relatedByProperty(pageId: ID): RelationGroup[] {
    const out: RelationGroup[] = [];
    for (const collection of this.store.liveCollections()) {
      const groups = collection.fields.filter((f) => f.type === 'record').map((field) => ({ collection, field, pages: [] as Page[] }));
      if (!groups.length) continue;
      for (const p of this.store.pagesIn(collection.id)) {
        for (const g of groups) {
          const v = p.props?.[g.field.id];
          if (v === pageId || (Array.isArray(v) && v.includes(pageId))) g.pages.push(p);
        }
      }
      for (const g of groups) if (g.pages.length) out.push(g);
    }
    return out;
  }

  /** Link `targetId` from a page's page-link property, or unlink it: the write behind adding or removing a
      relation from the linked-to page's side. A property that holds several pages gains or loses this one;
      a single-value property is replaced (or cleared, if it pointed at the target). One write, so one undo step. */
  setRelation(pageId: ID, fieldId: string, targetId: ID, on: boolean) {
    const p = this.store.page(pageId);
    const f = p && this.store.collection(p.collectionId)?.fields.find((x) => x.id === fieldId);
    if (!p || !f || f.type !== 'record') throw new Error('No such page-link property');
    const v = p.props?.[f.id];
    const cur: unknown[] = v === undefined || v === null || v === '' ? [] : Array.isArray(v) ? v : [v];
    if (cur.includes(targetId) === on) return;
    if (on && !this.store.page(targetId)) throw new Error('No such page');
    // written as it is, not through setProp: that reads values as ids or titles, and would make a new page
    // for an id already in the list whose page has since been trashed
    const props = { ...(p.props ?? {}) };
    if (f.many && on) props[f.id] = [...cur, targetId];
    else if (f.many && cur.length > 1) props[f.id] = cur.filter((x) => x !== targetId);
    else if (on) props[f.id] = targetId;
    else delete props[f.id];
    this.write('page', pageId, { props, ...this.stamp(false) });
  }

  /** unlinked references: blocks containing the title as plain text */
  unlinkedReferences(pageId: ID, limit = 50): Block[] {
    const p = this.store.page(pageId);
    if (!p || p.title.length < 3 || p.journalDate) return [];
    const t = p.title.toLowerCase();
    const linked = new Set(this.store.linkingBlocks({ pageTitle: p.title }).map((b) => b.id));
    const out: Block[] = [];
    for (const b of this.store.blocks.values()) {
      if (b.deleted || b.pageId === pageId || linked.has(b.id)) continue;
      if ((b.text ?? '').toLowerCase().includes(t) && this.store.page(b.pageId)) {
        out.push(b);
        if (out.length >= limit) break;
      }
    }
    return out;
  }

  pagePath(pageId: ID): Page[] {
    const out: Page[] = [];
    const seen = new Set<ID>();
    let p = this.store.page(pageId);
    while (p?.parentId && !seen.has(p.parentId)) {
      seen.add(p.parentId);
      p = this.store.page(p.parentId);
      if (p) out.unshift(p);
    }
    return out;
  }

  pageTitle(p: Page | undefined): string {
    if (!p) return 'Untitled';
    if (p.journalDate) return journalTitle(p.journalDate);
    return p.title || 'Untitled';
  }

  // ---------------- plugins & settings ----------------

  savePlugin(input: Partial<Plugin> & { name: string; code: string }): Plugin {
    const id = input.id ?? uid();
    const exists = this.store.plugins.has(id);
    this.write('plugin', id, {
      name: input.name,
      icon: input.icon ?? 'ti-puzzle',
      description: input.description ?? null,
      code: input.code,
      css: input.css ?? null,
      codeBy: this.actor.id,
      enabled: input.enabled ?? true,
      config: input.config ?? null,
      source: input.source ?? null,
      version: input.version ?? null,
      deleted: null,
      ...this.stamp(!exists),
    });
    return this.store.plugins.get(id)!;
  }

  updatePlugin(id: ID, patch: Partial<Plugin>) {
    const { id: _i, codeBy: _by, ...rest } = patch;
    // the code's author travels with the code, in the same write
    const code = 'code' in rest || 'css' in rest ? { codeBy: this.actor.id } : {};
    this.write('plugin', id, { ...rest, ...code, ...this.stamp(false) });
  }

  deletePlugin(id: ID) {
    this.write('plugin', id, { deleted: true, ...this.stamp(false) });
  }

  setSetting(id: string, value: unknown) {
    // settings belong to the workspace, never to starter content
    const prev = this.store.settings.get(id);
    const isNew = !prev || !!prev.deleted;
    this.write('setting', id, { value, ...(isNew ? { deleted: null } : {}), ...this.stamp(isNew, false) });
  }
}

export const CHOICE_COLORS = ['#e8eef7', '#e6f4ea', '#fdf0e1', '#fbe9e7', '#f3e8fd', '#e7f6f8', '#fff8d6', '#eceff1'];

export function slug(s: string) {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 24);
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

/** a template value with its placeholders filled in for the device creating the page */
function templateValue(v: unknown): unknown {
  if (typeof v !== 'string' || !v.includes('{{')) return v;
  return v.replace(/\{\{timezone\}\}/g, () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC');
}
