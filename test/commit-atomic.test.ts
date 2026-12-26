// A write SQLite refuses, against the real WorkspaceDO: nothing of it is half saved, later edits still are, and the
// device that sent it is told rather than left sending it for ever.
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import type { Op } from '../shared/types';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
const directory = vi.hoisted(() => ({ role: vi.fn(async () => 'member'), configure: vi.fn(async () => ({})) }));
vi.mock('../worker/objects', () => ({ directory: () => directory, backgroundAgent: () => directory }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const { WorkspaceDO } = await import('../worker/workspace-do');

const clock = new HLC('x');
const noop = () => {};
async function server() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(q: string, ...args: unknown[]) {
      const rows = !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, '')) ? (db.exec(q), []) : db.prepare(q).all(...(args as never[]));
      return Object.assign(rows, { toArray: () => rows.map((r) => ({ ...(r as object) })) });
    },
  };
  const transactionSync = <T>(fn: () => T) => {
    db.exec('SAVEPOINT nested');
    try {
      const out = fn();
      db.exec('RELEASE nested');
      return out;
    } catch (e) {
      db.exec('ROLLBACK TO nested; RELEASE nested');
      throw e;
    }
  };
  const ctx = { id: 'o', storage: { sql, transactionSync, getAlarm: async () => null, setAlarm: noop }, getWebSockets: () => [], setWebSocketAutoResponse: noop, waitUntil: noop };
  const workspace = new WorkspaceDO(ctx as never, {} as never);
  await workspace.init({ id: 'w1', name: 'W', owner: { id: 'u_1', name: 'Ada', role: 'owner', handle: 'ada' }, seed: false });
  let attachment: Record<string, unknown> = { sid: 's', userId: 'u_1', name: 'Ada', role: 'member', at: 0, ready: true, kinds: true };
  const send = async (m: unknown) => {
    const sent: unknown[] = [];
    await workspace.webSocketMessage({
      deserializeAttachment: () => attachment, serializeAttachment: (a: typeof attachment) => (attachment = a), close: noop, send: (s: string) => sent.push(JSON.parse(s)),
    } as never, JSON.stringify(m));
    return sent;
  };
  const push = (ops: Op[]) => send({ t: 'push', id: 'p', ops });
  const refuse = (message: string) => db.exec(`CREATE TRIGGER refuse BEFORE INSERT ON entities WHEN NEW.id = 'bad' BEGIN SELECT RAISE(ABORT, '${message}'); END`);
  const rows = (table: string) => db.prepare(`SELECT id FROM ${table} WHERE id IN ('a', 'bad', 'b') ORDER BY id`).all().map((r) => r.id);
  return { db, workspace, send, push, refuse, rows, attachment: () => attachment };
}
const setting = (id: string, value: unknown = 1): Op => ({ k: 'setting', id, f: { value }, t: clock.now() });

it('saves the rest of a push when one write is too big to store, and says one was refused', async () => {
  const { push, refuse, rows } = await server();
  refuse('string or blob too big: SQLITE_TOOBIG');
  expect(await push([setting('a'), setting('bad'), setting('b')])).toEqual([{ t: 'ack', id: 'p', seq: expect.any(Number), refused: 'invalid' }]);
  expect(rows('entities')).toEqual(['a', 'b']);
  expect(rows('oplog')).toEqual(['a', 'b']);
});

it('saves nothing of a push that fails for another reason, and all of it when it’s sent again', async () => {
  const { db, push, refuse, rows } = await server();
  refuse('disk I/O error');
  const ops = [setting('a'), setting('bad'), setting('b')];
  await expect(push(ops)).rejects.toThrow(/disk/);
  expect([rows('entities'), rows('oplog')]).toEqual([[], []]);
  db.exec('DROP TRIGGER refuse');
  expect(await push(ops)).toEqual([{ t: 'ack', id: 'p', seq: expect.any(Number) }]);
  expect([rows('entities'), rows('oplog')]).toEqual([['a', 'b', 'bad'], ['a', 'b', 'bad']]);
});

it('doesn’t say an agent’s write was saved when another push failed while it waited', async () => {
  const { db, workspace, push, refuse } = await server();
  const actor = { id: 'u_1:agent', name: 'Agent', isAgent: true };
  const run = (name: string, args: Record<string, unknown>) => workspace.runTool(name, args, actor, false);
  await push([{ k: 'collection', id: 'notes', f: { name: 'Notes', kind: 'normal', fields: [], views: [], order: 'a' }, t: clock.now() }]);
  refuse('string or blob too big: SQLITE_TOOBIG');
  let answer!: (role: string) => void;
  directory.role.mockImplementationOnce(() => new Promise((r) => (answer = r)));
  const waiting = run('create_page', { title: 'Plan' });
  await push([setting('bad')]);
  answer('member');
  const made = await waiting;
  // saved, or refused: never one said and the other done
  expect(db.prepare("SELECT COUNT(*) AS n FROM entities WHERE kind = 'page' AND data LIKE '%Plan%'").get()!.n).toBe(made.ok ? 1 : 0);
  expect(made).toMatchObject({ ok: true });
});

it('keeps only short ids in where someone is', async () => {
  const { send, attachment } = await server();
  await send({ t: 'presence', pageId: { deep: 1 }, blockId: 'x'.repeat(5000) });
  expect(attachment()).toMatchObject({ pageId: null, blockId: 'x'.repeat(100) });
});
