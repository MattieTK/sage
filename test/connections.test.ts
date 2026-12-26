import { afterEach, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { Cipher } from '../worker/encryption';
import type { Env } from '../worker/env';
import { endpoint, GITHUB_MCP, remoteMcp } from '../worker/remote-mcp';
import { PersonalConnections } from '../worker/connections';
import { sha256 } from '../worker/crypto';

const url = 'https://tools.example.org/mcp';
const token = 'sensitive-credential';
const tool = 'list_pull_requests';
const user = 'ada', ws = 'notes';
function fakeServer() {
  const calls: string[] = [];
  const auth: string[] = [];
  const details = { description: 'List pull requests' };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    expect(req.redirect).toBe('manual');
    if (req.url === 'https://github.com/login/oauth/access_token') {
      auth.push(await req.text());
      return Response.json({ access_token: token, expires_in: auth.length > 1 ? 3600 : 1, refresh_token: 'refresh-secret' });
    }
    if (req.url === 'https://api.github.com/repos/ada/notes') return Response.json({ id: 42, full_name: 'Ada/Notes' });
    expect([url, GITHUB_MCP]).toContain(req.url);
    expect(req.headers.get('Authorization')).toBe('Bearer ' + token);
    const { method, id, params } = await req.json() as { method: string; id: number; params?: { name: string } };
    calls.push(method);
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (method === 'initialize') return Response.json({ jsonrpc: '2.0', id, result: {
      protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'Fixture', version: '1' },
    } });
    if (method === 'tools/list') return Response.json({ jsonrpc: '2.0', id, result: { tools: [
      { name: tool, description: details.description, inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } },
      { name: 'write_issue', inputSchema: { type: 'object' } },
    ] } });
    if (method === 'tools/call') {
      expect(params?.name).toBe(tool);
      return Response.json({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: 'PR #42' }] } });
    }
    return Response.json({ jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } });
  });
  vi.stubGlobal('fetch', fetch);
  return { calls, auth, details };
}

function store() {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users (id TEXT); INSERT INTO users VALUES('ada'); CREATE TABLE memberships (user_id TEXT, workspace_id TEXT, role TEXT); INSERT INTO memberships VALUES('ada','notes','owner')");
  const sql = { exec(query: string, ...args: never[]) {
    if (query.startsWith('CREATE TABLE')) { db.exec(query); return; }
    const rows = db.prepare(query).all(...args);
    return { toArray: () => rows };
  } };
  const key = new Cipher(crypto.getRandomValues(new Uint8Array(32)));
  const open = () => new PersonalConnections(sql as unknown as SqlStorage, { DEPLOYMENT: 'private', GITHUB_MCP_CLIENT_ID: 'client', GITHUB_MCP_CLIENT_SECRET: 'secret' } as Env, () => key);
  return { db, open, c: open() };
}
afterEach(() => vi.unstubAllGlobals());

it('discovers real MCP schemas, protects secrets across restarts, and rechecks per-tool permissions before calling', async () => {
  const { db, open, c } = store();
  const { calls, details } = fakeServer();
  await c.change(user, { kind: 'add', url, token, name: 'Work' });
  expect(JSON.stringify(open().list(user))).not.toContain(token);
  expect(Buffer.from(db.prepare('SELECT data FROM mcp_connections').get()!.data as Uint8Array).toString()).not.toContain(token);
  expect(c.list('mal').connections).toEqual([]);
  const [{ id, tools }] = c.list(user).connections;
  expect(tools.map(t => t.readOnly)).toEqual([true, false]);
  const grants = [{ connection: id, tool, version: tools[0].version }];
  const call = { connection: id, tool, args: {} };
  const ok = async () => true;
  await expect(c.invoke(user, ws, grants, call, ok)).resolves.toMatchObject({ untrusted: true, text: 'PR #42' });
  await expect(c.invoke(user, ws, grants, { ...call, tool: 'write_issue' }, ok)).rejects.toThrow();
  await expect(c.invoke(user, ws, grants, call, async () => false)).rejects.toThrow();
  details.description = 'New semantics';
  await expect(c.invoke(user, ws, grants, call, ok)).rejects.toThrow(/changed/);
  details.description = 'List pull requests';
  await expect(c.invoke('mal', ws, grants, call, ok)).rejects.toThrow();
  let valid = true;
  await expect(c.invoke(user, ws, grants, call, async () => { const prior = valid; valid = false; return prior; })).rejects.toThrow();
  await c.change(user, { kind: 'delete', id });
  await expect(c.invoke(user, ws, grants, call, ok)).rejects.toThrow();
  expect(calls.filter(m => m === 'tools/call')).toHaveLength(1);
});

