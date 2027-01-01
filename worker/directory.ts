// DirectoryDO: who exists and who may enter which workspace. People sign in with an account (Better
// Auth, worker/auth.ts) or, when the app sits behind Cloudflare Access, with their Access identity.
//
// Everyone starts isolated: a person sees only their own workspaces, plus the ones they were invited
// to. Invitations are rules on a workspace. An email rule is an invitation to whoever has that verified
// email: it gives no access, and tells the inviter nothing, until that person accepts it. The broader
// rules (an email domain, an Access group, everyone) vouch for people through the organisation's
// Access policy, so they admit people who arrive through Access without asking.
import { DurableObject } from 'cloudflare:workers';
import { createHash } from 'node:crypto';
import { CliPairing, type CliDecision } from './cli-pairing';
import { AppSignIn, type AppGrant } from './app-sign-in';
import { workspace } from './objects';
import { PersonalConnections, type Action } from './connections';
import { ConnectionError } from './remote-mcp';
import type { ToolGrant, ConnectedCall } from '../shared/connections';
import { accessWords } from './access-words';
import { sameName } from '../shared/confirm';
import { randomToken, sha256 } from './crypto';
import { canWrite, effectiveScope } from './permissions';
import { uid } from '../shared/hlc';
import type { Env } from './env';
import { requiresEncryption, openVault, read, write, advance, type Vault } from './encryption';
import { defaults, validLimits, type InstancePolicy } from '../shared/instance';
import { instanceAdmin, type AdminLogin } from './instance';
import { FileQuota, type UploadOutcome } from './file-quota';
import type { Identity } from './auth';

/** the UTC day the allowances count in */
const today = () => new Date().toISOString().slice(0, 10);

export interface User {
  id: string;
  email: string;
  name: string;
  handle: string;
  groups?: string[];
}

export interface WorkspaceInfo {
  id: string;
  name: string;
  role: string;
}

export type RuleKind = 'email' | 'domain' | 'group' | 'everyone';
export type Role = 'owner' | 'admin' | 'member' | 'reader';

export interface AccessRule {
  id: string;
  workspaceId: string;
  kind: RuleKind;
  value: string;
  role: Role;
  created: number;
  createdBy: string;
}

/** an invitation waiting for this person's answer, as they see it */
export interface Invitation {
  id: string;
  workspace: string;
  role: Role;
  created: number;
  /** who sent it; the email only when it's verified, since anyone can pick a name. Null once they've deleted their account */
  from: { name: string; email: string | null } | null;
}

export interface TokenInfo {
  id: string;
  name: string;
  workspaceId: string;
  scope: 'read' | 'write';
  created: number;
  lastUsed: number | null;
}

/** one way a person signs in: a Sage account (Better Auth) or a Cloudflare Access identity, each with its own email */
export interface LoginInfo {
  id: string;
  source: 'account' | 'access';
  email: string;
  /** Access: the identity provider (e.g. onetimepin, github); accounts: null (their providers live in Better Auth) */
  method: string | null;
  created: number;
  lastUsed: number | null;
  /** the Better Auth user or Access subject (the Worker uses it, and doesn't pass it on to the browser) */
  sub: string;
}

/** another sign-in on the same request that could be linked to this person */
export interface LinkOffer {
  source: 'account' | 'access';
  email: string;
  method: string | null;
  /** it already belongs to someone else (usually an account made by signing in with it alone) */
  takenBy: { name: string; handle: string; workspaces: number } | null;
}

export interface AccountFootprint {
  /** deleted with the account, for everyone in them; `others`: how many other people are members */
  owned: { id: string; name: string; others: number }[];
  /** the account leaves these */
  joined: { id: string; name: string }[];
}

const ROLE_RANK: Record<string, number> = { reader: 0, member: 1, admin: 2, owner: 3 };

/** rule kinds that trust the organisation's Access policy rather than one verified person */
export const ACCESS_RULE_KINDS: RuleKind[] = ['domain', 'group', 'everyone'];

/** the longest an email address (or a domain) can be, and room for a directory's long group names */
const MAX_ADDRESS = 254;
const MAX_GROUP = 1000;

/** rows one workspace or person can keep in the directory, which everyone shares */
const MAX_RULES = 200;
const MAX_TOKENS = 50;
const tooManyTokens = `You have ${MAX_TOKENS} API tokens, the most one person can have. Revoke ones you don’t use in Settings first.`;

/**
 * An access rule as it was sent, checked to be what it says it is. The Worker does this before calling the
 * directory, which serves every account: a huge value would hold it up just by arriving, or by being matched.
 */
export function ruleInput(kind: unknown, value: unknown, role: unknown): { kind: RuleKind; value: string; role: Role } {
  if (typeof kind !== 'string' || !['email', ...ACCESS_RULE_KINDS].includes(kind as RuleKind)) throw new Error('Unknown kind of rule');
  if (typeof role !== 'string' || !['admin', 'member', 'reader'].includes(role)) throw new Error('Pick a role');
  const text = value ?? '';
  if (typeof text !== 'string') throw new Error('Enter who the rule is for as text');
  if (text.length > (kind === 'group' ? MAX_GROUP : MAX_ADDRESS)) throw new Error('That’s too long');
  return { kind: kind as RuleKind, value: text, role: role as Role };
}

/** what rules can see of a person: every verified email of every sign-in they've linked */
export interface RuleSubject {
  emails: string[];
  viaAccess: boolean;
  groups: string[];
}

export function ruleMatchesAny(rule: Pick<AccessRule, 'kind' | 'value'>, who: RuleSubject): boolean {
  if (!who.emails.length) return ruleMatches(rule, { email: '', emailVerified: false, viaAccess: who.viaAccess, groups: who.groups });
  return who.emails.some((email) => ruleMatches(rule, { email, emailVerified: true, viaAccess: who.viaAccess, groups: who.groups }));
}

export function ruleMatches(rule: Pick<AccessRule, 'kind' | 'value'>, who: { email: string; emailVerified: boolean; viaAccess: boolean; groups: string[] }): boolean {
  const v = rule.value.trim().toLowerCase();
  if (rule.kind === 'email' ? !who.emailVerified : !who.viaAccess) return false;
  switch (rule.kind) {
    case 'everyone':
      return true;
    case 'email':
      return who.email.toLowerCase() === v;
    case 'domain':
      return who.email.toLowerCase().endsWith('@' + v.replace(/^@/, ''));
    case 'group':
      return who.groups.some((g) => g.toLowerCase() === v);
  }
}

