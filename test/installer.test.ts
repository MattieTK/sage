import { afterEach, beforeEach, expect, it } from 'vitest';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

let lab: string;
const account = 'a'.repeat(32);
const db = '11111111-2222-3333-4444-555555555555';
const secret = 'synthetic-only'.repeat(4);
const settings = ['--worker', 'notes', '--host', 'notes.example.org', '--account', account, '--store-id', 'b'.repeat(32),
  '--fingerprint', 'c'.repeat(64), '--team-domain', 'notes.cloudflareaccess.com', '--aud', 'd'.repeat(64)];
const file = (name: string) => join(lab, name);
const json = (name: string) => JSON.parse(readFileSync(file(name), 'utf8'));
const calls = () => readFileSync(file('calls'), 'utf8');
const run = (command: string, args: string[] = [], env = {}) => spawnSync(process.execPath, ['test.mjs', command, '--dir', file('site'), ...args], {
  cwd: lab, encoding: 'utf8', env: { HOME: lab, PATH: process.env.PATH, SAGE_TOKEN: 'unrelated', SAGE_INSTANCE_ADMINS: 'u_other', ...env },
});
const start = () => run('setup', [...settings, '--secrets-file', file('secrets.env')]);
const resume = () => run('setup', ['--secrets-file', file('secrets.env')]);

