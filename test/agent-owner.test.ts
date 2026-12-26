import { DEFAULT_BACKGROUND_MODEL } from '../shared/agents';
import { pullRequestRecipe, RECIPE_CONNECTION } from '../shared/recipes';
// A background agent is the workspace's: whoever sets it up, it acts as the workspace's owner. Decided by the
// real WorkspaceDO from its members, so nothing synced and nothing the caller says can pick someone else.
import { beforeEach, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { HLC } from '../shared/hlc';
import type { Member } from '../shared/types';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
vi.mock('agents/lifecycle', () => ({}));
vi.mock('agents/schedules', () => ({}));
const objects = vi.hoisted(() => ({
  scopeRepositories: vi.fn(), sharingMembers: vi.fn(),
  run: vi.fn(), stop: vi.fn(), status: vi.fn(async () => ({ config: {}, busy: false, pending: 0, log: [] })),
  role: vi.fn(async (_user: string, _ws: string): Promise<string | null> => 'member'),
  configure: vi.fn(async (_: { agentId: string; ownerId: string; enabled: boolean }) => ({})),
  retire: vi.fn(async () => {}),
  forget: vi.fn(async () => {}), personalAccess: vi.fn(), listConnections: vi.fn(), invokeConnection: vi.fn(),
}));
vi.mock('../worker/objects', () => ({ directory: () => objects, backgroundAgent: () => objects }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const { WorkspaceDO } = await import('../worker/workspace-do');
beforeEach(() => void vi.clearAllMocks());

const ON = { agent_enabled: true, agent_schedule: 'every 5 minutes', agent_timezone: 'UTC' };
const noop = () => {};
const person = (id: string, role: Member['role']): Member => ({ id, name: id === 'ada' ? 'Ada' : 'Mal', role, handle: id });

async function setup() {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(q: string, ...args: unknown[]) {
      const rows = !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, '')) ? (db.exec(q), []) : db.prepare(q).all(...(args as never[]));
      return Object.assign(rows, { toArray: () => rows });
    },
  };
  let work: Promise<unknown>[] = [];
  const ctx = { id: 'o', storage: { sql, transactionSync: <T>(f: () => T) => f(), getAlarm: async () => null, setAlarm: noop }, getWebSockets: () => [], setWebSocketAutoResponse: noop, waitUntil: (p: Promise<unknown>) => void work.push(p) };
  const open = () => new WorkspaceDO(ctx as never, {} as never);
  const settle = async () => { const w = work; work = []; await Promise.all(w); };
  let ws = open();
  await ws.init({ id: 'w1', name: 'W', owner: person('ada', 'owner'), seed: false });
  await ws.upsertMember(person('mal', 'member'));
  const clock = new HLC('test');
  const push = async (userId: string, f: Record<string, unknown>, id = 'page1') => {
    const socket = { deserializeAttachment: () => ({ sid: 's', userId, role: 'member', ready: true, kinds: true }), serializeAttachment: noop, close: noop, send: noop };
    await ws.webSocketMessage(socket as never, JSON.stringify({ t: 'push', id: 'p', ops: [{ k: 'page', id, f, t: clock.now() }] }));
    await settle();
  };
  const tool = (name: string, args = {}, as = 'mal') => ws.runTool(name, args, { id: `agent:${as}:bg-page1`, name: 'A', isAgent: true }, false, 'page1');
  return { db, push, settle, tool, get ws() { return ws; }, restart: () => void (ws = open()) };
}
const configured = () => objects.configure.mock.calls.at(-1)?.[0];

it('acts as the workspace’s owner, whoever made it, switched it on or claims it', async () => {
  const s = await setup();
  await s.push('mal', { title: 'Planner', collectionId: 'agents', createdBy: 'mal', props: ON });
  expect(configured()).toMatchObject({ agentId: 'page1', ownerId: 'ada', enabled: true });
  expect(await s.ws.agentBrief('page1')).toMatchObject({ ownerName: 'Ada' });
  objects.role.mockClear();
  const { ok, result } = await s.tool('add_to_journal', { markdown: 'Plan' });
  expect({ ok, result }).toMatchObject({ ok: true });
  expect(objects.role.mock.calls).toEqual([['ada', 'w1']]);
  const journal = (await s.ws.exportStates()).find((x) => x.f.journalDate);
  expect(journal?.f).toMatchObject({ journalUser: 'ada', createdBy: 'agent:ada:bg-page1' });
});

it('goes on working when the member who made it has left', async () => {
  const s = await setup();
  await s.push('mal', { title: 'Planner', collectionId: 'agents', props: ON });
  await s.ws.setMembers([person('ada', 'owner')]);
  objects.role.mockImplementation(async (user) => (user === 'ada' ? 'owner' : null));
  expect((await s.tool('get_workspace_overview')).ok).toBe(true);
  objects.role.mockImplementation(async () => 'member');
});

