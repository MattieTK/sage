// Two devices and an MCP agent editing one small outline, offline and on, through the real server, sync client,
// Workspace API and tools (test/fixtures/sync-world.ts). Whatever the order, no line may go missing.
// To try many more histories: CONVERGENCE_FROM=1000 CONVERGENCE_HISTORIES=5000 npx vitest run test/convergence.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { explain, history, lostLines, problems, run, START, World, type Step } from './fixtures/sync-world';

vi.mock('cloudflare:workers', () => ({ DurableObject: class { constructor(public ctx: unknown, public env: unknown) {} }, exports: {} }));
const directory = vi.hoisted(() => ({ role: vi.fn(async () => 'member'), configure: vi.fn(async () => ({})) }));
vi.mock('../worker/objects', () => ({ directory: () => directory, backgroundAgent: () => directory }));
vi.stubGlobal('WebSocketRequestResponsePair', class {});
const { WorkspaceDO } = await import('../worker/workspace-do');

beforeEach(() => void vi.useFakeTimers({ now: START }));
afterEach(() => void vi.useRealTimers());

/** the outline each copy shows, as `id<parent` in order; the same on every copy */
async function outline(steps: Step[], page = 'page') {
  const w = await run(WorkspaceDO, steps);
  const shown = [w.server.store(), w.devices.a.store, w.devices.b.store].map((s) => s.flatten(page).map(({ block }) => block.id + (block.parentId ? '<' + block.parentId : '')).join(' '));
  expect(new Set(shown).size).toBe(1);
  const found = await problems(w);
  w.stop();
  return { shown: shown[0], found, store: w.server.store() };
}

describe('two moves that would put lines inside each other', () => {
  it('keeps both lines, and every other edit, when one was made offline', async () => {
    const { shown, found, store } = await outline([
      { who: 'a', do: 'pause' },
      { who: 'b', do: 'move', line: 'one', under: 'two' },
      { who: 'agent', do: 'text', line: 'one', text: 'One, by the agent' },
      { who: 'a', do: 'status', line: 'one', status: 'done' },
      { who: 'a', do: 'move', line: 'two', under: 'one' },
      { who: 'a', do: 'reload' },
    ]);
    // A's was the later move: `two` is back where it was, holding `one` as B left it
    expect(shown).toBe('parent two<parent one<two other');
    expect(store.block('one')).toMatchObject({ text: 'One, by the agent', status: 'done' });
    expect(found).toEqual([]);
  });

  it('takes back the later move, whichever arrives first', async () => {
    const { shown, found } = await outline([
      { who: 'a', do: 'pause' },
      { who: 'a', do: 'move', line: 'one', under: 'two' },
      { who: 'b', do: 'move', line: 'two', under: 'one' },
    ]);
    expect(shown).toBe('parent two<parent one<two other');
    expect(found).toEqual([]);
  });

  it('puts the line back in its place among the others', async () => {
    const { shown, found } = await outline([
      { who: 'b', do: 'move', line: 'other', under: 'parent' },
      { do: 'wait', ms: 1500 },
      { who: 'a', do: 'pause' },
      { who: 'b', do: 'move', line: 'one', under: 'other' },
      { who: 'a', do: 'move', line: 'other', under: 'one' },
    ]);
    expect(shown).toBe('parent two<parent other<parent one<other');
    expect(found).toEqual([]);
  });

  it('puts the line back on its page, with the lines under it', async () => {
    const { shown, found, store } = await outline([
      { who: 'b', do: 'move', line: 'other', under: null, page: 'elsewhere' },
      { do: 'wait', ms: 1500 },
      { who: 'a', do: 'pause' },
      { who: 'b', do: 'move', line: 'other', under: 'one' },
      { who: 'a', do: 'move', line: 'parent', under: 'other' },
    ]);
    expect(shown).toBe('parent one<parent other<one two<parent');
    expect([...store.blocks.values()].map((b) => b.pageId)).toEqual(['page', 'page', 'page', 'page']);
    expect(found).toEqual([]);
  });

  it('undoing a move can’t close a loop either', async () => {
    const { shown, found } = await outline([
      { who: 'a', do: 'move', line: 'one', under: null },
      { do: 'wait', ms: 1500 },
      { who: 'agent', do: 'move', line: 'parent', under: 'one' },
      { do: 'wait', ms: 1500 },
      { who: 'a', do: 'undo' },
    ]);
    expect(shown).toBe('other one parent<one two<parent');
    expect(found).toEqual([]);
  });
});

describe('any order of edits, reloads, lost connections and repeated pushes', () => {
  const from = Number(process.env.CONVERGENCE_FROM ?? 1);
  const count = Number(process.env.CONVERGENCE_HISTORIES ?? 400);
  // devices whose clocks are right, five minutes behind and five ahead
  for (const skew of [0, -300_000, 300_000])
    it(`ends the same everywhere with nothing lost (clock off by ${skew / 60_000} min)`, async () => {
      for (let seed = from; seed < from + count / 3; seed++) {
        for (const steps of [history(seed), history(seed, { deletes: true, pages: true }), history(seed, { properties: true })]) {
          const w = await run(WorkspaceDO, steps, skew);
          const found = await problems(w);
          w.stop();
          if (found.length) throw new Error(`seed ${seed}: ${await explain(WorkspaceDO, steps, skew)}`);
        }
      }
    }, 600_000);
});

