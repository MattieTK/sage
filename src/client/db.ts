import { storageNamespace } from '../../shared/identity';
// IndexedDB persistence for one workspace replica: entity states, the outbox of unsynced ops, files waiting
// to be uploaded, and meta.
import { prepareReplica } from './replicaCrypto';
import { openDB, type IDBPDatabase } from 'idb';
import type { EntityState } from '../../shared/store';
import type { Op } from '../../shared/types';

/** a file that was attached but hasn't reached the server yet; its line already points at `url` */
export interface StoredUpload {
  id: string;
  workspaceId: string;
  name: string;
  type: string;
  size: number;
  url: string;
  blob: Blob;
  createdAt: number;
}

export interface LocalDB {
  loadAll(): Promise<EntityState[]>;
  putStates(states: EntityState[], ops?: Op[]): Promise<void>;
  addOps(ops: Op[]): Promise<void>;
  pendingOps(limit?: number): Promise<{ key: number; op: Op }[]>;
  removeOps(keys: number[]): Promise<void>;
  /** take some ops out of the outbox and put others in, both or neither */
  replaceOps(keys: number[], ops: Op[]): Promise<void>;
  countOps(): Promise<number>;
  /** files waiting for the network, kept until the server has them (src/client/uploads.ts) */
  putUpload(u: StoredUpload): Promise<void>;
  uploads(): Promise<StoredUpload[]>;
  removeUpload(id: string): Promise<void>;
  getMeta<T>(k: string): Promise<T | undefined>;
  setMeta(k: string, v: unknown): Promise<void>;
  clear(): Promise<void>;
  close(): void;
}

/**
 * `onGone` runs when another context (a tab signing a different person in, or signing out) wants to
 * delete this replica: the connection is closed at once so the delete isn't blocked by us forever.
 */
export async function openLocalDB(workspaceId: string, onGone?: () => void, onWriteFailed?: () => void): Promise<LocalDB> {
  if (!crypto.subtle) throw new Error('Open Sage over HTTPS to unlock the offline workspace.');
  // Generate outside the version-change transaction. Only the tab that wins the upgrade stores its key.
  const device = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  const db: IDBPDatabase = await openDB(`${storageNamespace}-${workspaceId}`, 3, {
    upgrade(d, from) {
      if (from < 1) {
        d.createObjectStore('entities');
        d.createObjectStore('outbox', { autoIncrement: true });
        d.createObjectStore('meta');
      }
      if (from < 2) d.createObjectStore('uploads');
      if (from < 3) d.createObjectStore('keys').add(device, 'device');
    },
    blocking() {
      db.close();
      onGone?.();
    },
  });
  const cipher = await prepareReplica(db, workspaceId).catch(error => { db.close(); throw error; });
  if (typeof navigator !== 'undefined' && navigator.serviceWorker) {
    void navigator.serviceWorker.ready.then(reg => reg.active?.postMessage({ type: 'encrypt-files', id: workspaceId })).catch(() => {});
  }
  // Preserve the order of writes and sync checkpoints even if two crypto operations finish
  // out of order. A failed write must not let a later cursor claim it was saved.
  let tail: Promise<unknown> = Promise.resolve();
  let failed = false;
  function queue<T>(operation: () => Promise<T>) {
    const next = tail.then(operation);
    tail = next;
    void next.catch(() => {
      if (!failed) onWriteFailed?.();
      failed = true;
    });
    return next;
  }
  async function records<T>(table: 'entities' | 'uploads' | 'outbox', limit?: number) {
    await tail;
    const tx = db.transaction(table);
    const [keys, values] = await Promise.all([tx.store.getAllKeys(undefined, limit), tx.store.getAll(undefined, limit)]);
    const entries: { key: IDBValidKey; value: T }[] = [];
    const batch = table === 'uploads' ? 1 : 256;
    for (let n = 0; n < keys.length; n += batch) {
      entries.push(...await Promise.all(keys.slice(n, n + batch).map(async (key, i) => ({
        key, value: await cipher.open<T>(table, key, values[n + i]),
      }))));
    }
    return entries;
  }
  return {
    async loadAll() {
      return (await records<EntityState>('entities')).map(r => r.value);
    },
    putStates(states, ops) {
      return queue(async () => {
        // A local save and its outbox entries must survive a crash together. Do all crypto
        // before starting the transaction, since IndexedDB auto-commits across async gaps.
        const pending = ops && await Promise.all(ops.map(op => cipher.seal('outbox', 0, op)));
        const size = pending ? Math.max(1, states.length) : 256;
        for (let i = 0; i < states.length || (pending && !i); i += size) {
          const sealed = await Promise.all(states.slice(i, i + size).map(async s => {
            const id = s.k + ':' + s.id;
            return { id, data: await cipher.seal('entities', id, s) };
          }));
          const tx = db.transaction(pending ? ['entities', 'outbox'] : ['entities'], 'readwrite');
          for (const row of sealed) tx.objectStore('entities').put(row.data, row.id);
          if (pending) for (const row of pending) tx.objectStore('outbox').add(row);
          await tx.done;
        }
      });
    },
    addOps(ops) {
      return queue(async () => {
        const sealed = await Promise.all(ops.map(op => cipher.seal('outbox', 0, op)));
        const tx = db.transaction('outbox', 'readwrite');
        for (const row of sealed) tx.store.add(row);
        await tx.done;
      });
    },
    async pendingOps(limit = 500) {
      if (!limit) return [];
      return (await records<Op>('outbox', limit)).map(r => ({ key: r.key as number, op: r.value }));
    },
    removeOps(keys) {
      return queue(async () => {
        const tx = db.transaction('outbox', 'readwrite');
        for (const k of keys) tx.store.delete(k);
        await tx.done;
      });
    },
    replaceOps(keys, ops) {
      return queue(async () => {
        const sealed = await Promise.all(ops.map(op => cipher.seal('outbox', 0, op)));
        const tx = db.transaction('outbox', 'readwrite');
        for (const k of keys) tx.store.delete(k);
        for (const row of sealed) tx.store.add(row);
        await tx.done;
      });
    },
    async countOps() {
      await tail;
      return db.count('outbox');
    },
    putUpload(u) {
      return queue(async () => { await db.put('uploads', await cipher.seal('uploads', u.id, u), u.id); });
    },
    async uploads() {
      return (await records<StoredUpload>('uploads')).map(r => r.value);
    },
    removeUpload(id) {
      return queue(() => db.delete('uploads', id));
    },
    async getMeta<T>(k: string) {
      await tail;
      const raw = await db.get('meta', k);
      return raw === undefined ? undefined : cipher.open<T>('meta', k, raw);
    },
    setMeta(k, v) {
      return queue(async () => { await db.put('meta', await cipher.seal('meta', k, v), k); });
    },
    clear() {
      return queue(async () => {
        await Promise.all([db.clear('entities'), db.clear('outbox'), db.clear('meta'), db.clear('uploads')]);
      });
    },
    close() {
      void tail.then(() => db.close(), () => db.close());
    },
  };
}