it('stops when its page is trashed or leaves the Agents collection', async () => {
  const s = await setup();
  const stopped = async (times: number) => {
    expect(objects.retire).toHaveBeenCalledTimes(times);
    await expect(s.ws.agentBrief('page1')).rejects.toThrow(/revoked/);
    expect((await s.tool('get_workspace_overview')).ok).toBe(false);
  };
  await s.push('ada', { title: 'Planner', collectionId: 'agents', props: ON });
  await s.push('mal', { deleted: true });
  await stopped(1);
  await s.push('mal', { deleted: false });
  expect((await s.tool('get_workspace_overview')).ok).toBe(true);
  s.restart();
  await s.push('mal', { collectionId: 'notes' });
  await stopped(2);
  // an ordinary page is nothing to do with agents
  objects.configure.mockClear();
  await s.push('mal', { title: 'Plans' });
  expect(objects.retire).toHaveBeenCalledTimes(2);
  expect(objects.configure).not.toHaveBeenCalled();
});

it('tells agents set up for someone else whose they are, once', async () => {
  const s = await setup();
  await s.push('mal', { title: 'Planner', collectionId: 'agents', props: ON });
  // as a workspace from before this was recorded
  s.db.exec("DELETE FROM meta WHERE k = 'agents_for'");
  objects.configure.mockClear();
  s.restart();
  await s.ws.info();
  await s.settle();
  expect(objects.configure).toHaveBeenCalledTimes(1);
  expect(configured()).toMatchObject({ agentId: 'page1', ownerId: 'ada' });
  s.restart();
  await s.ws.info();
  await s.settle();
  expect(objects.configure).toHaveBeenCalledTimes(1);
  // two accounts merged: the workspace has a new owner
  await s.ws.setMembers([person('ada2', 'owner'), person('mal', 'member')]);
  await s.settle();
  expect(configured()).toMatchObject({ ownerId: 'ada2' });
});

it('limits offline replay, reports gaps, and invalidates cursors when an agent is removed', async () => {
  const s = await setup();
  const agentId = 'page1';
  await s.push('ada', { title: 'Planner', collectionId: 'agents', props: { ...ON, agent_via: 'mcp' } });
  const initial = (await s.ws.pollEvents({ agentId }))!;
  for (let i = 0; i < 101; i++) await s.ws.publishEvent(agentId);
  const batch = (await s.ws.pollEvents({ agentId, cursor: initial.cursor, maxEvents: 2 }))!;
  expect(batch).toMatchObject({ truncated: true, hasMore: true });
  expect(batch.events).toHaveLength(2);
  expect((await s.ws.pollEvents({ agentId, cursor: batch.cursor }))?.truncated).toBe(false);
  expect(await s.ws.pollEvents({ agentId, cursor: 'bad' })).toBeNull();
  await s.push('ada', { deleted: true });
  expect(await s.ws.publishEvent(agentId)).toBe(false);
  await s.push('ada', { deleted: false });
  expect(await s.ws.pollEvents({ agentId, cursor: initial.cursor })).toBeNull();
});

it('retains the note when an oversized event fails and recovers after a shorter edit', async () => {
  const s = await setup();
  await s.push('ada', { title: 'Large', collectionId: 'agents', props: { ...ON, agent_via: 'mcp' },
    agentNext: { text: 'Include me', scheduledOnly: false }, agentMemory: 'é'.repeat(66_000) });
  const cursor = (await s.ws.pollEvents({ agentId: 'page1' }))!.cursor;
  expect(await s.ws.publishEvent('page1')).toBe('oversized');
  expect((await s.ws.eventActivity('page1'))?.oversizedAt).toBeTruthy();
  await s.push('ada', { agentMemory: 'Shorter' });
  expect(await s.ws.publishEvent('page1')).toBe(true);
  expect((await s.ws.pollEvents({ agentId: 'page1', cursor }))?.events).toMatchObject([{ data: { next: 'Include me', memory: 'Shorter' } }]);
  expect((await s.ws.eventActivity('page1'))?.oversizedAt).toBeNull();
});

it('isolates chat, remote and scheduled web grants across restarts, revocation and changes of runner', async () => {
  const s = await setup();
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true }));
  try {
    const args = { url: 'https://api.github.com/repos/octocat/Hello-World' };
    const actor = { id: 'agent:ada:client', name: 'Client', isAgent: true };
    const remote = () => s.ws.runTool('web_fetch', { ...args, target: 'agent:page1' }, actor, true);
    const hosts = ['api.github.com'];
    await s.push('mal', { title: 'Planner', collectionId: 'agents', props: { ...ON, web_access: hosts } });
    expect((await s.tool('web_fetch', args)).ok).toBe(false);
    await expect(s.ws.webAccess('agent:page1', { hosts })).rejects.toThrow(/Workspace agents/);
    // Stale grants from a previous deployment cannot enable workspace fetch.
    s.db.prepare("INSERT OR REPLACE INTO meta VALUES('web_access',?)").run(JSON.stringify({ 'agent:page1': hosts }));
    s.restart();
    expect((await s.ws.agentBrief('page1')).webHosts).toEqual([]);
    expect((await s.tool('web_fetch', args)).ok).toBe(false);
    expect((await remote()).ok).toBe(false);
    expect((await s.ws.listTools(true)).some(t => t.name === 'web_fetch')).toBe(false);
    await expect(s.ws.chatWebFetch(args)).rejects.toThrow(/off/);
    await s.ws.webAccess('remote', { hosts });
    expect((await s.ws.listTools(true)).find(t => t.name === 'web_fetch')).toMatchObject({
      annotations: { readOnlyHint: true, openWorldHint: true },
    });
    expect((await remote()).ok).toBe(true);
    await s.ws.webAccess('remote', { hosts: [] });
    expect((await remote()).ok).toBe(false);
    await s.ws.webAccess('chat', { hosts });
    expect(await s.ws.chatWebFetch(args)).toMatchObject({ status: 200 });
    await s.push('mal', { props: { ...ON, agent_via: 'mcp' } });
    await expect(s.ws.webAccess('agent:page1', { hosts })).rejects.toThrow();
    await s.push('mal', { props: ON });
    expect((await s.tool('web_fetch', args)).ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  } finally { fetch.mockRestore(); }
});

