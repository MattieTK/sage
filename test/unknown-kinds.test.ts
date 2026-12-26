// A build meets entities of a kind it has never heard of (a newer build's): a tab left open across a
// deploy, a device that hasn't updated, a server rolled back. It keeps them, merges them, stores them and
// passes them on, and carries on with everything it does know.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Store, type EntityState } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { coalesceOps, forApp, validOp } from '../shared/ops';
import type { EntityKind, Op } from '../shared/types';
import type { LocalDB } from '../src/client/db';
import { SyncClient } from '../src/client/sync';

const t = (n: number) => `${String(1_700_000_000_000 + n)}-0000-n2`;
/** an op as a newer build would send it */
const future = (id: string, f: Record<string, unknown>, n: number, kind = 'reaction'): Op => ({ k: kind as EntityKind, id, f, t: t(n), a: 'u2' });

describe('a store given a kind it does not know', () => {
  it('keeps the entity, and everything else in the same message', () => {
    const store = new Store();
    const applied = store.applyOps(
      [
        { k: 'collection', id: 'c', f: { name: 'Notes', kind: 'normal', fields: [], views: [], order: 'a' }, t: t(1) },
        future('k1', { text: 'A note beside a line', blockId: 'b1' }, 2),
        { k: 'page', id: 'p', f: { title: 'Plan', collectionId: 'c', props: {} }, t: t(3) },
      ],
      'remote',
    );
    expect(applied).toHaveLength(3);
    // what it knows is all there, after the entity it doesn't
    expect(store.page('p')?.title).toBe('Plan');
    expect(store.state('reaction' as EntityKind, 'k1')).toEqual({ k: 'reaction', id: 'k1', f: { text: 'A note beside a line', blockId: 'b1' }, c: { text: t(2), blockId: t(2) } });
  });

  it('merges it field by field on its clocks, like any entity', () => {
    const a = new Store();
    const b = new Store();
    const ops = [future('k1', { text: 'first', resolvedAt: null }, 1), future('k1', { text: 'second' }, 3), future('k1', { resolvedAt: 99 }, 2), future('k1', { text: 'stale' }, 2)];
    a.applyOps(ops, 'remote');
    b.applyOps([...ops].reverse(), 'remote');
    expect(a.state('reaction' as EntityKind, 'k1')!.f).toEqual({ text: 'second', resolvedAt: 99 });
    expect(b.state('reaction' as EntityKind, 'k1')).toEqual(a.state('reaction' as EntityKind, 'k1'));
  });

  it('hands it back whole for storage, so a later build finds it on the device', () => {
    const old = new Store();
    old.applyOps([future('k1', { text: 'kept' }, 1), future('v1', { anything: { nested: [1, 2] } }, 2, 'vote')], 'remote');
    const stored = old.allStates();
    expect(stored.map((s) => s.k + ':' + s.id).sort()).toEqual(['reaction:k1', 'vote:v1']);
    // the device's copy, read again by any build
    const next = new Store();
    next.mergeStates(JSON.parse(JSON.stringify(stored)) as EntityState[], 'load');
    expect(next.allStates()).toEqual(stored);
  });

  it('tells listeners something changed without knowing what', () => {
    const store = new Store();
    const seen: string[] = [];
    store.subscribe((c) => seen.push([...c.kinds].join()));
    store.applyOps([future('k1', { text: 'x' }, 1)], 'remote');
    expect(seen).toEqual(['reaction']);
  });

  it('lets the workspace write to one (reverting what an actor did reaches every kind)', () => {
    const store = new Store();
    const sent: Op[] = [];
    const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, (ops) => sent.push(...ops));
    store.applyOps([future('k1', { text: 'x' }, 1)], 'remote');
    ws.writeRaw('reaction' as EntityKind, 'k1', { deleted: true });
    expect(store.state('reaction' as EntityKind, 'k1')!.f).toMatchObject({ text: 'x', deleted: true });
    expect(sent.map((o) => o.k)).toEqual(['reaction']);
    ws.undo();
    expect(store.state('reaction' as EntityKind, 'k1')!.f.deleted).toBeNull();
  });

  it('refuses what is not a kind at all', () => {
    const store = new Store();
    for (const k of ['', 'Comment', 'a b', '__proto__', '../x', 'a:b', 'x'.repeat(40), 7, null]) {
      expect(store.merge({ k: k as EntityKind, id: 'x', f: { a: 1 }, c: { a: t(1) } }, 'remote')).toBe(false);
    }
    expect(store.merge({ k: 'reaction' as EntityKind, id: '', f: { a: 1 }, c: { a: t(1) } }, 'remote')).toBe(false);
    expect(store.allStates()).toEqual([]);
    expect(store.others.size).toBe(0);
  });

  it('asking for an entity of a kind it has none of makes nothing', () => {
    const store = new Store();
    expect(store.state('reaction' as EntityKind, 'nope')).toBeNull();
    expect(store.others.size).toBe(0);
  });
});

describe('ops off the wire', () => {
  it('are taken for any valid kind, so the server stores what a newer app sends', () => {
    expect(validOp(future('k1', { text: 'x' }, 1))).toBe(true);
    expect(validOp({ k: 'block', id: 'b', f: { text: 'x' }, t: t(1) })).toBe(true);
    expect(validOp(future('k1', { text: 'x' }, 1, 'Not A Kind'))).toBe(false);
    expect(validOp({ ...future('k1', {}, 1), t: 'yesterday' })).toBe(false);
    expect(validOp({ ...future('k1', {}, 1), id: '' })).toBe(false);
    expect(validOp({ ...future('k1', {}, 1), f: [] as never })).toBe(false);
    expect(validOp(null as never)).toBe(false);
  });

  it('go whole to an app that keeps unknown kinds, and without them to one from before that', () => {
    const ops = [future('k1', { text: 'x' }, 1), { k: 'block', id: 'b', f: { text: 'x' }, t: t(2) } as Op];
    expect(forApp(ops, true)).toBe(ops);
    expect(forApp(ops, false).map((o) => o.k)).toEqual(['block']);
    expect(forApp([ops[1]], false)).toEqual([ops[1]]);
    expect(forApp([ops[0]], false)).toEqual([]);
  });

  it('coalesce the same whatever their kind', () => {
    expect(coalesceOps([future('k1', { text: 'a' }, 1), future('k1', { text: 'ab' }, 2)])).toEqual([future('k1', { text: 'ab' }, 2)]);
  });
});

