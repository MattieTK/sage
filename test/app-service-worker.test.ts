import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';

const script = readFileSync('scripts/sw.js', 'utf8');

/** open '/' through the service worker, with the server answering `answer` and a copy of Sage kept on the device */
async function open(answer: Response | Error, { inApp = true, copy = true } = {}) {
  const shell = new Map<string, Response>(copy ? [['/', new Response('the copy')]] : []);
  const on: Record<string, (e: unknown) => void> = {};
  runInNewContext(script, {
    self: { addEventListener: (type: string, run: (e: unknown) => void) => (on[type] = run) },
    location: { origin: 'https://notes.example.com' },
    caches: {
      has: async (name: string) => inApp && name === 'sage-app',
      match: async (key: string) => shell.get(key)?.clone(),
      open: async () => ({ put: async (key: string, r: Response) => shell.set(key, r) }),
    },
    fetch: async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
    URL,
    Response,
  });
  let reply: Promise<Response> | undefined;
  on.fetch({ request: { url: 'https://notes.example.com/', method: 'GET', mode: 'navigate', destination: 'document' }, respondWith: (r: Promise<Response>) => (reply = r) });
  const r = await reply!;
  const body = r.type === 'opaqueredirect' ? 'the redirect' : await r.text();
  return { body, kept: await shell.get('/')?.clone().text() };
}
/** what a worker gets for a page that redirects, as Cloudflare Access does once a sign-in has run out */
const redirect = () => Object.defineProperties(new Response(null), { type: { value: 'opaqueredirect' }, ok: { value: false }, status: { value: 0 } });

it('opens the phone’s copy in the app when the sign-in ran out or the server is in trouble', async () => {
  expect(await open(redirect())).toEqual({ body: 'the copy', kept: 'the copy' });
  expect(await open(new Response('bad gateway', { status: 502 }))).toEqual({ body: 'the copy', kept: 'the copy' });
  expect(await open(new Error('offline'))).toEqual({ body: 'the copy', kept: 'the copy' });
});

it('lets the app deal with both while it has no copy', async () => {
  expect((await open(redirect(), { copy: false })).body).toBe('the redirect');
  expect((await open(new Response('bad gateway', { status: 502 }), { copy: false })).body).toBe('bad gateway');
});

it('leaves a browser to follow the redirect and show the error, and keeps neither', async () => {
  expect(await open(redirect(), { inApp: false })).toEqual({ body: 'the redirect', kept: 'the copy' });
  expect(await open(new Response('bad gateway', { status: 502 }), { inApp: false })).toEqual({ body: 'bad gateway', kept: 'the copy' });
});

it('keeps the newest page that opened', async () => {
  expect(await open(new Response('newer'))).toEqual({ body: 'newer', kept: 'newer' });
});

it('finds the files the app saved, whatever they vary by and whatever follows the name', async () => {
  const on: Record<string, (e: unknown) => void> = {};
  const origin = 'https://notes.example.com';
  runInNewContext(script, {
    self: { addEventListener: (type: string, run: (e: unknown) => void) => (on[type] = run) },
    location: { origin },
    // as a browser does: a copy saved by plain name and without an Origin answers only the same request, unless told otherwise
    caches: {
      match: async (r: { url: string; headers: Headers }, { ignoreVary = false, ignoreSearch = false } = {}) =>
        (ignoreVary || !r.headers.has('origin')) && (ignoreSearch || !r.url.includes('?')) ? new Response('the copy') : undefined,
    },
    fetch: async () => new Response('the server'),
    URL,
  });
  const get = async (path: string) => {
    let reply: Promise<Response> | undefined;
    on.fetch({ request: { url: origin + path, method: 'GET', mode: 'cors', destination: '', headers: new Headers({ origin }) }, respondWith: (r: Promise<Response>) => (reply = r) });
    return (await reply!).text();
  };
  expect(await get('/assets/index-abc.js')).toBe('the copy');
  expect(await get('/assets/tabler-icons-abc.woff2?v3.49.0')).toBe('the copy');
  // elsewhere a query can ask for something else
  expect(await get('/icon.svg?size=2')).toBe('the server');
});