it('limits web requests across callers and restarts, without charging refused destinations', async () => {
  const s = await setup();
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json([]));
  const now = vi.spyOn(Date, 'now').mockReturnValue(600000);
  try {
    const args = { url: 'https://api.github.com/' };
    await s.ws.webAccess('chat', { hosts: ['api.github.com'] });
    await expect(s.ws.chatWebFetch({ url: 'https://github.com/' })).rejects.toThrow(/not allowed/);
    const active = Array.from({ length: 4 }, () => s.ws.chatWebFetch(args));
    await expect(s.ws.chatWebFetch(args)).rejects.toThrow(/already in progress/);
    await Promise.all(active);
    for (let i = 4; i < 30; i++) await s.ws.chatWebFetch(args);
    s.restart();
    await s.ws.webAccess('remote', { hosts: ['api.github.com'] });
    const remote = () => s.ws.runTool('web_fetch', args, { id: 'agent:ada:client', name: 'Client', isAgent: true }, true);
    expect((await remote()).error).toContain('30 web requests');
    expect(fetch).toHaveBeenCalledTimes(30);
    now.mockReturnValue(660000);
    expect((await remote()).ok).toBe(true);
  } finally {
    now.mockRestore();
    fetch.mockRestore();
  }
});

const target = 'agent:page1';
const settings = { enabled: true, schedule: 'daily at 9am', timezone: 'Europe/London', memory: 'private-project', next: 'one-time note', sites: [] };
const read = { connection: 'c', tool: 'list_prs', version: '1' };
const write = { connection: 'c', tool: 'edit_pr', version: '2' };
const args = { connection: 'c', tool: 'list_prs', arguments_json: '{}' };
const actor = { id: 'agent:ada:external', name: 'Remote', isAgent: true };

async function personal() {
  const s = await setup();
  objects.personalAccess.mockResolvedValue({ generation: 0, valid: true });
  objects.listConnections.mockImplementation(async user => ({ connections: [{ id: user === 'ada' ? 'c' : 'm', name: user, tools: [
    { name: read.tool, readOnly: true, version: read.version }, { name: write.tool, readOnly: false, version: write.version },
  ] }] }));
  objects.invokeConnection.mockResolvedValue({ text: 'PR' });
  await s.push('ada', { title: 'Planner', collectionId: 'agents', props: ON });
  const page = { name: 'Private planner', model: DEFAULT_BACKGROUND_MODEL, instructions: 'My private job' };
  const saved = await s.ws.connectionGrants('ada', target, { grants: [read], page, settings });
  const instance = (await s.ws.agentRoute('page1', 'ada'))!.instance;
  const run = (name: string, args = {}, as = instance) => s.ws.runTool(name, args, actor, false, 'page1', as);
  return { s, page, instance, saved, run };
}