/** Check before sign-out without opening encrypted files or upgrading inactive replicas. */
export async function hasPendingWork(workspaceId: string): Promise<boolean> {
  const name = `${storageNamespace}-` + workspaceId;
  let missing = false;
  const db = await openDB(name, undefined, {
    upgrade(_db, from, _to, tx) {
      // Opening an absent DB would create an empty v1 with no stores.
      if (!from) {
        missing = true;
        void tx.done.catch(() => {}); // aborting also rejects the transaction promise
        tx.abort();
      }
    },
  }).catch(error => {
    if (missing) return null;
    throw error;
  });
  if (!db) return false;
  try {
    const stores = ['outbox', 'uploads'].filter(table => db.objectStoreNames.contains(table));
    return (await Promise.all(stores.map(table => db.count(table)))).some(n => n > 0);
  } finally {
    db.close();
  }
}

/**
 * Delete this device's copy of a workspace. Downloaded files are encrypted with a key kept in it, so they
 * become unreadable; ones from before that were stored as they are, and go here.
 */
export async function deleteLocalDB(workspaceId: string) {
  if (typeof caches !== 'undefined')
    await (async () => {
      for (const name of await caches.keys()) {
        const cache = await caches.open(name);
        for (const request of await cache.keys()) if (new URL(request.url).pathname.startsWith(`/files/${workspaceId}/`)) await cache.delete(request);
      }
    })().catch(() => {});
  const { deleteDB } = await import('idb');
  // A connection that predates the `blocking` handler can hold the delete up indefinitely; it stays
  // queued and completes once that connection closes, so don't wait for it.
  await new Promise<void>((resolve, reject) => {
    deleteDB(`${storageNamespace}-${workspaceId}`, { blocked: () => resolve() }).then(resolve, reject);
  });
}

/** On login, also upgrade existing replicas that weren't selected. Do not create unused
 * databases for the rest of the membership list. Browsers without enumeration upgrade on open. */
export async function upgradeReplicas(ids: string[]) {
  if (!indexedDB.databases) return;
  const known = new Set((await indexedDB.databases()).map(db => db.name));
  let incomplete = false;
  for (const id of ids) {
    if (!known.has(`${storageNamespace}-` + id)) continue;
    try { (await openLocalDB(id)).close(); } catch { incomplete = true; }
  }
  if (incomplete) throw new Error('Could not upgrade all offline workspaces');
}
