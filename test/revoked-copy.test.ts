// @vitest-environment happy-dom
// Losing access to a workspace deletes this device's copy of it, once the server has confirmed it.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { App } from '../src/client/app';
import { openLocalDB } from '../src/client/db';
import { SyncClient, type SyncEvents } from '../src/client/sync';

const ada = { id: 'ada', name: 'Ada', email: 'ada@example.com', handle: 'ada' };
const ref = (id: string, local?: boolean) => ({ id, name: id.toUpperCase(), role: 'member', ...(local && { local }) });
const exists = async (id: string) => (await indexedDB.databases()).some((d) => d.name === 'sage-' + id);
/** what the server answers to /api/me */
let answer: () => Promise<Response>;
const lists = (...ids: string[]) => (answer = async () => Response.json({ user: ada, workspaces: ids.map((id) => ref(id)), auth: {} }));

beforeEach(() => {
  vi.spyOn(SyncClient.prototype, 'start').mockResolvedValue();
  vi.stubGlobal('fetch', () => answer());
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  for (const d of await indexedDB.databases()) indexedDB.deleteDatabase(d.name!);
});

async function setup(open: string, ...ids: string[]) {
  const app = new App();
  app.session.set({ user: ada, current: open, workspaces: [...ids.map((id) => ref(id)), ref('local_x', true)] });
  for (const id of [...ids, 'local_x']) {
    const db = await openLocalDB(id);
    await db.setMeta('name', id);
    db.close();
    localStorage.setItem('sage.searches.' + id, '["secret plans"]');
  }
  await app.openWorkspace(open);
  const toast = vi.spyOn(app, 'toast').mockImplementation(() => undefined as never);
  return { app, toast };
}
const events = (app: App) => (app.syncClient as unknown as { on: SyncEvents }).on;

it('removed while it’s open: moves to another workspace, then deletes the copy and nothing else', async () => {
  const { app, toast } = await setup('team', 'team', 'mine');
  lists('mine');
  events(app).removed();
  expect(app.readOnly.get()).toBe(true); // at once, before the server confirms
  await vi.waitFor(async () => expect(await exists('team')).toBe(false));
  await vi.waitFor(() => expect(toast).toHaveBeenCalledOnce());
  expect(app.workspaceId).toBe('mine');
  expect(app.ready.get()).toBe(true);
  expect(app.session.get().workspaces.map((w) => w.id)).toEqual(['mine', 'local_x']);
  expect([await exists('mine'), await exists('local_x')]).toEqual([true, true]);
  expect(localStorage.getItem('sage.searches.team')).toBeNull();
  expect(localStorage.getItem('sage.searches.mine')).not.toBeNull();
  await app.closeWorkspace();
});

it('removed while the app was closed or on another workspace: deleted at the next account check', async () => {
  const { app, toast } = await setup('mine', 'mine', 'team');
  const team = await openLocalDB('team');
  await team.addOps([{ k: 'page', id: 'p', f: { title: 'Draft' }, t: '1' }]);
  team.close();
  lists('mine');
  expect(await app.refreshAccount()).toBe('ok');
  expect(await exists('team')).toBe(false);
  expect(app.workspaceId).toBe('mine');
  expect(toast.mock.calls[0][0]).toMatchObject({ title: expect.stringContaining('TEAM'), message: expect.stringContaining('hadn’t synced'), ttl: 0 });
  await app.closeWorkspace();
});

it('says so once when several account checks find out at the same time', async () => {
  const { app, toast } = await setup('team', 'team', 'mine');
  let n = 0;
  answer = async () => {
    await new Promise((r) => setTimeout(r, Math.floor(n++ / 4) * 40)); // four answers at once, and four once it's deleted
    return Response.json({ user: ada, workspaces: [ref('mine')], auth: {} });
  };
  await Promise.all(Array.from({ length: 8 }, () => app.refreshAccount()));
  expect(await exists('team')).toBe(false);
  expect(app.workspaceId).toBe('mine');
  expect(toast).toHaveBeenCalledOnce();
  expect(localStorage.getItem('sage.revoked')).toBeNull();
  await app.closeWorkspace();
});

