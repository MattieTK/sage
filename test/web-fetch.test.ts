import { afterEach, expect, it, vi } from 'vitest';
import { fetchWeb, webHosts } from '../worker/web-fetch';

const hosts = ['api.github.com'];
const url = 'https://api.github.com/repos/octocat/Hello-World/pulls?state=open';
const request = (args: Record<string, unknown> = { url }) => fetchWeb(args, hosts, true, () => {});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('only allows exact public DNS names and limits local workerd to the preset', () => {
  expect(webHosts(['GitHub.com', 'github.com', 'docs.example.org'], true)).toEqual(['github.com', 'docs.example.org']);
  for (const host of ['*', '*.github.com', 'https://github.com', 'github.com:443', 'localhost', 'db.internal', 'test.local',
    '127.0.0.1', '0x7f000001', '[::1]', 'github.com.', 'foo..com', 'github.com/@example.com', null]) {
    expect(() => webHosts([host], true)).toThrow();
  }
  expect(() => webHosts(['docs.example.org'], false)).toThrow(/preset/);
  expect(() => webHosts(Array(17).fill('example.org'), true)).toThrow();
});

it('rejects disallowed destinations and malformed fields before sending a request', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  for (const bad of ['http://api.github.com', 'https://api.github.com:8080/', 'https://api.github.com.attacker.org',
    'https://sub.api.github.com', 'https://@api.github.com', 'https://token@api.github.com', 'https://api.github.com@other.org',
    'https://127.0.0.1', 'https://[::1]', 'https://2130706433', 'data:text/plain,1', '/api/github', url + 'x'.repeat(2048)]) {
    await expect(request({ url: bad })).rejects.toThrow();
  }
  await expect(request({ url, fields: ['title', {}] })).rejects.toThrow();
  expect(fetch).not.toHaveBeenCalled();
});

it('sends a fresh anonymous GET and projects large JSON records before truncating', async () => {
  const fetch = vi.fn(async (_: string, _init: RequestInit) => Response.json([{ number: 1, title: 'Example', body: 'a'.repeat(20000) }, { number: 2 }]));
  vi.stubGlobal('fetch', fetch);
  const result = await request({ url: url + '#private', fields: ['number', 'title'], headers: { Authorization: 'secret' }, method: 'POST' });
  expect(result).toMatchObject({ url, status: 200, untrusted: true, truncated: false });
  expect(JSON.parse(result.text)).toEqual([{ number: 1, title: 'Example' }, { number: 2 }]);
  const [sent, init] = fetch.mock.calls[0];
  expect(sent).toBe(url);
  expect(init).toMatchObject({ method: 'GET', redirect: 'manual' });
  expect([...new Headers(init.headers).keys()].sort()).toEqual(['accept', 'user-agent']);
});

it('removes non-content HTML, decodes entities and caps text', async () => {
  const html = '<p>Hello &amp; <b>friends</b></p><script>bad()</script><style>red</style><div hidden><i>secret</i></div><p>' + 'a'.repeat(14000);
  vi.stubGlobal('fetch', async () => new Response(html, { headers: { 'content-type': 'text/html; charset=UTF-8' } }));
  const r = await request();
  expect(r.text).toMatch(/^Hello & friends\na+/);
  expect(r.text).toHaveLength(12000);
  expect(r.truncated).toBe(true);
});

it('refuses redirects, errors and binary responses without exposing their bodies', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.redirect('https://api.github.com/other'))
    .mockResolvedValueOnce(new Response('sensitive message', { status: 403 }))
    .mockResolvedValueOnce(new Response('bytes', { headers: { 'content-type': 'image/png' } }));
  vi.stubGlobal('fetch', fetch);
  await expect(request()).rejects.toThrow(/Redirect refused/);
  await expect(request()).rejects.toThrow(/^Site returned HTTP 403\. Only public pages are available\.$/);
  await expect(request()).rejects.toThrow(/Unsupported/);
  expect(fetch).toHaveBeenCalledTimes(3);
});

it('bounds streamed bytes even without Content-Length and cancels the reader', async () => {
  const cancel = vi.fn();
  const stream = new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(100000)); }, cancel });
  vi.stubGlobal('fetch', async () => new Response(stream, { headers: { 'content-type': 'text/plain' } }));
  await expect(request()).rejects.toThrow(/1 MiB/);
  expect(cancel).toHaveBeenCalledOnce();
});

it('aborts a stalled response', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', (_: string, init: RequestInit) => new Promise((_, reject) => {
    init.signal!.addEventListener('abort', () => reject(new Error('aborted')));
  }));
  const check = expect(request()).rejects.toThrow(/timed out/);
  await vi.advanceTimersByTimeAsync(10000);
  await check;
});
