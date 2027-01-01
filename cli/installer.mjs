// Operator state stays separate from workspace profiles and from disposable builds.
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs, isDeepStrictEqual } from 'node:util';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';
import { accessFor, checkHost, checkKey, checkWorker, cloudflare, ensureStore, findResource, requiredSecrets, resources } from './installer-cf.mjs';
import { inspectAccess, ensureAccess } from './access.mjs';
import { inspectSecret, ensureSecrets } from './installer-secrets.mjs';
import { verifyInstall } from './verify-install.mjs';
import { newInstallation } from './installer-wizard.mjs';
import { prepareRelease, releaseDigest, releaseVersion } from './release.mjs';

const help = `sage setup [--plan] [--dir PATH] [--account ID]
  [--worker NAME] [--host HOSTNAME] [--public] [--workers-ai]
  [--owner EMAIL | --aud AUDIENCE] [--team-domain TEAM.cloudflareaccess.com]
  [--recovery-file NEW_PATH]
  [--store-id ID] [--secret-name NAME] [--fingerprint SHA256] [--secrets-file PATH]
sage doctor [--dir PATH]
sage upgrade [--plan] [--dir PATH]

Use a separate operator directory for each installation (default ~/.sage/instances/default).
Setup plans are offline. Doctor and upgrade plans check Cloudflare without changing resources.
Applying setup or upgrade requires interactive confirmation. Repeat setup to resume.
Private setup creates owner-only Access and backs up new keys in your OS keyring.
Use --recovery-file for a new private backup file. Use --aud to keep existing Access.
Use --fingerprint and --secrets-file with manually prepared keys.
Public setup requires GitHub credentials in --secrets-file. Run sage guide for details.`;

const message = text => process.stderr.write(text + '\n');
const read = file => {
  if (!lstatSync(file).isFile()) throw new Error('Expected a regular file at ' + file);
  return readFileSync(file, 'utf8');
};
function save(file, value) {
  const temp = file + '.' + randomUUID();
  writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(temp, file);
}
function readJson(file) {
  try { return JSON.parse(read(file)); }
  catch { throw new Error('Cannot read ' + file + '. Check your operator backup.'); }
}

async function prompt(label, fallback) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const cancel = new AbortController();
  rl.once('close', () => cancel.abort());
  rl.once('SIGINT', () => cancel.abort());
  try {
    const answer = await rl.question(label + (fallback ? ' [' + fallback + ']' : '') + ' ', { signal: cancel.signal });
    return answer.trim() || fallback;
  } finally { rl.close(); }
}

function report(data, json) {
  if (json) console.log(JSON.stringify(data));
  else for (const [name, value] of Object.entries(data)) {
    if (Array.isArray(value)) console.log(name.padEnd(20), value.join(', ') || 'None');
    else console.log(name.padEnd(20), clean(value ?? 'Choose during setup'));
  }
}

function plan(site, account, dir, version, state) {
  const privateSite = site.deployment === 'private';
  return {
    account, directory: dir, worker: site.worker, host: site.host, release: releaseVersion(), installed: version ?? 'New instance',
    signIn: privateSite ? 'Private · Cloudflare Access' : 'Public · GitHub registration open to everyone',
    database: site.db.name, oauth: site.worker + '-oauth', workersAI: site.workersAI === false ? 'Off' : 'On (billable)',
    analytics: site.analytics || 'Off', admins: site.admins ?? [],
    ...(state?.owner ? { owner: state.owner } : {}),
    ...(site.contentKey ? { store: site.contentKey.storeId || 'New Secrets Store', secret: site.contentKey.secretName } : {}),
    ...(!version && state?.generate ? { backup: state.generate.file || 'OS credential store' } : {}),
    required: [privateSite ? (state?.managedAccess ? 'Owner-only Access and token API exception' : 'Existing Cloudflare Access')
      : 'GitHub callback https://' + (site.host || '<host>') + '/api/auth/callback/github',
      state?.generate ? 'Generated content key' : 'Existing content key',
      ...(state?.generate?.auth ? ['Generated Better Auth secret'] : requiredSecrets(site))],
    billing: 'Cloudflare charges may apply for Workers, Durable Objects, D1, KV and Secrets Store',
  };
}

