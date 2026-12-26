// Two devices, an MCP agent and the server, joined by a network the test controls. The WorkspaceDO (on
// SQLite), the SyncClient, the Workspace API and the agent tools are the real ones; the sockets, the clock and
// (here) the device's database stand in. A history is a plain list of steps, so a failing one can be cut down
// and replayed. Tests that use this mock `cloudflare:workers` and `worker/objects` first (see
// convergence.test.ts).
import { DatabaseSync } from 'node:sqlite';
import { vi } from 'vitest';
import { archivePages, unarchivePages } from '../../shared/archive';
import { HLC } from '../../shared/hlc';
import { coalesceOps } from '../../shared/ops';
import { isProp, propName } from '../../shared/page-props';
import { Store, type EntityState } from '../../shared/store';
import type { Block, Op } from '../../shared/types';
import { Workspace } from '../../shared/workspace';
import type { LocalDB } from '../../src/client/db';
import { SyncClient } from '../../src/client/sync';
import type { WorkspaceDO } from '../../worker/workspace-do';

export const START = 1_800_000_000_000;
export const LINES = ['parent', 'one', 'two', 'other'] as const;
export type Line = (typeof LINES)[number];
export type Who = 'a' | 'b' | 'agent';
export type Device = 'a' | 'b';

export type Step =
  | { who: Who; do: 'property'; key: string; value: string | null }
  | { who: Who; do: 'text'; line: Line; text: string }
  | { who: Who; do: 'status'; line: Line; status: 'done' | 'inprogress' }
  | { who: Who; do: 'fold'; line: Line }
  | { who: Who; do: 'move'; line: Line; under: Line | null; page?: 'page' | 'elsewhere' }
  | { who: Who; do: 'archive' | 'unarchive' }
  | { who: Who; do: 'delete'; line: Line }
  | { who: Device; do: 'indent' | 'outdent'; line: Line }
  | { who: Device; do: 'undo' | 'redo' }
  /** close the app (as a page being hidden does) and open it again from what the device saved */
  | { who: Device; do: 'reload' }
  /** airplane mode in the app */
  | { who: Device; do: 'pause' | 'resume' }
  /** the connection drops as a push goes out: before the server gets it, or before its answer comes back */
  | { who: Device; do: 'cut'; lose: 'push' | 'answer' }
  | { who: Device; do: 'connect' }
  /** everything the server has ever been sent by this device arrives once more, last first */
  | { who: Device; do: 'resend' }
  | { do: 'wait'; ms: number };

const noop = () => {};

// ---------------- server ----------------

export function sqliteContext(db = new DatabaseSync(':memory:'), sockets: () => unknown[] = () => []) {
  const sql = {
    exec(q: string, ...args: unknown[]) {
      const rows = !args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, '')) ? (db.exec(q), []) : db.prepare(q).all(...(args as never[]));
      return Object.assign(rows, { toArray: () => rows.map((r) => ({ ...(r as object) })) });
    },
  };
  return { id: 'o', storage: { sql, transactionSync: <T>(f: () => T) => f(), getAlarm: async () => null, setAlarm: noop }, getWebSockets: sockets, setWebSocketAutoResponse: noop, waitUntil: noop };
}

/** the server's end of a connection, and the frames on their way in each direction */
export class Wire {
  open = true;
  toServer: string[] = [];
  toClient: string[] = [];
  private attachment: unknown = { sid: 's', userId: 'u_1', name: 'Ada', role: 'member', at: 0 };
  constructor(public device: string) {}
  deserializeAttachment = () => this.attachment;
  serializeAttachment = (a: unknown) => void (this.attachment = structuredClone(a));
  close = noop;
  send = (s: string) => void (this.open && this.toClient.push(s));
}

export class Server {
  wires: Wire[] = [];
  readonly db = new DatabaseSync(':memory:');
  workspace!: WorkspaceDO;
  constructor(private Class: typeof WorkspaceDO) {
    this.wake();
  }
  /** a cold start: a new object over the same storage */
  wake() {
    this.workspace = new this.Class(sqliteContext(this.db, () => this.wires.filter((w) => w.open)) as never, {} as never);
  }
  states = () => this.workspace.exportStates();
  store = () => (this.workspace as unknown as { load(): Store }).load();
  log() {
    return this.db.prepare('SELECT kind AS k, id, fields, t, actor AS a FROM oplog ORDER BY n').all().map((r) => ({ ...r, f: JSON.parse(String(r.fields)) })) as unknown as Op[];
  }
  tool(name: string, args: Record<string, unknown>) {
    return this.workspace.runTool(name, args, { id: 'agent:u_1:claude', name: 'Claude', isAgent: true }, false);
  }
}

