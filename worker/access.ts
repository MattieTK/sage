// Cloudflare Access is the front door: every person reaching the app has passed an Access policy.
// That includes agents when the Access application has Managed OAuth on: Access signs them in and
// forwards the same signed assertion a browser gets.
// The Worker reads who they are from ctx.access (emulated locally via `access.dev` in
// cloudflare.config.ts). As a fallback — e.g. when a request reaches the Worker through the static
// assets router, which doesn't forward ctx.access — it verifies the Access JWT itself.
import type { Env } from './env';

export interface AccessIdentity {
  /** stable Access subject id */
  sub: string;
  email: string;
  name: string;
  groups: string[];
  /** identity provider that authenticated the person (e.g. "google", "github", "onetimepin") */
  idp?: string;
  /**
   * Set when an agent made this request with a token from Access's Managed OAuth: the OAuth client Access
   * issued it to. Such a token stands for the person only at /mcp (worker/index.ts accessMcp).
   */
  agentClient?: string;
}

interface AccessContext {
  aud?: string;
  getIdentity(): Promise<Record<string, unknown> | null | undefined>;
}

function normalize(raw: Record<string, unknown> | null | undefined): AccessIdentity | null {
  if (!raw) return null;
  const email = String(raw.email ?? '').trim().toLowerCase();
  if (!email) return null;
  const groupsRaw = (raw.groups ?? []) as unknown[];
  const groups = groupsRaw
    .map((g) => (typeof g === 'string' ? g : ((g as { name?: string; email?: string; id?: string })?.name ?? (g as { email?: string })?.email ?? (g as { id?: string })?.id ?? '')))
    .filter(Boolean)
    .map(String);
  const idp = raw.idp as { type?: string } | undefined;
  return {
    sub: String(raw.user_uuid ?? raw.sub ?? raw.id ?? email),
    email,
    name: String(raw.name ?? (raw as { given_name?: string }).given_name ?? email.split('@')[0]),
    groups,
    idp: idp?.type,
  };
}

// ---- JWT fallback (Cf-Access-Jwt-Assertion / CF_Authorization) ----

let certCache: { team: string; at: number; keys: JsonWebKey[] } | null = null;

async function accessKeys(team: string): Promise<JsonWebKey[]> {
  if (certCache?.team === team && Date.now() - certCache.at < 3600_000) return certCache.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`);
  const d = (await r.json()) as { keys: JsonWebKey[] };
  certCache = { team, at: Date.now(), keys: d.keys };
  return d.keys;
}

const b64urlDecode = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));

async function verifyAccessJwt(token: string, team: string, aud: string): Promise<Record<string, unknown> | null> {
  const [h, p, sig, extra] = token.split('.');
  if (!h || !p || !sig || extra !== undefined) return null;
  const header = JSON.parse(new TextDecoder().decode(b64urlDecode(h))) as { kid?: string; alg?: string };
  const payload = JSON.parse(new TextDecoder().decode(b64urlDecode(p))) as Record<string, unknown>;
  if (header.alg !== 'RS256') return null;
  const jwk = (await accessKeys(team)).find((k) => (k as { kid?: string }).kid === header.kid);
  if (!jwk) return null;
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64urlDecode(sig), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) return null;
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.includes(aud)) return null;
  if (payload.iss !== `https://${team}` || typeof payload.exp !== 'number' || payload.exp * 1000 <= Date.now()) return null;
  if (typeof payload.nbf === 'number' && payload.nbf * 1000 > Date.now()) return null;
  return payload;
}