beforeEach(() => {
  lab = mkdtempSync(join(tmpdir(), 'sage-installer-'));
  for (const name of ['installer.mjs', 'installer-cf.mjs', 'installer-wizard.mjs', 'access.mjs',
    'installer-secrets.mjs', 'secret-bridge.mjs', 'verify-install.mjs']) copyFileSync(resolve('cli', name), file(name));
  writeFileSync(file('secrets.env'), 'BETTER_AUTH_SECRET=' + secret, { mode: 0o600 });
  writeFileSync(file('calls'), '');
  writeFileSync(file('test.mjs'), `
    import { appendFileSync, existsSync, unlinkSync } from 'node:fs';
    import { runInstaller } from './installer.mjs';
    globalThis.fetch = async (url, init) => {
      const origin = new URL(url);
      if (origin.pathname.endsWith('/secrets_store/stores')) {
        if (url !== 'https://api.cloudflare.com/client/v4/accounts/${account}/secrets_store/stores' || init.method !== 'POST' ||
            init.redirect !== 'error' || init.headers.Authorization !== 'Bearer fake-cf') throw Error('Unexpected store request');
        appendFileSync('calls', 'store ' + JSON.parse(init.body).name + '\\n');
        unlinkSync('no-store');
        if (existsSync('lost-store')) throw Error('lost response');
        return Response.json({ success: true });
      }
      if (['notes.example.org','sage-2.example.org','notes.studio.workers.dev'].includes(origin.hostname)) {
        if (process.env.FAIL_CHECK) return new Response('login', {status:200});
        if (origin.pathname==='/api/v1/whoami')
          return Response.json({error:'Missing or invalid API token'}, {status:401});
        if (origin.hostname.endsWith('.workers.dev')) {
          if (origin.pathname==='/api/login-methods') return Response.json({publicUrl:origin.origin,methods:[{id:'github'}]});
          if (origin.pathname==='/api/cli') return Response.json({code:'signin_required'}, {status:401});
          return new Response('<title>Sage</title><div id="root"></div>',{headers:{'content-type':'text/html'}});
        }
        return Response.redirect('https://notes.cloudflareaccess.com/cdn-cgi/access/login/'+origin.hostname);
      }
      if (url !== 'https://api.cloudflare.com/client/v4/accounts/${account}/workers/subdomain' ||
          init.redirect !== 'error' || init.headers.Authorization !== 'Bearer fake-cf') throw Error('Unexpected fetch');
      return Response.json({result:{subdomain:'studio'}});
    };
    const ask = async (label,fallback) => { if(fallback) return fallback;
      if (label.startsWith('Team name')) return process.env.TEAM ?? '';
      if (label.startsWith('Sign-in')) return 'private';
      if (process.env.CANCEL && label.includes(process.env.CANCEL)) return 'cancel';
      return label.match(/“(.*)”/)[1];
    };
    try {
      await runInstaller(process.argv[2],process.argv.slice(3),{ask,json:!!process.env.JSON_OUTPUT,
        open: url => appendFileSync('calls', 'open ' + url + '\\n')});
    } catch (e) { console.error(e.message); process.exitCode=1; }
  `);
  // The temporary release includes the real Sage build wrapper and validator.
  // Every cf operation, even one through that wrapper, resolves to this fake.
  writeFileSync(file('release.mjs'), `
    import { mkdirSync, copyFileSync, writeFileSync, symlinkSync } from 'node:fs';
    export const releaseVersion = () => '0.1.0';
    export const releaseDigest = () => 'a'.repeat(64);
    export function prepareRelease(cwd) {
      for (const dir of ['config','scripts','migrations','node_modules/cf/bin','node_modules/.bin'])
        mkdirSync(cwd+'/'+dir,{recursive:true});
      copyFileSync(${JSON.stringify(resolve('config/instance.ts'))},cwd+'/config/instance.ts');
      copyFileSync(${JSON.stringify(resolve('scripts/instance.ts'))},cwd+'/scripts/instance.ts');
      writeFileSync(cwd+'/package.json','{"type":"module"}');
      writeFileSync(cwd+'/migrations/0001_auth.sql','CREATE TABLE demo;');
      mkdirSync(cwd+'/node_modules/cf/dist');
      writeFileSync(cwd+'/node_modules/cf/dist/index.mjs', "export async function runMain(args){process.argv=['node','cf',...args];await import('../bin/cf')}");
      copyFileSync('fake.cjs',cwd+'/node_modules/cf/bin/cf');
      symlinkSync('../cf/bin/cf',cwd+'/node_modules/.bin/cf');
    }
  `);
  writeFileSync(file('fake.cjs'), `#!/usr/bin/env node
    const fs = require('node:fs');
    const home = process.env.HOME + '/';
    const exists = key => fs.existsSync(home+key);
    const mark = key => fs.writeFileSync(home+key,'1');
    const raw = process.argv.slice(2);
    const idx = raw.indexOf('--body');
    const args = (idx === -1 ? raw : raw.slice(0,idx)).join(' ');
    const body = idx === -1 ? undefined : JSON.parse(raw[idx+1]);
    const read = key => JSON.parse(fs.readFileSync(home+key));
    const store = (key,obj) => fs.writeFileSync(home+key,JSON.stringify(obj));
    const worker = exists('auto') ? 'sage-2' : 'notes';
    const out = data => { console.log(JSON.stringify(data)); process.exit(0); };
    if (process.env.SAGE_TOKEN || process.env.SAGE_INSTANCE_ADMINS) throw Error('environment leak');
    fs.appendFileSync(home+'calls',args+'\\n');
    if (args.startsWith('accounts list')) out([{id:'${account}',name:'Example'}]);
    if (process.env.CLOUDFLARE_ACCOUNT_ID !== '${account}') throw Error('wrong account');
    if (args.startsWith('zones list')) out([{name:'example.org',status:'active',id:'z'}]);
    if (args.startsWith('dns records')) out([]);
    const fail = (status, code) => { console.error('\\n' + JSON.stringify({error:{kind:'api',message:'${secret}',status,errors:[{code}]}})); process.exit(1); };
    if (args === 'zero-trust organization create') {
      store('team', body);
      if (body.name === 'taken') fail(409, 12000);
      fs.unlinkSync(home+'no-team');
      out({auth_domain:'notes.cloudflareaccess.com'});
    }
    if (args.startsWith('zero-trust organization') && exists('no-team')) fail(404, 12000);
    if (args.startsWith('zero-trust organization') && exists('no-permission')) fail(403, 10000);
    if (args.startsWith('zero-trust organization')) out({auth_domain:'notes.cloudflareaccess.com'});
    if (args.startsWith('user get')) out({email:'owner@example.org'});
    if (exists('auto')) {
      const apps = exists('apps') ? read('apps') : [];
      if (args.startsWith('zero-trust access applications list')) out(apps);
      if (args === 'zero-trust access applications create') {
        const app = {...body,id:'access-'+apps.length,aud:(apps.length?'e':'d').repeat(64)};
        store('apps',[...apps,app]);
        if (exists('lost-response')) process.exit(1);
        out(app);
      }
      if (args.startsWith('secrets-store stores list') && exists('no-store')) out([]);
      if (args.startsWith('secrets-store stores list') && exists('empty-store')) {
        fs.unlinkSync(home+'empty-store'); out([]);
      }
      if (args.startsWith('secrets-store secrets create')) {
        if (exists('remote-key') || !/^[a-f0-9]{64}$/.test(body[0].value)) throw Error('Invalid secret');
        const {value,...fields} = body[0];
        const key = {...fields,id:'generated',status:'active'};
        store('remote-key',key);
        out([key]);
      }
      if (args.startsWith('secrets-store secrets list')) out(exists('remote-key') ? [read('remote-key')] : []);
    }
    if (args.startsWith('zero-trust')) out([{domain:'notes.example.org',aud:'d'.repeat(64),type:'self_hosted'}]);
    if (args.startsWith('secrets-store stores')) out([{id:'b'.repeat(32),name:'Default'}]);
    if (args.startsWith('secrets-store')) out([{name:'notes-content-v1',status:'active',id:'key'}]);
    if (args.startsWith('workers list')) out([...(exists('auto') ? [{name:'sage',id:'original'}] : []), ...(exists('worker') ? [{name:worker,id:'id'}] : [])]);
    const tag = exists('tag') && fs.readFileSync(home+'tag','utf8');
    if (args.startsWith('workers deployments list')) out({deployments:[{id:exists('other')?'outside':tag,versions:[{version_id:'version',percentage:100}]}]});
    if (args.startsWith('workers versions get')) out({annotations:{'workers/tag':tag}});
    if (args.startsWith('workers secrets list')) out([{name:'BETTER_AUTH_SECRET'},{name:'GITHUB_CLIENT_ID'},{name:'GITHUB_CLIENT_SECRET'}]);
    if (args.startsWith('d1 list')) out(exists('db') ? [{name:worker+'-auth',uuid:'${db}'}] : []);
    if (args.startsWith('kv namespaces list')) out(exists('kv') ? [{title:worker+'-oauth',id:'e'.repeat(32)}] : []);
    if (args.startsWith('d1 create')) { mark('db'); out({uuid:'${db}'}); }
    if (args.startsWith('kv namespaces create')) {
      if (exists('fail')) { console.error('${secret}'); process.exit(1); }
      mark('kv'); out({id:'e'.repeat(32)});
    }
    if (args.startsWith('d1 migrations list')) out(exists('migrations-changed') ? [{Name:'0001_auth.sql'}] : []);
    if (args==='d1 migrations apply ${db}') out([]);
    if (args==='deploy --dry-run') out({});
    if (args.startsWith('deploy --tag ')) {
      if (exists('auto') && !exists('worker')) {
        const auth = JSON.parse(fs.readFileSync(raw[raw.indexOf('--secrets-file')+1])).BETTER_AUTH_SECRET;
        if (!auth || auth !== read('backup.json').BETTER_AUTH_SECRET) throw Error('Wrong Worker secret');
      }
      fs.writeFileSync(home+'tag',args.split(' ')[2]); mark('worker');
      if (exists('interrupted')) process.exit(1);
      out({});
    }
    throw Error('unexpected command');
  `, { mode: 0o700 });
});

