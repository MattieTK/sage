// Edits dated in the future: the real WorkspaceDO refuses them, and the real client sets its clock by the
// server's, dates them again and sends them. Both run in memory, joined by a stand-in socket.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import type { Op } from '../shared/types';
import type { LocalDB } from '../src/client/db';
import { SyncClient } from '../src/client/sync';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
const directory = vi.hoisted(() => ({ role: vi.fn(async () => 'member'), configure: vi.fn(async () => ({})) }));
vi.mock('../worker/objects', () => ({ directory: () => directory, backgroundAgent: () => directory }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const { WorkspaceDO } = await import('../worker/workspace-do');

const HOUR = 3_600_000;
const START = 1_800_000_000_000;
const noop = () => {};
type Message = { t: string; id?: string; refused?: string; limit?: number };

async function server() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(q: string, ...args: unknown[]) {
      const rows = !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, '')) ? (db.exec(q), []) : db.prepare(q).all(...(args as never[]));
      return Object.assign(rows, { toArray: () => rows.map((r) => ({ ...(r as object) })) });
    },
  };
  const ctx = { id: 'o', storage: { sql, transactionSync: <T>(f: () => T) => f(), getAlarm: async () => null, setAlarm: noop }, getWebSockets: () => [], setWebSocketAutoResponse: noop, waitUntil: noop };
  const workspace = new WorkspaceDO(ctx as never, {} as never);
  await workspace.init({ id: 'w1', name: 'W', owner: { id: 'u_1', name: 'Ada', role: 'owner', handle: 'ada' }, seed: false });
  const socket = (reply: (m: Message) => void) => ({
    deserializeAttachment: () => ({ sid: 's', userId: 'u_1', name: 'Ada', role: 'member', at: 0, ready: true, kinds: true }),
    serializeAttachment: noop, close: noop, send: (s: string) => reply(JSON.parse(s)),
  });
  const push = async (ops: unknown[]) => {
    const sent: Message[] = [];
    await workspace.webSocketMessage(socket((m) => sent.push(m)) as never, JSON.stringify({ t: 'push', id: 'p', ops }));
    return sent;
  };
  const value = async (id: string) => (await workspace.exportStates()).find((s) => s.id === id)?.f.value;
  return { workspace, socket, push, value };
}
const setting = (id: string, value: unknown, t: string): Op => ({ k: 'setting', id, f: { value }, t });
const stamp = (ms: number, counter = 0, node = 'x') => HLC.format(ms, counter, node);

beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => void vi.useRealTimers());