// ---- the app's sync client, as an older build's tab would run it ----

class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
  readyState = 0;
  sent: { t: string }[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number; reason: string }) => void;
  onerror?: () => void;
  constructor() {
    FakeSocket.last = this;
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(s: string) {
    this.sent.push(JSON.parse(s));
  }
  close() {}
  receive(m: object | string) {
    this.onmessage?.({ data: typeof m === 'string' ? m : JSON.stringify(m) });
  }
}

function memoryDB() {
  const states = new Map<string, EntityState>();
  const meta = new Map<string, unknown>();
  const db: LocalDB = {
    loadAll: async () => [...states.values()],
    putStates: async (ss) => void ss.forEach((s) => states.set(s.k + ':' + s.id, s)),
    addOps: async () => {},
    pendingOps: async () => [],
    removeOps: async () => {},
    replaceOps: async () => {},
    countOps: async () => 0,
    putUpload: async () => {},
    uploads: async () => [],
    removeUpload: async () => {},
    getMeta: async <T,>(k: string) => meta.get(k) as T | undefined,
    setMeta: async (k, v) => void meta.set(k, v),
    clear: async () => states.clear(),
    close: () => {},
  };
  return { db, states, meta };
}

const noop = () => {};
const events = { status: noop, members: noop, presence: noop, workspace: noop, unauthorized: noop, removed: noop, refused: noop, redated: noop, deleted: noop, diag: noop };

describe('a tab syncing with a newer server', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop });
    vi.stubGlobal('location', { protocol: 'http:', host: 'localhost' });
    vi.stubGlobal('navigator', { onLine: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function connected(saved: Record<string, unknown> = {}) {
    const { db, states, meta } = memoryDB();
    for (const [k, v] of Object.entries(saved)) meta.set(k, v);
    const store = new Store();
    const client = new SyncClient('w1', store, db, 'c1', events, new HLC('c1'));
    await client.start();
    await vi.advanceTimersByTimeAsync(0);
    return { client, store, states, meta, ws: FakeSocket.last };
  }

  it('stores a kind it does not know from the first sync, and finishes syncing', async () => {
    const { client, store, states, meta, ws } = await connected();
    ws.receive({
      t: 'states',
      states: [
        { k: 'reaction', id: 'k1', f: { text: 'x' }, c: { text: t(1) }, s: 4 },
        { k: 'page', id: 'p', f: { title: 'Plan', collectionId: 'c', props: {} }, c: { title: t(2), collectionId: t(2), props: t(2) }, s: 5 },
      ],
      seq: 5,
      done: true,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(client.status).toBe('synced');
    expect(store.pages.get('p')?.title).toBe('Plan');
    expect([...states.keys()].sort()).toEqual(['page:p', 'reaction:k1']);
    expect(meta.get('seq')).toBe(5);
  });

  it('stores one that arrives live, with the ops that follow it, and keeps its place in the stream', async () => {
    const { store, states, meta, ws } = await connected();
    ws.receive({ t: 'states', states: [], seq: 1, done: true });
    await vi.advanceTimersByTimeAsync(0);
    ws.receive({ t: 'ops', ops: [future('k1', { text: 'x' }, 1), { k: 'block', id: 'b', f: { text: 'after', pageId: 'p', parentId: null, order: 'a', type: 'text' }, t: t(2) }], seq: 3 });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.blocks.get('b')?.text).toBe('after');
    expect(states.get('reaction:k1')?.f).toEqual({ text: 'x' });
    expect(meta.get('seq')).toBe(3);
  });

  it('says it keeps unknown kinds, and a copy from before that fetches the workspace whole, once', async () => {
    // a copy an older build synced up to 40: it was never sent the kinds that build would have thrown on
    const old = await connected({ seq: 40 });
    expect(old.ws.sent[0]).toMatchObject({ t: 'hello', since: 0, kinds: true });
    old.ws.receive({ t: 'states', states: [{ k: 'reaction', id: 'k1', f: { text: 'x' }, c: { text: t(1) }, s: 12 }], seq: 41, done: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(old.states.has('reaction:k1')).toBe(true);
    expect(old.meta.get('kinds')).toBe(true);
    expect(old.meta.get('seq')).toBe(41);
    // from then on it picks up where it left off
    const next = await connected({ seq: 41, kinds: true });
    expect(next.ws.sent[0]).toMatchObject({ t: 'hello', since: 41, kinds: true });
  });

  it('passes over a message it has no name for, and one that is not a message, and handles the next', async () => {
    const { client, store, ws } = await connected();
    ws.receive({ t: 'states', states: [], seq: 1, done: true });
    await vi.advanceTimersByTimeAsync(0);
    ws.receive({ t: 'reactions', of: 'k1', by: ['u1'] });
    ws.receive('not json');
    ws.receive({ t: 'ops', ops: [{ k: 'block', id: 'b', f: { text: 'still here', pageId: 'p', parentId: null, order: 'a', type: 'text' }, t: t(1) }], seq: 2 });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.blocks.get('b')?.text).toBe('still here');
    expect(client.status).toBe('synced');
  });
});