export class DirectoryDO extends DurableObject<Env> {
  private sql: SqlStorage;
  private vault?: Vault;
  private files: FileQuota;
  private connections: PersonalConnections;
  private pairing: CliPairing;
  private appSignIn: AppSignIn;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.pairing = new CliPairing(this.sql);
    this.appSignIn = new AppSignIn(this.sql);
    this.connections = new PersonalConnections(this.sql, env, () => this.vault);
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS instance_policy (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL, limits TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, handle TEXT UNIQUE NOT NULL, pw TEXT NOT NULL DEFAULT '', created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS workspaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner TEXT NOT NULL, created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS memberships (user_id TEXT NOT NULL, workspace_id TEXT NOT NULL, role TEXT NOT NULL, PRIMARY KEY (user_id, workspace_id));
      CREATE TABLE IF NOT EXISTS membership_overrides (user_id TEXT, workspace_id TEXT, generation INTEGER DEFAULT 0, PRIMARY KEY (user_id, workspace_id));
      CREATE TABLE IF NOT EXISTS access_clients (user_id TEXT, client TEXT, workspace_id TEXT, scope TEXT, PRIMARY KEY (user_id, client));
      CREATE TABLE IF NOT EXISTS access_attempts (
        words TEXT PRIMARY KEY, user_id TEXT NOT NULL, client TEXT NOT NULL, target BLOB NOT NULL, expires INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS access_attempts_user ON access_attempts(user_id, client);
      CREATE INDEX IF NOT EXISTS access_attempts_expiry ON access_attempts(expires);
      CREATE TABLE IF NOT EXISTS tokens (hash TEXT PRIMARY KEY, id TEXT NOT NULL, user_id TEXT NOT NULL, workspace_id TEXT NOT NULL, name TEXT NOT NULL, scope TEXT NOT NULL, created INTEGER NOT NULL, last_used INTEGER);
      CREATE TABLE IF NOT EXISTS rules (id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, kind TEXT NOT NULL, value TEXT NOT NULL, role TEXT NOT NULL, created INTEGER NOT NULL, created_by TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS rules_ws ON rules (workspace_id);
      CREATE TABLE IF NOT EXISTS deleted_logins (auth_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS agent_requests (workspace_id TEXT PRIMARY KEY, owner TEXT NOT NULL, day TEXT NOT NULL, n INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS spent_today (id TEXT PRIMARY KEY, day TEXT NOT NULL, chat INTEGER NOT NULL, agents INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS analytics_salts (day TEXT PRIMARY KEY, salt TEXT NOT NULL);
    `);
    this.files = new FileQuota(ctx.storage, env, () => this.instancePolicy().limits);
    // columns added after launch
    const cols = this.sql.exec('PRAGMA table_info(users)').toArray().map((r) => r.name);
    if (!cols.includes('access_sub')) this.sql.exec('ALTER TABLE users ADD COLUMN access_sub TEXT');
    if (!cols.includes('groups')) this.sql.exec("ALTER TABLE users ADD COLUMN groups TEXT NOT NULL DEFAULT '[]'");
    if (!cols.includes('name_custom')) this.sql.exec('ALTER TABLE users ADD COLUMN name_custom INTEGER NOT NULL DEFAULT 0');
    if (!cols.includes('last_seen')) this.sql.exec('ALTER TABLE users ADD COLUMN last_seen INTEGER');
    // the Better Auth user this person signs in as; how they last arrived; whether their email is verified
    if (!cols.includes('auth_id')) this.sql.exec('ALTER TABLE users ADD COLUMN auth_id TEXT');
    if (!cols.includes('last_source')) this.sql.exec("ALTER TABLE users ADD COLUMN last_source TEXT NOT NULL DEFAULT 'access'");
    if (!cols.includes('email_verified')) this.sql.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 1');
    if (!cols.includes('ai_day')) this.sql.exec("ALTER TABLE users ADD COLUMN ai_day TEXT NOT NULL DEFAULT ''");
    if (!cols.includes('ai_requests')) this.sql.exec('ALTER TABLE users ADD COLUMN ai_requests INTEGER NOT NULL DEFAULT 0');
    // the person switched usage analytics off (Settings → Account; worker/analytics.ts)
    if (!cols.includes('analytics_off')) this.sql.exec('ALTER TABLE users ADD COLUMN analytics_off INTEGER NOT NULL DEFAULT 0');
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_auth_id ON users (auth_id)');
    // A person can sign in several ways (logins): each Better Auth user or Access identity is one row, with
    // its own email. users.auth_id / access_sub were the single login of each kind before; they're carried
    // over here once (and cleared when a login is removed, so they can't bring it back).
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS logins (id TEXT PRIMARY KEY, source TEXT NOT NULL, sub TEXT NOT NULL, user_id TEXT NOT NULL, email TEXT NOT NULL,
        email_verified INTEGER NOT NULL DEFAULT 1, method TEXT, created INTEGER NOT NULL, last_used INTEGER, UNIQUE (source, sub));
      CREATE INDEX IF NOT EXISTS logins_user ON logins (user_id);
      CREATE INDEX IF NOT EXISTS logins_email ON logins (email);
      INSERT OR IGNORE INTO logins (id, source, sub, user_id, email, email_verified, created, last_used)
        SELECT 'l_' || lower(hex(randomblob(6))), 'account', auth_id, id, email, email_verified, created, last_seen FROM users WHERE auth_id IS NOT NULL;
      INSERT OR IGNORE INTO logins (id, source, sub, user_id, email, email_verified, created, last_used)
        SELECT 'l_' || lower(hex(randomblob(6))), 'access', access_sub, id, email, 1, created, last_seen FROM users WHERE access_sub IS NOT NULL;
    `);
    if (!this.sql.exec('PRAGMA table_info(rules)').toArray().some((r) => r.name === 'declined')) {
      this.sql.exec('ALTER TABLE rules ADD COLUMN declined INTEGER');
      // Email rules used to admit people by themselves and stay listed. Those people are members already,
      // so their invitations are used up; what's left is waiting for an answer.
      this.sql.exec(`DELETE FROM rules WHERE kind = 'email' AND EXISTS (
        SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = rules.workspace_id AND (
          (u.email_verified = 1 AND lower(u.email) = rules.value)
          OR EXISTS (SELECT 1 FROM logins l WHERE l.user_id = u.id AND l.email_verified = 1 AND lower(l.email) = rules.value)))`);
    }
    this.sql.exec('CREATE INDEX IF NOT EXISTS rules_value ON rules (kind, value)');
    if (requiresEncryption(ctx, env)) ctx.blockConcurrencyWhile(async () => {
      this.vault = await openVault(ctx, env, 'directory');
      if (this.vault.migrating) await this.alarm();
    });
  }

  async alarm() {
    this.pairing.cleanup(Date.now());
    this.appSignIn.cleanup(Date.now());
    const vault = this.vault;
    this.sql.exec('DELETE FROM access_attempts WHERE expires <= ?', Date.now());
    this.sql.exec('DELETE FROM spent_today WHERE day != ?', today());
    if (vault) advance(this.ctx.storage, vault, [after => {
      let last = null;
      for (const row of this.sql.exec('SELECT rowid AS pos,id,name FROM workspaces WHERE rowid>? ORDER BY rowid LIMIT 256', after)) {
        last = Number(row.pos);
        if (typeof row.name === 'string')
          this.sql.exec('UPDATE workspaces SET name=? WHERE id=?', vault.convert(['name', String(row.id)], row.name), row.id);
      }
      return last;
    }]);
    await this.scheduleAlarm();
  }

  private async scheduleAlarm() {
    const next = this.one<{ expires: number }>('SELECT expires FROM access_attempts ORDER BY expires LIMIT 1');
    const migration = this.vault?.migrating ? Date.now() + 1000 : Infinity;
    const spent = this.one<{ day: string }>('SELECT day FROM spent_today ORDER BY day LIMIT 1');
    const when = Math.min(this.pairing.nextExpiry(), this.appSignIn.nextExpiry(), next?.expires ?? Infinity, spent ? Date.parse(spent.day) + 86_400_000 : Infinity, migration);
    if (Number.isFinite(when)) await this.ctx.storage.setAlarm(when);
  }

  private named<T extends { id: string; name: string }>(row: T) {
    return { ...row, name: read(this.vault, ['name', row.id], row.name) };
  }

  /** the person a sign-in belongs to */
  private loginOwner(id: Pick<Identity, 'source' | 'sub'>): string | null {
    return this.one<{ user_id: string }>('SELECT user_id FROM logins WHERE source = ? AND sub = ?', id.source, id.sub)?.user_id ?? null;
  }

  /** a person found by any of their verified emails: their own, or one of their logins' */
  private personByEmail(email: string): string | null {
    return (
      this.one<{ id: string }>('SELECT id FROM users WHERE email = ?', email)?.id ??
      this.one<{ user_id: string }>('SELECT user_id FROM logins WHERE email = ? AND email_verified = 1', email)?.user_id ??
      null
    );
  }

  private addLogin(userId: string, id: Identity) {
    const now = Date.now();
    this.sql.exec(
      `INSERT INTO logins (id, source, sub, user_id, email, email_verified, method, created, last_used) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (source, sub) DO UPDATE SET user_id = excluded.user_id, email = excluded.email, email_verified = excluded.email_verified, method = COALESCE(excluded.method, method), last_used = excluded.last_used`,
      'l_' + uid(10), id.source, id.sub, userId, id.email, id.emailVerified ? 1 : 0, id.idp ?? null, now, now,
    );
  }

  private one<T>(q: string, ...args: unknown[]): T | undefined {
    return this.sql.exec(q, ...args).toArray()[0] as T | undefined;
  }

  private userRow(id: string): User | undefined {
    const r = this.one<User & { groups: string }>('SELECT id, email, name, handle, groups FROM users WHERE id = ?', id);
    return r ? { ...r, groups: JSON.parse(r.groups || '[]') } : undefined;
  }

  instancePolicy(): InstancePolicy {
    const row = this.one<{ revision: number; limits: string }>('SELECT revision, limits FROM instance_policy WHERE id = 1');
    if (!row) return { revision: 0, limits: defaults(this.env.DEPLOYMENT === 'private') };
    const limits: unknown = JSON.parse(row.limits);
    if (!validLimits(limits, this.env.DEPLOYMENT === 'private')) throw new Error('Invalid instance limits');
    return { revision: row.revision, limits };
  }

  // The directory is the one writer. No await between checking the version and replacing the policy.
  updateInstancePolicy(userId: string, revision: number, limits: unknown, login?: AdminLogin) {
    if (!instanceAdmin(this.env, userId)) {
      if (!login || !instanceAdmin(this.env, userId, login) ||
          !this.one('SELECT 1 FROM logins WHERE user_id = ? AND source = ? AND sub = ? AND lower(trim(email)) = ? AND email_verified = 1',
            userId, login.source, login.sub, login.email.trim().toLowerCase()))
        return { error: 'Forbidden', status: 403 } as const;
    }
    if (!validLimits(limits, this.env.DEPLOYMENT === 'private')) return { error: 'Check the instance limits.', status: 400 } as const;
    if (this.instancePolicy().revision !== revision) return { error: 'Settings changed elsewhere. Reload to review them.', status: 409 } as const;
    this.sql.exec('INSERT OR REPLACE INTO instance_policy VALUES (1, ?, ?)', revision + 1, JSON.stringify(limits));
    return { limits, revision: revision + 1 };
  }

  /** A person's own allowance for chat, shared across every device and workspace. */
  async aiQuota(userId: string) {
    const limit = this.instancePolicy().limits.chat;
    if (limit === null) return null;
    const row = this.one<{ ai_requests: number }>('SELECT ai_requests FROM users WHERE id = ? AND ai_day = ?', userId, today());
    return { limit, remaining: Math.max(0, limit - (row?.ai_requests ?? 0)) };
  }

  /** Reserve immediately before each paid inference, including retries. A single conditional UPDATE
   * prevents simultaneous requests from both taking the last slot. Unknown owners fail closed. */
  async takeAiRequest(userId: string): Promise<boolean> {
    const limit = this.instancePolicy().limits.chat;
    if (limit === null) return true;
    if (!limit) return false;
    const day = today();
    return !!this.one(
      `UPDATE users SET ai_requests = CASE WHEN ai_day = ? THEN ai_requests + 1 ELSE 1 END, ai_day = ?
       WHERE id = ? AND (ai_day != ? OR ai_requests < ?) RETURNING id`,
      day, day, userId, day, limit,
    );
  }

  /** what a workspace's background agents have left today */
  async workspaceAiQuota(wsId: string) {
    const { agents, workspaces } = this.instancePolicy().limits;
    if (agents === null) return null;
    return { limit: agents, remaining: this.agentRequestsLeft(wsId, agents, workspaces) };
  }

  /**
   * Each workspace has its own allowance for its background agents, whoever set them up, apart from anyone's
   * chat. Reserved like a chat request: nothing here waits, so two can't both take the last one.
   */
  async takeWorkspaceAiRequest(wsId: string): Promise<boolean> {
    const owner = this.one<{ owner: string }>('SELECT owner FROM workspaces WHERE id = ?', wsId)?.owner;
    if (!owner) throw new Error('Agent access revoked');
    const { agents, workspaces } = this.instancePolicy().limits;
    if (agents === null) return true;
    if (!this.agentRequestsLeft(wsId, agents, workspaces)) return false;
    const day = today();
    this.sql.exec('DELETE FROM agent_requests WHERE day != ?', day);
    this.sql.exec('INSERT INTO agent_requests (workspace_id, owner, day, n) VALUES (?, ?, ?, 1) ON CONFLICT (workspace_id) DO UPDATE SET n = n + 1', wsId, owner, day);
    return true;
  }

  /** Deleting a workspace leaves its count until the day is over, and an owner's workspaces together stop at what
   *  they'd have without any deleted: a new workspace isn't a new allowance. */
  private agentRequestsLeft(wsId: string, limit: number, workspaces: number | null): number {
    const day = today();
    const { used, spent, owned } = this.one<{ used: number; spent: number; owned: number }>(
      `SELECT COALESCE(SUM(CASE WHEN workspace_id = ? THEN n END), 0) AS used, COALESCE(SUM(n), 0) AS spent,
         (SELECT COUNT(*) FROM workspaces WHERE owner = (SELECT owner FROM workspaces WHERE id = ?)) AS owned
       FROM agent_requests WHERE day = ? AND owner = (SELECT owner FROM workspaces WHERE id = ?)`,
      wsId, wsId, day, wsId,
    )!;
    const all = limit * Math.max(owned, workspaces ?? 0);
    return Math.max(0, Math.min(limit - used, all - spent));
  }

  /**
   * What someone who deletes or resets their account used today is kept until midnight UTC, so that coming back
   * doesn't refill it. Nothing else is, and not whose it was: only a hash of each sign-in and verified email,
   * with the day's random salt.
   */
  private async spentKeys(logins: Pick<Identity, 'source' | 'sub'>[], emails: string[], day: string) {
    const salt = await this.analyticsSalt(day);
    const names = [...logins.map((l) => `${l.source}:${l.sub}`), ...emails.map((e) => 'email:' + e.toLowerCase())];
    return Promise.all(names.map((name) => sha256(`${salt}:spent:${name}`)));
  }

  private keepSpent(userId: string, keys: string[], day: string) {
    const chat = this.one<{ n: number }>('SELECT ai_requests AS n FROM users WHERE id = ? AND ai_day = ?', userId, day)?.n ?? 0;
    const agents = this.one<{ n: number }>('SELECT COALESCE(SUM(n), 0) AS n FROM agent_requests WHERE owner = ? AND day = ?', userId, day)!.n;
    this.sql.exec('DELETE FROM agent_requests WHERE owner = ?', userId);
    this.sql.exec('DELETE FROM spent_today WHERE day != ?', day);
    if (chat || agents)
      for (const key of keys)
        this.sql.exec('INSERT INTO spent_today (id, day, chat, agents) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET chat = MAX(chat, excluded.chat), agents = MAX(agents, excluded.agents)', key, day, chat, agents);
  }

  private carrySpent(userId: string, keys: string[], day: string) {
    const rows = keys.map((key) => this.one<{ chat: number; agents: number }>('SELECT chat, agents FROM spent_today WHERE id = ? AND day = ?', key, day));
    const most = (k: 'chat' | 'agents') => Math.max(0, ...rows.map((r) => r?.[k] ?? 0));
    if (most('chat')) this.sql.exec('UPDATE users SET ai_requests = ?, ai_day = ? WHERE id = ?', most('chat'), day, userId);
    // against the total for their workspaces, filed under the person rather than a workspace
    if (most('agents')) this.sql.exec('INSERT INTO agent_requests (workspace_id, owner, day, n) VALUES (?, ?, ?, ?)', userId, userId, day, most('agents'));
  }

  async fileQuota(userId: string) {
    return this.files.read(userId);
  }

  async reserveUpload(ws: string, file: string, bytes: number) {
    return this.files.reserve(ws, file, bytes);
  }

  async finishUpload(token: string, outcome: UploadOutcome) {
    this.files.finish(token, outcome);
  }

  async filesDeleted(ws: string) {
    this.files.invalidate(ws);
  }

  // ---------------- analytics ----------------

  /**
   * The salt that turns a person's id into the day's anonymous count (worker/analytics.ts): random, one per UTC
   * day, and deleted the day after, so nobody can tell whose a past day's hashes were.
   */
  async analyticsSalt(day: string): Promise<string> {
    const yesterday = new Date(Date.parse(day) - 86_400_000).toISOString().slice(0, 10);
    this.sql.exec('DELETE FROM analytics_salts WHERE day < ?', yesterday);
    this.sql.exec('INSERT OR IGNORE INTO analytics_salts (day, salt) VALUES (?, ?)', day, randomToken(32));
    return this.one<{ salt: string }>('SELECT salt FROM analytics_salts WHERE day = ?', day)!.salt;
  }

  /** whether this person shares anonymous usage analytics (on unless they switched it off) */
  async analyticsOn(userId: string): Promise<boolean> {
    return !this.one<{ analytics_off: number }>('SELECT analytics_off FROM users WHERE id = ?', userId)?.analytics_off;
  }

  async setAnalytics(userId: string, on: boolean): Promise<boolean> {
    this.sql.exec('UPDATE users SET analytics_off = ? WHERE id = ?', on ? 0 : 1, userId);
    return on;
  }

  // ---------------- people ----------------

  /**
   * The person behind a sign-in: found by the sign-in itself, or linked to an existing person with the same
   * verified email (someone who used Access before, or was invited by email), or created on first visit; kept
   * up to date (name, Access groups); joined to every workspace whose Access rules admit them. Someone new, or
   * with no workspace at all, gets a personal one, whatever else they can open.
   *
   * `other`: a second sign-in on the same request (an account session and an Access identity, when the app
   * sits behind Access). Whichever of the two already belongs to someone leads; the other is never linked
   * by itself, only offered (`offer`), because holding both in one browser isn't proof enough on a shared
   * computer.
   */
  async resolve(
    id: Identity,
    other?: Identity | null,
  ): Promise<{ user: User; created: boolean; personal: WorkspaceInfo | null; used: Identity; offer: LinkOffer | null } | { error: string } | { needsEmails: true } | { deleted: true }> {
    if (other && !this.loginOwner(id) && this.loginOwner(other)) [id, other] = [other, id];
    // a sign-in nobody has may be someone back after deleting their account: see what they used before anything
    // is made. Nothing below waits, so what's read here still holds.
    const day = today();
    const spent = !this.loginOwner(id) && this.one('SELECT 1 FROM spent_today WHERE day = ?', day)
      ? await this.spentKeys([id], [...(id.emailVerified ? [id.email] : []), ...(id.verifiedEmails ?? [])], day) : [];
    const r = this.resolveOne(id);
    if (!('user' in r)) return r;
    if (r.created) this.carrySpent(r.user.id, spent, day);
    let offer: LinkOffer | null = null;
    if (other) {
      const owner = this.loginOwner(other);
      if (owner !== r.user.id) offer = { source: other.source, email: other.email, method: other.idp ?? null, takenBy: owner ? this.summary(owner) : null };
    }
    return { ...r, used: id, offer };
  }

  private summary(userId: string) {
    const u = this.userRow(userId)!;
    const n = this.one<{ n: number }>("SELECT COUNT(*) AS n FROM memberships WHERE user_id = ? AND role = 'owner'", userId)?.n ?? 0;
    return { name: u.name, handle: u.handle, workspaces: n };
  }

  private resolveOne(id: Identity): { user: User; created: boolean; personal: WorkspaceInfo | null } | { error: string } | { needsEmails: true } | { deleted: true } {
    const now = Date.now();
    // a login deleted with its account: a browser may still hold its signed session cookie for a few minutes
    if (id.source === 'account' && this.one('SELECT auth_id FROM deleted_logins WHERE auth_id = ?', id.sub)) return { deleted: true };
    let userId = this.loginOwner(id);
    // a first sign-in: before creating anyone, look for this person under any of their verified emails
    if (!userId && id.source === 'account' && !id.verifiedEmails) return { needsEmails: true };
    const hasAccount = (u: string) => !!this.one("SELECT 1 FROM logins WHERE user_id = ? AND source = 'account'", u);
    if (!userId && id.verifiedEmails?.length) {
      for (const e of id.verifiedEmails.filter((e) => e !== id.email)) {
        const p = this.personByEmail(e);
        if (p && !hasAccount(p) && !this.personByEmail(id.email)) {
          userId = p;
          break;
        }
      }
    }
    if (!userId) {
      const byEmail = this.personByEmail(id.email);
      // an email someone else already uses only links when the sign-in proves it (and isn't another account's)
      if (byEmail && (!id.emailVerified || (id.source === 'account' && hasAccount(byEmail))))
        return { error: 'This email address belongs to another Sage account. Sign in the way you did before, or verify the address with your login provider.' };
      userId = byEmail;
    }
    let created = false;
    if (!userId) {
      let handle = (id.email.split('@')[0] || 'user').toLowerCase().replace(/[^a-z0-9_.-]/g, '').slice(0, 20) || 'user';
      for (let i = 2; this.one('SELECT id FROM users WHERE handle = ?', handle); i++) handle = handle.replace(/\d+$/, '') + i;
      userId = 'u_' + uid(10);
      this.sql.exec(
        "INSERT INTO users (id, email, name, handle, pw, created, groups, last_seen, last_source, email_verified) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?)",
        userId, id.email, id.name, handle, now, JSON.stringify(id.groups), now, id.source, id.emailVerified ? 1 : 0,
      );
      created = true;
    } else {
      // Access is the source of truth for groups; the name follows the sign-in unless the person renamed themselves
      this.sql.exec(
        `UPDATE users SET last_seen = ?, last_source = ?,
           name = CASE WHEN name_custom = 1 THEN name ELSE ? END,
           groups = COALESCE(?, groups)
         WHERE id = ?`,
        now, id.source, id.name, id.source === 'access' ? JSON.stringify(id.groups) : null, userId,
      );
    }
    this.addLogin(userId, id);
    const user = this.userRow(userId)!;
    this.applyRules(user);
    let personal: WorkspaceInfo | null = null;
    if (created || !this.one('SELECT workspace_id FROM memberships WHERE user_id = ?', user.id)) personal = this.createWorkspace(user.id, `${user.name.split(' ')[0]}'s workspace`);
    return { user, created, personal };
  }

  // ---------------- sign-ins ----------------

  /** every way this person signs in */
  async logins(userId: string): Promise<LoginInfo[]> {
    return this.sql
      .exec('SELECT id, source, sub, email, method, created, last_used AS lastUsed FROM logins WHERE user_id = ? ORDER BY created', userId)
      .toArray() as unknown as LoginInfo[];
  }

  /**
   * Link a second sign-in to this person. If it already belongs to someone else (typically an account it made
   * on its own, say when an agent signed in with it first), `merge` moves that person's workspaces, tokens and
   * sign-in here and removes them; without `merge` the caller hears who it belongs to. Returns the workspaces
   * whose members changed.
   */
  async link(userId: string, id: Identity, merge: boolean): Promise<{ ok: true; changed: string[] } | { taken: NonNullable<LinkOffer['takenBy']> } | { error: string }> {
    const owner = this.loginOwner(id);
    if (owner === userId) return { ok: true, changed: [] };
    let changed: string[] = [];
    if (owner) {
      if (!merge) return { taken: this.summary(owner) };
      const n = this.one<{ n: number }>('SELECT COUNT(*) AS n FROM logins WHERE user_id = ?', owner)?.n ?? 0;
      if (n > 1) return { error: 'That sign-in belongs to another Sage account that has other ways to sign in too. Remove it from that account first.' };
      changed = this.ctx.storage.transactionSync(() => this.mergePerson(userId, owner));
    }
    this.addLogin(userId, id);
    const user = this.userRow(userId)!;
    this.applyRules(user);
    return { ok: true, changed };
  }

  /** move everything one person has to another, then forget the first: memberships (the higher role wins), owned workspaces, API tokens, sign-ins */
  private mergePerson(keep: string, gone: string): string[] {
    const rows = this.sql.exec('SELECT workspace_id AS ws, role FROM memberships WHERE user_id = ?', gone).toArray() as { ws: string; role: string }[];
    for (const { ws, role } of rows) {
      const cur = this.one<{ role: string }>('SELECT role FROM memberships WHERE user_id = ? AND workspace_id = ?', keep, ws);
      if (!cur) this.sql.exec('INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, ?)', keep, ws, role);
      else if ((ROLE_RANK[role] ?? 0) > (ROLE_RANK[cur.role] ?? 0)) this.sql.exec('UPDATE memberships SET role = ? WHERE user_id = ? AND workspace_id = ?', role, keep, ws);
    }
    this.sql.exec('UPDATE workspaces SET owner = ? WHERE owner = ?', keep, gone);
    this.sql.exec('UPDATE agent_requests SET owner = ? WHERE owner = ?', keep, gone);
    this.sql.exec('UPDATE rules SET created_by = ? WHERE created_by = ?', keep, gone);
    this.sql.exec('UPDATE tokens SET user_id = ? WHERE user_id = ?', keep, gone);
    this.sql.exec('UPDATE logins SET user_id = ? WHERE user_id = ?', keep, gone);
    this.sql.exec('DELETE FROM access_clients WHERE user_id = ?', gone);
    this.sql.exec('DELETE FROM access_attempts WHERE user_id = ?', gone);
    this.sql.exec('INSERT OR IGNORE INTO membership_overrides SELECT ?, workspace_id, generation FROM membership_overrides WHERE user_id = ?', keep, gone);
    this.sql.exec('DELETE FROM membership_overrides WHERE user_id = ?', gone);
    this.sql.exec('DELETE FROM memberships WHERE user_id = ?', gone);
    // Linking two existing people carries today's usage across with their sign-ins.
    const day = today();
    this.sql.exec(`UPDATE users SET ai_requests = (SELECT COALESCE(SUM(ai_requests), 0) FROM users WHERE id IN (?, ?) AND ai_day = ?),
      ai_day = ? WHERE id = ?`, keep, gone, day, day, keep);
    this.connections.clear(gone);
    this.sql.exec('DELETE FROM users WHERE id = ?', gone);
    return rows.map((r) => r.ws);
  }

  /** remove a way to sign in; never the last one, nor the one this request came through */
  async unlink(userId: string, loginId: string, current: Pick<Identity, 'source' | 'sub'>): Promise<{ ok: true } | { error: string }> {
    const row = this.one<{ source: string; sub: string }>('SELECT source, sub FROM logins WHERE id = ? AND user_id = ?', loginId, userId);
    if (!row) return { error: 'That sign-in isn’t linked to your account.' };
    if (row.source === current.source && row.sub === current.sub) return { error: 'You’re signed in with this one right now. Sign in another way to remove it.' };
    if ((this.one<{ n: number }>('SELECT COUNT(*) AS n FROM logins WHERE user_id = ?', userId)?.n ?? 0) <= 1) return { error: 'This is the only way you sign in.' };
    this.sql.exec('DELETE FROM logins WHERE id = ?', loginId);
    this.sql.exec(`UPDATE users SET ${row.source === 'account' ? 'auth_id' : 'access_sub'} = NULL WHERE id = ? AND ${row.source === 'account' ? 'auth_id' : 'access_sub'} = ?`, userId, row.sub);
    return { ok: true };
  }

  /** how rules see this person: every verified email they sign in with, and whether Access vouched for them */
  private who(userId: string): RuleSubject {
    const r = this.one<{ email: string; email_verified: number; last_source: string; groups: string }>('SELECT email, email_verified, last_source, groups FROM users WHERE id = ?', userId)!;
    const logins = this.sql.exec('SELECT source, email FROM logins WHERE user_id = ? AND email_verified = 1', userId).toArray() as { source: string; email: string }[];
    const emails = new Set(logins.map((l) => l.email.toLowerCase()));
    if (r.email_verified === 1) emails.add(r.email.toLowerCase());
    return { emails: [...emails], viaAccess: r.last_source === 'access' || logins.some((l) => l.source === 'access'), groups: JSON.parse(r.groups || '[]') as string[] };
  }

  /**
   * Join every workspace whose domain, group or everyone rules admit this person (never downgrades an
   * existing role). Email invitations aren't applied here: the person accepts those (`acceptInvitation`).
   */
  private applyRules(user: User) {
    const who = this.who(user.id);
    if (!who.viaAccess) return;
    const rules = this.sql.exec("SELECT workspace_id AS workspaceId, kind, value, role FROM rules WHERE kind != 'email'").toArray() as unknown as AccessRule[];
    const best = new Map<string, Role>();
    for (const r of rules) if (ruleMatchesAny(r, who) && (ROLE_RANK[r.role] ?? 0) > (ROLE_RANK[best.get(r.workspaceId) ?? ''] ?? -1)) best.set(r.workspaceId, r.role);
    for (const [ws, role] of best) {
      // A direct change or removal wins over standing invitations, including group rules.
      if (this.one('SELECT 1 FROM membership_overrides WHERE user_id=? AND workspace_id=?', user.id, ws)) continue;
      const cur = this.one<{ role: string }>('SELECT role FROM memberships WHERE user_id = ? AND workspace_id = ?', user.id, ws);
      if (!cur) this.sql.exec('INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, ?)', user.id, ws, role);
      else if ((ROLE_RANK[role] ?? 0) > (ROLE_RANK[cur.role] ?? 0) && cur.role !== 'owner') this.sql.exec('UPDATE memberships SET role = ? WHERE user_id = ? AND workspace_id = ?', role, user.id, ws);
    }
  }

  async updateProfile(userId: string, name: string) {
    this.sql.exec('UPDATE users SET name = ?, name_custom = 1 WHERE id = ?', name, userId);
    return this.userRow(userId);
  }

  async user(userId: string) {
    return this.userRow(userId) ?? null;
  }

  // ---------------- deleting a person ----------------

  /** what deleting this person takes with it: the workspaces they own (and how many others use each), and the ones they joined */
  async footprint(userId: string): Promise<AccountFootprint> {
    const rows = this.sql
      .exec('SELECT w.id, w.name, m.role, (SELECT COUNT(*) FROM memberships o WHERE o.workspace_id = w.id AND o.user_id != m.user_id) AS others FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY w.created', userId)
      .toArray() as unknown as { id: string; name: string; role: string; others: number }[];
    return {
      owned: rows.filter((r) => r.role === 'owner').map(({ id, name, others }) => this.named({ id, name, others })),
      joined: rows.filter((r) => r.role !== 'owner').map(({ id, name }) => this.named({ id, name })),
    };
  }

  /**
   * Forget a person: the workspaces they own are deleted for everyone in them, they leave the others
   * (and an email invitation can't bring them back), and their API tokens stop working. The caller wipes
   * the deleted workspaces' data. `forgetLogins`: the Better Auth users it signs in with are being deleted
   * too (returned in `accountLogins`), so a session cookie still cached in some browser mustn't sign them
   * straight back in as a new person.
   */
  async deleteUser(userId: string, forgetLogins: boolean): Promise<AccountFootprint & { accountLogins: string[] }> {
    const f = await this.footprint(userId);
    const emails = this.who(userId).emails;
    const logins = this.sql.exec('SELECT source, sub FROM logins WHERE user_id = ?', userId).toArray() as Pick<Identity, 'source' | 'sub'>[];
    const accountLogins = logins.filter((l) => l.source === 'account').map((l) => l.sub);
    const day = today();
    const spent = await this.spentKeys(logins, emails, day);
    this.ctx.storage.transactionSync(() => {
      this.keepSpent(userId, spent, day);
      for (const w of f.owned) this.dropWorkspace(w.id);
      this.sql.exec('DELETE FROM membership_overrides WHERE user_id = ?', userId);
      this.sql.exec('DELETE FROM access_clients WHERE user_id = ?', userId);
      this.sql.exec('DELETE FROM access_attempts WHERE user_id = ?', userId);
      this.sql.exec('DELETE FROM memberships WHERE user_id = ?', userId);
      for (const email of emails) this.sql.exec("DELETE FROM rules WHERE kind = 'email' AND value = ?", email);
      this.sql.exec('DELETE FROM tokens WHERE user_id = ?', userId);
      this.sql.exec('DELETE FROM logins WHERE user_id = ?', userId);
      this.connections.clear(userId);
      this.sql.exec('DELETE FROM users WHERE id = ?', userId);
      if (forgetLogins) {
        // session cookies are trusted for minutes without a database read (worker/auth.ts): a day is plenty
        this.sql.exec('DELETE FROM deleted_logins WHERE at < ?', Date.now() - 864e5);
        for (const sub of accountLogins) this.sql.exec('INSERT OR REPLACE INTO deleted_logins (auth_id, at) VALUES (?, ?)', sub, Date.now());
      }
    });
    await this.scheduleAlarm();
    return { ...f, accountLogins };
  }

  /** the directory's side of deleting a workspace: nobody can open or sync it any more, and its tokens stop working */
  private dropWorkspace(wsId: string) {
    this.sql.exec('DELETE FROM membership_overrides WHERE workspace_id = ?', wsId);
    this.sql.exec('DELETE FROM access_clients WHERE workspace_id = ?', wsId);
    this.sql.exec('DELETE FROM uploads WHERE ws = ?', wsId);
    this.sql.exec('DELETE FROM workspaces WHERE id = ?', wsId);
    this.sql.exec('DELETE FROM memberships WHERE workspace_id = ?', wsId);
    this.sql.exec('DELETE FROM rules WHERE workspace_id = ?', wsId);
    this.sql.exec('DELETE FROM tokens WHERE workspace_id = ?', wsId);
  }

  // ---------------- workspaces ----------------

  /** every workspace this person can open: their own first, so joining someone else's never changes where a new device starts */
  async workspaces(userId: string): Promise<WorkspaceInfo[]> {
    const rows = this.sql
      .exec("SELECT w.id, w.name, m.role FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = ? ORDER BY m.role != 'owner', w.created", userId)
      .toArray() as unknown as WorkspaceInfo[];
    return rows.map(row => this.named(row));
  }

  /** a workspace's name and owner, for finishing a setup that was cut short */
  async workspaceRecord(wsId: string): Promise<{ id: string; name: string; owner: string } | null> {
    const row = this.one<{ id: string; name: string; owner: string }>('SELECT id, name, owner FROM workspaces WHERE id = ?', wsId);
    return row ? this.named(row) : null;
  }

  createWorkspace(userId: string, name: string, id?: string): WorkspaceInfo {
    const wsId = id && /^[A-Za-z0-9_-]{6,40}$/.test(id) && !this.one('SELECT id FROM workspaces WHERE id = ?', id) ? id : 'w_' + uid(12);
    this.sql.exec('INSERT INTO workspaces (id, name, owner, created, file_bytes) VALUES (?, ?, ?, ?, 0)', wsId, write(this.vault, ['name', wsId], name), userId, Date.now());
    this.sql.exec('INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, ?)', userId, wsId, 'owner');
    return { id: wsId, name, role: 'owner' };
  }

  /** one more workspace for this person, or null when they own as many as an account may. The count and the insert
   *  run without a pause, so requests at the same time can't both take the last one. */
  async newWorkspace(userId: string, name: string, id?: string): Promise<WorkspaceInfo | null> {
    const owned = this.one<{ n: number }>('SELECT COUNT(*) AS n FROM workspaces WHERE owner = ?', userId)!.n;
    const limit = this.instancePolicy().limits.workspaces;
    if (limit !== null && owned >= limit) return null;
    return this.createWorkspace(userId, name, id);
  }

  /** delete a workspace for everyone in it; returns who was a member (the caller wipes its data and their agent connections) */
  async deleteWorkspace(wsId: string): Promise<string[]> {
    const members = this.sql.exec('SELECT user_id FROM memberships WHERE workspace_id = ?', wsId).toArray().map((r) => r.user_id as string);
    this.ctx.storage.transactionSync(() => this.dropWorkspace(wsId));
    return members;
  }

  async renameWorkspace(wsId: string, name: string) {
    this.sql.exec('UPDATE workspaces SET name = ? WHERE id = ?', write(this.vault, ['name', wsId], name), wsId);
  }

  // The agent ACL and its owner must refer to current, accepted memberships.
  // This is one consistent snapshot, even when the workspace member cache is stale.
  async sharingMembers(workspace: string) {
    return this.sql.exec<{ id: string; role: string; generation: number }>(
      `SELECT m.user_id AS id,m.role,coalesce(o.generation,0) AS generation FROM memberships m
       JOIN users u ON m.user_id=u.id
       LEFT JOIN membership_overrides o ON m.user_id=o.user_id AND m.workspace_id=o.workspace_id
       WHERE m.workspace_id=?`, workspace).toArray();
  }

  // One directory read captures membership and revocation generation together.
  async personalAccess(user: string, workspace: string, grants: ToolGrant[] = []) {
    const row = this.one<{ role: string; generation: number }>(`SELECT m.role,coalesce(o.generation,0) AS generation FROM memberships m
      LEFT JOIN membership_overrides o ON m.user_id=o.user_id AND m.workspace_id=o.workspace_id
      WHERE m.user_id=? AND m.workspace_id=?`, user, workspace);
    if (!row || !canWrite(row.role)) return null;
    return { generation: row.generation, valid: this.connections.valid(user, grants) };
  }

  async scopeRepositories(user: string, connection: string, repositories: string[]) {
    return this.connections.scope(user, connection, repositories);
  }

  async listConnections(user: string) {
    return this.connections.list(user);
  }

  async changeConnection(user: string, action: Action) {
    try { return await this.connections.change(user, action); }
    catch (e) { return { error: e instanceof ConnectionError ? e.message : 'Connection failed. Check sign-in and try again.' }; }
  }

  async invokeConnection(user: string, ws: string, grants: ToolGrant[], call: ConnectedCall, target: string, instance: string, generation: number) {
    try { return await this.connections.invoke(user, ws, grants, call, async () => {
      if (!await workspace(ws).grantActive(user, target, grants[0], instance)) return false;
      const access = await this.personalAccess(user, ws, grants);
      return access?.generation === generation && access.valid;
    }); }
    catch (e) { throw new Error(e instanceof ConnectionError ? e.message : 'Connection failed. Check sign-in and try again.'); }
  }

  async role(userId: string, wsId: string): Promise<string | null> {
    const role = this.one<{ role: string }>('SELECT role FROM memberships WHERE user_id = ? AND workspace_id = ?', userId, wsId)?.role;
    return role && (canWrite(role) || role === 'reader') ? role : null;
  }

  async members(wsId: string) {
    return (this.sql
      .exec('SELECT u.id, u.name, u.handle, u.email, u.last_seen AS lastSeen, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.workspace_id = ? ORDER BY u.name', wsId)
      .toArray() as unknown as (User & { role: string; lastSeen: number | null })[]);
  }

  async setRole(wsId: string, userId: string, role: Role) {
    if (role === 'owner') throw new Error('Ownership can’t be assigned here');
    if (!['admin', 'member', 'reader'].includes(role)) throw new Error('Pick a role');
    const cur = await this.role(userId, wsId);
    if (!cur) throw new Error('No such member');
    if (cur === 'owner') throw new Error('The owner’s role can’t be changed');
    this.sql.exec('INSERT OR IGNORE INTO membership_overrides(user_id, workspace_id) VALUES (?, ?)', userId, wsId);
    // Re-promoting a reader must not revive old personal permissions, even
    // if the workspace missed the intermediate membership update.
    if (role === 'reader' && canWrite(cur))
      this.sql.exec('UPDATE membership_overrides SET generation=generation+1 WHERE user_id=? AND workspace_id=?', userId, wsId);
    this.sql.exec('UPDATE memberships SET role = ? WHERE user_id = ? AND workspace_id = ?', role, userId, wsId);
  }

  async removeMember(wsId: string, userId: string) {
    const role = await this.role(userId, wsId);
    if (role === 'owner') throw new Error('The owner can’t be removed');
    if (!role) return;
    this.sql.exec(`INSERT INTO membership_overrides VALUES (?, ?, 1)
      ON CONFLICT(user_id,workspace_id) DO UPDATE SET generation=generation+1`, userId, wsId);
    this.sql.exec('DELETE FROM memberships WHERE user_id = ? AND workspace_id = ?', userId, wsId);
    this.sql.exec('DELETE FROM tokens WHERE user_id = ? AND workspace_id = ?', userId, wsId);
    this.sql.exec('DELETE FROM access_clients WHERE user_id=? AND workspace_id=?', userId, wsId);
    for (const email of this.who(userId).emails)
      this.sql.exec("DELETE FROM rules WHERE workspace_id = ? AND kind = 'email' AND value = ?", wsId, email);
  }

  // ---------------- invitations (rules) ----------------

  async rules(wsId: string): Promise<AccessRule[]> {
    return this.sql
      .exec('SELECT id, workspace_id AS workspaceId, kind, value, role, created, created_by AS createdBy FROM rules WHERE workspace_id = ? ORDER BY created', wsId)
      .toArray() as unknown as AccessRule[];
  }

  /**
   * Invite someone by email, or add a rule that admits people by itself. Domain, group and everyone rules
   * need Cloudflare Access (`viaAccess`: the admin is signed in through it), since with open sign-up they
   * would admit strangers; people who already match (and have visited) join right away, and `joined` counts
   * them. An email invitation waits to be accepted, and the answer is the same whether or not anyone has
   * that address: it mustn't reveal who uses Sage. Inviting an address again replaces the last invitation.
   */
  async addRule(wsId: string, rule: { kind: RuleKind; value: string; role: Role }, by: string, viaAccess: boolean): Promise<{ rule: AccessRule; joined?: number }> {
    const { kind, role, value: given } = ruleInput(rule.kind, rule.value, rule.role);
    if (ACCESS_RULE_KINDS.includes(kind) && !viaAccess) throw new Error('Rules for a domain, a group or everyone need Sage to sit behind Cloudflare Access. Invite people by email instead.');
    let value = given.trim().toLowerCase();
    if (kind === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) throw new Error('Enter a valid email address');
    if (kind === 'domain') {
      value = value.replace(/^@/, '');
      if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(value)) throw new Error('Enter a domain like example.com');
    }
    if (kind === 'group' && !value) throw new Error('Enter the name of an Access group');
    if (kind === 'everyone') value = '*';
    if (kind === 'email') {
      // only the address the member list already shows: a member's other sign-ins are their own business
      if ((await this.members(wsId)).some((m) => m.email.toLowerCase() === value)) throw new Error('They’re already a member. Change their role in the list of members.');
    }
    // one being sent again takes its old place
    if (Number(this.sql.exec("SELECT COUNT(*) AS n FROM rules WHERE workspace_id = ? AND NOT (kind = 'email' AND kind = ? AND value = ?)", wsId, kind, value).toArray()[0].n) >= MAX_RULES) throw new Error(`A workspace can have ${MAX_RULES} invitations and access rules. Remove some first.`);
    if (kind === 'email') this.sql.exec("DELETE FROM rules WHERE workspace_id = ? AND kind = 'email' AND value = ?", wsId, value);
    const r: AccessRule = { id: 'r_' + uid(8), workspaceId: wsId, kind, value, role, created: Date.now(), createdBy: by };
    this.sql.exec('INSERT INTO rules (id, workspace_id, kind, value, role, created, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)', r.id, wsId, kind, value, r.role, r.created, by);
    if (kind === 'email') return { rule: r };
    let joined = 0;
    for (const u of this.sql.exec('SELECT id FROM users').toArray()) {
      const user = this.userRow(u.id as string)!;
      const before = await this.role(user.id, wsId);
      this.applyRules(user);
      if (!before && (await this.role(user.id, wsId))) joined++;
    }
    return { rule: r, joined };
  }

  /** the email invitations this person hasn't answered, for workspaces they aren't in, newest first */
  private pending(userId: string): { id: string; workspaceId: string; role: Role; created: number; createdBy: string }[] {
    return this.who(userId)
      .emails.flatMap((email) =>
        this.sql
          .exec(
            `SELECT id, workspace_id AS workspaceId, role, created, created_by AS createdBy FROM rules WHERE kind = 'email' AND value = ? AND declined IS NULL
               AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = ? AND m.workspace_id = rules.workspace_id) ORDER BY created DESC LIMIT 50`,
            email, userId,
          )
          .toArray() as unknown as { id: string; workspaceId: string; role: Role; created: number; createdBy: string }[],
      )
      .sort((a, b) => b.created - a.created);
  }

  async invitations(userId: string): Promise<Invitation[]> {
    const out: Invitation[] = [];
    for (const p of this.pending(userId)) {
      const ws = await this.workspaceRecord(p.workspaceId);
      if (!ws) continue;
      const from = this.one<{ name: string; email: string; email_verified: number }>('SELECT name, email, email_verified FROM users WHERE id = ?', p.createdBy);
      out.push({ id: p.id, workspace: ws.name, role: p.role, created: p.created, from: from ? { name: from.name, email: from.email_verified === 1 ? from.email : null } : null });
    }
    return out;
  }

  /**
   * Join the workspace an invitation is for. Only the person it was sent to can: it's found among their own
   * invitations. This is also the one way back for someone who was removed; the generation from that removal
   * stays, so OAuth grants issued before it never come back to life. Null when the invitation isn't open.
   */
  async acceptInvitation(userId: string, id: string): Promise<WorkspaceInfo | null> {
    const p = this.pending(userId).find((r) => r.id === id);
    const ws = p && (await this.workspaceRecord(p.workspaceId));
    if (!p || !ws) return null;
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('INSERT INTO memberships (user_id, workspace_id, role) VALUES (?, ?, ?)', userId, p.workspaceId, p.role);
      // used up, along with any sent to their other addresses
      for (const email of this.who(userId).emails) this.sql.exec("DELETE FROM rules WHERE workspace_id = ? AND kind = 'email' AND value = ?", p.workspaceId, email);
    });
    return { id: ws.id, name: ws.name, role: p.role };
  }

  /** hide an invitation for good. The inviter isn't told: to them it looks unanswered. False when it isn't open. */
  async declineInvitation(userId: string, id: string): Promise<boolean> {
    if (!this.pending(userId).some((r) => r.id === id)) return false;
    this.sql.exec('UPDATE rules SET declined = ? WHERE id = ?', Date.now(), id);
    return true;
  }

  /** withdraw an invitation, or stop new people joining through a rule; existing members stay (remove them explicitly) */
  async removeRule(wsId: string, ruleId: string) {
    this.sql.exec('DELETE FROM rules WHERE workspace_id = ? AND id = ?', wsId, ruleId);
  }

  async generation(userId: string, wsId: string) {
    return this.one<{ generation: number }>('SELECT generation FROM membership_overrides WHERE user_id=? AND workspace_id=?', userId, wsId)?.generation ?? 0;
  }

  // Managed OAuth proves the client identity. Only a signed-in person can choose its grant.
  async accessClients(userId: string) {
    return this.sql.exec('SELECT client, workspace_id AS workspaceId, scope FROM access_clients WHERE user_id=?', userId).toArray() as { client: string; workspaceId: string; scope: string }[];
  }

  // A client can supply a workspace name. Keep it sealed and match only in the
  // person's settings, so an unapproved client can't probe workspace membership.
  private attempts(userId: string) {
    return this.sql.exec('SELECT words, client, target, expires FROM access_attempts WHERE user_id=? AND expires>? ORDER BY expires', userId, Date.now())
      .toArray().map(row => ({
        words: String(row.words), client: String(row.client), expires: Number(row.expires),
        target: read(this.vault, ['access-attempt', userId, String(row.words)], row.target),
      }));
  }

  async requestAccess(userId: string, client: string, target: string) {
    if (!client.trim() || client.length > 512 || target.length > 512) return null;
    // A different device may have verified this client since the grant lookup.
    if (this.one('SELECT 1 FROM access_clients WHERE user_id=? AND client=?', userId, client)) return null;
    const pending = this.attempts(userId);
    const existing = pending.find(a => a.client === client && a.target === target);
    if (existing) return existing.words; // retries never move the deadline
    if (pending.length >= 20) return null;
    let words = accessWords();
    while (this.one('SELECT 1 FROM access_attempts WHERE words=?', words)) words = accessWords();
    this.sql.exec('INSERT INTO access_attempts VALUES (?, ?, ?, ?, ?)', words, userId, client,
      write(this.vault, ['access-attempt', userId, words], target), Date.now() + 86_400_000);
    await this.scheduleAlarm();
    return words;
  }

  private attemptsFor(userId: string, wsId: string) {
    const ws = this.one<{ id: string; name: string }>('SELECT id, name FROM workspaces WHERE id=?', wsId);
    if (!ws) return [];
    const { name } = this.named(ws);
    return this.attempts(userId).filter(a => !a.target || a.target === wsId || sameName(a.target, name));
  }

  async pendingAccess(userId: string, wsId: string) {
    return this.attemptsFor(userId, wsId).map(({ words, expires }) => ({ words, expires }));
  }

  async verifyAccess(userId: string, words: string, wsId: string, scope: 'read' | 'write') {
    const role = await this.role(userId, wsId);
    if (!role || !['read', 'write'].includes(scope) || scope !== effectiveScope(role, scope)) return false;
    return this.ctx.storage.transactionSync(() => {
      const attempt = this.attemptsFor(userId, wsId).find(a => a.words === words);
      if (!attempt) return false;
      this.sql.exec('INSERT INTO access_clients VALUES (?, ?, ?, ?)', userId, attempt.client, wsId, scope);
      // A client only has one grant. Consume its other requests as well.
      this.sql.exec('DELETE FROM access_attempts WHERE user_id=? AND client=?', userId, attempt.client);
      return true;
    });
  }

  async revokeAccessClient(userId: string, client: string, wsId: string) {
    this.sql.exec('DELETE FROM access_clients WHERE user_id=? AND client=? AND workspace_id=?', userId, client, wsId);
  }

  // ---------------- API tokens (MCP / CLI) ----------------

  async startCli(origin: string, address: string) {
    const result = this.pairing.start(origin, address);
    if ('deviceCode' in result) await this.scheduleAlarm();
    return result;
  }

  async decideCli(origin: string, user: string, input: CliDecision) {
    const result = this.pairing.decide(origin, user, input);
    if (!('retryAfter' in result)) await this.scheduleAlarm();
    return result;
  }

  pollCli(origin: string, deviceCode: string) {
    return this.ctx.storage.transactionSync(() => this.pairing.poll(origin, deviceCode, ({ user, workspace, scope }) =>
      this.tokensOf(user) >= MAX_TOKENS ? null : this.storeToken(user, workspace, 'Sage CLI', scope).token));
  }

  // ---------------- the Android app's sign-in (worker/app-sign-in.ts) ----------------

  async startApp(origin: string, user: string, challenge: string, grant: AppGrant): Promise<string> {
    const code = this.appSignIn.start(origin, user, challenge, grant);
    await this.scheduleAlarm();
    return code;
  }

  async finishApp(origin: string, code: string, verifier: string): Promise<AppGrant | null> {
    return this.appSignIn.finish(origin, code, verifier);
  }

  async createToken(userId: string, wsId: string, name: string, scope: 'read' | 'write') {
    const role = await this.role(userId, wsId);
    if (!role) throw new Error('No access to this workspace');
    return this.storeToken(userId, wsId, name, effectiveScope(role, scope));
  }

  /** why this person can't have another API token, if they can't */
  async tokenProblem(userId: string): Promise<string | null> {
    return this.tokensOf(userId) >= MAX_TOKENS ? tooManyTokens : null;
  }
  private tokensOf(userId: string) {
    return Number(this.sql.exec('SELECT COUNT(*) AS n FROM tokens WHERE user_id = ?', userId).toArray()[0].n);
  }

  private storeToken(userId: string, wsId: string, name: string, scope: 'read' | 'write'): { token: string; info: TokenInfo } {
    if (this.tokensOf(userId) >= MAX_TOKENS) throw new Error(tooManyTokens);
    const token = 'sage_' + randomToken(24);
    const hash = createHash('sha256').update(token).digest('base64url');
    const id = 't_' + uid(8);
    const now = Date.now();
    this.sql.exec('INSERT INTO tokens (hash, id, user_id, workspace_id, name, scope, created) VALUES (?, ?, ?, ?, ?, ?, ?)', hash, id, userId, wsId, name, scope, now);
    return { token, info: { id, name, workspaceId: wsId, scope, created: now, lastUsed: null } };
  }

  async listTokens(userId: string): Promise<TokenInfo[]> {
    return this.sql
      .exec('SELECT id, name, workspace_id AS workspaceId, scope, created, last_used AS lastUsed FROM tokens WHERE user_id = ? ORDER BY created DESC', userId)
      .toArray() as unknown as TokenInfo[];
  }

  async revokeToken(userId: string, id: string) {
    this.sql.exec('DELETE FROM tokens WHERE user_id = ? AND id = ?', userId, id);
  }

  async verifyToken(token: string): Promise<{ user: User; workspaceId: string; scope: 'read' | 'write'; tokenName: string; tokenId: string } | null> {
    const hash = await sha256(token);
    const row = this.one<{ id: string; user_id: string; workspace_id: string; scope: 'read' | 'write'; name: string }>('SELECT id, user_id, workspace_id, scope, name FROM tokens WHERE hash = ?', hash);
    if (!row) return null;
    const user = this.userRow(row.user_id);
    if (!user) return null;
    // the token only works while its owner still belongs to the workspace, and never beyond their role
    const role = await this.role(user.id, row.workspace_id);
    if (!role) return null;
    this.sql.exec('UPDATE tokens SET last_used = ? WHERE hash = ?', Date.now(), hash);
    return { user, workspaceId: row.workspace_id, scope: effectiveScope(role, row.scope), tokenName: row.name, tokenId: row.id };
  }
}
