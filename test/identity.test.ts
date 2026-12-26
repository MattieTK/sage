import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import type { Env } from '../worker/env';

it('keeps replicas, offline files, OAuth callbacks and issued tokens on the selected installation', async () => {
  vi.stubGlobal('__SAGE_NAMESPACE__', 'garden');
  vi.stubGlobal('__SAGE_TOKEN_PREFIX__', 'gdn_');
  try {
    const { isPersonalToken } = await import('../shared/identity');
    expect(isPersonalToken('gdn_issued')).toBe(true);
    expect(isPersonalToken('sage_new')).toBe(true);
    expect(isPersonalToken('other_unrelated')).toBe(false);

    const { githubCallbackRelay } = await import('../worker/deployment');
    const original = 'https://old.example.org';
    const url = new URL(original + '/api/auth/callback/github?code=test&state=abc');
    const req = new Request(url, { headers: { cookie: '__Secure-garden.state=abc.signature' } });
    const env = { DEPLOYMENT: 'public', PUBLIC_URL: 'https://current.example.org', PREVIOUS_PUBLIC_URL: original, PUBLIC_ALIAS: 'https://app.example.org' } as Env;
    expect(githubCallbackRelay(req, url, env)).toBeNull();
    expect(githubCallbackRelay(new Request(url), url, env)?.status).toBe(302);

    const { openLocalDB, deleteLocalDB } = await import('../src/client/db');
    const db = await openLocalDB('notes');
    const sw = runInNewContext(readFileSync('scripts/sw.js', 'utf8') + ';({ CACHE, deviceKey })', {
      __SAGE_NAMESPACE__: 'garden', indexedDB, self: { addEventListener() {} },
    });
    expect(sw.CACHE).toBe('garden-shell-v1');
    expect(await sw.deviceKey('notes')).toMatchObject({ extractable: false });
    db.close();
    await deleteLocalDB('notes');
    expect((await indexedDB.databases()).some(d => d.name === 'garden-notes')).toBe(false);
  } finally {
    vi.unstubAllGlobals();
  }
});
