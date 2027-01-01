import { adminEmailHash } from '../shared/admin-email';
// Drive the actual router and MCP dispatcher, replacing only the identity provider,
// analytics and Durable Object RPC boundary with synthetic identities and spies.
import { beforeEach, expect, it, vi } from 'vitest';
import type { Env } from '../worker/env';
import { DEFAULT_MODEL, OPENAI_MODELS } from '../shared/models';
import { effectiveScope } from '../worker/permissions';

const f = vi.hoisted(() => ({
  teamAgent: vi.fn(), agentShare: vi.fn(), agentShares: vi.fn(), changeAgentShare: vi.fn(),
  instancePolicy: vi.fn(), updateInstancePolicy: vi.fn(),
  resolve: vi.fn(), role: vi.fn(), accessClients: vi.fn(), requestAccess: vi.fn(), pendingAccess: vi.fn(), verifyAccess: vi.fn(), workspaces: vi.fn(), verifyToken: vi.fn(),
  mySubscriptions: vi.fn(), agentRoute: vi.fn(), changeConnection: vi.fn(), listConnections: vi.fn(), chatTools: vi.fn(), connectionGrants: vi.fn(),
  backgroundAgent: vi.fn(), setupPrivate: vi.fn(), run: vi.fn(), workspaceAiQuota: vi.fn(), takeWorkspaceAiRequest: vi.fn(),
  access: vi.fn(), webAccess: vi.fn(), chatWebFetch: vi.fn(), workspace: vi.fn(), pollEvents: vi.fn(), listTools: vi.fn(), runTool: vi.fn(), generation: vi.fn(),
  addRule: vi.fn(), acceptInvitation: vi.fn(), declineInvitation: vi.fn(), members: vi.fn(), info: vi.fn(), setMembers: vi.fn(),
}));
vi.mock('cloudflare:workers', () => ({ WorkerEntrypoint: class {}, DurableObject: class {} }));
vi.mock('../worker/auth', () => ({
  AUTH_BASE_PATH: '/api/auth',
  linkedMethods: async () => ['github'],
  accessRequestIdentity: f.access,
  requestIdentities: async () => {
    const login = await f.access();
    return login?.source === 'account' ? { access: null, account: login } : { access: login, account: null };
  },
}));
vi.mock('../worker/objects', () => ({ directory: () => f, workspace: f.workspace, backgroundAgent: f.backgroundAgent }));
vi.mock('../worker/directory', async original => ({ ...await original<object>(), DirectoryDO: class {} }));
vi.mock('../worker/background-agent', () => ({ BackgroundAgentDO: class {} }));
vi.mock('../worker/workspace-do', () => ({ WorkspaceDO: class {} }));
vi.mock('../worker/agent', () => ({ agentChat: vi.fn() }));
vi.mock('../worker/analytics', () => ({ track: vi.fn() }));
import worker from '../worker/index';

const user = { id: 'u_1', name: 'Example' };
const identity = { source: 'access', agentClient: 'verified' };
function request(path: string, method = 'POST', body: unknown = {}, headers: Record<string, string> = {}, env: Partial<Env> = {}) {
  return worker.fetch(new Request('https://example.org' + path, {
    method, headers: { 'Content-Type': 'application/json', 'X-Sage-User': user.id, ...headers },
    body: method === 'GET' ? undefined : JSON.stringify(body),
  }), env as Env, { waitUntil: vi.fn() } as unknown as ExecutionContext);
}
const rpc = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_workspace_overview', arguments: {} } };

beforeEach(() => {
  vi.clearAllMocks();
  f.access.mockResolvedValue(identity);
  f.resolve.mockImplementation(async used => ({ user, used }));
  f.workspace.mockReturnValue(f);
  f.workspaces.mockResolvedValue([{ id: 'w1', name: 'One', role: 'owner' }, { id: 'w2', name: 'Two', role: 'member' }]);
  f.accessClients.mockResolvedValue([{ client: 'verified', workspaceId: 'w1', scope: 'read' }]);
  f.runTool.mockResolvedValue({ ok: true, result: {} });
  f.listTools.mockResolvedValue([]);
  f.role.mockResolvedValue('reader');
  f.verifyToken.mockResolvedValue(null);
});

