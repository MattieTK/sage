import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

export interface Instance {
  worker: string;
  host: string;
  deployment: 'public' | 'private';
  db: { name: string; id: string };
  kv: string;
  contentKey: { storeId: string; secretName: string; sha256: string };
  access?: { teamDomain: string; aud: string };
  analytics?: string;
  workersAI?: boolean;
  admins?: string[];
  // Installed sites must retain their original storage identity and callback origins.
  compatibility?: { namespace: string; tokenPrefix: string } & (
    | { legacyHost: string; legacyAudience: string; privateAliases: Record<string, string>; preview: string }
    | { publicAlias: string; previousPublic: string }
  );
}

export const filename = 'sage.instance.json';

// Preserve the operator's domain reservations without putting private URLs in the
// installer or examples. These fingerprints prevent accidental reuse, not discovery.
const reservedPrivateHosts = new Set([
  'fc6dde71ad57f85feaf169b11d4251ee2b3130bece74664e4c55a09a32f23019',
  '99937cefd043f76681991b283912d104ec3e550b96dcf5e8aff70e083fdc1e7a',
]);

export function validate(site: Instance): Instance {
  const id = /^[a-f0-9]{32}$/i;
  const dns = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
  const name = /^[a-zA-Z0-9_-]+$/;
  const errors: string[] = [];
  // A misspelled feature flag can change who pays for inference. Keep credentials out
  // of binding options, and never print unrecognised values from a deployment config.
  const fields = (group: string, value: unknown, allowed: string[]) => {
    if (value && typeof value === 'object' && Object.keys(value).some(key => !allowed.includes(key)))
      errors.push('unexpected field in ' + group);
  };
  fields('instance', site, ['worker', 'host', 'deployment', 'db', 'kv', 'contentKey', 'access', 'analytics', 'workersAI', 'admins', 'compatibility']);
  fields('db', site?.db, ['name', 'id']);
  fields('contentKey', site?.contentKey, ['storeId', 'secretName', 'sha256']);
  fields('access', site?.access, ['teamDomain', 'aud']);
  const check = (field: string, value: unknown, pattern: RegExp) => {
    if (typeof value !== 'string' || !pattern.test(value)) errors.push(field);
  };
  check('worker', site?.worker, /^[a-z][a-z0-9-]{0,62}$/);
  check('host (hostname only)', site?.host, dns);
  check('deployment', site?.deployment, /^(private|public)$/);
  check('db.name', site?.db?.name, name);
  check('db.id', site?.db?.id, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
  check('kv', site?.kv, id);
  check('contentKey.storeId', site?.contentKey?.storeId, id);
  check('contentKey.secretName', site?.contentKey?.secretName, name);
  check('contentKey.sha256', site?.contentKey?.sha256, /^[a-f0-9]{64}$/);
  if (site?.deployment === 'private') {
    check('access.teamDomain', site.access?.teamDomain, /^[a-z0-9-]+\.cloudflareaccess\.com$/);
    check('access.aud', site.access?.aud, /^[a-f0-9]{64}$/i);
    if (String(site.host).endsWith('.workers.dev')) errors.push('private Access requires a custom hostname');
  } else if (site?.access !== undefined) errors.push('remove access for a public installation');
  if (String(site?.host).endsWith('.workers.dev') && !String(site?.host).startsWith(site.worker + '.'))
    errors.push('workers.dev hostname must start with the Worker name');
  if (site?.analytics !== undefined) check('analytics', site.analytics, name);
  if (site?.workersAI !== undefined && typeof site.workersAI !== 'boolean') errors.push('workersAI');
  if (site?.admins !== undefined && (!Array.isArray(site.admins) || site.admins.some(v => typeof v !== 'string' || !/^u_[a-zA-Z0-9_-]+$/.test(v))))
    errors.push('admins (array of Sage account IDs)');
  const compat = site?.compatibility;
  if (compat !== undefined) {
    const common = ['namespace', 'tokenPrefix'];
    check('compatibility.namespace', compat?.namespace, /^[a-z][a-z0-9]{1,30}$/);
    check('compatibility.tokenPrefix', compat?.tokenPrefix, /^[a-z]+_$/);
    if (site.worker !== compat?.namespace + (site.deployment === 'public' ? '-public' : ''))
      errors.push('compatibility namespace must match the original Worker');
    if (site.deployment === 'private' && compat && typeof compat === 'object' && 'legacyHost' in compat) {
      fields('compatibility', compat, [...common, 'legacyHost', 'legacyAudience', 'privateAliases', 'preview']);
      check('legacyHost', compat.legacyHost, dns);
      check('legacyAudience', compat.legacyAudience, /^[a-f0-9]{64}$/i);
      check('preview', compat.preview, dns);
      if (!compat.privateAliases || typeof compat.privateAliases !== 'object' || Array.isArray(compat.privateAliases))
        errors.push('privateAliases');
      for (const [origin, audience] of Object.entries(compat.privateAliases ?? {})) {
        if (!origin.startsWith('https://') || !dns.test(origin.slice(8))) errors.push('private alias origin');
        check('private alias audience', audience, /^[a-f0-9]{64}$/i);
      }
    } else if (site.deployment === 'public' && compat && typeof compat === 'object' && 'publicAlias' in compat) {
      fields('compatibility', compat, [...common, 'publicAlias', 'previousPublic']);
      check('publicAlias', compat.publicAlias, dns);
      check('previousPublic', compat.previousPublic, dns);
    } else errors.push('compatibility origins for this deployment');
  }
  // The hosted public and private domain sets must stay disjoint even locally.
  // Compatibility aliases are also domains claimed by a production deployment.
  const hosts = [site?.host];
  if (compat && typeof compat === 'object') {
    if ('legacyHost' in compat) {
      hosts.push(compat.legacyHost, compat.preview, ...Object.keys(compat.privateAliases ?? {}).map(origin => origin.slice(8)));
    } else if ('publicAlias' in compat) hosts.push(compat.publicAlias, compat.previousPublic);
  }
  if (new Set(hosts).size !== hosts.length) errors.push('duplicate hostname');
  for (const domain of hosts) {
    const owner = ['sage.tk.gg', 'app.sage.tk.gg'].includes(domain) ? 'public'
      : typeof domain === 'string' && reservedPrivateHosts.has(createHash('sha256').update(domain).digest('hex')) ? 'private' : undefined;
    if (owner && (!compat || site.deployment !== owner))
      errors.push('existing hosted sites require their original compatibility settings');
  }
  if (errors.length) throw new Error('Check ' + filename + ' fields — ' + errors.join(', '));
  return site;
}

// Local D1 and cf dev must agree on an ID even before setup.
export const localDb = { name: 'sage-local', id: '00000000-0000-4000-8000-000000000001' };

export function buildFlag(site: Instance | undefined, name: string) {
  const previous = site?.compatibility?.namespace;
  return process.env['SAGE_' + name] ?? (previous ? process.env[previous.toUpperCase() + '_' + name] : undefined);
}

// Pin the identity separately from the editable profile. Keep object order
// irrelevant. Changes to admins and Workers AI don't move storage or domains.
export function instanceFingerprint(site: Instance): string {
  const { admins, workersAI, ...identity } = site;
  const canonical = JSON.stringify(identity, (_, value) =>
    value && typeof value === 'object' && !Array.isArray(value)
      ? Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]))
      : value);
  return createHash('sha256').update(canonical).digest('hex');
}