/** a page with a parent, its two children and a line beside them, and an empty page */
export async function starter(server: Server) {
  await server.workspace.init({ id: 'w1', name: 'W', owner: { id: 'u_1', name: 'Ada', role: 'owner', handle: 'ada' } as never, seed: false });
  const store = new Store();
  const ws = new Workspace(store, new HLC('start'), { id: 'u_1', name: 'Ada' }, noop);
  const c = ws.createCollection({ id: 'notes', name: 'Notes', views: [] });
  ws.createPage({ id: 'page', collectionId: c.id, title: 'Plan' });
  ws.createPage({ id: 'elsewhere', collectionId: c.id, title: 'Elsewhere' });
  ws.createBlock({ pageId: 'page' }, { id: 'parent', text: 'Parent', type: 'task' });
  ws.createBlock({ pageId: 'page', parentId: 'parent' }, { id: 'one', text: 'One', type: 'task' });
  ws.createBlock({ pageId: 'page', parentId: 'parent' }, { id: 'two', text: 'Two', type: 'task' });
  ws.createBlock({ pageId: 'page' }, { id: 'other', text: 'Other', type: 'task' });
  await server.workspace.importStates(structuredClone(store.allStates()), 'u_1');
}

// ---------------- devices ----------------

function memoryDB() {
  const entities = new Map<string, EntityState>();
  const outbox = new Map<number, Op>();
  const meta = new Map<string, unknown>();
  let key = 0;
  const add = (ops: Op[]) => ops.forEach((o) => outbox.set(++key, structuredClone(o)));
  return {
    loadAll: async () => structuredClone([...entities.values()]),
    putStates: async (states: EntityState[], ops: Op[] = []) => (states.forEach((s) => entities.set(s.k + ':' + s.id, structuredClone(s))), add(ops)),
    addOps: async (ops: Op[]) => add(ops),
    pendingOps: async (limit = 500) => [...outbox].slice(0, limit).map(([key, op]) => ({ key, op: structuredClone(op) })),
    removeOps: async (keys: number[]) => keys.forEach((k) => outbox.delete(k)),
    replaceOps: async (keys: number[], ops: Op[]) => (keys.forEach((k) => outbox.delete(k)), add(ops)),
    countOps: async () => outbox.size,
    getMeta: async (k: string) => structuredClone(meta.get(k)),
    setMeta: async (k: string, v: unknown) => void meta.set(k, structuredClone(v)),
  } as unknown as LocalDB;
}

const quiet = { status: noop, members: noop, presence: noop, workspace: noop, unauthorized: noop, removed: noop, deleted: noop, diag: noop, refused: noop, redated: noop };

/** what App does around a replica: saves local edits 120 ms after the first, then nudges the sync client */
class Replica {
  readonly db = memoryDB();
  store!: Store;
  ws!: Workspace;
  client!: SyncClient;
  written: Op[] = [];
  private queue: Op[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private opened = 0;
  constructor(public name: Device, private skew: number) {}

  async open() {
    const clock = new HLC(this.name + ++this.opened);
    (clock as unknown as { skew: number }).skew = this.skew;
    this.store = new Store();
    this.store.observer = (t) => clock.observe(t);
    this.store.mergeStates(await this.db.loadAll(), 'load');
    this.ws = new Workspace(this.store, clock, { id: 'u_1', name: 'Ada' }, (ops) => {
      this.written.push(...structuredClone(ops));
      this.queue.push(...ops);
      this.timer ??= setTimeout(() => void this.save(), 120);
    });
    this.client = new SyncClient('w1@' + this.name, this.store, this.db, this.name, quiet, clock);
    await this.client.start();
  }
  async save() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (!this.queue.length) return;
    const ops = coalesceOps(this.queue);
    this.queue = [];
    const touched = new Map(ops.map((o) => [o.k + ':' + o.id, this.store.state(o.k, o.id)!]));
    await this.db.putStates([...touched.values()], ops);
    this.client.nudge(ops);
  }
  async reload() {
    this.client.leave(this.queue);
    await this.save();
    this.client.stop();
    await this.open();
  }
}