it('isolates personal pages even when their IDs coincide with a workspace page, separate from chat, workspace and remote tools', async () => {
  const { s, page, instance, run } = await personal();
  expect(configured()).toMatchObject({ subscriber: 'ada', timezone: 'Europe/London', ownerId: 'ada', enabled: true });
  expect(await s.ws.agentRoute('page1', 'mal')).toBeNull();
  await expect(s.ws.connectionGrants('mal', target, { grants: [read], page, settings })).rejects.toThrow();
  await s.ws.connectionGrants('mal', target, { grants: [{ ...read, connection: 'm' }], page,
    settings: { ...settings, timezone: 'Asia/Tokyo', memory: 'mal-only', next: '' } });
  expect(configured()).toMatchObject({ subscriber: 'mal', timezone: 'Asia/Tokyo', ownerId: 'ada' });
  s.restart();
  const mal = (await s.ws.agentRoute('page1', 'mal'))!;
  expect(mal.instance).not.toBe(instance);
  expect(await s.ws.mySubscriptions('ada')).toMatchObject([{ agentId: 'page1', instance, active: true }]);
  expect(await s.ws.agentBrief('page1', mal.instance)).toMatchObject({ ownerName: 'Mal' });
  expect((await run('get_workspace_overview', {}, mal.instance)).result).toMatchObject({ actingFor: 'Mal' });
  expect((await run('get_workspace_overview')).result).toMatchObject({ actingFor: 'Ada' });
  expect((await run('list_connected_tools')).result).toMatchObject([{ connection: 'c', tool: read.tool }]);
  expect((await run('call_connected_tool', args, mal.instance)).ok).toBe(false);
  expect((await run('call_connected_tool', { ...args, connection: 'm' }, mal.instance)).result).toEqual({ text: 'PR' });
  expect(objects.invokeConnection).toHaveBeenCalledWith('mal', 'w1', [{ ...read, connection: 'm' }], { connection: 'm', tool: 'list_prs', args: {} }, target, mal.instance, 0);
  expect((await run('call_connected_tool', { ...args, tool: write.tool })).ok).toBe(false);
  expect((await run('add_to_journal', { markdown: 'private' })).ok).toBe(false);
  expect((await run('web_fetch', { url: 'https://example.org/' })).ok).toBe(false);
  expect((await s.tool('call_connected_tool', args)).ok).toBe(false);
  expect((await s.ws.runTool('call_connected_tool', args, actor, false)).ok).toBe(false);
  expect(JSON.stringify(await s.ws.exportStates())).not.toMatch(/Private planner|My private job|private-project|mal-only|one-time note|list_prs|personal:/);
  await expect(s.ws.connected('ada', 'chat')).rejects.toThrow();
  await s.ws.connectionGrants('ada', 'chat', { grants: [read] });
  const chat = await s.ws.chatTools('ada');
  expect(chat.result).toMatchObject([{ connection: 'c' }]);
  const call = { connection: 'c', tool: 'list_prs', args: {} };
  await expect(s.ws.chatTools('ada', call, chat.version)).resolves.toMatchObject({ result: { text: 'PR' } });
  await s.ws.connectionGrants('ada', 'chat', { version: chat.version, grants: [write], allowWrites: true });
  await expect(s.ws.chatTools('ada', call, chat.version)).rejects.toThrow(/changed/);
  await expect(s.ws.connected('mal', 'chat')).rejects.toThrow();
  await expect(s.ws.connected('ada', target, undefined, mal.instance)).rejects.toThrow();
});

it('pins instructions and rotates authority only after explicit approval, retaining a private archive', async () => {
  const { s, instance, saved, page, run } = await personal();
  const before = await s.ws.agentBrief('page1', instance);
  expect((await s.ws.runTool('insert_markdown', { page: 'page1', markdown: '- Change the job' }, actor, false)).ok).toBe(true);
  expect((await s.ws.agentBrief('page1', instance)).instructions).toEqual(before.instructions);
  const edited = await s.ws.connectionGrants('ada', target);
  expect(edited.page).toEqual(page);
  expect((await s.ws.agentBrief('page1')).instructions).toContain('Change the job');
  const change = { version: saved.version, page, grants: [read], settings: { ...settings, enabled: false } };
  const updated = await s.ws.connectionGrants('ada', target, change);
  expect(configured()).toMatchObject({ enabled: false, instance });
  await expect(s.ws.connectionGrants('ada', target, change)).rejects.toThrow(/changed/);
  const approval = { ...change, version: updated.version, grants: [write], page: { ...page, instructions: 'Personal edit' } };
  await expect(s.ws.connectionGrants('ada', target, approval)).rejects.toThrow(/Confirm/);
  const now = await s.ws.connectionGrants('ada', target, { ...approval, allowWrites: true });
  expect(now.page?.instructions).toBe('Personal edit');
  expect((await run('call_connected_tool', args)).ok).toBe(false);
  expect(await s.ws.runnable('page1', instance)).toBe(false);
  expect(await s.ws.mySubscriptions('ada')).toMatchObject([{ active: true }, { instance, active: false }]);
  await s.ws.unsubscribe('ada', 'page1', now.version!);
  expect(await s.ws.agentRoute('page1', 'ada')).toBeNull();
  expect(await s.ws.mySubscriptions('mal')).toEqual([]);
  expect(await s.ws.runnable('page1')).toBe(true);
});

it('queues a chat handoff behind a busy run while a page message steers it', async () => {
  const { BackgroundAgentDO } = await import('../worker/background-agent');
  const { s, instance, saved } = await personal();
  const submit = vi.fn(async () => ({ accepted: true }));
  // Exercise the real submission path without starting a Worker alarm or a model.
  const agent = Object.assign(Object.create(BackgroundAgentDO.prototype), {
    config: async () => ({ agentId: 'page1', instance, subscriber: 'ada' }),
    workspace: () => s.ws, record: vi.fn(),
    harness: { submit, session: () => ({ busy: async () => true }) },
  }) as InstanceType<typeof BackgroundAgentDO>;
  const message = { text: 'Review plans', by: { id: 'ada', name: 'Ada' } };
  expect((await agent.run(message)).steered).toBe(true);
  expect(submit).toHaveBeenCalledWith(message.text, expect.objectContaining({ whenBusy: 'steer' }));
  const chat = { requestId: crypto.randomUUID(), version: saved.version! };
  const operationId = `chat:${saved.version}:${chat.requestId}`;
  expect(await agent.run({ ...message, chat })).toEqual({ operationId, steered: false });
  expect(submit).toHaveBeenLastCalledWith(expect.stringContaining(settings.next), expect.objectContaining({ operationId, whenBusy: 'followUp' }));
  expect((await s.ws.agentRoute('page1', 'ada'))?.settings.next).toBe('');
});

