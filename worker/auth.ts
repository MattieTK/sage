import { storageNamespace } from '../shared/identity';
// Accounts: Better Auth on D1. People sign in with a social login (GitHub today; any provider Better
// Auth supports is a matter of credentials), and Better Auth owns the user, session and linked-account
// tables. Sage's own notion of a person (handle, workspaces, roles, API tokens) lives in the
// DirectoryDO, linked to the Better Auth user by id.
//
// Cloudflare Access is optional on top: when the app sits behind an Access application (and the Worker
// can verify its tokens), the Access identity signs people in by itself and replaces accounts.
import { betterAuth, type BetterAuthPlugin } from 'better-auth';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import { authSchemaOptions } from './auth-schema';
import type { Env } from './env';
import { accessIdentity } from './access';

/** a login method people can pick; each one is on when its credentials are configured */
interface SocialMethod {
  id: 'github' | 'google' | 'gitlab' | 'discord' | 'microsoft';
  label: string;
  icon: string;
  clientId: keyof Env;
  clientSecret: keyof Env;
}

const SOCIAL: SocialMethod[] = [
  { id: 'github', label: 'GitHub', icon: 'ti-brand-github', clientId: 'GITHUB_CLIENT_ID', clientSecret: 'GITHUB_CLIENT_SECRET' },
  { id: 'google', label: 'Google', icon: 'ti-brand-google', clientId: 'GOOGLE_CLIENT_ID', clientSecret: 'GOOGLE_CLIENT_SECRET' },
  { id: 'gitlab', label: 'GitLab', icon: 'ti-brand-gitlab', clientId: 'GITLAB_CLIENT_ID', clientSecret: 'GITLAB_CLIENT_SECRET' },
  { id: 'discord', label: 'Discord', icon: 'ti-brand-discord', clientId: 'DISCORD_CLIENT_ID', clientSecret: 'DISCORD_CLIENT_SECRET' },
  { id: 'microsoft', label: 'Microsoft', icon: 'ti-brand-windows', clientId: 'MICROSOFT_CLIENT_ID', clientSecret: 'MICROSOFT_CLIENT_SECRET' },
];

export interface LoginMethod {
  id: string;
  label: string;
  icon: string;
}

const enabled = (env: Env) => SOCIAL.filter((m) => env[m.clientId] && env[m.clientSecret]);

/** what the sign-in screen offers */
export function loginMethods(env: Env): LoginMethod[] {
  return enabled(env).map(({ id, label, icon }) => ({ id, label, icon }));
}

export const AUTH_BASE_PATH = '/api/auth';

/** accounts need a secret and their database; previews have neither, so they offer only device workspaces */
export const hasAccounts = (env: Env): env is Env & { BETTER_AUTH_SECRET: string; DB: D1Database } => !!(env.BETTER_AUTH_SECRET && env.DB);

// ---- app store reviewers ----
// Google Play's reviewers have to reach everything in the app and can't use a social login. While REVIEW_LOGIN is set,
// its username and password open one ordinary account that belongs to nobody, and only on the app's sign-in page.

/** nobody can own this address, and it's never verified, so it can't match an invitation, an admin or another person */
export const REVIEWER_EMAIL = 'reviewer@sage.invalid';
/** nothing counts wrong guesses, so the password has to be too long to guess */
const REVIEW_PASSWORD_LENGTH = 24;

function reviewLogin(env: Env) {
  const at = env.REVIEW_LOGIN?.indexOf(':') ?? -1;
  if (at < 1 || env.DEPLOYMENT === 'private' || !hasAccounts(env)) return null;
  const login = { username: env.REVIEW_LOGIN!.slice(0, at), password: env.REVIEW_LOGIN!.slice(at + 1) };
  return login.password.length >= REVIEW_PASSWORD_LENGTH ? login : null;
}

export const hasReviewLogin = (env: Env) => !!reviewLogin(env);

