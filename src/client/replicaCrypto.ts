// An offline replica must open without contacting Sage. Each browser database has its own
// non-exportable CryptoKey. Same-origin code and an unlocked browser profile are trusted.
import type { IDBPDatabase } from 'idb';
import type { StoredUpload } from './db';

const encode = new TextEncoder();
const decode = new TextDecoder();
type Table = 'entities' | 'uploads' | 'outbox' | 'meta';
interface Sealed {
  v: 1;
  iv: Uint8Array<ArrayBuffer>;
  data: ArrayBuffer;
}

export function replicaCipher(key: CryptoKey, workspace: string) {
  const aad = (table: Table, id: IDBValidKey) => encode.encode(JSON.stringify([1, workspace, table, table === 'outbox' ? null : id]));

  async function seal(table: Table, id: IDBValidKey, value: unknown, verify = false): Promise<Sealed> {
    let input: Uint8Array<ArrayBuffer>;
    if (table === 'uploads') {
      const { blob, ...header } = value as StoredUpload;
      const bytes = encode.encode(JSON.stringify({ ...header, blobType: blob.type }));
      input = new Uint8Array(4 + bytes.length + blob.size);
      new DataView(input.buffer).setUint32(0, bytes.length);
      input.set(bytes, 4);
      input.set(new Uint8Array(await blob.arrayBuffer()), 4 + bytes.length);
    } else input = encode.encode(JSON.stringify(value));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const params = { name: 'AES-GCM', iv, additionalData: aad(table, id) };
    const data = await crypto.subtle.encrypt(params, key, input);
    if (verify) {
      const restored = new Uint8Array(await crypto.subtle.decrypt(params, key, data));
      if (restored.length !== input.length || !input.every((v, i) => restored[i] === v))
        throw new Error('Replica migration verification failed');
    }
    return { v: 1, iv, data };
  }

  async function open<T>(table: Table, id: IDBValidKey, value: Sealed): Promise<T> {
    if (value.v !== 1) throw new Error('Unrecognised replica record');
    const raw = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: value.iv, additionalData: aad(table, id) }, key, value.data);
    if (table !== 'uploads') return JSON.parse(decode.decode(raw));
    const end = 4 + new DataView(raw).getUint32(0);
    const { blobType, ...header } = JSON.parse(decode.decode(raw.slice(4, end)));
    return { ...header, blob: new Blob([raw.slice(end)], { type: blobType }) } as T;
  }
  return { seal, open };
}

export async function prepareReplica(db: IDBPDatabase, workspace: string) {
  const key = (await db.get('keys', 'device')) as CryptoKey | undefined;
  if (!key || key.extractable) throw new Error('This device cannot unlock the local workspace. Keep the original browser data.');
  const cipher = replicaCipher(key, workspace);
  if (await db.get('keys', 'converted')) return cipher;
  // The version upgrade bars old writers. Outside a transaction Web Crypto can yield safely.
  // Recheck inside the write transaction so another tab's new edit or ack always wins.
  for (const table of ['entities', 'outbox', 'meta', 'uploads'] as const) {
    let after: IDBValidKey | undefined;
    for (;;) {
      const tx = db.transaction(table);
      const range = after === undefined ? undefined : IDBKeyRange.lowerBound(after, true);
      const limit = table === 'uploads' ? 1 : 128;
      const [ids, values] = await Promise.all([tx.store.getAllKeys(range, limit), tx.store.getAll(range, limit)]);
      if (!ids.length) break;
      const pending = await Promise.all(
        ids.map(async (id, i) => {
          const value = values[i];
          if (value?.v === 1 && value.data instanceof ArrayBuffer) return null;
          return { id, sealed: await cipher.seal(table, id, value, true) };
        }),
      );
      const write = db.transaction(table, 'readwrite');
      for (const entry of pending) {
        if (!entry) continue;
        const current = await write.store.get(entry.id);
        if (current !== undefined && !(current?.v === 1 && current.data instanceof ArrayBuffer))
          await write.store.put(entry.sealed, entry.id);
      }
      await write.done;
      after = ids.at(-1);
    }
  }
  await db.put('keys', true, 'converted');
  return cipher;
}
