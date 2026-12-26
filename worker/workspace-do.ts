// WorkspaceDO: one Durable Object per workspace. SQLite holds every entity (with per-field clocks)
// and an op log; an in-memory Store mirrors it for queries and agent tools. Clients sync over
// hibernatable WebSockets; agents (MCP / REST) run tools here directly. Every write is attributed.
import { TEAM_TABLES, TeamAgents } from './team-agent';
import { parseSchedule } from '../shared/schedule';
import type { TeamChange, TeamView } from '../shared/team-agent';
import { RECIPE_CONNECTION, recipeInstallations, recipeTool } from '../shared/recipes';
import { allGrants, executeRecipe, recipeTools } from './recipes';
import { DurableObject } from 'cloudflare:workers';
import { AgentShares, ShareError, SHARE_TABLES, type SharingMember } from './agent-sharing';
import type { ShareAction, ShareLink } from '../shared/agent-sharing';
import { personalConfig, personalPage, personalSettings, Subscriptions, SUBSCRIPTION_TABLES } from './subscriptions';
import { REPO_TOOLS, type ConnectedCall, type GrantSettings, type GrantChange, type ToolGrant } from '../shared/connections';
import { fetchWeb, webHosts } from './web-fetch';
import { Store, type EntityState } from '../shared/store';
import { HLC, uid } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { pageRevision, runTool, toolAnnotations, TOOLS } from '../shared/tools';
import { seedWorkspace } from '../shared/seed';
import type { Actor, Block, EntityKind, Member, Op, SeedSet } from '../shared/types';
import { BASE_KINDS } from '../shared/types';
import type { ClientMsg, Peer, ServerMsg } from '../shared/protocol';
import { colorFor } from '../shared/protocol';
import type { Env } from './env';
import { requiresEncryption, openVault, read, write, type Vault } from './encryption';
import { advanceWorkspace, entityContext, opContext, fileContext, fileDetails, storedKey, packPropertyClocks, unpackPropertyClocks } from './workspace-encryption';
import { isProp, pageOps, propName, propertyLog } from '../shared/page-props';
import { AGENTS_COLLECTION, groupRuns, ensureAgentsCollection, agentActorId, agentConfig, isAgentPage, type AgentSetup, viaMcp } from '../shared/agents';
import type { EventPoll } from '../shared/agent-events';
import { AgentEvents, EVENT_TABLES } from './agent-events';
import { backgroundAgent, directory } from './objects';
import { canWrite } from './permissions';
import { loopOf } from '../shared/structure';
import { groupVersions, type LoggedOp, type Version } from '../shared/history';
import { applyCapture, type CaptureTarget } from '../shared/capture';
import { computeRewindPatches, computeUndoRewindPatches, previewRewind, type RewindOp, type RewindRecord } from '../shared/rewind';
import { fileUsage } from '../shared/fileUsage';
import { forApp } from '../shared/ops';
import { shapedOp } from '../shared/shape';
import { acceptedOp, latestAllowed, tooEarly } from './replica-input';

interface Attachment {
  sid: string;
  userId: string;
  name: string;
  role: string;
  pageId?: string | null;
  blockId?: string | null;
  at: number;
  ready?: boolean;
  /** the app said it keeps kinds of entity it doesn't know; one that didn't is only sent the kinds every build knows */
  kinds?: boolean;
}

export type ToolRun = { ok: boolean; result?: unknown; error?: string };

const CHUNK = 400;
const PRIVATE_META = new Set(['name', 'last_rewind', 'web_access', 'tool_grants']);
const AGENT_PRESENCE_MS = 45_000;

/** SQLite's refusal of a row over its size limit: sending the same write again can't help */
const tooBig = (e: unknown) => /too ?big|SQLITE_TOOBIG/i.test(String((e as Error)?.message));