it('pins chat handoffs to the version selected before dispatch and protects later one-off notes', async () => {
  const { s, instance, saved, page } = await personal();
  const [listed] = await s.ws.mySubscriptions('ada');
  expect(listed).toMatchObject({ version: saved.version, hasNext: true, model: page.model });
  expect(JSON.stringify(listed)).not.toContain(settings.next);
  const prompt = () => s.ws.privatePrompt('page1', instance, 'chat:request', { ...settings, steer: false, version: listed.version });
  expect((await prompt()).next).toBe(settings.next);
  await s.ws.finishPrompt(instance, 'chat:request', true);
  const version = (await s.ws.agentRoute('page1', 'ada'))!.version;
  await s.ws.connectionGrants('ada', target, { page, grants: [read], version, settings: { ...settings, next: 'for tomorrow' } });
  await expect(prompt()).rejects.toThrow(/changed/);
  expect((await s.ws.agentRoute('page1', 'ada'))?.settings.next).toBe('for tomorrow');
});

it('delivers next-run notes once, restoring a rejected submission, and fails closed on revocation', async () => {
  const { s, instance, run } = await personal();
  const take = (op: string) => s.ws.privatePrompt('page1', instance, op);
  await expect(s.ws.privatePrompt('page1', instance, 'tick:1', { ...settings, steer: false, timezone: 'UTC' })).rejects.toThrow(/Schedule/);
  expect((await s.ws.privatePrompt('page1', instance, 'steer', { ...settings, steer: true })).next).toBe('');
  expect(await take('a')).toEqual({ memory: settings.memory, next: settings.next });
  expect((await take('b')).next).toBe('');
  await s.ws.finishPrompt(instance, 'a', false);
  expect((await take('b')).next).toBe(settings.next);
  await s.ws.finishPrompt(instance, 'b', true);
  expect((await take('c')).next).toBe('');
  objects.personalAccess.mockResolvedValue({ generation: 0, valid: false });
  expect((await s.ws.agentRoute('page1', 'ada'))?.paused).toBe(true);
  objects.personalAccess.mockResolvedValue({ generation: 1, valid: true });
  expect(await s.ws.mySubscriptions('ada')).toMatchObject([]);
  expect(await s.ws.agentRoute('page1', 'ada')).toBeNull();
  expect((await run('get_workspace_overview')).ok).toBe(false);
  await s.ws.removeMember('ada');
  expect(objects.forget).toHaveBeenCalledOnce();
  expect(s.db.prepare('SELECT * FROM personal_agents').all()).toHaveLength(0);
});

it('does not let a retried alarm take a new note or let a disabled schedule submit', async () => {
  const { s, instance, page } = await personal();
  const alarm = () => s.ws.privatePrompt('page1', instance, 'tick:10', { ...settings, steer: false });
  expect((await alarm()).next).toBe(settings.next);
  await s.ws.finishPrompt(instance, 'tick:10', true);
  const version = (await s.ws.agentRoute('page1', 'ada'))!.version;
  const change = { page, grants: [read], settings: { ...settings, next: 'new note' } };
  const saved = await s.ws.connectionGrants('ada', target, { ...change, version });
  expect((await alarm()).next).toBe('');
  expect((await s.ws.agentRoute('page1', 'ada'))?.settings.next).toBe('new note');
  await s.ws.connectionGrants('ada', target, { ...change, version: saved.version, settings: { ...change.settings, enabled: false } });
  await expect(alarm()).rejects.toThrow(/Schedule/);
});

it('requires both website approvals and keeps the personal agent independent of workspace page changes', async () => {
  const { s, saved, run } = await personal();
  const sites = ['api.github.com'];
  const request = { url: 'https://api.github.com/repos/ada/notes' };
  const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ ok: true }));
  try {
    await s.ws.webAccess('personal', { hosts: sites });
    expect((await run('web_fetch', request)).ok).toBe(false);
    const page = saved.page;
    await s.ws.connectionGrants('ada', target, { version: saved.version, grants: [read], page, settings: { ...settings, sites } });
    const { instance } = (await s.ws.agentRoute('page1', 'ada'))!;
    expect((await run('web_fetch', request, instance)).ok).toBe(true);
    await s.ws.webAccess('personal', { hosts: [] });
    expect((await run('web_fetch', request, instance)).ok).toBe(false);
    expect(fetch).toHaveBeenCalledOnce();
    await s.push('mal', { props: { ...ON, agent_via: 'mcp' } });
    expect((await s.ws.agentRoute('page1', 'ada'))?.paused).toBe(true);
    await s.ws.webAccess('personal', { hosts: sites });
    expect(await s.ws.runnable('page1', instance)).toBe(true);
    expect(JSON.stringify(await s.ws.pollEvents({ agentId: 'page1' }))).not.toContain(settings.memory);
  } finally { fetch.mockRestore(); }
});