/** one edit, as the app makes it */
export function edit(ws: Workspace, s: Step) {
  switch (s.do) {
    case 'property': return ws.setProp('page', s.key, s.value);
    case 'text': return void ws.updateBlock(s.line, { text: s.text });
    case 'status': return ws.setTaskStatus(s.line, s.status);
    case 'fold': return void ws.updateBlock(s.line, { collapsed: true });
    case 'move': return ws.moveBlock(s.line, { pageId: s.under ? ws.store.block(s.under)?.pageId ?? 'page' : s.page ?? 'page', parentId: s.under });
    case 'indent': return void ws.indent(s.line);
    case 'outdent': return void ws.outdent(s.line);
    case 'delete': return ws.deleteBlock(s.line);
    case 'archive': return void archivePages(ws, ['page']);
    case 'unarchive': return void unarchivePages(ws, ['page']);
    case 'undo': return void ws.undo();
    case 'redo': return void ws.redo();
  }
}

/** one edit, as an agent makes it over MCP; whether the tool took it */
export async function agentEdit(server: Server, s: Step): Promise<boolean> {
  const call = async (name: string, args: Record<string, unknown>) => (await server.tool(name, args)).ok;
  switch (s.do) {
    case 'property': return call('set_property', { page: 'page', property: s.key, value: s.value });
    case 'text': return call('update_block', { block: s.line, text: s.text });
    case 'status': return call('set_task_status', { block: s.line, status: s.status });
    case 'fold': return call('update_block', { block: s.line, collapsed: true });
    case 'move': return call('move_block', { block: s.line, ...(s.under ? { parentBlock: s.under } : { page: s.page ?? 'page' }) });
    case 'delete': return call('delete_block', { block: s.line });
    case 'archive':
    case 'unarchive': return call('archive_page', { page: 'page', unarchive: s.do === 'unarchive' });
  }
  throw new Error('An agent can’t ' + s.do);
}

// ---------------- the world ----------------

export class World {
  server: Server;
  devices: Record<Device, Replica>;
  private up: Record<Device, boolean> = { a: true, b: true };
  private waiting: { device: Device; open: () => void }[] = [];
  private links = new Map<Wire, { onmessage?: (e: { data: string }) => void; readyState: number; onclose?: (e: { code: number; reason: string }) => void }>();
  private sent: Record<Device, string[]> = { a: [], b: [] };

  constructor(Class: typeof WorkspaceDO, public skew = 0) {
    this.server = new Server(Class);
    this.devices = { a: new Replica('a', skew), b: new Replica('b', 0) };
    const world = this;
    vi.stubGlobal('window', { addEventListener: noop, removeEventListener: noop });
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('location', { protocol: 'https:', host: 'sage.test' });
    vi.stubGlobal('fetch', async () => Response.json({ error: 'Try later' }, { status: 503 }));
    vi.stubGlobal('WebSocket', class {
      static OPEN = 1;
      readyState = 0;
      onopen?: () => void;
      onmessage?: (e: { data: string }) => void;
      onclose?: (e: { code: number; reason: string }) => void;
      private wire?: Wire;
      constructor(url: string) {
        const device = /w1@(\w)/.exec(url)![1] as Device;
        const open = () => {
          if (this.readyState) return;
          this.readyState = 1;
          this.wire = new Wire(device);
          world.server.wires.push(this.wire);
          world.links.set(this.wire, this);
          this.onopen?.();
        };
        if (world.up[device]) queueMicrotask(open);
        else world.waiting.push({ device, open });
      }
      send(s: string) {
        this.wire!.toServer.push(s);
        if (JSON.parse(s).t === 'push') world.sent[device(this.wire!)].push(s);
      }
      close() {
        this.readyState = 3;
        if (this.wire) this.wire.open = false;
      }
    });
    const device = (w: Wire) => w.device as Device;
  }

  async start() {
    await starter(this.server);
    await this.devices.a.open();
    await this.devices.b.open();
    await this.wait(3000);
  }

