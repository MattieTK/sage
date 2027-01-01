import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import type { LocalDB } from '../src/client/db';
import { SyncClient } from '../src/client/sync';

const noop = () => {};
const MIN = 60_000;
/** the request the WorkspaceDO's auto-response answers without waking: anything else wakes it */
const PING = '{"t":"ping"}';

/** a socket that opens at once and records every frame sent, as sent */
class FakeSocket {
  static OPEN = 1;
  static all: FakeSocket[] = [];
  /** new sockets never open (a server that doesn't answer) */
  static hang = false;
  readyState = 0;
  sent: string[] = [];
  onopen?: () => void;
  onmessage?: (e: { data: string }) => void;
  onclose?: (e: { code: number; reason: string }) => void;
  onerror?: () => void;
  constructor() {
    FakeSocket.all.push(this);
    if (FakeSocket.hang) return;
    queueMicrotask(() => {
      this.readyState = 1;
      this.onopen?.();
    });
  }
  send(s: string) {
    this.sent.push(s);
  }
  close() {
    this.readyState = 3;
  }
  /** the connection drops (Cloudflare's idle close, a network change) */
  drop() {
    this.readyState = 3;
    this.onclose?.({ code: 1006, reason: '' });
  }
  receive(m: object) {
    this.onmessage?.({ data: JSON.stringify(m) });
  }
  /** what was sent besides the handshake (`hello`, then where this person is once synced) */
  idle() {
    return this.sent.filter((s) => !['hello', 'presence'].includes(JSON.parse(s).t));
  }
}

/** the client's `online` handler */
let online = noop;
const sockets = () => FakeSocket.all;
const pings = () => sockets().flatMap((ws) => ws.sent.filter((s) => s === PING));

function memoryDB(): LocalDB {
  return {
    loadAll: async () => [],
    putStates: async () => {},
    addOps: async () => {},
    pendingOps: async () => [],
    removeOps: async () => {},
    replaceOps: async () => {},
    countOps: async () => 0,
    putUpload: async () => {},
    uploads: async () => [],
    removeUpload: async () => {},
    getMeta: async () => undefined,
    setMeta: async () => {},
    clear: async () => {},
    close: () => {},
  };
}

const events = { status: noop, members: noop, presence: noop, workspace: noop, unauthorized: noop, removed: noop, refused: noop, redated: noop, deleted: noop, diag: noop };

async function connected() {
  const client = new SyncClient('w1', new Store(), memoryDB(), 'c1', events, new HLC('c1'));
  await client.start();
  await vi.advanceTimersByTimeAsync(0);
  const ws = sockets().at(-1)!;
  ws.receive({ t: 'states', states: [], seq: 0, done: true });
  await vi.advanceTimersByTimeAsync(0);
  return { client, ws };
}

describe('keeping an idle sync socket open', () => {
  beforeEach(() => {
    FakeSocket.all = [];
    FakeSocket.hang = false;
    vi.useFakeTimers();
    vi.stubGlobal('window', { addEventListener: (type: string, f: () => void) => type === 'online' && (online = f), removeEventListener: noop });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('location', { protocol: 'https:', host: 'sage.test' });
    vi.stubGlobal('WebSocket', FakeSocket);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('sends exactly the auto-response ping every 10 minutes while nothing else happens', async () => {
    const { client, ws } = await connected();
    await vi.advanceTimersByTimeAsync(10 * MIN - 1);
    expect(ws.idle()).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(ws.idle()).toEqual([PING]);
    await vi.advanceTimersByTimeAsync(110 * MIN);
    // two hours: well past Cloudflare's ~100-minute idle close, and never a gap longer than 10 minutes
    expect(ws.idle()).toEqual(Array(12).fill(PING));
    client.stop();
  });

  it('ignores the pong', async () => {
    const { client, ws } = await connected();
    const status = client.status;
    ws.receive({ t: 'pong' });
    await vi.advanceTimersByTimeAsync(0);
    expect(client.status).toBe(status);
    client.stop();
  });

  it('sends nothing after the socket closes, the client stops or pauses', async () => {
    for (const end of ['drop', 'stop', 'pause'] as const) {
      FakeSocket.all = [];
      vi.stubGlobal('navigator', { onLine: true });
      const { client, ws } = await connected();
      await vi.advanceTimersByTimeAsync(10 * MIN);
      expect(pings()).toHaveLength(1);
      if (end === 'drop') {
        // the reconnect never opens, so only the dropped socket could ping
        vi.stubGlobal('navigator', { onLine: false });
        ws.drop();
      } else client[end]();
      await vi.advanceTimersByTimeAsync(120 * MIN);
      expect(pings(), end).toHaveLength(1);
      expect(vi.getTimerCount(), `${end}: no interval left running`).toBe(0);
      client.stop();
    }
  });

  it('keeps one ping going across reconnects', async () => {
    const { client, ws } = await connected();
    await vi.advanceTimersByTimeAsync(5 * MIN);
    ws.drop();
    await vi.advanceTimersByTimeAsync(31_000); // the retry, at most 30 s away
    const next = sockets().at(-1)!;
    expect(next).not.toBe(ws);
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(ws.idle()).toEqual([]);
    expect(next.idle()).toEqual([PING, PING]);

    // a socket replaced before its close event arrives (online again, retry now, resume) leaves no ping behind
    client.pause();
    client.resume();
    await vi.advanceTimersByTimeAsync(0);
    const third = sockets().at(-1)!;
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(next.idle()).toEqual([PING, PING]);
    expect(third.idle()).toEqual([PING, PING, PING]);

    // back online while the socket is still closing: the new socket takes over before the old one's close
    third.readyState = 2;
    online();
    await vi.advanceTimersByTimeAsync(0);
    const fourth = sockets().at(-1)!;
    expect(fourth).not.toBe(third);
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(third.idle()).toHaveLength(3);
    expect(fourth.idle()).toEqual([PING]);

    // the same, and the new socket never opens: the closing one's interval doesn't live on beside it
    vi.stubGlobal('fetch', async () => Response.json({ workspaces: [{ id: 'w1' }] }));
    FakeSocket.hang = true;
    fourth.readyState = 2;
    online();
    await vi.advanceTimersByTimeAsync(30 * MIN);
    expect(sockets().at(-1)).not.toBe(fourth);
    expect(fourth.idle()).toEqual([PING]);
    expect(vi.getTimerCount(), 'no interval left running').toBe(0);
    client.stop();
  });
});