const same = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());

/** the cookies that sign this browser in as the reviewer, or null when the details are wrong or there's no such login */
export async function reviewSessionCookies(env: Env, origin: string, username: string, password: string, headers: Headers): Promise<string[] | null> {
  const login = reviewLogin(env);
  // both are compared every time, so the answer doesn't say which one was wrong
  const [name, pass] = login ? [same(username, login.username), same(password, login.password)] : [false, false];
  if (!name || !pass) return null;
  const r = await auth(env, origin).api.createReviewSession({ headers, returnHeaders: true });
  return r.headers.getSetCookie();
}

/**
 * A session of its own for the Android app, for a person who just confirmed it in their browser
 * (worker/app-sign-in.ts). Signing out of one leaves the other signed in. Without a path it's never served
 * over HTTP: only the Worker can call it.
 */
const appSessions = {
  id: 'sage-app',
  endpoints: {
    createAppSession: createAuthEndpoint({ method: 'POST', metadata: { SERVER_ONLY: true, $Infer: { body: {} as { userId: string } } } }, async (ctx) => {
      const user = await ctx.context.internalAdapter.findUserById(ctx.body.userId);
      const session = user && await ctx.context.internalAdapter.createSession(user.id);
      if (session) await setSessionCookie(ctx, { session, user });
      return ctx.json({ signedIn: !!session });
    }),
    createReviewSession: createAuthEndpoint({ method: 'POST', metadata: { SERVER_ONLY: true } }, async (ctx) => {
      const db = ctx.context.internalAdapter;
      const find = async () => (await db.findUserByEmail(REVIEWER_EMAIL))?.user;
      const user = await find()
        ?? await db.createUser({ email: REVIEWER_EMAIL, name: 'Reviewer', emailVerified: false }, { method: 'sage-review' }).catch(find); // two reviewers at once
      if (!user) throw new Error('The reviewer account couldn’t be made');
      await setSessionCookie(ctx, { session: await db.createSession(user.id), user });
      return ctx.json({ signedIn: true });
    }),
  },
} satisfies BetterAuthPlugin;

function createAuth(env: Env, origin: string) {
  if (!hasAccounts(env)) throw new Error('Accounts aren’t configured: BETTER_AUTH_SECRET and DB are needed');
  return betterAuth({
    ...authSchemaOptions,
    appName: 'Sage',
    database: env.DB,
    baseURL: origin,
    basePath: AUTH_BASE_PATH,
    secret: env.BETTER_AUTH_SECRET,
    trustedOrigins: [origin],
    socialProviders: Object.fromEntries(enabled(env).map((m) => [m.id, {
      clientId: String(env[m.clientId]), clientSecret: String(env[m.clientSecret]),
      ...(m.id === 'github' && env.DEPLOYMENT === 'public' && env.PREVIOUS_PUBLIC_URL
        ? { redirectURI: env.PREVIOUS_PUBLIC_URL + AUTH_BASE_PATH + '/callback/github' } : {}),
    }])),
    // Check session revocation in D1 on each authenticated request.
    session: { cookieCache: { enabled: false } },
    advanced: { cookiePrefix: storageNamespace },
    plugins: [appSessions],
  });
}

/** the cookies that sign the Android app in as this person, or none if they no longer have an account */
export async function appSessionCookies(env: Env, origin: string, userId: string, headers: Headers): Promise<string[]> {
  const r = await auth(env, origin).api.createAppSession({ body: { userId }, headers, returnHeaders: true });
  return r.headers.getSetCookie();
}

const instances = new Map<string, ReturnType<typeof createAuth>>();

/** one Better Auth instance per origin (its callback URLs are absolute) */
export function auth(env: Env, origin: string) {
  let a = instances.get(origin);
  if (!a) instances.set(origin, (a = createAuth(env, origin)));
  return a;
}