// Never echo or reserialize a Worker secrets file. Validate required keys and
// avoid passing a world-readable file or an accidental instance profile to cf.
function secretsPath(file, site) {
  if (!file) throw new Error('Provide a path to your backed-up Worker secrets file.');
  const path = resolve(file);
  if (process.platform !== 'win32' && (lstatSync(path).mode & 0o077)) throw new Error('Restrict the secrets file to your user (chmod 600).');
  let secrets;
  try {
    const body = read(path);
    secrets = body.trimStart().startsWith('{') ? JSON.parse(body) : Object.fromEntries(
      body.split(/\r?\n/).filter(line => line.trim() && !line.trim().startsWith('#')).map(line => {
        const [, name, value] = /^([A-Z_]+)=(.+)$/.exec(line.trim());
        return [name, value];
      }));
  } catch { throw new Error('Expected a Worker secrets JSON object or KEY=value file.'); }
  const required = requiredSecrets(site);
  if (!secrets || Object.keys(secrets).some(name => !required.includes(name)) ||
      required.some(name => typeof secrets[name] !== 'string' || !secrets[name].trim()) ||
      secrets.BETTER_AUTH_SECRET.length < 32)
    throw new Error('Supply only ' + required.join(', ') + '. Use at least 32 random characters for BETTER_AUTH_SECRET.');
  return path;
}

const emptyDb = '00000000-0000-0000-0000-000000000000';
const emptyKv = '0'.repeat(32);
function validatePending(validate, site) {
  if (site.compatibility || typeof site.db?.id !== 'string' || typeof site.kv !== 'string')
    throw new Error('This is not a CLI-managed installation.');
  validate({ ...site, db: { ...site.db, id: site.db.id || emptyDb }, kv: site.kv || emptyKv });
  if (site.db.id === emptyDb || site.kv === emptyKv || site.contentKey.sha256 === '0'.repeat(64))
    throw new Error('Replace placeholder settings before deploying.');
}

// Missing values may be deferred only during provisioning. The release validator
// still checks every user input before any change. Placeholders never reach cf.
function preflight(validate, site, state) {
  const partial = !state.worker && !state.upload && !site.db.id && !site.kv;
  if (state.managedAccess && (!state.owner || site.deployment !== 'private')) throw Error('Invalid Access setup state.');
  validatePending(validate, {
    ...site,
    ...(partial && state.managedAccess && !site.access ?
      { access: { teamDomain: 'pending.cloudflareaccess.com', aud: '0'.repeat(64) } } : {}),
    ...(partial && state.generate && !state.keyId && site.contentKey.sha256 === '' ?
      { contentKey: { ...site.contentKey, storeId: site.contentKey.storeId || 'f'.repeat(32), sha256: 'f'.repeat(64) } } : {}),
  });
}

function verifyAccess(cf, site, state) {
  if (site.deployment !== 'private') return [];
  if (!state.managedAccess) {
    accessFor(cf, site.host, site.access);
    return [];
  }
  const found = inspectAccess(cf, site.host, state.owner, state.managedAccess);
  if (site.access && (!isDeepStrictEqual(found.access, site.access) || found.create.length))
    throw Error('Managed Access changed. Check the original applications and policies.');
  return [...(found.teamDomain ? [] : ['Cloudflare One team']), ...found.create.map(host => 'Access ' + host)];
}

async function liveChecks(site) {
  try { return await verifyInstall(site); }
  catch (error) {
    throw Error('The deployment is recorded, but live checks failed. ' + error.message);
  }
}