describe('the server', () => {
  it('keeps nothing of a push dated too far ahead, and doesn’t acknowledge it', async () => {
    const { push, value } = await server();
    const sent = await push([setting('ok', 1, stamp(START)), setting('early', 1, '9999999999999-zzzz-x')]);
    expect(sent).toEqual([{ t: 'early', id: 'p', limit: START + HOUR, now: START, after: expect.any(String) }]);
    expect([await value('ok'), await value('early')]).toEqual([undefined, undefined]);
    // and nobody else is affected
    expect(await push([setting('ok', 2, stamp(START))])).toEqual([{ t: 'ack', id: 'p', seq: expect.any(Number) }]);
  });

  it('can’t be walked into the future, nor the shared counter used up', async () => {
    const { push, value } = await server();
    const honest = new HLC('honest');
    for (let i = 0; i < 20; i++) {
      const worst = stamp(START + HOUR + i, 36 ** 4 - 1);
      expect((await push([setting('a', 'mallory' + i, worst)]))[0].t).toBe('ack');
      honest.observe(worst);
      const t = honest.now();
      expect(t).toMatch(/^\d{13}-[0-9a-z]{4}-honest$/);
      expect((await push([setting('a', 'honest' + i, t)]))[0].t).toBe('ack');
      expect(await value('a')).toBe('honest' + i);
    }
    expect((await push([setting('a', 1, stamp(START + HOUR + 1000))]))[0].t).toBe('early');
  });

  it('goes on accepting edits in a workspace that already holds later dates', async () => {
    const { workspace, push, value } = await server();
    const later = START + 1000 * HOUR;
    (workspace as unknown as { load(): Store }).load().mergeStates([{ k: 'setting', id: 'old', f: { value: 1 }, c: { value: stamp(later, 7) } }], 'load');
    const member = new HLC('m');
    member.observe(stamp(later, 7));
    expect((await push([setting('old', 2, member.now())]))[0].t).toBe('ack');
    expect(await value('old')).toBe(2);
  });

  it('says when edits were turned away for good', async () => {
    const { push } = await server();
    expect((await push([{ k: 'setting', id: 'x', f: { value: 1 }, t: 'nonsense' }]))[0].refused).toBe('invalid');
    directory.role.mockResolvedValueOnce('reader');
    expect((await push([setting('x', 1, stamp(START))])).at(-1)).toMatchObject({ t: 'ack', refused: 'read_only' });
  });

  it('dates an imported workspace as of now where the device’s clock was ahead', async () => {
    const { workspace, push, value } = await server();
    await workspace.importStates([{ k: 'setting', id: 'a', f: { value: 1, other: 2 }, c: { value: stamp(START + 500 * HOUR), other: stamp(START - 5) } }], 'u_1');
    const { c } = (await workspace.exportStates()).find((s) => s.id === 'a')!;
    expect(HLC.parse(c.value).wall).toBe(START);
    expect(c.other).toBe(stamp(START - 5));
    vi.setSystemTime(START + 1);
    await push([setting('a', 'next', stamp(START + 1))]);
    expect(await value('a')).toBe('next');
  });
});