it('serves the tool authoring guide and index with the current installation’s address before sign-in', async () => {
  f.access.mockResolvedValue(null);
  const path = '/api/v1/skills/sage-create-tool/SKILL.md';
  const index = await request('/api/v1/skills.md', 'GET');
  expect(await index.text()).toContain('https://example.org' + path);
  const guide = await request(path, 'GET');
  expect(guide.headers.get('Content-Type')).toContain('text/markdown');
  expect(await guide.text()).toContain('name: sage-create-tool');
  expect(f.workspace).not.toHaveBeenCalled();
});

it('requires a grant for the signed Access client, independently of the connector URL', async () => {
  expect((await request('/mcp?workspace=w2', 'POST', rpc)).status).toBe(403);
  f.access.mockResolvedValue({ ...identity, agentClient: 'unapproved' });
  f.requestAccess.mockResolvedValue('stone silver mouse horse leaf');
  const refused = await request('/mcp?agent=verified&workspace=w2', 'POST', rpc);
  expect(refused.status).toBe(403);
  expect(f.requestAccess).toHaveBeenCalledWith(user.id, 'unapproved', 'w2');
  const message = (await refused.json() as { error: { message: string } }).error.message;
  expect(message).toContain('stone silver mouse horse leaf');
  expect(message).not.toContain('unapproved');
  f.access.mockResolvedValue({ source: 'access' });
  expect((await request('/mcp', 'POST', rpc)).status).toBe(403);
  expect(f.workspace).not.toHaveBeenCalled();
});

it('only allows a signed-in person to list requests and verify by words', async () => {
  const path = '/api/workspaces/w1/access-clients';
  const pending = '/api/workspaces/w1/access-attempts';
  const body = { words: 'stone silver mouse horse leaf', scope: 'read' };
  expect((await request(pending, 'GET')).status).toBe(403);
  expect((await request(path, 'POST', body)).status).toBe(403);
  f.access.mockResolvedValue({ source: 'access' });
  expect((await request('/mcp', 'POST', rpc)).status).toBe(403);
  expect(f.requestAccess).not.toHaveBeenCalled();
  expect((await request(path, 'POST', { client: 'unapproved', scope: 'read' })).status).toBe(400);
  expect((await request(path, 'POST', body, { Origin: 'https://elsewhere.example' })).status).toBe(403);
  expect(f.verifyAccess).not.toHaveBeenCalled();
  f.pendingAccess.mockResolvedValue([{ words: body.words, expires: 1000 }]);
  expect((await request(pending, 'GET')).status).toBe(200);
  expect(f.pendingAccess).toHaveBeenCalledWith(user.id, 'w1');
  f.verifyAccess.mockResolvedValueOnce(true).mockResolvedValue(false);
  expect((await request(path, 'POST', body)).status).toBe(200);
  expect(f.verifyAccess).toHaveBeenCalledWith(user.id, body.words, 'w1', 'read');
  expect((await request(path, 'POST', body)).status).toBe(403);
});

it('refuses an access rule that’s too long or not text before the directory everyone shares sees it', async () => {
  f.access.mockResolvedValue({ source: 'access' });
  f.role.mockResolvedValue('admin');
  f.addRule.mockResolvedValue({ joined: 0 });
  const add = (value: unknown) => request('/api/workspaces/w1/rules', 'POST', { kind: 'email', value, role: 'member' });
  for (const value of ['a'.repeat(300) + '@example.com', Array(1000).fill([]), { length: 1 }]) expect((await add(value)).status).toBe(400);
  expect(f.addRule).not.toHaveBeenCalled();
  expect((await add('ada@example.com')).status).toBe(200);
  expect(f.addRule).toHaveBeenCalledWith('w1', { kind: 'email', value: 'ada@example.com', role: 'member' }, user.id, true);
});

it('uses the same effective scope for MCP discovery and execution', async () => {
  await request('/mcp?access=write', 'POST', { ...rpc, method: 'tools/list' });
  expect(f.listTools).toHaveBeenCalledWith(true);
  await request('/mcp?workspace=w1&access=write', 'POST', rpc);
  expect(f.workspace).toHaveBeenCalledWith('w1');
  expect(f.runTool).toHaveBeenLastCalledWith('get_workspace_overview', {}, expect.anything(), true);
  f.accessClients.mockResolvedValue([{ client: 'verified', workspaceId: 'w1', scope: 'write' }]);
  await request('/mcp', 'POST', rpc);
  expect(f.runTool).toHaveBeenLastCalledWith('get_workspace_overview', {}, expect.anything(), false);
  await request('/mcp?access=read', 'POST', rpc);
  expect(f.runTool).toHaveBeenLastCalledWith('get_workspace_overview', {}, expect.anything(), true);
  f.workspaces.mockResolvedValue([{ id: 'w1', role: 'reader' }]);
  await request('/mcp', 'POST', rpc);
  expect(f.runTool).toHaveBeenLastCalledWith('get_workspace_overview', {}, expect.anything(), true);
});