describe('concurrent edits', () => {
  it('keeps an unseen child through a split deletion, a lost acknowledgement and a replay', async () => {
    const w = new World(WorkspaceDO);
    try {
      await w.start();
      const { a, b } = w.devices;
      // Leave the first branch partly deleted at the 500-op push boundary.
      for (let i = 0; i < 500; i++) a.ws.createBlock({ pageId: 'page', parentId: 'one' }, { id: 'child-' + i });
      await w.drain();
      const before = w.server.log().length;
      a.ws.deleteBlock('parent');
      await w.step({ who: 'a', do: 'cut', lose: 'answer' });
      expect(w.server.log().slice(before).filter(op => op.f.deleted)).toHaveLength(500);
      expect(w.server.store().block('one')).toBeDefined();
      expect(lostLines(w.server.store())).toEqual([]);
      expect(await a.db.countOps()).toBeGreaterThan(500);
      await w.step({ who: 'a', do: 'reload' });
      b.ws.moveBlock('other', { pageId: 'page', parentId: 'one' });
      await w.wait(3000);
      expect(w.server.store().block('other')?.parentId).toBe('one');
      await w.drain();
      expect(w.server.store().flatten('page').map(({ block }) => block.id)).toEqual(['other']);
      expect(await problems(w)).toEqual([]);
    } finally {
      w.stop();
    }
  });

  it('keeps the whole branch with a parent that moved to another page', async () => {
    const { store, found, shown } = await outline([
      { who: 'a', do: 'pause' },
      { who: 'a', do: 'move', line: 'parent', under: 'other' },
      { who: 'b', do: 'move', line: 'other', under: null, page: 'elsewhere' },
      { do: 'wait', ms: 1500 },
    ], 'elsewhere');
    expect(shown).toBe('other parent<other one<parent two<parent');
    expect(store.blocksOfPage('page')).toEqual([]);
    expect(found).toEqual([]);
  });

  it('repairs branches left under deleted lines by older releases only once', async () => {
    const w = new World(WorkspaceDO);
    await w.start();
    const { server } = w;
    server.db.prepare("UPDATE entities SET data=json_set(data,'$.deleted',1) WHERE kind='block' AND id='parent'").run();
    const before = server.log().length;
    server.wake();
    expect(lostLines(server.store())).toEqual([]);
    expect(server.store().block('parent')).toBeUndefined();
    expect(Object.fromEntries(server.log().slice(before).map(op => [op.id, op.f]))).toEqual({
      one: { parentId: null }, two: { parentId: null },
    });
    server.wake();
    expect(lostLines(server.store())).toEqual([]);
    expect(server.log()).toHaveLength(before + 2);
    w.stop();
  });

  it('keeps a concurrent move visible when a deletion arrives last', async () => {
    const { store, found, shown } = await outline([
      { who: 'a', do: 'pause' },
      { who: 'a', do: 'delete', line: 'parent' },
      { who: 'agent', do: 'move', line: 'other', under: 'parent' },
    ]);
    expect(shown).toBe('other');
    expect(store.block('parent')).toBeUndefined();
    expect(found).toEqual([]);
  });

  it('keeps a whole branch visible when the move arrives after deletion', async () => {
    const { store, found, shown } = await outline([
      { who: 'a', do: 'pause' },
      { who: 'a', do: 'move', line: 'parent', under: 'other' },
      { who: 'agent', do: 'delete', line: 'other' },
      { who: 'agent', do: 'text', line: 'one', text: 'Keep this edit' },
      { who: 'a', do: 'reload' },
    ]);
    expect(shown).toBe('parent one<parent two<parent');
    expect(store.block('other')).toBeUndefined();
    expect(store.block('one')?.text).toBe('Keep this edit');
    expect(found).toEqual([]);
  });

  it('keeps both properties when a device and an agent edit different keys offline', async () => {
    const w = new World(WorkspaceDO);
    await w.start();
    await w.step({ who: 'a', do: 'pause' });
    await w.server.tool('set_property', { page: 'page', property: 'owner', value: 'Bea' });
    await vi.advanceTimersByTimeAsync(5);
    w.devices.a.ws.setProp('page', 'stage', 'Done');
    await w.drain();
    const { props } = w.server.store().page('page')!;
    const found = await problems(w);
    w.stop();
    expect(props).toEqual({ owner: 'Bea', stage: 'Done' });
    expect(found).toEqual([]);
  });

  it('refuses a device-only undo that would put lines inside each other', () => {
    const store = new Store();
    const clock = new HLC('local');
    const [me, agent] = ['local', 'agent:local:chat'].map((id) => new Workspace(store, clock, { id, name: id }, () => {}));
    const pageId = me.createPage({ title: 'Plan', collectionId: me.createCollection({ name: 'Notes' }).id }).id;
    const parent = me.createBlock({ pageId }, { text: 'Parent' }).id;
    const one = me.createBlock({ pageId, parentId: parent }, { text: 'One' }).id;
    me.moveBlock(one, { pageId, parentId: null });
    agent.moveBlock(parent, { pageId, parentId: one });
    const version = store.version;
    expect(me.undo()).toBe(false);
    expect(me.replayConflict).toBe(true);
    expect(store.version).toBe(version);
    expect(lostLines(store)).toEqual([]);
  });
});
