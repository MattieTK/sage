// @vitest-environment happy-dom
import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import { App } from '../src/client/app';
import { openLocalDB } from '../src/client/db';
import { SyncClient } from '../src/client/sync';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function setup(...ids: string[]) {
  vi.spyOn(SyncClient.prototype, 'start').mockResolvedValue();
  const app = new App();
  app.session.set({ user: null, current: ids[0], workspaces: ids.map(id => ({ id, name: id, role: 'owner' })) });
  return app;
}

it('saves edits made while a switch awaits the server only to the original outbox', async () => {
  const app = setup('first', 'second');
  await app.openWorkspace('first');
  const old = app.ws;
  vi.spyOn(app.syncClient!, 'pushNow').mockImplementationOnce(async () => {
    old.createCollection({ name: 'Private notes' });
  });
  await app.openWorkspace('second');
  await app.flush();
  const first = await openLocalDB('first');
  expect(await app.db.pendingOps()).toEqual([]);
  expect((await first.pendingOps())[0].op.f.name).toBe('Private notes');
  expect((await first.loadAll())[0].f.name).toBe('Private notes');
  expect(() => old.createCollection({ name: 'Late callback' })).toThrow(/read-only/);
  first.close();
  await app.closeWorkspace();
});

it('keeps the open workspace on screen and working until the next one is read', async () => {
  const app = setup('here', 'there');
  await app.openWorkspace('here');
  const seen: string[] = [];
  app.ready.subscribe(() => seen.push(`${app.ready.get()} ${app.workspaceId}`));
  const opening = app.openWorkspace('there');
  await Promise.resolve();
  expect(app.ready.get()).toBe(true);
  app.ws.createCollection({ name: 'Typed while it loads' });
  await opening;
  // one swap, with nothing in between that would show the sign-in page
  expect(seen).toEqual(['false here', 'true there']);
  expect(app.switching).toBe(false);
  await app.openWorkspace('here');
  expect(app.store.liveCollections().map(c => c.name)).toContain('Typed while it loads');
  await app.closeWorkspace();
});

it('stays in the workspace when another one won’t open, without reading its own copy again', async () => {
  const app = setup('stay', 'broken');
  await app.openWorkspace('stay');
  const { store } = app;
  const load = vi.spyOn(app as unknown as { loadReplica(id: string): Promise<unknown> }, 'loadReplica').mockRejectedValue(new Error('unreadable'));
  const failed = app.openWorkspace('broken');
  const back = app.openWorkspace('stay');
  await expect(failed).rejects.toThrow('unreadable');
  await back;
  expect(load).toHaveBeenCalledTimes(1);
  expect(app.store).toBe(store);
  expect(app.workspaceId).toBe('stay');
  expect(app.session.get().current).toBe('stay');
  app.ws.createCollection({ name: 'Still editable' });
  await app.closeWorkspace();
});

it('finishes a pending local save on close', async () => {
  const app = setup('closing');
  await app.openWorkspace('closing');
  app.ws.createCollection({ name: 'Last keystroke' });
  await app.closeWorkspace();
  const db = await openLocalDB('closing');
  expect(await db.countOps()).toBe(1);
  db.close();
});

it('includes every outstanding save if the tab is hidden while a second write is queued', async () => {
  const app = setup('slow-save');
  await app.openWorkspace('slow-save');
  const leave = vi.spyOn(app.syncClient!, 'leave');
  const put = app.db.putStates.bind(app.db);
  let started!: () => void;
  const writing = new Promise<void>(resolve => { started = resolve; });
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  vi.spyOn(app.db, 'putStates').mockImplementationOnce(async (...args) => {
    started();
    await blocked;
    await put(...args);
  });
  app.ws.createCollection({ name: 'Saving' });
  const first = app.flush();
  await writing;
  app.ws.createCollection({ name: 'Waiting' });
  const second = app.flush();
  app.ws.createCollection({ name: 'Typed just now' });
  app.leave();
  release();
  await Promise.all([first, second, app.flush()]);
  const pending = await app.db.pendingOps();
  app.leave();
  await app.closeWorkspace();
  expect(leave.mock.calls[0][0].map(op => op.f.name)).toEqual(['Saving', 'Waiting', 'Typed just now']);
  expect(leave.mock.calls[1][0]).toEqual([]);
  expect(pending.map(row => row.op)).toEqual(leave.mock.calls[0][0]);
});

it('orders overlapping opens and keeps the last request active', async () => {
  const app = setup('one', 'two', 'three');
  await app.openWorkspace('one');
  await Promise.all([app.openWorkspace('two'), app.openWorkspace('three')]);
  expect(app.workspaceId).toBe('three');
  expect(app.session.get().current).toBe('three');
  app.ws.createCollection({ name: 'Three' });
  await app.flush();
  const db = await openLocalDB('three');
  expect(await db.countOps()).toBe(1);
  db.close();
  await app.closeWorkspace();
});

it('can edit on reopening offline even when another device’s clock was ahead', async () => {
  const app = setup('ahead');
  const db = await openLocalDB('ahead');
  const t = HLC.format(Date.now() + 60_000, 1, 'other');
  await db.putStates([{ k: 'block', id: 'line', f: { text: 'Before', pageId: 'p' }, c: { text: t, pageId: t } }]);
  db.close();
  await app.openWorkspace('ahead');
  app.ws.updateBlock('line', { text: 'After' });
  expect(app.store.block('line')?.text).toBe('After');
  await app.flush();
  expect((await app.db.pendingOps())[0].op.t > t).toBe(true);
  await app.closeWorkspace();
});
