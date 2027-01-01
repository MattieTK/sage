// The Files page's server side (worker/files.ts): listing a page at a time, deleting only what nothing uses, and
// who may. The fallback store runs the real WorkspaceDO against SQLite (node:sqlite) standing in for Durable
// Object storage, including a table from before uploads' details were recorded; R2 is a small fake.
import { describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
  exports: {},
}));
(globalThis as Record<string, unknown>).WebSocketRequestResponsePair ??= class {};

const { WorkspaceDO } = await import('../worker/workspace-do');
const { filesApi, r2Files, tableFiles, allowsFileRequest } = await import('../worker/files');
type FileStore = import('../worker/files').FileStore;

const WS = 'w_test';

/** a WorkspaceDO on an in-memory database; `setup` runs first, against the empty database */
function workspaceDO(setup?: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(':memory:');
  setup?.(db);
  const exec = (q: string, ...args: unknown[]) => {
    let rows: Record<string, unknown>[] = [];
    if (!args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))) db.exec(q);
    else rows = db.prepare(q).all(...(args as never[])).map((r) => ({ ...r }));
    // BLOBs come back as Uint8Array; Durable Object SQL gives ArrayBuffer
    for (const r of rows) for (const k in r) if (r[k] instanceof Uint8Array) r[k] = (r[k] as Uint8Array).slice().buffer;
    return Object.assign(rows[Symbol.iterator](), { toArray: () => rows });
  };
  const ctx = { storage: { sql: { exec }, transactionSync: <T>(fn: () => T) => fn() }, setWebSocketAutoResponse() {}, getWebSockets: () => [] };
  return { do: new WorkspaceDO(ctx as never, {} as never), db };
}

const bytes = (n: number) => new Uint8Array(n).fill(7).buffer;
const meta = (name: string, size: number) => ({ name, type: 'image/png', size, uploadedAt: 1_700_000_000_000, by: 'u1' });

function req(method: string, path: string, body?: unknown) {
  return [new Request('http://x' + path, { method, body: body ? JSON.stringify(body) : undefined, headers: { 'content-type': 'application/json' } }), new URL('http://x' + path)] as const;
}

async function call(store: FileStore, method: string, path: string, opts: { role?: string; body?: unknown; used?: string[] } = {}) {
  const [r, u] = req(method, path, opts.body);
  const res = await filesApi(r, u, { wsId: WS, role: opts.role ?? 'member', store, inUse: async (ids) => ids.filter((id) => opts.used?.includes(id)) });
  return { status: res!.status, body: (await res!.json()) as Record<string, unknown> };
}

