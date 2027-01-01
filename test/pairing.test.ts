// Exercise real request routing, consent, directory SQLite, membership and token lifecycle.
// Only the provider identity and WorkspaceDO boundary are simulated.
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Env } from '../worker/env';
import type { Identity } from '../worker/auth';

vi.mock('cloudflare:workers', () => ({
  WorkerEntrypoint: class {},
  DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} },
}));
vi.mock('../worker/objects', () => ({ directory: () => dir, workspace: () => ({ init: async () => {} }) }));
vi.mock('../worker/auth', () => ({
  AUTH_BASE_PATH: '/api/auth', requestIdentities: async () => ({ account: null, access: signedIn }),
}));
vi.mock('../worker/agent', () => ({ agentChat: vi.fn() }));
vi.mock('../worker/analytics', () => ({ track: vi.fn() }));
vi.mock('../worker/background-agent', () => ({ BackgroundAgentDO: class {} }));
vi.mock('../worker/workspace-do', () => ({ WorkspaceDO: class {} }));
import { DirectoryDO } from '../worker/directory';
import { network } from '../worker/cli-pairing';
import worker from '../worker/index';

let dir: DirectoryDO, db: DatabaseSync, signedIn: Identity | null;
const origin = 'https://notes.example.org';
const account = { source: 'access' as const, email: 'test@example.org', emailVerified: true, sub: 'synthetic', name: 'Test', groups: [] };
const ctx = { waitUntil() {} } as unknown as ExecutionContext;
let user: string, workspaceId: string, now: number;
const post = (path: string, data?: unknown, headers: Record<string,string> = {}, host = origin) =>
  worker.fetch(new Request(host + '/api/' + path, {
    method: data === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
  }), {} as Env, ctx);
const browser = () => ({ 'X-Sage-User': user, Origin: origin });
const approve = (userCode: string) => ({ userCode, decision: 'approve', workspaceId, scope: 'read' });
const start = async () => {
  const response = await post('v1/cli/start', {});
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toContain('no-store');
  return await response.json() as { userCode: string; deviceCode: string; interval: number; expiresIn: number };
};
const poll = (deviceCode: string) => post('v1/cli/poll', { deviceCode });

