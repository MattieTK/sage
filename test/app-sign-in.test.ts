// The Android app's sign-in, through the real routes and the directory's SQLite: the browser confirms, the app trades
// a one-time code for a sign-in of its own. Only who the browser is signed in as, and Better Auth, are stood in for.
import { createHash } from 'node:crypto';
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
  AUTH_BASE_PATH: '/api/auth', hasAccounts: () => true, loginMethods: () => [{ id: 'github', label: 'GitHub', icon: '' }],
  requestIdentities: async () => signedIn, providerVerifiedEmails: async () => [],
  appSessionCookies: async (_: unknown, origin: string, user: string) => [`session=${user}@${origin}`],
}));
vi.mock('../worker/agent', () => ({ agentChat: vi.fn() }));
vi.mock('../worker/analytics', () => ({ track: vi.fn() }));
vi.mock('../worker/background-agent', () => ({ BackgroundAgentDO: class {} }));
vi.mock('../worker/workspace-do', () => ({ WorkspaceDO: class {} }));
import { DirectoryDO } from '../worker/directory';
import worker from '../worker/index';

const origin = 'https://notes.example.org';
const person = { email: 'test@example.org', emailVerified: true, name: 'Test', groups: [] };
const account: Identity = { ...person, source: 'account', sub: 'auth-user' };
const access: Identity = { ...person, source: 'access', sub: 'access-user' };
const ctx = { waitUntil() {} } as unknown as ExecutionContext;
const verifier = 'v'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
// an Access token's middle part says when it ends
const jwt = `h.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 })).toString('base64url')}.s`;

let dir: DirectoryDO, db: DatabaseSync, now: number;
let signedIn: { account: Identity | null; access: Identity | null };

const send = (path: string, init?: RequestInit, host = origin) => worker.fetch(new Request(host + path, { redirect: 'manual', ...init }), {} as Env, ctx);
const page = (query = `?challenge=${challenge}`) => send('/authorize/app' + query);
const userOn = (html: string) => /name="user" value="([^"]+)"/.exec(html)![1];
const confirm = (user: string, headers: Record<string, string> = {}) => send('/authorize/app', {
  method: 'POST', headers: { Origin: origin, ...headers }, body: new URLSearchParams({ challenge, user }),
});
const trade = (input: unknown, headers: Record<string, string> = {}, host = origin) => send('/api/v1/app/session', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(input),
}, host);
async function code(headers?: Record<string, string>) {
  const r = await confirm(userOn(await (await page()).text()), headers);
  expect(r.status).toBe(302);
  const to = r.headers.get('location')!;
  expect(to).toMatch(/^gg\.tk\.sage:\/signed-in\?code=[\w-]{43}$/);
  return to.split('code=')[1];
}

beforeEach(() => {
  db = new DatabaseSync(':memory:');
  now = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  signedIn = { account, access: null };
  const sql = {
    exec(q: string, ...args: never[]) {
      if (!args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))) return (db.exec(q), { toArray: () => [] });
      const rows = db.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  };
  dir = new DirectoryDO({ storage: { sql, transactionSync: <T,>(fn: () => T) => fn(), setAlarm: vi.fn() } } as never, {} as Env);
});
afterEach(() => { vi.restoreAllMocks(); db.close(); });

it('says what the server is before anyone is signed in', async () => {
  signedIn = { account: null, access: null };
  expect(await (await send('/api/v1/app')).json()).toEqual({ app: 'sage', protocol: 1, origin, signIn: 'account' });
});

it('signs in in the browser first, and comes back without starting over', async () => {
  signedIn = { account: null, access: null };
  const r = await page(`?challenge=${challenge}&provider=github`);
  expect(r.status).toBe(401);
  expect(r.headers.get('x-frame-options')).toBe('DENY');
  const html = await r.text();
  expect(html).toContain(`.querySelector('[data-provider="github"]').click()`);
  // (a sign-in that was cancelled must not begin again by itself)
  expect(html).toContain(`callbackURL: "/authorize/app?challenge=${challenge}"`);
  // what's asked for only ever picks one of the server's own methods
  expect(await (await page(`?challenge=${challenge}&provider=%22%5D')%3Balert(1)//`)).text()).not.toContain('alert(1)');
});

it('gives the app a session of its own, once', async () => {
  const c = await code();
  expect(JSON.stringify(db.prepare('SELECT * FROM app_codes').all())).not.toContain(c);
  const r = await trade({ code: c, verifier });
  expect(r.headers.get('cache-control')).toContain('no-store');
  expect(await r.json()).toEqual({ cookies: [`session=auth-user@${origin}`] });
  expect((await trade({ code: c, verifier })).status).toBe(410);
});

it('hands over the Access sign-in, kept sealed on the way', async () => {
  signedIn = { account: null, access };
  const c = await code({ 'cf-access-jwt-assertion': jwt });
  expect(JSON.stringify(db.prepare('SELECT * FROM app_codes').all())).not.toContain(jwt);
  const { cookies } = await (await trade({ code: c, verifier })).json() as { cookies: string[] };
  expect(cookies).toHaveLength(1);
  expect(cookies[0]).toMatch(new RegExp(`^CF_Authorization=${jwt}; Path=/; Max-Age=3[56]\\d\\d; HttpOnly; Secure; SameSite=Lax$`));
});

it('is worth nothing without the secret, after two minutes, or on another server', async () => {
  const stolen = await code();
  expect((await trade({ code: stolen, verifier: 'x'.repeat(43) })).status).toBe(410);
  // and a wrong guess spends it
  expect((await trade({ code: stolen, verifier })).status).toBe(410);
  const late = await code();
  now += 120_000;
  expect((await trade({ code: late, verifier })).status).toBe(410);
  expect((await trade({ code: await code(), verifier }, {}, 'https://other.example.org')).status).toBe(410);
  expect((await trade({ code: await code(), verifier }, { Origin: origin })).status).toBe(403);
  expect((await trade({ code: 'short', verifier })).status).toBe(400);
});

it('needs the person to press Continue on this site, as who the page says', async () => {
  const user = userOn(await (await page()).text());
  expect((await confirm(user, { Origin: 'https://evil.example' })).status).toBe(403);
  expect((await confirm('someone-else')).status).toBe(409);
  signedIn = { account: null, access: null };
  expect((await confirm(user)).status).toBe(409);
  expect((await page('?challenge=short')).status).toBe(400);
  // an agent's Access token never stands in for the person
  signedIn = { account: null, access: { ...access, agentClient: 'agent' } };
  expect((await page()).status).toBe(403);
  expect(db.prepare('SELECT COUNT(*) AS n FROM app_codes').get()).toEqual({ n: 0 });
});