it('never upgrades an empty OAuth scope or an unknown role', () => {
  expect(effectiveScope('member', 'write', [])).toBe('read');
  expect(effectiveScope('admin', 'write', ['read'])).toBe('read');
  expect(effectiveScope('unknown', 'write', ['write'])).toBe('read');
  expect(effectiveScope('reader', 'write', ['write'])).toBe('read');
  expect(effectiveScope('member', 'read', ['write'])).toBe('read');
  expect(effectiveScope('member', 'write', ['read', 'write'])).toBe('write');
});

it('denies agent credentials at the app API, and denies writes for readers and reads for nonmembers', async () => {
  expect((await request('/api/workspaces/w1/access-clients', 'POST', { client: 'verified', scope: 'write' })).status).toBe(403);
  f.access.mockResolvedValue({ source: 'access' });
  for (const path of ['import', 'revert', 'rewind', 'files', 'rules']) {
    expect((await request('/api/workspaces/w1/' + path)).status).toBe(403);
  }
  f.role.mockResolvedValue(null);
  f.workspace.mockClear();
  for (const path of ['/api/workspaces/w2/export', '/api/workspaces/w2/sync', '/files/w2/item']) {
    expect((await request(path, 'GET')).status).toBe(403);
  }
  expect(f.workspace).not.toHaveBeenCalled();
});

it('keeps REST and MCP API tokens in their own workspace with the stored access level', async () => {
  const headers = { Authorization: 'Bearer sage_synthetic' };
  f.verifyToken.mockResolvedValue({ user, workspaceId: 'w1', scope: 'read', tokenName: 'CLI' });
  expect((await request('/api/v1/capture', 'POST', {}, headers)).status).toBe(403);
  await request('/api/v1/tools/get_workspace_overview?workspace=w2', 'POST', {}, headers);
  expect(f.workspace).toHaveBeenCalledWith('w1');
  expect(f.runTool).toHaveBeenLastCalledWith('get_workspace_overview', {}, expect.anything(), true);
  f.runTool.mockClear();
  const res = await request('/mcp?workspace=w2', 'POST', rpc, headers);
  expect(res.status).toBe(200);
  expect(f.workspace).not.toHaveBeenCalledWith('w2');
  expect(f.runTool).toHaveBeenLastCalledWith('get_workspace_overview', {}, expect.anything(), true);
});

it('rechecks access after receiving an import and rejects malformed replica clocks', async () => {
  f.access.mockResolvedValue({ source: 'access' });
  f.role.mockResolvedValueOnce('member').mockResolvedValue('reader');
  expect((await request('/api/workspaces/w1/import', 'POST', { states: [] })).status).toBe(403);
  f.role.mockResolvedValue('member');
  const invalid = { k: 'page', id: 'page', f: { title: 'Example' }, c: { title: 'invalid' } };
  expect((await request('/api/workspaces/w1/import', 'POST', { states: [invalid] })).status).toBe(400);
});

it('rejects a revoked bearer before dispatch and honours an active write token', async () => {
  const headers = { Authorization: 'Bearer sage_synthetic' };
  const token = { user, workspaceId: 'w1', scope: 'write', tokenName: 'CLI' };
  f.role.mockResolvedValue('member');
  f.verifyToken.mockResolvedValueOnce(token).mockResolvedValue(null);
  expect((await request('/mcp', 'POST', rpc, headers)).status).toBe(401);
  expect(f.runTool).not.toHaveBeenCalled();
  f.verifyToken.mockResolvedValue(token);
  expect((await request('/mcp', 'POST', rpc, headers)).status).toBe(200);
  expect(f.runTool).toHaveBeenCalledWith('get_workspace_overview', {}, expect.anything(), false);
});

