// Secret values belong in the recovery backup, the secret service and the
// private pipe to cf. Only identifiers and fingerprints reach installer.json.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

export function queryBody(cwd, env, args, body) {
  try {
    const result = spawnSync(process.execPath, [fileURLToPath(new URL('./secret-bridge.mjs', import.meta.url))], {
      cwd, env, input: JSON.stringify({ args, body }), encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'],
    });
    if (result.status !== 0) throw Error();
    const data = JSON.parse(result.stdout);
    if (!data || data.success === false) throw Error();
    return data.result ?? data;
  } catch {
    throw new Error('Cloudflare could not confirm the ' + args[0] + ' request. Check permissions and resume sage setup.');
  }
}

export function createSecret(cwd, env, storeId, name, value, comment) {
  const response = queryBody(cwd, env, ['secrets-store', 'secrets', 'create', storeId],
    [{ name, value, scopes: ['workers'], comment }]);
  const [entry] = [response].flat();
  if (!entry?.id || entry.name !== name) throw new Error('Could not confirm the new secret. Resume sage setup.');
  return entry.id;
}

const service = 'Sage installation recovery';
const hash = value => createHash('sha256').update(value).digest('hex');
const comment = record => 'Sage installation ' + record.id;

function fileStorage(path, cwd) {
  if (process.platform === 'win32') throw new Error('Use the OS credential store on Windows. Recovery files require POSIX permissions.');
  const root = realpathSync(dirname(path));
  const info = lstatSync(root);
  if (info.uid !== process.getuid() || (info.mode & 0o022))
    throw new Error('Choose a recovery directory owned by you with no other writers.');
  for (let dir = root;; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git')) || dir === realpathSync(cwd))
      throw new Error('Keep the recovery file outside repositories and build directories.');
    if (dirname(dir) === dir) break;
  }
  return {
    read() {
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (!stat) return null;
      if (!stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid() || (stat.mode & 0o077))
        throw new Error('Recovery needs a private regular file you own (chmod 600).');
      return readFileSync(path, 'utf8');
    },
    write(value) { writeFileSync(path, value, { flag: 'wx', mode: 0o600, flush: true }); },
  };
}

async function keyringStorage(name) {
  const { Entry } = await import('@napi-rs/keyring');
  const entry = new Entry(service, name, { linux: { store: 'secret-service' } });
  return { read: () => entry.getPassword(), write: value => entry.setPassword(value) };
}

// Checkpoint the backup identity before creating it. A retry can find the same
// key even if setup stopped between writing the backup and verifying it.
async function backup(state, cwd, persist, { recoveryFile, generateAuth }) {
  const { site, account } = state;
  const key = site.contentKey;
  if (!state.recovery) {
    if (key.sha256 || state.keyId) throw new Error('Refusing to replace a content key. Restore your original recovery record.');
    state.recovery = { id: randomUUID(), generateAuth };
    persist();
  }
  const record = state.recovery;
  if (record.generateAuth !== generateAuth || (generateAuth && site.deployment !== 'private'))
    throw new Error('Use the original Worker secrets option when resuming setup.');
  if (recoveryFile && resolve(recoveryFile) !== record.file) {
    if (record.digest || key.sha256 || state.keyId) throw new Error('Resume with the original recovery location.');
    record.file = resolve(recoveryFile);
    persist();
  }
  const target = { id: record.id, account, host: site.host, worker: site.worker, deployment: site.deployment,
    storeId: key.storeId, secretName: key.secretName };
  const name = site.host + ' ' + record.id;
  let raw;
  try {
    const storage = record.file ? fileStorage(record.file, cwd) : await keyringStorage(name);
    raw = storage.read();
    if (raw === null && !record.digest && !key.sha256 && !state.keyId) {
      const generated = JSON.stringify({ ...target, contentKey: randomBytes(32).toString('hex'),
        ...(generateAuth ? { BETTER_AUTH_SECRET: randomBytes(48).toString('base64') } : {}) });
      storage.write(generated);
      raw = storage.read();
      if (raw !== generated) throw Error('Failed to read back the recovery backup.');
    }
  } catch (error) {
    if (record.file) throw error;
    throw new Error('Unlock your OS credential store and resume sage setup.' +
      (record.digest ? '' : ' Or resume with --recovery-file PATH for a new private plaintext backup.'));
  }
  let data;
  try { data = JSON.parse(raw); } catch { /* Never include malformed backup contents in diagnostics. */ }
  if (!data || Object.entries(target).some(([field, value]) => data[field] !== value) ||
      !/^[a-f0-9]{64}$/.test(data.contentKey) ||
      (generateAuth && !/^[A-Za-z0-9+/]{64}$/.test(data.BETTER_AUTH_SECRET)) ||
      (record.digest && record.digest !== hash(raw)))
    throw new Error('Recovery backup missing, changed or for a different installation. Restore the original backup.');
  const fingerprint = hash(Buffer.from(data.contentKey, 'hex'));
  if (key.sha256 && key.sha256 !== fingerprint) throw new Error('The recovery key fingerprint changed. Stop and check your backup.');
  key.sha256 = fingerprint;
  record.digest = hash(raw);
  persist();
  process.stderr.write('Verified recovery backup in ' + (record.file || service + ' · ' + name) + '. Keep a separate secure copy.\n');
  return data;
}

// The unique comment identifies an interrupted create even if cf failed before
// returning an ID. Never update an existing secret or recreate a missing key.
export function inspectSecret(cf, site, record) {
  const { storeId, secretName } = site.contentKey;
  const matches = cf.list('secrets-store', 'secrets', 'list', '--store-id', storeId)
    .filter(item => item.name === secretName);
  if (!matches.length) return;
  const [entry] = matches;
  if (!record?.digest || !record.requested || !entry.id || matches.length !== 1 ||
      entry.comment !== comment(record) || (entry.scopes && !entry.scopes.includes('workers')))
    throw new Error('Content secret name already taken. Check the store and never replace an existing key.');
  return entry;
}

export async function ensureSecrets(cf, state, cwd, persist, options) {
  const { site } = state;
  const key = site.contentKey;
  let entry = inspectSecret(cf, site, state.recovery);
  const data = await backup(state, cwd, persist, options);
  const record = state.recovery;
  if (!entry && !state.keyId) {
    record.requested = true;
    persist();
    state.keyId = cf.createSecret(key.storeId, key.secretName, data.contentKey, comment(record));
    persist();
  }
  for (let attempt = 0; attempt < 6; attempt++) {
    if (!entry || entry.status !== 'active') entry = inspectSecret(cf, site, record);
    if (entry && state.keyId && entry.id !== state.keyId)
      throw new Error('Content secret identity changed. Stop and check the store.');
    if (entry?.status === 'active') break;
    if (attempt < 5) await delay(1000);
  }
  if (entry?.status !== 'active') throw new Error('Content secret is missing or still pending. Check the store and resume sage setup.');
  state.keyId = entry.id;
  persist();
  if (!record.generateAuth) return;
  // The outer installer disposes of this private build directory in finally.
  const path = join(cwd, 'worker-' + randomUUID() + '.json');
  writeFileSync(path, JSON.stringify({ BETTER_AUTH_SECRET: data.BETTER_AUTH_SECRET }), { mode: 0o600, flag: 'wx' });
  return path;
}
