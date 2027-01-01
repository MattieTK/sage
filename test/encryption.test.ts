import { DEFAULT_BACKGROUND_MODEL } from '../shared/agents';
import { TeamAgents } from '../worker/team-agent';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi } from 'vitest';
import { BACKGROUND_CONTEXT } from '@earendil-works/chord/context';
import { createModels } from '@earendil-works/pi-ai/models';
import { createRegistry, Harness } from '@earendil-works/pi-durable';
import { SqliteStorage } from '@earendil-works/pi-durable/storage/sqlite';
import { NodeSqliteDatabase } from '@earendil-works/pi-durable/storage/sqlite/node';
import { agentDatabase, advanceAgent } from '../worker/agent-encryption';
import { openVault, Cipher, requiresEncryption } from '../worker/encryption';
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
const auth = vi.hoisted(() => ({ sharingMembers: vi.fn(), role: vi.fn(), configure: vi.fn(), personalAccess: vi.fn(), listConnections: vi.fn() }));
vi.mock('../worker/objects', () => ({ directory: () => auth, backgroundAgent: () => auth }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const { WorkspaceDO } = await import('../worker/workspace-do');
const { DirectoryDO } = await import('../worker/directory');

const master = randomBytes(32);
const env = {
  DEPLOYMENT: 'private',
  CONTENT_KEY: { get: async () => master.toString('hex') },
  CONTENT_KEY_SHA256: createHash('sha256').update(master).digest('hex'),
} as Env;
const owner = { id: 'u_1', name: 'Example', role: 'owner' as const, handle: 'one' };
const info = { id: 'w_one', name: 'Secret project', owner };

function fixture() {
  const db = new DatabaseSync(':memory:');
  let opening: Promise<unknown> | undefined;
  let alarm: number | null = null;
  const storage = {
    sql: {
      exec(q: string, ...args: unknown[]) {
        const rows =
          !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))
            ? (db.exec(q), [])
            : db.prepare(q).all(...(args.map((a) => (a instanceof ArrayBuffer ? new Uint8Array(a) : a)) as never[]));
        return Object.assign(rows, { toArray: () => rows });
      },
    },
    transactionSync<T>(fn: () => T) {
      // Savepoints, since the real one can be called inside itself.
      db.exec('SAVEPOINT nested');
      try {
        const result = fn();
        db.exec('RELEASE nested');
        return result;
      } catch (e) {
        db.exec('ROLLBACK TO nested; RELEASE nested');
        throw e;
      }
    },
    getAlarm: async () => alarm,
    setAlarm: async (at: number) => {
      alarm = at;
    },
  };
  const ctx = {
    id: 'object-1',
    storage,
    getWebSockets: () => [],
    setWebSocketAutoResponse() {},
    waitUntil() {},
    blockConcurrencyWhile(fn: () => Promise<unknown>) {
      return (opening = fn());
    },
  } as unknown as DurableObjectState;
  return {
    ctx,
    db,
    async workspace(config: Env = env) {
      const ws = new WorkspaceDO(ctx, config);
      await opening;
      return ws;
    },
    async directory(config: Env = env) {
      const d = new DirectoryDO(ctx, config);
      await opening;
      return d;
    },
  };
}