it('answers invitations only as the signed-in person, and adds them to the workspace only when the directory did', async () => {
  f.access.mockResolvedValue({ source: 'access' });
  f.acceptInvitation.mockResolvedValue(null);
  f.declineInvitation.mockResolvedValue(false);
  expect((await request('/api/me/invitations/r_1', 'POST', { userId: 'u_2' })).status).toBe(404);
  expect((await request('/api/me/invitations/r_1', 'DELETE')).status).toBe(404);
  expect(f.acceptInvitation).toHaveBeenCalledWith('u_1', 'r_1');
  expect(f.declineInvitation).toHaveBeenCalledWith('u_1', 'r_1');
  expect(f.setMembers).not.toHaveBeenCalled();
  f.acceptInvitation.mockResolvedValue({ id: 'w9', name: 'Nine', role: 'member' });
  f.members.mockResolvedValue([{ id: 'u_1', name: 'Example', handle: 'example', email: 'one@example.org', role: 'member' }]);
  f.info.mockResolvedValue({ members: [] });
  expect(await (await request('/api/me/invitations/r_1', 'POST')).json()).toEqual({ id: 'w9', name: 'Nine', role: 'member' });
  expect(f.workspace).toHaveBeenCalledWith('w9');
  expect(f.setMembers).toHaveBeenCalledWith([expect.objectContaining({ id: 'u_1', role: 'member' })]);
});

it('lets the CLI poll only its token workspace and rechecks the token after reading the body', async () => {
  const path = '/api/v1/events/poll';
  const headers = { Authorization: 'Bearer sage_synthetic' };
  const token = { user, workspaceId: 'w1', scope: 'read', tokenName: 'CLI' };
  const args = { agentId: 'planner', workspaceId: 'w2', cursor: 'a', maxEvents: 10 };
  expect((await request(path, 'POST', args)).status).toBe(401);
  f.verifyToken.mockResolvedValueOnce(token).mockResolvedValue(null);
  expect((await request(path, 'POST', args, headers)).status).toBe(401);
  expect(f.pollEvents).not.toHaveBeenCalled();
  f.verifyToken.mockResolvedValue(token);
  f.pollEvents.mockResolvedValue({ events: [], cursor: 'a' });
  const response = await request(path, 'POST', args, headers);
  expect(await response.json()).toEqual({ events: [], cursor: 'a' });
  expect(f.workspace).toHaveBeenLastCalledWith('w1');
  expect(f.pollEvents).toHaveBeenCalledWith({ agentId: 'planner', cursor: 'a', maxEvents: 1 });
  f.pollEvents.mockResolvedValue(null);
  expect((await request(path, 'POST', args, headers)).status).toBe(409);
});

it('only the current owner can change web grants through same-origin settings', async () => {
  f.access.mockResolvedValue({ source: 'access' });
  const path = '/api/workspaces/w1/web-access?target=chat';
  const hosts = ['api.github.com'];
  f.webAccess.mockResolvedValue(hosts);
  for (const role of ['member', 'reader', 'admin']) {
    f.role.mockResolvedValue(role);
    expect((await request(path, 'PUT', { hosts })).status).toBe(403);
  }
  f.role.mockResolvedValueOnce('owner').mockResolvedValueOnce('member');
  expect((await request(path, 'PUT', { hosts })).status).toBe(403);
  f.role.mockResolvedValue('owner');
  expect((await request(path, 'PUT', { hosts }, { Origin: 'https://elsewhere.example' })).status).toBe(403);
  expect((await request(path, 'PUT', { hosts }, { 'Content-Type': 'text/plain' })).status).toBe(403);
  expect(f.webAccess).not.toHaveBeenCalled();
  expect((await request(path, 'PUT', { hosts })).status).toBe(200);
  expect(f.webAccess).toHaveBeenCalledWith('chat', { hosts });
  f.role.mockResolvedValue(null);
  expect((await request('/api/workspaces/w1/web-fetch')).status).toBe(403);
  expect(f.chatWebFetch).not.toHaveBeenCalled();
});

