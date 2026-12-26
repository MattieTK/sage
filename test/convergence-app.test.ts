// The histories of convergence.test.ts through the whole app: two Apps, each with an IndexedDB of its own (the
// real, encrypted replica and outbox), closed and opened again offline, and the real server between them.
// It runs in Node, where the server's modules load, with a browser window's globals put in place for the app.
import 'fake-indexeddb/auto';
import { IDBFactory } from 'fake-indexeddb';
import { Window } from 'happy-dom';
import { afterEach, expect, it, vi } from 'vitest';
import type { App as AppType } from '../src/client/app';
import { agentEdit, canonical, edit, history, lostLines, Server, starter, Wire, type Device, type Step } from './fixtures/sync-world';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
const directory = vi.hoisted(() => ({ role: vi.fn(async () => 'member'), configure: vi.fn(async () => ({})) }));
vi.mock('../worker/objects', () => ({ directory: () => directory, backgroundAgent: () => directory }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const page = new Window({ url: 'https://sage.test/' });
vi.stubGlobal('window', page);
for (const name of ['document', 'localStorage', 'sessionStorage', 'location', 'history', 'matchMedia'] as const) vi.stubGlobal(name, page[name]);
const { WorkspaceDO } = await import('../worker/workspace-do');
const { App } = await import('../src/client/app');

afterEach(() => localStorage.clear());

async function world() {
  const server = new Server(WorkspaceDO);
  await starter(server);
  vi.stubGlobal('fetch', async () => Response.json({ error: 'Try later' }, { status: 503 }));
  /** the device whose app is running now: the one a new socket belongs to */
  let active: Device = 'a';
  const pushes: Record<Device, string[]> = { a: [], b: [] };
  vi.stubGlobal('WebSocket', class {
    static OPEN = 1;
    readyState = 0;
    onopen?: () => void;
    onmessage?: (e: { data: string }) => void;
    private device = active;
    private wire = new Wire(active);
    private turn = Promise.resolve();
    constructor() {
      this.wire.send = (s) => void queueMicrotask(() => this.wire.open && this.onmessage?.({ data: s }));
      queueMicrotask(() => {
        if (!this.wire.open) return;
        this.readyState = 1;
        server.wires.push(this.wire);
        this.onopen?.();
      });
    }
    send(s: string) {
      if (JSON.parse(s).t === 'push') pushes[this.device].push(s);
      this.turn = this.turn.then(() => server.workspace.webSocketMessage(this.wire as never, s));
    }
    close() {
      this.readyState = 3;
      this.wire.open = false;
    }
  });
  const disks = { a: new IDBFactory(), b: new IDBFactory() };
  const apps = {} as Record<Device, AppType>;
  const open = async (d: Device, offline = false) => {
    active = d;
    vi.stubGlobal('indexedDB', disks[d]);
    vi.stubGlobal('navigator', { onLine: !offline });
    const app = (apps[d] = new App());
    app.session.set({ user: { id: 'u_1', name: 'Ada' } as never, current: 'w1', workspaces: [{ id: 'w1', name: 'W', role: 'owner' }] });
    await app.openWorkspace('w1');
    // a reload starts with syncing on; the network being off is what keeps it offline
    if (offline) app.syncClient!.pause();
    vi.stubGlobal('navigator', { onLine: true });
  };
  const synced = async (d: Device) => {
    active = d;
    const app = apps[d];
    if (app.syncClient!.isPaused) app.syncClient!.resume();
    await vi.waitFor(async () => {
      await app.flush();
      expect([app.syncClient!.status, await app.db.countOps()]).toEqual(['synced', 0]);
    }, { timeout: 5000, interval: 5 });
  };
  const step = async (s: Step) => {
    if (s.do === 'wait') return void (await new Promise((r) => setTimeout(r, 2)));
    if (s.who === 'agent') return void (await agentEdit(server, s));
    const app = apps[(active = s.who)];
    if (s.do === 'pause' || s.do === 'cut') return app.syncClient!.pause();
    if (s.do === 'resume' || s.do === 'connect') return app.syncClient!.resume();
    if (s.do === 'resend') {
      const stray = new Wire(s.who);
      stray.open = false;
      for (const f of [...pushes[s.who]].reverse()) await server.workspace.webSocketMessage(stray as never, f);
      return;
    }
    if (s.do === 'reload') {
      const offline = app.syncClient!.isPaused;
      app.leave();
      await app.flush(); // closing while it reads the outbox is an error; a page going away just stops
      await app.closeWorkspace();
      return open(s.who, offline);
    }
    edit(app.ws, s);
  };
  await open('a');
  await open('b');
  await synced('a');
  await synced('b');
  return {
    server, apps, step,
    /** everyone online with nothing waiting, then every copy there is, from memory and from storage */
    async finish() {
      // twice: what one device sends last can still be on its way to the other
      for (const d of ['a', 'b', 'a', 'b'] as const) await synced(d);
      const want = canonical(await server.states());
      await vi.waitFor(() => { for (const d of ['a', 'b'] as const) expect(canonical(apps[d].store.allStates())).toEqual(want); }, { timeout: 5000, interval: 5 });
      for (const d of ['a', 'b'] as const) {
        await apps[d].closeWorkspace();
        await open(d, true);
        expect(canonical(apps[d].store.allStates())).toEqual(want);
      }
      const logged = server.log().length;
      for (const who of ['a', 'b'] as const) await step({ who, do: 'resend' });
      server.wake();
      expect(server.log()).toHaveLength(logged);
      expect(canonical(await server.states())).toEqual(want);
      return apps.a;
    },
    async stop() {
      for (const d of ['a', 'b'] as const) await apps[d].closeWorkspace();
      server.db.close();
    },
  };
}

it('keeps every line and every edit when a device that was offline had moved lines too', async () => {
  const w = await world();
  const steps: Step[] = [
    { who: 'a', do: 'pause' },
    { who: 'b', do: 'move', line: 'one', under: 'two' },
    { who: 'agent', do: 'text', line: 'one', text: 'One, by the agent' },
    { who: 'a', do: 'status', line: 'one', status: 'done' },
    { do: 'wait', ms: 1 },
    { who: 'a', do: 'move', line: 'two', under: 'one' },
    { who: 'a', do: 'reload' },
    { who: 'b', do: 'archive' },
    { who: 'b', do: 'resend' },
    { who: 'a', do: 'text', line: 'other', text: 'Written offline after a reload' },
  ];
  for (const s of steps) await w.step(s);
  const app = await w.finish();
  expect(app.ws.pageMarkdown('page', { frontmatter: false })).toBe('- [ ] Parent\n  - [ ] Two\n    - [x] One, by the agent\n- [ ] Written offline after a reload');
  expect(app.store.page('page')!.archivedAt).toBeTruthy();
  await w.stop();
});

it('replays two encrypted outboxes after offline restarts without losing a clear, a moved line or an agent edit', async () => {
  const w = await world();
  try {
    const initial = await w.server.tool('set_property', { page: 'page', property: 'stage', value: 'Draft' });
    expect(initial.ok).toBe(true);
    await vi.waitFor(() => {
      for (const app of Object.values(w.apps)) expect(app.store.page('page')?.props.stage).toBe('Draft');
    });
    for (const who of ['a', 'b'] as const) await w.step({ who, do: 'pause' });
    w.apps.a.ws.setProp('page', 'stage', null);
    w.apps.a.ws.deleteBlock('parent');
    w.apps.b.ws.setProp('page', 'owner', 'Bo');
    w.apps.b.ws.moveBlock('other', { pageId: 'page', parentId: 'one' });
    const result = await w.server.tool('set_property', { page: 'page', property: 'priority', value: 'High' });
    expect(result.ok).toBe(true);
    for (const who of ['a', 'b'] as const) {
      await w.step({ who, do: 'reload' });
      const pending = await w.apps[who].db.pendingOps();
      const patch = who === 'a' ? { 'prop:stage': null } : { 'prop:owner': 'Bo' };
      const edits = pending.filter(({ op }) => op.k === 'page' && op.id === 'page').map(({ op }) => op.f);
      expect(edits).toContainEqual(expect.objectContaining(patch));
      expect(w.apps[who].store.page('page')?.props).not.toHaveProperty('priority');
    }
    w.apps.a.ws.setProp('page', 'area', 'Launch');
    w.apps.b.ws.updateBlock('other', { text: 'Moved while offline' });
    const app = await w.finish();
    expect(app.store.page('page')?.props).toEqual({ owner: 'Bo', priority: 'High', area: 'Launch' });
    expect(app.store.flatten('page').map(({ block }) => [block.id, block.parentId, block.text])).toEqual([
      ['other', null, 'Moved while offline'],
    ]);
    expect(lostLines(app.store)).toEqual([]);
  } finally {
    await w.stop();
  }
});

it('ends the same everywhere, on disk too, whatever the order', async () => {
  // 46, 56 and 76 put lines inside each other
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 46, 56, 76]) {
    const w = await world();
    for (const s of history(seed)) await w.step(s);
    const app = await w.finish();
    expect(lostLines(app.store), `seed ${seed}`).toEqual([]);
    await w.stop();
  }
}, 30_000);
