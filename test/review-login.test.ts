// The sign-in for app store reviewers (worker/auth.ts), through the real routes and the real Better Auth, on SQLite.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Env } from '../worker/env';

vi.mock('cloudflare:workers', () => ({
  WorkerEntrypoint: class {},
  DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} },
}));
vi.mock('../worker/objects', () => ({ directory: () => dir, workspace: () => ({ init: async () => {} }) }));
vi.mock('../worker/agent', () => ({ agentChat: vi.fn() }));
vi.mock('../worker/analytics', () => ({ track: vi.fn() }));
vi.mock('../worker/background-agent', () => ({ BackgroundAgentDO: class {} }));
vi.mock('../worker/workspace-do', () => ({ WorkspaceDO: class {} }));
import { hasReviewLogin, REVIEWER_EMAIL } from '../worker/auth';
import { DirectoryDO } from '../worker/directory';
import worker from '../worker/index';

const ctx = { waitUntil() {} } as unknown as ExecutionContext;
const verifier = 'v'.repeat(43);
const challenge = createHash('sha256').update(verifier).digest('base64url');
const password = 'correct-horse-battery-staple';

/** D1's calls, on SQLite */
const d1 = (db: DatabaseSync) => {
  const statement = (q: string, args: never[] = []) => ({
    bind: (...next: unknown[]) => statement(q, next.map((a) => a instanceof Date ? a.toISOString() : typeof a === 'boolean' ? +a : a ?? null) as never[]),
    all: async () => ({ results: db.prepare(q).all(...args), success: true, meta: { changes: 0, last_row_id: 0 } }),
    first: async () => db.prepare(q).get(...args) ?? null,
    run: async () => { const r = db.prepare(q).run(...args); return { results: [], success: true, meta: { changes: r.changes, last_row_id: r.lastInsertRowid } }; },
  });
  return { prepare: (q: string) => statement(q), exec: async (q: string) => db.exec(q), batch: (all: { all: () => unknown }[]) => Promise.all(all.map((x) => x.all())) };
};

let accounts: DatabaseSync, people: DatabaseSync, dir: DirectoryDO, env: Env, origin: string, n = 0;

beforeEach(() => {
  origin = `https://notes${n++}.example.org`; // there's one Better Auth per origin, and each test has its own database
  accounts = new DatabaseSync(':memory:');
  accounts.exec(readFileSync('migrations/0001_auth.sql', 'utf8'));
  people = new DatabaseSync(':memory:');
  const sql = {
    exec(q: string, ...args: never[]) {
      if (!args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))) return (people.exec(q), { toArray: () => [] });
      const rows = people.prepare(q).all(...args);
      return { toArray: () => rows };
    },
  };
  dir = new DirectoryDO({ storage: { sql, transactionSync: <T,>(fn: () => T) => fn(), setAlarm: vi.fn() } } as never, {} as Env);
  env = { DB: d1(accounts), BETTER_AUTH_SECRET: 's'.repeat(32), REVIEW_LOGIN: `play:${password}` } as unknown as Env;
});
afterEach(() => { accounts.close(); people.close(); });

const send = (path: string, init?: RequestInit) => worker.fetch(new Request(origin + path, { redirect: 'manual', ...init }), env, ctx);
const form = () => send(`/authorize/app?challenge=${challenge}&provider=review`);
const enter = (fields: Record<string, string> = {}, from = origin) => send('/authorize/app/review', {
  method: 'POST', headers: { Origin: from }, body: new URLSearchParams({ challenge, username: 'play', password, ...fields }),
});
const cookies = (r: Response) => r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const methods = async () => await (await send('/api/login-methods')).json() as { review?: boolean };
const count = (table: 'user' | 'session') => (accounts.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get() as { n: number }).n;

it('takes a reviewer from the form to the app, in an account of their own', async () => {
  expect(await methods()).toMatchObject({ review: true });
  const html = await (await form()).text();
  expect(html).toContain('action="/authorize/app/review"');
  expect(html).toContain(`value="${challenge}"`);

  const entered = await enter();
  expect(entered.status).toBe(303);
  expect(entered.headers.get('location')).toBe(`/authorize/app?challenge=${challenge}`);
  const Cookie = cookies(entered);
  const confirm = await (await send(entered.headers.get('location')!, { headers: { Cookie } })).text();
  expect(confirm).toContain(REVIEWER_EMAIL);
  const user = /name="user" value="([^"]+)"/.exec(confirm)![1];
  const back = await send('/authorize/app', { method: 'POST', headers: { Cookie, Origin: origin }, body: new URLSearchParams({ challenge, user }) });
  const code = back.headers.get('location')!.split('code=')[1];
  const traded = await send('/api/v1/app/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, verifier }) });
  const app = (await traded.json() as { cookies: string[] }).cookies.map((c) => c.split(';')[0]).join('; ');
  const me = await send('/api/me', { headers: { Cookie: app } });
  expect(me.status).toBe(200);
  expect(accounts.prepare('SELECT email, emailVerified FROM "user"').all()).toEqual([{ email: REVIEWER_EMAIL, emailVerified: 0 }]);
});

it('uses one account for every reviewer, and makes it again once it has been deleted', async () => {
  await Promise.all([enter(), enter()]);
  await enter();
  expect([count('user'), count('session')]).toEqual([1, 3]);
  accounts.exec('DELETE FROM session; DELETE FROM "user"');
  expect((await enter()).status).toBe(303);
  expect(count('user')).toBe(1);
});

it('refuses wrong details without saying which, and other sites', async () => {
  const wrong = [await enter({ password: 'wrong' }), await enter({ username: 'someone' }), await enter({ username: '', password: '' })];
  expect(wrong.map((r) => r.status)).toEqual([401, 401, 401]);
  const pages = await Promise.all(wrong.map((r) => r.text()));
  expect(new Set(pages).size).toBe(1);
  expect(pages[0]).toContain('role="alert"');
  expect((await enter({}, 'https://evil.example')).status).toBe(400);
  expect((await enter({ challenge: '"><script>' })).status).toBe(400);
  expect((await send('/authorize/app/review')).status).toBe(405);
  expect([count('user'), count('session')]).toEqual([0, 0]);
});

it.each([
  ['unset', { REVIEW_LOGIN: undefined }],
  ['too short to be safe', { REVIEW_LOGIN: 'play:short' }],
  ['without a username', { REVIEW_LOGIN: `:${password}` }],
])('isn’t there when it’s %s, and the sessions it gave end', async (_, change) => {
  const Cookie = cookies(await enter());
  expect((await send('/api/me', { headers: { Cookie } })).status).toBe(200);
  Object.assign(env, change);
  expect((await send('/api/me', { headers: { Cookie } })).status).toBe(401);
  expect(await methods()).not.toHaveProperty('review');
  expect(await (await form()).text()).not.toContain('/authorize/app/review');
  expect((await enter()).status).toBe(404);
});

it('isn’t there on the private build, or without accounts', () => {
  expect(hasReviewLogin(env)).toBe(true);
  expect(hasReviewLogin({ ...env, DEPLOYMENT: 'private' })).toBe(false);
  expect(hasReviewLogin({ ...env, BETTER_AUTH_SECRET: undefined } as unknown as Env)).toBe(false);
});
