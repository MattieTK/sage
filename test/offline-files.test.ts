import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it } from 'vitest';
import { deleteLocalDB, openLocalDB } from '../src/client/db';

const script = readFileSync('scripts/sw.js', 'utf8');

it('seals old cached files with no disposition, keeps images usable and treats active types as downloads', async () => {
  const id = 'old-cache';
  const replica = await openLocalDB(id);
  const image = new Request('https://example.test/files/old-cache/id/photo.png');
  const html = new Request('https://example.test/files/old-cache/id2/note.html');
  const rows = new Map([
    [image.url, new Response('private photo', { headers: { 'content-type': 'image/png' } })],
    [html.url, new Response('private page', { headers: { 'content-type': 'text/html' } })],
  ]);
  const key = (r: Request | string) => (typeof r === 'string' ? r : r.url);
  let corrupt = true;
  const cache = {
    keys: async () => Array.from(rows.keys()).map((u) => new Request(new URL(u, 'https://example.test'))),
    match: async (k: Request | string) => rows.get(key(k))?.clone(),
    put: async (k: string, v: Response) => rows.set(k, corrupt ? new Response('broken') : v),
    delete: async (k: Request | string) => rows.delete(key(k)),
  };
  const { attachment, upgradeFiles } = runInNewContext(script + ';({attachment, upgradeFiles})', {
    self: { addEventListener() {} },
    caches: { open: async () => cache },
    indexedDB,
    crypto,
    Blob,
    Response,
    URL,
    Headers,
    TextEncoder,
    TextDecoder,
    fetch: async () => {
      throw Error('Offline');
    },
  });
  await upgradeFiles();
  expect(rows.has(image.url)).toBe(true);
  corrupt = false;
  await upgradeFiles();
  expect(rows.size).toBe(2);
  for (const [address, body] of rows) {
    expect(address).toMatch(/^\/_local-file\/[0-9a-f]{64}$/);
    expect(await body.clone().text()).not.toContain('private');
  }
  const photo = await attachment(image, id);
  expect(await photo.text()).toBe('private photo');
  expect(photo.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  const outside = new Request(image.url, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
  expect((await attachment(outside, id)).status).toBe(403);
  expect(photo.headers.get('content-type')).toBe('image/png');
  const download = await attachment(html, id);
  expect(download.headers.get('content-disposition')).toBe('attachment');
  expect(download.headers.get('content-type')).toBe('application/octet-stream');
  expect(download.headers.get('content-security-policy')).toContain('sandbox');
  expect(download.headers.get('x-content-type-options')).toBe('nosniff');
  expect(await download.text()).toBe('private page');
  replica.close();
  await deleteLocalDB(id);
});