it('authenticates every seal, isolates records and rejects missing, changed and cross-object keys', async () => {
  const { ctx, db } = fixture();
  const a = await openVault(ctx, env, 'workspace');
  const b = await openVault(ctx, env, 'workspace');
  const payload = a.seal(['notes', '1'], 'hello');
  expect(b.open(['notes', '1'], payload).toString()).toBe('hello');
  expect(Buffer.from(a.seal(['notes', '1'], 'hello')).equals(Buffer.from(payload))).toBe(false);
  expect(() => a.open(['notes', '2'], payload)).toThrow();
  new Uint8Array(payload)[15] ^= 1;
  expect(() => a.open(['notes', '1'], payload)).toThrow();
  await expect(openVault(ctx, { ...env, CONTENT_KEY: undefined }, 'workspace')).rejects.toThrow();
  await expect(openVault(ctx, { ...env, CONTENT_KEY: { get: async () => '0'.repeat(64) } }, 'workspace')).rejects.toThrow();
  await expect(openVault(ctx, { ...env, DEPLOYMENT: 'public' }, 'workspace')).rejects.toThrow();
  await expect(openVault({ ...ctx, id: 'object-2' } as never, env, 'workspace')).rejects.toThrow();
  await expect(openVault(ctx, env, 'agent')).rejects.toThrow();
  const wrapped = db.prepare('SELECT wrapped FROM sage_envelope').get()!.wrapped as Uint8Array;
  const recovered = new Cipher(master).open(['sage', 'private', 'workspace', 'object-1'], wrapped);
  expect(a.open(['test'], new Cipher(recovered).seal(['test'], 'recovery')).toString()).toBe('recovery');
  db.exec('DELETE FROM sage_envelope');
  await expect(openVault(ctx, env, 'workspace')).rejects.toThrow();
});

