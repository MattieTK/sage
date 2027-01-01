import { storageNamespace } from '../shared/identity';
import { accessIdentity } from './access';
import type { Env } from './env';

/** Check production origins before any routing, including assets, sync and the OAuth provider. */
export async function deploymentEnv(req: Request, url: URL, env: Env, ctx: ExecutionContext): Promise<Env | Response> {
  if (!env.DEPLOYMENT) return env; // local development and isolated branch previews
  const legacy = env.DEPLOYMENT === 'private' && url.origin === env.LEGACY_URL;
  const publicAlias = env.DEPLOYMENT === 'public' && (url.origin === env.PREVIOUS_PUBLIC_URL || url.origin === env.PUBLIC_ALIAS);
  const aliasAud = env.DEPLOYMENT === 'private' && env.PRIVATE_ALIASES
    ? (JSON.parse(env.PRIVATE_ALIASES) as Record<string, string>)[url.origin] : undefined;
  if (!publicAlias && !legacy && !aliasAud && url.origin !== env.PUBLIC_URL) return new Response('Unknown Sage host', { status: 421 });

  // The origins are same-site. A sibling must not be able to write with a browser's cookies
  // or open its authenticated sync socket. OAuth clients and the bearer-only API have their own auth.
  const tokenApi = url.pathname.startsWith('/api/v1/');
  const origin = req.headers.get('Origin');
  if (origin && origin !== url.origin && !tokenApi && (url.pathname.startsWith('/api/') || url.pathname === '/authorize'))
    return new Response('Unexpected request origin', { status: 403 });

  if (env.DEPLOYMENT === 'public') return env;
  if (env.DEPLOYMENT !== 'private') return new Response('Unknown deployment', { status: 503 });

  // Keep old tabs syncing on their own origin. Only the legacy host has the old GitHub callback.
  const site = legacy
    ? { ...env, PUBLIC_URL: env.LEGACY_URL, ACCESS_AUD: env.LEGACY_ACCESS_AUD }
    : { ...env, PUBLIC_URL: url.origin, ACCESS_AUD: aliasAud ?? env.ACCESS_AUD, GITHUB_CLIENT_ID: undefined, GITHUB_CLIENT_SECRET: undefined };
  if (tokenApi) return site; // api() requires a Sage token except for the public skill files
  const identity = await accessIdentity(req, site, ctx);
  if (!identity || (identity.agentClient && url.pathname !== '/mcp'))
    return new Response('Cloudflare Access required', { status: 403, headers: { 'Cache-Control': 'no-store' } });
  return site;
}

/**
 * GitHub returns every public login to the registered URL. A login begun there has a matching
 * Better Auth state cookie (state.signature). Check the canonical site next and the app alias last.
 * This only selects the handler. Better Auth still verifies the signed cookie, state and PKCE
 * on the initiating host. Never share session cookies across tk.gg or forward them here.
 */
export function githubCallbackRelay(req: Request, url: URL, env: Env): Response | null {
  if (env.DEPLOYMENT !== 'public' || !env.PUBLIC_URL ||
      req.method !== 'GET' || url.pathname !== '/api/auth/callback/github') return null;
  const next = url.origin === env.PREVIOUS_PUBLIC_URL ? env.PUBLIC_URL
    : url.origin === env.PUBLIC_URL ? env.PUBLIC_ALIAS : undefined;
  if (!next) return null;
  const state = url.searchParams.get('state');
  if (!state || !/^[a-zA-Z0-9_-]+$/.test(state)) return null;
  const cookies = (req.headers.get('cookie') ?? '').split(/;\s*/);
  if (cookies.some(cookie => cookie.startsWith(`__Secure-${storageNamespace}.state=${state}.`))) return null;
  const destination = new URL('/api/auth/callback/github', next);
  destination.search = url.search;
  return new Response(null, { status: 302, headers: {
    Location: destination.href, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
  } });
}