describe('the Durable Object fallback', () => {
  it('records what was uploaded, and lists a page at a time', async () => {
    const { do: d } = workspaceDO();
    const store = tableFiles(d, WS);
    for (let i = 0; i < 5; i++) await store.put(`id-${i}/f${i}.png`, bytes(100 + i), meta(`f${i} (original).png`, 100 + i));
    const first = await store.list({ limit: 2 });
    expect(first.files.map((f) => f.key)).toEqual(['id-0/f0.png', 'id-1/f1.png']);
    expect(first.files[0]).toEqual({ key: 'id-0/f0.png', url: `/files/${WS}/id-0/f0.png`, name: 'f0 (original).png', type: 'image/png', size: 100, uploadedAt: 1_700_000_000_000, by: 'u1' });
    const second = await store.list({ cursor: first.cursor, limit: 2 });
    const third = await store.list({ cursor: second.cursor, limit: 2 });
    expect(second.files.map((f) => f.key)).toEqual(['id-2/f2.png', 'id-3/f3.png']);
    expect(third.files.map((f) => f.key)).toEqual(['id-4/f4.png']);
    expect(third.cursor).toBeNull();
    // a file bigger than one row's part keeps one entry, with its whole size
    await store.put('big/b.bin', bytes(2_500_000), meta('b.bin', 2_500_000));
    const all = await store.list({ limit: 100 });
    expect(all.files.find((f) => f.key === 'big/b.bin')?.size).toBe(2_500_000);
    expect(all.files.length).toBe(6);
    expect(await d.fileBytes()).toBe(2_500_510);
  });

  it('gives files kept before this their size from storage, and no uploader', async () => {
    const { do: d } = workspaceDO((db) => {
      db.exec('CREATE TABLE files (key TEXT NOT NULL, part INTEGER NOT NULL, type TEXT, data BLOB NOT NULL, PRIMARY KEY (key, part))');
      const ins = db.prepare('INSERT INTO files (key, part, type, data) VALUES (?, ?, ?, ?)');
      ins.run('old-1/report.pdf', 0, 'application/pdf', new Uint8Array(1_000_000));
      ins.run('old-1/report.pdf', 1, 'application/pdf', new Uint8Array(234));
      ins.run('old-2/pic.png', 0, 'image/png', new Uint8Array(10));
    });
    const { files } = await tableFiles(d, WS).list({ limit: 10 });
    expect(files).toEqual([
      { key: 'old-1/report.pdf', url: `/files/${WS}/old-1/report.pdf`, name: 'report.pdf', type: 'application/pdf', size: 1_000_234, uploadedAt: null, by: null },
      { key: 'old-2/pic.png', url: `/files/${WS}/old-2/pic.png`, name: 'pic.png', type: 'image/png', size: 10, uploadedAt: null, by: null },
    ]);
    expect(await d.fileBytes()).toBe(1_000_244);
    // and the file itself still reads back whole
    expect((await d.getFile('old-1/report.pdf'))?.data.byteLength).toBe(1_000_234);
  });

  it('writes a file’s first part once, with its details', async () => {
    const { do: d, db } = workspaceDO();
    // every write to a part-0 row: a follow-up UPDATE would make SQLite rewrite the whole ~1 MB part again
    db.exec(`CREATE TABLE part0_writes (op TEXT);
      CREATE TRIGGER part0_ins AFTER INSERT ON files WHEN NEW.part = 0 BEGIN INSERT INTO part0_writes VALUES ('insert'); END;
      CREATE TRIGGER part0_upd AFTER UPDATE ON files WHEN NEW.part = 0 BEGIN INSERT INTO part0_writes VALUES ('update'); END;`);
    const writes = () => db.prepare('SELECT op FROM part0_writes').all().map((r) => r.op);
    const store = tableFiles(d, WS);
    for (const [key, size] of [['one/a.png', 10], ['many/b.bin', 2_500_000]] as const) {
      db.exec('DELETE FROM part0_writes');
      await store.put(key, bytes(size), meta(key.split('/')[1], size));
      expect(writes()).toEqual(['insert']);
      const parts = db.prepare('SELECT part, name, size, uploaded_at, uploaded_by FROM files WHERE key = ? ORDER BY part').all(key);
      expect(parts.length).toBe(Math.max(1, Math.ceil(size / 1_000_000)));
      // the details sit on part 0 only
      expect(parts.slice(1).every((r) => r.name === null && r.size === null && r.uploaded_at === null && r.uploaded_by === null)).toBe(true);
      expect((await d.getFile(key))?.data.byteLength).toBe(size);
      expect((await d.getFile(key))?.type).toBe('image/png');
    }
    expect((await store.list({ limit: 10 })).files).toEqual([
      { key: 'many/b.bin', url: `/files/${WS}/many/b.bin`, name: 'b.bin', type: 'image/png', size: 2_500_000, uploadedAt: 1_700_000_000_000, by: 'u1' },
      { key: 'one/a.png', url: `/files/${WS}/one/a.png`, name: 'a.png', type: 'image/png', size: 10, uploadedAt: 1_700_000_000_000, by: 'u1' },
    ]);
    // replacing a file is one delete and one insert too
    db.exec('DELETE FROM part0_writes');
    await store.put('one/a.png', bytes(20), meta('a (2).png', 20));
    expect(writes()).toEqual(['insert']);
    expect((await store.list({ limit: 10 })).files[1]).toMatchObject({ name: 'a (2).png', size: 20 });
    expect(await d.fileBytes()).toBe(2_500_020);
  });

  it('deletes files for good', async () => {
    const { do: d } = workspaceDO();
    const store = tableFiles(d, WS);
    await store.put('a/a.png', bytes(3), meta('a.png', 3));
    await store.put('b/b.png', bytes(4), meta('b.png', 4));
    await store.delete(['a/a.png']);
    expect(await d.getFile('a/a.png')).toBeNull();
    expect(await d.fileBytes()).toBe(4);
    expect((await store.list({ limit: 10 })).files.map((f) => f.key)).toEqual(['b/b.png']);
  });

  it('knows which files the workspace still uses', async () => {
    const { do: d } = workspaceDO();
    await d.init({ id: WS, name: 'Test', owner: { id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }, seed: false });
    // a page with an image on it, written on a device and synced up
    const store = new Store();
    const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => []);
    const c = ws.createCollection({ name: 'Notes' });
    const p = ws.createPage({ collectionId: c.id, title: 'P' });
    ws.createBlock({ pageId: p.id }, { type: 'image', url: `/files/${WS}/used/a.png` });
    const states = store.allStates();
    await d.importStates(states as never, 'u1');
    expect(await d.filesInUse(WS, ['used', 'unused'])).toEqual(['used']);
  });
});

