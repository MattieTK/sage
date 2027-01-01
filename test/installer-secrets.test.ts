import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const cli = (name: string) => import('../cli/' + name + '.mjs');
const { createSecret, ensureSecrets, inspectSecret, queryBody } = await cli('installer-secrets');
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'sage-secrets-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fixture() {
  const cwd = join(dir, 'app');
  mkdirSync(cwd);
  const recoveryFile = join(dir, 'backup.json');
  const options = { recoveryFile, generateAuth: true };
  const site = { worker: 'notes', host: 'notes.example.org', deployment: 'private',
    contentKey: { storeId: 'a'.repeat(32), secretName: 'notes-content-v1', sha256: '' } };
  const state = { account: 'c'.repeat(32), site, recovery: undefined, keyId: undefined };
  let entries: {name: string; comment: string; id: string; status: string}[] = [];
  const checkpoints: string[] = [];
  const persist = () => checkpoints.push(JSON.stringify(state));
  const cf = {
    list: () => entries,
    createSecret: vi.fn((_store: string, name: string, _value: string, comment: string) => {
      entries = [{ name, comment, id: 'secret-id', status: 'active' }];
      return 'secret-id';
    }),
  };
  const run = () => ensureSecrets(cf, state, cwd, persist, options);
  return { options, state, site, checkpoints, cf, run, cwd, recoveryFile };
}

it('backs up two independent credentials before upload, only passes auth to deploy and checkpoints no raw secrets', async () => {
  const { state, site, checkpoints, cf, run, recoveryFile } = fixture();
  const deployed = await run();
  const recovery = JSON.parse(readFileSync(recoveryFile, 'utf8'));
  expect(recovery.contentKey).toMatch(/^[a-f0-9]{64}$/);
  expect(site.contentKey.sha256).toBe(createHash('sha256').update(Buffer.from(recovery.contentKey, 'hex')).digest('hex'));
  expect(cf.createSecret).toHaveBeenCalledWith(site.contentKey.storeId, site.contentKey.secretName, recovery.contentKey, expect.stringContaining(recovery.id));
  expect(state.keyId).toBe('secret-id');
  expect(recovery.BETTER_AUTH_SECRET).toHaveLength(64);
  expect(JSON.parse(readFileSync(deployed, 'utf8'))).toEqual({ BETTER_AUTH_SECRET: recovery.BETTER_AUTH_SECRET });
  for (const key of [recovery.contentKey, recovery.BETTER_AUTH_SECRET]) expect(checkpoints.join('')).not.toContain(key);
  expect(readFileSync(await run(), 'utf8')).toBe(readFileSync(deployed, 'utf8'));
  expect(cf.createSecret).toHaveBeenCalledTimes(1);
});

it('recovers a lost upload response by unique comment and refuses a secret with a different ID', async () => {
  const { state, options, cf, run, recoveryFile } = fixture();
  options.generateAuth = false;
  const created = cf.createSecret.getMockImplementation()!;
  cf.createSecret.mockImplementationOnce((...args) => { created(...args); throw new Error('Disconnected'); });
  await expect(run()).rejects.toThrow(/Disconnected/);
  expect(state.keyId).toBeUndefined();
  expect(JSON.parse(readFileSync(recoveryFile, 'utf8'))).not.toHaveProperty('BETTER_AUTH_SECRET');
  expect(await run()).toBeUndefined();
  expect(state.keyId).toBe('secret-id');
  cf.list()[0].id = 'other';
  await expect(run()).rejects.toThrow(/identity changed/);
  expect(cf.createSecret).toHaveBeenCalledTimes(1);
});

it('refuses an unrelated existing secret before generating credentials', async () => {
  const { state, site, cf, run, recoveryFile } = fixture();
  cf.list().push({ name: site.contentKey.secretName, comment: 'unrelated', id: 'other', status: 'active' });
  expect(() => inspectSecret(cf, site, state.recovery)).toThrow(/already taken/);
  await expect(run()).rejects.toThrow(/already taken/);
  expect(existsSync(recoveryFile)).toBe(false);
  expect(cf.createSecret).not.toHaveBeenCalled();
});

it('never replaces a missing or edited backup and rejects a changed hostname', async () => {
  const { site, run, recoveryFile, cf } = fixture();
  await run();
  const saved = JSON.parse(readFileSync(recoveryFile, 'utf8'));
  site.host = 'other.example.org';
  await expect(run()).rejects.toThrow(/different installation/);
  site.host = saved.host;
  writeFileSync(recoveryFile, JSON.stringify({ ...saved, BETTER_AUTH_SECRET: 'X'.repeat(64) }));
  await expect(run()).rejects.toThrow(/changed/);
  rmSync(recoveryFile);
  await expect(run()).rejects.toThrow(/missing/);
  expect(existsSync(recoveryFile)).toBe(false);
  expect(cf.createSecret).toHaveBeenCalledTimes(1);
});

