// The agent console polls status() every 20 s (1.5 s during a run) and runLog() while a run's log is open.
// Each poll must not re-read and decrypt the whole transcript when nothing was added to it.
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { ResetEntry } from '@earendil-works/pi-durable';
import type { Env } from '../worker/env';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
vi.mock('../worker/objects', () => ({ directory: () => ({}), workspace: () => ({}) }));
const { BackgroundAgentDO } = await import('../worker/background-agent');

const master = randomBytes(32);
const env = {
  DEPLOYMENT: 'private',
  CONTENT_KEY: { get: async () => master.toString('hex') },
  CONTENT_KEY_SHA256: createHash('sha256').update(master).digest('hex'),
} as Env;

function fixture() {
  const db = new DatabaseSync(':memory:');
  const reads = { entries: 0 };
  const sql = {
    exec(q: string, ...args: unknown[]) {
      const rows = !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))
        ? (db.exec(q), [])
        : db.prepare(q).all(...(args.map((a) => (a instanceof ArrayBuffer ? new Uint8Array(a) : a)) as never[]));
      // every pi_entries record row read is decrypted by agentDatabase
      if (/^\s*SELECT\b[\s\S]*\brecord\b[\s\S]*\bFROM pi_entries\b/i.test(q)) reads.entries += rows.length;
      const it = rows[Symbol.iterator]();
      return { toArray: () => rows, one: () => rows[0], next: () => it.next(), [Symbol.iterator]: () => it, rowsRead: rows.length, rowsWritten: 0 };
    },
  };
  let opening: Promise<unknown> | undefined;
  let alarm: number | null = null;
  const kv = new Map<string, unknown>();
  const storage = {
    sql,
    kv: {
      get: (k: string) => kv.get(k), put: (k: string, v: unknown) => void kv.set(k, v), delete: (k: string) => kv.delete(k),
      list: ({ prefix = '' } = {}) => [...kv].filter(([k]) => k.startsWith(prefix)),
    },
    transactionSync<T>(fn: () => T) {
      db.exec('BEGIN');
      try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    async transaction<T>(fn: (txn: unknown) => Promise<T>) {
      db.exec('BEGIN');
      try { const r = await fn(storage); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    get: async (k: string | string[]) => Array.isArray(k) ? new Map(k.filter((x) => kv.has(x)).map((x) => [x, kv.get(x)])) : kv.get(k),
    put: async (k: string | Record<string, unknown>, v?: unknown) => { if (typeof k === 'string') kv.set(k, v); else for (const [a, b] of Object.entries(k)) kv.set(a, b); },
    delete: async (k: string | string[]) => { for (const x of [k].flat()) kv.delete(x); return true; },
    getAlarm: async () => alarm, setAlarm: async (at: number) => { alarm = at; }, deleteAlarm: async () => { alarm = null; },
  };
  const ctx = {
    id: { name: 'w1:a1', toString: () => 'agent-1' }, storage, waitUntil() {},
    blockConcurrencyWhile: (fn: () => Promise<unknown>) => (opening = fn()),
  } as unknown as DurableObjectState;
  return { ctx, reads, opened: () => opening };
}

const turn = (i: number) => [
  { kind: 'sage.trigger', data: { source: 'manual', by: 'Someone' }, model: [{ role: 'user', content: `Run ${i}`, timestamp: i }] },
  { model: [{ role: 'assistant', content: [{ type: 'text', text: `Done ${i}` }], api: 'x', provider: 'x', model: 'm', usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, reasoning: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: 'stop', timestamp: i }] },
];

async function seeded(n: number) {
  const f = fixture();
  const open = async () => { const a = new BackgroundAgentDO(f.ctx, env); await f.opened(); return a; };
  const agent = await open();
  await agent.harness.root({ init: async (tx, id) => { for (let i = 0; i < n / 2; i++) for (const e of turn(i)) await tx.appendEntry(id, e as never); } });
  const append = async (entries: object[]) => {
    const conversation = await agent.harness.conversation(agent.harness.session().id);
    await conversation.commit(async (tx) => { for (const e of entries) await tx.appendEntry(conversation.id, e as never); }, {} as never);
  };
  return { ...f, agent, append, open };
}

it('reads the transcript once, then only its newest entry until an entry is added', async () => {
  const { agent, reads, append, open } = await seeded(1000);
  const first = await agent.status();
  expect(reads.entries).toBeGreaterThan(1000);
  expect(first.log).toHaveLength(120);

  reads.entries = 0;
  expect(await agent.status()).toEqual(first);
  expect(reads.entries).toBeLessThanOrEqual(2);

  // the open run's full log reuses the same read
  const run = first.log.findLast((i) => i.kind === 'trigger')!.id;
  reads.entries = 0;
  const steps = await agent.runLog(run);
  expect(reads.entries).toBeLessThanOrEqual(2);
  expect(steps?.map((s) => s.kind)).toEqual(['trigger', 'request', 'assistant']);

  // a fresh object, with nothing cached, shows the same
  const fresh = await open();
  expect(await fresh.status()).toEqual(first);
  expect(await fresh.runLog(run)).toEqual(steps);

  await append(turn(500));
  reads.entries = 0;
  const after = await agent.status();
  expect(reads.entries).toBeGreaterThan(1000);
  const added = after.log.at(-3)!;
  expect(added).toMatchObject({ kind: 'trigger', text: 'Run 500' });
  expect(after).toEqual(await (await open()).status());
  expect(await agent.runLog(added.id)).toEqual(await (await open()).runLog(added.id));

  // a reset is an entry too: the log starts again after it
  await append([{ kind: ResetEntry.kind, head: 'self' }, ...turn(501)]);
  const reset = await agent.status();
  expect(reset.log.map((i) => i.kind)).toEqual(['trigger', 'request', 'assistant']);
  expect(reset).toEqual(await (await open()).status());
});