describe('R2', () => {
  /** enough of an R2 bucket: objects with metadata, listing by prefix with a cursor */
  function bucket() {
    const objects = new Map<string, { size: number; uploaded: Date; httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }>();
    return {
      objects,
      async put(key: string, data: ArrayBuffer, o: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }) {
        objects.set(key, { size: data.byteLength, uploaded: new Date(1_600_000_000_000), ...o });
      },
      async list({ prefix, cursor, limit }: { prefix: string; cursor?: string; limit: number }) {
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix)).sort();
        const start = cursor ? Number(cursor) : 0;
        const page = keys.slice(start, start + limit);
        const truncated = start + limit < keys.length;
        return { objects: page.map((key) => ({ key, ...objects.get(key)! })), truncated, cursor: truncated ? String(start + limit) : undefined };
      },
      async delete(keys: string[]) {
        for (const k of keys) objects.delete(k);
      },
    };
  }

  it('keeps an upload’s details beside it, and reads older objects from R2’s own', async () => {
    const b = bucket();
    const store = r2Files(b as never, WS);
    await store.put('id-1/café.png', bytes(5), meta('café (1).png', 5));
    // from before: no custom metadata
    b.objects.set(`${WS}/old/x.pdf`, { size: 42, uploaded: new Date(1_500_000_000_000), httpMetadata: { contentType: 'application/pdf' } });
    // another workspace's file never shows
    b.objects.set(`w_other/id-9/y.png`, { size: 1, uploaded: new Date() });
    const { files, cursor } = await store.list({ limit: 10 });
    expect(cursor).toBeNull();
    expect(files).toEqual([
      { key: 'id-1/café.png', url: `/files/${WS}/id-1/café.png`, name: 'café (1).png', type: 'image/png', size: 5, uploadedAt: 1_700_000_000_000, by: 'u1' },
      { key: 'old/x.pdf', url: `/files/${WS}/old/x.pdf`, name: 'x.pdf', type: 'application/pdf', size: 42, uploadedAt: 1_500_000_000_000, by: null },
    ]);
    // custom metadata is kept to ASCII
    expect(Object.values(b.objects.get(`${WS}/id-1/café.png`)!.customMetadata!).every((v) => /^[\x20-\x7e]*$/.test(v))).toBe(true);
    await store.delete(['id-1/café.png']);
    expect(b.objects.has(`${WS}/id-1/café.png`)).toBe(false);
    expect(b.objects.has('w_other/id-9/y.png')).toBe(true);
  });

  it('counts every page of object sizes for just this workspace, including old files', async () => {
    const { storedBytes } = await import('../worker/file-quota');
    const b = bucket();
    for (let n = 0; n < 1010; n++) b.objects.set(WS + '/' + n, { size: 3, uploaded: new Date() });
    b.objects.set(WS + '2/a', { size: 20, uploaded: new Date() });
    expect(await storedBytes(WS, b as never)).toBe(3030);
  });

  it('pages through a long list', async () => {
    const b = bucket();
    const store = r2Files(b as never, WS);
    for (let i = 0; i < 7; i++) await store.put(`id-${i}/f.png`, bytes(1), meta('f.png', 1));
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: Awaited<ReturnType<FileStore['list']>> = await store.list({ cursor, limit: 3 });
      seen.push(...page.files.map((f) => f.key));
      cursor = page.cursor;
    } while (cursor);
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => `id-${i}/f.png`));
  });
});

