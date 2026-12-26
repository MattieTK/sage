import { storageNamespace } from '../shared/identity';
// Synchronous authenticated encryption keeps a workspace commit (including its op log) inside
// the same SQLite transaction. Only opening a cold object needs a Secrets Store read.
import { Buffer } from 'node:buffer';
import { createHash, createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Env } from './env';

type Context = readonly (string | number)[];
type BlobValue = ArrayBuffer | Uint8Array;
const version = 1;
const nonceLength = 12;
const tagLength = 16;

export class Cipher {
  constructor(private readonly key: Uint8Array) {
    if (key.length !== 32) throw new Error('Invalid encryption key');
  }

  seal(context: Context, data: BlobValue | string): ArrayBuffer {
    const iv = randomBytes(nonceLength);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(JSON.stringify([version, ...context])));
    const bytes = typeof data === 'string' ? Buffer.from(data) : new Uint8Array(data);
    const out = Buffer.concat([Buffer.from([version]), iv, cipher.update(bytes), cipher.final(), cipher.getAuthTag()]);
    return out.buffer.slice(out.byteOffset, out.byteOffset + out.length) as ArrayBuffer;
  }

  open(context: Context, data: BlobValue): Buffer {
    const bytes = new Uint8Array(data);
    if (bytes[0] !== version || bytes.length < 1 + nonceLength + tagLength) throw new Error('Invalid encrypted record');
    const cipher = createDecipheriv('aes-256-gcm', this.key, bytes.subarray(1, 1 + nonceLength));
    cipher.setAAD(Buffer.from(JSON.stringify([version, ...context])));
    cipher.setAuthTag(bytes.subarray(-tagLength));
    return Buffer.concat([cipher.update(bytes.subarray(1 + nonceLength, -tagLength)), cipher.final()]);
  }
}

/** SQLite TEXT is legacy, BLOB is sealed. Never try plaintext on an authentication failure. */
export class Vault extends Cipher {
  constructor(
    key: Uint8Array,
    public migrating: boolean,
  ) {
    super(key);
  }

  read(context: Context, stored: unknown): string {
    if (typeof stored !== 'string') return this.open(context, stored as BlobValue).toString('utf8');
    if (!this.migrating) throw new Error('Unexpected unencrypted record');
    return stored;
  }

  /** Check the round trip before replacing a legacy value. */
  convert(context: Context, value: string | ArrayBuffer): ArrayBuffer {
    const blob = this.seal(context, value);
    const original = typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
    if (!this.open(context, blob).equals(original)) throw new Error('Encryption verification failed');
    return blob;
  }
}

export function write(vault: Vault | undefined, context: Context, value: string) {
  return vault ? vault.seal(context, value) : value;
}

export function read(vault: Vault | undefined, context: Context, stored: unknown): string {
  if (vault) return vault.read(context, stored);
  if (typeof stored !== 'string') throw new Error('Encrypted database requires a key');
  return stored;
}

// A bad deployment must never silently resume writing plaintext to an upgraded database.
export function requiresEncryption(ctx: DurableObjectState, env: Env) {
  if (env.DEPLOYMENT) return true;
  if (
    env.PUBLIC_URL ||
    env.CONTENT_KEY ||
    ctx.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name GLOB '*_envelope' OR name GLOB '*_key_guard' LIMIT 1").toArray().length
  )
    throw new Error('Missing deployment for encrypted storage');
  return false;
}

export async function openVault(ctx: DurableObjectState, env: Env, kind: 'workspace' | 'agent' | 'directory'): Promise<Vault> {
  const secret = await env.CONTENT_KEY?.get();
  if (!env.DEPLOYMENT || !secret || !/^[a-f0-9]{64}$/.test(secret)) throw new Error('Content encryption key unavailable');
  const bytes = Buffer.from(secret, 'hex');
  if (createHash('sha256').update(bytes).digest('hex') !== env.CONTENT_KEY_SHA256) throw new Error('Content key fingerprint mismatch');
  const master = new Cipher(bytes);
  const context = [storageNamespace, env.DEPLOYMENT, kind, ctx.id.toString()];
  const sql = ctx.storage.sql;
  // Only initialise a completely new envelope table. A missing or unreadable key in an
  // existing table must stop the object, never generate a replacement over old data.
  return ctx.storage.transactionSync(() => {
    const tables = sql.exec("SELECT name FROM sqlite_master WHERE name GLOB '*_envelope' OR name GLOB '*_key_guard'").toArray();
    if (tables.some(({ name }) => name !== `${storageNamespace}_envelope` && name !== `${storageNamespace}_key_guard`))
      throw new Error('Encryption storage namespace mismatch');
    if (!tables.some(({ name }) => name === `${storageNamespace}_envelope`)) {
      if (tables.length)
        throw new Error('Missing encryption envelope');
      sql.exec(`CREATE TABLE ${storageNamespace}_key_guard (version INTEGER PRIMARY KEY)`);
      sql.exec(`INSERT INTO ${storageNamespace}_key_guard VALUES (1)`);
      sql.exec(
        `CREATE TABLE ${storageNamespace}_envelope (id INTEGER PRIMARY KEY CHECK (id=1), wrapped BLOB NOT NULL, stage INTEGER NOT NULL, cursor INTEGER NOT NULL)`,
      );
      const key = randomBytes(32);
      const wrapped = master.seal(context, key);
      if (!master.open(context, wrapped).equals(key)) throw new Error('Key verification failed');
      sql.exec(`INSERT INTO ${storageNamespace}_envelope VALUES (1, ?, 0, 0)`, wrapped);
    }
    const row = sql.exec(`SELECT wrapped, stage FROM ${storageNamespace}_envelope WHERE id=1`).toArray()[0];
    if (!row) throw new Error('Missing encryption envelope');
    return new Vault(master.open(context, row.wrapped as ArrayBuffer), row.stage !== -1);
  });
}

/** Each page of converted rows and its checkpoint commit or roll back together. The caller
 * schedules the next page. All concurrent new writes already go through the cipher. */
export function advance(storage: DurableObjectStorage, vault: Vault, steps: ((after: number) => number | null)[]) {
  if (!vault.migrating) return;
  const done = storage.transactionSync(() => {
    const sql = storage.sql;
    const row = sql.exec(`SELECT stage, cursor FROM ${storageNamespace}_envelope WHERE id=1`).toArray()[0];
    let stage = Number(row.stage);
    let cursor = Number(row.cursor);
    if (!Number.isSafeInteger(stage) || stage < 0 || stage >= steps.length || !Number.isSafeInteger(cursor) || cursor < 0)
      throw new Error('Invalid encryption checkpoint');
    while (stage < steps.length) {
      const last = steps[stage](cursor);
      if (last !== null) {
        sql.exec(`UPDATE ${storageNamespace}_envelope SET stage=?, cursor=? WHERE id=1`, stage, last);
        return false;
      }
      cursor = 0;
      stage++;
    }
    sql.exec(`UPDATE ${storageNamespace}_envelope SET stage=-1, cursor=0 WHERE id=1`);
    return true;
  });
  if (done) vault.migrating = false;
}