it('sends chat work only to the approved personal runtime, never as a client-supplied principal or alarm', async () => {
  f.access.mockResolvedValue({ source: 'access' });
  f.role.mockResolvedValue('member');
  f.agentRoute.mockResolvedValue({ instance: 'personal:mine', version: 'v1', paused: false, model: DEFAULT_MODEL });
  f.workspaceAiQuota.mockResolvedValue(null);
  const env = { AI: {} as Ai };
  f.backgroundAgent.mockReturnValue(f);
  f.run.mockResolvedValue({ operationId: 'ack', steered: false });
  const path = '/api/workspaces/w1/subscriptions/planner/run';
  const data = { version: 'v1', text: 'Review notes', chatRequestId: crypto.randomUUID(), instance: 'other', by: { id: 'other' } };
  for (const bad of [{ chatRequestId: 'tick:1' }, { chatRequestId: null }, { text: '' }, { text: 'x'.repeat(8001) }]) {
    expect((await request(path, 'POST', { ...data, ...bad })).status).toBe(400);
  }
  expect((await request(path, 'POST', { ...data, version: 'v0' })).status).toBe(409);
  expect((await request(path, 'POST', data, { 'X-Sage-User': 'other' })).status).toBe(403);
  expect(f.setupPrivate).not.toHaveBeenCalled();
  expect(f.run).not.toHaveBeenCalled();
  expect((await request(path, 'POST', data, {}, env)).status).toBe(200);
  expect(f.backgroundAgent).toHaveBeenLastCalledWith('personal:mine');
  expect(f.setupPrivate).toHaveBeenCalledWith(user.id, 'planner', 'personal:mine');
  expect(f.run).toHaveBeenCalledWith({ by: user, text: data.text, chat: { requestId: data.chatRequestId, version: data.version } });
  expect((await request(path, 'POST', { version: 'v1', text: 'Steer' }, {}, env)).status).toBe(200);
  expect(f.run).toHaveBeenLastCalledWith({ by: user, text: 'Steer' });
  f.agentRoute.mockResolvedValue({ instance: 'personal:mine', version: 'v1', paused: false, model: DEFAULT_MODEL, linked: true });
  expect((await request(path, 'POST', data, {}, env)).status).toBe(403);
  expect((await request(path, 'POST', { version: 'v1', text: 'Steer' }, {}, env)).status).toBe(403);
  expect((await request(path, 'POST', { version: 'v1' }, {}, env)).status).toBe(200);
  expect(f.run).toHaveBeenCalledTimes(3);
});

it('checks the saved provider and workspace allowance before a personal run can consume a note', async () => {
  f.access.mockResolvedValue({ source: 'access' });
  f.role.mockResolvedValue('member');
  const route = { instance: 'personal:mine', version: 'v1', paused: false };
  const path = '/api/workspaces/w1/subscriptions/planner/run';
  const data = { version: 'v1', text: 'Review plans', chatRequestId: crypto.randomUUID(), model: DEFAULT_MODEL };
  const send = (env: Partial<Env>) => request(path, 'POST', data, {}, env);
  const workers = { AI: {} as Ai }, paid = { OPENAI_API_KEY: 'synthetic' };
  f.backgroundAgent.mockReturnValue(f);
  f.run.mockResolvedValue({ operationId: 'ack', steered: false });
  f.agentRoute.mockResolvedValue({ ...route, model: DEFAULT_MODEL });
  expect((await send(paid)).status).toBe(503);
  f.agentRoute.mockResolvedValue({ ...route, model: OPENAI_MODELS[0].id });
  expect(await (await send(workers)).json()).toMatchObject({ code: 'model_unavailable' });
  expect(f.workspaceAiQuota).not.toHaveBeenCalled();
  f.workspaceAiQuota.mockResolvedValueOnce({ remaining: 0, limit: 10 }).mockResolvedValueOnce({ remaining: 0, limit: 0 });
  expect((await send(paid)).status).toBe(429);
  expect(await (await send(paid)).json()).toMatchObject({ code: 'ai_quota', error: expect.stringMatching(/disabled/) });
  expect(f.setupPrivate).not.toHaveBeenCalled();
  expect(f.run).not.toHaveBeenCalled();
  f.workspaceAiQuota.mockResolvedValue({ remaining: 1, limit: 10 });
  expect((await send(paid)).status).toBe(200);
  expect(f.workspaceAiQuota).toHaveBeenLastCalledWith('w1');
  expect(f.run).toHaveBeenCalledOnce();
  expect(f.takeWorkspaceAiRequest).not.toHaveBeenCalled();
});

