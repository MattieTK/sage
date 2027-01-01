// Only the verified release's pinned cf binary may provision or deploy. Do not
// inherit a workspace token, build overrides or configuration from another site.
import { createSecret, queryBody } from './installer-secrets.mjs';
import { spawnSync } from 'node:child_process';
import { delimiter, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

// Keep only what an API error says about existence. Its text may include account details.
function isMissing(stderr) {
  try {
    const { kind, status, errors = [] } = JSON.parse(stderr.slice(stderr.lastIndexOf('{"error":'))).error;
    // 10000 is a sign-in or permission problem, which says nothing about whether the resource exists.
    return kind === 'api' && status >= 400 && status < 500 && ![401, 429].includes(status) && !errors.some(e => e.code === 10000);
  } catch { return false; }
}

export function cloudflare(cwd) {
  const env = {};
  for (const key of ['HOME', 'PATH', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'SystemRoot', 'TMPDIR', 'TEMP', 'TMP',
    'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_AUTH_USE_KEYRING', 'DBUS_SESSION_BUS_ADDRESS'])
    if (process.env[key]) env[key] = process.env[key];
  env.PATH = join(cwd, 'node_modules', '.bin') + delimiter + env.PATH;
  const cf = join(cwd, 'node_modules/cf/bin/cf');
  function run(args, { script = false, profile, interactive = false } = {}) {
    const result = spawnSync(process.execPath, [script ? join(cwd, 'scripts/instance.ts') : cf, ...args], {
      cwd, env: profile ? { ...env, SAGE_INSTANCE_FILE: profile } : env, encoding: 'utf8',
      stdio: interactive ? 'inherit' : 'pipe', maxBuffer: 16 * 1024 * 1024,
    });
    // cf and its build subprocesses may have included sensitive values in diagnostics.
    if (result.status !== 0) {
      const name = args.filter(s => !s.startsWith('-')).slice(0, script ? 1 : 2).join(' ');
      throw Object.assign(new Error(`Failed to run ${script ? 'Sage' : 'cf'} ${name}. Check your account, permissions and configuration. Run the same Sage command to retry.`),
        { missing: !interactive && isMissing(result.stderr) });
    }
    return result.stdout;
  }

  function query(...args) {
    const text = run(args);
    let response;
    try { response = JSON.parse(text); } catch { throw new Error('Expected JSON from cf ' + args[0]); }
    if (!response || response.success === false) throw Object.assign(new Error('Failed to read cf ' + args[0]), { missing: response === null });
    return response.result ?? response;
  }

  function list(...args) {
    const rows = [];
    for (let page = 1; page <= 200; page++) {
      const batch = query(...args, '--page', String(page), '--per-page', '50');
      if (!Array.isArray(batch)) throw new Error('Expected a list from cf ' + args[0]);
      rows.push(...batch);
      if (batch.length < 50) return rows;
    }
    throw new Error('Could not verify the complete resource inventory.');
  }

  return {
    login: () => run(['auth', 'login'], { interactive: true }),
    accounts: () => list('accounts', 'list'),
    select(id) { env.CLOUDFLARE_ACCOUNT_ID = id; },
    list, query,
    queryBody: (args, body) => queryBody(cwd, env, args, body),
    createSecret: (...args) => createSecret(cwd, env, ...args),
    migrate: profile => run(['migrate'], { script: true, profile }),
    dryRun: profile => run(['deploy', '--dry-run'], { script: true, profile }),
    deploy: (profile, secrets, tag) => run(['deploy', '--tag', tag, ...(secrets ? ['--secrets-file', secrets] : [])],
      { script: true, profile, interactive: true }),
  };
}

export async function checkHost(cf, site, account, existing) {
  if (site.host.endsWith('.workers.dev')) {
    if (site.host.split('.').length !== 4) throw new Error('Expected <worker>.<account>.workers.dev');
    // For the account-level workers.dev subdomain lookup, use only an
    // explicitly provided API token, never a credential from a local profile.
    const token = process.env.CLOUDFLARE_API_TOKEN;
    if (!token) throw new Error('To verify workers.dev ownership, set CLOUDFLARE_API_TOKEN for this account or choose a custom domain.');
    const response = await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + '/workers/subdomain', {
      headers: { Authorization: 'Bearer ' + token }, redirect: 'error', signal: AbortSignal.timeout(15000),
    });
    const subdomain = response.ok && (await response.json()).result?.subdomain;
    if (!subdomain || site.host !== site.worker + '.' + subdomain + '.workers.dev')
      throw new Error('Cannot verify this workers.dev hostname for the selected account.');
    return;
  }
  const zone = cf.list('zones', 'list', '--account-id', account)
    .filter(z => z.status === 'active' && (site.host === z.name || site.host.endsWith('.' + z.name)))
    .sort((a, b) => b.name.length - a.name.length)[0];
  if (!zone) throw new Error('No active Cloudflare zone for this hostname in the selected account.');
  if (!existing) {
    const records = cf.list('dns', 'records', 'list', '--zone', zone.id, '--name', site.host);
    if (records.some(r => ['A', 'AAAA', 'CNAME'].includes(r.type)))
      throw new Error('This hostname already has a DNS target. Choose an unused hostname.');
  }

}