it('resumes a legacy workspace, preserving history, tools, files and new edits during conversion', async () => {
  const f = fixture();
  const legacy = await f.workspace({} as Env);
  await legacy.init({ ...info, seed: 'tutorial' });
  await legacy.webAccess('chat', { hosts: ['api.github.com'] });
  const page = await legacy.capture({ target: 'new', title: 'Legacy name', text: 'Legacy note' }, owner);
  const bytes = new Uint8Array(1_500_000).fill(17);
  const key = 'abc/important.txt';
  await legacy.putFile(key, 'text/plain', bytes.buffer);
  const before = await legacy.info();
  const states = await legacy.exportStates();
  const versions = await legacy.pageVersions(page.pageId);
  f.db.exec("DELETE FROM block_pages; DELETE FROM meta WHERE k='block_pages'");
  const first = await f.workspace();
  expect(await first.encryptionStatus()).toBe('migrating');
  expect(await first.info()).toEqual(before);
  expect(await first.webAccess('chat')).toEqual(['api.github.com']);
  expect(f.db.prepare("SELECT typeof(v) AS t FROM meta WHERE k='web_access'").get()!.t).toBe('blob');
  await first.webAccess('chat', { hosts: ['docs.example.org'] });
  expect(await first.pageVersions(page.pageId)).toEqual(versions);
  expect(await first.exportStates()).toEqual(states);
  expect(await first.fileKeyFor('abc')).toBe(key);
  await first.capture({ target: 'today', text: 'During migration' }, owner);
  await first.putFile('xyz/second.md', 'text/plain', new ArrayBuffer(0));
  const ws = await f.workspace();
  for (let i = 0; i < 10 && (await ws.encryptionStatus()) !== 'encrypted'; ++i) await ws.alarm();
  expect(await ws.encryptionStatus()).toBe('encrypted');
  expect(await ws.webAccess('chat')).toEqual(['docs.example.org']);
  const restored = await f.workspace();
  expect(await restored.pageVersions(page.pageId)).toEqual(versions);
  expect(JSON.stringify(await restored.exportStates())).toContain('During migration');
  expect(await restored.fileKeyFor('abc')).toBe(key);
  expect((await restored.listFiles(null, 1)).rows[0].name).toBe('important.txt');
  expect((await restored.listFiles(key, 1)).rows[0].key).toBe('xyz/second.md');
  expect(await restored.getFile('abc/other')).toBeNull();
  expect(Buffer.from((await restored.getFile(key))!.data).equals(bytes)).toBe(true);
  expect((await restored.getFile('xyz/second.md'))!.data.byteLength).toBe(0);
  auth.role.mockResolvedValue('owner');
  const agent = { id: 'agent:u_1:mcp', name: 'Bot', isAgent: true };
  expect(JSON.stringify(await restored.runTool('get_page', { page: page.pageId }, agent, true))).toContain('Legacy note');
  expect((await restored.runTool('create_page', { title: 'test' }, agent, true)).ok).toBe(false);
  expect((await restored.runTool('create_page', { title: 'Bot draft' }, agent, false)).ok).toBe(true);
  auth.role.mockResolvedValue(null);
  // An out-of-date local member list cannot override the directory.
  expect((await restored.runTool('get_page', { page: page.pageId }, agent, false)).ok).toBe(false);
  await restored.removeMember(owner.id);
  expect((await restored.runTool('get_page', { page: page.pageId }, agent, false)).ok).toBe(false);
  for (const [table, field] of [
    ['entities', 'data'],
    ['oplog', 'fields'],
    ['files', 'data'],
  ]) {
    expect(f.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE typeof(${field})!='blob'`).get()!.n).toBe(0);
  }
  expect(
    f.db.prepare("SELECT count(*) AS n FROM files WHERE key LIKE '%important%' OR (part=0 AND typeof(name)!='blob')").get()!.n,
  ).toBe(0);
  await expect(f.workspace({} as Env)).rejects.toThrow(/Missing deployment/);
  f.db.exec("UPDATE entities SET data='{}'");
  await expect((await f.workspace()).exportStates()).rejects.toThrow();
  f.db.exec('DROP TABLE sage_envelope');
  await expect(f.workspace()).rejects.toThrow(/Missing encryption envelope/);
});

it('seals directory workspace names without changing memberships', async () => {
  const f = fixture();
  const dir = await f.directory({} as Env);
  const w = (await dir.newWorkspace(owner.id, 'Private project'))!;
  const d = await f.directory();
  expect(await d.workspaces(owner.id)).toEqual([w]);
  expect(f.db.prepare('SELECT typeof(name) AS t FROM workspaces').get()!.t).toBe('blob');
  await d.renameWorkspace(w.id, 'Renamed');
  expect((await (await f.directory()).workspaceRecord(w.id))?.name).toBe('Renamed');
});

it('converts pi-durable history and reads fresh agent records through the encrypted SQLite adapter', async () => {
  const f = fixture();
  const adapter = new NodeSqliteDatabase(f.db);
  const legacy = await SqliteStorage.open(adapter, { prefix: 'pi_' });
  const id = 1 as never;
  const context = {} as never;
  await legacy.commit([[{ type: 'conversation', value: { id, title: 'sensitive' } }]] as never, () => {}, context);
  const vault = await openVault(f.ctx, env, 'agent');
  advanceAgent(f.ctx.storage, vault);
  const secured = await SqliteStorage.open(agentDatabase(adapter, vault), { prefix: 'pi_' });
  // Exercise both json_each and multi-row VALUES batches (rows over 8 KiB).
  const texts = ['sensitive result', 'sensitive note', 'sensitive'.repeat(1000), 'sensitive'.repeat(1100)];
  await secured.commit(
    [
      texts.map((text, i) => ({ type: 'entry', value: { id: i + 2, conversationId: 1, text } })),
      [{ type: 'submission', value: { id: 6, conversationId: 1, status: 'queued', requestId: 'run', text: 'sensitive prompt' } }],
    ] as never,
    () => {},
    context,
  );
  for (let i = 0; i < 8 && vault.migrating; i++) advanceAgent(f.ctx.storage, vault);
  expect(vault.migrating).toBe(false);
  const reopened = await SqliteStorage.open(agentDatabase(adapter, vault), { prefix: 'pi_' });
  expect(await reopened.conversation(id, context)).toMatchObject({ title: 'sensitive' });
  for (const [i, text] of texts.entries())
    expect(await reopened.entry((i + 2) as never, context)).toMatchObject({ entry: { text } });
  expect(await reopened.submissionByRequest(id, 'run', context)).toMatchObject({ text: 'sensitive prompt' });
  for (const table of ['conversations', 'entries', 'submissions'])
    for (const { record } of f.db.prepare('SELECT record FROM pi_' + table).all())
      expect(record).not.toContain('sensitive');
});

it('deduplicates a retried handoff after reopening the encrypted Pi conversation', async () => {
  const { ctx, db } = fixture();
  const adapter = new NodeSqliteDatabase(db);
  // Retain the database across Harness.close(), like a Durable Object restart.
  adapter.close = async () => {};
  async function submit() {
    const vault = await openVault(ctx, env, 'agent');
    const storage = await SqliteStorage.open(agentDatabase(adapter, vault), { prefix: 'pi_' });
    const harness = await Harness.open(storage, { models: createModels(), registry: createRegistry() }, BACKGROUND_CONTEXT);
    try {
      const conversation = await harness.root(BACKGROUND_CONTEXT);
      const receipt = await conversation.submit({
        type: 'input', content: 'sensitive handoff', requestId: 'chat:v1:unique', whenBusy: 'followUp',
      }, BACKGROUND_CONTEXT);
      return receipt.id;
    } finally {
      await harness.close(BACKGROUND_CONTEXT);
    }
  }
  const original = await submit();
  expect(await submit()).toBe(original);
  const records = db.prepare('SELECT record FROM pi_submissions').all();
  expect(records).toHaveLength(1);
  expect(String(records[0].record)).not.toContain('sensitive handoff');
  db.close();
});

it('rejects unexpected pi payload statements before passing data to SQLite', async () => {
  const f = fixture();
  const vault = await openVault(f.ctx, env, 'agent');
  const db = agentDatabase(new NodeSqliteDatabase(f.db), vault);
  expect(() => db.run('INSERT INTO pi_entries VALUES (?, ?)', 1, 'sensitive')).toThrow(/Unrecognised/);
  expect(() => db.runCounted('UPDATE pi_entries SET record = ?', 'sensitive')).toThrow(/Unrecognised/);
});

it('rolls back the entire conversion batch on a failed write and resumes without changing sync data', async () => {
  const f = fixture();
  const legacy = await f.workspace({} as Env);
  await legacy.init({ ...info, seed: 'tutorial' });
  const before = await legacy.exportStates();
  f.db.exec(`CREATE TRIGGER interrupt_batch BEFORE UPDATE ON entities WHEN old.rowid = 3
    BEGIN SELECT RAISE(ABORT, 'interrupted'); END`);
  await expect(f.workspace()).rejects.toThrow(/interrupted/);
  expect(f.db.prepare('SELECT stage, cursor FROM sage_envelope').get()).toMatchObject({ stage: 0, cursor: 0 });
  expect(f.db.prepare("SELECT count(*) AS n FROM entities WHERE typeof(data) = 'blob'").get()!.n).toBe(0);
  expect(f.db.prepare("SELECT typeof(v) AS t FROM meta WHERE k='name'").get()!.t).toBe('text');
  f.db.exec('DROP TRIGGER interrupt_batch');
  const restored = await f.workspace();
  for (let i = 0; i < 10 && (await restored.encryptionStatus()) !== 'encrypted'; ++i) await restored.alarm();
  expect(await restored.encryptionStatus()).toBe('encrypted');
  expect(await restored.exportStates()).toEqual(before);
});

it('checks an agent’s page revision across an encrypted workspace restart and an intervening capture', async () => {
  const f = fixture();
  auth.role.mockResolvedValue('owner');
  const ws = await f.workspace();
  await ws.init({ ...info, seed: 'tutorial' });
  const { pageId: page } = await ws.capture({ target: 'new', title: 'Shared', text: 'First' }, owner);
  const agent = { id: 'agent:u_1:mcp', name: 'Review', isAgent: true };
  const { markdown, revision } = (await ws.runTool('get_page', { page }, agent, true)).result as { markdown: string; revision: string };
  const reopened = await f.workspace();
  const write = () => reopened.runTool('replace_page_content', { page, markdown, revision }, agent, false);
  expect((await write()).ok).toBe(true);
  await reopened.runTool('insert_markdown', { page, markdown: '- Later' }, owner, false);
  expect(await write()).toMatchObject({ ok: false, error: expect.stringMatching(/stale/) });
  expect((await reopened.runTool('get_page', { page }, agent, true)).result).toMatchObject({ markdown: expect.stringContaining('Later') });
});

it('checks the current directory role on a hibernated socket, tool call and capture', async () => {
  const f = fixture();
  const ws = await f.workspace();
  await ws.init(info);
  const socket = {
    deserializeAttachment: () => ({ userId: owner.id, role: 'owner', ready: true }),
    send: vi.fn(), close: vi.fn(),
  };
  const push = JSON.stringify({ t: 'push', id: 'batch', ops: [
    { k: 'page', id: 'note', t: '1700000000000-0001-test', a: 'someone-else', f: { title: 'Note' } },
  ] });
  const actor = { id: 'agent:u_1:client', name: 'Bot', isAgent: true };
  auth.role.mockResolvedValue('reader');
  await ws.webSocketMessage(socket as never, push);
  expect(auth.role).toHaveBeenCalledWith(owner.id, info.id);
  expect(await ws.exportStates()).toEqual([]);
  expect((await ws.runTool('create_page', { title: 'New' }, actor, false)).ok).toBe(false);
  await expect(ws.capture({ text: 'Hi' }, actor)).rejects.toThrow(/revoked/);
  expect((await ws.info()).members).toEqual([expect.objectContaining({ id: owner.id })]);
  auth.role.mockResolvedValue('member');
  await ws.webSocketMessage(socket as never, push);
  expect(f.db.prepare('SELECT actor FROM oplog').get()?.actor).toBe(owner.id);
  auth.role.mockResolvedValue(null);
  socket.send.mockClear();
  await ws.webSocketMessage(socket as never, JSON.stringify({ t: 'hello', since: 0 }));
  expect(socket.close).toHaveBeenCalledWith(4003, 'removed');
  expect(socket.send).not.toHaveBeenCalled();
});

it('runs background agents as the workspace’s owner, whoever their page or their caller names', async () => {
  const f = fixture();
  const ws = await f.workspace();
  await ws.init({ ...info, seed: 'tutorial' });
  const t = '1700000000000-0001-test';
  const fields = { title: 'Planner', collectionId: 'agents', createdBy: 'other' };
  await ws.importStates([{ k: 'page', id: 'planner', f: fields, c: { title: t, collectionId: t, createdBy: t } }], 'other');
  expect(auth.configure).toHaveBeenCalledWith(expect.objectContaining({ ownerId: owner.id, agentId: 'planner' }));
  auth.role.mockResolvedValue('owner');
  const made = await ws.runTool('create_page', { title: 'New' }, { id: 'agent:other:bg-planner', name: 'Planner', isAgent: true }, false, 'planner');
  expect(made.ok).toBe(true);
  expect(auth.role).toHaveBeenLastCalledWith(owner.id, info.id);
  expect((await ws.exportStates()).find((s) => s.f.title === 'New')?.f.createdBy).toBe('agent:u_1:bg-planner');
  auth.role.mockResolvedValue(null);
  expect((await ws.runTool('get_workspace_overview', {}, { id: 'agent:u_1:bg-planner', name: 'Planner', isAgent: true }, false, 'planner')).ok).toBe(false);
});

it('persists encrypted event snapshots, preserving scheduled notes across manual triggers and retries', async () => {
  const f = fixture();
  let ws = await f.workspace();
  await ws.init({ ...info, seed: 'tutorial' });
  auth.role.mockResolvedValue('owner');
  const actor = { id: 'agent:u_1:test', name: 'Test', isAgent: true };
  const call = async (name: string, args: Record<string, unknown>) => {
    const result = await ws.runTool(name, args, actor, false);
    expect(result.error).toBeUndefined();
    return result.result as { id: string; revision: string; event: { next: unknown; memory: string } };
  };
  const created = await call('create_page', {
    title: 'Briefing', collection: 'agents', markdown: '- Open reviews',
    properties: { 'Run via': 'MCP event', Schedule: 'daily at 9am', Enabled: true, 'Time zone': 'UTC' },
  });
  const agentId = created.id;
  const edit = { page: agentId, revision: created.revision, event_next: 'Release', scheduled_only: true, event_memory: 'Use UTC' };
  await call('update_page', edit);
  expect((await ws.runTool('update_page', edit, actor, false)).ok).toBe(false);
  expect((await ws.runTool('update_page', edit, actor, true)).ok).toBe(false);
  expect((await ws.runTool('get_workspace_overview', {}, actor, false, agentId)).ok).toBe(false);
  const cursor = (await ws.pollEvents({ agentId }))!.cursor;
  const requestId = crypto.randomUUID();
  expect(await ws.publishEvent(agentId, undefined, { requestId, revision: created.revision })).toBe(false);
  const manual = { requestId, revision: (await call('get_page', { page: agentId })).revision };
  expect(await ws.publishEvent(agentId, undefined, manual)).toBe(true);
  const alarm = { at: Date.now(), schedule: 'daily at 9am', timezone: 'UTC' };
  expect(await ws.publishEvent(agentId, { ...alarm, schedule: 'old' })).toBe(false);
  expect(await ws.publishEvent(agentId, alarm)).toBe(true);
  const page = await call('get_page', { page: agentId });
  expect(page.event).toEqual({ next: null, memory: 'Use UTC' });
  await call('update_page', { page: agentId, revision: page.revision, event_next: 'Tomorrow', event_memory: 'New' });
  ws = await f.workspace();
  expect(await ws.publishEvent(agentId, alarm)).toBe(false);
  expect(await ws.publishEvent(agentId, undefined, manual)).toBe(true);
  expect((await call('get_page', { page: agentId })).event.next).toMatchObject({ text: 'Tomorrow' });
  expect(f.db.prepare("SELECT count(*) AS n FROM agent_events WHERE typeof(payload)='blob'").get()?.n).toBe(2);
  const first = (await ws.pollEvents({ agentId, cursor, maxEvents: 1 }))!;
  expect(first).toMatchObject({ hasMore: true, events: [{ data: { next: '', memory: 'Use UTC', source: 'manual' } }] });
  const second = (await ws.pollEvents({ agentId, cursor: first.cursor }))!;
  expect(second).toMatchObject({ hasMore: false, events: [{ data: { next: 'Release', memory: 'Use UTC', source: 'schedule', instructions: '- Open reviews' } }] });
  expect((await ws.pollEvents({ agentId, cursor }))?.events).toEqual([...first.events, ...second.events]);
  expect((await ws.pollEvents({ agentId }))?.events).toEqual([]);
  expect((await ws.pollEvents({ agentId, cursor: second.cursor }))?.events).toEqual([]);
  await call('update_page', { page: agentId, properties: { 'Run via': 'Sage' } });
  expect(await ws.pollEvents({ agentId, cursor })).toBeNull();
  expect(f.db.prepare('SELECT count(*) AS n FROM agent_events').get()?.n).toBe(0);
});

it('seals personal notes separately from the replica and binds ciphertext to the private instance', async () => {
  const f = fixture();
  const ws = await f.workspace();
  await ws.init({ ...info, seed: 'tutorial' });
  auth.role.mockResolvedValue('owner');
  auth.personalAccess.mockResolvedValue({ generation: 1, valid: true });
  auth.listConnections.mockResolvedValue({ connections: [] });
  const id = crypto.randomUUID();
  const target = 'agent:' + id;
  const page = { name: 'Private title', instructions: 'Private body', model: DEFAULT_BACKGROUND_MODEL };
  const settings = { enabled: false, schedule: '', timezone: 'UTC', memory: 'confidential reminder', next: 'private followup', sites: [] };
  await ws.connectionGrants(owner.id, target, { page, grants: [], settings });
  const row = f.db.prepare('SELECT data FROM personal_agents').get()!;
  expect(row.data).toBeInstanceOf(Uint8Array);
  expect(Buffer.from(row.data as Uint8Array).toString()).not.toContain(settings.memory);
  const next = await f.workspace();
  expect((await next.agentRoute(id, owner.id))?.settings).toEqual(settings);
  const runner = (await next.agentRoute(id, owner.id))!.instance;
  expect((await next.agentBrief(id, runner)).instructions).toBe('Private body');
  expect(await next.runnable(id)).toBe(false);
  expect((await next.connectionGrants('other', target)).page).toBeUndefined();
  expect((await next.connectionGrants(owner.id, target)).page).toEqual(page);
  expect(JSON.stringify(await next.exportStates())).not.toMatch(/confidential reminder|private followup|Private title|Private body/);
  f.db.exec("UPDATE personal_agents SET instance='another'");
  await expect(next.agentRoute(id, owner.id)).rejects.toThrow();
});

it('takes back a move that closes a loop, reading where the line was from the sealed log', async () => {
  const f = fixture();
  const ws = await f.workspace();
  await ws.init({ ...info, seed: false });
  const at = (ms: number) => `${1_700_000_000_000 + ms}-0000-x`;
  const line = (id: string, order: string, parentId: string | null, t: string) =>
    ({ k: 'block' as const, id, f: { pageId: 'p', parentId, order, text: id }, c: { pageId: t, parentId: t, order: t, text: t } });
  await ws.importStates([line('top', 'V', null, at(0)), line('x', 'V', 'top', at(0)), line('y', 'k', 'top', at(0))], 'u_1');
  await ws.importStates([line('x', 'V', 'y', at(1))], 'u_1');
  await ws.importStates([line('y', 'V', 'x', at(2))], 'u_1');
  const parents = Object.fromEntries((await ws.exportStates()).filter(s => s.k === 'block').map(s => [s.id, [s.f.parentId, s.f.order]]));
  expect(parents).toEqual({ top: [null, 'V'], x: ['y', 'V'], y: ['top', 'k'] });
  expect(f.db.prepare("SELECT typeof(fields) AS t FROM oplog WHERE actor = 'system' AND kind = 'block'").get()!.t).toBe('blob');
});

it('converts shared policies, pinned text, pending edits and team schedules outside the replica', async () => {
  const f = fixture();
  const ws = await f.workspace({} as Env);
  await ws.init({ ...info, seed: false });
  auth.sharingMembers.mockResolvedValue([{ id: owner.id, role: 'owner', generation: 0 }, { id: 'bea', role: 'member', generation: 0 }]);
  const created = await ws.changeAgentShare(owner.id, {
    action: 'create', name: 'Morning agent', instructions: 'Read the board', policy: { general: 'edit', grants: [] },
  });
  if ('error' in created) throw new Error(created.error);
  const before = (await ws.agentShare('bea', created.id))!;
  await ws.changeAgentShare('bea', { action: 'propose', id: before.id, version: before.version, name: 'Revision', instructions: 'Read the latest notes' });
  const link = { id: before.id, revision: before.revision, approval: before.teamApproval };
  new TeamAgents(f.ctx.storage.sql).install(info.id, owner.id, link, {
    enabled: false, allowRunners: true, model: DEFAULT_BACKGROUND_MODEL, schedule: '', timezone: 'UTC',
  });
  const first = await f.workspace();
  for (let i = 0; i < 10 && await first.encryptionStatus() !== 'encrypted'; i++) await first.alarm();
  expect(await first.encryptionStatus()).toBe('encrypted');
  const restored = await f.workspace();
  for (const table of ['agent_shares', 'agent_share_revisions', 'agent_share_proposals', 'team_agents']) {
    expect(f.db.prepare(`SELECT typeof(data) AS t FROM ${table}`).get()).toEqual({ t: 'blob' });
  }
  expect(await restored.agentShare(owner.id, created.id)).toMatchObject({
    name: 'Morning agent', instructions: 'Read the board', proposals: [{ author: 'bea', instructions: 'Read the latest notes' }],
  });
  const vault = await openVault(f.ctx, env, 'workspace');
  expect(new TeamAgents(f.ctx.storage.sql, vault).active(created.id)?.publication).toEqual(link);
  expect(JSON.stringify(await restored.exportStates())).not.toMatch(/Morning agent|Read the board|latest notes/);
});

it('refuses to initialise a second encryption identity over an existing database', async () => {
  for (const name of ['original_key_guard', 'original_envelope']) {
    const { ctx, db } = fixture();
    db.exec(`CREATE TABLE ${name} (id INTEGER PRIMARY KEY)`);
    expect(() => requiresEncryption(ctx, {} as Env)).toThrow(/Missing deployment/);
    await expect(openVault(ctx, env, 'workspace')).rejects.toThrow(/namespace mismatch/);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name GLOB 'sage_*'").all()).toEqual([]);
    db.close();
  }
});