describe('a device whose clock is ahead', () => {
  const AHEAD = 300 * HOUR;
  /** its Date.now() only while `fn` runs: the server's clock is right */
  const onDevice = <T>(fn: () => T): T => {
    const real = Date.now;
    Date.now = () => real() + AHEAD;
    try { return fn(); } finally { Date.now = real; }
  };

  async function device(srv: Awaited<ReturnType<typeof server>>) {
    vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('location', { protocol: 'https:', host: 'sage.test' });
    const outbox = new Map<number, Op>();
    let key = 0;
    const add = (ops: Op[]) => ops.forEach((o) => outbox.set(++key, o));
    const db = {
      loadAll: async () => [], putStates: async () => {}, addOps: async (ops: Op[]) => add(ops),
      pendingOps: async (limit = 500) => [...outbox].slice(0, limit).map(([key, op]) => ({ key, op })),
      removeOps: async (keys: number[]) => keys.forEach((k) => outbox.delete(k)),
      replaceOps: async (keys: number[], ops: Op[]) => (keys.forEach((k) => outbox.delete(k)), add(ops)),
      countOps: async () => outbox.size, getMeta: async () => undefined, setMeta: async () => {},
    } as unknown as LocalDB;
    const received: Message[] = [];
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      readyState = 1;
      onopen?: () => void;
      onmessage?: (e: { data: string }) => void;
      constructor() { queueMicrotask(() => this.onopen?.()); }
      close() {}
      send(raw: string) {
        const reply = srv.socket((m) => { received.push(m); onDevice(() => this.onmessage?.({ data: JSON.stringify(m) })); });
        void srv.workspace.webSocketMessage(reply as never, raw);
      }
    });
    const clock = new HLC('device');
    const store = new Store();
    store.observer = (t) => onDevice(() => clock.observe(t));
    const refused = vi.fn();
    const redated = vi.fn();
    const client = new SyncClient('w1', store, db, 'device', { status: noop, members: noop, presence: noop, workspace: noop, unauthorized: noop, removed: noop, deleted: noop, diag: noop, refused, redated }, clock);
    /** an edit as the app makes it: to the store, then the outbox */
    const edit = (id: string, value: unknown) => {
      const op = setting(id, value, onDevice(() => clock.now()));
      expect(store.applyOps([op])).toHaveLength(1);
      return op;
    };
    const save = (op: Op) => { add([op]); client.nudge([op]); };
    const settle = () => vi.advanceTimersByTimeAsync(10_000);
    return { client, store, outbox, received, refused, redated, edit, save, add, settle };
  }

  it('gets its edits through, last value winning, and dates later ones by the server', async () => {
    const srv = await server();
    const d = await device(srv);
    for (const v of ['a', 'ab', 'abc']) d.add([d.edit('line', v)]);
    d.add([d.edit('other', 1)]);
    await d.client.start();
    await d.settle();
    expect(await srv.value('line')).toBe('abc');
    expect(await srv.value('other')).toBe(1);
    expect(d.outbox.size).toBe(0);
    expect(d.refused).not.toHaveBeenCalled();
    expect(d.redated).toHaveBeenCalledTimes(1);

    d.save(d.edit('line', 'abcd'));
    await d.settle();
    expect(await srv.value('line')).toBe('abcd');
    expect(d.received.filter((m) => m.t === 'early')).toHaveLength(1);
    // its copy takes other people's edits again
    const [theirs] = [setting('line', 'theirs', stamp(Date.now() + 60_000, 0, 'other'))];
    expect(d.store.applyOps([theirs], 'remote')).toHaveLength(1);
    d.client.stop();
  });

  it('an edit that reaches the outbox late doesn’t undo a newer one', async () => {
    const srv = await server();
    const d = await device(srv);
    d.add([d.edit('line', 'first')]);
    const late = d.edit('line', 'second'); // still being saved when the server refuses the first
    await d.client.start();
    await vi.advanceTimersByTimeAsync(100);
    const newest = d.edit('line', 'third');
    d.save(late);
    d.save(newest);
    await d.settle();
    expect(await srv.value('line')).toBe('third');
    expect(d.store.settings.get('line')?.value).toBe('third');
    expect(d.outbox.size).toBe(0);
    d.client.stop();
  });

  it('doesn’t move its clock back behind its own newer edits when refused again', async () => {
    const srv = await server();
    // someone else is half an hour ahead, which is allowed: every clock here counts up from that
    await srv.push([setting('line', 'theirs', stamp(START + HOUR / 2))]);
    const d = await device(srv);
    d.add([d.edit('line', 'first')]);
    const late = d.edit('line', 'second');
    await d.client.start();
    await vi.advanceTimersByTimeAsync(100);
    let newest = late;
    for (let i = 0; i < 20; i++) newest = d.edit('line', 'draft ' + i);
    d.save(late);
    await vi.advanceTimersByTimeAsync(2000);
    expect(d.received.filter((m) => m.t === 'early')).toHaveLength(2);
    d.save(newest);
    d.save(d.edit('line', 'final')); // `edit` checks that this device's own copy took it
    await d.settle();
    expect(await srv.value('line')).toBe('final');
    d.client.stop();
  });

  it('keeps what another tab put in the shared outbox', async () => {
    const srv = await server();
    const d = await device(srv);
    d.add([d.edit('mine', 1), setting('theirs', 'old', stamp(START + AHEAD, 1, 'device')), setting('theirs', 'new', stamp(START + AHEAD, 2, 'device'))]);
    await d.client.start();
    await d.settle();
    expect([await srv.value('mine'), await srv.value('theirs')]).toEqual([1, 'new']);
    expect(d.store.settings.get('theirs')?.value).toBe('new');
    expect(d.outbox.size).toBe(0);
    d.client.stop();
  });

  it('tells the person about edits turned away for good', async () => {
    const srv = await server();
    const d = await device(srv);
    d.add([{ ...d.edit('line', 'x'), t: stamp(START, 0, 'bad node!') }]);
    await d.client.start();
    await d.settle();
    expect(d.refused).toHaveBeenCalledWith('invalid');
    d.client.stop();
  });
});
