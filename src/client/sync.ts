// SyncClient: keeps a local replica in step with its WorkspaceDO over a WebSocket.
// Local edits are durable in the IndexedDB outbox first, so they survive reloads and offline periods.
import { Debouncer } from '@tanstack/react-pacer';
import { coalesceOps } from '../../shared/ops';
import { HLC } from '../../shared/hlc';
import type { Store } from '../../shared/store';
import type { Member, Op } from '../../shared/types';
import type { ClientMsg, Peer, Refusal, ServerMsg } from '../../shared/protocol';
import type { LocalDB } from './db';

export type SyncStatus = 'local' | 'connecting' | 'syncing' | 'synced' | 'offline' | 'paused' | 'error';

/**
 * What the connection has been through, for the sync details panel. A WebSocket that fails to open says
 * nothing about why (close code 1006, no reason), so after a failed attempt the client asks the server
 * over plain HTTP, whose answer (a status and an error message, or no answer) usually explains it.
 */
export interface SyncDiag {
  /** attempts since the last time the connection opened */
  attempts: number;
  /** when the current run of attempts without a connection began (null while connected) */
  failingSince: number | null;
  /** when the attempt in progress started (null when none is waiting for the server) */
  attemptStarted: number | null;
  /** how the last connection ended: one that never opened, or an open one that dropped */
  lastClose: { at: number; afterMs: number; opened: boolean; code: number; reason?: string } | null;
  nextRetryAt: number | null;
  /** the last check of the server after an attempt that didn't open (one at a time) */
  probe: { at: number; ms: number; status?: number; error?: string; timedOut?: boolean } | null;
  /** when the replica last finished syncing with the server */
  lastSyncedAt: number | null;
}

/**
 * Local edits reach the server once typing pauses for PUSH_IDLE, and at least every PUSH_MAX while it doesn't.
 * Each keystroke is a write of the whole line (and a touch of its page), already safe in the outbox on this
 * device; sending them one by one made the server log, store and broadcast every intermediate line. Waiting
 * for a pause lets a run of them go as one coalesced write per entity.
 */
export const PUSH_IDLE = 1000;
export const PUSH_MAX = 5000;

/** how long the server check waits for an answer before calling the server unresponsive */
const PROBE_TIMEOUT = 15000;
/** a connection still not open after this long gets the server checked without waiting for it to give up */
const SLOW_CONNECT = 8000;
/** an open socket pings this often: Cloudflare closes one idle for ~100 minutes, and the reconnect wakes the DO */
const KEEPALIVE = 10 * 60_000;
/** byte for byte the request of the WorkspaceDO's `setWebSocketAutoResponse`: anything else wakes the object */
const PING = '{"t":"ping"}';

export interface SyncEvents {
  status(s: SyncStatus, detail?: string): void;
  members(m: Member[], you?: Member): void;
  presence(p: Peer[]): void;
  workspace(w: { id: string; name: string }): void;
  unauthorized(): void;
  /** edits dated later than `limit` were dated again and queued: copies not in the outbox yet are out of date */
  redated(limit: number): void;
  /** the server turned some of this device's edits away for good */
  refused(why: Refusal): void;
  /** this person can't open the workspace any more */
  removed(): void;
  /** the workspace was deleted (its owner deleted it, or their account) */
  deleted(): void;
  diag(d: SyncDiag): void;
}