function reopen() {
  const storage = {
    sql: {
      exec(q: string, ...args: never[]) {
        if (!args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))) {
          db.exec(q);
          return { toArray: () => [] };
        }
        const rows = db.prepare(q).all(...args);
        return { toArray: () => rows };
      },
    },
    transactionSync<T>(fn: () => T) {
      db.exec('BEGIN');
      try { const result = fn(); db.exec('COMMIT'); return result; }
      catch (e) { db.exec('ROLLBACK'); throw e; }
    },
    setAlarm: vi.fn(),
  };
  dir = new DirectoryDO({ storage } as never, {} as Env);
}
beforeEach(async () => {
  db = new DatabaseSync(':memory:');
  now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  reopen();
  signedIn = account;
  const info = await (await post('cli')).json() as { user: { id: string }; workspaces: { id: string }[] };
  user = info.user.id;
  workspaceId = info.workspaces[0].id;
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

it('binds codes to the exact origin, survives restart, polls once and revokes only the presenting token', async () => {
  signedIn = null;
  const { userCode, deviceCode, interval } = await start();
  expect(userCode).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
  const stored = JSON.stringify(db.prepare('SELECT * FROM cli_pairs').all());
  expect(stored).not.toContain(deviceCode);
  expect(stored).not.toContain(userCode);
  expect(await (await poll(deviceCode)).json()).toEqual({ status: 'pending' });
  const throttled = await poll(deviceCode);
  expect(throttled.status).toBe(429);
  expect(throttled.headers.get('retry-after')).toBe(String(interval));
  now += interval * 1000;
  signedIn = account;
  const alt = 'https://other.example.org';
  expect((await post('cli', approve(userCode), { ...browser(), Origin: alt }, alt)).status).toBe(410);
  expect(await (await post('v1/cli/poll', { deviceCode }, {}, alt)).json()).toEqual({ status: 'expired' });
  const consent = await post('cli', { ...approve(userCode), scope: 'write' }, browser());
  expect(await consent.json()).toEqual({ ok: true });
  expect(await dir.listTokens(user)).toEqual([]);
  expect((await post('cli', approve(userCode), browser())).status).toBe(410);
  reopen();
  signedIn = null;
  const responses = await Promise.all([poll(deviceCode), poll(deviceCode)]);
  const results = await Promise.all(responses.map(r => r.json())) as { status: string; token?: string }[];
  expect(results.map(r => r.status).sort()).toEqual(['approved', 'expired']);
  const bearer = { Authorization: 'Bearer ' + results.find(r => r.token)!.token };
  const [issued] = await dir.listTokens(user);
  expect(issued).toMatchObject({ workspaceId, name: 'Sage CLI', scope: 'write' });
  expect(await (await post('v1/whoami', undefined, bearer)).json()).toMatchObject({
    workspaceId, workspaceName: (await dir.workspaces(user))[0].name, scope: 'write', tokenId: issued.id,
  });
  const other = await dir.createToken(user, workspaceId, 'Other', 'read');
  expect((await post('v1/cli/revoke', { id: other.info.id }, bearer)).status).toBe(200);
  expect((await post('v1/whoami', undefined, bearer)).status).toBe(401);
  expect(await dir.verifyToken(other.token)).toBeTruthy();
});

it('requires an authenticated browser, matching account, JSON, same origin and explicit consent', async () => {
  const { userCode, deviceCode } = await start();
  const data = approve(userCode);
  signedIn = null;
  expect((await post('cli', data, browser())).status).toBe(401);
  signedIn = { ...account, agentClient: 'agent' };
  expect((await post('cli', data, browser())).status).toBe(403);
  signedIn = account;
  for (const headers of [{ ...browser(), Origin: 'https://other.example.org' }, { 'X-Sage-User': user }, { ...browser(), 'X-Sage-User': 'stale' }])
    expect((await post('cli', data, headers)).status).toBe(403);
  expect((await post('cli', data, { ...browser(), 'Content-Type': 'text/plain' })).status).toBe(400);
  for (const patch of [{ decision: 'other' }, { scope: 'admin' }, { userCode: deviceCode }])
    expect((await post('cli', { ...data, ...patch }, browser())).status).toBe(400);
  expect((await post('cli', { ...data, workspaceId: 'other' }, browser())).status).toBe(403);
  expect((await post('cli', { userCode, decision: 'deny' }, browser())).status).toBe(200);
  expect(await (await poll(deviceCode)).json()).toEqual({ status: 'denied' });
  expect(await (await poll(deviceCode)).json()).toEqual({ status: 'expired' });
  expect(await dir.listTokens(user)).toEqual([]);
});

it('refuses stale grants and read-only members requesting writes', async () => {
  const { userCode, deviceCode } = await start();
  db.prepare("UPDATE memberships SET role='reader' WHERE workspace_id=?").run(workspaceId);
  expect((await post('cli', { ...approve(userCode), scope: 'write' }, browser())).status).toBe(403);
  expect((await post('cli', approve(userCode), browser())).status).toBe(200);
  await dir.removeMember(workspaceId, user);
  db.prepare("INSERT INTO memberships VALUES (?,?,'member')").run(user, workspaceId);
  expect(await (await poll(deviceCode)).json()).toEqual({ status: 'denied' });
  expect(await dir.listTokens(user)).toEqual([]);
});

it('bounds request size, limits starts and guesses, and expires unused approvals without issuing credentials', async () => {
  expect((await post('v1/cli/start', { large: 'x'.repeat(4096) })).status).toBe(400);
  expect((await post('v1/cli/start', {}, { Origin: 'https://other.example.org' })).status).toBe(403);
  const { userCode, deviceCode, expiresIn } = await start();
  expect((await post('cli', approve(userCode), browser())).status).toBe(200);
  for (let i = 1; i < 10; i++) {
    await start();
    expect((await post('cli', approve(userCode), browser())).status).toBe(410);
  }
  expect((await post('v1/cli/start', {})).status).toBe(429);
  expect((await post('cli', approve(userCode), browser())).status).toBe(429);
  now += expiresIn * 1000;
  expect(await (await poll(deviceCode)).json()).toEqual({ status: 'expired' });
  await dir.alarm();
  expect(db.prepare('SELECT * FROM cli_pairs').all()).toEqual([]);
  expect(db.prepare('SELECT * FROM cli_limits').all()).toEqual([]);
  expect(await dir.listTokens(user)).toEqual([]);
});

it('says why someone with every API token they can have can’t approve another', async () => {
  for (let i = 0; i < 50; i++) await dir.createToken(user, workspaceId, 't' + i, 'read');
  const { userCode, deviceCode } = await start();
  const refused = await post('cli', approve(userCode), browser());
  expect(refused.status).toBe(409);
  expect((await refused.json() as { error: string }).error).toContain('50 API tokens');
  expect((await post('tokens', { name: 'x', workspaceId, scope: 'read' })).status).toBe(409);
  expect(await (await poll(deviceCode)).json()).toEqual({ status: 'pending' });
});

it('gives an IPv6 network one allowance, and leaves everyone else theirs when it runs out', async () => {
  expect(network('192.0.2.7')).toBe('192.0.2.7');
  expect(network('2001:db8::1')).toBe(network('2001:0db8:0:0:ffff::9'));
  expect(network('2001:db8:0:1::1')).not.toBe(network('2001:db8::1'));
  const from = (ip: string) => post('v1/cli/start', {}, { 'CF-Connecting-IP': ip });
  for (let i = 0; i < 10; i++) expect((await from('2001:db8::' + i)).status).toBe(200);
  for (let i = 0; i < 20; i++) expect((await from('2001:db8::a' + i)).status).toBe(429);
  expect((await from('192.0.2.7')).status).toBe(200);
  // what was refused didn't count towards the limit everyone shares
  expect(db.prepare('SELECT MAX(hits) AS n FROM cli_limits').get()!.n).toBe(11);
});