export class WorkspaceDO extends DurableObject<Env> {
  private sql: SqlStorage;
  private vault?: Vault;
  private store: Store | null = null;
  private activeFetches = 0;
  /** pages that are agents, to notice when one stops being one */
  private agentIds = new Set<string>();
  private clock = new HLC('srv' + uid(4));
  private seq = 0;
  private agentPeers = new Map<string, Peer>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      ${EVENT_TABLES}
      ${SUBSCRIPTION_TABLES}
      ${TEAM_TABLES}
      CREATE TABLE IF NOT EXISTS retired_jobs (runtime TEXT PRIMARY KEY);
      ${SHARE_TABLES}
      CREATE TABLE IF NOT EXISTS entities (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, clocks TEXT NOT NULL, seq INTEGER NOT NULL, PRIMARY KEY (kind, id));
      CREATE INDEX IF NOT EXISTS entities_seq ON entities (seq);
      CREATE TABLE IF NOT EXISTS oplog (n INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, id TEXT NOT NULL, fields TEXT NOT NULL, t TEXT NOT NULL, actor TEXT, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS oplog_actor ON oplog (actor, at);
      CREATE INDEX IF NOT EXISTS oplog_entity ON oplog (kind, id, n);
      CREATE TABLE IF NOT EXISTS block_pages (page_id TEXT NOT NULL, block_id TEXT NOT NULL, PRIMARY KEY (page_id, block_id));
      CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS files (key TEXT NOT NULL, part INTEGER NOT NULL, type TEXT, data BLOB NOT NULL, PRIMARY KEY (key, part));
    `);
    this.migrateFiles();
    if (requiresEncryption(ctx, env)) ctx.blockConcurrencyWhile(async () => {
      if (env.FILES) throw new Error('Encrypted workspaces require the SQLite file store');
      this.vault = await openVault(ctx, env, 'workspace');
      if (this.vault.migrating) {
        advanceWorkspace(ctx.storage, this.vault);
        if (this.vault.migrating || this.pendingAgents().length) await ctx.storage.setAlarm(Date.now() + 1000);
      }
    });
    this.seq = Number(this.meta('seq') ?? 0);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('{"t":"ping"}', '{"t":"pong"}'));
  }

  private meta(k: string): string | undefined {
    const value = this.sql.exec('SELECT v FROM meta WHERE k = ?', k).toArray()[0]?.v;
    if (value === undefined) return;
    return PRIVATE_META.has(k) ? read(this.vault, ['meta', k], value) : String(value);
  }
  private setMeta(k: string, v: string) {
    this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', k, PRIVATE_META.has(k) ? write(this.vault, ['meta', k], v) : v);
  }

  // ---------------- members ----------------

  private members(): Member[] {
    const humans = this.sql.exec('SELECT id,data FROM members').toArray().map((r) => JSON.parse(read(this.vault, ['member', String(r.id)], r.data)) as Member);
    return humans;
  }

  async setMembers(members: Member[]) {
    for (const m of this.members()) {
      if (!m.isAgent && !members.some(next => !next.isAgent && next.id === m.id && canWrite(next.role)))
        this.revokeSubscriptions(m.id);
    }
    this.sql.exec('DELETE FROM members');
    for (const m of members) this.sql.exec('INSERT INTO members (id, data) VALUES (?, ?)', m.id, write(this.vault, ['member', m.id], JSON.stringify({ ...m, color: m.color ?? colorFor(m.id) })));
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      const current = members.find(m => !m.isAgent && m.id === a.userId);
      if (!current) ws.close(4003, 'removed');
      else if (a.role !== current.role) ws.serializeAttachment({ ...a, role: current.role });
    }
    if (this.store) this.adoptAgents();
    this.broadcast({ t: 'members', members: this.members() });
  }

  async upsertMember(m: Member) {
    if (!m.isAgent && !canWrite(m.role)) this.revokeSubscriptions(m.id);
    // called on every agent tool call and every connect: most of the time nothing has changed, so
    // write nothing and tell no one (sealing is fresh each time, so compare what's inside)
    const data = JSON.stringify({ ...m, color: m.color ?? colorFor(m.id) });
    const row = this.sql.exec('SELECT data FROM members WHERE id = ?', m.id).toArray()[0];
    const flat = (json: string) => { const x = JSON.parse(json); return JSON.stringify(x, Object.keys(x).sort()); };
    if (row && flat(read(this.vault, ['member', m.id], row.data)) === flat(data)) return;
    this.sql.exec('INSERT OR REPLACE INTO members (id, data) VALUES (?, ?)', m.id, write(this.vault, ['member', m.id], data));
    this.broadcast({ t: 'members', members: this.members() });
  }

  async removeMember(id: string) {
    this.revokeSubscriptions(id);
    this.sql.exec('DELETE FROM members WHERE id = ?', id);
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment;
      if (a?.userId === id) {
        ws.serializeAttachment({ ...a, ready: false });
        ws.close(4003, 'removed');
      }
    }
    this.broadcast({ t: 'members', members: this.members() });
  }

  // ---------------- store ----------------

  private load(): Store {
    if (this.store) return this.store;
    const store = new Store();
    const states: EntityState[] = [];
    for (const r of this.sql.exec('SELECT kind, id, data, clocks FROM entities')) {
      states.push(unpackPropertyClocks({ k: r.kind as EntityKind, id: r.id as string, f: JSON.parse(read(this.vault, entityContext(String(r.kind), String(r.id)), r.data)), c: JSON.parse(r.clocks as string) }));
    }
    store.observer = (t) => this.clock.observe(t);
    store.mergeStates(states, 'load');
    this.agentIds = new Set([...store.pages.values()].filter(isAgentPage).map((p) => p.id));
    this.store = store;
    // Older versions could persist a live branch under a deleted or relocated line.
    this.repairBranches(store.blocks.keys());
    this.adoptAgents();
    return store;
  }

  private workspaceFor(actor: Actor): Workspace {
    const store = this.load();
    return new Workspace(store, this.clock, actor, (ops) => {
      // A failed commit elsewhere drops the store this was made on. These writes are only in that one, so they'd be
      // logged and sent out but not saved.
      if (this.store !== store) throw new Error('The workspace was reloaded while this was running. Nothing was saved, so try again.');
      this.commit(ops, actor.id, null);
    }, () => this.members());
  }

  /** persist applied ops (already merged into the store) and fan them out */
  private commit(ops: Op[], actor: string | null, exclude: WebSocket | null) {
    if (!ops.length) return this.seq;
    const store = this.load();
    const touched = new Map<string, { k: EntityKind; id: string }>();
    const settingsChanged = new Set<string>();
    const now = Date.now();
    const seq = this.seq;
    try {
      this.ctx.storage.transactionSync(() => this.record(ops, actor, now, touched, settingsChanged));
    } catch (e) {
      // The store already holds these writes. Kept, it would take later edits for old news and acknowledge them
      // without saving them, so it's read again from what was saved.
      this.store = null;
      this.seq = seq;
      throw e;
    }
    this.broadcast({ t: 'ops', ops, seq: this.seq }, exclude);
    // background agents are pages: when one's settings change, tell its Durable Object
    const agentPages: string[] = [];
    for (const { k, id } of touched.values()) {
      if (k !== 'page') continue;
      const was = this.agentIds.delete(id);
      const page = store.pages.get(id);
      const is = isAgentPage(page);
      if (is) this.agentIds.add(id);
      if (was && (!is || (settingsChanged.has(id) && !viaMcp(page)))) this.events().clear(id);
      // Context and outline edits are read at dispatch. Only configuration changes
      // need a new push to the agent scheduler.
      if (is !== was || (is && settingsChanged.has(id))) agentPages.push(id);
    }
    if (agentPages.length) this.ctx.waitUntil(this.syncAgents(agentPages));
    this.untangle(ops);
    return this.seq;
  }

  /** a commit's rows, all of them or none */
  private record(ops: Op[], actor: string | null, now: number, touched: Map<string, { k: EntityKind; id: string }>, settingsChanged: Set<string>) {
    const store = this.load();
    let next = Number(this.sql.exec('SELECT MAX(n) AS last FROM oplog').toArray()[0]?.last ?? 0);
    for (const op of ops) {
      next++;
      touched.set(op.k + ':' + op.id, { k: op.k, id: op.id });
      if (op.k === 'page' && ('title' in op.f || 'props' in op.f || 'deleted' in op.f || 'collectionId' in op.f || Object.keys(op.f).some(isProp))) settingsChanged.add(op.id);
      this.sql.exec('INSERT INTO oplog (n, kind, id, fields, t, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?)', next, op.k, op.id, write(this.vault, opContext(op.k, op.id, next), JSON.stringify(op.f)), op.t, op.a ?? actor, now);
      if (op.k === 'block' && typeof op.f.pageId === 'string') this.sql.exec('INSERT OR IGNORE INTO block_pages (page_id, block_id) VALUES (?, ?)', op.f.pageId, op.id);
    }
    for (const { k, id } of touched.values()) {
      const s = store.state(k, id);
      if (!s) continue;
      packPropertyClocks(s);
      this.seq++;
      this.sql.exec('INSERT OR REPLACE INTO entities (kind, id, data, clocks, seq) VALUES (?, ?, ?, ?, ?)', k, id, write(this.vault, entityContext(k, id), JSON.stringify(s.f)), JSON.stringify(s.c), this.seq);
    }
    this.setMeta('seq', String(this.seq));
  }

  /**
   * Two devices can each make a move that's fine on its own (A under B, B under A) and leave both lines inside
   * each other, where no outline, export or agent sees them. `Workspace.moveBlock` refuses such a move when it
   * can see it; here, where the moves meet, the latest one in the loop is taken back: its line returns to where
   * it was before. That's an ordinary write, so every device ends up with it.
   */
  private untangle(ops: Op[]) {
    const store = this.load();
    const check = new Set<string>();
    for (const op of ops) {
      if (op.k !== 'block') continue;
      // Either the move or the deletion can arrive last. Use the merged
      // state, so an ordinary subtree delete leaves all its tombstones alone.
      if ('deleted' in op.f || 'parentId' in op.f || 'pageId' in op.f) {
        const line = store.blocks.get(op.id);
        if (line?.parentId) check.add(line.id);
        if (line && ('deleted' in op.f || 'pageId' in op.f) && store.hasChildren(line.id)) {
          for (const child of store.childrenOf(line.pageId, line.id)) check.add(child.id);
        }
      }
      if (!op.f.parentId) continue;
      const loop = loopOf(store, op.id);
      if (!loop.length) continue;
      const movedAt = (b: Block) => store.clocks.get('block:' + b.id)!.parentId;
      const last = loop.reduce((a, b) => (movedAt(a) > movedAt(b) ? a : b));
      const was: Record<string, unknown> = { pageId: last.pageId, parentId: null, order: last.order };
      const rows = this.sql.exec("SELECT n, fields FROM oplog WHERE kind = 'block' AND id = ? AND t < ? ORDER BY t, n", last.id, movedAt(last));
      for (const row of rows) {
        const f = JSON.parse(read(this.vault, opContext('block', last.id, Number(row.n)), row.fields)) as Record<string, unknown>;
        for (const name of Object.keys(was)) if (name in f) was[name] = f[name];
      }
      // where it was may have gone, or be in a loop itself by now: then it's a top-level line of its page
      const above = new Set([last.id]);
      for (let up = was.parentId as string | null; up; up = store.block(up)!.parentId ?? null) {
        if (above.has(up) || !store.block(up)) {
          was.parentId = null;
          break;
        }
        above.add(up);
      }
      const ws = this.workspaceFor({ id: 'system', name: 'Sage' });
      ws.transact(() => {
        ws.writeRaw('block', last.id, was);
        for (const d of store.descendants(last.id)) if (d.pageId !== was.pageId) ws.writeRaw('block', d.id, { pageId: was.pageId });
      });
    }
    this.repairBranches(check);
  }

  /** An unseen branch stays at the top of its page if its parent was deleted,
   * and travels with its parent if it moved. A missing parent may still be
   * in another sync batch, so only a tombstone counts as a deletion. */
  private repairBranches(ids: Iterable<string>) {
    const store = this.load();
    const repairs = new Map<string, { parentId: null } | { pageId: string }>();
    for (const id of ids) {
      const line = store.block(id);
      if (!line?.parentId) continue;
      const parent = store.blocks.get(line.parentId);
      if (parent?.deleted) repairs.set(id, { parentId: null });
      else if (parent?.pageId && parent.pageId !== line.pageId && !repairs.has(id)) {
        // Follow the whole path in case several levels moved in the same push.
        const pageId = store.ancestors(id)[0]?.pageId;
        if (!pageId) continue;
        for (const b of [line, ...store.descendants(id)]) {
          if (b.pageId !== pageId) repairs.set(b.id, { pageId });
        }
      }
    }
    if (!repairs.size) return;
    const ws = this.workspaceFor({ id: 'system', name: 'Sage' });
    ws.transact(() => {
      for (const [id, patch] of repairs) ws.writeRaw('block', id, patch);
    });
  }

  /**
   * Whom the workspace's background agents act as and whose AI allowance they use: its owner, as the directory
   * has it. Never anyone named by the agent's page, which every member can edit.
   */
  private ownerId(): string {
    const owner = this.members().find((m) => m.role === 'owner' && !m.isAgent);
    if (!owner) throw new Error('Missing workspace owner');
    return owner.id;
  }

  /** tell every agent when the workspace's owner isn't the one they were last set up with */
  private adoptAgents() {
    const owner = this.members().find((m) => m.role === 'owner' && !m.isAgent)?.id;
    if (!owner || this.meta('agents_for') === owner) return;
    this.setMeta('agents_for', owner);
    if (this.agentIds.size) this.ctx.waitUntil(this.syncAgents([...this.agentIds]));
  }

  /** push one agent's settings now (a push from a commit can fail; callers about to use the agent make sure) */
  async ensureAgent(agentId: string): Promise<AgentSetup> {
    return (await this.syncAgents([agentId]))[0];
  }

  private async syncAgents(pageIds: string[]): Promise<AgentSetup[]> {
    const store = this.load();
    const wsId = this.meta('id') ?? '';
    const out: AgentSetup[] = [];
    for (const id of pageIds) {
      const page = store.pages.get(id);
      // not here yet: the page was just created on a device that hasn't synced it
      if (!page) {
        out.push({ ready: false, reason: 'not_synced' });
        continue;
      }
      const stub = backgroundAgent(`${wsId}:${id}`);
      try {
        if (page.deleted || page.collectionId !== AGENTS_COLLECTION) {
          await stub.retire();
          out.push({ ready: false, reason: page.deleted ? 'deleted' : 'not_agent' });
        } else {
          await stub.configure(agentConfig(store, wsId, page, this.ownerId()));
          out.push({ ready: true });
        }
      } catch (e) {
        console.warn('agent sync failed', id, e);
        out.push({ ready: false, reason: 'error', detail: (e as Error).message });
      }
    }
    return out;
  }

  private events() {
    return new AgentEvents(this.sql, this.vault);
  }

  async eventActivity(id: string) {
    const page = this.load().pages.get(id);
    return isAgentPage(page) && viaMcp(page) ? this.events().activity(id) : null;
  }

  async pollEvents(input: EventPoll) {
    const page = this.load().pages.get(input.agentId);
    if (!isAgentPage(page) || !viaMcp(page)) return null;
    return this.events().poll(input);
  }

  // Read the current page at dispatch, even when its settings push is still in flight.
  // No await between taking the snapshot and clearing the note. The next sync carries
  // that change as a normal attributed page edit.
  async publishEvent(id: string, scheduled?: { at: number; schedule: string; timezone: string }, manual?: { revision: string; requestId: string }) {
    const store = this.load();
    const page = store.pages.get(id);
    if (!isAgentPage(page) || !viaMcp(page)) return false;
    const cfg = agentConfig(store, this.meta('id')!, page, this.ownerId());
    if (scheduled && (!cfg.enabled || cfg.schedule !== scheduled.schedule || cfg.timezone !== scheduled.timezone)) return false;
    const ws = this.workspaceFor({ id: agentActorId(cfg), name: cfg.name, isAgent: true });
    const events = this.events();
    if (manual) {
      if (events.hasRequest(id, manual.requestId)) return true;
      if (pageRevision(ws, page) !== manual.revision) return false;
    }
    const next = page.agentNext;
    const consume = next && (!next.scheduledOnly || scheduled);
    const data = {
      agentId: id, title: cfg.name, timezone: cfg.timezone, instructions: ws.pageMarkdown(id, { frontmatter: false }).trim(),
      next: consume ? String(next.text) : '', memory: String(page.agentMemory ?? ''),
    };
    return this.ctx.storage.transactionSync(() => {
      const added = events.publish({ ...data, source: scheduled ? 'schedule' : 'manual' }, scheduled?.at ?? Date.now(), manual?.requestId);
      if (added === true && consume) ws.updatePage(id, { agentNext: null });
      return added;
    });
  }

  async agentBrief(agentId: string, instance?: string, team?: string) {
    if (team) {
      const text = await this.teamBrief(agentId, team);
      if (!text || instance) throw new Error('Workspace job revoked.');
      return { hasConnections: false, webHosts: [] as string[], instructions: text.instructions,
        ownerName: this.members().find(m => m.id === this.ownerId())!.name };
    }
    if (instance) {
      if (!await this.runnable(agentId, instance)) throw new Error('Personal agent access revoked.');
      const sub = this.subscriptions().byInstance(instance);
      if (!sub?.approved) throw new Error('Personal agent changed.');
      return { hasConnections: !!allGrants(sub).length, webHosts: sub.settings!.sites, instructions: sub.approved.instructions,
        ownerName: this.members().find(m => m.id === sub.user)!.name };
    }
    const page = this.load().pages.get(agentId);
    if (!isAgentPage(page) || viaMcp(page)) throw new Error('Agent access revoked');
    const ws = this.workspaceFor({ id: 'system', name: 'Sage' });
    return { hasConnections: false, webHosts: [] as string[],
      instructions: ws.pageMarkdown(page.id, { frontmatter: false }).trim(),
      ownerName: this.members().find(m => m.id === this.ownerId())!.name };
  }

  private broadcast(msg: ServerMsg, exclude: WebSocket | null = null) {
    const s = JSON.stringify(msg);
    // for an app from before unknown kinds were kept: the same ops without the kinds it would throw on
    // (null when none are left to send)
    let old: string | null | undefined;
    const forOld = (): string | null => {
      if (msg.t !== 'ops') return s;
      if (old === undefined) {
        const ops = forApp(msg.ops, false);
        old = ops === msg.ops ? s : ops.length ? JSON.stringify({ ...msg, ops }) : null;
      }
      return old;
    };
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === exclude) continue;
      const a = ws.deserializeAttachment() as Attachment | null;
      if (!a?.ready && msg.t !== 'members') continue;
      const text = a?.kinds ? s : forOld();
      if (text === null) continue;
      try {
        ws.send(text);
      } catch {
        /* closed */
      }
    }
  }

  // ---------------- RPC (called by the Worker) ----------------

  /** set up a new workspace; `seed` is the starter content it begins with (none for an upload of a local one) */
  async init(info: { id: string; name: string; owner: Member; seed?: SeedSet | false }) {
    if (this.meta('id')) return { created: false };
    this.setMeta('id', info.id);
    this.setMeta('name', info.name);
    await this.upsertMember({ ...info.owner, role: 'owner' });
    // seed only a workspace with nothing in it yet (a setup finished late may already hold a journal page)
    const store = this.load();
    const empty = store.livePages().every((p) => p.journalDate) && [...store.blocks.values()].every((b) => b.deleted);
    if (info.seed && empty) {
      const ws = this.workspaceFor({ id: info.owner.id, name: info.owner.name });
      seedWorkspace(ws, info.seed);
    }
    return { created: true };
  }

  async rename(name: string) {
    this.setMeta('name', name);
  }

  /**
   * The workspace is deleted (its owner deleted or reset their account): its background agents stop for
   * good, its files go, everyone connected is told, and every row it stored is dropped. Unlike erasing a
   * workspace (shared/seed/), no replica can bring it back: the directory no longer lets anyone sync it.
   */
  async destroy() {
    const wsId = this.meta('id') ?? '';
    for (const p of this.load().pages.values()) {
      if (p.collectionId !== AGENTS_COLLECTION) continue;
      try {
        await backgroundAgent(`${wsId}:${p.id}`).forget();
      } catch (e) {
        console.warn('agent cleanup failed', p.id, e);
      }
    }
    for (const runtime of this.teams().runtimes()) await backgroundAgent(runtime).forget();
    for (const row of this.subscriptions().rows()) {
      if (row.target !== 'chat') await backgroundAgent(row.instance).forget();
    }
    if (this.env.FILES && wsId) {
      let cursor: string | undefined;
      do {
        const list = await this.env.FILES.list({ prefix: wsId + '/', cursor });
        if (list.objects.length) await this.env.FILES.delete(list.objects.map((o) => o.key));
        cursor = list.truncated ? list.cursor : undefined;
      } while (cursor);
    }
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.close(4004, 'deleted');
      } catch {
        /* already closed */
      }
    }
    this.store = null;
    this.agentPeers.clear();
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  async info() {
    const store = this.load();
    return { id: this.meta('id'), name: this.meta('name'), seq: this.seq, pages: store.livePages().length, blocks: store.blocks.size, members: this.members() };
  }

  // Published instructions live outside the replica. Only the app's account
  // routes and the installation checks below resolve a share.
  private shares(members: SharingMember[] = []) { return new AgentShares(this.sql, this.vault, members); }

  async agentShares(user: string) {
    return this.shares(await directory().sharingMembers(this.meta('id')!)).list(user);
  }

  async agentShare(user: string, id: string) {
    return this.shares(await directory().sharingMembers(this.meta('id')!)).get(user, id);
  }

  async changeAgentShare(user: string, action: ShareAction) {
    const shares = this.shares(await directory().sharingMembers(this.meta('id')!));
    try {
      const saved = this.ctx.storage.transactionSync(() => shares.change(user, action));
      if (action.action === 'access' || action.action === 'accept' || action.action === 'retire')
        this.retireRevokedShares(saved.id);
      return saved;
    } catch (error) {
      if (error instanceof ShareError) return { error: error.message, status: error.status };
      throw error;
    }
  }

  private async sharedInstructions(user: string, link: ShareLink, install = false) {
    return this.shares(await directory().sharingMembers(this.meta('id')!)).instructions(user, link, install);
  }

  private isShareCurrent(user: string, link: ShareLink, members?: SharingMember[], install = false) {
    return this.shares(members).current(user, link, install, !members);
  }

  private teams() { return new TeamAgents(this.sql, this.vault); }

  // An inactive record has already lost all authority. Keep a durable cleanup
  // queue so a transient failure cannot leave its schedule running indefinitely.
  private cancelRetired(runtime: string) {
    this.sql.exec('INSERT OR IGNORE INTO retired_jobs VALUES(?)', runtime);
    this.ctx.waitUntil(this.cancelRuntime(runtime));
  }

  private async cancelRuntime(runtime: string) {
    try {
      await backgroundAgent(runtime).retire();
      this.sql.exec('DELETE FROM retired_jobs WHERE runtime=?', runtime);
    } catch {
      if (await this.ctx.storage.getAlarm() === null) await this.ctx.storage.setAlarm(Date.now() + 60000);
    }
  }

  private retireTeam(runtime: string) {
    this.teams().retire(runtime);
    this.cancelRetired(runtime);
  }

  private async teamBrief(id: string, runtime: string) {
    const members = await directory().sharingMembers(this.meta('id')!);
    const record = this.teams().active(id);
    if (!record || record.runtime !== runtime || record.owner !== this.ownerId() ||
        !members.some(m => m.id === record.owner && m.role === 'owner')) return null;
    return this.shares(members).team(record.publication);
  }

  // Team jobs have a separate namespace. Only admins approve the exact
  // revision. A Run grant permits a fixed trigger and never supplies a prompt.
  async teamAgent(user: string, id: string, change?: TeamChange): Promise<TeamView | null> {
    const workspaceId = this.meta('id')!;
    const members = await directory().sharingMembers(workspaceId);
    const shares = this.shares(members);
    const share = shares.get(user, id);
    if (!share?.general) return null;
    const member = members.find(m => m.id === user)!;
    const manager = member.role === 'admin' || member.role === 'owner';
    const teams = this.teams();
    const record = teams.active(id);
    const denied = () => { throw new Error('Review your access and reload the workspace job.'); };
    if (change !== undefined) {
      if (!change || change.version !== (record?.version ?? null)) return denied();
      if (change.action === 'install') {
        const { publication, settings } = change;
        if (!manager || publication?.id !== id || !shares.canTeamRun(user, publication) ||
            !members.some(m => m.id === this.ownerId() && m.role === 'owner')) return denied();
        const text = shares.team(publication, true);
        if (!text) return denied();
        const job = this.ctx.storage.transactionSync(() => {
          if (record) teams.retire(record.runtime);
          return teams.install(workspaceId, this.ownerId(), publication, settings);
        });
        if (record) this.cancelRetired(record.runtime);
        await backgroundAgent(job.runtime).configure({
          workspaceId, agentId: id, team: job.runtime, via: 'sage', ownerId: job.owner, name: text.name,
          model: job.model, enabled: job.enabled, schedule: job.schedule, timezone: job.timezone, spec: parseSchedule(job.schedule),
        });
      } else if (record && manager && change.action === 'remove') this.retireTeam(record.runtime);
      else if (record && manager && change.action === 'stop') await backgroundAgent(record.runtime).stop();
      else if (record && change.action === 'run' && (manager || record.allowRunners) &&
        shares.canTeamRun(user, record.publication) && record.owner === this.ownerId() &&
        members.some(m => m.id === record.owner && m.role === 'owner')) {
        await backgroundAgent(record.runtime).run({ by: { id: user, name: this.members().find(m => m.id === user)?.name ?? 'Member' } });
      } else return denied();
      return this.teamAgent(user, id);
    }
    if (!record) return { manager, canRun: false, installation: null };
    const status = await backgroundAgent(record.runtime).status();
    // Withhold results when access or the approved job changed during the RPC.
    const refreshed = await directory().sharingMembers(workspaceId);
    const live = this.shares(refreshed);
    if (teams.active(id)?.runtime !== record.runtime || !live.get(user, id)?.general) return null;
    const text = live.team(record.publication);
    if (!text) return null;
    const { enabled, schedule, timezone, model, allowRunners, version } = record;
    const currentRole = refreshed.find(m => m.id === user)?.role;
    const stillManager = currentRole === 'owner' || currentRole === 'admin';
    const canRun = !!status.config && (stillManager || allowRunners) && live.canTeamRun(user, record.publication) &&
      refreshed.some(m => m.id === record.owner && m.role === 'owner');
    return { manager: stillManager, canRun, installation: { ...text, version, revision: record.publication.revision,
      enabled, schedule, timezone, model, allowRunners }, nextRunAt: status.nextRunAt, busy: status.busy || !!status.pending,
      results: groupRuns(status.log).slice(-5).flatMap(run => {
        const answer = run.steps.findLast(item => item.kind === 'assistant');
        return answer ? [{ id: run.id, at: answer.at, text: (answer.error || answer.text).slice(0, 8000) }] : [];
      }) };
  }

  private subscriptions() { return new Subscriptions(this.sql, this.vault); }

  // Invalidate the active pointer before cancelling any alarm. Even if cleanup
  // fails or a wake races us, the old runtime cannot read, call tools or spend.
  private retireRevokedShares(id: string) {
    const team = this.teams().active(id);
    if (team && !this.shares().teamCurrent(team.publication, false, true)) this.retireTeam(team.runtime);
    const subs = this.subscriptions();
    for (const row of subs.rows(undefined, 'agent:shared_' + id)) {
      if (!row.active) continue;
      const link = subs.byInstance(row.instance)?.publication;
      if (link && !this.isShareCurrent(row.user, link)) {
        subs.archive(row.instance);
        this.cancelRetired(row.instance);
      }
    }
  }

  private revokeSubscriptions(user: string) {
    const subs = this.subscriptions();
    for (const row of subs.rows(user)) {
      if (row.target !== 'chat')
        this.ctx.waitUntil(backgroundAgent(row.instance).forget().catch(() => console.warn('Personal agent cleanup failed')));
    }
    subs.forget(user);
  }

  // Personal page IDs are local to the account. Never resolve one through the
  // shared store, including legacy IDs that also identify a workspace page.
  private checkTarget(target: string) {
    if (target !== 'chat' && !/^agent:[\w-]{1,128}$/.test(target)) throw new Error('Choose a personal agent.');
  }

  private async access(user: string, grants: ToolGrant[] = []) {
    const access = await directory().personalAccess(user, this.meta('id')!, grants);
    if (!access) throw new Error('You need current workspace write access.');
    return access;
  }

  private async authorized(user: string, target: string, instance: string) {
    const before = this.subscriptions().current(user, target);
    if (!before || before.instance !== instance) return false;
    if (before.publication && !await this.sharedInstructions(user, before.publication)) return false;
    const access = await directory().personalAccess(user, this.meta('id')!, allGrants(before));
    const current = this.subscriptions().byInstance(instance);
    return !!current && current.generation === access?.generation && access.valid &&
      (!current.publication || this.isShareCurrent(user, current.publication)) &&
      (!current.settings || current.settings.sites.every(h => this.webPolicy().personal?.includes(h)));
  }

  async runnable(id: string, instance?: string, team?: string) {
    if (team) return !instance && !!await this.teamBrief(id, team);
    if (!instance) {
      const page = this.load().pages.get(id);
      return isAgentPage(page) && !viaMcp(page);
    }
    const record = this.subscriptions().byInstance(instance);
    return !!record && record.target === 'agent:' + id && await this.authorized(record.user, record.target, instance);
  }

  async agentRoute(id: string, user: string) {
    const { generation } = await this.access(user);
    const sub = this.subscriptions().current(user, 'agent:' + id);
    if (!sub || sub.generation !== generation) return null;
    const paused = !await this.runnable(id, sub.instance);
    if (sub.publication && ((paused && !await this.sharedInstructions(user, sub.publication)) || !this.subscriptions().byInstance(sub.instance))) return null;
    return { instance: sub.instance, paused, version: sub.version, settings: sub.settings!, model: sub.approved?.model, linked: !!sub.publication };
  }

  async mySubscriptions(user: string) {
    const { generation } = await this.access(user);
    const subs = this.subscriptions();
    const rows = subs.rows(user).filter(row => row.generation === generation && row.target !== 'chat');
    const members = rows.some(row => row.active && row.target.startsWith('agent:shared_'))
      ? await directory().sharingMembers(this.meta('id')!) : undefined;
    return rows
      .map(row => {
        const agentId = row.target.slice(6);
        const current = row.active ? subs.byInstance(row.instance) : undefined;
        if (current?.publication && !this.isShareCurrent(user, current.publication, members)) return null;
        return { agentId, instance: row.instance, active: row.active, name: current?.approved?.name, linked: !!current?.publication,
          version: current?.version, model: current?.approved?.model, hasNext: !!current?.settings?.next,
          enabled: current?.settings?.enabled, schedule: current?.settings?.schedule };
      }).filter(row => row !== null);
  }

  async unsubscribe(user: string, id: string, version: string) {
    const { generation } = await this.access(user);
    const sub = this.subscriptions().current(user, 'agent:' + id);
    if (sub?.generation !== generation || sub.version !== version) throw new Error('Refresh your subscription first.');
    this.subscriptions().archive(sub.instance);
    await backgroundAgent(sub.instance).retire();
  }

  async setupPrivate(user: string, id: string, instance: string) {
    if (!await this.runnable(id, instance)) throw new Error('Subscription unavailable.');
    const record = this.subscriptions().byInstance(instance);
    if (record?.user !== user) throw new Error('Subscription unavailable.');
    return backgroundAgent(instance).configure(personalConfig(record, this.meta('id')!, this.ownerId()));
  }

  // Deliver a one-off note to a single submission. A retried alarm with the
  // same operation ID sees the same note until pi acknowledges the submission.
  async privatePrompt(id: string, instance: string, operation: string, input?: { steer: boolean; schedule: string; timezone: string; version?: string }) {
    if (!await this.runnable(id, instance)) throw new Error('Subscription unavailable.');
    const subs = this.subscriptions(), sub = subs.byInstance(instance);
    if (!sub) throw new Error('Subscription unavailable.');
    if (input?.version && sub.version !== input.version) throw new Error('Personal agent changed.');
    const settings = sub.settings!;
    if (operation.startsWith('tick:') && (!settings.enabled || input?.schedule !== settings.schedule || input?.timezone !== settings.timezone))
      throw new Error('Schedule changed.');
    if (sub.publication && (input?.steer || operation.startsWith('chat:'))) throw new Error('Run the published job without a message.');
    if (input?.steer || sub.lastScheduled === operation) return { memory: '', next: '' };
    if (settings.next && !sub.claim) {
      sub.claim = { operation, note: settings.next, at: Date.now() };
      sub.settings!.next = '';
      sub.version = crypto.randomUUID();
      subs.put(sub);
    }
    return { memory: sub.settings!.memory, next: sub.claim?.operation === operation ? sub.claim.note : '' };
  }

  async finishPrompt(instance: string, operation: string, accepted: boolean) {
    const subs = this.subscriptions(), sub = subs.byInstance(instance);
    if (!sub) return;
    if (accepted && operation.startsWith('tick:')) sub.lastScheduled = operation;
    if (sub.claim?.operation === operation) {
      if (!accepted) sub.settings!.next = sub.claim.note;
      delete sub.claim;
      sub.version = crypto.randomUUID();
    }
    subs.put(sub);
  }

  async connectionGrants(user: string, target: string, change?: GrantChange): Promise<GrantSettings> {
    const { generation } = await this.access(user);
    const { connections } = await directory().listConnections(user) as unknown as Pick<GrantSettings, 'connections'>;
    this.checkTarget(target);
    const subs = this.subscriptions(), saved = subs.current(user, target);
    const previous = saved?.generation === generation ? saved : undefined;
    const id = target === 'chat' ? undefined : target.slice(6);
    if (!change && previous?.publication && !await this.sharedInstructions(user, previous.publication))
      throw new Error('This shared agent is unavailable.');
    const sites = id ? this.webPolicy().personal ?? [] : [];
    const wanted = change ? change.grants : previous?.grants ?? [];
    if (!Array.isArray(wanted) || wanted.length > 16) throw new Error('Choose up to 16 tools.');
    const grants: ToolGrant[] = [];
    const scopes = new Map<string, string[]>();
    const verify = async (connection: string, names: string[]) => {
      const verified = await directory().scopeRepositories(user, connection, names);
      const prior = previous ? allGrants(previous).filter(g => g.connection === connection).flatMap(g => g.repositories ?? []) : [];
      if (verified.some(r => prior.some(old => old.split('#')[0] === r.split('#')[0] && old !== r)))
        throw new Error('A GitHub repository changed identity. Remove it and save before granting access again.');
      return verified;
    };
    for (const c of connections) for (const t of c.tools) {
      const g = wanted.find(item => item?.connection === c.id && item.tool === t.name && item.version === t.version);
      if (!g) continue;
      if (change && !t.readOnly && change.allowWrites !== true) throw new Error('Confirm access to tools that may make changes.');
      const grant: ToolGrant = { connection: c.id, tool: t.name, version: t.version };
      if (c.github) {
        if (!REPO_TOOLS.includes(t.name)) throw new Error('Choose a repository-specific GitHub tool.');
        if (change && !scopes.has(c.id)) {
          scopes.set(c.id, await verify(c.id, g.repositories ?? []));
        }
        grant.repositories = change ? scopes.get(c.id) : g.repositories;
      }
      grants.push(grant);
    }
    let record = previous;
    if (change) {
      if (grants.length !== wanted.length) throw new Error('Available tools changed. Refresh and try again.');
      const approved = id ? personalPage(change.page) : undefined;
      const settings = id ? personalSettings(change.settings, sites) : undefined;
      // Copy only the reviewed identifiers into the encrypted installation. The
      // publisher supplies no credentials, schedule or instructions at run time.
      const ref = change.publication;
      const publication = ref && { id: ref.id, revision: ref.revision, approval: ref.approval };
      const replacing = publication?.revision !== previous?.publication?.revision;
      if (publication || previous?.publication) {
        if (!publication || !approved || !settings || !publication.id || typeof publication.id !== 'string' ||
            typeof publication.revision !== 'string' || typeof publication.approval !== 'string' ||
            id !== 'shared_' + publication.id || (previous && !previous.publication) || settings.next || settings.memory)
          throw new Error('Use the published instructions for this installation.');
        const text = await this.sharedInstructions(user, publication, replacing);
        if (!text || approved.name !== text.name || approved.instructions !== text.instructions)
          throw new Error('Review the current shared agent and your access before installing.');
      } else if (id?.startsWith('shared_') && !previous) throw new Error('Choose a shared agent first.');
      if (previous?.recipes?.length && change.recipes === undefined)
        throw new Error('Reload Sage to review the saved recipes before making changes.');
      const recipes = recipeInstallations(change.recipes === undefined ? [] : change.recipes, connections);
      for (const recipe of recipes) recipe.repositories = await verify(recipe.connection, recipe.repositories);
      const access = await this.access(user, allGrants({ grants, recipes }));
      const current = subs.current(user, target);
      // After an interrupted submission its delivery is uncertain. Let a
      // later explicit save supersede a stranded claim without replaying it.
      if ((publication && !this.isShareCurrent(user, publication, undefined, replacing)) ||
          !access.valid || access.generation !== generation || current?.version !== saved?.version ||
          previous?.version !== change.version || (current?.claim && Date.now() - current.claim.at < 300_000))
        throw new Error('Your settings or permissions changed. Refresh to review them.');
      if (settings?.sites.some(h => !this.webPolicy().personal?.includes(h))) throw new Error('Website access changed. Review your selection.');
      // Edits by the page owner keep the conversation. A new model or
      // permission set must never inherit an earlier run or its private inputs.
      const sameAuthority = previous && !replacing && previous.publication?.approval === publication?.approval && previous.approved?.model === approved?.model &&
        previous.approved?.reasoning === approved?.reasoning && JSON.stringify(previous.grants) === JSON.stringify(grants)
        && JSON.stringify(previous.recipes ?? []) === JSON.stringify(recipes)
        && JSON.stringify(previous.settings?.sites) === JSON.stringify(settings?.sites);
      const instance = sameAuthority ? previous.instance : 'personal:' + this.meta('id') + ':' + crypto.randomUUID();
      record = { user, target, generation, instance, publication, version: crypto.randomUUID(), grants, recipes, approved, settings, lastScheduled: sameAuthority ? previous.lastScheduled : undefined };
      this.ctx.storage.transactionSync(() => {
        if (saved && saved.instance !== instance) {
          if (id) subs.archive(saved.instance);
          else subs.remove(saved.instance);
        }
        subs.put(record!);
      });
      if (id) {
        if (saved && saved.instance !== instance) this.cancelRetired(saved.instance);
        try { await this.setupPrivate(user, id, instance); }
        catch { throw new Error('Settings saved, but setup did not finish. Reload and check your schedule.'); }
      }
    }
    if (record?.publication && (!this.isShareCurrent(user, record.publication) || subs.byInstance(record.instance)?.version !== record.version))
      throw new Error('Shared agent access changed. Reload your agents.');
    const staleRecipe = record?.recipes?.some(r => !connections.some(c => c.id === r.connection && recipeTool(c, r.definition)?.version === r.version));
    return { version: record?.version, publication: record?.publication, grants: grants.map(g => ({ ...g, repositories: g.repositories?.map(r => r.split('#')[0]) })),
      recipes: record?.recipes?.map(r => ({ ...r, repositories: r.repositories.map(repo => repo.split('#')[0]) })),
      connections, sites, page: record?.approved, settings: record?.settings,
      blocked: !change && (staleRecipe || grants.length !== wanted.length) ? 'A connected tool changed or was removed. Review and save the remaining tools.' : undefined,
    };
  }

  async chatTools(user: string, call?: ConnectedCall, version?: string) {
    const sub = this.subscriptions().current(user, 'chat');
    if (!sub || !allGrants(sub).length) throw new Error('Choose chat tools in Settings → Connections.');
    if ((call || version) && sub.version !== version) throw new Error('Permissions changed. Start a new chat.');
    const result = await this.connected(user, 'chat', call, sub.instance);
    if (this.subscriptions().current(user, 'chat')?.version !== sub.version) throw new Error('Chat permissions changed.');
    return { version: sub.version, result };
  }

  async connected(user: string, target: string, call?: ConnectedCall, instance?: string) {
    this.checkTarget(target);
    const sub = this.subscriptions().current(user, target);
    if (!sub || !allGrants(sub).length || (sub.instance !== instance) || !await this.authorized(user, target, sub.instance))
      throw new Error('Review your personal tools in Settings → Connections or on the agent page.');
    if (!call) {
      const { connections } = await directory().listConnections(user) as unknown as Pick<GrantSettings, 'connections'>;
      const direct = sub.grants.flatMap(g => {
        const c = connections.find(c => c.id === g.connection);
        const t = c?.tools.find(t => t.name === g.tool && t.version === g.version);
        return c && t ? [{ connection: c.id, server: c.name, tool: t.name, description: t.description, readOnly: t.readOnly,
          repositories: g.repositories?.map(r => r.split('#')[0]), schema: t.schema }] : [];
      });
      if (!await this.authorized(user, target, sub.instance)) throw new Error('Tool access changed.');
      return [...recipeTools(sub.recipes), ...direct];
    }
    if (call.connection === RECIPE_CONNECTION) {
      const recipe = sub.recipes?.find(r => r.definition.name === call.tool);
      if (!recipe || Object.keys(call.args).length) throw new Error('Choose an installed recipe and call it with {}.');
      return executeRecipe(recipe, async (grant, request) => {
        this.reserveWebFetch();
        return directory().invokeConnection(user, this.meta('id')!, [grant], request, target, sub.instance, sub.generation);
      }, () => this.authorized(user, target, sub.instance));
    }
    const grant = sub.grants.find(g => g.connection === call.connection && g.tool === call.tool);
    if (!grant) throw new Error('Tool not granted to this agent.');
    this.reserveWebFetch();
    const result = await directory().invokeConnection(user, this.meta('id')!, [grant], call, target, sub.instance, sub.generation);
    if (!await this.grantActive(user, target, grant, sub.instance)) throw new Error('Tool access changed.');
    return result;
  }

  async grantActive(user: string, target: string, grant: ToolGrant, instance: string) {
    this.checkTarget(target);
    const current = this.subscriptions().byInstance(instance);
    if (current?.publication && !await this.sharedInstructions(user, current.publication)) return false;
    return current?.user === user && current.target === target && (!current.publication || !!this.subscriptions().byInstance(instance)) &&
      (!current.settings || current.settings.sites.every(h => this.webPolicy().personal?.includes(h))) &&
      allGrants(current).some(g => g.connection === grant.connection && g.tool === grant.tool && g.version === grant.version &&
        JSON.stringify(g.repositories) === JSON.stringify(grant.repositories));
  }

  private webPolicy(): Record<string, string[]> {
    return JSON.parse(this.meta('web_access') ?? '{}');
  }

  async webAccess(target: string, change?: { hosts: unknown }) {
    if (!['remote', 'chat', 'personal'].includes(target)) throw new Error('Workspace agents cannot access external sources.');
    const policy = this.webPolicy();
    if (change) {
      const hosts = webHosts(change.hosts, !!this.env.DEPLOYMENT);
      if (hosts.length) policy[target] = hosts;
      else delete policy[target];
      this.setMeta('web_access', JSON.stringify(policy));
    }
    return policy[target] ?? [];
  }

  private reserveWebFetch() {
    const minute = Math.floor(Date.now() / 60000);
    const [last, count] = (this.meta('web_rate') ?? '').split(':').map(Number);
    const used = last === minute ? count : 0;
    if (used >= 30) throw new Error('This workspace has reached 30 web requests this minute. Try again next minute.');
    this.setMeta('web_rate', minute + ':' + (used + 1));
  }

  private async fetchFor(target: string, args: Record<string, unknown>) {
    if (this.activeFetches >= 4) throw new Error('Four web requests are already in progress. Try again shortly.');
    this.activeFetches++;
    try {
      return await fetchWeb(args, this.webPolicy()[target] ?? [], !!this.env.DEPLOYMENT, () => this.reserveWebFetch());
    } finally {
      this.activeFetches--;
    }
  }

  async chatWebFetch(args: Record<string, unknown>) {
    return this.fetchFor('chat', args);
  }

  async listTools(readOnly: boolean) {
    const hosts = this.webPolicy().remote ?? [];
    return TOOLS.filter(t => !t.personal && (!readOnly || t.readOnly) && (t.name !== 'web_fetch' || hosts.length)).map(t => ({
      name: t.name, title: t.title, inputSchema: t.inputSchema, annotations: toolAnnotations(t),
      description: t.name === 'web_fetch' ? t.description + ' Allowed sites: ' + hosts.join(', ') : t.description,
    }));
  }

  /** run an agent tool on behalf of an actor (MCP, REST, CLI) */
  async runTool(name: string, args: Record<string, unknown>, actor: Actor, readOnly: boolean, backgroundId?: string, instance?: string, team?: string): Promise<{ ok: boolean; result?: unknown; error?: string }> {
    // Resolve the immutable runtime identity before constructing the Workspace.
    // An incoming MCP actor or a shared page cannot select a subscriber.
    const sub = instance ? this.subscriptions().byInstance(instance) : undefined;
    if (instance !== undefined && (!sub || !backgroundId || sub.target !== 'agent:' + backgroundId))
      return { ok: false, error: 'Subscription revoked' };
    if (backgroundId !== undefined) actor = { ...actor, id: agentActorId({ ownerId: this.ownerId(), agentId: backgroundId, subscriber: sub?.user, team }) };
    // an agent can do no more than the person it acts for, and nothing once that person has left
    const role = await directory().role(this.workspaceFor(actor).principal, this.meta('id') ?? '');
    if (backgroundId !== undefined) {
      if (!sub && (name === 'web_fetch' || name === 'list_connected_tools' || name === 'call_connected_tool'))
        return { ok: false, error: 'Workspace agents cannot access external sources.' };
      if (!await this.runnable(backgroundId, instance, team))
        return { ok: false, error: 'Agent approval has changed.' };
      if (!canWrite(role))
        return { ok: false, error: 'Agent access revoked' };
    }
    if (!role) return { ok: false, error: 'No access to this workspace: the person this agent acts for is no longer a member.' };
    if (!canWrite(role)) readOnly = true;
    if (!readOnly && actor.isAgent && !backgroundId)
      await this.upsertMember({ id: actor.id, name: actor.name, handle: actor.id.split(':').pop()!, role: 'member', isAgent: true });
    const ws = this.workspaceFor(actor);
    // the workspace's own guard, so no tool (even a reading one) can write on a read-only connection
    ws.readOnly = readOnly || !!sub;
    // code from a remote agent runs in every member's browser: it waits for a person to enable it
    if (name === 'save_plugin') args = { ...args, enabled: false };
    try {
      const result = await runTool(ws, name, args, {
        connected: !sub ? undefined : call => this.connected(ws.principal, 'agent:' + backgroundId, call, instance),
        webFetch: request => sub ? fetchWeb(request, sub.settings!.sites, !!this.env.DEPLOYMENT, () => this.reserveWebFetch())
          : this.fetchFor('remote', request),
        recentChanges: (o) => this.recentChanges(o),
      }, { readOnly: readOnly || (!!sub && name !== 'call_connected_tool') });
      if (sub && !await this.runnable(backgroundId!, instance)) throw new Error('Subscription changed.');
      if (!sub) this.agentActivity(actor, name, args);
      return { ok: true, result };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  }

  private agentActivity(actor: Actor, tool: string, args: Record<string, unknown>) {
    if (!actor.isAgent) return;
    let pageId: string | null = null;
    const ref = (args.page ?? args.block) as string | undefined;
    if (ref && this.store) pageId = this.store.page(ref)?.id ?? this.store.pageByTitle(ref)?.id ?? this.store.block(ref)?.pageId ?? null;
    this.agentPeers.set(actor.id, {
      sid: 'agent:' + actor.id,
      userId: actor.id,
      name: actor.name,
      color: '#8e4ec6',
      isAgent: true,
      pageId,
      activity: tool.replace(/_/g, ' '),
      at: Date.now(),
    });
    this.broadcastPresence();
    if (!this.vault?.migrating && !this.pendingAgents().length) this.ctx.storage.setAlarm(Date.now() + AGENT_PRESENCE_MS + 1000);
  }

  private pendingAgents() {
    return this.vault ? this.sql.exec('SELECT id FROM agent_migrations LIMIT 4').toArray() : [];
  }

  // Invoked for each membership on sign-in, including workspaces the user hasn't opened.
  async encryptionStatus() {
    if (!this.vault) return 'development';
    if (!this.vault.migrating && !this.pendingAgents().length) return 'encrypted';
    if ((await this.ctx.storage.getAlarm()) === null) await this.ctx.storage.setAlarm(Date.now() + 1000);
    return 'migrating';
  }

  async alarm() {
    this.broadcastPresence();
    if (this.vault) {
      if (this.vault.migrating) advanceWorkspace(this.ctx.storage, this.vault);
      for (const row of this.pendingAgents()) {
        if (await backgroundAgent(this.meta('id') + ':' + row.id).encryptHistory())
          this.sql.exec('DELETE FROM agent_migrations WHERE id=?', row.id);
      }
      if (this.vault.migrating || this.pendingAgents().length) {
        await this.ctx.storage.setAlarm(Date.now() + 1000);
        return;
      }
    }
    for (const row of this.sql.exec('SELECT runtime FROM retired_jobs ORDER BY rowid LIMIT 10').toArray())
      await this.cancelRuntime(String(row.runtime));
    const remaining = this.sql.exec('SELECT 1 FROM retired_jobs LIMIT 1').toArray().length;
    if (this.agentPeers.size || remaining) await this.ctx.storage.setAlarm(Date.now() + AGENT_PRESENCE_MS);
  }

  /**
   * The first op-log `n` at or after `since`, found by binary search on the primary key (about log2 of the
   * log's length in point reads), so a question about a recent window reads only that window. Nothing
   * deletes from the op log and `commit` numbers ops `MAX(n) + 1`, so `n` only grows, and `at` is the
   * commit's `Date.now()`, which grows with it. A Durable Object that restarts on another machine could see
   * its clock a few milliseconds behind the last commit's, so callers keep `at >= since` as well: an op
   * stamped earlier than one before it can only be missed if it's within that skew of the window's edge.
   * Probes ask for the first op at or after a number, not for that number, so a gap in `n` can't mislead it.
   */
  private firstOpSince(since: number): number {
    let lo = 0;
    let hi = Number(this.sql.exec('SELECT MAX(n) AS m FROM oplog').toArray()[0]?.m ?? 0) + 1;
    // ops numbered up to `lo` are older than `since`; ops from `hi` on aren't
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      const op = this.sql.exec('SELECT n, at FROM oplog WHERE n >= ? ORDER BY n LIMIT 1', mid).toArray()[0] as { n: number; at: number } | undefined;
      if (!op || Number(op.n) >= hi) hi = mid;
      else if (Number(op.at) >= since) hi = Number(op.n);
      else lo = Number(op.n);
    }
    return hi;
  }

  recentChanges(opts: { since?: number; limit?: number; actor?: string }) {
    const since = opts.since ?? Date.now() - 864e5;
    // by actor, the (actor, at) index finds the window; otherwise seek it by `n` (`firstOpSince`). NOT INDEXED,
    // or SQLite walks the whole of oplog_entity to save sorting for the GROUP BY.
    const rows = this.sql
      .exec(
        opts.actor
          ? 'SELECT kind, id, actor, MAX(at) AS at, COUNT(*) AS n FROM oplog WHERE at >= ? AND actor = ? GROUP BY kind, id, actor ORDER BY at DESC LIMIT 2000'
          : 'SELECT kind, id, actor, MAX(at) AS at, COUNT(*) AS n FROM oplog NOT INDEXED WHERE n >= ? AND at >= ? GROUP BY kind, id, actor ORDER BY at DESC LIMIT 2000',
        ...(opts.actor ? [since, opts.actor] : [this.firstOpSince(since), since]),
      )
      .toArray() as { kind: string; id: string; actor: string; at: number; n: number }[];
    const store = this.load();
    const byPage = new Map<string, { pageId: string; title: string; actors: Set<string>; at: number; edits: number; comments: number }>();
    // a comment counts for the page its line is on now (or the page it's about)
    const commentPage = (id: string) => {
      const c = store.comments.get(id);
      const start = c?.threadId ? store.comments.get(c.threadId) : c;
      return start ? ((start.blockId && store.blocks.get(start.blockId)?.pageId) || start.pageId) : undefined;
    };
    for (const r of rows) {
      const pageId = r.kind === 'page' ? r.id : r.kind === 'block' ? store.blocks.get(r.id)?.pageId : r.kind === 'comment' ? commentPage(r.id) : undefined;
      if (!pageId) continue;
      const p = store.pages.get(pageId);
      if (!p) continue;
      const e = byPage.get(pageId) ?? { pageId, title: p.journalDate ?? p.title, actors: new Set<string>(), at: 0, edits: 0, comments: 0 };
      e.actors.add(r.actor);
      e.at = Math.max(e.at, r.at);
      if (r.kind === 'comment') e.comments++;
      else e.edits += r.n;
      byPage.set(pageId, e);
    }
    const names = new Map(this.members().map((m) => [m.id, m.name]));
    return [...byPage.values()]
      .sort((a, b) => b.at - a.at)
      .slice(0, opts.limit ?? 50)
      .map((e) => ({ pageId: e.pageId, title: e.title, at: new Date(e.at).toISOString(), edits: e.edits, ...(e.comments ? { comments: e.comments } : {}), by: [...e.actors].map((a) => names.get(a) ?? a.replace(/^agent:/, '') + (a.startsWith('agent:') ? ' (agent)' : '')) }));
  }

  /** actors (people and agents) that changed things recently */
  async activity(sinceMs: number) {
    const since = Date.now() - sinceMs;
    // NOT INDEXED, or SQLite walks the whole of oplog_actor to save sorting for the GROUP BY
    return this.sql
      .exec('SELECT actor, COUNT(*) AS n, MIN(at) AS first, MAX(at) AS last FROM oplog NOT INDEXED WHERE n >= ? AND at >= ? GROUP BY actor ORDER BY last DESC', this.firstOpSince(since), since)
      .toArray();
  }

  /** every page a line has been on, so a page's history finds lines that later moved away (filled from the op
      log once, then kept by `commit`) */
  private blockPagesReady = false;
  private indexBlockPages() {
    if (this.blockPagesReady) return;
    if (!this.meta('block_pages')) {
      this.sql.exec(
        "INSERT OR IGNORE INTO block_pages (page_id, block_id) SELECT DISTINCT json_extract(fields, '$.pageId'), id FROM oplog WHERE kind = 'block' AND CASE WHEN typeof(fields)='text' THEN json_extract(fields, '$.pageId') IS NOT NULL ELSE 0 END",
      );
      this.setMeta('block_pages', '1');
    }
    this.blockPagesReady = true;
  }

  /** a page's history as versions (shared/history.ts): its ops and its lines', in the order they arrived */
  async pageVersions(pageId: string): Promise<Version[]> {
    this.indexBlockPages();
    const rows = this.sql.exec(
      `SELECT n, kind, id, fields, t, actor, at FROM oplog WHERE kind = 'page' AND id = ?
       UNION ALL SELECT o.n, o.kind, o.id, o.fields, o.t, o.actor, o.at FROM block_pages bp JOIN oplog o ON o.kind = 'block' AND o.id = bp.block_id WHERE bp.page_id = ?
       ORDER BY n`,
      pageId,
      pageId,
    ) as unknown as Iterable<LoggedOp>;
    const vault = this.vault;
    function* decrypted() {
      for (const row of rows as Iterable<LoggedOp & { n: number }>)
        yield { ...row, fields: read(vault, opContext(row.kind, row.id, row.n), row.fields) };
    }
    return groupVersions(decrypted());
  }

  /**
   * Revert everything an actor changed since a time: each touched field goes back to the value it had
   * before the actor's first change in the window (entities the actor created are deleted).
   */
  async revert(actorId: string, since: number, by: Actor) {
    const store = this.load();
    const rows = this.sql.exec('SELECT n, kind, id, fields FROM oplog WHERE actor = ? AND at >= ? ORDER BY n ASC', actorId, since).toArray() as { n: number; kind: EntityKind; id: string; fields: string }[];
    const firstSeen = new Map<string, { n: number; kind: EntityKind; id: string; fields: Set<string> }>();
    for (const r of rows) {
      const key = r.kind + ':' + r.id;
      const e = firstSeen.get(key) ?? { n: r.n, kind: r.kind, id: r.id, fields: new Set<string>() };
      const names = Object.keys(JSON.parse(read(this.vault, opContext(r.kind, r.id, r.n), r.fields)));
      const projection = r.kind === 'page' && names.some(isProp);
      for (const f of names) if (!(projection && f === 'props')) e.fields.add(f);
      firstSeen.set(key, e);
    }
    const ws = this.workspaceFor(by);
    let reverted = 0;
    ws.transact(() => {
      for (const e of firstSeen.values()) {
        const prior = this.sql.exec('SELECT n, fields, t FROM oplog WHERE kind = ? AND id = ? AND n < ? ORDER BY n ASC', e.kind, e.id, e.n).toArray();
        if (!prior.length) {
          // created by the actor
          ws.writeRaw(e.kind, e.id, { deleted: true });
          reverted++;
          continue;
        }
        const before: Record<string, unknown> = {};
        const replay = propertyLog();
        for (const p of prior) Object.assign(before, replay(e.kind, e.id, JSON.parse(read(this.vault, opContext(e.kind, e.id, Number(p.n)), p.fields)), String(p.t)));
        if (e.kind === 'page' && e.fields.has('props')) {
          before.props = Object.fromEntries(Object.entries(before).filter(([k, v]) => isProp(k) && v != null).map(([k, v]) => [propName(k), v]));
        }
        const patch: Record<string, unknown> = {};
        for (const f of e.fields) if (f in before || (e.kind === 'page' && isProp(f))) patch[f] = before[f] ?? null;
        if (Object.keys(patch).length) {
          ws.writeRaw(e.kind, e.id, patch);
          reverted++;
        }
      }
    });
    void store;
    return { reverted };
  }

  async capture(input: { text?: string; title?: string; url?: string; target?: CaptureTarget | string; timestamp?: boolean }, actor: Actor) {
    if (actor.isAgent) {
      if (!canWrite(await directory().role(this.workspaceFor(actor).principal, this.meta('id') ?? ''))) throw new Error('Agent access revoked');
      await this.upsertMember({ id: actor.id, name: actor.name, handle: actor.id.split(':').pop()!, role: 'member', isAgent: true });
    }
    return applyCapture(this.workspaceFor(actor), input);
  }

  private readLastRewind(): RewindRecord | null {
    const raw = this.meta('last_rewind');
    if (!raw) return null;
    return JSON.parse(raw) as RewindRecord;
  }

  private allRewindOps(where = '', ...params: unknown[]): RewindOp[] {
    const sql = `SELECT n, kind, id, fields, actor, at, t FROM oplog ${where} ORDER BY n ASC`;
    const replay = propertyLog();
    return (this.sql.exec(sql, ...params).toArray() as { n: number; kind: EntityKind; id: string; fields: string; actor: string | null; at: number; t: string }[]).map((r) => ({
      n: Number(r.n),
      kind: r.kind,
      id: r.id,
      fields: replay(r.kind, r.id, JSON.parse(read(this.vault, opContext(r.kind, r.id, r.n), r.fields)), r.t),
      actor: r.actor,
      at: Number(r.at),
    }));
  }

  /** Preview what rewinding by `minutes` would undo, plus info on the last rewind if any. */
  async rewindPreview(minutes: number) {
    const mins = Math.max(1, Math.min(7 * 24 * 60, Math.round(minutes)));
    const targetAt = Date.now() - mins * 60_000;
    const ops = this.allRewindOps('NOT INDEXED WHERE n >= ? AND at >= ?', this.firstOpSince(targetAt), targetAt);
    const last = this.readLastRewind();
    return {
      minutes: mins,
      preview: previewRewind(ops, targetAt),
      lastRewind: last ? { id: last.id, at: last.at, targetAt: last.targetAt, minutes: last.minutes, by: last.by, count: last.entities.length } : null,
    };
  }

  /** Roll the entire workspace back by `minutes`, recording enough state for Undo Last Rewind. */
  async rewind(minutes: number, by: Actor) {
    const mins = Math.max(1, Math.min(7 * 24 * 60, Math.round(minutes)));
    const targetAt = Date.now() - mins * 60_000;
    const ops = this.allRewindOps();
    const patches = computeRewindPatches(ops, targetAt);
    const ws = this.workspaceFor(by);
    ws.transact(() => {
      for (const p of patches) ws.writeRaw(p.kind, p.id, p.patch);
    });
    const maxRow = this.sql.exec('SELECT MAX(n) AS m FROM oplog').toArray()[0];
    const afterN = Number(maxRow?.m ?? 0);
    const record: RewindRecord = {
      id: uid(),
      at: Date.now(),
      targetAt,
      minutes: mins,
      by: by.id,
      afterN,
      entities: patches.map((p) => ({ kind: p.kind, id: p.id, before: p.before })),
    };
    this.setMeta('last_rewind', JSON.stringify(record));
    return {
      reverted: patches.length,
      rewind: { id: record.id, at: record.at, targetAt: record.targetAt, minutes: record.minutes, by: record.by, count: record.entities.length },
    };
  }

  /** Undo the most recent rewind, either merging edits made afterwards or discarding them. */
  async undoRewind(mode: 'merge' | 'discard', by: Actor) {
    const record = this.readLastRewind();
    if (!record) throw new Error('There is no previous rewind to undo.');
    const opsAfter = this.allRewindOps('WHERE n > ?', record.afterN);
    const opsBefore = mode === 'discard' ? this.allRewindOps('WHERE n <= ?', record.afterN) : [];
    const patches = computeUndoRewindPatches(record, opsAfter, opsBefore, mode);
    const ws = this.workspaceFor(by);
    ws.transact(() => {
      for (const p of patches) ws.writeRaw(p.kind, p.id, p.patch);
    });
    this.sql.exec("DELETE FROM meta WHERE k = 'last_rewind'");
    return { restored: patches.length, mode };
  }

  async exportStates() {
    return this.load().allStates();
  }

  /** import entity states (e.g. a local-only workspace being synced for the first time) */
  async importStates(states: EntityState[], actor: string) {
    const store = this.load();
    const before = new Map<string, string>();
    for (const s of states) before.set(s.k + ':' + s.id, JSON.stringify(store.clocks.get(s.k + ':' + s.id) ?? {}));
    // written on a device whose clock is ahead: as of now. The device fetches the workspace afresh after this.
    const limit = latestAllowed(this.clock.latest);
    states = states.map((s) => {
      const early = Object.keys(s.c).filter((field) => tooEarly(s.c[field], limit));
      if (!early.length) return s;
      const t = this.clock.now();
      return { ...s, c: { ...s.c, ...Object.fromEntries(early.map((field) => [field, t])) } };
    });
    store.mergeStates(states, 'remote');
    const ops: Op[] = [];
    let imported = 0;
    for (const s of states) {
      const st = store.state(s.k, s.id);
      if (st && JSON.stringify(store.clocks.get(s.k + ':' + s.id)) !== before.get(s.k + ':' + s.id)) {
        imported++;
        if (st.k === 'page') {
          ops.push(...pageOps(st, actor));
          continue;
        }
        // record as an op with the newest clock (for the log); full state is persisted by commit
        const t = Object.values(st.c).sort().pop()!;
        ops.push({ k: s.k, id: s.id, f: st.f, t, a: actor });
      }
    }
    this.commit(ops, actor, null);
    return { imported };
  }

  // ---------------- files (fallback when no R2 bucket is bound) ----------------

  /**
   * A file's details sit on its first part (part 0): the name as uploaded, its size, when and by whom. Tables
   * from before they were recorded gain the columns, and each file its size from the parts it has; when and
   * by whom stay unknown.
   */
  private migrateFiles() {
    const cols = new Set(this.sql.exec('PRAGMA table_info(files)').toArray().map((r) => r.name as string));
    if (cols.has('size')) return;
    this.ctx.storage.transactionSync(() => {
      for (const [c, t] of [['name', 'TEXT'], ['size', 'INTEGER'], ['uploaded_at', 'INTEGER'], ['uploaded_by', 'TEXT']] as const)
        if (!cols.has(c)) this.sql.exec(`ALTER TABLE files ADD COLUMN ${c} ${t}`);
      this.sql.exec('UPDATE files SET size = (SELECT SUM(LENGTH(f.data)) FROM files f WHERE f.key = files.key) WHERE part = 0');
    });
  }

  async putFile(key: string, type: string, data: ArrayBuffer, meta?: { name: string; size: number; uploadedAt: number; by: string }) {
    const bytes = new Uint8Array(data);
    const PART = 1_000_000;
    const opaque = this.vault ? storedKey(key) : key;
    const name = this.vault ? this.vault.seal(['file-name', opaque], JSON.stringify({ key, name: meta?.name ?? null })) : meta?.name ?? null;
    this.ctx.storage.transactionSync(() => {
      const previous = this.findFile(key);
      if (previous) this.sql.exec('DELETE FROM files WHERE key = ?', previous);
      // part 0 carries the details in the same INSERT: updating it afterwards would rewrite its whole ~1 MB again
      const details = [name, meta?.size ?? bytes.length, meta?.uploadedAt ?? null, meta?.by ?? null];
      for (let i = 0, p = 0; i < bytes.length || p === 0; i += PART, p++) {
        const part = bytes.subarray(i, i + PART);
        this.sql.exec(
          'INSERT INTO files (key, part, type, data, name, size, uploaded_at, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          opaque, p, type, this.vault ? this.vault.seal(fileContext(key, p), part) : part, ...(p === 0 ? details : [null, null, null, null]),
        );
      }
    });
    return { key };
  }

  async fileBytes(): Promise<number> {
    return Number(this.sql.exec('SELECT COALESCE(SUM(size), 0) AS bytes FROM files WHERE part = 0').toArray()[0].bytes);
  }

  /** a page of files in key order, after `cursor` (a key) */
  async listFiles(cursor: string | null, limit: number) {
    const rows = this.sql
      .exec('SELECT key, type, name, size, uploaded_at, uploaded_by FROM files WHERE part = 0 AND key > ? ORDER BY key LIMIT ?', cursor ?? '', limit + 1)
      .toArray()
      .map((r) => Object.assign(r, fileDetails(this.vault, String(r.key), r.name)))
      .map((r) => ({
        key: r.key as string,
        name: (r.name as string | null) || (r.key as string).split('/').pop() || 'file',
        type: (r.type as string | null) || 'application/octet-stream',
        size: Number(r.size ?? 0),
        uploadedAt: (r.uploaded_at as number | null) ?? null,
        by: (r.uploaded_by as string | null) ?? null,
      }));
    return { rows: rows.slice(0, limit), more: rows.length > limit };
  }

  async deleteFiles(keys: string[]) {
    this.ctx.storage.transactionSync(() => {
      for (const k of keys) {
        const found = this.findFile(k);
        if (found) this.sql.exec('DELETE FROM files WHERE key = ?', found);
      }
    });
  }

  /** of these file ids, the ones something in the workspace uses (shared/fileUsage.ts): those can't be deleted */
  async filesInUse(wsId: string, ids: string[]): Promise<string[]> {
    const uses = fileUsage(this.load(), wsId);
    return ids.filter((id) => uses.has(id));
  }

  /** the key a file id is stored under, if any (an id is the first part of a key: `<id>/<name>`) */
  async fileKeyFor(id: string): Promise<string | null> {
    const row = this.sql.exec("SELECT key,name FROM files WHERE part=0 AND key >= ? AND key < ? LIMIT 1", id + '/', id + '0').toArray()[0];
    return row ? fileDetails(this.vault, String(row.key), row.name).key : null;
  }

  private findFile(key: string) {
    const row = this.sql.exec('SELECT key,name FROM files WHERE key IN (?,?) AND part=0', storedKey(key), key).toArray()[0];
    if (row && fileDetails(this.vault, String(row.key), row.name).key === key) return String(row.key);
    return null;
  }

  async getFile(key: string): Promise<{ type: string; data: ArrayBuffer } | null> {
    const found = this.findFile(key);
    if (!found) return null;
    const head = this.sql.exec('SELECT type,size FROM files WHERE key=? AND part=0', found).toArray()[0];
    const out = new Uint8Array(Number(head.size));
    let offset = 0;
    for (const row of this.sql.exec('SELECT part,data FROM files WHERE key=? ORDER BY part', found)) {
      const raw = row.data as ArrayBuffer;
      const part = this.vault && found !== key ? this.vault.open(fileContext(key, Number(row.part)), raw) : new Uint8Array(raw);
      out.set(part, offset);
      offset += part.length;
    }
    if (offset !== out.length) throw new Error('Incomplete file');
    return { type: head.type as string, data: out.buffer };
  }

  // ---------------- WebSocket sync ----------------

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected websocket', { status: 426 });
    const userId = request.headers.get('X-User-Id')!;
    const role = userId && await directory().role(userId, this.meta('id') ?? '');
    if (!role) return new Response('Forbidden', { status: 403 });
    const member = this.members().find((m) => m.id === userId && !m.isAgent);
    if (!member) return new Response('Forbidden', { status: 403 });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [userId]);
    server.serializeAttachment({ sid: uid(8), userId, name: member?.name ?? 'Someone', role, at: Date.now() } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return;
    }
    const a = ws.deserializeAttachment() as Attachment;
    if (!msg || !a) return;
    // A socket can hibernate across role changes. Check the directory again before
    // releasing a snapshot or accepting any batch, including a pagehide flush.
    if (msg.t === 'hello' || msg.t === 'push') {
      const role = await directory().role(a.userId, this.meta('id') ?? '');
      if (!role || !this.sql.exec('SELECT 1 FROM members WHERE id=?', a.userId).toArray().length) {
        ws.close(4003, 'removed');
        return;
      }
      a.role = role;
    }
    const send = (m: ServerMsg) => ws.send(JSON.stringify(m));
    switch (msg.t) {
      case 'hello': {
        const store = this.load();
        // Repair once at the source, before the initial snapshot (including for readers).
        ensureAgentsCollection(this.workspaceFor({ id: 'system', name: 'Sage' }));
        const members = this.members();
        const you = { ...members.find((m) => m.id === a.userId)!, role: a.role as Member['role'] };
        send({ t: 'welcome', you, members, seq: this.seq, workspace: { id: this.meta('id') ?? '', name: this.meta('name') ?? 'Workspace' } });
        const since = Number(msg.since) || 0;
        if (since > this.seq) {
          // client is ahead of us (workspace was reset) — send everything
        }
        const from = since > this.seq ? 0 : since;
        a.kinds = msg.kinds === true;
        let batch: EntityState[] = [];
        const rows = this.sql.exec('SELECT kind, id, data, clocks, seq FROM entities WHERE seq > ? ORDER BY seq', from);
        for (const r of rows) {
          if (!a.kinds && !BASE_KINDS.includes(r.kind as string)) continue;
          batch.push(unpackPropertyClocks({ k: r.kind as EntityKind, id: r.id as string, f: JSON.parse(read(this.vault, entityContext(String(r.kind), String(r.id)), r.data)), c: JSON.parse(r.clocks as string), s: r.seq as number }));
          if (batch.length >= CHUNK) {
            send({ t: 'states', states: batch, seq: this.seq, done: false });
            batch = [];
          }
        }
        send({ t: 'states', states: batch, seq: this.seq, done: true });
        void store;
        a.ready = true;
        ws.serializeAttachment(a);
        this.broadcastPresence();
        break;
      }
      case 'push': {
        if (!canWrite(a.role)) {
          send({ t: 'error', message: 'Read-only access' });
          send({ t: 'ack', id: msg.id, seq: this.seq, refused: 'read_only' });
          return;
        }
        const store = this.load();
        const sent = Array.isArray(msg.ops) ? msg.ops : [];
        const valid = sent.filter(acceptedOp);
        // All of the push or none: the device re-dates what's early and sends it again
        const limit = latestAllowed(this.clock.latest);
        if (valid.some((op) => tooEarly(op.t, limit))) {
          send({ t: 'early', id: msg.id, limit, now: Date.now(), after: this.clock.now() });
          return;
        }
        // never trust client attribution
        const ops = valid.map(({ k, id, f, t }) => shapedOp({ k, id, f, t, a: a.userId }));
        let refused = valid.length < sent.length;
        try {
          this.commit(store.applyOps(ops, 'remote'), a.userId, ws);
        } catch (e) {
          this.store = null; // it may hold part of the push
          if (!tooBig(e)) throw e; // unacknowledged, so the device sends it again
          // One write that can't be stored mustn't take the rest with it, or come back for ever.
          for (const op of ops) {
            try {
              this.commit(this.load().applyOps([op], 'remote'), a.userId, ws);
            } catch (e) {
              if (!tooBig(e)) throw e;
              refused = true;
            }
          }
        }
        send({ t: 'ack', id: msg.id, seq: this.seq, ...(refused ? { refused: 'invalid' as const } : {}) });
        break;
      }
      case 'presence': {
        a.pageId = typeof msg.pageId === 'string' ? msg.pageId.slice(0, 100) : null;
        a.blockId = typeof msg.blockId === 'string' ? msg.blockId.slice(0, 100) : null;
        a.at = Date.now();
        ws.serializeAttachment(a);
        this.broadcastPresence();
        break;
      }
      case 'ping':
        send({ t: 'pong' });
        break;
    }
  }

  private peers(): Peer[] {
    const out: Peer[] = [];
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Attachment | null;
      if (!a?.ready) continue;
      out.push({ sid: a.sid, userId: a.userId, name: a.name, color: colorFor(a.userId), pageId: a.pageId, blockId: a.blockId, at: a.at });
    }
    const now = Date.now();
    for (const [id, p] of this.agentPeers) {
      if (now - p.at > AGENT_PRESENCE_MS) this.agentPeers.delete(id);
      else out.push(p);
    }
    return out;
  }

  private broadcastPresence() {
    this.broadcast({ t: 'presence', peers: this.peers() });
  }

  async webSocketClose(ws: WebSocket) {
    try {
      ws.close();
    } catch {
      /* already closed */
    }
    const a = ws.deserializeAttachment() as Attachment | null;
    if (a) {
      a.ready = false;
      ws.serializeAttachment(a);
    }
    this.broadcastPresence();
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws);
  }
}