it('binds GitHub PKCE to the account, origin and a single callback, and rotates expiring credentials', async () => {
  const { c } = store();
  const { auth } = fakeServer();
  const origin = 'https://sage.example.org';
  const { redirect } = await c.change(user, { kind: 'start', origin, service: 'github' });
  const params = new URL(redirect!).searchParams;
  const finish = { kind: 'callback' as const, origin, state: params.get('state')!, code: 'code' };
  await expect(c.change('mal', finish)).rejects.toThrow();
  await c.change(user, finish);
  await expect(c.change(user, finish)).rejects.toThrow();
  expect(await sha256(new URLSearchParams(auth[0]).get('code_verifier')!)).toBe(params.get('code_challenge'));
  const [{ id, github }] = c.list(user).connections;
  expect(github).toBe(true);
  await c.change(user, { kind: 'refresh', id });
  expect(new URLSearchParams(auth[1]).get('refresh_token')).toBe('refresh-secret');
  c.clear(user);
  expect(c.list(user).connections).toEqual([]);
});

it('refuses non-public endpoints, development LAN access, credentials in URLs and redirects', async () => {
  for (const bad of ['http://tools.example.org/', 'https://127.0.0.1', 'https://[::1]', 'https://host.local', 'https://name@tools.example.org/mcp', url + '?token=abc', 'https://api.githubcopilot.com/mcp/'])
    expect(() => endpoint(bad, true)).toThrow();
  expect(() => endpoint(url, false)).toThrow();
  expect(endpoint(GITHUB_MCP, false)).toBe(GITHUB_MCP);
  const fetch = vi.fn(async () => Response.redirect('https://elsewhere.example.org/mcp'));
  vi.stubGlobal('fetch', fetch);
  await expect(remoteMcp({ url, token })).rejects.toThrow();
  expect(fetch).toHaveBeenCalledOnce();
});