function adminAddress(raw: string, setting: string) {
  const email = raw.trim().toLowerCase();
  if (email.length > 254 || email.indexOf('@') > 64 || email.startsWith('.') || email.includes('..') ||
      email.includes('.@') || !/^[a-z0-9.!#$%&'+/=?^_`{|}~-]+@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email))
    throw new Error(`${setting} must contain a single email address per entry.`);
  return email;
}

// The same as shared/admin-email.ts, which the Worker uses. Vite's dev server refuses to serve any file
// cloudflare.config.ts imports, so the config can't share a module with the app.
export const adminEmailHash = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

export function hostedAdminEmails(site: Instance | undefined): string[] {
  if (!site?.compatibility) return [];
  const emails = new Set<string>();
  const primary = process.env.SAGE_INSTANCE_ADMIN_EMAIL;
  if (primary !== undefined) emails.add(adminAddress(primary, 'SAGE_INSTANCE_ADMIN_EMAIL'));
  const additional = process.env.SAGE_PUBLIC_ADMIN_EMAILS;
  if (site.deployment === 'public' && additional !== undefined) {
    for (const entry of additional.split(',')) emails.add(adminAddress(entry, 'SAGE_PUBLIC_ADMIN_EMAILS'));
  }
  return [...emails];
}

// Called at both production entry points. Direct cf deploy evaluates the
// config, whereas a D1 migration can run before the config sees a build mode.
export function assertDeployment(site: Instance, preview: boolean) {
  const env = process.env;
  if (env.WRANGLER_CI_OVERRIDE_NAME && env.WRANGLER_CI_OVERRIDE_NAME !== site.worker)
    throw new Error('Workers Builds project does not match the configured Worker');
  // A local command can still write to the production Worker or D1. Require
  // the same independent target and storage pin as the CI release. The
  // profile-only instance:check command remains available for comparison.
  if (!inWorkersBuilds()) {
    if (site.compatibility && !preview && (!env.SAGE_INSTANCE_SHA256 || env.SAGE_DEPLOYMENT !== site.deployment))
      throw new Error('Hosted releases require SAGE_DEPLOYMENT and the reviewed SAGE_INSTANCE_SHA256. See docs/deployments.md.');
    return;
  }
  if (!site.compatibility) {
    if (env.SAGE_INSTANCE_ADMIN_EMAIL !== undefined || env.SAGE_PUBLIC_ADMIN_EMAILS !== undefined)
      throw new Error('Hosted Workers Builds require the original compatibility settings.');
    return;
  }
  if (preview) {
    if (site.deployment !== 'private') throw new Error('Only the private hosted Worker supports branch previews.');
    return;
  }
  if (env.WORKERS_CI_BRANCH !== 'main') throw new Error('Hosted production builds require the main branch.');
  if (env.SAGE_DEPLOYMENT !== site.deployment || !env.SAGE_INSTANCE_JSON || !env.SAGE_INSTANCE_SHA256)
    throw new Error('Hosted builds require SAGE_DEPLOYMENT, SAGE_INSTANCE_JSON and SAGE_INSTANCE_SHA256.');
}

export function inWorkersBuilds(): boolean {
  const env = process.env;
  return !!(env.WORKERS_CI || env.WORKERS_CI_BRANCH || env.WORKERS_CI_BUILD_UUID || env.WORKERS_CI_COMMIT_SHA);
}

export function readInstance(): Instance | undefined {
  const raw = process.env.SAGE_INSTANCE_JSON;
  const path = process.env.SAGE_INSTANCE_FILE;
  const sources = [raw !== undefined, path !== undefined, existsSync(filename)].filter(Boolean).length;
  if (!sources) {
    if (process.env.SAGE_INSTANCE_SHA256 !== undefined) throw new Error('Missing Sage instance configuration for the selected fingerprint.');
    return;
  }
  if (sources > 1) throw new Error('Choose exactly one of SAGE_INSTANCE_JSON, SAGE_INSTANCE_FILE or ' + filename);
  let site: Instance;
  try { site = JSON.parse(raw ?? readFileSync(path ?? filename, 'utf8')); }
  catch { throw new Error('Could not read the Sage instance JSON. See docs/setup.md.'); }
  validate(site);
  if (process.env.SAGE_INSTANCE_SHA256 !== undefined && process.env.SAGE_INSTANCE_SHA256 !== instanceFingerprint(site))
    throw new Error('SAGE_INSTANCE_SHA256 does not match this instance. Check the selected site and original deployment records.');
  if (process.env.SAGE_DEPLOYMENT !== undefined && process.env.SAGE_DEPLOYMENT !== site.deployment)
    throw new Error('SAGE_DEPLOYMENT does not match the selected instance.');
  return site;
}