export const storeAddress = account => 'https://dash.cloudflare.com/' + account + '/secrets-store';

// An account has one store. cf has no command to create it, so call the API with an explicitly
// provided token, never a credential from a local profile.
export async function ensureStore(cf, account) {
  const find = () => cf.list('secrets-store', 'stores', 'list')[0]?.id;
  let id = find();
  if (!id && process.env.CLOUDFLARE_API_TOKEN) {
    await fetch('https://api.cloudflare.com/client/v4/accounts/' + account + '/secrets_store/stores', {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + process.env.CLOUDFLARE_API_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'default_secrets_store' }),
    }).catch(() => { /* The response may be lost after the store was created. Check for it below. */ });
    // The list can take a moment to include a new store.
    for (let attempt = 0; attempt < 10 && !(id = find()); attempt++) await delay(1000);
  }
  if (!id) throw new Error('No Secrets Store found. Check the token’s Secrets Store permission, or open ' + storeAddress(account) + ' as an administrator, then resume sage setup.');
  return id;
}

export function accessFor(cf, host, { teamDomain, aud }) {
  const organization = cf.query('zero-trust', 'organization', 'get');
  if (teamDomain && organization.auth_domain !== teamDomain)
    throw new Error('The Access team domain does not match this account.');
  const apps = cf.list('zero-trust', 'access', 'applications', 'list')
    .filter(a => (!aud || a.aud === aud) && a.domain === host && a.type === 'self_hosted');
  if (apps.length !== 1)
    throw new Error('Set up a self-hosted Access application for this exact host and check its audience.');
  return { teamDomain: organization.auth_domain, aud: apps[0].aud };
}

export function checkWorker(cf, site, expected, pendingTag) {
  const workers = cf.list('workers', 'list');
  if (workers.some(w => typeof w.name !== 'string' || !w.id)) throw new Error('Cannot identify Workers.');
  if (workers.some(w => w.name !== site.worker && w.references?.domains?.some(d => d.hostname === site.host)))
    throw new Error('This hostname belongs to another Worker.');
  const worker = workers.find(w => w.name === site.worker);
  if (!worker) {
    if (expected) throw new Error('The original Worker was removed. Stop and check your recovery inventory.');
    return;
  }
  if (!expected && !pendingTag) throw new Error('Worker already exists. Check the original operator directory and deployment history. Sage will not adopt or replace this Worker.');
  if (expected && worker.id !== expected.id) throw new Error('Worker identity changed. Check your recovery inventory.');
  if (!site.host.endsWith('.workers.dev') && Array.isArray(worker.references?.domains) &&
      !worker.references.domains.some(d => d.hostname === site.host))
    throw new Error('Worker hostname changed or is still propagating. Verify the custom domain and retry.');
  const result = cf.query('workers', 'deployments', 'list', '--worker', site.worker);
  const current = (result.deployments ?? result)[0];
  const changed = expected?.deployment !== current?.id;
  if (changed && pendingTag && current?.versions?.length === 1 && current.versions[0].percentage === 100) {
    const version = cf.query('workers', 'versions', 'get', current.versions[0].version_id, '--worker-id', worker.id);
    if (version.annotations?.['workers/tag'] !== pendingTag)
      throw new Error('Deployment tag does not match the interrupted release. Check deployment history.');
  } else if (!current?.id || changed) {
    throw new Error('Deployment changed outside this installation. Check Workers Builds and deployment history.');
  }
  const secrets = cf.query('workers', 'secrets', 'list', '--worker', site.worker);
  for (const name of requiredSecrets(site))
    if (!secrets.some(s => s.name === name)) throw new Error('Missing Worker secret ' + name);
  return { id: worker.id, deployment: current.id };
}

export function requiredSecrets(site) {
  return ['BETTER_AUTH_SECRET', ...(site.deployment === 'public' ? ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET'] : [])];
}

export function checkKey(cf, site, previous) {
  const key = site.contentKey;
  const secret = cf.list('secrets-store', 'secrets', 'list', '--store-id', key.storeId, '--scopes', 'workers')
    .find(entry => entry.name === key.secretName && entry.status === 'active');
  if (!secret?.id || (previous && secret.id !== previous))
    throw new Error('The original active Workers-scoped content secret was not found. Check the store and key backup. Never replace an existing key.');
  return secret.id;
}

export const resources = [
  { key: 'd1', list: ['d1', 'list'], id: 'uuid', name: 'name', create: ['d1', 'create', '--name'] },
  { key: 'kv', list: ['kv', 'namespaces', 'list'], id: 'id', name: 'title', create: ['kv', 'namespaces', 'create', '--title'] },
];

export function findResource(cf, resource, site) {
  const d1 = resource.key === 'd1';
  const name = d1 ? site.db.name : site.worker + '-oauth';
  const rows = cf.list(...resource.list);
  const entry = rows.find(item => item[resource.name] === name);
  const id = entry?.[resource.id];
  const expected = d1 ? site.db.id : site.kv;
  if (expected && expected !== id) throw new Error('Missing or changed resource ' + name + '. Check the account and recovery inventory.');
  if (entry && !id) throw new Error('Could not identify resource ' + name);
  return { name, id, expected };
}