async function identityFromJwt(req: Request, env: Env): Promise<AccessIdentity | null> {
  const team = env.ACCESS_TEAM_DOMAIN;
  const aud = env.ACCESS_AUD;
  if (!team || !aud) return null;
  const token = req.headers.get('cf-access-jwt-assertion') ?? /(?:^|; )CF_Authorization=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1];
  if (!token) return null;
  const cacheKey = `${team}:${aud}:${token}`;
  const cached = identities.get(cacheKey);
  if (cached && cached.until > Date.now()) return cached.identity;
  const claims = await verifyAccessJwt(token, team, aud).catch(() => null);
  if (!claims) return null;
  // the token carries email; the full identity (name, groups) comes from Access's identity endpoint
  let identity: AccessIdentity | null = null;
  try {
    const r = await fetch(`https://${team}/cdn-cgi/access/get-identity`, { headers: { cookie: `CF_Authorization=${token}` } });
    if (r.ok) identity = normalize((await r.json()) as Record<string, unknown>);
  } catch {
    /* fall through to the token's claims */
  }
  identity ??= normalize(claims);
  if (identity) identity.agentClient = agentClient(claims);
  remember(cacheKey, identity, typeof claims.exp === 'number' ? claims.exp * 1000 : Date.now());
  return identity;
}

// An agent sends the same Access token with every tool call (Managed OAuth, worker/index.ts accessMcp), so
// the identity it resolved to is kept until the token expires, for at most a few minutes: groups can change.
const identities = new Map<string, { until: number; identity: AccessIdentity | null }>();
function remember(token: string, identity: AccessIdentity | null, exp: number) {
  if (identities.size >= 200) identities.delete(identities.keys().next().value!);
  identities.set(token, { until: Math.min(exp, Date.now() + 5 * 60_000), identity });
}

/**
 * Managed OAuth: Access strips the agent's bearer token and forwards the same kind of assertion a browser
 * gets, plus an `oauth` claim naming the client. A browser's assertion has no such claim.
 */
function agentClient(claims: Record<string, unknown>): string | undefined {
  const oauth = claims.oauth as { client_id?: unknown } | undefined;
  if (!Object.hasOwn(claims, 'oauth')) return undefined;
  return typeof oauth?.client_id === 'string' && oauth.client_id.trim() ? oauth.client_id : 'unknown';
}

/** who is making this request, according to Cloudflare Access (null = not authenticated by Access) */
export async function accessIdentity(req: Request, env: Env, ctx: ExecutionContext): Promise<AccessIdentity | null> {
  // Public accounts use Better Auth exclusively, even behind a temporary staging Access policy.
  // The private Worker must verify the audience for the particular hostname it is serving.
  if (env.DEPLOYMENT === 'public') return null;
  if (env.DEPLOYMENT === 'private') return identityFromJwt(req, env);
  const access = (ctx as unknown as { access?: AccessContext }).access;
  if (access) {
    const id = normalize(await access.getIdentity());
    if (id) {
      // the runtime verified this assertion; its claims are read only to narrow what the request may do
      const jwt = req.headers.get('cf-access-jwt-assertion')?.split('.')[1];
      if (jwt) id.agentClient = agentClient(JSON.parse(new TextDecoder().decode(b64urlDecode(jwt))) as Record<string, unknown>);
      return id;
    }
  }
  return identityFromJwt(req, env);
}

/**
 * The Access token this request came in with, and the cookie that carries it. Only for a request whose identity
 * was verified: the Android app gets the one its browser signed in with (worker/app-sign-in.ts).
 */
export const accessToken = (req: Request): string | null =>
  req.headers.get('cf-access-jwt-assertion') ?? /(?:^|; )CF_Authorization=([^;]+)/.exec(req.headers.get('cookie') ?? '')?.[1] ?? null;

export function accessCookie(token: string): string {
  let maxAge = 0;
  try {
    const { exp } = JSON.parse(new TextDecoder().decode(b64urlDecode(token.split('.')[1]))) as { exp?: number };
    maxAge = Math.max(0, Math.floor((exp ?? 0) - Date.now() / 1000));
  } catch {
    // not a token Access would take either: the cookie ends at once
  }
  return `CF_Authorization=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

/** where to send a person to (re)authenticate with Access */
export const ACCESS_LOGIN_PATH = '/cdn-cgi/access/login';
export const ACCESS_LOGOUT_PATH = '/cdn-cgi/access/logout';