it('refuses unsafe or pre-existing backup files without clobbering or logging their contents', async () => {
  const { recoveryFile, run, cf } = fixture();
  const other = join(dir, 'other');
  writeFileSync(other, 'private-marker');
  symlinkSync(other, recoveryFile);
  await expect(run()).rejects.toThrow(/private regular file/);
  rmSync(recoveryFile);
  writeFileSync(recoveryFile, 'private-marker');
  chmodSync(recoveryFile, 0o644);
  await expect(run()).rejects.toThrow(/chmod 600/);
  chmodSync(recoveryFile, 0o600);
  await expect(run()).rejects.toThrow(/different installation/);
  expect(readFileSync(recoveryFile, 'utf8')).toBe('private-marker');
  expect(cf.createSecret).not.toHaveBeenCalled();
});

it('verifies keyring writes before upload and only switches to file storage on explicit request', () => {
  const provider = join(dir, 'node_modules/@napi-rs/keyring');
  mkdirSync(provider, { recursive: true });
  copyFileSync('cli/installer-secrets.mjs', join(dir, 'secrets.mjs'));
  writeFileSync(join(provider, 'package.json'), '{"type":"module","main":"index.js"}');
  writeFileSync(join(provider, 'index.js'), `
    const vault = new Map();
    export class Entry {
      constructor(service, id) { this.key = service + id; }
      getPassword() { return vault.get(this.key) ?? null; }
      setPassword(value) { vault.set(this.key, process.env.BROKEN ? 'broken' : value); }
    }
  `);
  const { state, cwd, recoveryFile } = fixture();
  const code = `
    import { ensureSecrets } from './secrets.mjs';
    import assert from 'node:assert/strict';
    const state = ${JSON.stringify(state)};
    const entries = [];
    const cf = { list: () => entries, createSecret: (_, name, key, comment) => {
      entries.push({ id: 'id', name, comment, status: 'active' });
      return 'id';
    } };
    const run = (recoveryFile) => ensureSecrets(cf, state, ${JSON.stringify(cwd)}, () => {}, { generateAuth: true, recoveryFile });
    if (process.env.BROKEN) {
      await assert.rejects(run(), /--recovery-file/);
      assert.equal(entries.length, 0);
      await run(${JSON.stringify(recoveryFile)});
    } else {
      await run();
      await run();
      await assert.rejects(run(${JSON.stringify(recoveryFile)}), /original recovery location/);
    }
    assert.equal(entries.length, 1);
  `;
  for (const BROKEN of ['', '1']) {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: dir, env: { HOME: dir, BROKEN }, encoding: 'utf8',
    });
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(recoveryFile)).toBe(!!BROKEN);
  }
});

it('keeps request bodies in stdin and discards cf failure diagnostics', () => {
  const dist = join(dir, 'node_modules/cf/dist');
  mkdirSync(dist, { recursive: true });
  writeFileSync(join(dist, 'index.mjs'), `
    import assert from 'node:assert/strict';
    export function runMain(args) {
      if (process.argv.join(' ').includes('private-marker')) throw Error('OS argv leak');
      assert.deepEqual(args.slice(0, -1), ['secrets-store', 'secrets', 'create', 'id', '--body']);
      const body = JSON.parse(args.at(-1));
      assert.deepEqual(body, [{ name: 'secret', value: 'private-marker', scopes: ['workers'], comment: 'comment' }]);
      console.log(JSON.stringify([{ name: body[0].name, id: 'key' }]));
    }
  `);
  expect(createSecret(dir, {}, 'id', 'secret', 'private-marker', 'comment')).toBe('key');
  writeFileSync(join(dist, 'index.mjs'), `
    export function runMain(args) {
      console.log(args.at(-1)); console.error(args.at(-1)); throw Error(args.at(-1));
    }
  `);
  expect(() => queryBody(dir, {}, ['secrets-store'], 'private-marker')).toThrow(/^Cloudflare could not confirm the secrets-store request\. Check permissions and resume sage setup\.$/);
});

it('passes Access and secret creation payloads through the locked cf parser in offline dry-run mode', () => {
  const env = { HOME: dir, PATH: process.env.PATH, CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32) };
  const store = 'b'.repeat(32);
  const access = { name: 'Sage test', type: 'self_hosted', domain: 'notes.example.org',
    policies: [{ name: 'Owner', decision: 'allow', include: [{ email: { email: 'owner@example.org' } }] }] };
  const secret = [{ name: 'test', scopes: ['workers'], value: 'synthetic', comment: 'installation marker' }];
  for (const [command, body, path] of [
    [['zero-trust', 'access', 'applications', 'create'], access, '/access/apps'],
    [['secrets-store', 'secrets', 'create', store], secret, '/secrets_store/stores/' + store + '/secrets'],
  ] as const) {
    const result = queryBody(process.cwd(), env, [...command, '--dry-run'], body);
    // cf redacts the value in its dry-run report. The bridge test above
    // checks the unmodified request before it reaches the parser.
    expect(JSON.stringify(result)).not.toContain('synthetic');
    expect(result).toMatchObject({ method: 'POST', url: 'https://api.cloudflare.com/client/v4/accounts/' +
      env.CLOUDFLARE_ACCOUNT_ID + path, body: body === secret ? [{ ...secret[0], value: '<redacted>' }] : body });
  }
});
