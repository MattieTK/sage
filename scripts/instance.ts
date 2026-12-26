// The installer and the build read the same non-secret configuration. Never prompt for credentials.
import { createInterface } from 'node:readline/promises';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { assertDeployment, hostedAdminEmails, instanceFingerprint, buildFlag, filename, localDb, readInstance, validate, type Instance } from '../config/instance.ts';

function report(site: Instance) {
  console.log(`\n${site.worker} · https://${site.host} · ${site.deployment} · D1 ${site.db.name}`);
  const callback = site.compatibility && 'previousPublic' in site.compatibility ? site.compatibility.previousPublic : site.host;
  console.log(site.deployment === 'private' ? 'Protect this host with Cloudflare Access before deploying.'
    : `GitHub OAuth callback — https://${callback}/api/auth/callback/github`);
  console.log('Required Worker secrets — BETTER_AUTH_SECRET' + (site.deployment === 'public' || site.compatibility ? ', GITHUB_CLIENT_ID, GITHUB_CLIENT_SECRET' : ''));
  console.log('SAGE_INSTANCE_SHA256=' + instanceFingerprint(site));
  if (!hostedAdminEmails(site).length && !site.admins?.length && !process.env.SAGE_INSTANCE_ADMINS)
    console.warn('Instance settings are off. After signing in, add your Sage account ID from Settings → Account to admins and redeploy.');
  if (site.workersAI === false || buildFlag(site, 'DEV_AI') === 'off')
    console.warn('Workers AI is off. Background runs need a server OpenAI key.');
  if (!site.analytics) console.log('Analytics are off.');
  if (buildFlag(site, 'GITHUB_MCP') !== 'on') console.log('GitHub tools use tokens. Enable the separate GitHub App for OAuth.');
  console.log('Local configuration checked. Verify bindings and secrets with a dry run and Settings → Instance.');
}

function createResource(args: string[], field: 'uuid' | 'id') {
  const command = spawnSync('cf', args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'] });
  if (command.error) throw command.error;
  const recovery = 'Check the Cloudflare dashboard for resources already created. Rerun npm run setup without --provision to enter their IDs.';
  if (command.status !== 0) throw new Error('Cloudflare creation failed. ' + recovery);
  let id: string | undefined;
  try {
    const output = JSON.parse(command.stdout);
    id = (output.result ?? output)[field];
  } catch { /* Resource creation may have succeeded even with a malformed response. */ }
  if (typeof id !== 'string' || !/^[a-f0-9-]{32,36}$/i.test(id)) throw new Error('Could not read the resource ID. ' + recovery);
  console.log('Created ' + args[0].toUpperCase() + ' · ' + id);
  return id;
}

async function setup(provision: boolean) {
  if (existsSync(filename) || process.env.SAGE_INSTANCE_JSON !== undefined || process.env.SAGE_INSTANCE_FILE !== undefined) {
    console.log('Keeping your existing configuration.');
    return report(readInstance()!);
  }
  if (process.env.SAGE_DEPLOYMENT) throw new Error('Remove SAGE_DEPLOYMENT to set up your own instance.');
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const lines = input[Symbol.asyncIterator]();
  const ask = async (label: string, fallback = '') => {
    process.stdout.write(label + (fallback ? ' [' + fallback + ']' : '') + ' ');
    const line = await lines.next();
    if (line.done) throw new Error('Setup interrupted.');
    return line.value.trim() || fallback;
  };
  try {
    console.log(provision ? 'Create a new D1 database and KV namespace in the active cf account.' : 'Use an existing D1 database and KV namespace.');
    console.log('Have your Secrets Store ID and content key fingerprint ready. Never enter a key or password.');
    const deployment = await ask('Sign-in mode (private for Access, public for GitHub)', 'private');
    if (deployment !== 'private' && deployment !== 'public') throw new Error('Choose private or public.');
    const worker = await ask('Worker name', 'sage');
    const host = await ask('Hostname without https://');
    const db = { name: await ask('D1 name', worker + '-auth'), id: provision ? '00000000-0000-0000-0000-000000000000' : await ask('D1 database ID') };
    const kv = provision ? '0'.repeat(32) : await ask('KV namespace ID');
    const contentKey = {
      storeId: await ask('Secrets Store ID'),
      secretName: await ask('Content secret name', worker + '-content-v1'),
      sha256: await ask('SHA-256 fingerprint of the decoded key'),
    };
    const access = deployment === 'private'
      ? { teamDomain: await ask('Access team domain'), aud: await ask('Access audience tag') } : undefined;
    const site = validate({ deployment, worker, host, db, kv, contentKey, access, admins: [], workersAI: true });
    if (provision) {
      const title = worker + '-oauth';
      if (await ask(`Create D1 ${db.name} and KV ${title} in the active cf account? Type create to continue.`) !== 'create')
        throw new Error('Cancelled. No resources created.');
      input.close(); // Give the terminal back to cf before it asks about the active account.
      db.id = createResource(['d1', 'create', '--name', db.name], 'uuid');
      site.kv = createResource(['kv', 'namespaces', 'create', '--title', title], 'id');
      validate(site);
    }
    writeFileSync(filename, JSON.stringify(site, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    report(site);
    console.log('Next, run npm run db:migrate and npm run deploy -- --dry-run. See docs/setup.md for first-deploy secrets.');
  } finally { input.close(); }
}

function runCf(flags: string[]) {
  const result = spawnSync('cf', flags, { stdio: 'inherit' });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
}

function run(action: string, args: string[]) {
  const local = action === 'migrate' && args.includes('--local');
  const site = readInstance();
  if (action === 'build') return runCf(site ? ['build'] : ['build', '--mode', 'development']);
  if (!site && !local) throw new Error('No instance selected. Run npm run setup first.');
  const db = site?.db ?? localDb;
  if (action === 'check') return report(site!);
  if (action !== 'deploy' && action !== 'migrate') throw new Error('Unknown instance command');
  if (!local) assertDeployment(site!, false);
  if (action === 'deploy') {
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--dry-run') continue;
      if (['--secrets-file', '--tag', '--message'].includes(args[i]) && args[i + 1] && !args[i + 1].startsWith('-')) { i++; continue; }
      throw new Error('Use --dry-run, --secrets-file PATH, --tag TAG or --message TEXT. Build and deploy the selected instance together.');
    }
  } else if (args.some(a => a !== '--local')) throw new Error('Only --local is supported for migrations.');
  console.log(`${local ? 'Local simulation' : site!.worker} · D1 ${db.name}`);
  const flags = action === 'deploy' ? ['deploy', ...args] :
    ['d1', 'migrations', 'apply', db.id, ...(local ? ['--local', '--persist-to', '.cloudflare/state'] : [])];
  runCf(flags);
}

try {
  const [action, ...args] = process.argv.slice(2);
  if (action === 'setup') await setup(args.includes('--provision'));
  else run(action, args);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Check docs/setup.md.');
  process.exitCode = 1;
}