  /** let time pass, carrying frames both ways (in order: it's one socket) until none are left */
  async wait(ms: number) {
    for (const until = Date.now() + ms; ; ) {
      await this.carry();
      if (Date.now() >= until) return;
      await vi.advanceTimersByTimeAsync(Math.min(100, until - Date.now()));
    }
  }
  private async carry() {
    for (let busy = true; busy; ) {
      busy = false;
      await vi.advanceTimersByTimeAsync(0);
      for (const w of this.server.wires) {
        for (let s; w.open && (s = w.toServer.shift()); busy = true) await this.server.workspace.webSocketMessage(w as never, s);
        for (let s; w.open && (s = w.toClient.shift()); busy = true) {
          this.links.get(w)!.onmessage?.({ data: s });
          await vi.advanceTimersByTimeAsync(0);
        }
      }
      this.server.wires = this.server.wires.filter((w) => w.open);
    }
  }

  private cut(d: Device) {
    this.up[d] = false;
    for (const w of this.server.wires.filter((w) => w.device === d && w.open)) {
      const link = this.links.get(w)!;
      w.open = false;
      link.readyState = 3;
      link.onclose?.({ code: 1006, reason: '' });
    }
  }

  async step(s: Step): Promise<void> {
    if (s.do === 'wait') return this.wait(s.ms);
    await vi.advanceTimersByTimeAsync(7);
    if (s.who === 'agent') return void ((await agentEdit(this.server, s)) || this.refused++);
    const d = this.devices[s.who];
    const { ws, store } = d;
    switch (s.do) {
      case 'text': {
        edit(ws, s);
        // an edit is always later than what its author had in front of them
        if (store.blocks.get(s.line)!.text !== s.text) this.broken.add('an edit lost to something older');
        return;
      }
      case 'undo':
      case 'redo': {
        const clocks = structuredClone(store.clocks);
        const from = d.written.length;
        edit(ws, s);
        for (const op of d.written.slice(from)) for (const f of Object.keys(op.f)) {
          // The compatibility projection includes other writers' keys, with their clocks intact.
          if (op.k === 'page' && f === 'props' && Object.keys(op.f).some(isProp)) continue;
          const last = clocks.get(op.k + ':' + op.id)?.[f];
          if (!/^(updated|created)/.test(f) && last && !last.endsWith('-' + ws.clock.node)) this.broken.add(`${s.do} wrote over someone else’s edit`);
        }
        return;
      }
      case 'reload': return d.reload();
      case 'pause': return d.client.pause();
      case 'resume': return d.client.resume();
      case 'cut': {
        await d.save();
        void d.client.pushNow();
        await vi.advanceTimersByTimeAsync(0);
        if (s.lose === 'answer') for (const w of this.server.wires.filter((w) => w.device === s.who && w.open)) for (let f; (f = w.toServer.shift()); ) await this.server.workspace.webSocketMessage(w as never, f);
        return this.cut(s.who);
      }
      case 'connect': {
        this.up[s.who] = true;
        for (const w of this.waiting.splice(0)) this.up[w.device] ? w.open() : this.waiting.push(w);
        return;
      }
      case 'resend': return this.resend(s.who);
      default: return edit(ws, s);
    }
  }

  async resend(d: Device) {
    const stray = new Wire(d);
    stray.open = false; // nobody hears the answers
    for (const f of [...this.sent[d]].reverse()) await this.server.workspace.webSocketMessage(stray as never, f);
  }

  /** promises broken on the way, whatever the end state */
  broken = new Set<string>();
  /** agent calls the tools turned down (moving a line inside itself, say) */
  refused = 0;
  /** everyone back online, and every queue empty */
  async drain() {
    for (const who of ['a', 'b'] as const) {
      await this.step({ who, do: 'connect' });
      await this.step({ who, do: 'resume' });
    }
    for (let i = 0; i < 20; i++) {
      await this.wait(3000);
      if (!(await this.devices.a.db.countOps()) && !(await this.devices.b.db.countOps()) && this.devices.a.client.status === 'synced' && this.devices.b.client.status === 'synced') return;
    }
    throw new Error('queues never drained');
  }

