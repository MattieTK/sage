import { beforeEach, afterEach, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Exercise the actual executable, with a private HOME, no network and a synthetic
// credential provider. Nothing can reach a developer's keychain.
let home: string;
const work = 'https://work.example.org';
const personal = 'https://notes.example.org';
const metadata = () => join(home, '.sage', 'profiles.json');
const read = (file: string) => readFileSync(file, 'utf8');
const invoke = (args: string[], env: Record<string, string> = {}, input = '') =>
  spawnSync(process.execPath, ['--import', './fixture.mjs', 'sage.mjs', ...args], {
    cwd: home, encoding: 'utf8', timeout: 5000, input, env: { HOME: home, USERPROFILE: home, ...env },
  });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'sage-client-'));
  for (const file of ['client.mjs', 'profiles.mjs', 'sage.mjs', 'package.json']) copyFileSync('cli/' + file, join(home, file));
  const provider = join(home, 'node_modules/@napi-rs/keyring');
  mkdirSync(provider, { recursive: true });
  writeFileSync(join(provider, 'package.json'), '{"type":"module","main":"index.js"}');
  writeFileSync(join(provider, 'index.js'), [
    "import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs';",
    'export class Entry {',
    "  constructor(service, id) { if (process.env.LOCKED) throw Error('locked'); this.path = 'fixture-' + id; }",
    "  getPassword() { return existsSync(this.path) ? readFileSync(this.path, 'utf8') : null; }",
    "  setPassword(value) { writeFileSync(this.path, value, { flag: 'wx' }); }",
    '  deletePassword() { rmSync(this.path, { force: true }); }',
    '}',
  ].join('\n'));
  writeFileSync(join(home, 'fixture.mjs'), [
    "import { appendFileSync } from 'node:fs';",
    "import { syncBuiltinESMExports } from 'node:module';",
    "import timers from 'node:timers/promises';",
    'let now = 0, polls = 0;',
    'timers.setTimeout = async ms => { now += ms; };',
    'syncBuiltinESMExports();',
    'Date.now = () => now;',
    'globalThis.fetch = async (input, opts) => {',
    "  if (opts.redirect !== 'error') throw Error('redirect policy');",
    '  const { origin, pathname } = new URL(input);',
    "  appendFileSync('requests', origin + pathname + '\\n');",
    "  if (origin === 'https://blocked.example.org') throw Error('failed');",
    "  const body = JSON.parse(opts.body ?? '{}');",
    "  const key = origin === 'https://work.example.org' ? 'sage_office' : 'sage_personal';",
    "  if (pathname === '/api/v1/cli/start') return Response.json({ deviceCode: 'private-device-key'.padEnd(43,'z'), userCode: 'TEST-1234', interval: 2, expiresIn: 30 });",
    "  if (pathname === '/api/v1/cli/poll') {",
    "    if (opts.headers.authorization || body.deviceCode !== 'private-device-key'.padEnd(43,'z')) throw Error();",
    '    polls++;',
    "    if (polls === 1) return new Response('', { status: 429, headers: { 'Retry-After': '4' } });",
    "    if (polls === 2) return Response.json({ status: 'pending' });",
    '    if (now < 8000) throw Error();',
    "    return Response.json({ status: process.env.DECISION ?? 'approved', token: key });",
    '  }',
    "  if (opts.headers.authorization !== 'Bearer ' + key) return Response.json({}, { status: 401 });",
    "  if (pathname === '/api/v1/whoami') return Response.json({ user: {id:'u',name:'Sam'}, workspaceId:'w', workspaceName:'Notes', scope:'read', tokenId:'t1' });",
    "  if (pathname === '/api/v1/tools/search') return Response.json(body);",
    "  if (pathname === '/api/v1/tools') return Response.json([{name:'search',description:'Look up notes.'}]);",
    "  if (pathname === '/api/v1/cli/revoke') return Response.json({ok:true});",
    "  if (pathname === '/api/v1/capture') return Response.json({error:'Read-only token.'},{status:403});",
    '  throw Error();',
    '};',
  ].join('\n'));
});

afterEach(() => rmSync(home, { recursive: true, force: true }));

it('pairs only on the selected origin, honours Retry-After and stores no credentials in profiles or output', () => {
  const result = invoke(['connect', work, '--no-browser', '--as', 'work', '--json']);
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({ origin: work, workspaceId: 'w', scope: 'read', profile: 'work', saved: true });
  expect(result.stderr).toContain(work + '/cli?code=TEST-1234');
  expect(read(metadata()) + result.stdout + result.stderr).not.toMatch(/private-device-key|sage_office/);
  expect(invoke(['status']).stdout).toContain('Notes on ' + work);
  expect(invoke(['revoke', 'work']).status).toBe(0);
  expect(read(join(home, 'requests'))).toContain(work + '/api/v1/cli/revoke');
  expect(JSON.parse(invoke(['profiles', '--json']).stdout)).toEqual([]);
});