it.each(['linear', 'notion'] as const)('completes %s registration, PKCE, issuer verification and refresh with persisted state', async service => {
  const { authorizeService, services } = await import('../worker/connection-oauth');
  const { url, scope } = services[service];
  const issuer = new URL(url).origin;
  const callback = 'https://sage.example.org/api/me/connections/callback';
  const state = crypto.randomUUID();
  const auth = { service, callback };
  const forms: URLSearchParams[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    const target = new URL(req.url);
    expect(target.origin).toBe(issuer);
    expect(req.redirect).toBe('manual');
    if (target.pathname.startsWith('/.well-known/oauth-protected-resource'))
      return Response.json({ resource: url, authorization_servers: [issuer], scopes_supported: [scope] });
    if (target.pathname.startsWith('/.well-known/oauth-authorization-server'))
      return Response.json({ issuer, authorization_endpoint: issuer + '/authorize', token_endpoint: issuer + '/token', registration_endpoint: issuer + '/register',
        code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'], response_types_supported: ['code'], authorization_response_iss_parameter_supported: true });
    if (target.pathname === '/register') return Response.json({ client_id: 'sage', ...await req.json() as object });
    if (target.pathname === '/token') {
      forms.push(new URLSearchParams(await req.text()));
      return Response.json({ access_token: 'new-' + forms.length, token_type: 'Bearer', refresh_token: 'refresh', expires_in: 3600 });
    }
    throw new Error('Unexpected OAuth endpoint');
  });
  const { redirect } = await authorizeService(auth, state);
  const params = new URL(redirect!).searchParams;
  expect(params.get('redirect_uri')).toBe(callback);
  expect(params.get('scope')).toBe(scope);
  expect(params.get('state')).toBe(state);
  await expect(authorizeService(structuredClone(auth), state, 'abc', 'https://other.example.org')).rejects.toThrow();
  const session = JSON.parse(JSON.stringify(auth));
  const result = await authorizeService(session, state, 'abc', issuer);
  expect(result.credentials?.token).toBe('new-1');
  expect(await sha256(forms[0].get('code_verifier')!)).toBe(params.get('code_challenge'));
  expect((await authorizeService(session, '')).credentials?.token).toBe('new-2');
  expect(forms[1].get('refresh_token')).toBe('refresh');
});

it('binds GitHub calls to the approved repository name and stable numeric ID', async () => {
  const { c } = store();
  const { calls } = fakeServer();
  await c.change(user, { kind: 'add', url: GITHUB_MCP, token, name: 'GitHub' });
  const [{ id, tools }] = c.list(user).connections;
  for (const bad of [[], ['../notes'], ['ada/..'], ['ada/notes?path=foo']])
    await expect(c.scope(user, id, bad)).rejects.toThrow();
  const repositories = await c.scope(user, id, ['ada/notes']);
  expect(repositories).toEqual(['ada/notes#42']);
  const invoke = (repo: string, scopes = repositories) => c.invoke(user, ws, [{ connection: id, version: tools[0].version, tool, repositories: scopes }],
    { connection: id, tool, args: { owner: 'Ada', repo } }, async () => true);
  await expect(invoke('other')).rejects.toThrow();
  await expect(invoke('notes', ['ada/notes#43'])).rejects.toThrow();
  await expect(invoke('Notes')).resolves.toMatchObject({ text: 'PR #42' });
  expect(calls.filter(m => m === 'tools/call')).toHaveLength(1);
});

it('lets each person set up one connection at a time and a few a minute, and counts them before contacting a server', async () => {
  const { db, c } = store();
  fakeServer();
  const add = (name: string) => c.change(user, { kind: 'add', url, token, name });
  const both = await Promise.allSettled([add('One'), add('Two')]);
  expect(both.map(r => r.status)).toEqual(['fulfilled', 'rejected']);
  vi.stubGlobal('fetch', async () => { throw new Error('down'); });
  for (let i = 0; i < 9; i++) await expect(add('Down')).rejects.not.toThrow(/Too many/);
  await expect(add('Again')).rejects.toThrow(/Too many/);

  // full: refused without a request
  const [{ id }] = c.list(user).connections;
  for (let i = 0; i < 11; i++) db.prepare('INSERT INTO mcp_connections SELECT user_id, ?, data FROM mcp_connections WHERE id=?').run('copy' + i, id);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000);
  await expect(add('Thirteenth')).rejects.toThrow(/Disconnect a server/);
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

it('doesn’t run a remote server’s output schema', async () => {
  const outputSchema = { type: 'object', properties: { text: { type: 'string', pattern: '^(a+)+$' } }, required: ['text'] };
  const results: Record<string, unknown> = {
    initialize: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'Fixture', version: '1' } },
    'tools/list': { tools: [{ name: tool, inputSchema: { type: 'object' }, outputSchema }] },
    'tools/call': { content: [{ type: 'text', text: 'done' }], structuredContent: { text: 'a'.repeat(26) + '!' } },
  };
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const { method, id } = await new Request(input, init).json() as { method: string; id: number };
    if (method === 'notifications/initialized') return new Response(null, { status: 202 });
    return Response.json(results[method] ? { jsonrpc: '2.0', id, result: results[method] } : { jsonrpc: '2.0', id, error: { code: -32601, message: 'Unknown method' } });
  });
  const { c } = store();
  await c.change(user, { kind: 'add', url, token, name: 'Work' });
  const [{ id, tools }] = c.list(user).connections;
  await expect(c.invoke(user, ws, [{ connection: id, tool, version: tools[0].version }], { connection: id, tool, args: {} }, async () => true)).resolves.toMatchObject({ untrusted: true });
});
