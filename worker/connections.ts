// Credentials live only in the directory. The workspace stores grants to opaque
// IDs and tool revisions, never an endpoint or a credential chosen by a prompt.
import { authorizeService, services, type Service, type Session } from './connection-oauth';
import { createHash } from 'node:crypto';
import { Cipher } from './encryption';
import { randomToken, sha256 } from './crypto';
import { ConnectionError, endpoint, GITHUB_MCP, remoteMcp, type Server } from './remote-mcp';
import type { Env } from './env';
import { REPO_TOOLS } from '../shared/connections';
import type { ConnectionInfo, ToolGrant, ConnectedCall } from '../shared/connections';

type Credentials = { session?: Session; token: string; refresh?: string; expires?: number };
type Stored = ConnectionInfo & Server & Credentials;
export type Action = { kind: 'add'; url: unknown; name: unknown; token: unknown } |
  { kind: 'refresh' | 'delete'; id: string } | { kind: 'start'; origin: string; service: 'github' | Service } |
  { kind: 'callback'; origin: string; state: string; code: string; iss?: string };

const callback = (origin: string) => origin + '/api/me/connections/callback';
const info = ({ id, name, host, github, tools }: Stored): ConnectionInfo => ({ id, name, host, github, tools });
const failed = () => new ConnectionError('GitHub authorization failed. Connect again in Settings.');
const MAX_CONNECTIONS = 12;
const full = () => new ConnectionError('Disconnect a server before adding another.');
const denied = () => new ConnectionError('Connection or tool unavailable. Check this agent’s permissions.');

async function exchange(env: Env, params: Record<string, string>): Promise<Credentials> {
  if (!env.GITHUB_MCP_CLIENT_ID || !env.GITHUB_MCP_CLIENT_SECRET) throw failed();
  const response = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(10000),
    headers: { Accept: 'application/json' },
    body: new URLSearchParams({ client_id: env.GITHUB_MCP_CLIENT_ID, client_secret: env.GITHUB_MCP_CLIENT_SECRET, ...params }),
  });
  if (!response.ok) throw failed();
  const data = await response.json() as { access_token?: string; refresh_token?: string; expires_in?: number };
  if (!data.access_token) throw failed();
  return { token: data.access_token, refresh: data.refresh_token, expires: data.expires_in ? Date.now() + data.expires_in * 1000 : undefined };
}

export class PersonalConnections {
  private refreshing = new Map<string, Promise<Stored>>();
  /** people with an exchange under way, and when each person's recent ones began */
  private changing = new Set<string>();
  private recent = new Map<string, number[]>();
  constructor(private sql: SqlStorage, private env: Env, private vault: () => Cipher | undefined) {
    sql.exec(`CREATE TABLE IF NOT EXISTS mcp_connections (user_id TEXT, id TEXT, data BLOB NOT NULL, PRIMARY KEY(user_id,id));
      CREATE TABLE IF NOT EXISTS mcp_auth (user_id TEXT PRIMARY KEY, state TEXT, expires INTEGER, data BLOB NOT NULL);`);
  }

  private key() {
    const vault = this.vault();
    if (vault) return vault;
    if (!this.env.DEPLOYMENT && this.env.BETTER_AUTH_SECRET)
      return new Cipher(createHash('sha256').update('sage-local-mcp:' + this.env.BETTER_AUTH_SECRET).digest());
    throw new ConnectionError('Encrypted connection storage is unavailable. For local development configure BETTER_AUTH_SECRET.');
  }

  clear(user: string) {
    this.sql.exec('DELETE FROM mcp_connections WHERE user_id=?', user);
    this.sql.exec('DELETE FROM mcp_auth WHERE user_id=?', user);
  }

  valid(user: string, grants: ToolGrant[]) {
    const connections = new Map<string, Stored>();
    try {
      return grants.every(g => {
        if (!connections.has(g.connection)) connections.set(g.connection, this.read(user, g.connection));
        const c = connections.get(g.connection)!;
        return (!c.expires || c.expires > Date.now() || !!c.refresh) && c.tools.some(t => t.name === g.tool && t.version === g.version);
      });
    } catch { return false; }
  }

