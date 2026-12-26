import type { Env } from './env';
import { workspace } from './objects';
import { defaults, MB, type Limits } from '../shared/instance';

export function fileLimit(owner: string, overrides?: string, defaultMB = defaults(false).storageMB): number {
  if (overrides) {
    try {
      const mb = JSON.parse(overrides)?.[owner];
      if (Number.isSafeInteger(mb) && mb >= 0 && Number.isSafeInteger(mb * MB)) return mb * MB;
    } catch { /* malformed configuration keeps the default cap */ }
  }
  return defaultMB * MB;
}

/** Count old uploads too. Never fetch file contents or copy file names into the directory. */
export async function storedBytes(ws: string, bucket?: R2Bucket): Promise<number> {
  if (!bucket) return workspace(ws).fileBytes();
  let bytes = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: ws + '/', limit: 1000, cursor });
    for (const object of page.objects) bytes += object.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return bytes;
}

export type UploadOutcome = 'saved' | 'unchanged' | 'uncertain';
type Reservation = { token: string } | { error: 'size'; max: number } | { error: 'busy' | 'full' };

/** Lives in DirectoryDO. Workspace totals follow ownership when accounts merge. A reservation
 * counts immediately and survives an eviction between the admission check and the storage write. */
export class FileQuota {
  private sql: SqlStorage;

  constructor(private storage: DurableObjectStorage, private env: Env, private limits: () => Limits) {
    this.sql = storage.sql;
    const cols = this.sql.exec('PRAGMA table_info(workspaces)').toArray().map(r => r.name);
    if (!cols.includes('file_bytes')) this.sql.exec('ALTER TABLE workspaces ADD COLUMN file_bytes INTEGER');
    if (!cols.includes('file_revision')) this.sql.exec('ALTER TABLE workspaces ADD COLUMN file_revision INTEGER NOT NULL DEFAULT 0');
    this.sql.exec(`
      CREATE INDEX IF NOT EXISTS workspace_owner ON workspaces(owner);
      CREATE TABLE IF NOT EXISTS uploads (ws TEXT, file TEXT, bytes INTEGER, token TEXT UNIQUE, started INTEGER, PRIMARY KEY(ws, file));
    `);
  }

  invalidate(ws: string) {
    this.sql.exec('UPDATE workspaces SET file_bytes = NULL, file_revision = file_revision + 1 WHERE id = ?', ws);
  }

  /** Only scan on first use, after a deletion or when a write's outcome is unknown. Never
   * install an old scan over a newer count, or count an in-flight upload a second time. */
  private async prepare(owner: string) {
    const stale = this.sql.exec(`DELETE FROM uploads WHERE started < ? AND ws IN
      (SELECT id FROM workspaces WHERE owner = ?) RETURNING ws`, Date.now() - 600_000, owner).toArray();
    for (const row of stale) this.invalidate(String(row.ws));
    const missing = this.sql.exec(`SELECT id, file_revision FROM workspaces WHERE owner = ? AND file_bytes IS NULL
      AND NOT EXISTS (SELECT 1 FROM uploads WHERE ws = workspaces.id)`, owner).toArray();
    for (const row of missing) {
      const bytes = await storedBytes(String(row.id), this.env.FILES);
      this.sql.exec('UPDATE workspaces SET file_bytes = ? WHERE id = ? AND file_bytes IS NULL AND file_revision = ?', bytes, row.id, row.file_revision);
    }
  }

  private usage(owner: string, limits = this.limits()) {
    const row = this.sql.exec(`SELECT SUM(file_bytes) AS used, COUNT(*) - COUNT(file_bytes) AS missing,
      (SELECT SUM(bytes) FROM uploads JOIN workspaces ON ws = id WHERE owner = ?) AS pending
      FROM workspaces WHERE owner = ?`, owner, owner).toArray()[0];
    if (row.missing) return null;
    return { used: Number(row.used) + Number(row.pending), limit: fileLimit(owner, this.env.FILE_QUOTA_MB_OVERRIDES, limits.storageMB) };
  }

  async read(owner: string) {
    await this.prepare(owner);
    return this.usage(owner);
  }

  async reserve(ws: string, file: string, bytes: number): Promise<Reservation> {
    const owner = this.sql.exec('SELECT owner FROM workspaces WHERE id = ?', ws).toArray()[0]?.owner;
    if (typeof owner !== 'string') throw new Error('Unknown workspace');
    await this.prepare(owner);
    // No await between checking the balance and writing the reservation, even for different workspaces.
    if (!this.sql.exec('SELECT 1 FROM workspaces WHERE id = ? AND owner = ?', ws, owner).toArray().length) return { error: 'busy' };
    const limits = this.limits();
    if (bytes > limits.uploadMB * MB) return { error: 'size', max: limits.uploadMB * MB };
    const quota = this.usage(owner, limits);
    if (!quota || this.sql.exec('SELECT 1 FROM uploads WHERE ws = ? AND file = ?', ws, file).toArray().length) return { error: 'busy' };
    if (!quota.limit || quota.used + bytes > quota.limit) return { error: 'full' };
    const token = crypto.randomUUID();
    this.sql.exec('INSERT INTO uploads VALUES (?, ?, ?, ?, ?)', ws, file, bytes, token, Date.now());
    return { token };
  }

  finish(token: string, outcome: UploadOutcome) {
    this.storage.transactionSync(() => {
      const row = this.sql.exec('DELETE FROM uploads WHERE token = ? RETURNING ws, bytes', token).toArray()[0];
      if (!row) return;
      if (outcome === 'saved') this.sql.exec('UPDATE workspaces SET file_bytes = file_bytes + ? WHERE id = ?', row.bytes, row.ws);
      else if (outcome === 'uncertain') this.invalidate(String(row.ws));
    });
  }
}