it('keeps explicit and selected profiles isolated from partial environment credentials and ambiguous writes', () => {
  expect(invoke(['connect', work, '--as', 'work', '--token-stdin'], {}, 'sage_office\n').status).toBe(0);
  expect(invoke(['connect', personal, '--as', 'home', '--token-stdin'], {}, 'sage_personal\n').status).toBe(0);
  expect(invoke(['connect', personal, '--as', 'work', '--token-stdin'], {}, 'sage_personal').status).toBe(5);
  expect(invoke(['status'], { SAGE_URL: work }).status).toBe(2);
  expect(invoke(['status'], { SAGE_TOKEN: 'sage_personal' }).status).toBe(2);
  expect(invoke(['--profile', 'work', 'status'], { SAGE_URL: personal, SAGE_TOKEN: 'sage_personal' }).stdout).toContain(work);
  expect(invoke(['capture', 'note']).status).toBe(2);
  expect(invoke(['capture', 'note', '--profille', 'home']).status).toBe(2);
  expect(invoke(['capture', 'note', '--profile', 'work', '--profile', 'home']).status).toBe(2);
  expect(invoke(['call', 'create_page', '{}']).status).toBe(2);
  expect(invoke(['--profile', 'home', 'capture', 'note']).status).toBe(3);
  expect(invoke(['use', 'work']).status).toBe(0);
  expect(invoke(['status']).stdout).toContain(work);
  expect(invoke(['forget', 'work']).status).toBe(0);
  expect(invoke(['status']).status).toBe(5);
  expect(read(join(home, 'requests'))).not.toContain('/cli/revoke');
  writeFileSync(metadata(), read(metadata()).replace(personal, 'https://other.example.org'));
  expect(invoke(['--profile', 'home', 'status']).status).toBe(5);
  expect(read(join(home, 'requests'))).not.toContain('other.example.org');
});

it('supports scoped search and one-shot credentials without local storage', () => {
  const result = invoke(['search', 'Sage', '--within', '@Posts.Published=thisweek', '--offset', '2', '--limit', '5', '--json', '--token-stdin'],
    { SAGE_URL: work }, 'sage_office');
  expect(result.status, result.stderr).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ query: 'Sage', within_pages: '@Posts.Published=thisweek', offset: 2, limit: 5 });
  expect(JSON.parse(invoke(['tools', '--json'], { SAGE_URL: work, SAGE_TOKEN: 'sage_office' }).stdout)[0].name).toBe('search');
  expect(invoke(['connect', work, '--token-stdin', '--no-save'], {}, 'sage_office').status).toBe(0);
  expect(existsSync(metadata())).toBe(false);
  expect(read(join(home, 'requests'))).not.toContain('/cli/revoke');
});

it('rejects invalid hosts, credentials on argv, redirects, and noninteractive first-run prompts', () => {
  for (const origin of ['http://work.example.org', work + '/extra', work + '/..', work + '?', 'https://me@example.org', work + '#link'])
    expect(invoke(['connect', origin, '--token-stdin'], {}, 'sage_office').status).toBe(2);
  expect(invoke([]).status).toBe(2);
  const raw = invoke(['connect', work, '--token', 'sage_office']);
  expect(raw.status).toBe(2);
  expect(raw.stderr).not.toContain('sage_office');
  expect(existsSync(join(home, 'requests'))).toBe(false);
  const fail = invoke(['status', '--json'], { SAGE_URL: 'https://blocked.example.org', SAGE_TOKEN: 'sage_office' });
  expect(fail.status).toBe(4);
  expect(JSON.parse(fail.stderr).code).toBe(4);
  expect(invoke(['status'], { SAGE_URL: work, SAGE_TOKEN: 'sage_wrong' }).status).toBe(3);
});

it('handles refused and expired grants and revokes a fresh device token if the keychain fails', () => {
  for (const decision of ['denied', 'expired']) {
    const result = invoke(['connect', work, '--no-browser'], { DECISION: decision });
    expect(result.status).toBe(3);
    expect(result.stderr).toContain(decision);
  }
  expect(read(join(home, 'requests'))).not.toContain('/cli/revoke');
  const locked = invoke(['connect', work, '--no-browser'], { LOCKED: '1' });
  expect(locked.status).toBe(5);
  expect(locked.stderr).toContain('OS credential store');
  expect(read(join(home, 'requests'))).toContain(work + '/api/v1/cli/revoke');
  expect(existsSync(metadata())).toBe(false);
});
