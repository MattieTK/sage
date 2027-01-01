// Short-lived consent requests live in the same SQLite database as memberships and tokens.
// The browser only handles a user code. The terminal exchanges its independent secret once.
import { createHash } from 'node:crypto';
import { randomToken } from './crypto';
import { canWrite } from './permissions';

const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const expiresIn = 300;
const interval = 3;

function newCode() {
  const chars = Array.from(crypto.getRandomValues(new Uint8Array(8)), b => alphabet[b & 31]).join('');
  return chars.slice(0, 4) + '-' + chars.slice(4);
}

export type CliDecision = { userCode: string } & (
  | { decision: 'deny' }
  | { decision: 'approve'; workspaceId: string; scope: 'read' | 'write' }
);
interface Grant {
  user: string;
  workspace: string;
  scope: 'read' | 'write';
  generation: number;
}

/** one bucket for each network: an IPv6 customer has a whole /64 of addresses to pick from */
export function network(address: string): string {
  if (!address.includes(':')) return address;
  const [head, tail] = address.toLowerCase().split('::');
  const before = head ? head.split(':') : [];
  const after = tail ? tail.split(':') : [];
  const parts = tail === undefined ? before : [...before, ...Array(Math.max(0, 8 - before.length - after.length)).fill('0'), ...after];
  return parts.slice(0, 4).map(part => part.replace(/^0+(?=.)/, '')).join(':');
}

export class CliPairing {
  constructor(private sql: SqlStorage) {
    sql.exec(`
      CREATE TABLE IF NOT EXISTS cli_pairs (
        device TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, origin TEXT NOT NULL,
        expires INTEGER NOT NULL, poll_after INTEGER NOT NULL, decision TEXT,
        user TEXT, workspace TEXT, scope TEXT, generation INTEGER
      );
      CREATE INDEX IF NOT EXISTS cli_expiry ON cli_pairs(expires);
      CREATE TABLE IF NOT EXISTS cli_limits (bucket TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS cli_limit_expiry ON cli_limits(expires);
    `);
  }

  cleanup(now: number) {
    this.sql.exec('DELETE FROM cli_pairs WHERE expires<=?', now);
    this.sql.exec('DELETE FROM cli_limits WHERE expires<=?', now);
  }

  nextExpiry() {
    const rows = this.sql.exec('SELECT MIN(expires) AS expiry FROM cli_pairs UNION ALL SELECT MIN(expires) FROM cli_limits').toArray();
    return Math.min(...rows.map(row => row.expiry == null ? Infinity : Number(row.expiry)));
  }

  // Count in fixed windows. Never store device secrets, short codes or raw network addresses.
  private limited(key: string, limit: number, now: number) {
    const bucket = digest(key);
    const row = this.sql.exec('SELECT hits, expires FROM cli_limits WHERE bucket=?', bucket).toArray()[0];
    if (row && Number(row.expires) > now) {
      if (Number(row.hits) >= limit) return { retryAfter: Math.ceil((Number(row.expires) - now) / 1000) };
      this.sql.exec('UPDATE cli_limits SET hits=hits+1 WHERE bucket=?', bucket);
    } else this.sql.exec('INSERT OR REPLACE INTO cli_limits VALUES (?,1,?)', bucket, now + 60_000);
    return null;
  }

  start(origin: string, address: string) {
    const now = Date.now();
    // the shared limit only counts what each network's own limit let through, or one address could use it all up
    const limit = this.limited('ip:' + network(address), 10, now) ?? this.limited('starts', 3000, now);
    if (limit) return limit;
    const deviceCode = randomToken();
    let userCode = newCode();
    while (this.sql.exec('SELECT 1 FROM cli_pairs WHERE code=?', digest(userCode)).toArray().length) userCode = newCode();
    this.sql.exec('INSERT INTO cli_pairs(device,code,origin,expires,poll_after) VALUES (?,?,?,?,0)',
      digest(deviceCode), digest(userCode), origin, now + expiresIn * 1000);
    return { deviceCode, userCode, expiresIn, interval };
  }

  private membership(user: string, workspace: string, scope: 'read' | 'write') {
    const row = this.sql.exec(`SELECT m.role, COALESCE(o.generation,0) AS generation FROM memberships m
      LEFT JOIN membership_overrides o USING(user_id,workspace_id) WHERE m.user_id=? AND m.workspace_id=?`,
      user, workspace).toArray()[0];
    return row && (canWrite(row.role) || (scope === 'read' && row.role === 'reader')) ? Number(row.generation) : null;
  }

  decide(origin: string, user: string, input: CliDecision) {
    const now = Date.now();
    const limit = this.limited('user:' + user, 10, now) ?? this.limited('decisions', 3000, now);
    if (limit) return limit;
    const workspace = input.decision === 'approve' ? input.workspaceId : null;
    const scope = input.decision === 'approve' ? input.scope : null;
    const generation = workspace && scope ? this.membership(user, workspace, scope) : null;
    if (input.decision === 'approve' && generation === null) return { status: 'forbidden' };
    const code = digest(input.userCode);
    const changed = this.sql.exec(`UPDATE cli_pairs SET decision=?,user=?,workspace=?,scope=?,generation=?
      WHERE code=? AND origin=? AND decision IS NULL AND expires>? RETURNING 1`,
      input.decision, user, workspace, scope, generation, code, origin, now).toArray();
    return { status: changed.length ? 'ok' : 'expired' };
  }

  // Called inside the directory's transaction. Check membership again before minting a
  // token, including removal and re-invitation between consent and the terminal's poll.
  poll(origin: string, deviceCode: string, issue: (grant: Grant) => string | null):
    { retryAfter: number } | { status: 'pending' | 'denied' | 'expired' } | { status: 'approved'; token: string } {
    const now = Date.now();
    const device = digest(deviceCode);
    const row = this.sql.exec('SELECT * FROM cli_pairs WHERE device=? AND origin=? AND expires>?', device, origin, now)
      .toArray()[0] as unknown as (Grant & { decision: string | null; poll_after: number }) | undefined;
    if (!row) return { status: 'expired' };
    if (row.poll_after > now) return { retryAfter: Math.ceil((row.poll_after - now) / 1000) };
    if (!row.decision) {
      this.sql.exec('UPDATE cli_pairs SET poll_after=? WHERE device=?', now + interval * 1000, device);
      return { status: 'pending' };
    }
    this.sql.exec('DELETE FROM cli_pairs WHERE device=?', device);
    if (row.decision !== 'approve' || this.membership(row.user, row.workspace, row.scope) !== row.generation)
      return { status: 'denied' };
    const token = issue(row);
    return token ? { status: 'approved', token } : { status: 'denied' };
  }
}
