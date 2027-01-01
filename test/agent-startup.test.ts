// An alarm wakes a cold background agent straight into Lifecycle startup, which holds the
// input gate while pi opens. Pi's storage needs the content key, so the key's Secrets Store
// read has to finish inside a gate too: a reply to I/O begun outside one waits for the gate to open.
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import type { Env } from '../worker/env';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    constructor(
      public ctx: unknown,
      public env: unknown,
    ) {}
  },
  exports: {},
}));
vi.mock('../worker/objects', () => ({ directory: () => ({}), workspace: () => ({}) }));
const { BackgroundAgentDO } = await import('../worker/background-agent');

const GATE_TIMEOUT = 'A call to blockConcurrencyWhile() in a Durable Object waited for too long. The call was canceled and the Durable Object was reset.';

/** A Durable Object state whose input gate holds back replies to I/O started outside it. */
function gatedState() {
  const db = new DatabaseSync(':memory:');
  const kv = new Map<string, unknown>();
  let gates = 0;
  const held: (() => void)[] = [];
  const release = () => {
    if (!gates) for (const deliver of held.splice(0)) deliver();
  };
  const reads: { insideGate: boolean }[] = [];
  const master = randomBytes(32);
  const env = {
    DEPLOYMENT: 'private',
    CONTENT_KEY: {
      get() {
        const insideGate = gates > 0;
        reads.push({ insideGate });
        return new Promise<string>((resolve) =>
          setTimeout(() => {
            const deliver = () => resolve(master.toString('hex'));
            if (insideGate || !gates) deliver();
            else held.push(deliver);
          }, 5),
        );
      },
    },
    CONTENT_KEY_SHA256: createHash('sha256').update(master).digest('hex'),
  } as unknown as Env;
  const storage = {
    sql: {
      exec(q: string, ...args: unknown[]) {
        const rows =
          !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))
            ? (db.exec(q), [])
            : db.prepare(q).all(...(args.map((a) => (a instanceof ArrayBuffer ? new Uint8Array(a) : a)) as never[]));
        return Object.assign(rows.values(), { toArray: () => rows, one: () => rows[0], raw: () => rows.map((r) => Object.values(r)).values() });
      },
      get databaseSize() {
        return 0;
      },
    },
    kv: {
      get: (k: string) => kv.get(k),
      put: (k: string, v: unknown) => void kv.set(k, v),
      delete: (k: string) => kv.delete(k),
      list: () => kv.entries(),
    },
    transactionSync<T>(fn: () => T) {
      db.exec('SAVEPOINT t');
      try {
        const result = fn();
        db.exec('RELEASE t');
        return result;
      } catch (e) {
        db.exec('ROLLBACK TO t');
        db.exec('RELEASE t');
        throw e;
      }
    },
    async transaction<T>(fn: () => Promise<T>) {
      db.exec('SAVEPOINT a');
      try {
        const result = await fn();
        db.exec('RELEASE a');
        return result;
      } catch (e) {
        db.exec('ROLLBACK TO a');
        db.exec('RELEASE a');
        throw e;
      }
    },
    get: async (k: string) => kv.get(k),
    put: async (k: string, v: unknown) => void kv.set(k, v),
    delete: async (k: string) => kv.delete(k),
    getAlarm: async () => null,
    setAlarm: async () => {},
    deleteAlarm: async () => {},
  };
  const ctx = {
    id: { name: 'agent-1', toString: () => 'agent-1' },
    storage,
    waitUntil() {},
    async blockConcurrencyWhile<T>(fn: () => Promise<T>) {
      gates++;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          fn(),
          new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(GATE_TIMEOUT)), 50))),
        ]);
      } finally {
        clearTimeout(timer);
        gates--;
        release();
      }
    },
  } as unknown as DurableObjectState;
  return { ctx, env, reads };
}

it('opens a cold agent’s key inside the input gate, so an alarm’s startup can finish', async () => {
  const { ctx, env, reads } = gatedState();
  const agent = new BackgroundAgentDO(ctx, env);
  // An alarm's first act on a cold object is Lifecycle startup, which opens pi behind the gate.
  await expect(agent.lifecycle.start()).resolves.toBeUndefined();
  expect(reads).toEqual([{ insideGate: true }]);
});
