// Questions about a recent window of the op log (Settings → Agents' activity, get_recent_changes, the rewind
// preview) must read only that window. The log grows forever and has no index on `at`, so a plain
// `WHERE at >= ?` reads every op the workspace ever made.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
const directory = vi.hoisted(() => ({ role: vi.fn(async () => 'member'), configure: vi.fn(async () => ({})) }));
vi.mock('../worker/objects', () => ({ directory: () => directory, backgroundAgent: () => directory }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const { WorkspaceDO } = await import('../worker/workspace-do');

const DAY = 864e5;
const NOW = 1_800_000_000_000;
const OPS = 200_000;
const RECENT = 2_000; // ops in the last week
const noop = () => {};

type Call = { q: string; args: unknown[] };

async function seeded() {
  const db = new DatabaseSync(':memory:');
  const calls: Call[] = [];
  const sql = {
    exec(q: string, ...args: unknown[]) {
      calls.push({ q, args });
      const rows = !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, '')) ? (db.exec(q), []) : db.prepare(q).all(...(args as never[]));
      return Object.assign(rows, { toArray: () => rows.map((r) => ({ ...(r as object) })) });
    },
  };
  const ctx = { id: 'o', storage: { sql, transactionSync: <T>(f: () => T) => f(), getAlarm: async () => null, setAlarm: noop }, getWebSockets: () => [], setWebSocketAutoResponse: noop, waitUntil: noop };
  const workspace = new WorkspaceDO(ctx as never, {} as never);
  await workspace.init({ id: 'w1', name: 'W', owner: { id: 'u_1', name: 'Ada', role: 'owner', handle: 'ada' }, seed: false });
  // a year of old ops, then a quiet week with a few thousand; several ops share each millisecond, as a
  // commit's do
  db.exec('BEGIN');
  const insert = db.prepare('INSERT INTO oplog (n, kind, id, fields, t, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const start = Number((db.prepare('SELECT MAX(n) AS m FROM oplog').get()?.m as number | null) ?? 0);
  for (let i = 1; i <= OPS; i++) {
    const recent = i > OPS - RECENT;
    const at = recent ? NOW - 7 * DAY + Math.floor(((i - (OPS - RECENT)) * 7 * DAY) / (RECENT + 1)) : NOW - 365 * DAY + Math.floor(i / 3);
    insert.run(start + i, i % 5 ? 'block' : 'page', 'e' + (i % 997), '{"text":"x"}', String(at).padStart(13, '0') + '-0000-x', ['u_1', 'u_2', 'agent:a', null][i % 4], at);
  }
  db.exec('COMMIT');
  return { workspace, db, calls };
}

// the queries as they were, each reading the whole log
const before = {
  activity: (since: number) => ['SELECT actor, COUNT(*) AS n, MIN(at) AS first, MAX(at) AS last FROM oplog WHERE at >= ? GROUP BY actor ORDER BY last DESC', since],
  recentChanges: (since: number) => ['SELECT kind, id, actor, MAX(at) AS at, COUNT(*) AS n FROM oplog WHERE at >= ?  GROUP BY kind, id, actor ORDER BY at DESC LIMIT 2000', since],
  rewindPreview: (since: number) => ['SELECT n, kind, id, fields, actor, at, t FROM oplog WHERE at >= ? ORDER BY n ASC', since],
};
const select = { activity: 'SELECT actor, COUNT(*)', recentChanges: 'SELECT kind, id, actor, MAX(at)', rewindPreview: 'SELECT n, kind, id, fields, actor, at, t' };

const plan = (db: DatabaseSync, q: string, args: unknown[]) =>
  db.prepare('EXPLAIN QUERY PLAN ' + q).all(...(args as never[])).map((r) => String(r.detail));

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

describe('windowed op-log queries', () => {
  const cases = [
    { name: 'activity' as const, since: NOW - 7 * DAY, run: (w: InstanceType<typeof WorkspaceDO>) => w.activity(7 * DAY) },
    { name: 'recentChanges' as const, since: NOW - DAY, run: (w: InstanceType<typeof WorkspaceDO>) => w.recentChanges({ since: NOW - DAY }) },
    { name: 'rewindPreview' as const, since: NOW - 60 * 60_000, run: (w: InstanceType<typeof WorkspaceDO>) => w.rewindPreview(60) },
  ];

  for (const c of cases)
    it(`${c.name} reads only the window, by primary key, and finds what the full scan found`, async () => {
      const { workspace, db, calls } = await seeded();
      const [oldQ, since] = before[c.name](c.since) as [string, number];
      const expected = db.prepare(oldQ).all(since);
      expect(expected.length).toBeGreaterThan(0);

      calls.length = 0;
      await c.run(workspace);
      const reads = calls.filter((x) => /\bFROM oplog\b/.test(x.q));
      const main = reads.find((x) => x.q.startsWith(select[c.name]));
      expect(main).toBeDefined();
      expect(db.prepare(main!.q).all(...(main!.args as never[]))).toEqual(expected);

      // no statement the call made walks the log: each one seeks by `n` (a bare SEARCH is MAX(n), one row)
      for (const r of reads) {
        const detail = plan(db, r.q, r.args);
        const search = r === main ? /^SEARCH oplog USING INTEGER PRIMARY KEY/ : /^SEARCH oplog( USING INTEGER PRIMARY KEY|$)/;
        expect(detail.some((d) => search.test(d)), r.q + '\n' + detail.join('\n')).toBe(true);
        expect(detail.some((d) => /^SCAN oplog/.test(d)), r.q + '\n' + detail.join('\n')).toBe(false);
      }

      // what that saves: a SEARCH on the rowid visits the rows from the window's first `n`, the old SCAN visited all
      const first = Number(main!.args[0]);
      const visited = Number(db.prepare('SELECT COUNT(*) AS c FROM oplog WHERE n >= ?').get(first)!.c);
      const total = Number(db.prepare('SELECT COUNT(*) AS c FROM oplog').get()!.c);
      console.log(`${c.name}: ${expected.length} result rows; oplog rows visited ${total} before, ${visited} after; ${reads.length} statements`);
      expect(visited).toBeLessThan(total / 50);
    });

  it('finds the window when it is empty, holds everything, or starts on a millisecond shared by several ops', async () => {
    const { workspace, db } = await seeded();
    const at = (n: number) => Number(db.prepare('SELECT at FROM oplog WHERE n = ?').get(n)!.at);
    const max = Number(db.prepare('SELECT MAX(n) AS m FROM oplog').get()!.m);
    // the old ops land three to a millisecond: a window starting there must take all three
    const shared = Math.floor(max / 2);
    const firstOp = (since: number) => (workspace as unknown as { firstOpSince(since: number): number }).firstOpSince(since);
    for (const since of [at(max) + 1, at(max), 0, at(1), at(shared), at(shared) + 1, NOW - DAY]) {
      const want = Number(db.prepare('SELECT MIN(n) AS n FROM oplog WHERE at >= ?').get(since)!.n ?? max + 1);
      expect(firstOp(since)).toBe(want);
    }
  });
});