async function accountFor(cf, requested, ask) {
  let accounts;
  try { accounts = cf.accounts(); }
  catch (err) {
    if (!ask || process.env.CLOUDFLARE_API_TOKEN || await ask('Cannot list accounts. Sign in with cf auth login? Type login') !== 'login') throw err;
    cf.login();
    accounts = cf.accounts();
  }
  let selected = requested;
  if (!selected && accounts.length === 1) selected = accounts[0].id;
  if (!selected && ask) {
    for (const a of accounts) message(a.id + '  ' + clean(a.name));
    selected = await ask('Cloudflare account ID');
  }
  const match = accounts.find(a => a.id === selected);
  if (!match || !/^[a-f0-9]{32}$/i.test(selected)) throw new Error('Cannot access the selected Cloudflare account.');
  cf.select(selected);
  return match;
}

const clean = text => String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
function migrations(cwd, previous) {
  const dir = join(cwd, 'migrations');
  const hashes = Object.fromEntries(readdirSync(dir).filter(name => name.endsWith('.sql')).sort()
    .map(name => [name, createHash('sha256').update(read(join(dir, name))).digest('hex')]));
  for (const [name, hash] of Object.entries(previous ?? {}))
    if (hashes[name] !== hash) throw new Error('A previously applied migration changed or disappeared. Check the release.');
  return hashes;
}

function checkVersion(state) {
  const version = releaseVersion();
  if (state.version === version && state.digest !== releaseDigest())
    throw new Error('This version has different release contents. Check the release.');
  if (!state.version) return;
  const [next, nextPre] = version.split(/-(.*)/);
  const [installed, installedPre] = state.version.split(/-(.*)/);
  const base = next.localeCompare(installed, 'en', { numeric: true });
  if (base < 0 || (!base && nextPre && (!installedPre || nextPre.localeCompare(installedPre, 'en', { numeric: true }) < 0)))
    throw new Error('Refusing to downgrade an existing installation. Use a current Sage CLI.');
}

