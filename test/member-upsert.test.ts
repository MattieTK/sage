// Every agent tool call on a write connection, and every person opening the workspace, records who they
// are. Usually nothing about them has changed: then the real WorkspaceDO writes no row and tells no one.
import { beforeEach, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { Member } from '../shared/types';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
const directory = vi.hoisted(() => ({ role: vi.fn(async () => 'member'), configure: vi.fn(async () => ({})), forget: vi.fn(async () => {}) }));
vi.mock('../worker/objects', () => ({ directory: () => directory, backgroundAgent: () => directory }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const { WorkspaceDO } = await import('../worker/workspace-do');
beforeEach(() => void vi.clearAllMocks());

const noop = () => {};
const SOCKETS = 3;

async function setup() {
  const db = new DatabaseSync(':memory:');
  let writes = 0;
  const sql = {
    exec(q: string, ...args: unknown[]) {
      if (/^INSERT OR REPLACE INTO members/.test(q)) writes++;
      const rows = !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, '')) ? (db.exec(q), []) : db.prepare(q).all(...(args as never[]));
      return Object.assign(rows, { toArray: () => rows.map((r) => ({ ...(r as object) })) });
    },
  };
  let sent: { t: string; members?: Member[] }[] = [];
  // one person on two devices, the other still connecting
  const sockets = Array.from({ length: SOCKETS }, (_, i) => ({
    deserializeAttachment: () => ({ sid: 's' + i, userId: 'u_1', name: 'Ada', role: 'owner', at: 0, ready: i < 2, kinds: true }),
    serializeAttachment: noop, close: noop, send: (s: string) => void sent.push(JSON.parse(s)),
  }));
  const ctx = { id: 'o', storage: { sql, transactionSync: <T>(f: () => T) => f(), getAlarm: async () => null, setAlarm: noop }, getWebSockets: () => sockets, setWebSocketAutoResponse: noop, waitUntil: noop };
  const workspace = new WorkspaceDO(ctx as never, {} as never);
  await workspace.init({ id: 'w1', name: 'W', owner: { id: 'u_1', name: 'Ada', role: 'owner', handle: 'ada' }, seed: false });
  const tool = (name = 'Claude') => workspace.runTool('add_to_journal', { markdown: 'Note' }, { id: 'agent:u_1:mcp-1', name, isAgent: true }, false);
  const count = () => {
    const out = { writes, members: sent.filter((m) => m.t === 'members').length };
    writes = 0;
    sent = [];
    return out;
  };
  count();
  return { workspace, tool, count };
}

it('writes and announces an agent once, not on every tool call', async () => {
  const s = await setup();
  for (let i = 0; i < 10; i++) expect((await s.tool()).ok).toBe(true);
  // the first call is the agent's first sight
  expect(s.count()).toEqual({ writes: 1, members: SOCKETS });
  for (let i = 0; i < 10; i++) await s.tool();
  expect(s.count()).toEqual({ writes: 0, members: 0 });
});

it('still writes and announces an agent that was renamed', async () => {
  const s = await setup();
  await s.tool();
  s.count();
  for (let i = 0; i < 10; i++) await s.tool('Claude Code');
  expect(s.count()).toEqual({ writes: 1, members: SOCKETS });
  const members = (await s.workspace.info()).members;
  expect(members.find((m) => m.id === 'agent:u_1:mcp-1')).toMatchObject({ name: 'Claude Code', isAgent: true });
});

it('writes a person who connects again only when something about them changed', async () => {
  const s = await setup();
  const mal: Member = { id: 'u_2', name: 'Mal', handle: 'mal', email: 'mal@example.com', role: 'member', color: '#123456' };
  await s.workspace.upsertMember(mal);
  expect(s.count()).toEqual({ writes: 1, members: SOCKETS });
  // the same fields in another order are the same person
  for (let i = 0; i < 10; i++) await s.workspace.upsertMember({ role: 'member', color: '#123456', email: 'mal@example.com', handle: 'mal', name: 'Mal', id: 'u_2' });
  expect(s.count()).toEqual({ writes: 0, members: 0 });
  await s.workspace.upsertMember({ ...mal, role: 'reader' });
  expect(s.count()).toEqual({ writes: 1, members: SOCKETS });
  // a field dropped is a change too
  await s.workspace.upsertMember({ ...mal, role: 'reader', email: undefined });
  expect(s.count()).toEqual({ writes: 1, members: SOCKETS });
  expect((await s.workspace.info()).members.find((m) => m.id === 'u_2')).toEqual({ id: 'u_2', name: 'Mal', handle: 'mal', role: 'reader', color: '#123456' });
});
