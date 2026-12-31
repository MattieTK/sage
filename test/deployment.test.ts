import { adminEmailHash } from '../shared/admin-email';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as instance from '../config/instance';
import config from '../cloudflare.config';
import { accessIdentity } from '../worker/access';
import { deploymentEnv, githubCallbackRelay } from '../worker/deployment';
import { b64url } from '../worker/crypto';
import type { Env } from '../worker/env';

beforeEach(() => {
  // A local operator shell or Workers Builds may already have a production
  // profile and admin settings. Each test sets only its synthetic inputs.
  for (const key of Object.keys(process.env)) {
    if (/^(WORKERS_CI|SAGE_|WRANGLER_CI_OVERRIDE_NAME|GARDEN_)/.test(key)) vi.stubEnv(key, undefined);
  }
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function build(target: string, isPreview = false, mode = 'production') {
  const priv = target === 'private';
  const namespace = 'garden';
  const compat = { namespace, tokenPrefix: 'gdn_' };
  const site = instance.validate({
    ...own, deployment: target as instance.Instance['deployment'],
    worker: priv ? namespace : namespace + '-public',
    host: priv ? 'private.example.org' : 'sage.tk.gg',
    access: priv ? own.access : undefined,
    db: priv ? own.db : { name: 'public', id: '11111111-2222-3333-4444-555555555555' },
    kv: priv ? own.kv : 'c'.repeat(32), analytics: namespace + '_' + target,
    compatibility: priv ? {
      ...compat, legacyHost: 'garden.example.org', legacyAudience: 'a'.repeat(64),
      privateAliases: { 'https://garden-private.example.org': 'b'.repeat(64) }, preview: 'previews.example.org',
    } : { ...compat, publicAlias: 'app.sage.tk.gg', previousPublic: 'app.garden.example.org' },
  });
  vi.spyOn(instance, 'readInstance').mockReturnValue(site);
  if (!instance.inWorkersBuilds() && !isPreview && mode === 'production') {
    vi.stubEnv('SAGE_INSTANCE_SHA256', instance.instanceFingerprint(site));
    vi.stubEnv('SAGE_DEPLOYMENT', target);
  }
  vi.stubEnv('WRANGLER_CI_OVERRIDE_NAME', undefined);
  return config({ isPreview, mode }).worker;
}

describe('the dev server', () => {
  // The Cloudflare Vite plugin adds every file the config imports to server.fs.deny, so the Worker
  // or the client can't load a module the config uses too.
  it('is not kept from any app module by the deploy config', () => {
    for (const file of ['cloudflare.config.ts', 'config/instance.ts']) {
      const from = [...readFileSync(file, 'utf8').matchAll(/from\s+['"]([^'"]+)['"]/g)].map(m => m[1]);
      expect(from.filter(f => /(^|\/)(shared|worker|src)\//.test(f)), file).toEqual([]);
    }
  });
});

describe('production bindings', () => {
  it('preserves private storage and gives public its own Worker, origins, accounts, grants and analytics', () => {
    const a = build('private'), b = build('public');
    expect(a.name).toBe('garden');
    expect(a.domains).toEqual(['private.example.org', 'garden.example.org', 'garden-private.example.org', { hostname: 'previews.example.org', production: false, previews: true }]);
    expect(a.env.DB?.id).toBe(own.db.id);
    expect(a.env.OAUTH_KV.id).toBe(own.kv);
    expect(a.assets.runWorkerFirst).toBe(true);
    expect(a.env.ASSETS.type).toBe('assets');
    expect(b.name).toBe('garden-public');
    expect(b.domains).toEqual(['sage.tk.gg', 'app.sage.tk.gg', 'app.garden.example.org']);
    expect(b.env).not.toHaveProperty('ACCESS_AUD');
    expect(b.env).not.toHaveProperty('LEGACY_URL');
    expect(b.env.DB?.id).toBeTruthy();
    expect(b.env.DB?.id).not.toBe(a.env.DB?.id);
    expect(b.env.OAUTH_KV.id).toBeTruthy();
    expect(b.env.OAUTH_KV.id).not.toBe(a.env.OAUTH_KV.id);
    expect(b.env.ANALYTICS).not.toEqual(a.env.ANALYTICS);
    for (const site of [a, b]) {
      expect(site.workersDev).toBe(false);
      expect(site.previewUrls).toBe(false);
      expect(Object.keys(site.exports)).toEqual(['WorkspaceDO', 'DirectoryDO', 'BackgroundAgentDO']);
      expect(Object.values(site.env).map(binding => binding.type)).not.toContain('durable-object');
    }
  });

  it('can stage the public Worker while waiting for GitHub credentials without changing private login', () => {
    vi.stubEnv('SAGE_PUBLIC_STAGING', 'on');
    expect(build('public').env).not.toHaveProperty('GITHUB_CLIENT_SECRET');
    expect(build('private').env.GITHUB_CLIENT_SECRET?.type).toBe('secret');
    vi.stubEnv('SAGE_PUBLIC_STAGING', undefined);
    expect(build('public').env.GITHUB_CLIENT_SECRET?.type).toBe('secret');
  });

  it('keeps previews isolated and local development independent of production Access', () => {
    for (const target of ['private', 'public']) {
      const preview = build(target, true);
      expect(preview.domains).toBeUndefined();
      expect(preview.env.OAUTH_KV.id).toBeUndefined();
      for (const name of ['DB', 'BETTER_AUTH_SECRET', 'GITHUB_CLIENT_SECRET', 'PUBLIC_URL', 'DEPLOYMENT', 'ACCESS_AUD', 'ANALYTICS'])
        expect(preview.env).not.toHaveProperty(name);
      expect(build(target, false, 'development').env.DEPLOYMENT).toBeUndefined();
    }
    expect(() => build('publci')).toThrow();
    build('public');
    vi.stubEnv('WRANGLER_CI_OVERRIDE_NAME', 'garden');
    expect(() => config({ isPreview: false, mode: 'production' })).toThrow();
  });
});

const priv = {
  DEPLOYMENT: 'private', PUBLIC_URL: 'https://garden-private.example.org', ACCESS_AUD: 'private',
  LEGACY_URL: 'https://garden.example.org', LEGACY_ACCESS_AUD: 'legacy', ACCESS_TEAM_DOMAIN: 'team.example',
} as Env;
const pub = { DEPLOYMENT: 'public', PUBLIC_URL: 'https://sage.tk.gg', PUBLIC_ALIAS: 'https://app.sage.tk.gg', PREVIOUS_PUBLIC_URL: 'https://app.garden.example.org' } as Env;
const ctx = { access: { getIdentity: async () => ({ email: 'test@example.com' }) } } as unknown as ExecutionContext;
const request = (env: Env, url: string, headers: Record<string, string> = {}) =>
  deploymentEnv(new Request(url, { headers }), new URL(url), env, ctx);

describe('production requests', () => {
  it('keeps all public hosts usable without granting sibling origins access', async () => {
    expect(await request(pub, pub.PREVIOUS_PUBLIC_URL + '/api/me')).toBe(pub);
    expect(await request(pub, pub.PUBLIC_URL + '/api/me', { Origin: pub.PREVIOUS_PUBLIC_URL! })).toMatchObject({ status: 403 });
    expect(await request(pub, pub.PUBLIC_ALIAS + '/api/me')).toBe(pub);
    expect(await request(priv, 'https://sage.tk.gg/api/me')).toMatchObject({ status: 421 });
    expect(await request(pub, 'https://private.example.org/api/me')).toMatchObject({ status: 421 });
    expect(await request(priv, pub.PREVIOUS_PUBLIC_URL + '/api/v1/tools')).toMatchObject({ status: 421 });
  });

  it('routes only the GitHub callback, never to a user-supplied origin', () => {
    const path = '/api/auth/callback/github?code=test&state=abc-_123&next=https://example.org';
    const relay = (url: string, cookie = '') => githubCallbackRelay(new Request(url, { headers: { cookie } }), new URL(url), pub);
    const old = pub.PREVIOUS_PUBLIC_URL + path;
    expect(relay(old)?.headers.get('location')).toBe(pub.PUBLIC_URL + path);
    expect(relay(old, '__Secure-sage.state=abc-_123.signature')).toBeNull();
    expect(relay(old, '__Secure-sage.state=other.signature')?.status).toBe(302);
    expect(relay(pub.PUBLIC_URL + path, '__Secure-sage.state=abc-_123.signature')).toBeNull();
    expect(relay(pub.PUBLIC_URL + path)?.headers.get('location')).toBe(pub.PUBLIC_ALIAS + path);
    expect(relay(pub.PUBLIC_ALIAS + path)).toBeNull();
    expect(relay(old.replace('github', 'other'))).toBeNull();
  });

  it('rejects aliases on every path, including the API exception', async () => {
    for (const path of ['/', '/api/v1/tools', '/files/id', '/mcp', '/api/auth/session']) {
      expect(await request(priv, pub.PUBLIC_URL + path)).toMatchObject({ status: 421 });
      expect(await request(pub, priv.PUBLIC_URL + path)).toMatchObject({ status: 421 });
      expect(await request(priv, 'https://garden.example.workers.dev' + path)).toMatchObject({ status: 421 });
    }
  });

  it('requires Access even with a session and keeps only the bearer API exception', async () => {
    for (const path of ['/', '/api/me', '/api/v10/foo', '/api/ws/id/sync', '/api/auth/sign-in/social', '/files/f', '/mcp', '/diag'])
      expect(await request(priv, priv.PUBLIC_URL + path, { cookie: 'sage.session_token=test' })).toMatchObject({ status: 403 });
    expect(await request(priv, priv.PUBLIC_URL + '/api/v1/whoami')).toMatchObject({ DEPLOYMENT: 'private' });
    expect(await request(priv, priv.PUBLIC_URL + '/', { 'cf-access-jwt-assertion': 'bad.bad.bad' })).toMatchObject({ status: 403 });
  });

  it('never signs a public user in through Access, and blocks sibling-origin sync', async () => {
    expect(await request(pub, pub.PUBLIC_URL + '/api/login-methods')).toBe(pub);
    expect(await accessIdentity(new Request(pub.PUBLIC_URL!), pub, ctx)).toBeNull();
    expect(await request(pub, pub.PUBLIC_URL + '/api/ws/id/sync', { Origin: priv.PUBLIC_URL!, Upgrade: 'websocket' })).toMatchObject({ status: 403 });
  });

  it('binds verified and cached Access assertions to one host and limits agent assertions to MCP', async () => {
    const keys = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
    vi.stubGlobal('fetch', async (url: string) => url.endsWith('/certs') ? Response.json({ keys: [{ ...jwk, kid: '1' }] }) : new Response(null, { status: 404 }));
    const encode = (obj: unknown) => b64url(new TextEncoder().encode(JSON.stringify(obj)));
    const token = async (overrides = {}) => {
      const unsigned = encode({ alg: 'RS256', kid: '1' }) + '.' + encode({
        email: 'test@example.com', iss: 'https://team.example', aud: ['private'], exp: Date.now() / 1000 + 60, ...overrides,
      });
      const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keys.privateKey, new TextEncoder().encode(unsigned));
      return { 'cf-access-jwt-assertion': unsigned + '.' + b64url(signature) };
    };
    const good = await token();
    const aliases = { ...priv, PRIVATE_ALIASES: JSON.stringify({ 'https://private.example.org': 'sage' }) };
    expect(await request(aliases, 'https://private.example.org/', good)).toMatchObject({ status: 403 });
    expect(await request(aliases, 'https://private.example.org/', await token({ aud: ['sage'] }))).toMatchObject({ ACCESS_AUD: 'sage', PUBLIC_URL: 'https://private.example.org' });
    expect(await request(priv, priv.PUBLIC_URL + '/', good)).toMatchObject({ ACCESS_AUD: 'private' });
    expect(await request(priv, priv.LEGACY_URL + '/', good)).toMatchObject({ status: 403 });
    expect(await request(priv, priv.LEGACY_URL + '/', await token({ aud: ['legacy'] }))).toMatchObject({ PUBLIC_URL: priv.LEGACY_URL });
    for (const claims of [{ exp: 0 }, { exp: undefined }, { iss: 'https://someone.example' }, { aud: ['other'] }])
      expect(await request(priv, priv.PUBLIC_URL + '/', await token(claims))).toMatchObject({ status: 403 });
    const agent = await token({ oauth: { client_id: 'test' } });
    expect(await request(priv, priv.PUBLIC_URL + '/mcp', agent)).toMatchObject({ ACCESS_AUD: 'private' });
    expect(await request(priv, priv.PUBLIC_URL + '/api/me', agent)).toMatchObject({ status: 403 });
    for (const oauth of [null, {}, { client_id: '' }, { client_id: 1 }])
      expect(await request(priv, priv.PUBLIC_URL + '/api/me', await token({ oauth }))).toMatchObject({ status: 403 });
  });
});

const own: instance.Instance = {
  worker: 'notes', host: 'notes.example.org', deployment: 'private',
  db: { name: 'notes-auth', id: '12345678-1234-1234-1234-123456789abc' }, kv: 'b'.repeat(32),
  contentKey: { storeId: 'a'.repeat(32), secretName: 'notes-content-v1', sha256: 'c'.repeat(64) },
  access: { teamDomain: 'notes.cloudflareaccess.com', aud: 'a'.repeat(64) },
  workersAI: false, admins: ['u_admin'],
};

it('uses only the selected instance, without hosted aliases, optional services or preview secrets', () => {
  vi.stubEnv('WRANGLER_CI_OVERRIDE_NAME', undefined);
  vi.stubEnv('SAGE_INSTANCE_ADMINS', undefined);
  const read = vi.spyOn(instance, 'readInstance').mockReturnValue(instance.validate(own));
  const a = config({ isPreview: false, mode: 'production' }).worker;
  expect(a.domains).toEqual([own.host]);
  expect(a.assets.runWorkerFirst).toBe(true);
  expect(a.env.DB?.id).toBe(own.db.id);
  expect(a.env.OAUTH_KV.id).toBe(own.kv);
  expect(a.env).toHaveProperty('INSTANCE_ADMINS');
  expect(a.env).toHaveProperty('ACCESS_AUD');
  for (const name of ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'AI', 'ANALYTICS', 'PRIVATE_ALIASES', 'LEGACY_URL']) expect(a.env).not.toHaveProperty(name);
  expect(JSON.stringify(a)).not.toMatch(/tk\.gg|garden-private-content/);
  const preview = config({ isPreview: true, mode: 'production' }).worker;
  for (const name of ['DB', 'INSTANCE_ADMINS', 'ACCESS_AUD', 'CONTENT_KEY', 'DEPLOYMENT', 'BETTER_AUTH_SECRET']) expect(preview.env).not.toHaveProperty(name);
  read.mockReturnValue(instance.validate({ ...own, deployment: 'public', access: undefined, host: 'notes.user.workers.dev' }));
  const b = config({ isPreview: false, mode: 'production' }).worker;
  expect(b.workersDev).toBe(true);
  expect(b.domains).toEqual([]);
  expect(b.env).toHaveProperty('GITHUB_CLIENT_SECRET');
  expect(b.env).not.toHaveProperty('ACCESS_AUD');
  expect(b.env).not.toHaveProperty('PREVIOUS_PUBLIC_URL');
});

it('rejects incomplete or mixed configurations before deployment', () => {
  for (const patch of [{ deployment: 'public' }, { access: undefined }, { admins: ['email@example.org'] },
    { host: 'notes.user.workers.dev' }, { host: 'https://notes.example.org' }, { db: {} }, { kv: '<id>' }, { contentKey: {} },
    { workersAi: false }, { db: { ...own.db, extra: true } }, { contentKey: { ...own.contentKey, key: 'do not log' } }]) {
    expect(() => instance.validate({ ...own, ...patch } as instance.Instance)).toThrow();
  }
});

it('requires an explicit production profile and rejects missing or inconsistent storage identities', () => {
  vi.spyOn(instance, 'readInstance').mockReturnValue(undefined);
  expect(() => config({ isPreview: false, mode: 'production' })).toThrow(/Missing Sage/);
  expect(config({ isPreview: false, mode: 'development' }).worker.env.DB?.id).toBe(instance.localDb.id);
  expect(() => instance.validate({ ...own, host: 'sage.tk.gg' })).toThrow(/compatibility/);
  const compat = {
    namespace: 'notes', tokenPrefix: 'nts_', legacyHost: 'old.example.org',
    legacyAudience: 'a'.repeat(64), privateAliases: { 'https://private.example.org': 'b'.repeat(64) },
    preview: 'preview.example.org',
  };
  for (const patch of [{ namespace: 'other' }, { namespace: 'notes.' }, { tokenPrefix: '' },
    { privateAliases: { 'http://private.example.org': 'b'.repeat(64) } }, { legacyAudience: '' }, { publicAlias: own.host }]) {
    expect(() => instance.validate({ ...own, compatibility: { ...compat, ...patch } })).toThrow();
  }
});

describe('hosted release protection', () => {
  it('requires a local hosted release to identify the target and supply its independent pin', () => {
    for (const target of ['public', 'private']) {
      build(target);
      const production = () => config({ isPreview: false, mode: 'production' });
      vi.stubEnv('SAGE_DEPLOYMENT', undefined);
      expect(production).toThrow(/SAGE_DEPLOYMENT/);
      vi.stubEnv('SAGE_DEPLOYMENT', target);
      vi.stubEnv('SAGE_INSTANCE_SHA256', undefined);
      expect(production).toThrow(/SAGE_INSTANCE_SHA256/);
      expect(() => config({ isPreview: false, mode: 'development' })).not.toThrow();
    }
  });

  it('adds normalized administrator emails only to the hosted public production build', () => {
    vi.stubEnv('SAGE_INSTANCE_ADMIN_EMAIL', 'owner@example.org');
    vi.stubEnv('SAGE_PUBLIC_ADMIN_EMAILS', ' Other@Example.org , OWNER@example.org ');
    const owner = adminEmailHash('owner@example.org');
    const other = adminEmailHash('other@example.org');
    expect(build('public').env.INSTANCE_ADMIN_EMAIL_SHA256).toMatchObject({ value: owner + ',' + other });
    expect(build('private').env.INSTANCE_ADMIN_EMAIL_SHA256).toMatchObject({ value: owner });
    vi.stubEnv('SAGE_INSTANCE_ADMIN_EMAIL', undefined);
    expect(build('public').env.INSTANCE_ADMIN_EMAIL_SHA256).toMatchObject({ value: other + ',' + owner });
    expect(build('private').env).not.toHaveProperty('INSTANCE_ADMIN_EMAIL_SHA256');
    expect(build('public', true).env).not.toHaveProperty('INSTANCE_ADMIN_EMAIL_SHA256');
    expect(build('public', false, 'development').env).not.toHaveProperty('INSTANCE_ADMIN_EMAIL_SHA256');
    vi.spyOn(instance, 'readInstance').mockReturnValue(own);
    expect(config({ isPreview: false, mode: 'production' }).worker.env).not.toHaveProperty('INSTANCE_ADMIN_EMAIL_SHA256');
    for (const invalid of ['', 'valid@example.org,', '*@example.org', 'valid@example.org,invalid']) {
      vi.stubEnv('SAGE_PUBLIC_ADMIN_EMAILS', invalid);
      expect(() => build('public')).toThrow(/SAGE_PUBLIC_ADMIN_EMAILS/);
    }
  });

  it('exposes only a fingerprint of the normalized owner email on a hosted production Worker', () => {
    vi.stubEnv('SAGE_INSTANCE_ADMIN_EMAIL', '  Test+Owner@Example.org ');
    for (const target of ['private', 'public']) {
      expect(build(target).env.INSTANCE_ADMIN_EMAIL_SHA256).toMatchObject({ type: 'text', value: adminEmailHash('test+owner@example.org') });
      expect(JSON.stringify(build(target).env)).not.toContain('test+owner@example.org');
      expect(build(target, false, 'development').env).not.toHaveProperty('INSTANCE_ADMIN_EMAIL_SHA256');
      const preview = build(target, true);
      expect(Object.keys(preview.env).sort()).toEqual(['ASSETS', 'OAUTH_KV']);
      expect(preview.env.OAUTH_KV.id).toBeUndefined();
    }
    vi.spyOn(instance, 'readInstance').mockReturnValue(own);
    expect(config({ isPreview: false, mode: 'production' }).worker.env).not.toHaveProperty('INSTANCE_ADMIN_EMAIL_SHA256');
    for (const invalid of ['', 'Test', 'one@example.org,two@example.org', 'invalid..user@example.org', '*@example.org']) {
      vi.stubEnv('SAGE_INSTANCE_ADMIN_EMAIL', invalid);
      expect(() => build('private')).toThrow(/single email/);
    }
  });

  it('fails closed on swapped hosts and reserved aliases', () => {
    build('private');
    const site = instance.readInstance()!;
    expect(() => instance.validate({ ...site, host: 'sage.tk.gg' })).toThrow(/compatibility/);
    const compat = site.compatibility!;
    if (!('legacyHost' in compat)) throw Error('Private fixture required');
    expect(() => instance.validate({ ...site, compatibility: { ...compat, legacyHost: 'app.sage.tk.gg' } })).toThrow(/compatibility/);
    expect(() => instance.validate({ ...site, compatibility: { ...compat, preview: site.host } })).toThrow(/duplicate/);
    expect(() => instance.validate({ ...own, host: 'app.sage.tk.gg' })).toThrow(/compatibility/);
  });

  it('allows isolated profile-free branch previews but never uses a default project for CI', () => {
    vi.spyOn(instance, 'readInstance').mockReturnValue(undefined);
    vi.stubEnv('WORKERS_CI', '1');
    vi.stubEnv('WORKERS_CI_BRANCH', 'feature');
    vi.stubEnv('SAGE_INSTANCE_ADMINS', 'u_owner');
    vi.stubEnv('SAGE_INSTANCE_ADMIN_EMAIL', 'test@example.org');
    vi.stubEnv('SAGE_GITHUB_MCP', 'on');
    vi.stubEnv('SAGE_PREVIEW_WORKER', undefined);
    vi.stubEnv('WRANGLER_CI_OVERRIDE_NAME', undefined);
    const preview = () => config({ isPreview: true, mode: 'production' }).worker;
    expect(preview).toThrow(/Missing private Worker/);
    vi.stubEnv('WRANGLER_CI_OVERRIDE_NAME', 'garden');
    expect(preview().name).toBe('garden');
    expect(Object.keys(preview().env).sort()).toEqual(['ASSETS', 'OAUTH_KV']);
    expect(preview().domains).toBeUndefined();
    vi.stubEnv('WRANGLER_CI_OVERRIDE_NAME', undefined);
    vi.stubEnv('SAGE_PREVIEW_WORKER', 'garden');
    expect(preview().name).toBe('garden');
    vi.stubEnv('SAGE_DEPLOYMENT', 'public');
    expect(preview).toThrow(/Missing private Worker/);
    expect(() => config({ isPreview: false, mode: 'production' })).toThrow(/Missing Sage/);
  });

  it('allows private branch previews with an inherited profile but rejects production and public previews there', () => {
    vi.stubEnv('WORKERS_CI_BRANCH', 'new-feature');
    expect(build('private', true).env).not.toHaveProperty('DB');
    expect(() => build('public', true)).toThrow(/only the private/i);
    expect(() => build('private')).toThrow(/main branch/);
    vi.stubEnv('WORKERS_CI_BRANCH', 'main');
    vi.stubEnv('SAGE_INSTANCE_SHA256', undefined);
    expect(() => build('private')).toThrow(/SAGE_INSTANCE_SHA256/);
    vi.stubEnv('SAGE_INSTANCE_ADMIN_EMAIL', 'owner@example.org');
    vi.spyOn(instance, 'readInstance').mockReturnValue(own);
    expect(() => config({ isPreview: false, mode: 'production' })).toThrow(/compatibility/);
  });
});