afterEach(() => rmSync(lab, { recursive: true, force: true }));

it('plans without calling Cloudflare or creating state, and defaults to private', () => {
  const plan = run('setup', ['--plan'], { JSON_OUTPUT: 'yes' });
  expect(JSON.parse(plan.stdout)).toMatchObject({ worker: 'sage', signIn: expect.stringContaining('Private'), workersAI: 'Off' });
  expect(existsSync(file('site'))).toBe(false);
  expect(calls()).toBe('');
  expect(run('setup', ['--plan', '--public', '--host', 'notes.example.org']).stdout).toContain('notes.example.org/api/auth/callback/github');
});

it('rejects a manual profile even in offline plans and never adopts or overwrites it', () => {
  mkdirSync(file('site'), { mode: 0o700 });
  const profile = file('site/sage.instance.json');
  writeFileSync(profile, '{"worker":"existing"}');
  for (const args of [['--plan'], []]) expect(run('setup', args).stderr).toContain('separate installation');
  expect(json('site/sage.instance.json')).toEqual({ worker: 'existing' });
  expect(existsSync(file('site/installer.json'))).toBe(false);
  expect(calls()).toBe('');
});

it('refuses downgrades and different contents under the same version before connecting', () => {
  mkdirSync(file('site'), { mode: 0o700 });
  for (const [version, message] of [['0.1.1', 'downgrade'], ['0.1.0', 'different release contents']]) {
    const saved = { schema: 1, account, version, digest: 'b'.repeat(64), worker: { id: 'worker', deployment: 'current' },
      site: { db: { id: db }, kv: 'c'.repeat(32) } };
    writeFileSync(file('site/installer.json'), JSON.stringify(saved));
    expect(run('upgrade', ['--plan']).stderr).toContain(message);
    expect(json('site/installer.json')).toEqual(saved);
  }
  expect(calls()).toBe('');
});