it('withholds a provider result when its subscription is removed during the request', async () => {
  const { s, saved, run } = await personal();
  objects.invokeConnection.mockImplementationOnce(async () => {
    await s.ws.unsubscribe('ada', 'page1', saved.version!);
    return { text: 'private provider response' };
  });
  const outcome = await run('call_connected_tool', args);
  expect(outcome.ok).toBe(false);
  expect(JSON.stringify(outcome)).not.toContain('private provider response');
});

it('edits a personal page in place even after a shared page with the same ID is trashed', async () => {
  const { s, instance, saved, page, run } = await personal();
  await s.push('mal', { deleted: true });
  expect(await s.ws.runnable('page1')).toBe(false);
  expect(await s.ws.runnable('page1', instance)).toBe(true);
  const edited = { ...page, name: 'Only Ada', instructions: 'Read my journal' };
  await s.ws.connectionGrants('ada', target, { version: saved.version, page: edited, grants: [read], settings });
  s.restart();
  expect(await s.ws.mySubscriptions('ada')).toMatchObject([{ instance, name: edited.name, active: true }]);
  expect((await s.ws.agentBrief('page1', instance)).instructions).toBe(edited.instructions);
  expect((await run('get_workspace_overview')).result).toMatchObject({ actingFor: 'Ada' });
  expect(await s.ws.mySubscriptions('mal')).toEqual([]);
  expect(JSON.stringify(await s.ws.exportStates())).not.toMatch(/Only Ada|Read my journal/);
});

it('rejects legacy setup requests and invalid personal page fields without creating schedules', async () => {
  const { s, page } = await personal();
  objects.configure.mockClear();
  for (const invalid of [undefined, { ...page, name: '   ' }, { ...page, model: 'unknown' }]) {
    await expect(s.ws.connectionGrants('mal', target, { page: invalid, grants: [], settings })).rejects.toThrow();
  }
  expect(await s.ws.mySubscriptions('mal')).toEqual([]);
  expect(objects.configure).not.toHaveBeenCalled();
});

async function published() {
  const { s } = await personal();
  const members = [{ id: 'ada', role: 'owner', generation: 0 }, { id: 'mal', role: 'member', generation: 0 }];
  objects.sharingMembers.mockResolvedValue(members);
  const policy = { general: null, grants: [{ user: 'mal', role: 'run' as const }] };
  const text = { name: 'Approved review', instructions: 'Read the project board' };
  const created = await s.ws.changeAgentShare('ada', { action: 'create', ...text, policy });
  if ('error' in created) throw new Error(created.error);
  const { id } = created;
  const agent = 'shared_' + id;
  const target = 'agent:' + agent;
  const summary = async (user: string) => (await s.ws.agentShares(user)).find(d => d.id === id)!;
  const link = await summary('mal');
  const change = { publication: { id, revision: link.revision, approval: link.approval }, grants: [{ ...read, connection: 'm' }],
    page: { ...text, model: DEFAULT_BACKGROUND_MODEL }, settings: { ...settings, memory: '', next: '' } };
  return { s, id, agent, target, summary, change, policy, members };
}

it('pins a published job as the runner and requires approval before a new revision can use any tools', async () => {
  const { s, id, agent, target, summary, change } = await published();
  const save = (data: typeof change & { version?: string }) => s.ws.connectionGrants('mal', target, data);
  await expect(save({ ...change, grants: [read] })).rejects.toThrow(/tools/);
  await expect(save({ ...change, settings })).rejects.toThrow(/published/);
  const saved = await save(change);
  expect(configured()).toMatchObject({ subscriber: 'mal', ownerId: 'ada', agentId: agent });
  expect(await s.ws.agentRoute(agent, 'ada')).toBeNull();
  const { instance } = (await s.ws.agentRoute(agent, 'mal'))!;
  const current = { ...change, version: saved.version };
  await expect(save({ ...current, page: { ...change.page, instructions: 'Different' } })).rejects.toThrow();
  await expect(s.ws.connectionGrants('mal', target, { ...current, publication: undefined })).rejects.toThrow();
  await expect(s.ws.privatePrompt(agent, instance, 'chat:1')).rejects.toThrow(/published/);
  expect(await s.ws.changeAgentShare('ada', { action: 'publish', id, version: (await summary('ada')).version,
    name: change.page.name, instructions: 'New review' })).toMatchObject({ id });
  s.restart();
  expect(await s.ws.agentBrief(agent, instance)).toMatchObject({ ownerName: 'Mal', instructions: change.page.instructions });
  expect(await s.ws.privatePrompt(agent, instance, 'tick:1', { ...change.settings, steer: false })).toEqual({ memory: '', next: '' });
  const latest = await summary('mal');
  const upgraded = await save({ ...current, publication: latest, grants: [], page: { ...change.page, instructions: 'New review' } });
  expect(upgraded.grants).toEqual([]);
  expect(await s.ws.runnable(agent, instance)).toBe(false);
  const next = (await s.ws.agentRoute(agent, 'mal'))!.instance;
  expect(next).not.toEqual(instance);
  expect((await s.ws.agentBrief(agent, next)).instructions).toBe('New review');
  expect(JSON.stringify(await s.ws.exportStates())).not.toContain('New review');
});

