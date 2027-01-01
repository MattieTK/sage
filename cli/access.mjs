// Managed private installs own two exact Access applications. Sage authenticates
// the token API itself. Never edit, attach to or widen a pre-existing policy.
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';

const applications = ['zero-trust', 'access', 'applications'];
const organization = ['zero-trust', 'organization'];
const roles = ['owner', 'api'];
const domainFor = (host, role) => role === 'owner' ? host : host + '/api/v1';
const nameFor = (role, tag) => (role === 'owner' ? 'Sage private ' : 'Sage token API ') + tag;

function policyFor(role, email) {
  return role === 'owner'
    ? { name: 'Sage owner', decision: 'allow', include: [{ email: { email } }], precedence: 1 }
    : { name: 'Sage token authentication', decision: 'bypass', include: [{ everyone: {} }], precedence: 1 };
}

// Returns nothing only when Cloudflare says there is no team. Never offer to create one because a read failed.
export function findTeam(cf) {
  try { return cf.query(...organization, 'get').auth_domain; }
  catch (error) {
    if (error.missing) return;
    throw new Error('Cannot read the Cloudflare One team. Check your Zero Trust permissions and retry.');
  }
}

// Cloudflare gives a new team its own login as the first sign-in method.
async function ensureTeam(cf, record, persist) {
  const { name } = record.newTeam;
  let team = findTeam(cf);
  if (!team) {
    try { cf.queryBody([...organization, 'create'], name ? { name, auth_domain: name + '.cloudflareaccess.com' } : {}); }
    catch { /* The response may be lost after the team was created. Check for it below. */ }
    for (let attempt = 0; attempt < 5 && !(team = findTeam(cf)); attempt++) await delay(1000);
  }
  if (!team) {
    record.newTeam = {};
    persist();
    throw new Error('Cloudflare did not create the Cloudflare One team. ' +
      (name ? 'If the name is taken, resume sage setup to use a generated one. Otherwise check' : 'Check') +
      ' your Zero Trust permissions, or choose a team name and plan at https://one.dash.cloudflare.com/ and resume sage setup.');
  }
  delete record.newTeam;
  persist();
}

// Check secondary destinations too. An application with a different primary
// domain may cover the proposed origin via an alias, wildcard or path.
function destinations(app) {
  return [app.domain, ...(app.self_hosted_domains ?? []), ...(app.destinations ?? []).map(d => d.uri ?? d.hostname)]
    .filter(Boolean);
}

function covers(value, host) {
  const domain = value.toLowerCase().replace(/^https?:\/\//, '').split(/[/:]/)[0].replace(/\.$/, '');
  const labels = domain.split('.');
  const target = host.split('.');
  return labels.length === target.length && labels.every((label, i) => label.includes('*') || label === target[i]);
}

function verify(app, domain, role, email) {
  if (!app.id || !/^[a-f0-9]{64}$/i.test(app.aud) || app.type !== 'self_hosted' || app.domain !== domain ||
      destinations(app).some(d => d !== domain) ||
      app.destinations?.some(d => d.uri !== domain || d.overrides?.length) || app.options_preflight_bypass)
    throw new Error('Unexpected Access application or destinations. Check ' + domain + ' in Cloudflare One.');
  const expected = policyFor(role, email);
  const p = app.policies?.[0];
  if (app.policies?.length !== 1 || p?.decision !== expected.decision || !isDeepStrictEqual(p.include, expected.include) ||
      p.exclude?.length || p.require?.length || p.reusable || p.approval_required)
    throw new Error('Access policy changed. Check the owner and token API rules in Cloudflare One.');
}

function inventory(cf, host, email, record) {
  if (typeof host !== 'string' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) || host.endsWith('.workers.dev'))
    throw new Error('Private setup needs a custom hostname.');
  if (typeof email !== 'string' || !/^[^\s@*,;<>\p{C}]+@(?:[a-z0-9-]+\.)+[a-z0-9-]+$/iu.test(email) || email.length > 254)
    throw new Error('Enter a single owner email address for Cloudflare Access.');
  const teamDomain = findTeam(cf);
  if (!teamDomain && record.newTeam && !record.tag) return { found: {} };
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(teamDomain))
    throw new Error('Set up a Cloudflare One team before private installation.');
  if (record.tag && (record.host !== host || record.teamDomain !== teamDomain))
    throw new Error('Access hostname or team changed. Check the original installation.');
  const found = {};
  for (const app of cf.list(...applications, 'list')) {
    if (!destinations(app).some(d => covers(d, host))) continue;
    const role = roles.find(r => domainFor(host, r) === app.domain);
    const saved = record[role];
    const recovering = role && record.tag && record.pending === role && app.name === nameFor(role, record.tag);
    if (!role || found[role] || (!saved && !recovering))
      throw new Error('An existing Access application covers this hostname. Use a fresh hostname or supply the existing Access audience with --aud for manual configuration.');
    if (saved && (app.id !== saved.id || app.aud !== saved.aud))
      throw new Error('Access application identity changed. Check your installation records.');
    verify(app, domainFor(host, role), role, email);
    found[role] = { id: app.id, aud: app.aud };
  }
  for (const role of roles) {
    if (record[role] && !found[role])
      throw new Error('Missing Access application. Check Cloudflare One for changes or retry after propagation.');
  }
  return { teamDomain, found };
}

export function inspectAccess(cf, host, email, record = {}) {
  const { teamDomain, found } = inventory(cf, host, email, record);
  return {
    teamDomain,
    access: found.owner && { teamDomain, aud: found.owner.aud },
    create: roles.filter(role => !found[role]).map(role => domainFor(host, role)),
  };
}

export async function ensureAccess(cf, host, email, record, persist) {
  inventory(cf, host, email, record);
  if (record.newTeam) await ensureTeam(cf, record, persist);
  let { teamDomain, found } = inventory(cf, host, email, record);
  for (const role of roles) {
    if (record[role]) continue;
    // Persist the unique application name before the request. If the response
    // is lost, only the matching name and exact rules allow a retry to adopt it.
    if (!found[role]) {
      if (!record.tag) Object.assign(record, { tag: randomUUID().slice(0, 18), host, teamDomain });
      record.pending = role;
      persist();
      const domain = domainFor(host, role);
      const app = await cf.queryBody([...applications, 'create'], {
        name: nameFor(role, record.tag), domain, type: 'self_hosted', session_duration: '24h',
        app_launcher_visible: false, http_only_cookie_attribute: true, policies: [policyFor(role, email)],
      });
      if (!app?.id || !app.aud || app.domain !== domain)
        throw new Error('Cloudflare did not confirm the new Access application. Check the dashboard and resume setup.');
      record[role] = { id: app.id, aud: app.aud };
    } else {
      record[role] = found[role];
    }
    delete record.pending;
    persist();
    // Verify the effective policy before opening the token path or deploying.
    found = inventory(cf, host, email, record).found;
  }
  return { teamDomain, aud: found.owner.aud };
}