it('resumes after creating D1, checks the target, and upgrades with a fresh build', () => {
  writeFileSync(file('fail'), '');
  const first = start();
  expect(first.status).toBe(1);
  expect(first.stderr).not.toContain(secret);
  expect(json('site/installer.json').site.db.id).toBe(db);
  expect(calls()).not.toContain('migrations apply');
  rmSync(file('fail'));
  const result = resume();
  expect(result.status, result.stderr).toBe(0);
  expect(calls().match(/d1 create/g)).toHaveLength(1);
  expect(calls()).toContain('deploy --dry-run');
  expect(calls()).not.toContain('--prebuilt');
  expect(json('site/sage.instance.json')).toMatchObject({ worker: 'notes', db: { id: db }, kv: 'e'.repeat(32) });
  expect(readFileSync(file('site/installer.json'), 'utf8')).not.toContain(secret);
  writeFileSync(file('calls'), '');
  expect(run('doctor').stdout).toContain('Installed');
  expect(run('upgrade', ['--plan']).status).toBe(0);
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
  expect(run('upgrade').status).toBe(0);
  expect(calls()).toContain('deploy --dry-run');
  expect(calls()).not.toContain('--secrets-file');
  writeFileSync(file('calls'), '');
  writeFileSync(file('migrations-changed'), '');
  expect(run('upgrade').stderr).toContain('Migration history changed');
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
  rmSync(file('migrations-changed'));
  writeFileSync(file('other'), '');
  writeFileSync(file('calls'), '');
  expect(run('upgrade').stderr).toContain('Deployment changed');
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
  const site = json('site/sage.instance.json');
  site.db.id = '33333333-2222-3333-4444-555555555555';
  writeFileSync(file('site/sage.instance.json'), JSON.stringify(site));
  expect(run('upgrade').stderr).toContain('identity changed');
}, 30000);

it('refuses mismatched accounts, unsafe secrets, declined confirmation and existing Workers before provisioning', () => {
  expect(run('setup', settings, { CLOUDFLARE_ACCOUNT_ID: '0'.repeat(32) }).stderr).toContain('account mismatch');
  expect(calls()).toBe('');
  chmodSync(file('secrets.env'), 0o644);
  expect(start().stderr).toContain('chmod 600');
  chmodSync(file('secrets.env'), 0o600);
  expect(run('setup', [...settings, '--secrets-file', file('secrets.env')], { CANCEL: 'setup notes' }).status).toBe(1);
  expect(existsSync(file('site/installer.json'))).toBe(false);
  writeFileSync(file('worker'), '');
  expect(start().stderr).toContain('Worker already exists');
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
}, 15000);

it('recovers an interrupted upload only if the deployed version bears our unique tag', () => {
  writeFileSync(file('interrupted'), '');
  expect(start().status).toBe(1);
  const tag = json('site/installer.json').upload.tag;
  expect(readFileSync(file('tag'), 'utf8')).toBe(tag);
  writeFileSync(file('tag'), 'different-tag');
  expect(resume().stderr).toContain('tag does not match');
  writeFileSync(file('tag'), tag);
  writeFileSync(file('calls'), '');
  expect(resume().status).toBe(0);
  expect(json('site/installer.json').worker.deployment).toBe(tag);
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
}, 15000);

it('checks workers.dev ownership and public GitHub credentials before any remote writes', () => {
  const options = ['--public', '--host', 'notes.studio.workers.dev', '--worker', 'notes',
    '--fingerprint', 'a'.repeat(64), '--secrets-file', file('secrets.env')];
  const env = { CLOUDFLARE_API_TOKEN: 'fake-cf' };
  expect(run('setup', options).stderr).toContain('CLOUDFLARE_API_TOKEN');
  expect(run('setup', options.map(o => o.replace('notes.studio.', 'notes.other.')), env).stderr).toContain('Cannot verify');
  expect(run('setup', options, env).stderr).toContain('GITHUB_CLIENT_SECRET');
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
  writeFileSync(file('secrets.env'), 'BETTER_AUTH_SECRET=' + secret + '\nGITHUB_CLIENT_ID=example\nGITHUB_CLIENT_SECRET=example');
  const result = run('setup', options, env);
  expect(result.status, result.stderr).toBe(0);
  expect(json('site/sage.instance.json')).toMatchObject({ deployment: 'public', host: 'notes.studio.workers.dev' });
  expect(json('site/sage.instance.json')).not.toHaveProperty('access');
  expect(calls()).not.toContain('zero-trust');
}, 15000);

