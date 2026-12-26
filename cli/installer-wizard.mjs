// Read-only discovery. All remote writes happen later, after the operator has
// reviewed the specific account, hostname, owner and storage in the plan.
import { accessFor, resources } from './installer-cf.mjs';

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

async function selectStore(cf, account, ask) {
  const list = () => cf.list('secrets-store', 'stores', 'list');
  let stores = list();
  if (!stores.length) {
    message('A Secrets Store administrator can initialize the default store by opening https://dash.cloudflare.com/' + account + '/secrets-store');
    await ask('Press Enter when the store is ready, or Ctrl-C to stop.');
    stores = list();
    if (!stores.length) throw Error('No Secrets Store found. Check the account and your Secrets Store permissions.');
  }
  if (stores.length === 1) return stores[0].id;
  for (const store of stores) message(store.id + '  ' + clean(store.name));
  const selected = await ask('Secrets Store ID');
  if (!stores.some(s => s.id === selected)) throw Error('Choose a listed Secrets Store.');
  return selected;
}

async function ownerEmail(cf, ask) {
  let email;
  try { email = cf.query('user', 'get').email; } catch { /* Account tokens may lack a user profile. */ }
  return ask('Only allow this email through Cloudflare Access', email && clean(email));
}

export async function newInstallation(options, ask, cf, account) {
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
      state.owner = options.owner || await ownerEmail(cf, ask);
      if (!state.owner) throw Error('Supply an email for private Access or use --aud for an existing application.');
      state.managedAccess = {};
    }
  } else message('Use a GitHub OAuth app with callback https://' + host + '/api/auth/callback/github');
  site.contentKey = {
    storeId: options['store-id'] || await selectStore(cf, account, ask),
    secretName: options['secret-name'] || worker + '-content-v1',
    sha256: options.fingerprint ?? '',
  };
  if (!options.fingerprint) {
    state.generate = { auth: deployment === 'private' && !options['secrets-file'] };
  }
  return state;
}