describe('the files routes', () => {
  async function seeded() {
    const { do: d } = workspaceDO();
    const store = tableFiles(d, WS);
    for (const id of ['a', 'b', 'c']) await store.put(`${id}/${id}.png`, bytes(10), meta(`${id}.png`, 10));
    return store;
  }

  it('lists for everyone in the workspace, readers too, a page at a time', async () => {
    const store = await seeded();
    const one = await call(store, 'GET', '/files?limit=2', { role: 'reader' });
    expect(one.status).toBe(200);
    expect((one.body.files as unknown[]).length).toBe(2);
    const two = await call(store, 'GET', `/files?limit=2&cursor=${encodeURIComponent(one.body.cursor as string)}`, { role: 'reader' });
    expect((two.body.files as { key: string }[]).map((f) => f.key)).toEqual(['c/c.png']);
    expect(two.body.cursor).toBeNull();
  });

  it('lets admins and members delete, never readers', async () => {
    const store = await seeded();
    const reader = await call(store, 'DELETE', '/files', { role: 'reader', body: { urls: [`/files/${WS}/a/a.png`] } });
    expect(reader).toMatchObject({ status: 403, body: { code: 'read_only' } });
    expect((await store.list({ limit: 10 })).files.length).toBe(3);
    const member = await call(store, 'DELETE', '/files', { role: 'member', body: { urls: [`/files/${WS}/a/a.png`, `/files/${WS}/b/b.png`] } });
    expect(member).toEqual({ status: 200, body: { deleted: 2 } });
    const admin = await call(store, 'DELETE', '/files', { role: 'admin', body: { urls: [`/files/${WS}/c/c.png`] } });
    expect(admin.status).toBe(200);
    expect((await store.list({ limit: 10 })).files).toEqual([]);
  });

  it('refuses a file of another workspace, and anything that isn’t a file’s address', async () => {
    const store = await seeded();
    const other = await call(store, 'DELETE', '/files', { body: { urls: [`/files/${WS}/a/a.png`, '/files/w_other/a/a.png'] } });
    expect(other).toMatchObject({ status: 403, body: { code: 'other_workspace' } });
    expect((await call(store, 'DELETE', '/files', { body: { urls: ['/etc/passwd'] } })).status).toBe(400);
    expect((await call(store, 'DELETE', '/files', { body: {} })).status).toBe(400);
    // nothing went, not even the file of this workspace asked for alongside
    expect((await store.list({ limit: 10 })).files.length).toBe(3);
  });

  it('refuses to delete a file something still uses', async () => {
    const store = await seeded();
    const res = await call(store, 'DELETE', '/files', { body: { urls: [`/files/${WS}/a/a.png`, `/files/${WS}/b/b.png`] }, used: ['b'] });
    expect(res).toMatchObject({ status: 409, body: { code: 'in_use', inUse: ['b'] } });
    expect((await store.list({ limit: 10 })).files.length).toBe(3);
  });
});

it('rejects hotlinks even from a sibling or without a referrer, while allowing bookmarks and CLI clients', async () => {
  const origin = 'https://sage.example';
  const allowed = (headers: Record<string, string>) => allowsFileRequest(new Headers(headers), origin);
  expect(allowed({ 'Sec-Fetch-Site': 'same-origin', Referer: origin + '/page' })).toBe(true);
  expect(allowed({ 'Sec-Fetch-Site': 'none' })).toBe(true);
  expect(allowed({})).toBe(true);
  expect(allowed({ 'Sec-Fetch-Site': 'cross-site' })).toBe(false);
  expect(allowed({ 'Sec-Fetch-Site': 'same-site' })).toBe(false);
  expect(allowed({ Origin: 'null' })).toBe(false);
  expect(allowed({ Origin: 'https://evil.example' })).toBe(false);
  expect(allowed({ Referer: 'https://sage.example.other.test/' })).toBe(false);
  expect(allowed({ Referer: 'malformed' })).toBe(false);
  const { fileHeaders } = await import('../shared/files');
  expect(fileHeaders('image/png', 'photo.png')['Cross-Origin-Resource-Policy']).toBe('same-origin');
});