export class SyncClient {
  private ws: WebSocket | null = null;
  private seq = 0;
  private inflight: { id: string; keys: number[] } | null = null;
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  /** sends PING while the current socket is open */
  private pinger: ReturnType<typeof setInterval> | null = null;
  /** when the oldest change waiting for the next push was made (null when none is waiting) */
  private waitingSince: number | null = null;
  private pusher = new Debouncer(() => void this.flush(), {
    wait: () => (this.waitingSince === null ? PUSH_IDLE : Math.max(0, Math.min(PUSH_IDLE, this.waitingSince + PUSH_MAX - Date.now()))),
    onExecute: () => (this.waitingSince = null),
  });
  /** callers of `pushNow` waiting for the outbox to empty */
  private drained: (() => void)[] = [];
  private reading = false;
  /**
   * The ops given to `nudge` that the server may not have yet, kept in memory for `leave`, which can't wait for
   * IndexedDB. `sending` of them were in the outbox when the push in flight read it, and go on its ack.
   */
  private unsent: Op[] = [];
  private sending = 0;
  /** fields given a new timestamp because the server refused the old one, which is kept here (`redate`) */
  private replaced = new Map<string, string>();
  private closed = false;
  private paused = false;
  private ready = false;
  /** this device's copy has been synced whole by a build that keeps kinds it doesn't know */
  private keepsKinds = false;
  status: SyncStatus = 'connecting';
  pending = 0;
  private presenceState: { pageId?: string | null; blockId?: string | null } = {};
  diag: SyncDiag = { attempts: 0, failingSince: null, attemptStarted: null, lastClose: null, nextRetryAt: null, probe: null, lastSyncedAt: null };
  private probing = false;

  constructor(
    private workspaceId: string,
    private store: Store,
    private db: LocalDB,
    private clientId: string,
    private on: SyncEvents,
    /** the clock local edits are dated with */
    private clock: HLC,
  ) {}

  async start() {
    this.seq = (await this.db.getMeta<number>('seq')) ?? 0;
    // A copy last synced by a build that didn't keep unknown kinds was never sent any, and its place in the
    // stream is past them: it fetches the workspace whole once (merging what it has is a no-op), then says so.
    this.keepsKinds = (await this.db.getMeta<boolean>('kinds')) === true;
    if (!this.keepsKinds) this.seq = 0;
    this.pending = await this.db.countOps();
    window.addEventListener('online', this.onOnline);
    this.connect();
  }

  stop() {
    this.closed = true;
    window.removeEventListener('online', this.onOnline);
    if (this.timer) clearTimeout(this.timer);
    this.pusher.cancel();
    this.keepAlive(null);
    this.ws?.close();
    this.ws = null;
    this.settle();
  }

  private onOnline = () => {
    if (this.paused) return;
    if (!this.ws || this.ws.readyState > 1) {
      this.retry = 0;
      this.connect();
    }
  };

  /** Airplane mode: keep local edits in the IndexedDB outbox until resumed (reload resumes automatically). */
  pause() {
    if (this.closed || this.paused) return;
    this.paused = true;
    if (this.timer) clearTimeout(this.timer);
    this.pusher.cancel();
    this.keepAlive(null);
    const old = this.ws;
    this.ws = null;
    this.inflight = null;
    this.ready = false;
    old?.close();
    this.setDiag({ attemptStarted: null, nextRetryAt: null });
    this.setStatus('paused');
    this.settle();
  }

  resume() {
    if (this.closed || !this.paused) return;
    this.paused = false;
    this.retry = 0;
    this.connect();
  }

  get isPaused(): boolean {
    return this.paused;
  }

  /** try again now instead of waiting for the next attempt (or for one the server is slow to answer) */
  retryNow() {
    if (this.closed || this.paused || this.ws?.readyState === WebSocket.OPEN) return;
    const old = this.ws;
    this.ws = null; // its close event is now ignored
    old?.close();
    this.retry = 0;
    this.connect();
  }

  private setDiag(d: Partial<SyncDiag>) {
    this.diag = { ...this.diag, ...d };
    if (!this.closed) this.on.diag(this.diag);
  }

  private setStatus(s: SyncStatus, detail?: string) {
    this.status = s;
    if (!this.closed || s === 'error') this.on.status(s, detail);
  }