async function install(command, options, dir, cwd, json, ask, open) {
  const file = join(dir, 'installer.json');
  const profile = join(dir, 'sage.instance.json');
  const setup = command === 'setup';
  const readonly = command === 'doctor' || options.plan;
  const saved = existsSync(file) ? readJson(file) : undefined;
  if (saved && (saved.schema !== 1 || !saved.site || !saved.account || !!saved.worker !== !!saved.version ||
      (saved.worker && (!saved.worker.id || !saved.worker.deployment || !saved.site.db?.id || !saved.site.kv))))
    throw new Error('Unrecognised installer state. Check the operator directory.');
  if (setup && saved?.version) throw new Error('Already installed. Use sage doctor or sage upgrade with this directory.');
  if (!setup && !saved) throw new Error('No CLI installation here. Check --dir or use sage setup.');
  if (command === 'upgrade' && !saved.version) throw new Error('Finish sage setup in this directory first.');
  if (saved && Object.keys(options).some(key => !['dir', 'plan', 'account', 'secrets-file', 'recovery-file'].includes(key)))
    throw new Error('A saved installation already selects the target. Resume with --dir only.');
  const envAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const account = saved?.account ?? options.account ?? envAccount;
  if ((options.account && options.account !== account) || (envAccount && envAccount !== account))
    throw new Error('Cloudflare account mismatch. Check --account, --dir and CLOUDFLARE_ACCOUNT_ID.');
  if (account !== undefined && !/^[a-f0-9]{32}$/i.test(account)) throw new Error('Expected a Cloudflare account ID.');
  if (!saved && existsSync(profile)) throw new Error('Found a separate installation. Use a fresh operator directory.');
  if (setup && options.plan) {
    const worker = options.worker ?? 'sage';
    const site = saved?.site ?? { worker, host: options.host, deployment: options.public ? 'public' : 'private',
      db: { name: worker + '-auth' }, workersAI: !!options['workers-ai'] };
    if (site.host?.endsWith('.workers.dev') && (site.deployment !== 'public' || !site.host.startsWith(site.worker + '.')))
      throw new Error('A workers.dev address requires public signup and must start with your Worker name.');
    const preview = saved ?? {
      owner: options.owner,
      managedAccess: !options.aud && !options['team-domain'],
      generate: !options.fingerprint && { auth: !options.public && !options['secrets-file'], file: options['recovery-file'] },
    };
    return report({ ...plan(site, account, dir, undefined, preview), mode: 'Offline plan · no changes' }, json);
  }
  if (saved) checkVersion(saved);
  message('Preparing the verified Sage ' + releaseVersion() + ' release. This may take a few minutes.');
  await prepareRelease(cwd);
  const { validate } = await import(pathToFileURL(join(cwd, 'config/instance.ts')).href);
  const cf = cloudflare(cwd);
  const operator = await accountFor(cf, account, readonly ? null : ask);
  const state = saved ?? await newInstallation(options, ask, cf, operator.id, open);
  let site = state.site;
  if (options['recovery-file']) {
    const path = resolve(options['recovery-file']);
    if (path === profile || path === file || path === join(dir, 'installer.lock'))
      throw Error('Keep the recovery file separate from installer state.');
    if (!state.generate || (state.recovery?.digest && path !== state.recovery.file))
      throw Error('Cannot change the selected recovery file.');
    state.generate.file = path;
  }
  if (state.generate?.auth && options['secrets-file']) throw Error('This installation uses a generated Better Auth secret.');
  preflight(validate, site, state);
  if (existsSync(profile)) {
    const configured = validate(readJson(profile));
    // Administrators and optional services can change. Everything identifying
    // the original storage, host, identity provider and vault must stay fixed.
    const immutable = ({ admins, analytics, workersAI, ...rest }) => rest;
    if (!isDeepStrictEqual(immutable(configured), immutable(site))) throw new Error('Instance identity changed. Restore the original profile.');
    site = configured;
  } else if (state.worker) throw new Error('Missing sage.instance.json. Restore the original profile.');
  const summary = { ...plan(site, state.account, dir, state.version, state), accountName: clean(operator.name) };
  const hashes = migrations(cwd, state.migrations);
  if (state.upload && (state.upload.digest !== releaseDigest() || !isDeepStrictEqual(state.site, site)))
    throw new Error('Resume the interrupted upload with the same CLI release and original profile.');
  message('Checking the Worker, domain, sign-in settings and storage on Cloudflare…');
  const active = checkWorker(cf, site, state.worker, state.upload?.tag);
  const recovered = active && active.deployment !== state.worker?.deployment;
  await checkHost(cf, site, state.account, active);
  const create = verifyAccess(cf, site, state);
  if (state.generate && !state.keyId && !active) {
    if (!site.contentKey.storeId) create.push('Secrets Store');
    if (!site.contentKey.storeId || !inspectSecret(cf, site, state.recovery)) create.push('Secret ' + site.contentKey.secretName);
  } else state.keyId = checkKey(cf, site, state.keyId);
  const pending = resources.map(resource => ({ resource, ...findResource(cf, resource, site) }));
  for (const { resource, name, id, expected } of pending) {
    if (id && !expected && state.pending !== resource.key)
      throw new Error('A resource named ' + name + ' already exists. Choose another name.');
  }
  create.push(...pending.filter(r => !r.id).map(r => r.name));
  if (!active) create.push('Worker ' + site.worker + ' at ' + site.host);
  const changes = site.db.id ? cf.query('d1', 'migrations', 'list', site.db.id).map(row => row.Name ?? row.name) : Object.keys(hashes);
  if (changes.some(name => !Object.hasOwn(hashes, name) || Object.hasOwn(state.migrations ?? {}, name)))
    throw new Error('Migration history changed. Verify the original D1 database before continuing.');
  if (readonly) {
    return report({ ...summary, mode: 'Read-only Cloudflare check', status: state.upload ? 'Check interrupted upload' : state.worker ? 'Installed' : 'Resume setup',
      create, migrations: changes, profile,
      ...(command === 'doctor' && active ? { checks: await liveChecks(site) } : {}) }, json);
  }

  const persist = () => save(file, state);
  async function complete(worker) {
    if (!worker || state.worker?.deployment === worker.deployment)
      throw new Error('Waiting for Cloudflare to show the new deployment. Repeat this command to verify it.');
    state.worker = worker;
    state.migrations = hashes;
    state.version = releaseVersion();
    state.digest = releaseDigest();
    delete state.upload;
    persist();
    message('Checking live sign-in and API protection…');
    for (const check of await liveChecks(site)) message('✓ ' + check);
    message(`Deployment verified. Back up ${dir} privately. Verify sign-in and the Access policy, then run sage connect https://${site.host}`);
    if (setup) return { origin: `https://${site.host}` };
  }
  // If the process stopped between upload and recording its result, only a
  // matching single-version deployment can finish it. Never redeploy blindly.
  if (recovered) return complete(active);
  report({ ...summary, create }, false);
  if (site.deployment === 'public') message('Public sign-up allows other people to use the account’s resources.');
  if (state.generate && setup) message('Keep a separate secure copy of your recovery credentials before storing important data.');
  const confirm = async text => {
    if (await ask('Type “' + text + '” to continue') !== text) throw new Error('Cancelled. Already completed steps are saved.');
  };
  let secrets;
  if (setup && !state.generate?.auth) {
    message('Use a backed-up private JSON or .env file containing ' + requiredSecrets(site).join(', '));
    secrets = secretsPath(options['secrets-file'] || await ask('Worker secrets file path'), site);
  }
  message('D1 migrations — ' + (changes.join(', ') || 'none pending'));
  await confirm(command + ' ' + site.worker);
  if (setup) {
    // The operator may have left the confirmation prompt open. Check again
    // before associating any policy or credential with this hostname.
    checkWorker(cf, site);
    await checkHost(cf, site, state.account);
  }
  state.site = site;
  persist();
  if (setup && !site.contentKey.storeId) {
    message('Creating the Secrets Store…');
    site.contentKey.storeId = await ensureStore(cf, state.account);
    persist();
  }
  if (setup && state.generate) {
    message('Verifying the recovery backup and provisioning the content secret…');
    const generated = await ensureSecrets(cf, state, cwd, persist, {
      recoveryFile: state.generate.file, generateAuth: state.generate.auth,
    });
    if (state.generate.auth) secrets = secretsPath(generated, site);
    state.keyId = checkKey(cf, site, state.keyId);
    persist();
  }
  if (setup && state.managedAccess && !site.access) {
    message('Configuring owner-only Access and Sage token authentication…');
    site.access = await ensureAccess(cf, site.host, state.owner, state.managedAccess, persist);
    persist();
  }
  validatePending(validate, site);
  for (const { resource, name, id: previous, expected } of pending) {
    if (expected) continue;
    message('Provisioning ' + name + '…');
    let id = previous;
    if (id) {
      message(`Creation of ${name} was interrupted. Check this resource in the dashboard before resuming.`);
      await confirm('recover ' + id);
    } else {
      state.pending = resource.key;
      persist();
      id = cf.query(...resource.create, name)[resource.id];
    }
    if (!id) throw new Error('Check ' + name + ' in Cloudflare and resume sage setup.');
    if (resource.key === 'd1') site.db.id = id;
    else site.kv = id;
    validatePending(validate, site);
    delete state.pending;
    persist();
  }
  validate(site);
  if (!existsSync(profile)) save(profile, site);
  // Pin the exact config used for both builds. A concurrent edit of the
  // operator copy can never retarget the migration or the final deployment.
  const pinned = join(cwd, 'operator.json');
  save(pinned, site);
  message('Building Sage and checking deployment bindings…');
  cf.dryRun(pinned);
  message(`Dry run passed for ${site.worker} at ${site.host}. D1 ${site.db.id} · KV ${site.kv} · content secret ${site.contentKey.secretName}`);
  message('Next, apply D1 migrations and deploy. Do not interrupt the upload.');
  await confirm('deploy ' + site.host);
  message('Rechecking the selected installation before applying migrations…');
  checkWorker(cf, site, state.worker);
  for (const resource of resources) findResource(cf, resource, site);
  checkKey(cf, site, state.keyId);
  await checkHost(cf, site, state.account, state.worker);
  verifyAccess(cf, site, state);
  if (!isDeepStrictEqual(readJson(profile), site)) throw new Error('Profile changed during setup. Review it and retry.');
  if (secrets) secretsPath(secrets, site);
  message('Applying D1 migrations and uploading Sage…');
  cf.migrate(pinned);
  state.upload = { digest: releaseDigest(), tag: 'sage-' + randomUUID().replaceAll('-', '').slice(0, 20) };
  persist();
  cf.deploy(pinned, secrets, state.upload.tag);
  return complete(checkWorker(cf, site, state.worker, state.upload.tag));
}

