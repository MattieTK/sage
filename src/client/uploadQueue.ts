// The upload queue's state machine, apart from the browser so it can be tested: what each file is doing
// (queued, uploading, failed, done), three at a time, with retries that back off, and nothing sent while
// offline. `src/client/uploads.ts` gives it the network, IndexedDB and the lines the files belong to.
import { AsyncQueuer } from '@tanstack/react-pacer';
import { Observable } from './observable';

export type UploadStatus = 'queued' | 'uploading' | 'failed' | 'done';

export interface Upload {
  /** the file id the app chose; the file's URL is known from it before anything is sent */
  id: string;
  name: string;
  type: string;
  size: number;
  url: string;
  status: UploadStatus;
  /** bytes the server has received so far */
  loaded: number;
  /** queued only because there's no network */
  offline?: boolean;
  /** the last attempt failed and another one is coming */
  retrying?: boolean;
  /** why it failed, in words for the person */
  error?: string;
  /** the server refused it (too big, read-only, signed out): only Retry sends it again, not the network coming back */
  refused?: boolean;
}

/** a failure the server or the network reported; `retry` when trying again could work */
export class UploadError extends Error {
  constructor(
    message: string,
    readonly retry: boolean,
  ) {
    super(message);
    this.name = 'UploadError';
  }
}

export interface QueueDeps {
  /** send one file; reports bytes sent, rejects with UploadError (anything else counts as a network error) */
  send(u: Upload, progress: (loaded: number) => void, signal: AbortSignal): Promise<void>;
  online(): boolean;
  /** the file is on the server */
  done?(u: Upload): void;
  /** it stopped for good (until Retry): refused by the server, or out of retries */
  failed?(u: Upload): void;
  concurrency?: number;
  /** first wait between attempts, doubling up to `maxWait` (ms) */
  baseWait?: number;
  maxWait?: number;
  /** attempts before it shows as failed */
  maxAttempts?: number;
}

export class UploadQueue {
  /** every upload this device knows about in the open workspace, by file id */
  readonly state = new Observable<Record<string, Upload>>({});
  private queuer: AsyncQueuer<string>;
  private aborts = new Map<string, AbortController>();

  constructor(private deps: QueueDeps) {
    this.queuer = new AsyncQueuer<string>((id) => this.run(id), {
      concurrency: deps.concurrency ?? 3,
      wait: 0,
      started: deps.online(),
      throwOnError: false,
      asyncRetryerOptions: {
        maxAttempts: deps.maxAttempts ?? 5,
        backoff: 'exponential',
        baseWait: deps.baseWait ?? 1000,
        maxWait: deps.maxWait ?? 30_000,
        jitter: 0.2,
        throwOnError: 'last',
      },
      // out of attempts: it waits for Retry
      onError: (e, id) => this.settle(id, { status: 'failed', retrying: false, refused: false, error: message(e) }),
    });
  }

  get(id: string): Upload | undefined {
    return this.state.get()[id];
  }

  all(): Upload[] {
    return Object.values(this.state.get());
  }

  /** start sending a file (or wait for the network if there is none) */
  add(u: Omit<Upload, 'status' | 'loaded'>) {
    this.patch(u.id, { ...u, status: 'queued', loaded: 0, offline: !this.deps.online(), error: undefined, retrying: false, refused: false });
    this.queuer.addItem(u.id);
    this.fill();
  }

  /**
   * Start as many as the concurrency allows. Pacer's queuer only takes new items when it ticks, and it
   * doesn't tick on an add while anything is running, so files added one after another went one at a
   * time. Stopping and starting it makes it tick now (it keeps what's running).
   */
  private fill() {
    if (!this.deps.online()) return;
    this.queuer.stop();
    this.queuer.start();
  }

  /** a failed upload goes back in the queue */
  retry(id: string) {
    const u = this.get(id);
    if (!u || u.status !== 'failed') return;
    this.add(u);
  }

  /** forget an upload, stopping it if it's being sent */
  remove(id: string) {
    this.aborts.get(id)?.abort();
    this.aborts.delete(id);
    this.state.set((s) => {
      const { [id]: _gone, ...rest } = s;
      return rest;
    });
  }

  /** the network came or went: nothing is sent while it's away, and what waited for it starts when it's back */
  setOnline(on: boolean) {
    if (!on) {
      this.queuer.stop();
      for (const u of this.all()) if (u.status === 'queued') this.patch(u.id, { offline: true });
      return;
    }
    for (const u of this.all()) if (u.status === 'queued' && u.offline) this.patch(u.id, { offline: false });
    // files that found the network gone while they were being sent are queued again
    const waiting = this.all().filter((u) => u.status === 'queued' && !this.queuer.peekAllItems().includes(u.id) && !this.aborts.has(u.id));
    for (const u of waiting) this.queuer.addItem(u.id);
    this.fill();
  }

  /** stop everything without forgetting it (leaving the workspace); what's stored is sent next time */
  stop() {
    this.queuer.stop();
    this.queuer.clear();
    for (const a of this.aborts.values()) a.abort();
    this.aborts.clear();
    this.state.set({});
  }

  /** one attempt to send a file. Throwing asks the retryer to try again after a wait. */
  private async run(id: string) {
    const u = this.get(id);
    if (!u || u.status === 'done' || u.status === 'failed') return;
    if (!this.deps.online()) {
      this.patch(id, { status: 'queued', offline: true, loaded: 0 });
      return;
    }
    const ctrl = new AbortController();
    this.aborts.set(id, ctrl);
    this.patch(id, { status: 'uploading', loaded: 0, offline: false });
    try {
      await this.deps.send(u, (loaded) => this.get(id)?.status === 'uploading' && this.patch(id, { loaded }), ctrl.signal);
      this.settle(id, { status: 'done', loaded: u.size, retrying: false, error: undefined });
    } catch (e) {
      if (ctrl.signal.aborted || !this.get(id)) return; // removed, or the workspace was left
      if (!this.deps.online()) {
        // the network went mid-send: wait for it rather than spend an attempt
        this.patch(id, { status: 'queued', offline: true, loaded: 0 });
        return;
      }
      if (e instanceof UploadError && !e.retry) {
        this.settle(id, { status: 'failed', retrying: false, refused: true, error: e.message });
        return;
      }
      this.patch(id, { retrying: true, loaded: 0 });
      throw e;
    } finally {
      if (this.aborts.get(id) === ctrl) this.aborts.delete(id);
    }
  }

  private settle(id: string, patch: Partial<Upload>) {
    if (!this.get(id)) return;
    this.patch(id, patch);
    const u = this.get(id)!;
    if (u.status === 'done') this.deps.done?.(u);
    if (u.status === 'failed') this.deps.failed?.(u);
  }

  private patch(id: string, patch: Partial<Upload>) {
    this.state.set((s) => {
      const prev = s[id];
      if (!prev && !('url' in patch)) return s;
      return { ...s, [id]: { ...prev, ...patch } as Upload };
    });
  }
}

function message(e: unknown) {
  return e instanceof UploadError ? e.message : 'Couldn’t reach Sage’s server.';
}