  stop() {
    this.devices.a.client.stop();
    this.devices.b.client.stop();
    this.server.db.close();
  }
}

// ---------------- what must hold ----------------

export function canonical(states: EntityState[]) {
  const sorted = (o: object) => Object.fromEntries(Object.entries(o).sort(([x], [y]) => (x < y ? -1 : 1)));
  return states.map(({ k, id, f, c }) => ({ k, id, f: sorted(f), c: sorted(c) })).sort((x, y) => (x.k + x.id < y.k + y.id ? -1 : 1));
}

/** live lines that no page's outline shows, and why */
export function lostLines(store: Store): { id: string; why: 'loop' | 'under a deleted line' }[] {
  const shown = new Set([...store.pages.keys()].flatMap((p) => store.flatten(p).map((x) => x.block.id)));
  return [...store.blocks.values()].filter((b) => !b.deleted && !shown.has(b.id)).map((b) => {
    const seen = new Set<string>();
    let at: Block | undefined = b;
    while (at?.parentId && !seen.has(at.id)) (seen.add(at.id), (at = store.block(at.parentId)));
    return { id: b.id, why: at ? 'loop' as const : 'under a deleted line' as const };
  });
}

/** Everything wrong with a finished history, as short names; [] when nothing is. */
export async function problems(w: World): Promise<string[]> {
  const out: string[] = [...w.broken];
  const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
  const server = canonical(await w.server.states());
  for (const d of Object.values(w.devices)) {
    if (!same(canonical(d.store.allStates()), server)) out.push(`${d.name} differs from the server`);
    if (!same(canonical(await d.db.loadAll()), server)) out.push(`${d.name}'s saved copy differs from the server`);
  }
  // the documented winner of every field: the write with the latest clock, whoever made it
  const writes = [...w.devices.a.written, ...w.devices.b.written, ...w.server.log()];
  const best = new Map<string, { t: string; v: unknown }>();
  for (const op of writes) for (const [f, v] of Object.entries(op.f)) {
    // props is a projection of the independently clocked prop:<key> fields.
    if (op.k === 'page' && f === 'props' && Object.keys(op.f).some(isProp)) continue;
    const key = `${op.k}:${op.id}:${f}`;
    if ((best.get(key)?.t ?? '') < op.t) best.set(key, { t: op.t, v });
  }
  const store = w.server.store();
  for (const [key, { v, t }] of best) {
    const [k, id, ...field] = key.split(':');
    const f = field.join(':');
    if (k !== 'block' && id !== 'page') continue;
    if (k === 'page' && f === 'props') {
      // Start at the last full write and apply only the winning edit to each key.
      const expected = new Map(Object.entries(v ?? {}));
      const prefix = `page:${id}:`;
      for (const [name, edit] of best) {
        if (!name.startsWith(prefix) || !isProp(name.slice(prefix.length)) || edit.t <= t) continue;
        const property = propName(name.slice(prefix.length));
        if (edit.v == null) expected.delete(property);
        else expected.set(property, edit.v);
      }
      const props = store.pages.get(id)?.props ?? {};
      if (Object.keys(props).length !== expected.size || [...expected].some(([name, value]) => !same(props[name], value))) out.push(`${key} lost a property edit`);
      continue;
    }
    if (k === 'page' && isProp(f) && t <= (best.get(`page:${id}:props`)?.t ?? '')) continue;
    if (!same(store.state(k as Op['k'], id)!.f[f] ?? null, v ?? null)) out.push(`${key} isn't its latest write`);
  }
  for (const why of new Set(lostLines(store).map((l) => l.why))) out.push(`lost line: ${why}`);
  if ([...store.blocks.values()].some((b) => !b.deleted && b.parentId && store.block(b.parentId) && store.block(b.parentId)!.pageId !== b.pageId)) out.push('a line and its parent name different pages');
  // delivering everything again changes nothing, and neither does a cold start
  const logged = w.server.log().length;
  await w.resend('a');
  await w.resend('b');
  if (w.server.log().length !== logged || !same(canonical(await w.server.states()), server)) out.push('a repeat delivery changed something');
  w.server.wake();
  if (!same(canonical(await w.server.states()), server)) out.push('the server reads back something else');
  return out;
}