export async function runInstaller(command, args, { json = false, open, ask = process.stdin.isTTY && process.stderr.isTTY ? prompt : null } = {}) {
  if (!['setup', 'doctor', 'upgrade'].includes(command)) throw new Error('Unknown installer command');
  const string = { type: 'string' }, bool = { type: 'boolean' };
  const { values } = parseArgs({ args, options: {
    help: { type: 'boolean', short: 'h' }, dir: string, account: string,
    ...(command === 'doctor' ? {} : { plan: bool }),
    ...(command === 'setup' ? { worker: string, host: string, public: bool, 'workers-ai': bool, 'store-id': string,
      owner: string, 'recovery-file': string, 'secret-name': string, fingerprint: string, aud: string, 'team-domain': string, 'secrets-file': string } : {}),
  } });
  if (values.help) return console.log(help);
  if (Object.values(values).some(v => typeof v === 'string' && (!v.trim() || /[\u0000-\u001f\u007f-\u009f]/.test(v))))
    throw Error('Options require non-empty values without control characters.');
  if (values.worker !== undefined && !/^[a-z][a-z0-9-]{0,62}$/.test(values.worker)) throw new Error('Invalid Worker name.');
  if (values.host !== undefined && !/^[a-z0-9.-]+\.[a-z]{2,63}$/.test(values.host)) throw new Error('Supply a hostname without https:// or a path.');
  const dir = resolve(values.dir ?? join(homedir(), '.sage', 'instances', 'default'));
  const readonly = command === 'doctor' || values.plan;
  if (json && !readonly) throw new Error('Use --json with --plan or doctor. Deployment requires interactive confirmation.');
  if (values.fingerprint !== undefined && !/^[a-f0-9]{64}$/.test(values.fingerprint)) throw Error('Supply the SHA-256 fingerprint of the decoded content key.');
  if (values.fingerprint && values['recovery-file']) throw Error('A recovery file is for generated keys only.');
  if (values.owner && (values.aud || values['team-domain'])) throw Error('Choose either --owner or an existing Access application.');
  if (values.public && (values.aud || values['team-domain'] || values.owner)) throw new Error('Remove private Access options for public setup.');
  if (!readonly && !ask) throw new Error('Applying changes requires an interactive terminal. Use --plan first.');
  if (!readonly) mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (existsSync(dir) && !lstatSync(dir).isDirectory()) throw new Error('Select a real operator directory.');
  if (!readonly && process.platform !== 'win32' && (lstatSync(dir).mode & 0o022))
    throw new Error('Use an operator directory writable only by you.');
  const lock = join(dir, 'installer.lock');
  const cwd = mkdtempSync(join(tmpdir(), 'sage-release-'));
  let locked = false;
  try {
    if (!readonly) {
      try { writeFileSync(lock, String(process.pid), { flag: 'wx', mode: 0o600 }); locked = true; }
      catch { throw new Error('Check for an active installer. Remove ' + lock + ' only after confirming it stopped.'); }
    }
    return await install(command, values, dir, cwd, json, ask, open);
  } finally {
    if (locked) rmSync(lock, { force: true });
    rmSync(cwd, { recursive: true, force: true });
  }
}
