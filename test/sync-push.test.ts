import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import type { Op } from '../shared/types';
import type { LocalDB } from '../src/client/db';
import { SyncClient, PUSH_IDLE, PUSH_MAX } from '../src/client/sync';

/** a socket that opens at once and records what's sent */
class FakeSocket {
  static OPEN = 1;
  static last: FakeSocket;
  readyState = 0;
  sent: { t: string; id?: string; ops?: Op[] }[] = [];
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
  receive(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  pushes() {
    return this.sent.filter((m) => m.t === 'push');
  }
}

function memoryDB(): LocalDB & { outbox: Map<number, Op> } {
  const outbox = new Map<number, Op>();
  let key = 0;
  return {
    outbox,
    loadAll: async () => [],
    putStates: async () => {},
    addOps: async (ops) => void ops.forEach((o) => outbox.set(++key, o)),
    pendingOps: async (limit = 500) => [...outbox].slice(0, limit).map(([key, op]) => ({ key, op })),
    removeOps: async (keys) => void keys.forEach((k) => outbox.delete(k)),
    replaceOps: async (keys, ops) => (keys.forEach((k) => outbox.delete(k)), void ops.forEach((o) => outbox.set(++key, o))),
    countOps: async () => outbox.size,
    putUpload: async () => {},
    uploads: async () => [],
    removeUpload: async () => {},
    getMeta: async () => undefined,
    setMeta: async () => {},
    clear: async () => outbox.clear(),
    close: () => {},
  };
}

const noop = () => {};
const events = { status: noop, members: noop, presence: noop, workspace: noop, unauthorized: noop, removed: noop, refused: noop, redated: noop, deleted: noop, diag: noop };

async function connected() {
  const db = memoryDB();
  const client = new SyncClient('w1', new Store(), db, 'c1', events, new HLC('c1'));
  await client.start();
  await vi.advanceTimersByTimeAsync(0);
  const ws = FakeSocket.last;
  ws.receive({ t: 'states', states: [], seq: 0, done: true });
  await vi.advanceTimersByTimeAsync(0);
  let n = 0;
  /** one keystroke: what App.persist does with it */
  const type = async (text: string) => {
    const ops: Op[] = [{ k: 'block', id: 'b', f: { text, updatedAt: ++n }, t: String(n).padStart(6, '0') }];
    await db.addOps(ops);
    client.nudge(ops);
  };
  /** the server acknowledges every push straight away */
  const ackAll = async () => {
    for (const m of ws.pushes()) ws.receive({ t: 'ack', id: m.id, seq: 1 });
    await vi.advanceTimersByTimeAsync(0);
  };
  return { client, db, ws, type, ackAll };
}

describe('pushing local edits', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('location', { protocol: 'https:', host: 'sage.test' });
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ignores messages from a socket after leaving its workspace', async () => {
    const { client, ws } = await connected();
    const members = vi.spyOn(events, 'members');
    client.stop();
    ws.receive({ t: 'members', members: [] });
    expect(members).not.toHaveBeenCalled();
    members.mockRestore();
  });

  it('finds out it was removed when the server refuses the socket, only if the account’s list says so', async () => {
    const lists = (body: object, status = 200) => vi.stubGlobal('fetch', async () => Response.json(body, { status }));
    const removed = vi.spyOn(events, 'removed');
    const { client, ws } = await connected();
    const refuse = async () => {
      ws.onclose?.({ code: 1006, reason: '' });
      await vi.advanceTimersByTimeAsync(0);
      await (client as unknown as { checkServer(): Promise<void> }).checkServer();
    };
    for (const [body, status] of [[{ workspaces: [{ id: 'w1' }] }, 200], [{ error: 'Try later' }, 503], [{}, 200]] as const) {
      lists(body, status);
      await refuse();
      expect(removed).not.toHaveBeenCalled();
    }
    lists({ workspaces: [{ id: 'other' }] });
    await refuse();
    expect(removed).toHaveBeenCalledOnce();
    client.stop();
    removed.mockRestore();
  });

  it('waits for a pause in typing, then sends the run as one write', async () => {
    const { ws, type, db, ackAll } = await connected();
    for (const ch of 'hello') {
      await type(ch);
      await vi.advanceTimersByTimeAsync(200);
    }
    expect(ws.pushes()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(PUSH_IDLE);
    expect(ws.pushes()).toHaveLength(1);
    expect(ws.pushes()[0].ops).toHaveLength(1);
    await ackAll();
    expect(db.outbox.size).toBe(0);
  });

  it('still sends at least every PUSH_MAX while typing never pauses', async () => {
    const { ws, type, ackAll } = await connected();
    for (let i = 0; i < 100; i++) {
      await type('x'.repeat(i));
      await vi.advanceTimersByTimeAsync(200);
      await ackAll();
    }
    // 20 s of typing: one push per PUSH_MAX, not one per keystroke
    expect(ws.pushes().length).toBe(Math.floor((100 * 200) / PUSH_MAX));
  });

  it('pushNow sends at once and resolves when the server has it', async () => {
    const { client, ws, type, db } = await connected();
    await type('a');
    let done = false;
    const p = client.pushNow().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(ws.pushes()).toHaveLength(1);
    expect(done).toBe(false);
    ws.receive({ t: 'ack', id: ws.pushes()[0].id, seq: 1 });
    await p;
    expect(db.outbox.size).toBe(0);
  });

  it('leave sends what the server may not have in one message, at once', async () => {
    const { client, ws, type, ackAll } = await connected();
    await type('a');
    await vi.advanceTimersByTimeAsync(PUSH_IDLE);
    await ackAll();
    await type('ab');
    await type('abc');
    const sent = ws.pushes().length;
    // the last keystroke hasn't reached the outbox yet
    client.leave([{ k: 'block', id: 'b', f: { text: 'abcd', updatedAt: 99 }, t: '000099' }]);
    expect(ws.pushes()).toHaveLength(sent + 1);
    // only what came after the acknowledged push, as one write
    expect(ws.pushes().at(-1)!.ops).toEqual([{ k: 'block', id: 'b', f: { text: 'abcd', updatedAt: 99 }, t: '000099' }]);
  });

  it('sends what was typed during a push after it, at the next pause', async () => {
    const { ws, type, ackAll } = await connected();
    await type('a');
    await vi.advanceTimersByTimeAsync(PUSH_IDLE);
    expect(ws.pushes()).toHaveLength(1);
    await type('ab');
    await ackAll();
    expect(ws.pushes()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(PUSH_IDLE);
    expect(ws.pushes()).toHaveLength(2);
    expect(ws.pushes()[1].ops?.[0].f.text).toBe('ab');
  });

  it('holds edits locally while paused (airplane mode) and flushes them on resume', async () => {
    const { client, ws, type, db } = await connected();
    client.pause();
    expect(client.isPaused).toBe(true);
    expect(client.status).toBe('paused');

    await type('offline edit');
    await vi.advanceTimersByTimeAsync(PUSH_MAX * 2);
    expect(ws.pushes()).toHaveLength(0);
    expect(db.outbox.size).toBe(1);

    client.resume();
    expect(client.isPaused).toBe(false);
    await vi.advanceTimersByTimeAsync(0);
    const ws2 = FakeSocket.last;
    ws2.receive({ t: 'states', states: [], seq: 0, done: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(ws2.pushes()).toHaveLength(1);
    expect(ws2.pushes()[0].ops?.[0].f.text).toBe('offline edit');
  });
});