it('keeps every copy until the server answers: offline, failing, signed out or behind a sign-in page', async () => {
  const { app } = await setup('team', 'team', 'mine');
  for (const bad of [async () => { throw new TypeError('offline'); }, async () => new Response('', { status: 503 }), async () => new Response('', { status: 401 }), async () => new Response('', { status: 403 }), async () => new Response('<html>'), async () => Response.json({ user: ada })] as (() => Promise<Response>)[]) {
    answer = bad;
    expect(await app.refreshAccount()).not.toBe('ok');
    expect([await exists('team'), await exists('mine')]).toEqual([true, true]);
    expect(app.session.get().workspaces).toHaveLength(3);
  }
  await app.closeWorkspace();
});

it('asks again when the server can’t confirm a removal straight away', async () => {
  const { app } = await setup('team', 'team', 'mine');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    answer = async () => new Response('', { status: 503 });
    events(app).removed();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0));
    expect(await exists('team')).toBe(true);
    lists('mine');
    await vi.advanceTimersByTimeAsync(30_000);
  } finally {
    vi.useRealTimers();
  }
  await vi.waitFor(async () => expect(await exists('team')).toBe(false));
  await app.closeWorkspace();
});

it('never touches copies this account didn’t list, such as the old private deployment’s at this address', async () => {
  const { app } = await setup('mine', 'mine');
  (await openLocalDB('w_private')).close();
  lists('mine');
  await app.refreshAccount();
  expect(await exists('w_private')).toBe(true);
  await app.closeWorkspace();
});

it('deletes downloads from before they were encrypted, for that workspace only', async () => {
  const { app } = await setup('mine', 'mine', 'team');
  const kept = new Set(['https://sage.test/files/team/a/plan.pdf', 'https://sage.test/files/mine/b/note.pdf', 'https://sage.test/assets/app.js']);
  const cache = { keys: async () => [...kept].map((url) => ({ url })), delete: async (r: { url: string }) => kept.delete(r.url) };
  vi.stubGlobal('caches', { keys: async () => ['shell'], open: async () => cache });
  lists('mine');
  await app.refreshAccount();
  expect([...kept]).toEqual(['https://sage.test/files/mine/b/note.pdf', 'https://sage.test/assets/app.js']);
  await app.closeWorkspace();
});

it('keeps a workspace created while the answer was on its way', async () => {
  const { app } = await setup('mine', 'mine');
  answer = async () => {
    const s = app.session.get();
    app.session.set({ ...s, workspaces: [...s.workspaces, ref('fresh')] });
    (await openLocalDB('fresh')).close();
    return Response.json({ user: ada, workspaces: [ref('mine')], auth: {} });
  };
  await app.refreshAccount();
  expect(await exists('fresh')).toBe(true);
  await app.closeWorkspace();
});

it('finishes a deletion that a reload interrupted, unless they were invited back', async () => {
  const { app } = await setup('mine', 'mine');
  for (const id of ['team', 'back']) (await openLocalDB(id)).close();
  localStorage.setItem('sage.revoked', JSON.stringify([ref('team'), ref('back')]));
  lists('mine', 'back');
  await app.refreshAccount();
  expect([await exists('team'), await exists('back')]).toEqual([false, true]);
  expect(localStorage.getItem('sage.revoked')).toBeNull();
  await app.closeWorkspace();
});

it('a workspace its owner deleted is reported once', async () => {
  const { app, toast } = await setup('team', 'team', 'mine');
  lists('mine');
  await app.workspaceGone('team');
  expect(await exists('team')).toBe(false);
  expect(toast).toHaveBeenCalledOnce();
  expect(toast.mock.calls[0][0].title).toBe('TEAM was deleted');
  await app.closeWorkspace();
});
