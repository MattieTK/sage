import { afterEach, beforeEach, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const script = resolve('scripts/instance.ts');
const database = '12345678-1234-1234-1234-123456789abc';
const namespace = 'a'.repeat(32);
const answers = ['public', 'notes', 'notes.example.org', '', 'b'.repeat(32), '', 'c'.repeat(64), 'create', ''].join('\n');
let cwd: string;
const run = (args: string[], input = '', env = {}) => spawnSync(process.execPath, [script, ...args], {
  cwd, input, encoding: 'utf8', env: { PATH: cwd, ...env },
});
beforeEach(() => {
  cwd = mkdtempSync(resolve(tmpdir(), 'sage-setup-'));
  // The test PATH contains only this stub. It cannot reach a real Cloudflare account.
  writeFileSync(resolve(cwd, 'cf'), `#!/bin/sh
echo "$@" >> calls
case "$1 $2" in
  "d1 create") echo '{"uuid":"${database}"}' ;;
  "kv namespaces") echo '{"id":"${namespace}"}' ;;
esac
`, { mode: 0o700 });
});
afterEach(() => rmSync(cwd, { recursive: true, force: true }));

it('creates resources only after confirmation and uses those same IDs for migration and deployment', () => {
  const setup = ['setup', '--provision'];
  expect(run(setup, answers.replace('create', 'no')).status).toBe(1);
  expect(existsSync(resolve(cwd, 'calls'))).toBe(false);
  expect(run(setup, answers).status).toBe(0);
  const config = JSON.parse(readFileSync(resolve(cwd, 'sage.instance.json'), 'utf8'));
  expect(config).toMatchObject({ deployment: 'public', worker: 'notes', db: { id: database }, kv: namespace });
  expect(config).not.toHaveProperty('access');
  expect(run(setup, answers).status).toBe(0);
  expect(run(['migrate']).status).toBe(0);
  expect(run(['deploy', '--dry-run']).status).toBe(0);
  expect(run(['deploy', '--mode', 'development']).status).toBe(1);
  expect(run(['deploy'], '', { SAGE_DEPLOYMENT: 'private' }).status).toBe(1);
  expect(readFileSync(resolve(cwd, 'calls'), 'utf8').trim().split('\n')).toEqual([
    'd1 create --name notes-auth', 'kv namespaces create --title notes-oauth',
    'd1 migrations apply ' + database, 'deploy --dry-run',
  ]);
});

it('fails closed for missing config, ambiguous targets and invalid inputs before invoking cf', () => {
  expect(run(['deploy']).status).toBe(1);
  expect(run(['migrate']).status).toBe(1);
  expect(run(['setup', '--provision'], answers.replace('notes.example.org', 'https://example.org')).status).toBe(1);
  expect(run(['deploy'], '', { SAGE_INSTANCE_JSON: '{' }).status).toBe(1);
  expect(existsSync(resolve(cwd, 'calls'))).toBe(false);
});

it('accepts existing private resources without creating anything or overwriting an installation', () => {
  const input = ['', 'notes', 'notes.example.org', '', database, namespace, 'b'.repeat(32), '', 'c'.repeat(64),
    'notes.cloudflareaccess.com', 'd'.repeat(64), ''].join('\n');
  expect(run(['setup'], input).status).toBe(0);
  const path = resolve(cwd, 'sage.instance.json');
  const config = readFileSync(path, 'utf8');
  expect(JSON.parse(config)).toMatchObject({
    deployment: 'private', access: { teamDomain: 'notes.cloudflareaccess.com' }, admins: [],
    db: { id: database }, kv: namespace, contentKey: { secretName: 'notes-content-v1' },
  });
  expect(run(['setup', '--provision'], answers).status).toBe(0);
  expect(readFileSync(path, 'utf8')).toBe(config);
  expect(run(['check']).status).toBe(0);
  expect(existsSync(resolve(cwd, 'calls'))).toBe(false);
});

it('selects an external file or build variable exclusively and checks the Workers Builds project', () => {
  const profile = JSON.stringify({
    deployment: 'public', worker: 'notes', host: 'notes.example.org', db: { name: 'notes-auth', id: database },
    kv: namespace, contentKey: { storeId: 'b'.repeat(32), secretName: 'notes-content-v1', sha256: 'c'.repeat(64) },
  });
  const path = resolve(cwd, 'operator.json');
  writeFileSync(path, profile);
  const file = { SAGE_INSTANCE_FILE: path };
  const json = { SAGE_INSTANCE_JSON: profile };
  expect(run(['setup'], '', file).status).toBe(0);
  expect(existsSync(resolve(cwd, 'sage.instance.json'))).toBe(false);
  expect(run(['check'], '', json).status).toBe(0);
  expect(run(['check'], '', { ...file, ...json }).status).toBe(1);
  expect(run(['deploy'], '', { ...file, WRANGLER_CI_OVERRIDE_NAME: 'other' }).status).toBe(1);
  expect(run(['deploy'], '', { ...json, SAGE_DEPLOYMENT: 'private' }).status).toBe(1);
  expect(existsSync(resolve(cwd, 'calls'))).toBe(false);
  expect(run(['deploy', '--dry-run'], '', { ...file, WRANGLER_CI_OVERRIDE_NAME: 'notes' }).status).toBe(0);
});

it('pins hosted storage and aliases across builds, dry runs and migrations', () => {
  const site = {
    deployment: 'private', worker: 'garden', host: 'private.example.org', db: { name: 'garden-auth', id: database },
    access: { teamDomain: 'garden.cloudflareaccess.com', aud: 'd'.repeat(64) },
    kv: namespace, contentKey: { storeId: 'b'.repeat(32), secretName: 'garden-content-v1', sha256: 'c'.repeat(64) },
    compatibility: {
      namespace: 'garden', tokenPrefix: 'gdn_', legacyAudience: 'e'.repeat(64),
      legacyHost: 'garden.example.org', preview: 'preview.example.org', privateAliases: {},
    },
  };
  const path = resolve(cwd, 'operator.json');
  writeFileSync(path, JSON.stringify(site));
  const file = { SAGE_INSTANCE_FILE: path };
  const fingerprint = run(['check'], '', file).stdout.match(/SAGE_INSTANCE_SHA256=([0-9a-f]{64})/)?.[1];
  expect(fingerprint).toBeTruthy();
  const build = {
    WORKERS_CI: '1', WORKERS_CI_BRANCH: 'main', WRANGLER_CI_OVERRIDE_NAME: 'garden',
    SAGE_INSTANCE_JSON: JSON.stringify(site), SAGE_INSTANCE_SHA256: fingerprint, SAGE_DEPLOYMENT: site.deployment,
  };
  for (const command of [['deploy', '--dry-run'], ['migrate']]) {
    for (const partial of [{}, { SAGE_DEPLOYMENT: 'private' }, { SAGE_INSTANCE_SHA256: fingerprint }])
      expect(run(command, '', { ...file, ...partial }).stderr).toContain('SAGE_INSTANCE_SHA256');
    for (const override of [
      { WORKERS_CI_BRANCH: 'preview' }, { WORKERS_CI_BRANCH: undefined }, { WRANGLER_CI_OVERRIDE_NAME: 'other' },
      { SAGE_INSTANCE_SHA256: undefined }, { SAGE_DEPLOYMENT: undefined }, { SAGE_DEPLOYMENT: 'public' },
      { SAGE_INSTANCE_JSON: undefined, ...file },
    ]) expect(run(command, '', { ...build, ...override }).status).toBe(1);
  }
  for (const change of [
    { db: { ...site.db, id: '99999999-8888-7777-6666-555555555555' } }, { kv: '0'.repeat(32) },
    { contentKey: { ...site.contentKey, secretName: 'other' } }, { host: 'alternate.example.org' },
    { compatibility: { ...site.compatibility, tokenPrefix: 'other_' } },
    { compatibility: { ...site.compatibility, legacyHost: 'swapped.example.org' } },
    { access: { ...site.access, aud: '1'.repeat(64) } },
    { compatibility: undefined, host: 'example.org' },
  ]) {
    const env = { ...build, SAGE_INSTANCE_JSON: JSON.stringify({ ...site, ...change }) };
    expect(run(['migrate'], '', env).stderr).toContain('SAGE_INSTANCE_SHA256');
  }
  expect(existsSync(resolve(cwd, 'calls'))).toBe(false);
  const edited = { ...Object.fromEntries(Object.entries(site).reverse()), admins: ['u_owner'], workersAI: false };
  expect(run(['deploy', '--dry-run'], '', { ...build, SAGE_INSTANCE_JSON: JSON.stringify(edited) }).status).toBe(0);
  expect(run(['migrate'], '', build).status).toBe(0);
  expect(run(['deploy', '--dry-run'], '', { ...file, SAGE_DEPLOYMENT: 'private', SAGE_INSTANCE_SHA256: fingerprint }).status).toBe(0);
  expect(run(['check'], '', { ...file, SAGE_INSTANCE_SHA256: fingerprint }).status).toBe(0);
  expect(readFileSync(resolve(cwd, 'calls'), 'utf8').trim().split('\n')).toEqual([
    'deploy --dry-run', 'd1 migrations apply ' + database, 'deploy --dry-run',
  ]);
}, 15000);