  private connect() {
    if (this.closed || this.paused) return;
    if (this.timer) clearTimeout(this.timer);
    this.setDiag({ nextRetryAt: null });
    if (!navigator.onLine) {
      this.setStatus('offline');
      return;
    }
    this.setStatus('connecting');
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${location.host}/api/workspaces/${this.workspaceId}/sync`);
    // the socket this replaces (retryNow, back online) may still be closing, its close event ignored from here on
    this.keepAlive(null);
    this.ws = ws;
    this.ready = false;
    let opened = false;
    const now = Date.now();
    this.setDiag({ attempts: this.diag.attempts + 1, failingSince: this.diag.failingSince ?? now, attemptStarted: now });
    const slow = setTimeout(() => this.ws === ws && !opened && void this.checkServer(), SLOW_CONNECT);
    ws.onopen = () => {
      if (this.closed || this.ws !== ws) return;
      clearTimeout(slow);
      opened = true;
      this.retry = 0;
      this.setDiag({ attempts: 0, failingSince: null, attemptStarted: null, probe: null });
      this.send({ t: 'hello', since: this.seq, clientId: this.clientId, kinds: true });
      this.keepAlive(ws);
    };
    // A message this build can't make sense of (a newer server's) is passed over, not allowed to stop the
    // ones after it: each is handled on its own.
    ws.onmessage = (e) => {
      if (this.closed || this.ws !== ws) return;
      let m: ServerMsg;
      try {
        m = JSON.parse(e.data);
      } catch {
        return;
      }
      this.onMessage(m).catch((err) => console.warn('[sync] could not handle a message', (m as { t?: string })?.t, err));
    };
    ws.onclose = (e) => {
      clearTimeout(slow);
      if (this.ws !== ws) return;
      this.keepAlive(null);
      this.inflight = null;
      this.ready = false;
      this.unsent = [];
      this.settle();
      if (this.closed) return;
      const at = Date.now();
      this.setDiag({ attemptStarted: null, lastClose: { at, afterMs: at - now, opened, code: e.code, reason: e.reason || undefined }, ...(opened ? { failingSince: at } : {}) });
      if (!opened) void this.checkServer();
      if (e.code === 4003) {
        this.setStatus('error', 'Removed from workspace');
        this.on.removed();
        return;
      }
      if (e.code === 4004) {
        this.setStatus('error', 'Workspace deleted');
        this.on.deleted();
        return;
      }
      this.setStatus(navigator.onLine ? 'connecting' : 'offline');
      const delay = Math.min(30000, 500 * 2 ** this.retry++) * (0.75 + Math.random() / 2);
      this.timer = setTimeout(() => this.connect(), delay);
      this.setDiag({ nextRetryAt: Date.now() + delay });
    };
    ws.onerror = () => {};
  }

  /** ping over `ws` every KEEPALIVE from now on, instead of over any earlier socket (null: over none) */
  private keepAlive(ws: WebSocket | null) {
    if (this.pinger) clearInterval(this.pinger);
    this.pinger = null;
    if (ws) this.pinger = setInterval(() => this.ws === ws && ws.readyState === WebSocket.OPEN && ws.send(PING), KEEPALIVE);
  }

  private setSynced() {
    this.setDiag({ lastSyncedAt: Date.now() });
    this.setStatus('synced');
  }

  /** after a connection that never opened: ask the server over HTTP why (signed out, failing, not answering) */
  private async checkServer() {
    if (this.probing) return;
    this.probing = true;
    const at = Date.now();
    try {
      const r = await fetch('/api/me', { headers: { accept: 'application/json', 'X-Sage-Client': '1' }, signal: AbortSignal.timeout(PROBE_TIMEOUT) });
      const d = (await r.json().catch(() => null)) as { error?: string; detail?: string; workspaces?: { id: string }[] } | null;
      this.setDiag({ probe: { at, ms: Date.now() - at, status: r.status, error: r.ok ? undefined : [d?.error, d?.detail].filter(Boolean).join(' ') || undefined } });
      if (r.status === 401 && !this.closed) {
        this.closed = true;
        if (this.timer) clearTimeout(this.timer);
        this.setDiag({ nextRetryAt: null });
        this.setStatus('error', 'Signed out');
        this.on.unauthorized();
      } else if (r.ok && Array.isArray(d?.workspaces) && !d.workspaces.some((w) => w.id === this.workspaceId) && !this.closed) {
        // removed while this wasn't connected: the server refuses the socket without saying why
        this.closed = true;
        if (this.timer) clearTimeout(this.timer);
        this.setDiag({ nextRetryAt: null });
        this.setStatus('error', 'Removed from workspace');
        this.on.removed();
      }
    } catch (e) {
      const timedOut = e instanceof DOMException && e.name === 'TimeoutError';
      this.setDiag({ probe: { at, ms: Date.now() - at, timedOut, error: timedOut ? undefined : navigator.onLine ? 'No answer (the request failed).' : 'This device is offline.' } });
    } finally {
      this.probing = false;
    }
  }

  private send(m: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  private async onMessage(m: ServerMsg) {
    switch (m.t) {
      case 'welcome':
        this.on.members(m.members, m.you);
        this.on.workspace(m.workspace);
        this.setStatus('syncing');
        break;
      case 'states': {
        if (m.states.length) {
          this.store.mergeStates(m.states, 'remote');
          await this.db.putStates(m.states.map((s) => this.store.state(s.k, s.id)!).filter(Boolean));
        }
        if (m.done) {
          this.seq = m.seq;
          await this.db.setMeta('seq', this.seq);
          if (!this.keepsKinds) {
            this.keepsKinds = true;
            await this.db.setMeta('kinds', true);
          }
          this.ready = true;
          if (this.presenceState) this.send({ t: 'presence', ...this.presenceState });
          await this.flush();
          if (!this.inflight) this.setSynced();
        }
        break;
      }
      case 'ops': {
        const applied = this.store.applyOps(m.ops, 'remote');
        const touched = new Map<string, { k: Op['k']; id: string }>();
        for (const o of applied) touched.set(o.k + ':' + o.id, { k: o.k, id: o.id });
        await this.db.putStates([...touched.values()].map((x) => this.store.state(x.k, x.id)!).filter(Boolean));
        // only advance our cursor when we're not mid-catch-up and have nothing in flight
        if (this.ready) {
          this.seq = Math.max(this.seq, m.seq);
          await this.db.setMeta('seq', this.seq);
        }
        break;
      }
      case 'early': {
        if (this.inflight?.id !== m.id) break; // sent while leaving: the outbox still has it
        await this.redate(m);
        break;
      }
      case 'ack': {
        if (this.inflight?.id === m.id) {
          if (m.refused) this.on.refused(m.refused);
          await this.db.removeOps(this.inflight.keys);
          this.inflight = null;
          this.unsent.splice(0, this.sending);
          this.sending = 0;
          this.pending = await this.db.countOps();
          this.seq = Math.max(this.seq, m.seq);
          await this.db.setMeta('seq', this.seq);
          // changes made while this push was out go with the next one, unless their push came and went
          if (this.pending) {
            if (!this.pusher.store.state.isPending) await this.flush();
          } else {
            this.setSynced();
            this.settle();
          }
        }
        break;
      }
      case 'presence':
        this.on.presence(m.peers);
        break;
      case 'members':
        this.on.members(m.members);
        break;
      case 'error':
        console.warn('[sync]', m.message);
        if (m.fatal) this.setStatus('error', m.message);
        break;
    }
  }

  /**
   * This device's clock is ahead, and the server kept nothing of the push. Set the clock by the server's, date
   * the writes it refused as of now, and send them again.
   */
  private async redate({ limit, now, after }: Extract<ServerMsg, { t: 'early' }>) {
    const early = (op: Op) => HLC.parse(op.t).wall > limit;
    // In one step, before anything else can be written or received: an edit dated by the corrected clock would
    // lose to one here still dated in the future. (Not twice: the clock may have moved on since it was corrected.)
    if (this.clock.latest > limit) this.clock.correct(now, after);
    const { ops, was } = this.store.redate(limit, () => this.clock.now());
    for (const [field, t] of was) this.replaced.set(field, t);
    this.on.redated(limit);
    this.unsent = [...ops, ...this.unsent.filter((op) => !early(op))];
    this.sending = 0;
    const old = (await this.db.pendingOps(await this.db.countOps())).filter((row) => early(row.op));
    // The new ops carry what this tab last wrote. The outbox is shared with other tabs, so it can also hold
    // writes this one never saw: those are dated again as they are, oldest first.
    const others: Op[] = [];
    for (const { op } of old.sort((a, b) => (a.op.t < b.op.t ? -1 : 1))) {
      const f = Object.fromEntries(Object.entries(op.f).filter(([field]) => !((this.replaced.get(`${op.k}:${op.id}:${field}`) ?? '') >= op.t)));
      if (Object.keys(f).length) others.push({ ...op, f, t: this.clock.now() });
    }
    this.store.applyOps(others, 'remote');
    const all = [...ops, ...others];
    await this.db.replaceOps(old.map((row) => row.key), all);
    await this.db.putStates(all.map((op) => this.store.state(op.k, op.id)!));
    this.inflight = null;
    await this.flush();
  }

  /** called after local ops were persisted to the outbox: they go to the server once editing pauses */
  nudge(ops: Op[]) {
    this.pending++;
    // offline or paused, the outbox alone carries them (sent whole on reconnecting)
    if (this.paused) return;
    if (this.ready) this.unsent.push(...ops);
    this.waitingSince ??= Date.now();
    this.pusher.maybeExecute();
  }

  /**
   * Send what's waiting now rather than at the next pause (before leaving, before asking the server to act on
   * the page). Resolves once the server has everything that was in the outbox, or at once when it can't be
   * reached; callers that can't wait long race it against a timeout.
   */
  pushNow(): Promise<void> {
    this.pusher.cancel();
    this.waitingSince = null;
    const done = new Promise<void>((resolve) => this.drained.push(resolve));
    void this.flush();
    return done;
  }

  /**
   * The page is going away (or hidden, which on a phone may be the last chance): send what the server may not
   * have yet in one synchronous message, since the page won't live to read the outbox. `extra` is what hasn't
   * reached the outbox yet. The outbox keeps all of it, and sends it again next time, which changes nothing:
   * a write the server already has is ignored.
   */
  leave(extra: Op[]) {
    if (this.paused) return;
    const ops = coalesceOps([...this.unsent, ...extra]);
    if (!ops.length || !this.ready || this.ws?.readyState !== WebSocket.OPEN) return;
    this.send({ t: 'push', id: 'leave-' + Math.random().toString(36).slice(2), ops });
  }

  /** resolve `pushNow` callers: the outbox is empty, or there's no connection to empty it over */
  private settle() {
    for (const resolve of this.drained.splice(0)) resolve();
  }

  private async flush() {
    // a push already out (or being read from the outbox) sends the rest when it's acknowledged
    if (this.paused) return this.settle();
    if (this.inflight || this.reading) return;
    if (!this.ready || this.ws?.readyState !== WebSocket.OPEN) return this.settle();
    this.reading = true;
    // everything nudged before this read is in the outbox it reads
    const nudged = this.unsent.length;
    let batch: { key: number; op: Op }[];
    try {
      batch = await this.db.pendingOps(500);
      this.pending = await this.db.countOps();
    } finally {
      this.reading = false;
    }
    if (!batch.length) return this.settle();
    if (this.ws?.readyState !== WebSocket.OPEN) return this.settle();
    const id = Math.random().toString(36).slice(2);
    // every op in the batch leaves the outbox on the ack, including those coalesced away
    this.inflight = { id, keys: batch.map((b) => b.key) };
    // a batch that's only part of the outbox may not hold them all: keep them until one that's all of it
    this.sending = batch.length < 500 ? nudged : 0;
    this.setStatus('syncing');
    this.send({ t: 'push', id, ops: coalesceOps(batch.map((b) => b.op)) });
  }

  presence(pageId: string | null, blockId: string | null) {
    if (this.presenceState.pageId === pageId && this.presenceState.blockId === blockId) return;
    this.presenceState = { pageId, blockId };
    if (this.ready) this.send({ t: 'presence', pageId, blockId });
  }
}