it('keeps personal connections on the signed-in account and never accepts a client-selected runner', async () => {
  const path = '/api/me/connections';
  expect((await request(path, 'GET')).status).toBe(403);
  f.access.mockResolvedValue({ source: 'access' });
  f.changeConnection.mockResolvedValue({});
  expect((await request(path, 'GET', {}, { 'X-Sage-User': 'other' })).status).toBe(403);
  expect((await request('/api/workspaces/w1/subscriptions', 'GET', {}, { 'X-Sage-User': 'other' })).status).toBe(403);
  expect((await request(path, 'POST', { kind: 'start' }, { Origin: 'https://wrong.example' })).status).toBe(403);
  expect((await request(path, 'POST', { kind: 'delete', id: 'c', user: 'someone' })).status).toBe(200);
  expect(f.changeConnection).toHaveBeenCalledWith(user.id, { kind: 'delete', id: 'c' });
  const ws = '/api/workspaces/w1/';
  f.role.mockResolvedValue('reader');
  expect((await request(ws + 'connection-grants?target=chat', 'PUT', { grants: [] })).status).toBe(403);
  expect((await request(ws + 'connected-tools')).status).toBe(403);
  f.agentRoute.mockResolvedValue(null);
  for (const suffix of ['', '/log?run=abc', '/run', '/stop']) {
    expect((await request(ws + 'subscriptions/secret' + suffix, suffix === '/run' || suffix === '/stop' ? 'POST' : 'GET')).status).toBe(403);
  }
  f.role.mockResolvedValue('member');
  expect(await (await request(ws + 'subscriptions/secret', 'GET')).json()).toBeNull();
  expect(f.agentRoute).toHaveBeenCalledWith('secret', user.id);
  expect((await request(ws + 'subscriptions/secret/log?run=abc', 'GET')).status).toBe(404);
  for (const suffix of ['/run', '/stop']) {
    expect((await request(ws + 'subscriptions/secret' + suffix, 'POST', { user: 'other', version: 'other' })).status).toBe(409);
  }
  f.mySubscriptions.mockResolvedValue([{ instance: 'mine', agentId: 'different', active: false }]);
  for (const archive of ['mine', 'other']) {
    expect((await request(ws + 'subscriptions/secret?archive=' + archive, 'GET')).status).toBe(404);
  }
  expect(f.mySubscriptions).toHaveBeenCalledWith(user.id);
  f.chatTools.mockResolvedValue([]);
  expect((await request(ws + 'connected-tools?target=agent:someone', 'POST', { target: 'agent:someone', user: 'other' })).status).toBe(200);
  expect(f.chatTools).toHaveBeenCalledWith(user.id, undefined, undefined);
});

it('keeps instance control separate from workspace ownership and exposes only configured capabilities', async () => {
  const path = '/api/instance';
  const env = { INSTANCE_ADMINS: user.id, OPENAI_API_KEY: 'hidden-key', BETTER_AUTH_SECRET: 'never-disclose' };
  f.role.mockResolvedValue('owner');
  expect((await request(path, 'GET', {}, {}, env)).status).toBe(403);
  f.access.mockResolvedValue({ source: 'access' });
  expect((await request(path, 'GET')).status).toBe(403);
  expect((await request(path, 'GET', {}, { 'X-Sage-User': 'other' }, env)).status).toBe(403);
  const result = await request(path, 'GET', {}, {}, env);
  expect(result.status).toBe(200);
  const text = await result.text();
  expect(text).not.toContain('hidden-key');
  expect(text).not.toContain('never-disclose');
  expect(JSON.parse(text).providers.openai).toBe(true);
  for (const Origin of ['', 'https://elsewhere.example']) expect((await request(path, 'PUT', {}, { Origin }, env)).status).toBe(403);
  expect(f.updateInstancePolicy).not.toHaveBeenCalled();
  f.updateInstancePolicy.mockResolvedValue({ status: 409, error: 'Reload' });
  expect((await request(path, 'PUT', { userId: 'other', revision: 3, limits: {} }, { Origin: 'https://example.org' }, env)).status).toBe(409);
  expect(f.updateInstancePolicy).toHaveBeenCalledWith(user.id, 3, {}, { source: 'access' });
});