it('guides a fresh private install, recovers an Access response and checks managed policies on upgrade', () => {
  writeFileSync(file('auto'), '');
  writeFileSync(file('empty-store'), '');
  writeFileSync(file('lost-response'), '');
  const args = ['--recovery-file', file('backup.json')];
  const cancelled = run('setup', args, { CANCEL: 'setup sage-2' });
  expect(cancelled.stderr).toContain('Cancelled');
  expect(calls().match(/^open .*/gm)).toEqual(['open https://dash.cloudflare.com/' + account + '/secrets-store']);
  expect(existsSync(file('backup.json'))).toBe(false);
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
  const first = run('setup', args);
  expect(first.stderr).toContain('could not confirm');
  const backup = json('backup.json');
  expect(backup.host).toBe('sage-2.example.org');
  expect(json('apps')).toHaveLength(1);
  rmSync(file('lost-response'));
  const retry = run('setup', [], { FAIL_CHECK: 'yes' });
  expect(retry.stderr).toContain('sage doctor');
  expect(json('site/installer.json').version).toBe('0.1.0');
  const apps = json('apps');
  expect(apps.map((a: {domain:string}) => a.domain)).toEqual(['sage-2.example.org','sage-2.example.org/api/v1']);
  expect(apps[0].policies[0].include).toEqual([{email:{email:'owner@example.org'}}]);
  expect(apps[1].policies[0].decision).toBe('bypass');
  expect(calls().match(/secrets-store secrets create/g)).toHaveLength(1);
  expect(calls().match(/applications create/g)).toHaveLength(2);
  expect(calls().match(/deploy --tag/g)).toHaveLength(1);
  expect(calls()).not.toMatch(/deploy .*sage\.tk\.gg|--worker sage\s/);
  const output = calls() + first.stderr + first.stdout + retry.stderr + retry.stdout +
    readFileSync(file('site/installer.json'), 'utf8') + readFileSync(file('site/sage.instance.json'), 'utf8');
  for (const value of [backup.contentKey, backup.BETTER_AUTH_SECRET]) expect(output).not.toContain(value);
  const doctor = run('doctor', [], {JSON_OUTPUT:'yes'});
  expect(doctor.status, doctor.stderr).toBe(0);
  expect(JSON.parse(doctor.stdout).checks).toHaveLength(2);
  apps[0].policies[0].include = [{everyone:{}}];
  writeFileSync(file('apps'), JSON.stringify(apps));
  writeFileSync(file('calls'), '');
  expect(run('upgrade').stderr).toContain('policy changed');
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
}, 30000);

it('sets up a brand new Cloudflare account, creating the team and the store only after the plan is confirmed', () => {
  for (const name of ['auto', 'no-team', 'no-store', 'lost-store']) writeFileSync(file(name), '');
  const args = ['--recovery-file', file('backup.json')];
  const env = { CLOUDFLARE_API_TOKEN: 'fake-cf', TEAM: 'taken' };
  const cancelled = run('setup', args, { ...env, CANCEL: 'setup sage-2' });
  expect(cancelled.stdout).toMatch(/create +Cloudflare One team, Access sage-2\.example\.org, .*Secrets Store, Secret sage-2-content-v1/);
  expect(cancelled.stdout).toContain('New Secrets Store');
  expect(calls()).not.toMatch(/create|apply|^(deploy|open|store)\b/m);

  const taken = run('setup', args, env);
  expect(taken.stderr).toContain('If the name is taken');
  expect(taken.stderr).not.toContain(secret);
  expect(json('team')).toEqual({ name: 'taken', auth_domain: 'taken.cloudflareaccess.com' });
  expect(json('site/installer.json').site.contentKey.storeId).toBe('b'.repeat(32));
  expect(calls().match(/^store .*/gm)).toEqual(['store default_secrets_store']);

  const done = run('setup', [], env);
  expect(done.status, done.stderr).toBe(0);
  expect(json('team')).toEqual({});
  expect(json('site/installer.json').managedAccess).not.toHaveProperty('newTeam');
  expect(json('site/sage.instance.json').access.teamDomain).toBe('notes.cloudflareaccess.com');
  expect(calls().match(/^store/gm)).toHaveLength(1);
  expect(calls().match(/applications create/g)).toHaveLength(2);
}, 30000);

it('never offers a new Cloudflare One team when the current one can’t be read', () => {
  for (const name of ['auto', 'no-permission']) writeFileSync(file(name), '');
  const result = run('setup', ['--recovery-file', file('backup.json')]);
  expect(result.stderr).toContain('Check your Zero Trust permissions');
  expect(calls()).not.toMatch(/create|apply|^deploy\b/m);
  expect(existsSync(file('site/installer.json'))).toBe(false);
}, 15000);