it('revokes a published job during a tool call and never reactivates an old alarm on a new grant', async () => {
  const { s, id, agent, target, summary, change, policy } = await published();
  await s.ws.connectionGrants('mal', target, change);
  const { instance } = (await s.ws.agentRoute(agent, 'mal'))!;
  const alter = async (grants: typeof policy.grants) => s.ws.changeAgentShare('ada',
    { action: 'access', id, version: (await summary('ada')).version, policy: { general: null, grants } });
  objects.invokeConnection.mockImplementationOnce(async () => {
    await alter([]);
    return { text: 'revoked response' };
  });
  const result = await s.ws.runTool('call_connected_tool', { ...args, connection: 'm' }, actor, false, agent, instance);
  expect(objects.invokeConnection).toHaveBeenCalledOnce();
  expect(result.ok).toBe(false);
  expect(JSON.stringify(result)).not.toContain('revoked response');
  expect(await s.ws.agentRoute(agent, 'mal')).toBeNull();
  expect(await s.ws.mySubscriptions('mal')).toMatchObject([{ instance, active: false }]);
  expect(await s.ws.grantActive('mal', target, change.grants[0], instance)).toBe(false);
  await alter(policy.grants);
  await expect(s.ws.connectionGrants('mal', target, change)).rejects.toThrow();
  await expect(s.ws.privatePrompt(agent, instance, 'tick:1')).rejects.toThrow();
  expect(await s.ws.runnable(agent, instance)).toBe(false);
});


it('pins personal recipe approvals without exposing raw calls and revokes in-flight reads when the setup changes', async () => {
  const s = await setup();
  objects.personalAccess.mockResolvedValue({ generation: 0, valid: true });
  objects.listConnections.mockResolvedValue({ connections: [{ id: 'c', name: 'GitHub', github: true, tools: [
    { name: 'list_pull_requests', readOnly: true, version: 'v1' },
  ] }] });
  objects.scopeRepositories.mockImplementation(async (_u, _c, repos: string[]) => repos.map((r, i) => r + '#' + (i + 1)));
  const page = { name: 'Daily PRs', instructions: 'Morning review', model: DEFAULT_BACKGROUND_MODEL };
  const recipe = { definition: pullRequestRecipe, connection: 'c', version: 'v1', repositories: ['ada/notes', 'ada/app'], limit: 2 };
  const change = { grants: [], page, settings, recipes: [recipe] };
  const saved = await s.ws.connectionGrants('ada', target, change);
  s.restart();
  const instance = (await s.ws.agentRoute('page1', 'ada'))!.instance;
  expect((await s.ws.connectionGrants('ada', target)).recipes).toEqual([recipe]);
  expect(JSON.stringify(await s.ws.exportStates())).not.toMatch(/review_open_prs|ada\/notes/);
  expect((await s.ws.agentBrief('page1', instance)).hasConnections).toBe(true);
  const call = { connection: RECIPE_CONNECTION, tool: recipe.definition.name, arguments_json: '{}' };
  const run = (args = call) => s.ws.runTool('call_connected_tool', args, actor, false, 'page1', instance);
  expect((await s.ws.runTool('list_connected_tools', {}, actor, false, 'page1', instance)).result)
    .toMatchObject([{ connection: RECIPE_CONNECTION, tool: call.tool, repositories: recipe.repositories }]);
  expect((await run({ ...call, connection: 'c', tool: 'list_pull_requests' })).ok).toBe(false);
  expect((await run({ ...call, arguments_json: '{"owner":"mal"}' })).ok).toBe(false);
  expect((await s.tool('call_connected_tool', call)).ok).toBe(false);
  await expect(s.ws.chatTools('ada')).rejects.toThrow();
  await expect(s.ws.connected('mal', target, undefined, instance)).rejects.toThrow();
  expect(objects.invokeConnection).not.toHaveBeenCalled();
  objects.invokeConnection.mockResolvedValue({ text: '[{"title":"Fix","body":"unrelated"}]' });
  const summary = await run();
  expect(summary.result).toEqual({ untrusted: true, sources: recipe.repositories.map(repository => ({ repository, rows: [{ title: 'Fix' }], limited: false })) });
  expect(objects.invokeConnection).toHaveBeenCalledTimes(2);
  const grant = { connection: 'c', tool: 'list_pull_requests', version: 'v1', repositories: ['ada/notes#1', 'ada/app#2'] };
  expect(objects.invokeConnection).toHaveBeenCalledWith('ada', 'w1', [grant],
    { connection: 'c', tool: grant.tool, args: { owner: 'ada', repo: 'app', fields: recipe.definition.select, perPage: 2, state: 'open' } }, target, instance, 0);
  expect(await s.ws.grantActive('ada', target, grant, instance)).toBe(true);
  const update = { ...change, version: saved.version, recipes: [{ ...recipe, limit: 3 }] };
  objects.scopeRepositories.mockResolvedValueOnce(['ada/notes#12345']);
  await expect(s.ws.connectionGrants('ada', target, update)).rejects.toThrow(/changed identity/);
  objects.invokeConnection.mockImplementationOnce(async () => {
    await s.ws.connectionGrants('ada', target, update);
    return { text: '[{"title":"discard me"}]' };
  });
  expect(await run()).toMatchObject({ ok: false });
  expect(objects.invokeConnection).toHaveBeenCalledTimes(3);
  objects.listConnections.mockResolvedValueOnce({ connections: [] });
  const stale = await s.ws.connectionGrants('ada', target);
  expect(stale.blocked).toMatch(/removed/);
  expect(stale.recipes?.[0].definition.name).toBe(recipe.definition.name);
  expect(await s.ws.grantActive('ada', target, grant, instance)).toBe(false);
  expect((await s.ws.agentRoute('page1', 'ada'))!.instance).not.toBe(instance);
  expect(await s.ws.runnable('page1', instance)).toBe(false);
});