/** who is signing in, from whichever front door they came through */
export interface Identity {
  /** 'account': a Better Auth session; 'access': Cloudflare Access */
  source: 'account' | 'access';
  /** Better Auth user id, or the Access subject */
  sub: string;
  email: string;
  /** only a verified email may link to an existing person or match an invitation */
  emailVerified: boolean;
  /**
   * Every verified email the login provider knows for this person (GitHub: all of them, not just the
   * primary). Asked for only on a first sign-in, to find a person who used another of their addresses.
   */
  verifiedEmails?: string[];
  name: string;
  image?: string | null;
  /** Access groups (empty for accounts) */
  groups: string[];
  /** Access: the identity provider behind it */
  idp?: string;
  /** Access Managed OAuth: the agent's OAuth client. Its token only stands for the person at /mcp. */
  agentClient?: string;
}

/**
 * Every sign-in this request carries: a Better Auth session, and a Cloudflare Access identity when the app sits
 * behind Access. Both at once is normal there; the directory decides which one leads (worker/directory.ts resolve).
 */
export async function requestIdentities(req: Request, env: Env, ctx: ExecutionContext): Promise<{ account: Identity | null; access: Identity | null }> {
  const [account, access] = await Promise.all([accountRequestIdentity(req, env), accessRequestIdentity(req, env, ctx)]);
  return { account, access };
}

/** the Better Auth session on this request, if any */
const sessionCookie = new RegExp(String.raw`(?:^|;\s*)(?:__Secure-)?${storageNamespace}\.session_token=`);

export async function accountRequestIdentity(req: Request, env: Env): Promise<Identity | null> {
  if (!hasAccounts(env) || !sessionCookie.test(req.headers.get('cookie') ?? '')) return null;
  const s = await auth(env, new URL(req.url).origin).api.getSession({ headers: req.headers });
  if (s?.user.email === REVIEWER_EMAIL && !hasReviewLogin(env)) return null; // turned off, and with it every session it gave
  return s && { source: 'account', sub: s.user.id, email: s.user.email.toLowerCase(), emailVerified: !!s.user.emailVerified, name: s.user.name || s.user.email.split('@')[0], image: s.user.image, groups: [] };
}

/** the person Cloudflare Access verified for this request, if the app sits behind Access */
export async function accessRequestIdentity(req: Request, env: Env, ctx: ExecutionContext): Promise<Identity | null> {
  const a = await accessIdentity(req, env, ctx);
  return a && { source: 'access', sub: a.sub, email: a.email, emailVerified: true, name: a.name, groups: a.groups, idp: a.idp, agentClient: a.agentClient };
}

/** the login methods linked to a Better Auth user, e.g. ['github'] */
export async function linkedMethods(env: Env, req: Request): Promise<string[]> {
  const accounts = await auth(env, new URL(req.url).origin).api.listUserAccounts({ headers: req.headers });
  return accounts.map((a) => a.providerId);
}

/**
 * All verified emails of a Better Auth user's GitHub login, from GitHub itself (Better Auth keeps only
 * the primary one). Other providers report a single address, so they add nothing here.
 */
export async function providerVerifiedEmails(env: Env, userId: string): Promise<string[]> {
  if (!env.DB) return [];
  const row = await env.DB.prepare("SELECT accessToken FROM account WHERE userId = ? AND providerId = 'github' AND accessToken IS NOT NULL ORDER BY updatedAt DESC LIMIT 1").bind(userId).first<{ accessToken: string }>();
  if (!row) return [];
  try {
    const r = await fetch('https://api.github.com/user/emails', { headers: { Authorization: `Bearer ${row.accessToken}`, Accept: 'application/vnd.github+json', 'User-Agent': 'Sage' } });
    if (!r.ok) return [];
    const emails = (await r.json()) as { email: string; verified: boolean }[];
    return emails.filter((e) => e.verified).map((e) => e.email.toLowerCase());
  } catch {
    return [];
  }
}