it('scopes publication discovery and edits to the active member, account and origin', async () => {
  const path = '/api/workspaces/w1/agent-shares', headers = { Origin: 'https://example.org' };
  const action = { action: 'publish', id: 'a', version: '1', user: 'other' };
  expect((await request(path, 'GET')).status).toBe(403);
  f.access.mockResolvedValue({ source: 'access' });
  f.agentShares.mockResolvedValue([]);
  f.agentShare.mockResolvedValue(null);
  expect((await request(path, 'GET', {}, { 'X-Sage-User': 'other' })).status).toBe(403);
  expect(f.agentShares).not.toHaveBeenCalled();
  expect(await (await request(path, 'GET')).json()).toEqual([]);
  expect(f.agentShares).toHaveBeenCalledWith(user.id);
  expect((await request(path + '/a', 'GET')).status).toBe(404);
  expect(f.agentShare).toHaveBeenCalledWith(user.id, 'a');
  expect((await request(path, 'POST', action, headers)).status).toBe(403);
  f.role.mockResolvedValue('member');
  expect((await request(path, 'POST', action, { Origin: 'https://elsewhere.org' })).status).toBe(403);
  expect((await request(path, 'POST', action, { ...headers, 'Content-Type': 'text/plain' })).status).toBe(403);
  expect((await request(path, 'POST', action, { ...headers, 'X-Sage-User': 'other' })).status).toBe(403);
  f.role.mockResolvedValueOnce('member').mockResolvedValueOnce('reader');
  expect((await request(path, 'POST', action, headers)).status).toBe(403);
  expect(f.changeAgentShare).not.toHaveBeenCalled();
  f.changeAgentShare.mockResolvedValueOnce({ error: 'Changed', status: 409 }).mockResolvedValueOnce({ id: 'a' });
  expect((await request(path, 'POST', action, headers)).status).toBe(409);
  expect(f.changeAgentShare).toHaveBeenCalledWith(user.id, action);
  expect(await (await request(path, 'POST', action, headers)).json()).toEqual({ id: 'a' });
});

it('accepts workspace job actions only from the current account, origin and workspace role', async () => {
  const path = '/api/workspaces/w1/team-agents/a';
  const headers = { Origin: 'https://example.org' };
  const change = { action: 'run', version: 'approved' };
  f.access.mockResolvedValue({ source: 'access' });
  expect((await request(path, 'POST', change, headers)).status).toBe(403);
  f.role.mockResolvedValue('member');
  expect((await request(path, 'GET', {}, { 'X-Sage-User': 'other' })).status).toBe(403);
  expect((await request(path, 'POST', change, { Origin: 'https://other.example' })).status).toBe(403);
  f.role.mockResolvedValueOnce('member').mockResolvedValueOnce('reader');
  expect((await request(path, 'POST', change, headers)).status).toBe(403);
  expect(f.teamAgent).not.toHaveBeenCalled();
  f.teamAgent.mockResolvedValueOnce(null).mockResolvedValueOnce({ busy: true });
  expect((await request(path, 'GET')).status).toBe(404);
  expect(await (await request(path, 'POST', change, headers)).json()).toEqual({ busy: true });
  expect(f.teamAgent).toHaveBeenLastCalledWith(user.id, 'a', change);
});

it('uses the verified active sign-in for hosted admin checks and ignores request-supplied identities', async () => {
  const env = { PUBLIC_URL: 'https://example.org', DEPLOYMENT: 'public' as const, INSTANCE_ADMIN_EMAIL_SHA256: adminEmailHash('owner@example.org') };
  const owner = { source: 'account', sub: 'login', email: 'Owner@example.org', emailVerified: true };
  f.workspaces.mockResolvedValue([]);
  f.access.mockResolvedValue(owner);
  expect((await (await request('/api/me', 'GET', {}, {}, env)).json() as any).instance.admin).toBe(true);
  expect((await request('/api/instance', 'GET', {}, {}, env)).status).toBe(200);
  f.access.mockResolvedValue({ ...owner, emailVerified: false });
  expect((await request('/api/instance', 'PUT', { identity: owner }, { Origin: 'https://example.org' }, env)).status).toBe(403);
  expect(f.updateInstancePolicy).not.toHaveBeenCalled();
  f.access.mockResolvedValue({ ...owner, source: 'access' });
  expect((await request('/api/instance', 'GET', {}, {}, env)).status).toBe(403);
});
