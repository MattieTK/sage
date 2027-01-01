// Read-only discovery. All remote writes happen later, after the operator has
// reviewed the specific account, hostname, owner and storage in the plan.
import { setTimeout as delay } from 'node:timers/promises';
import { findTeam } from './access.mjs';
import { accessFor, resources, storeAddress } from './installer-cf.mjs';

const message = text => process.stderr.write(text + '\n');
const clean = text => String(text).replace(/[\u0000-\u001f\u007f-\u009f]/g, '');

async function hostname(cf, account, worker, workers, ask) {
  const zones = cf.list('zones', 'list', '--account-id', account).filter(z => z.status === 'active');
  if (!zones.length) throw Error('No active zones in this account. Add a domain or supply a public workers.dev hostname with --host.');
  if (zones.length > 1) {
    zones.forEach((z, i) => message('  ' + (i + 1) + '. ' + clean(z.name)));
  }
  const zone = zones.length === 1 ? zones[0] : zones[Number(await ask('Choose a domain by number')) - 1];
  if (!zone) throw Error('Choose an active domain from the list.');
  // Avoid an existing DNS target even when it is not a Worker.
  for (let i = 1; i <= 5; i++) {
    const host = worker + (i === 1 ? '' : '-' + i) + '.' + zone.name;
    if (host.length > 253 || host.split('.')[0].length > 63) break;
    if (workers.some(w => w.references?.domains?.some(d => d.hostname === host))) continue;
    if (!cf.list('dns', 'records', 'list', '--zone', zone.id, '--name', host).length)
      return ask('Hostname', host);
  }
  return ask('Enter an unused hostname in ' + clean(zone.name));
}

function suggestWorker(cf, workers) {
  const used = new Set(workers.map(w => w.name));
  for (const r of resources) for (const row of cf.list(...r.list)) {
    used.add(row[r.name].replace(r.key === 'd1' ? /-auth$/ : /-oauth$/, ''));
  }
  for (let n = 1; ; n++) {
    const name = n === 1 ? 'sage' : 'sage-' + n;
    if (!used.has(name)) return name;
  }
}

// An empty result asks setup to create the store after the plan is confirmed. That needs an API token,
// since cf can't create a store yet. Cloudflare also creates one when an administrator opens its page.
async function selectStore(cf, account, ask, open, canCreate) {
  const list = () => cf.list('secrets-store', 'stores', 'list');
  let stores = list();
  if (!stores.length && canCreate && process.env.CLOUDFLARE_API_TOKEN) return '';
  if (!stores.length) {
    message('This account has no Secrets Store yet. Cloudflare creates it when you open this page. Setup continues by itself.\n' + storeAddress(account));
    open?.(storeAddress(account));
    for (let attempt = 0; attempt < 150 && !stores.length; attempt++) {
      await delay(2000);
      try { stores = list(); } catch { /* The list can be briefly unavailable for a new store. */ }
    }
    if (!stores.length) throw Error('No Secrets Store found. Open the page as an administrator of this account, then run sage setup again.');
  }
  if (stores.length === 1) return stores[0].id;
  for (const store of stores) message(store.id + '  ' + clean(store.name));
  const selected = await ask('Secrets Store ID');
  if (!stores.some(s => s.id === selected)) throw Error('Choose a listed Secrets Store.');
  return selected;
}

async function newTeam(ask) {
  message('This account has no Cloudflare One team yet. Private sign-in needs one, so setup will create it.\n' +
    'A new team signs people in with their Cloudflare login. Give the email address of a member of this account below.');
  const name = await ask('Team name for the sign-in address (leave blank to generate one)');
  if (name && !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) throw Error('Use lowercase letters, numbers and hyphens for the team name.');
  return name ? { name } : {};
}

async function ownerEmail(cf, ask) {
  let email;
  try { email = cf.query('user', 'get').email; } catch { /* Account tokens may lack a user profile. */ }
  return ask('Only allow this email through Cloudflare Access', email && clean(email));
}

export async function newInstallation(options, ask, cf, account, open) {
  const deployment = options.public ? 'public' : await ask('Sign-in (private for Access or public for open GitHub registration)', 'private');
  if (!['private', 'public'].includes(deployment)) throw Error('Choose private or public.');
  if (deployment === 'public' && (options['team-domain'] || options.aud || options.owner))
    throw Error('Remove private Access options for public setup.');
  if (!options.worker || !options.host) message('Looking for an unused Worker name and hostname…');
  const workers = !options.worker || !options.host ? cf.list('workers', 'list') : [];
  const worker = options.worker || suggestWorker(cf, workers);
  const host = options.host || await hostname(cf, account, worker, workers, ask);
  if (!host || !/^[a-z0-9.-]+$/.test(host)) throw Error('Supply a hostname without https:// or a path.');
  const site = {
    worker, host, deployment, db: { name: worker + '-auth', id: '' }, kv: '', admins: [],
    workersAI: !!options['workers-ai'] || (!options.host && /^y(es)?$/i.test(await ask('Enable Workers AI? Usage may be billable (y/N)', 'n'))),
  };
  const state = { schema: 1, account, site };
  if (deployment === 'private') {
    if (options.aud || options['team-domain']) {
      site.access = accessFor(cf, host, { teamDomain: options['team-domain'], aud: options.aud });
      message('Using your existing Access application. Verify its sign-in policy and API exception.');
    } else {
      state.managedAccess = findTeam(cf) ? {} : { newTeam: await newTeam(ask) };
      state.owner = options.owner || await ownerEmail(cf, ask);
      if (!state.owner) throw Error('Supply an email for private Access or use --aud for an existing application.');
    }
  } else message('Use a GitHub OAuth app with callback https://' + host + '/api/auth/callback/github');
  site.contentKey = {
    storeId: options['store-id'] || await selectStore(cf, account, ask, open, !options.fingerprint),
    secretName: options['secret-name'] || worker + '-content-v1',
    sha256: options.fingerprint ?? '',
  };
  if (!options.fingerprint) {
    state.generate = { auth: deployment === 'private' && !options['secrets-file'] };
  }
  return state;
}