export async function run(Class: typeof WorkspaceDO, steps: Step[], skew = 0) {
  vi.setSystemTime(START);
  const w = new World(Class, skew);
  await w.start();
  for (const s of steps) await w.step(s);
  await w.drain();
  return w;
}

/** `problems` of a history, with the shortest part of it that fails the same way: what to paste into a test */
export async function explain(Class: typeof WorkspaceDO, steps: Step[], skew = 0): Promise<string> {
  const check = async (steps: Step[]) => {
    const w = await run(Class, steps, skew);
    try { return await problems(w); } finally { w.stop(); }
  };
  const [first] = await check(steps);
  if (!first) return '';
  const least = await minimise(steps, async (s) => (await check(s)).includes(first));
  return `${first} (clock off by ${skew} ms)\n${least.map((s) => JSON.stringify(s)).join('\n')}`;
}

// ---------------- histories ----------------

export function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The scenario, varied by seed: A goes offline and edits, B and the agent edit meanwhile, A reloads offline,
 * connections drop and come back, and pushes arrive again. `deletes` and `pages` add deleting lines and
 * moving them to another page.
 */
export function history(seed: number, opts: { deletes?: boolean; pages?: boolean; properties?: boolean } = {}): Step[] {
  const r = random(seed);
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  let n = 0;
  const edit = (who: Who): Step => {
    if (opts.properties && r() < 0.5) return {
      who, do: 'property', key: pick(['owner', 'stage', 'area:project']), value: r() < 0.3 ? null : `${who} ${++n}`,
    };
    const line = pick(LINES);
    const kinds = ['move', 'move', 'move', 'text', 'text', 'status', 'fold', 'archive', 'unarchive', ...(who === 'agent' ? [] : ['undo', 'undo', 'redo', 'indent', 'outdent']), ...(opts.deletes ? ['delete'] : [])] as const;
    const kind = pick(kinds) as Step['do'];
    if (kind === 'move') {
      const under = pick([...LINES.filter((l) => l !== line), null]);
      return { who, do: 'move', line, under, ...(!under && opts.pages && r() < 0.5 ? { page: 'elsewhere' as const } : {}) };
    }
    if (kind === 'text') return { who, do: 'text', line, text: `${who} ${++n}` };
    if (kind === 'status') return { who, do: 'status', line, status: pick(['done', 'inprogress'] as const) };
    if (kind === 'fold' || kind === 'indent' || kind === 'outdent' || kind === 'delete') return { who, do: kind, line } as Step;
    return { who, do: kind } as Step;
  };
  const cut = (who: Device): Step => ({ who, do: 'cut', lose: pick(['push', 'answer'] as const) });
  const out: Step[] = [r() < 0.5 ? { who: 'a', do: 'pause' } : cut('a')];
  const size = 3 + Math.floor(r() * 12);
  for (let i = 0; i < size; i++) {
    const x = r();
    if (x < 0.7) out.push(edit(pick(['a', 'a', 'b', 'agent'] as const)));
    else if (x < 0.78) out.push({ who: 'a', do: 'reload' });
    else if (x < 0.83) out.push({ who: pick(['a', 'b'] as const), do: 'resend' });
    else if (x < 0.88) out.push(r() < 0.4 ? cut('b') : { who: 'b', do: pick(['connect', 'reload'] as const) });
    else if (x < 0.93) out.push({ who: 'a', do: 'connect' }, { who: 'a', do: 'resume' }, { do: 'wait', ms: 1500 });
    else if (x < 0.96) out.push(r() < 0.5 ? { who: 'a', do: 'pause' } : cut('a'));
    else out.push({ do: 'wait', ms: pick([150, 1500, 6000]) });
  }
  return out;
}

/** the shortest part of a failing history that still fails the same way */
export async function minimise(steps: Step[], fails: (steps: Step[]) => Promise<boolean>): Promise<Step[]> {
  for (let size = Math.ceil(steps.length / 2); size >= 1; ) {
    let cut = false;
    for (let i = 0; i < steps.length; i += size) {
      const less = [...steps.slice(0, i), ...steps.slice(i + size)];
      if (await fails(less)) {
        steps = less;
        cut = true;
        break;
      }
    }
    if (!cut) size = size === 1 ? 0 : Math.ceil(size / 2);
  }
  return steps;
}