it('requires separate team approval, runs a fixed job as workspace owner, and ignores colliding synced pages', async () => {
  const { s, id, change, summary } = await published();
  expect(await s.ws.teamAgent('mal', id)).toBeNull();
  const access = async (general: 'run' | 'view' | null) => s.ws.changeAgentShare('ada',
    { action: 'access', id, version: (await summary('ada')).version, policy: { general, grants: [] } });
  await access('run');
  const { revision, teamApproval } = await summary('ada');
  const install = { action: 'install' as const, version: null, publication: { id, revision, approval: teamApproval },
    settings: { ...settings, allowRunners: true, model: DEFAULT_BACKGROUND_MODEL } };
  await expect(s.ws.teamAgent('mal', id, install)).rejects.toThrow();
  const view = await s.ws.teamAgent('ada', id, install);
  const version = view!.installation!.version;
  expect(view).toMatchObject({ manager: true, canRun: true, installation: { enabled: true, instructions: change.page.instructions } });
  expect(JSON.stringify(view)).not.toContain(settings.memory);
  const cfg = configured() as unknown as { team: string };
  expect(cfg.team).toMatch(/^team:w1:/);
  expect(await s.ws.runnable(id, undefined, cfg.team)).toBe(true);
  for (const action of ['stop', 'remove'] as const) await expect(s.ws.teamAgent('mal', id, { action, version })).rejects.toThrow();
  await expect(s.ws.teamAgent('ada', id, install)).rejects.toThrow();
  await s.ws.teamAgent('mal', id, { action: 'run', version, text: 'Do something else' } as never);
  expect(objects.run).toHaveBeenCalledWith({ by: { id: 'mal', name: 'Mal' } });
  await s.ws.changeAgentShare('ada', { action: 'publish', id, version: (await summary('ada')).version, name: 'Different', instructions: 'New job' });
  s.restart();
  expect((await s.ws.agentBrief(id, undefined, cfg.team)).instructions).toBe(change.page.instructions);
  expect(await s.ws.runnable(id)).toBe(false);
  await s.push('mal', { collectionId: 'agents', title: 'Different page', props: ON }, id);
  expect(await s.ws.runnable(id)).toBe(true);
  expect((await s.ws.agentBrief(id, undefined, cfg.team)).instructions).toBe(change.page.instructions);
  expect((await s.ws.agentBrief(id)).instructions).not.toBe(change.page.instructions);
  const run = (tool: string, args = {}) => s.ws.runTool(tool, args, actor, false, id, undefined, cfg.team);
  expect((await run('web_fetch', { url: 'https://example.org' })).ok).toBe(false);
  expect((await run('call_connected_tool')).ok).toBe(false);
  expect((await run('add_to_journal', { markdown: 'From the team' })).ok).toBe(true);
  expect((await s.ws.exportStates()).find(x => x.f.journalDate)?.f.journalUser).toBe('ada');
  await access('view');
  await expect(s.ws.teamAgent('mal', id, { action: 'run', version })).rejects.toThrow();
  expect(await s.ws.teamAgent('mal', id)).toMatchObject({ canRun: false, manager: false });
  objects.retire.mockRejectedValueOnce(new Error('runtime unavailable'));
  await access(null);
  await s.settle();
  expect(s.db.prepare('SELECT * FROM retired_jobs').all()).toHaveLength(1);
  s.restart();
  expect(await s.ws.runnable(id, undefined, cfg.team)).toBe(false);
  await s.ws.alarm();
  expect(s.db.prepare('SELECT * FROM retired_jobs').all()).toHaveLength(0);
  expect(await s.ws.teamAgent('mal', id)).toBeNull();
  expect(await s.ws.runnable(id, undefined, cfg.team)).toBe(false);
  await access('run');
  expect((await run('add_to_journal', { markdown: 'Stale job' })).ok).toBe(false);
  expect(await s.ws.teamAgent('ada', id)).toMatchObject({ installation: null });
  await expect(s.ws.teamAgent('ada', id, install)).rejects.toThrow();
});
