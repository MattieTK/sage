import { afterEach, expect, it, vi } from 'vitest';

vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }));
const cli = (name: string) => import('../cli/' + name + '.mjs');
const { verifyInstall } = await cli('verify-install');

const host = 'notes.example.org';
const origin = 'https://' + host;
const teamDomain = 'example.cloudflareaccess.com';
const privateSite = { host, deployment: 'private', access: { teamDomain } };
const publicSite = { host, deployment: 'public' };
const login = 'https://' + teamDomain + '/cdn-cgi/access/login/' + host;
const denied = () => Response.json({ error: 'Missing or invalid API token (Authorization: Bearer sage_…)' }, { status: 401 });
const page = () => new Response('<title>Sage</title><div id="root"></div>', { headers: { 'content-type': 'text/html' } });
const methods = () => Response.json({ publicUrl: origin, methods: [{ id: 'github' }] });
const consent = () => Response.json({ code: 'signin_required' }, { status: 401 });

function responses(...replies: (() => Response)[]) {
  const request = vi.fn(async (_url: string, _options: RequestInit) => replies.shift()!());
  vi.stubGlobal('fetch', request);
  return request;
}
afterEach(() => vi.unstubAllGlobals());

it('checks private Access on the app and CLI consent without following redirects or sending credentials', async () => {
  const request = responses(() => Response.redirect(login + '?redirect_url=/'), () => Response.redirect(login), denied);
  expect(await verifyInstall(privateSite)).toHaveLength(2);
  expect(request.mock.calls.map(([url]) => url)).toEqual([origin + '/', origin + '/api/cli', origin + '/api/v1/whoami']);
  for (const [, init] of request.mock.calls) {
    expect(init).toMatchObject({ method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store' });
    expect(init.headers).toBeUndefined();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  }
});

it.each(['https://another.cloudflareaccess.com/cdn-cgi/access/login/' + host, login + '.other', 'http://' + teamDomain + '/'])(
  'rejects a misplaced or insecure Access challenge at %s', async location => {
    const request = responses(() => Response.redirect(location + '?token=confidential'));
    const result = verifyInstall(privateSite);
    await expect(result).rejects.toThrow(/Cloudflare Access/);
    await expect(result).rejects.not.toThrow(/confidential/);
    expect(request).toHaveBeenCalledOnce();
  });

it('rejects a broad API exception exposing CLI consent or a missing token exception', async () => {
  const redirect = () => Response.redirect(login);
  responses(redirect, consent);
  await expect(verifyInstall(privateSite)).rejects.toThrow(/api\/cli failed/);
  responses(redirect, redirect, redirect);
  await expect(verifyInstall(privateSite)).rejects.toThrow(/whoami failed/);
});

it('checks public Sage HTML, GitHub sign-in, CLI consent and workspace authorization without creating a user', async () => {
  const request = responses(page, methods, consent, denied);
  expect(await verifyInstall(publicSite)).toHaveLength(2);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    origin + '/', origin + '/api/login-methods', origin + '/api/cli', origin + '/api/v1/whoami',
  ]);
});

it('detects wrong public sites and credentials without printing response data', async () => {
  responses(() => new Response('private details', { headers: { 'content-type': 'text/html' } }));
  await expect(verifyInstall(publicSite)).rejects.toThrow(/assets/);
  for (const data of [{ publicUrl: origin, methods: [] }, { publicUrl: 'https://other.example', methods: [{ id: 'github' }] }]) {
    responses(page, () => Response.json(data));
    await expect(verifyInstall(publicSite)).rejects.toThrow(/GitHub/);
  }
  responses(page, methods, () => Response.json({ email: 'sensitive' }));
  await expect(verifyInstall(publicSite)).rejects.toThrow(/CLI approval/);
  for (const reply of [Response.json({}, { status: 401 }), Response.json({ workspaceId: 'sensitive' }),
    new Response('sensitive', { status: 401, headers: { 'content-type': 'application/json' } })]) {
    responses(page, methods, consent, () => reply);
    const result = verifyInstall(publicSite);
    await expect(result).rejects.toThrow(/token API/);
    await expect(result).rejects.not.toThrow(/sensitive/);
  }
});

it('bounds retries and response size, and gives recovery instructions for DNS failures', async () => {
  const offline = () => { throw new Error('private network details'); };
  const request = responses(offline, offline, offline);
  await expect(verifyInstall(publicSite)).rejects.toThrow(/DNS and TLS.*sage doctor/);
  expect(request).toHaveBeenCalledTimes(3);
  responses(offline, () => new Response(null, { status: 503 }), page, methods, consent, denied);
  expect(await verifyInstall(publicSite)).toHaveLength(2);
  responses(() => new Response('x'.repeat(65536) + '<title>Sage</title><div id="root"></div>',
    { headers: { 'content-type': 'text/html' } }));
  await expect(verifyInstall(publicSite)).rejects.toThrow(/assets/);
});
