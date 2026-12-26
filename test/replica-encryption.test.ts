import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it } from 'vitest';
import { openLocalDB, deleteLocalDB } from '../src/client/db';

it('upgrades old replicas in place, including queued edits, blobs and sync checkpoints', async () => {
  const id = 'fixture';
  const name = 'sage-' + id;
  const old = await openDB(name, 2, {
    upgrade(db) {
      for (const table of ['entities', 'outbox', 'meta', 'uploads'])
        db.createObjectStore(table, { autoIncrement: table === 'outbox' });
    },
  });
  const op = { k: 'page' as const, id: 'one', f: { title: 'Pending edit' }, t: '123' };
  const state = { ...op, c: { title: '123' } };
  await old.put('entities', state, 'page:one');
  await old.put('outbox', op, 11);
  await old.put('meta', 15, 'seq');
  const upload = {
    id: 'file',
    workspaceId: id,
    name: 'sensitive.txt',
    url: 'example',
    type: 'text/plain',
    size: 7,
    createdAt: 1,
    blob: new Blob(['private'], { type: 'text/plain' }),
  };
  await old.put('uploads', upload, upload.id);
  old.close();
  const replica = await openLocalDB(id);
  expect(await replica.loadAll()).toEqual([state]);
  expect(await replica.pendingOps()).toEqual([{ key: 11, op }]);
  expect(await replica.getMeta('seq')).toBe(15);
  expect(await (await replica.uploads())[0].blob.text()).toBe('private');
  await Promise.all([replica.addOps([op]), replica.removeOps([11]), replica.setMeta('seq', 16)]);
  await replica.putStates([{ ...state, f: { title: 'new' } }]);
  await replica.putUpload(upload);
  replica.close();
  const raw = await openDB(name);
  expect((await raw.get('keys', 'device')).extractable).toBe(false);
  for (const table of ['entities', 'meta', 'uploads', 'outbox']) {
    const record = (await raw.getAll(table))[0];
    expect(Object.keys(record).sort()).toEqual(['data', 'iv', 'v']);
    expect(record.data).toBeInstanceOf(ArrayBuffer);
  }
  const reopened = await openLocalDB(id);
  expect((await reopened.pendingOps())[0].key).toBe(12);
  expect((await reopened.loadAll())[0].f.title).toBe('new');
  expect(await reopened.getMeta('seq')).toBe(16);
  const row = await raw.get('entities', 'page:one');
  await raw.put('entities', row, 'page:two');
  await expect(reopened.loadAll()).rejects.toThrow();
  reopened.close();
  await raw.delete('keys', 'device');
  await expect(openLocalDB(id)).rejects.toThrow(/unlock/);
  raw.close();
  await deleteLocalDB(id);
});