  // Bind each approved name to the repository's numeric identity. A renamed
  // or recycled name needs review. Only the fixed GitHub endpoint uses this.
  async scope(user: string, connection: string, repositories: string[]) {
    const c = await this.current(user, connection);
    if (c.url !== GITHUB_MCP || !Array.isArray(repositories) || !repositories.length || repositories.length > 10)
      throw new ConnectionError('Choose one to ten GitHub repositories.');
    const scoped: string[] = [];
    for (const name of new Set(repositories)) {
      if (typeof name !== 'string' || !/^[a-z0-9-]{1,39}\/[a-z0-9_.-]{1,100}$/i.test(name) || /\/\.{1,2}$/.test(name))
        throw new ConnectionError('Enter GitHub repositories as owner/repository.');
      const response = await fetch('https://api.github.com/repos/' + name, {
        redirect: 'manual', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + c.token, 'User-Agent': 'Sage', Accept: 'application/vnd.github+json' },
      });
      if (!response.ok) throw new ConnectionError('Cannot verify this repository. Check its name and your GitHub access.');
      const repo = await response.json() as { id: number; full_name: string };
      if (!Number.isSafeInteger(repo.id) || repo.full_name?.toLowerCase() !== name.toLowerCase()) throw denied();
      scoped.push(name.toLowerCase() + '#' + repo.id);
    }
    return scoped;
  }

  private read(user: string, id: string): Stored {
    const row = this.sql.exec('SELECT data FROM mcp_connections WHERE user_id=? AND id=?', user, id).toArray()[0];
    if (!row) throw denied();
    return JSON.parse(this.key().open(['mcp', user, id], row.data as ArrayBuffer).toString());
  }

  private save(user: string, c: Stored, fresh = false) {
    if (!this.sql.exec('SELECT 1 FROM users WHERE id=?', user).toArray().length) throw denied();
    if (!fresh) this.read(user, c.id); // a disconnect during I/O wins
    if (fresh && this.ids(user).length >= MAX_CONNECTIONS) throw full();
    const data = this.key().seal(['mcp', user, c.id], JSON.stringify(c));
    this.sql.exec('INSERT OR REPLACE INTO mcp_connections (user_id,id,data) VALUES (?,?,?)', user, c.id, data);
  }

  private ids(user: string) {
    return this.sql.exec('SELECT id FROM mcp_connections WHERE user_id=?', user).toArray().map(r => String(r.id));
  }

  list(user: string) {
    return { githubLogin: !!(this.env.GITHUB_MCP_CLIENT_ID && this.env.GITHUB_MCP_CLIENT_SECRET), custom: !!this.env.DEPLOYMENT,
      connections: this.ids(user).map(id => info(this.read(user, id))) };
  }

  private async current(user: string, id: string) {
    const c = this.read(user, id);
    if (!c.expires || c.expires > Date.now() + 60000) return c;
    if (!c.refresh || (!c.session && c.url !== GITHUB_MCP)) throw failed();
    const key = user + ':' + id;
    const pending = this.refreshing.get(key);
    if (pending) return pending;
    const refresh = c.session
      ? authorizeService(c.session, '').then(result => { if (!result.credentials) throw failed(); return result.credentials; })
      : exchange(this.env, { grant_type: 'refresh_token', refresh_token: c.refresh });
    const job = refresh.then(credentials => {
      const next = { ...this.read(user, id), ...credentials };
      this.save(user, next);
      return next;
    }).finally(() => this.refreshing.delete(key));
    this.refreshing.set(key, job);
    return job;
  }

  async change(user: string, action: Action): Promise<{ redirect?: string }> {
    if (action.kind === 'delete') {
      this.sql.exec('DELETE FROM mcp_connections WHERE user_id=? AND id=?', user, action.id);
      return {};
    }
    return this.oneAtATime(user, () => this.exchangeWith(user, action));
  }

  /**
   * Adding and refreshing talk to a server the person chose, from the one directory everybody uses. Each person
   * gets one exchange at a time and a few a minute, and there's a ceiling on all of them together.
   */
  private async oneAtATime<T>(user: string, run: () => Promise<T>): Promise<T> {
    if (this.changing.has(user)) throw new ConnectionError('Another connection is still being set up. Try again in a moment.');
    const since = Date.now() - 60_000;
    for (const [id, times] of this.recent) if (times.at(-1)! <= since) this.recent.delete(id);
    const times = (this.recent.get(user) ?? []).filter(t => t > since);
    if (times.length >= 10 || this.changing.size >= 20) throw new ConnectionError('Too many connection attempts. Wait a minute and try again.');
    this.recent.set(user, [...times, Date.now()]);
    this.changing.add(user);
    try { return await run(); }
    finally { this.changing.delete(user); }
  }

  private async exchangeWith(user: string, action: Exclude<Action, { kind: 'delete' }>): Promise<{ redirect?: string }> {
    const key = this.key();
    if (action.kind !== 'refresh' && this.ids(user).length >= MAX_CONNECTIONS) throw full();
    if (action.kind === 'start') {
      const state = randomToken(), verifier = randomToken(), origin = action.origin;
      let session: Session | undefined, redirect: string | undefined;
      if (action.service === 'github') {
        const client_id = this.env.GITHUB_MCP_CLIENT_ID;
        if (!client_id || !this.env.GITHUB_MCP_CLIENT_SECRET) throw failed();
        const params = new URLSearchParams({ client_id, redirect_uri: callback(origin), state, code_challenge: await sha256(verifier), code_challenge_method: 'S256' });
        redirect = 'https://github.com/login/oauth/authorize?' + params;
      } else {
        session = { service: action.service, callback: callback(origin) };
        redirect = (await authorizeService(session, state)).redirect;
        if (!redirect) throw failed();
      }
      const data = key.seal(['oauth', user, state], JSON.stringify({ origin, verifier, session }));
      this.sql.exec('DELETE FROM mcp_auth WHERE expires<=?', Date.now());
      this.sql.exec('INSERT OR REPLACE INTO mcp_auth VALUES (?,?,?,?)', user, state, Date.now() + 600000, data);
      return { redirect };
    }
    if (action.kind === 'refresh') {
      const c = await this.current(user, action.id);
      const { tools } = await remoteMcp(c);
      this.save(user, { ...this.read(user, c.id), tools });
      return {};
    }
    let url = GITHUB_MCP, name = 'GitHub', auth: Credentials;
    if (action.kind === 'callback') {
      const row = this.sql.exec('DELETE FROM mcp_auth WHERE user_id=? AND state=? AND expires>? RETURNING data', user, action.state, Date.now()).toArray()[0];
      if (!row || !action.code) throw failed();
      const { origin, verifier, session } = JSON.parse(key.open(['oauth', user, action.state], row.data as ArrayBuffer).toString()) as { origin: string; verifier: string; session?: Session };
      if (origin !== action.origin) throw failed();
      if (session) {
        ({ name, url } = services[session.service]);
        const { credentials } = await authorizeService(session, action.state, action.code, action.iss);
        if (!credentials) throw failed();
        auth = credentials;
      } else auth = await exchange(this.env, { code: action.code, redirect_uri: callback(origin), code_verifier: verifier });
    } else if (action.kind === 'add') {
      url = endpoint(action.url, !!this.env.DEPLOYMENT);
      if (url !== GITHUB_MCP) {
        if (typeof action.name !== 'string' || !action.name.trim() || action.name.length > 48) throw new ConnectionError('Choose a connection name.');
        name = action.name.trim();
      }
      if (typeof action.token !== 'string' || !/^[!-~]{0,4096}$/.test(action.token) || (url === GITHUB_MCP && !action.token))
        throw new ConnectionError('Enter a valid access token.');
      auth = { token: action.token };
    } else throw denied();
    const { tools } = await remoteMcp({ url, token: auth.token });
    this.save(user, { id: randomToken(12), name, url, github: url === GITHUB_MCP, host: new URL(url).hostname, ...auth, tools }, true);
    return {};
  }

  async invoke(user: string, workspace: string, grants: ToolGrant[], call: ConnectedCall, active: () => Promise<boolean>) {
    const grant = grants.find(g => g.connection === call.connection && g.tool === call.tool);
    if (!grant || !this.valid(user, [grant]) || !await active()) throw denied();
    const c = await this.current(user, grant.connection);
    if (c.github) {
      const { owner, repo } = call.args;
      if (!REPO_TOOLS.includes(call.tool) || typeof owner !== 'string' || typeof repo !== 'string') throw denied();
      const name = (owner + '/' + repo).toLowerCase();
      if (!grant.repositories?.some(r => r.split('#')[0] === name)) throw denied();
      const [identity] = await this.scope(user, grant.connection, [name]);
      if (!grant.repositories.includes(identity)) throw denied();
    }
    const { result } = await remoteMcp(c, call, grant.version, async () => {
      if (!await active() || !this.valid(user, [grant])) throw denied();
    });
    if (!result || !await active() || !this.valid(user, [grant])) throw denied();
    return result;
  }
}
