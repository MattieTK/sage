import { storageNamespace, isPersonalToken } from '../shared/identity';
// Worker entry: OAuth 2.1 provider wrapping a remote MCP endpoint, the app's JSON API,
// WebSocket sync routing to WorkspaceDOs, a token-authenticated REST API for the CLI, and files.
import { OAuthProvider, AuthorizationError, CimdFetchError, getOAuthApi, type OAuthProviderOptions } from '@cloudflare/workers-oauth-provider';
import type { Env } from './env';
import { deploymentEnv, githubCallbackRelay } from './deployment';
import type { ToolRun } from './workspace-do';
import type { ShareAction } from '../shared/agent-sharing';
import { handleMcp, agentActor, splitIntent, type McpProps } from './mcp';
import { rememberSetting, track } from './analytics';
import { appEvent, knownClient } from '../shared/analytics';
import { connectedCall, type GrantChange } from '../shared/connections';
import { toolByName } from '../shared/tools';
import { baseType, fileHeaders, formatBytes, isFileId, MAX_FILE_BYTES, storedName } from '../shared/files';
import type { UploadOutcome } from './file-quota';
import { allowsFileRequest, fileStore, filesApi } from './files';
import { agentChat } from './agent';
import { backgroundModelProblem, type AgentSetup } from '../shared/agents';

const SETUP_MESSAGES: Record<Extract<AgentSetup, { ready: false }>['reason'], string> = {
  not_synced: 'This agent hasn’t reached the server yet. It will be ready as soon as this device syncs.',
  deleted: 'This agent is in the trash. Restore it to run it.',
  not_agent: 'This page is no longer in the Agents collection.',
  error: 'This agent couldn’t be set up.',
};
import { appPage, appProblemPage, authorizePage, reviewPage, signInPage, esc } from './pages';
import { APP_PROTOCOL, APP_REDIRECT, isAppSecret } from './app-sign-in';
import { diagPage } from './diag';
import { ACCESS_LOGOUT_PATH, accessCookie, accessToken } from './access';
import { accessRequestIdentity, appSessionCookies, auth, AUTH_BASE_PATH, hasAccounts, hasReviewLogin, linkedMethods, loginMethods, providerVerifiedEmails, requestIdentities, reviewSessionCookies, type Identity } from './auth';
import { instanceAdmin, instanceFeatures, modelProviders } from './instance';
import { MB, type InstancePolicy } from '../shared/instance';
import { ruleInput, type LinkOffer, type LoginInfo, type User } from './directory';
import type { Member, SeedSet } from '../shared/types';
import { colorFor } from '../shared/protocol';
import { validImport } from '../shared/ops';
import { canWrite, effectiveScope } from './permissions';
import { sameName } from '../shared/confirm';
import { directory, workspace, backgroundAgent } from './objects';
import skillsIndex from '../skills/skills.md?raw';
import sageSkill from '../skills/sage/SKILL.md?raw';
import createToolSkill from '../skills/sage-create-tool/SKILL.md?raw';

export { DirectoryDO } from './directory';
export { WorkspaceDO } from './workspace-do';
export { BackgroundAgentDO } from './background-agent';

/** Serve the skill index and guides with this installation's address. */
const SKILL_FILES: Record<string, string> = {
  '/v1/skills.md': skillsIndex,
  '/v1/skills/sage/SKILL.md': sageSkill,
  '/v1/skills/sage-create-tool/SKILL.md': createToolSkill,
  [`/v1/skills/${storageNamespace}/SKILL.md`]: sageSkill, // existing installers
};

const json = (data: unknown, init: ResponseInit = {}) => Response.json(data, { headers: { 'Cache-Control': 'private, no-store' }, ...init });
const err = (message: string, status = 400) => json({ error: message }, { status });


/** a sign-in that can't become a Sage person (e.g. an unverified email someone else already uses) */
class SignInRefused extends Error {}
class AccessChanged extends Error {}

/** who is signed in, how, and what else could be linked to them */
type SignedIn = User & {
  /** the sign-in this request is served as */
  identity: Identity;
  /** the request's other sign-in, when it carries two (an account session behind Access) and it isn't this person's yet */
  other: Identity | null;
  offer: LinkOffer | null;
  /** an Access identity came with this request (the app sits behind Access) */
  behindAccess: boolean;
};

/**
 * The person making this request: signed in with an account, through Cloudflare Access when the app sits
 * behind it, or both. The directory turns that into a person (found by the sign-in, created on first visit),
 * applies the Access rules that admit them to workspaces, and makes sure they have somewhere to work. A person can
 * have several sign-ins (Settings → Account); a second one on the same request is offered for linking.
 */
async function identify(req: Request, env: Env, ctx: ExecutionContext, only?: 'access'): Promise<SignedIn | null> {
  const { account, access } = only === 'access' ? { account: null, access: await accessRequestIdentity(req, env, ctx) } : await requestIdentities(req, env, ctx);
  // an agent's Access token (Managed OAuth) is for /mcp, where its workspace and access level apply; it never
  // stands in for the person in the app, its API, files or the consent screen
  if (access?.agentClient && only !== 'access') throw new SignInRefused('This is an agent’s Cloudflare Access token: it only works at /mcp.');
  const id = account ?? access;
  if (!id) return null;
  const other = account && access ? access : null;
  let r = await directory().resolve(id, other);
  // first sign-in with an account: let the directory find them under any address their login verified
  if ('needsEmails' in r) r = await directory().resolve({ ...id, verifiedEmails: [id.email, ...(await providerVerifiedEmails(env, id.sub))] }, other);
  if ('needsEmails' in r) throw new Error('unreachable: resolve asked for emails twice');
  if ('deleted' in r) return null;
  if ('error' in r) throw new SignInRefused(r.error);
  const { user, personal, used, offer, created } = r;
  if (created) ctx.waitUntil(track(env, user.id, { event: 'account.created', name: used.source, auth: used.source === 'access' ? 'access' : 'session' }, req));
  if (personal) {
    // the first request after sign-in creates the workspace; if the browser cancels that request (a stale
    // sync socket, a navigation), its setup must still finish
    const setup = workspace(personal.id).init({ id: personal.id, name: personal.name, owner: toMember({ ...user, role: 'owner' }), seed: 'tutorial' });
    ctx.waitUntil(setup);
    await setup;
  }
  return { ...user, identity: used, other: offer ? (used.source === 'account' ? access : account) : null, offer, behindAccess: !!access };
}

/** bearer API token (CLI / scripts / MCP) */
async function tokenAuth(req: Request, env: Env) {
  const h = req.headers.get('Authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  if (!m || !isPersonalToken(m[1])) return null;
  return directory().verifyToken(m[1]);
}

function toMember(u: User & { role?: string }): Member {
  return { id: u.id, name: u.name, handle: u.handle, email: u.email, role: (u.role ?? 'member') as Member['role'], color: colorFor(u.id) };
}

async function syncMembers(env: Env, wsId: string) {
  const members = await directory().members(wsId);
  const stub = workspace(wsId);
  const current = (await stub.info()).members.filter((m) => m.isAgent);
  await stub.setMembers([...members.map(toMember), ...current]);
}

/** the person's sign-ins as Settings shows them: accounts with their login providers, the one in use marked */
async function describeLogins(env: Env, logins: LoginInfo[], current: Identity) {
  const subs = logins.filter((l) => l.source === 'account').map((l) => l.sub);
  const providers = new Map<string, string[]>();
  if (subs.length && env.DB) {
    const rows = await env.DB.prepare(`SELECT userId, providerId FROM account WHERE userId IN (${subs.map(() => '?').join(',')})`).bind(...subs).all<{ userId: string; providerId: string }>();
    for (const r of rows.results) providers.set(r.userId, [...(providers.get(r.userId) ?? []), r.providerId]);
  }
  return logins.map(({ sub, ...l }) => ({
    ...l,
    providers: l.source === 'account' ? (providers.get(sub) ?? []) : [],
    current: l.source === current.source && sub === current.sub,
  }));
}

// The two device endpoints are public even on Access installations. Bound requests
// before parsing JSON and never accept browser form submissions for them.
async function cliInput(req: Request): Promise<Record<string, unknown> | null> {
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json' || !req.body) return null;
  const reader = req.body.getReader();
  const data = new Uint8Array(2048);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > data.length) {
        await reader.cancel();
        return null;
      }
      data.set(value, length);
      length += value.byteLength;
    }
    const parsed = JSON.parse(new TextDecoder().decode(data.subarray(0, length)));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

const cliLimited = (retryAfter: number) => json({ error: 'Too many pairing requests. Wait before trying again.' }, {
  status: 429, headers: { 'Cache-Control': 'private, no-store', 'Retry-After': String(retryAfter) },
});

// ---------------- app API ----------------

async function api(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const path = url.pathname.replace(/^\/api/, '');
  const method = req.method;
  const dir = directory();
  const body = async <T = Record<string, unknown>>() => (await req.json().catch(() => ({}))) as T;

  // ---- accounts: Better Auth's own endpoints (sign-in, callbacks, sessions, sign-out) ----
  if (url.pathname.startsWith(AUTH_BASE_PATH + '/')) {
    if (!hasAccounts(env)) return json({ error: 'Accounts aren’t configured on this server.', code: 'auth_unconfigured' }, { status: 503 });
    return githubCallbackRelay(req, url, env) ?? auth(env, url.origin).handler(req);
  }
  // how people can sign in here, and where (shown before anyone is signed in)
  if (path === '/login-methods' && method === 'GET') return json({ methods: hasAccounts(env) ? loginMethods(env) : [], publicUrl: env.DEPLOYMENT === 'public' ? url.origin : env.PUBLIC_URL ?? null, ...(hasReviewLogin(env) ? { review: true } : {}) });

  // ---- agent skills: public, because /api/v1 is the one path Cloudflare Access lets through ----
  const skill = method === 'GET' && SKILL_FILES[path];
  if (skill) {
    const origin = url.origin;
    return new Response(skill.replaceAll('https://sage.tk.gg', origin), { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'public, max-age=300' } });
  }

  if (path === '/v1/cli/start' || path === '/v1/cli/poll') {
    if (method !== 'POST') return err('Use POST.', 405);
    if (req.headers.has('origin') && req.headers.get('origin') !== url.origin) return err('Unexpected request origin', 403);
    const input = await cliInput(req);
    if (!input) return err('Expected a small JSON object.');
    if (path === '/v1/cli/start') {
      const result = await dir.startCli(url.origin, req.headers.get('CF-Connecting-IP') ?? 'local');
      return 'retryAfter' in result ? cliLimited(result.retryAfter) : json(result);
    }
    if (typeof input.deviceCode !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(input.deviceCode)) return err('Invalid device code.');
    const result = await dir.pollCli(url.origin, input.deviceCode);
    return 'retryAfter' in result ? cliLimited(result.retryAfter) : json(result);
  }

  // ---- the Android app: what this server is, and the end of its sign-in (worker/app-sign-in.ts) ----
  // (under /api/v1 for the same reason: the app isn't signed in to Access yet when it asks)
  if (path === '/v1/app' && method === 'GET')
    return json({ app: 'sage', protocol: APP_PROTOCOL, origin: env.DEPLOYMENT === 'public' ? env.PUBLIC_URL ?? url.origin : url.origin, signIn: env.DEPLOYMENT === 'private' ? 'access' : 'account' });
  if (path === '/v1/app/session') {
    if (method !== 'POST') return err('Use POST.', 405);
    if (req.headers.has('origin')) return err('Unexpected request origin', 403); // no web page has a reason to
    const input = await cliInput(req);
    if (!isAppSecret(input?.code) || !isAppSecret(input.verifier)) return err('Expected a code and its verifier.');
    const grant = await dir.finishApp(url.origin, input.code, input.verifier);
    if (!grant) return err('This sign-in has expired. Start again from the app.', 410);
    const cookies = grant.account && hasAccounts(env) ? await appSessionCookies(env, url.origin, grant.account, req.headers) : [];
    if (grant.access) cookies.push(accessCookie(grant.access));
    return json({ cookies });
  }

  // ---- token-authenticated REST API (CLI, scripts, agents without MCP) ----
  if (path.startsWith('/v1/')) {
    const auth = await tokenAuth(req, env);
    if (!auth) return err('Missing or invalid API token (Authorization: Bearer sage_…)', 401);
    if (path === '/v1/cli/revoke' && method === 'POST') {
      await dir.revokeToken(auth.user.id, auth.tokenId);
      return json({ ok: true });
    }
    const stub = workspace(auth.workspaceId);
    const actor = agentActor({ userId: auth.user.id, userName: auth.user.name, workspaceId: auth.workspaceId, scope: auth.scope, clientName: auth.tokenName });
    const sub = path.slice(3);
    // Private deployments reserve /mcp for Access Managed OAuth. A Sage CLI token
    // can follow the same event stream through the token-only API.
    if (sub === '/events/poll' && method === 'POST') {
      const input = await body<{ agentId?: string; cursor?: string | null }>();
      if (typeof input?.agentId !== 'string' || !input.agentId || (input.cursor != null && typeof input.cursor !== 'string'))
        return err('Supply an agentId and an optional cursor.');
      if (!(await tokenAuth(req, env))) return err('API token revoked', 401);
      const result = await stub.pollEvents({ agentId: input.agentId, cursor: input.cursor, maxEvents: 1 });
      return result ? json(result) : err('Check the MCP event agent and reconnect with a fresh cursor.', 409);
    }
    if (sub === '/tools' && method === 'GET') return json(await stub.listTools(auth.scope !== 'write'));
    const tm = /^\/tools\/([a-z_]+)$/.exec(sub);
    if (tm && method === 'POST') {
      // the REST API takes the same optional intent as MCP tools; it's recorded, not passed to the tool
      const { args, intent } = splitIntent(await body());
      if (!(await tokenAuth(req, env))) return err('API token revoked', 401);
      const started = Date.now();
      const r = (await stub.runTool(tm[1], args, actor, auth.scope !== 'write')) as unknown as ToolRun;
      ctx.waitUntil(
        track(env, auth.user.id, {
          event: 'api.tool',
          name: toolByName.has(tm[1]) ? tm[1] : 'unknown',
          outcome: r.ok ? 'ok' : 'error',
          client: knownClient(req.headers.get('User-Agent') ?? '') ?? 'API',
          intent,
          auth: 'token',
          scope: auth.scope,
          durationMs: Date.now() - started,
        }, req),
      );
      return r.ok ? json(r.result ?? null) : err(r.error ?? "error");
    }
    if (sub === '/capture' && method === 'POST') {
      if (auth.scope !== 'write') return err('This token has read-only access.', 403);
      const b = await body<{ text?: string; title?: string; url?: string; target?: string; timestamp?: boolean }>();
      try {
        if ((await tokenAuth(req, env))?.scope !== 'write') return err('Write access revoked', 403);
        const res = await stub.capture(b, actor);
        return json({ ok: true, ...res });
      } catch (e) {
        return err((e as Error).message, 400);
      }
    }
    if (sub === '/export' && method === 'GET') return json({ workspace: await stub.info(), states: await stub.exportStates() });
    if (sub === '/whoami') {
      const record = await dir.workspaceRecord(auth.workspaceId);
      if (!record) return err('Workspace unavailable.', 404);
      return json({ user: auth.user, workspaceId: auth.workspaceId, workspaceName: record.name, scope: auth.scope, tokenId: auth.tokenId, actor });
    }
    return err('Not found', 404);
  }

  // ---- everything else: people, signed in ----
  let signedIn: Awaited<ReturnType<typeof identify>>;
  try {
    signedIn = await identify(req, env, ctx);
  } catch (e) {
    if (e instanceof SignInRefused) return json({ error: e.message, code: 'signin_refused' }, { status: 403 });
    throw e;
  }
  if (!signedIn) return json({ error: 'Sign in to continue.', code: 'signin_required' }, { status: 401 });
  const { identity, other, offer, behindAccess, ...user } = signedIn;

  // Consent stays behind ordinary Sage sign-in and, on private sites, Access.
  if (path === '/cli') {
    if (method === 'GET') return json({ user: { id: user.id, email: user.email }, workspaces: await dir.workspaces(user.id) });
    if (method !== 'POST') return err('Method not allowed', 405);
    if (req.headers.get('origin') !== url.origin || req.headers.get('X-Sage-User') !== user.id)
      return err('Check the signed-in account and reload Sage.', 403);
    const input = await cliInput(req);
    if (typeof input?.userCode !== 'string' || !/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/.test(input.userCode))
      return err('Enter the code shown in your terminal.');
    const { userCode, decision, workspaceId, scope } = input;
    const choice = decision === 'deny' ? { userCode, decision } as const
      : decision === 'approve' && typeof workspaceId === 'string' && (scope === 'read' || scope === 'write')
        ? { userCode, decision, workspaceId, scope } as const : null;
    if (!choice) return err('Choose a workspace and permissions.');
    const problem = decision === 'approve' && await dir.tokenProblem(user.id);
    if (problem) return err(problem, 409);
    const result = await dir.decideCli(url.origin, user.id, choice);
    if ('retryAfter' in result) return cliLimited(result.retryAfter);
    if (result.status === 'forbidden') return err('Check your access to this workspace and reload Sage.', 403);
    if (result.status !== 'ok') return err('This code is invalid, expired or already used. Run sage connect again.', 410);
    return json({ ok: true });
  }

  if (path === '/instance') {
    if (!instanceAdmin(env, user.id, identity) || req.headers.get('X-Sage-User') !== user.id) return err('Instance administrator required.', 403);
    if (method === 'GET') return json({ ...instanceFeatures(env), ...await dir.instancePolicy() });
    if (method !== 'PUT') return err('Method not allowed', 405);
    if (req.headers.get('Origin') !== url.origin || req.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
      return err('Use Settings → Instance.', 403);
    const data = await body<InstancePolicy>();
    const updated = await dir.updateInstancePolicy(user.id, data?.revision, data?.limits, identity);
    if (updated.error) return err(updated.error, updated.status);
    return json({ ...instanceFeatures(env), ...updated });
  }

  if ((path === '/me/connections' || /^\/workspaces\/[\w-]+\/(?:subscriptions|connection-grants|connected-tools)(?:\/|$)/.test(path)) &&
      req.headers.get('X-Sage-User') !== user.id) return err('Your signed-in account changed. Reload Sage.', 403);

  if (path === '/me' && method === 'GET') {
    // A stale private tab at this origin must never see a different account and erase
    // the old offline copy. New clients use a separate session key here.
    if (env.DEPLOYMENT === 'public' && url.hostname === 'sage.tk.gg' && !req.headers.has('X-Sage-Client'))
      return err('Reload Sage to continue.', 409);
    const shared = { behindAccess, link: offer };
    const via =
      identity.source === 'access'
        ? { source: 'access' as const, methods: [], email: identity.email, image: null, groups: identity.groups, idp: identity.idp ?? null, logout: ACCESS_LOGOUT_PATH, ...shared }
        : { source: 'account' as const, methods: await linkedMethods(env, req), email: identity.email, image: identity.image ?? null, groups: [], idp: null, logout: behindAccess ? ACCESS_LOGOUT_PATH : null, ...shared };
    const workspaces = await dir.workspaces(user.id);
    // Start migration even for unopened workspaces. Bound fan-out for accounts with many
    // memberships. One unavailable workspace must not lock someone out of all their others.
    if (env.DEPLOYMENT) {
      for (let i = 0; i < workspaces.length; i += 6) {
        await Promise.all(workspaces.slice(i, i + 6).map(async w => {
          const encryption = await workspace(w.id).encryptionStatus().catch(() => 'unavailable');
          if (encryption === 'unavailable') console.error('Workspace encryption unavailable');
          Object.assign(w, { encryption });
        }));
      }
    }
    return json({ user, workspaces, auth: via, instance: { admin: instanceAdmin(env, user.id, identity), providers: modelProviders(env) } });
  }
  if (path.startsWith('/me/connections')) {
    if (path === '/me/connections' && method === 'GET') return json(await dir.listConnections(user.id));
    if (path === '/me/connections/callback' && method === 'GET') {
      const result = await dir.changeConnection(user.id, { kind: 'callback', origin: url.origin,
        state: url.searchParams.get('state') ?? '', iss: url.searchParams.get('iss') ?? undefined, code: url.searchParams.get('code') ?? '' });
      return new Response(null, { status: 303, headers: {
        Location: '/settings/connections' + ('error' in result ? '?connection=failed' : ''),
        'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
      } });
    }
    if (path !== '/me/connections' || method !== 'POST' || req.headers.get('Content-Type')?.split(';')[0] !== 'application/json' ||
        (req.headers.has('Origin') && req.headers.get('Origin') !== url.origin)) return err('Use Settings → Connections.', 403);
    const data = await body();
    if (!data || typeof data.kind !== 'string' || !['start','add','delete','refresh'].includes(data.kind)) return err('Unknown connection action.');
    const result = await dir.changeConnection(user.id, data.kind === 'start' ? { kind: 'start', origin: url.origin, service: data.service === 'linear' || data.service === 'notion' ? data.service : 'github' }
      : data.kind === 'add' ? { kind: 'add', name: data.name, url: data.url, token: data.token }
      : { kind: data.kind === 'refresh' ? 'refresh' : 'delete', id: String(data.id) });
    return 'error' in result ? err(result.error) : json(result);
  }
  if (path === '/me/file-quota' && method === 'GET') {
    const [quota, policy] = await Promise.all([dir.fileQuota(user.id), dir.instancePolicy()]);
    return quota ? json({ ...quota, uploadBytes: policy.limits.uploadMB * MB }) : err('File storage is being updated. Try again shortly.', 503);
  }
  if (path === '/me/ai-quota' && method === 'GET') return json(await dir.aiQuota(user.id));
  // ---- the ways this person signs in: list, link the request's other sign-in, remove one ----
  if (path === '/me/logins' && method === 'GET') return json(await describeLogins(env, await dir.logins(user.id), identity));
  if (path === '/me/logins' && method === 'POST') {
    if (!other) return err('There’s no other sign-in on this request to link. Sign in the other way in this browser first.');
    const b = await body<{ merge?: boolean }>();
    const r = await dir.link(user.id, other, b.merge === true);
    if ('taken' in r) return json({ error: 'That sign-in already has its own Sage account.', code: 'login_taken', takenBy: r.taken }, { status: 409 });
    if ('error' in r) return err(r.error);
    // the merged person's workspaces now list this person instead
    for (const wsId of r.changed) await syncMembers(env, wsId);
    return json({ ok: true, merged: r.changed.length });
  }
  const lm = /^\/me\/logins\/([\w-]+)$/.exec(path);
  if (lm && method === 'DELETE') {
    const r = await dir.unlink(user.id, lm[1], identity);
    return 'error' in r ? err(r.error) : json({ ok: true });
  }
  if (path === '/me' && method === 'PATCH') {
    const b = await body<{ name: string }>();
    const u = await dir.updateProfile(user.id, String(b.name ?? user.name).slice(0, 80));
    for (const w of await dir.workspaces(user.id)) await syncMembers(env, w.id);
    return json({ user: u });
  }
  // ---- invitations to other people's workspaces: nothing is shared either way until they're accepted ----
  if (path === '/me/invitations' && method === 'GET') return json(await dir.invitations(user.id));
  const im = /^\/me\/invitations\/([\w-]+)$/.exec(path);
  if (im && (method === 'POST' || method === 'DELETE')) {
    const gone = () => json({ error: 'This invitation is no longer open. Ask for a new one.', code: 'invitation_gone' }, { status: 404 });
    if (method === 'DELETE') return (await dir.declineInvitation(user.id, im[1])) ? json({ ok: true }) : gone();
    const joined = await dir.acceptInvitation(user.id, im[1]);
    if (!joined) return gone();
    await syncMembers(env, joined.id);
    return json(joined);
  }
  // whether this person shares anonymous usage analytics: for the app and every agent acting for them
  if (path === '/me/analytics' && method === 'GET') return json({ on: await dir.analyticsOn(user.id) });
  if (path === '/me/analytics' && method === 'PUT') {
    const on = (await body<{ on?: unknown }>()).on !== false;
    rememberSetting(user.id, await dir.setAnalytics(user.id, on));
    return json({ on });
  }
  // deleting the account, or resetting it (deleted, then made again on the next request: same login, a fresh start)
  if (path === '/me/footprint' && method === 'GET') return json(await dir.footprint(user.id));
  if (path === '/me' && method === 'DELETE') {
    const b = await body<{ confirm?: string; reset?: boolean }>();
    // the second confirmation, checked here too: a stray request can't delete anyone
    if (!sameName(String(b.confirm ?? '').trim().replace(/^@/, ''), user.handle)) return err('Type your handle to confirm.');
    const reset = b.reset === true;
    if (!reset && identity.source === 'access') return err('Cloudflare Access decides who can sign in here, so this account can only be reset.');
    ctx.waitUntil(track(env, user.id, { event: reset ? 'account.reset' : 'account.deleted' }, req));
    const gone = await dir.deleteUser(user.id, !reset);
    const cleanup = Promise.all([
      ...gone.owned.map((w) => workspace(w.id).destroy()),
      ...gone.joined.map((w) => workspace(w.id).removeMember(user.id)),
      revokeGrants(env, url.origin, user.id),
    ]);
    // the browser may leave as soon as it hears back: the cleanup must finish anyway
    ctx.waitUntil(cleanup.catch((e) => console.error('account cleanup failed', user.id, e)));
    await cleanup;
    // its logins go too, with their sessions and linked accounts: signing in again makes a new account
    if (!reset && hasAccounts(env))
      await env.DB.batch(
        gone.accountLogins.flatMap((sub) => [
          env.DB.prepare('DELETE FROM session WHERE userId = ?').bind(sub),
          env.DB.prepare('DELETE FROM account WHERE userId = ?').bind(sub),
          env.DB.prepare('DELETE FROM "user" WHERE id = ?').bind(sub),
        ]),
      );
    return json({ ok: true });
  }
  if (path === '/workspaces' && method === 'POST') {
    // seed: 'tutorial' or 'sample' (true means the tutorial, as before); nothing when uploading a local workspace
    const b = await body<{ name: string; seed?: boolean | SeedSet; id?: string }>();
    // Workspace ids also address replicas and agent history. A client must never
    // reclaim a deleted id while cleanup or old grants may still exist.
    const w = await dir.newWorkspace(user.id, String(b.name || 'Workspace').slice(0, 80));
    if (!w) return json({ error: `You’ve reached this server’s limit for owned workspaces. Delete one you don’t need to make room.`, code: 'workspace_limit' }, { status: 403 });
    const seed = b.seed === 'sample' ? 'sample' : b.seed ? 'tutorial' : false;
    ctx.waitUntil(track(env, user.id, { event: 'workspace.created', name: b.id ? 'upload' : seed || 'empty' }, req));
    // if the browser gives up on this request, the setup still finishes (sync would otherwise only repair it with the tutorial)
    const setup = workspace(w.id).init({ id: w.id, name: w.name, owner: toMember({ ...user, role: 'owner' }), seed });
    ctx.waitUntil(setup);
    await setup;
    return json(w);
  }
  if (path === '/tokens' && method === 'GET') return json(await dir.listTokens(user.id));
  if (path === '/tokens' && method === 'POST') {
    const b = await body<{ name: string; workspaceId: string; scope: 'read' | 'write' }>();
    if (!(await dir.role(user.id, b.workspaceId))) return err('No access to that workspace', 403);
    const problem = await dir.tokenProblem(user.id);
    if (problem) return err(problem, 409);
    return json(await dir.createToken(user.id, b.workspaceId, String(b.name || 'API token').slice(0, 60), b.scope === 'write' ? 'write' : 'read'));
  }
  const tdel = /^\/tokens\/([\w-]+)$/.exec(path);
  if (tdel && method === 'DELETE') {
    await dir.revokeToken(user.id, tdel[1]);
    return json({ ok: true });
  }

  const wm = /^\/workspaces\/([\w-]+)(\/.*)?$/.exec(path);
  if (wm) {
    const wsId = wm[1];
    const rest = wm[2] ?? '';
    const role = await dir.role(user.id, wsId);
    if (!role) return err('No access to this workspace', 403);
    const stub = workspace(wsId);
    const isAdmin = role === 'owner' || role === 'admin';
    // A body may arrive slowly. Do not carry a pre-upload role through a demotion.
    const body = async <T>() => {
      const data = await req.json().catch(() => ({}));
      if (role !== await dir.role(user.id, wsId)) throw new AccessChanged();
      return data as T;
    };

    const team = /^\/team-agents\/([\w-]+)$/.exec(rest);
    if (team) {
      if (req.headers.get('X-Sage-User') !== user.id) return err('Your signed-in account changed. Reload Sage.', 403);
      if (method !== 'GET' && method !== 'POST') return err('Method not allowed', 405);
      if (method === 'POST' && (!canWrite(role) || req.headers.get('Origin') !== url.origin ||
          req.headers.get('Content-Type')?.split(';')[0] !== 'application/json')) return err('Use workspace agent controls.', 403);
      const change = method === 'POST' ? await body<import('../shared/team-agent').TeamChange>() : undefined;
      try {
        const view = await stub.teamAgent(user.id, team[1], change);
        return view ? json(view) : err('Workspace job unavailable.', 404);
      } catch { return err('Check your permissions, schedule and model, then reload the workspace job.', 409); }
    }

    const sharing = /^\/agent-shares(?:\/([\w-]+))?$/.exec(rest);
    if (sharing) {
      if (req.headers.get('X-Sage-User') !== user.id) return err('Your signed-in account changed. Reload Sage.', 403);
      if (method === 'GET') {
        if (!sharing[1]) return json(await stub.agentShares(user.id));
        const share = await stub.agentShare(user.id, sharing[1]);
        return share ? json(share) : err('Shared agent unavailable.', 404);
      }
      if (method !== 'POST' || sharing[1]) return err('Method not allowed', 405);
      if (!canWrite(role) || req.headers.get('Origin') !== url.origin || req.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
        return err('Manage shared agents in Sage with workspace write access.', 403);
      const result = await stub.changeAgentShare(user.id, await body<ShareAction>());
      return 'error' in result ? err(result.error, result.status) : json(result);
    }

    if (rest === '/connection-grants' || rest === '/connected-tools') {
      if (!canWrite(role)) return err('You need workspace write access for personal tools.', 403);
      const target = url.searchParams.get('target') ?? '';
      try {
        if (rest === '/connection-grants' && method === 'GET') return json(await stub.connectionGrants(user.id, target));
        if (req.headers.get('Content-Type')?.split(';')[0] !== 'application/json' ||
            (req.headers.has('Origin') && req.headers.get('Origin') !== url.origin)) return err('Manage tools inside Sage.', 403);
        const data = await body<Record<string, unknown>>();
        if (rest === '/connection-grants' && method === 'PUT')
          return json(await stub.connectionGrants(user.id, target, (data ?? {}) as unknown as GrantChange));
        if (rest === '/connected-tools' && method === 'POST') {
          const call = data?.tool === undefined ? undefined : connectedCall({ ...data, arguments_json: JSON.stringify(data.args) });
          return json(await stub.chatTools(user.id, call, typeof data?.version === 'string' ? data.version : undefined));
        }
        return err('Method not allowed', 405);
      } catch (e) {
        if (e instanceof AccessChanged) throw e;
        return err((e as Error).message);
      }
    }

    if (rest === '/web-access' || rest === '/web-fetch') {
      const target = url.searchParams.get('target') ?? '';
      const editable = role === 'owner';
      const settings = (hosts: string[]) => json({ hosts, editable, githubOnly: !env.DEPLOYMENT });
      try {
        if (rest === '/web-access' && method === 'GET') return settings(await stub.webAccess(target));
        const origin = req.headers.get('Origin');
        if ((origin && origin !== url.origin) || req.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
          return err('Manage web access in Sage.', 403);
        if (rest === '/web-access' && method === 'PUT') {
          if (!editable) return err('Only the workspace owner can grant web access.', 403);
          const data = await body<{ hosts: unknown }>();
          return settings(await stub.webAccess(target, { hosts: data?.hosts }));
        }
        if (rest === '/web-fetch' && method === 'POST') {
          const data = await body<Record<string, unknown>>();
          return json(await stub.chatWebFetch(data ?? {}));
        }
        return err('Method not allowed', 405);
      } catch (e) {
        if (e instanceof AccessChanged) throw e;
        return err((e as Error).message);
      }
    }

    if (behindAccess && rest === '/access-attempts' && method === 'GET') return json(await dir.pendingAccess(user.id, wsId));
    if (rest === '/access-clients' && behindAccess) {
      if (method === 'GET') return json((await dir.accessClients(user.id)).filter(c => c.workspaceId === wsId));
      if (method === 'POST' || method === 'DELETE') {
        const origin = req.headers.get('Origin');
        if ((origin && origin !== url.origin) || req.headers.get('Content-Type')?.split(';')[0] !== 'application/json')
          return err('Manage connections in Sage Settings.', 403);
        const b = await body<{ words?: string; scope?: string; client?: string }>();
        if (method === 'DELETE') {
          if (typeof b?.client !== 'string') return err('Choose a connection.');
          await dir.revokeAccessClient(user.id, b.client, wsId);
          return json({ ok: true });
        }
        if (typeof b?.words !== 'string' || (b.scope !== 'read' && b.scope !== 'write')) return err('Choose a pending connection and access level.');
        return await dir.verifyAccess(user.id, b.words, wsId, b.scope)
          ? json({ ok: true }) : err('This request is no longer available or your permissions changed. Reconnect to try again.', 403);
      }
    }
    if (rest === '/sync') {
      if (req.headers.get('Upgrade') !== 'websocket') return err('Expected websocket', 426);
      // finish the setup of a workspace whose creating request was cut short (no-op once it's set up)
      const rec = await dir.workspaceRecord(wsId);
      const owner = rec && (rec.owner === user.id ? user : (await dir.members(wsId)).find((m) => m.id === rec.owner));
      if (rec && owner) await stub.init({ id: wsId, name: rec.name, owner: toMember({ ...owner, role: 'owner' }), seed: 'tutorial' });
      await stub.upsertMember(toMember({ ...user, role }));
      const h = new Headers(req.headers);
      h.set('X-User-Id', user.id);
      return stub.fetch(new Request(req.url, { headers: h }));
    }
    if (rest === '' && method === 'DELETE') {
      if (role !== 'owner') return err('Only the owner can delete this workspace.', 403);
      // the second confirmation, checked here too: the workspace's name, typed
      const b = await body<{ confirm?: string }>();
      const rec = await dir.workspaceRecord(wsId);
      if (!rec || !sameName(String(b.confirm ?? ''), rec.name)) return err('Type the workspace’s name to confirm.');
      const members = await dir.deleteWorkspace(wsId);
      ctx.waitUntil(track(env, user.id, { event: 'workspace.deleted' }, req));
      const cleanup = Promise.all([stub.destroy(), ...members.map((m) => revokeGrants(env, url.origin, m, wsId))]);
      ctx.waitUntil(cleanup.catch((e) => console.error('workspace cleanup failed', wsId, e)));
      await cleanup;
      return json({ ok: true });
    }
    if (rest === '' && method === 'PATCH') {
      if (!isAdmin) return err('Admins only', 403);
      const b = await body<{ name: string }>();
      await dir.renameWorkspace(wsId, String(b.name).slice(0, 80));
      await stub.rename(String(b.name).slice(0, 80));
      return json({ ok: true });
    }
    // Private API. The signed-in user chooses their own page, never a principal or
    // runtime. An archive can only be addressed through this user's index.
    const sm = /^\/subscriptions(?:\/([\w-]+)(\/run|\/stop|\/log)?)?$/.exec(rest);
    if (sm) {
      if (!canWrite(role)) return err('You need workspace write access for personal agents.', 403);
      const id = sm[1];
      if (!id && method === 'GET') return json(await stub.mySubscriptions(user.id));
      if (!id) return err('Choose an agent.');
      try {
        if (method === 'GET') {
          const archived = url.searchParams.get('archive');
          const route = archived
            ? (await stub.mySubscriptions(user.id)).find(row => row.instance === archived && row.agentId === id && !row.active)
            : await stub.agentRoute(id, user.id);
          if (!route) return archived || sm[2] ? err('No such personal agent.', 404) : json(null);
          const agent = backgroundAgent(route.instance);
          if (sm[2] === '/log') {
            const items = await agent.runLog(url.searchParams.get('run') ?? '');
            return items ? json(items) : err('Run unavailable.', 404);
          }
          if (sm[2]) return err('Method not allowed', 405);
          const status = await agent.status();
          return json({ ...status, ...route });
        }
        if (req.headers.get('Content-Type')?.split(';')[0] !== 'application/json' ||
            (req.headers.has('Origin') && req.headers.get('Origin') !== url.origin)) return err('Use your personal agent controls.', 403);
        const data = await body<{ version?: string; text?: string; chatRequestId?: string }>();
        const route = await stub.agentRoute(id, user.id);
        if (!route || route.version !== data?.version) return err('This personal agent changed. Reload the page and try again.', 409);
        if (!sm[2] && method === 'DELETE') {
          await stub.unsubscribe(user.id, id, route.version);
          return json({ ok: true });
        }
        const agent = backgroundAgent(route.instance);
        if (sm[2] === '/stop' && method === 'POST') return json({ stopped: await agent.stop() });
        if (sm[2] === '/run' && method === 'POST') {
          if (route.paused) return err('Review the tools on this personal agent.', 409);
          const idFromChat = data.chatRequestId;
          if (route.linked && (data.text !== undefined || idFromChat !== undefined))
            return err('Shared installations run the published instructions only.', 403);
          if (idFromChat !== undefined && (typeof idFromChat !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(idFromChat)
            || typeof data.text !== 'string' || !data.text.trim() || data.text.length > 8000))
            return err('Choose a valid request and enter up to 8,000 characters.');
          // Avoid claiming a one-off note for work that cannot start. This is
          // advisory only. The transport still reserves each inference attempt.
          const unavailable = backgroundModelProblem(route.model, modelProviders(env));
          if (unavailable) return json({ code: 'model_unavailable', error: unavailable }, { status: 503 });
          const quota = await dir.workspaceAiQuota(wsId);
          if (quota?.remaining === 0) return json({ code: 'ai_quota', error: quota.limit === 0
            ? 'Background model requests are disabled on this server.'
            : 'This workspace has used its daily agent allowance. Try again after midnight UTC.' }, { status: 429 });
          await stub.setupPrivate(user.id, id, route.instance);
          return json(await agent.run({
            text: typeof data.text === 'string' ? data.text.slice(0, 8000) : undefined, by: { id: user.id, name: user.name },
            ...(idFromChat && { chat: { requestId: idFromChat, version: route.version } }),
          }));
        }
        return err('Method not allowed', 405);
      } catch (e) {
        if (e instanceof AccessChanged) throw e;
        return err('Could not reach this personal agent. Refresh and check your access.', 409);
      }
    }

    // background agents: status and log, run now / message, stop
    const am = /^\/agents\/([\w-]+)(\/run|\/stop|\/log)?$/.exec(rest);
    if (am) {
      const agent = backgroundAgent(`${wsId}:${am[1]}`);
      // every failure answers with a code the console can act on, never a bare 500
      try {
        if (!am[2] && method === 'GET') {
          const status = await agent.status();
          const st = status.config?.via === 'mcp'
            ? { ...status, allowance: null, events: await stub.eventActivity(am[1]) }
            : { ...status, allowance: await dir.workspaceAiQuota(wsId) };
          if (st.config) return json({ ...st, setup: { ready: true } });
          if (!canWrite(role)) return json({ ...st, setup: { ready: false, reason: 'not_synced' } });
          // not set up yet (its settings push failed or hasn't happened): set it up now, and say why if we can't
          const setup = await stub.ensureAgent(am[1]);
          return json({ ...st, ...(setup.ready && await agent.status()), setup });
        }
        // one run's full log, for debugging what the agent did and why
        if (am[2] === '/log' && method === 'GET') {
          const items = await agent.runLog(url.searchParams.get('run') ?? '');
          return items ? json(items) : json({ error: 'That run is no longer in this agent’s history.', code: 'not_found' }, { status: 404 });
        }
        if (!canWrite(role)) return json({ error: 'You have read-only access to this workspace.', code: 'read_only' }, { status: 403 });
        if (am[2] === '/run' && method === 'POST') {
          const b = await body<{ text?: string; event?: { revision: string; requestId: string } }>();
          if (b.event !== undefined) {
            if (!b.event?.revision || typeof b.event.requestId !== 'string' || !/^[a-f0-9-]{36}$/.test(b.event.requestId))
              return err('Missing event revision or request id.');
            const published = await stub.publishEvent(am[1], undefined, b.event);
            if (published === 'oversized') return json({ error: 'Shorten the instructions or context to fit a 128 KiB event.', code: 'event_changed' }, { status: 413 });
            if (!published)
              return json({ error: 'The agent changed or has not synced yet. Review its latest instructions and trigger again.', code: 'event_changed' }, { status: 409 });
            return json({ published: true });
          }
          const setup = await stub.ensureAgent(am[1]);
          if (!setup.ready) return json({ error: SETUP_MESSAGES[setup.reason], code: 'agent_' + setup.reason, detail: setup.detail }, { status: 409 });
          return json(await agent.run({ text: b.text ? String(b.text).slice(0, 8000) : undefined, by: { id: user.id, name: user.name } }));
        }
        if (am[2] === '/stop' && method === 'POST') return json({ stopped: await agent.stop() });
      } catch (e) {
        if (e instanceof AccessChanged) throw e;
        console.error('Background agent request failed');
        return json({ error: 'This agent’s runtime didn’t respond.', code: 'agent_unavailable' }, { status: 503 });
      }
    }
    // who can enter this workspace: members, pending invitations, and the Access rules that admit new people
    if (rest === '/access' && method === 'GET') return json({ role, members: await dir.members(wsId), rules: await dir.rules(wsId), viaAccess: identity.source === 'access' });
    if (rest === '/members' && method === 'GET') return json(await dir.members(wsId));
    if (rest === '/rules' && method === 'POST') {
      if (!isAdmin) return err('Only admins can change who has access', 403);
      const b = await body<{ kind?: unknown; value?: unknown; role?: unknown }>();
      try {
        const r = await dir.addRule(wsId, ruleInput(b.kind, b.value, b.role), user.id, identity.source === 'access');
        if (r.joined) await syncMembers(env, wsId);
        return json(r);
      } catch (e) {
        return err((e as Error).message);
      }
    }
    const rm = /^\/rules\/([\w-]+)$/.exec(rest);
    if (rm && method === 'DELETE') {
      if (!isAdmin) return err('Only admins can change who has access', 403);
      await dir.removeRule(wsId, rm[1]);
      return json({ ok: true });
    }
    const mm = /^\/members\/([\w-]+)$/.exec(rest);
    if (mm && method === 'PATCH') {
      if (!isAdmin) return err('Only admins can change roles', 403);
      const b = await body<{ role: 'admin' | 'member' | 'reader' }>();
      try {
        await dir.setRole(wsId, mm[1], b.role);
        await syncMembers(env, wsId);
        return json({ ok: true });
      } catch (e) {
        return err((e as Error).message);
      }
    }
    if (mm && method === 'DELETE') {
      if (!isAdmin && mm[1] !== user.id) return err('Only admins can remove people', 403);
      try {
        await dir.removeMember(wsId, mm[1]);
      } catch (e) {
        return err((e as Error).message);
      }
      await stub.removeMember(mm[1]);
      // their agents' connections to this workspace end too (API tokens check membership on every use)
      ctx.waitUntil(revokeGrants(env, url.origin, mm[1], wsId).catch((e) => console.error('revoking grants failed', e)));
      return json({ ok: true });
    }
    // everything below that changes the workspace needs more than read-only access
    const writes = (rest === '/import' || rest === '/revert' || rest === '/files') && method === 'POST';
    if (writes && !canWrite(role)) return json({ error: 'You have read-only access to this workspace.', code: 'read_only' }, { status: 403 });
    if (rest === '/import' && method === 'POST') {
      const b = await body<{ states: unknown[] }>();
      if (!validImport(b.states)) return err('Invalid workspace import');
      return json(await stub.importStates(b.states, user.id));
    }
    if (rest === '/export' && method === 'GET') return json({ workspace: await stub.info(), states: await stub.exportStates() });
    if (rest === '/activity' && method === 'GET') return json(await stub.activity(Number(url.searchParams.get('ms') ?? 7 * 864e5)));
    if (rest === '/changes' && method === 'GET')
      return json(await stub.recentChanges({ since: Date.now() - Number(url.searchParams.get('ms') ?? 864e5), actor: url.searchParams.get('actor') ?? undefined, limit: 100 }));
    if (rest === '/versions' && method === 'GET') return json(await stub.pageVersions(url.searchParams.get('page') ?? ''));
    if (rest === '/revert' && method === 'POST') {
      const b = await body<{ actor: string; since: number }>();
      return json(await stub.revert(String(b.actor), Number(b.since), { id: user.id, name: user.name }));
    }
    if (rest === '/rewind' && method === 'GET') {
      if (!isAdmin) return err('Only workspace admins or owners can rewind.', 403);
      return json(await stub.rewindPreview(Number(url.searchParams.get('minutes') ?? 15)));
    }
    if (rest === '/rewind' && method === 'POST') {
      if (!isAdmin) return err('Only workspace admins or owners can rewind.', 403);
      const b = await body<{ minutes?: number }>();
      return json(await stub.rewind(Number(b.minutes ?? 15), { id: user.id, name: user.name }));
    }
    if (rest === '/rewind/undo' && method === 'POST') {
      if (!isAdmin) return err('Only workspace admins or owners can undo a rewind.', 403);
      const b = await body<{ mode?: 'merge' | 'discard' }>();
      try {
        return json(await stub.undoRewind(b.mode === 'discard' ? 'discard' : 'merge', { id: user.id, name: user.name }));
      } catch (e) {
        return err((e as Error).message, 400);
      }
    }
    if (rest === '/files' && method === 'POST') {
      const name = storedName(url.searchParams.get('name'));
      const type = baseType(req.headers.get('Content-Type')) || 'application/octet-stream';
      // the app chooses the id, so a line can point at the file before it's sent (src/client/uploads.ts)
      const id = fileIdParam(url.searchParams.get('id'));
      if (id === false) return err('A file id is a UUID', 400);
      const tooBig = () => err(`Files can be up to ${formatBytes(MAX_FILE_BYTES)}`, 413);
      // refused before it's read: there's no point receiving 30 MB to say no
      if (Number(req.headers.get('Content-Length') ?? 0) > MAX_FILE_BYTES) {
        await req.body?.cancel().catch(() => {});
        return tooBig();
      }
      const file = id ?? crypto.randomUUID();
      const key = `${file}/${name}`;
      const data = await req.arrayBuffer();
      if (data.byteLength > MAX_FILE_BYTES) return tooBig();
      if (!canWrite(await dir.role(user.id, wsId))) throw new AccessChanged();
      const reservation = await dir.reserveUpload(wsId, file, data.byteLength);
      let outcome: UploadOutcome = 'unchanged';
      try {
        // Check while the id is reserved. A retry whose answer was lost succeeds even at capacity.
        if (id) {
          const taken = await fileTaken(env, stub, wsId, id, key);
          if (taken === 'same') return json({ url: `/files/${wsId}/${key}`, name, type, existed: true });
          if (taken) return err('That file id is taken', 409);
        }
        if ('error' in reservation) {
          if (reservation.error === 'size') return err(`Files can be up to ${formatBytes(reservation.max)}`, 413);
          if (reservation.error === 'busy') return err('File storage is being updated. Try again shortly.', 503);
          return json({ code: 'file_quota', error: 'This file would exceed the workspace owner’s storage limit. Check the allowance in Files.' }, { status: 413 });
        }
        outcome = 'uncertain';
        await fileStore(env, wsId, stub).put(key, data, { name: (url.searchParams.get('name') ?? name).slice(0, 200), type, size: data.byteLength, uploadedAt: Date.now(), by: user.id });
        outcome = 'saved';
        return json({ url: `/files/${wsId}/${key}`, name, type, size: data.byteLength });
      } finally {
        if ('token' in reservation) await dir.finishUpload(reservation.token, outcome);
      }
    }
    // the Files page: list (anyone), delete what nothing uses (admins and members)
    if (rest === '/files' && (method === 'GET' || method === 'DELETE')) {
      const res = await filesApi(req, url, { wsId, role, store: fileStore(env, wsId, stub), inUse: async (ids) => {
        if (!canWrite(await dir.role(user.id, wsId))) throw new AccessChanged();
        return stub.filesInUse(wsId, ids);
      } });
      if (res?.ok && method === 'DELETE') await dir.filesDeleted(wsId);
      if (res) return res;
    }
    if (rest === '/tools' && method === 'GET') return json(await stub.listTools(!canWrite(role)));
  }

  // the in-app agent's model loop (tools run in the browser, on the local replica)
  if (path === '/agent/chat' && req.headers.has('X-Sage-User') && req.headers.get('X-Sage-User') !== user.id)
    return err('Your signed-in account changed. Reload Sage.', 403);
  if (path === '/agent/chat' && method === 'POST') return agentChat(req, env, () => dir.takeAiRequest(user.id), (e) => ctx.waitUntil(track(env, user.id, { event: 'agent.chat', auth: 'session', ...e }, req)), user.id);

  // usage analytics from the app: only the events and values shared/analytics.ts lists; the rest is dropped
  if (path === '/events' && method === 'POST') {
    const b = await body<{ events?: unknown }>();
    const events = (Array.isArray(b.events) ? b.events : []).slice(0, 50).map(appEvent).filter((e) => e !== null);
    for (const e of events) ctx.waitUntil(track(env, user.id, { ...e, auth: 'session' }, req));
    return new Response(null, { status: 204 });
  }

  return err('Not found', 404);
}

/** the `id` an upload asks for: absent (the server makes one), a UUID, or `false` for anything else */
function fileIdParam(v: string | null): string | null | false {
  if (v === null || v === '') return null;
  return isFileId(v) ? v : false;
}

/**
 * Whether a file id the app chose is in use in this workspace: `same` when the very file is there (a retry
 * whose answer was lost), true when another file has it. A file is never overwritten. Ids are scoped by
 * the workspace's prefix, so another workspace's files are out of reach either way.
 */
async function fileTaken(env: Env, stub: ReturnType<typeof workspace>, wsId: string, id: string, key: string): Promise<'same' | boolean> {
  const found = env.FILES ? (await env.FILES.list({ prefix: `${wsId}/${id}/`, limit: 1 })).objects[0]?.key.slice(wsId.length + 1) : await stub.fileKeyFor(id);
  if (!found) return false;
  return found === key ? 'same' : true;
}

async function files(req: Request, env: Env, ctx: ExecutionContext, url: URL) {
  const m = /^\/files\/([\w-]+)\/(.+)$/.exec(url.pathname);
  if (!m) return new Response('Not found', { status: 404 });
  if (!allowsFileRequest(req.headers, url.origin)) return new Response('Forbidden', { status: 403 });
  const [, wsId, key] = m;
  const user = await identify(req, env, ctx).catch(() => null);
  let ok = !!user && !!(await directory().role(user.id, wsId));
  if (!ok) {
    const t = await tokenAuth(req, env);
    ok = !!t && t.workspaceId === wsId;
  }
  if (!ok) return new Response('Forbidden', { status: 403 });
  // served from the app's own origin, so never as something that could run as the app (shared/files.ts)
  const name = decodeURIComponent(key).split('/').pop() ?? 'file';
  const headers = (type: string | undefined) => ({ 'Cache-Control': 'private, no-store', ...fileHeaders(type, name) });
  if (env.FILES) {
    const obj = await env.FILES.get(`${wsId}/${decodeURIComponent(key)}`);
    if (!obj) return new Response('Not found', { status: 404 });
    return new Response(obj.body, { headers: headers(obj.httpMetadata?.contentType) });
  }
  const f = await workspace(wsId).getFile(decodeURIComponent(key));
  if (!f) return new Response('Not found', { status: 404 });
  return new Response(f.data, { headers: headers(f.type) });
}

// ---------------- OAuth authorize (consent) ----------------

/** pages that grant access must never be framed (clickjacking) */
const NO_FRAMES = { 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "frame-ancestors 'none'" };

async function authorize(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const oauth = env.OAUTH_PROVIDER;
  const dir = directory();
  try {
    // connecting an agent needs the person who's connecting it: signed in like the app
    const user = await identify(req, env, ctx).catch((e) => (e instanceof SignInRefused ? null : Promise.reject(e)));
    if (req.method === 'GET') {
      if (!user) return new Response(signInPage(
        hasAccounts(env) ? loginMethods(env) : [], url.pathname + url.search,
        env.DEPLOYMENT === 'public' && env.PUBLIC_URL === 'https://sage.tk.gg',
      ), { status: 401, headers: { 'Content-Type': 'text/html; charset=utf-8', ...NO_FRAMES } });
      const request = await oauth.parseAuthRequest(req);
      const details = await oauth.describeConsent(request);
      const consent = await oauth.beginConsent(request);
      consent.headers.set('Content-Type', 'text/html; charset=utf-8');
      const workspaces = await dir.workspaces(user.id);
      return new Response(authorizePage(details, consent.handle, user, workspaces), { headers: consent.headers });
    }
    if (req.method === 'POST') {
      if (!user) return new Response('Sign in first', { status: 401 });
      const form = await req.formData();
      const handle = String(form.get('handle'));
      if (form.get('decision') !== 'approve') {
        const denied = await oauth.denyConsent(req, handle);
        return new Response(null, { status: 302, headers: denied.headers });
      }
      const wsId = String(form.get('workspace'));
      const generation = await dir.generation(user.id, wsId);
      const wsRole = await dir.role(user.id, wsId);
      if (!wsRole) return new Response('No access to that workspace', { status: 403 });
      // an agent never gets more than the person who connects it
      const access = effectiveScope(wsRole, form.get('access'));
      const scope = access === 'write' ? ['read', 'write'] : ['read'];
      const approved = await oauth.approveConsent(req, handle, { scope });
      const clientName = String(form.get('client') ?? 'Agent').slice(0, 40);
      const props: McpProps = { userId: user.id, userName: user.name, workspaceId: wsId, scope: access, generation, clientName, via: 'oauth' };
      const { redirectTo } = await oauth.completeAuthorization({ request: approved.request, userId: user.id, metadata: { workspaceId: wsId }, scope: approved.request.scope, props });
      approved.headers.set('Location', redirectTo);
      return new Response(null, { status: 302, headers: approved.headers });
    }
  } catch (e) {
    if (e instanceof AuthorizationError && e.redirectTo) return Response.redirect(e.redirectTo, 302);
    // the connecting app's metadata document couldn't be fetched: nothing to show the person
    if (e instanceof CimdFetchError) return new Response('This app could not be verified: its client information could not be loaded. Try connecting again later.', { status: 400, headers: NO_FRAMES });
    if (e instanceof AuthorizationError) return new Response(esc(e.description ?? 'Authorization failed'), { status: 400 });
    throw e;
  }
  return new Response('Method not allowed', { status: 405 });
}

// ---------------- the Android app's sign-in ----------------

const HTML = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', ...NO_FRAMES };

/** the browser's half of signing in to the app: sign in, confirm, and go back to it with a one-time code */
async function appSignIn(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response> {
  const problem = (message: string, status: number) => new Response(appProblemPage(message), { status, headers: HTML });
  if (req.method !== 'GET' && req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const form = req.method === 'POST' ? await req.formData().catch(() => null) : null;
  const challenge = form ? form.get('challenge') : url.searchParams.get('challenge');
  if (!isAppSecret(challenge)) return problem('Go back to the Sage app and choose Sign in again.', 400);
  let user: SignedIn | null;
  try {
    user = await identify(req, env, ctx);
  } catch (e) {
    if (e instanceof SignInRefused) return problem(e.message, 403);
    throw e;
  }
  if (req.method === 'GET') {
    if (user) return new Response(appPage(challenge, user, user.identity.source), { headers: HTML });
    if (url.searchParams.get('provider') === 'review' && hasReviewLogin(env)) return new Response(reviewPage(challenge), { status: 401, headers: HTML });
    return new Response(signInPage(
      hasAccounts(env) ? loginMethods(env) : [], `${url.pathname}?challenge=${challenge}`,
      env.DEPLOYMENT === 'public' && env.PUBLIC_URL === 'https://sage.tk.gg',
      { provider: url.searchParams.get('provider') },
    ), { status: 401, headers: HTML });
  }
  if (req.headers.get('Origin') !== url.origin) return problem('Go back to the Sage app and choose Sign in again.', 403);
  // signed out, or in as someone else, since the page was shown
  if (!user || form!.get('user') !== user.id) return problem('The account signed in here has changed. Go back to the Sage app and choose Sign in again.', 409);
  const { account, access } = await requestIdentities(req, env, ctx);
  const code = await directory().startApp(url.origin, user.id, challenge, { account: account?.sub ?? null, access: access && accessToken(req) });
  return new Response(null, { status: 302, headers: { Location: `${APP_REDIRECT}?code=${code}`, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
}

/** the username and password an app store reviewer was given (worker/auth.ts), on the way to the app's confirmation */
async function reviewSignIn(req: Request, env: Env, url: URL): Promise<Response> {
  if (!hasReviewLogin(env)) return new Response('Not found', { status: 404 });
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 });
  const form = await req.formData().catch(() => null);
  const challenge = form?.get('challenge');
  if (!isAppSecret(challenge) || req.headers.get('Origin') !== url.origin) return new Response(appProblemPage('Go back to the Sage app and choose Sign in again.'), { status: 400, headers: HTML });
  const cookies = await reviewSessionCookies(env, url.origin, String(form!.get('username') ?? '').trim(), String(form!.get('password') ?? '').trim(), req.headers);
  if (!cookies) return new Response(reviewPage(challenge, true), { status: 401, headers: HTML });
  const headers = new Headers({ Location: `/authorize/app?challenge=${challenge}`, 'Cache-Control': 'no-store' });
  for (const cookie of cookies) headers.append('Set-Cookie', cookie);
  return new Response(null, { status: 303, headers });
}

// ---------------- entry ----------------

const app: ExportedHandler<Env> = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/')) {
      // an unexpected failure (a database outage, a bug) answers in the API's own shape, so the app can say
      // what went wrong instead of only "the server answered 500"
      try {
        return await api(req, env, ctx, url);
      } catch (e) {
        if (e instanceof AccessChanged) return err('Workspace access changed. Reload to continue.', 403);
        console.error('API request failed');
        return json({ error: 'Sage’s server ran into a problem.', code: 'server_error' }, { status: 500 });
      }
    }
    if (url.pathname.startsWith('/files/')) return files(req, env, ctx, url);
    if (url.pathname === '/diag' || url.pathname === '/diag.html')
      return new Response(diagPage(), { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
    if (url.pathname === '/authorize') return authorize(req, env, ctx, url);
    if (url.pathname === '/authorize/app') return appSignIn(req, env, ctx, url);
    if (url.pathname === '/authorize/app/review') return reviewSignIn(req, env, url);
    // discovery and OAuth paths the provider didn't answer don't exist (not the app's HTML, not a 500)
    if (url.pathname.startsWith('/.well-known/') || url.pathname.startsWith('/oauth/')) return json({ error: 'not_found' }, { status: 404 });
    return env.ASSETS.fetch(req);
  },
};

const mcpHandler: ExportedHandler<Env> = {
  async fetch(req, env, ctx) {
    const props = (ctx as unknown as { props: McpProps }).props;
    const auth = (ctx as unknown as { auth?: { scope: string[] } }).auth;
    return handleMcp(req, env, ctx, async () => {
      // a grant is frozen at consent; what the person may do now is decided on every request
      const role = await directory().role(props.userId, props.workspaceId);
      if (!role || (props.via !== 'token' && (props.generation ?? 0) !== await directory().generation(props.userId, props.workspaceId))) {
        const origin = new URL(req.url).origin;
        return json(
          { error: 'invalid_token', error_description: 'The person who connected this agent is no longer a member of the workspace.' },
          { status: 401, headers: { 'WWW-Authenticate': `Bearer error="invalid_token", resource_metadata="${origin}/.well-known/oauth-protected-resource"` } },
        );
      }
      if (props.via === 'token') {
        // The provider supplies an empty OAuth scope array for external API tokens.
        const token = await tokenAuth(req, env);
        if (!token || token.user.id !== props.userId || token.workspaceId !== props.workspaceId) return err('Invalid API token', 401);
        return { ...props, scope: effectiveScope(role, token.scope) };
      }
      if (!auth?.scope.includes('read')) return err('This connection requires the read scope.', 403);
      // OAuth tokens carry the granted scope; API tokens carry their own; neither goes beyond the person's role
      const scope = effectiveScope(role, props.scope, auth.scope);
      return { ...props, scope };
    });
  },
};

// ---------------- MCP behind Cloudflare Access (Managed OAuth) ----------------

/** a bearer token Sage issued itself: an API token, or an access token from Sage's own OAuth server (`user:grant:secret`) */
function sageBearer(req: Request): boolean {
  const token = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
  return !!token && (isPersonalToken(token) || token.split(':').length === 3);
}

/** a JSON-RPC error an MCP client shows as the reason it couldn't connect */
const mcpRefusal = (status: number, message: string) => json({ jsonrpc: '2.0', id: null, error: { code: -32600, message } }, { status });

/** the agent's name for attribution: `?agent=` on the connector URL, else the client it says it is */
function accessAgentName(req: Request, url: URL): string {
  const named = url.searchParams.get('agent')?.trim();
  if (named) return named.slice(0, 40);
  return knownClient(req.headers.get('User-Agent') ?? '') ?? 'Agent';
}

// Access authenticates the client. Sage binds its verified id to one person-approved
// workspace and scope. The connector URL may narrow that grant but cannot expand it.
async function accessMcp(req: Request, env: Env, ctx: ExecutionContext, url: URL): Promise<Response | null> {
  if (sageBearer(req)) return null;
  let user: Awaited<ReturnType<typeof identify>>;
  try {
    user = await identify(req, env, ctx, 'access');
  } catch (e) {
    if (e instanceof SignInRefused) return mcpRefusal(403, e.message);
    throw e;
  }
  if (!user) return null;
  // Access accepts its browser cookie here too, so a web page must not be able to call /mcp as the person who
  // visits it: browsers always send Origin across sites, and MCP clients don't send a foreign one
  const origin = req.headers.get('Origin');
  if (origin && origin !== url.origin) return mcpRefusal(403, `Requests from ${origin} can’t use this MCP server.`);

  const client = user.identity.agentClient;
  if (!client || client === 'unknown') return mcpRefusal(403, 'Connect with a Cloudflare Access Managed OAuth client.');
  return handleMcp(req, env, ctx, async () => {
    const grant = (await directory().accessClients(user.id)).find(c => c.client === client);
    const wanted = url.searchParams.get('workspace')?.trim() ?? '';
    if (!grant) {
      const words = await directory().requestAccess(user.id, client, wanted);
      if (!words) return mcpRefusal(403, 'Could not start verification. Check pending connections in Sage Settings → AI and try again later.');
      return mcpRefusal(403, `Verification words: ${words}. Open Settings → AI in your Sage workspace within 24 hours. Click Verify only if all five words match, then reconnect.`);
    }
    const ws = (await directory().workspaces(user.id)).find(w => w.id === grant.workspaceId);
    if (!ws || (wanted && wanted !== ws.id && !sameName(ws.name, wanted))) return mcpRefusal(403, 'This client has no grant for that workspace.');
    const scope = url.searchParams.getAll('access').includes('read') ? 'read' : effectiveScope(ws.role, grant.scope);
    return { userId: user.id, userName: user.name, workspaceId: ws.id, scope, clientName: accessAgentName(req, url), via: 'access' };
  });
}

/** end every OAuth connection a person made to a workspace (or to any workspace) */
async function revokeGrants(env: Env, origin: string, userId: string, wsId?: string) {
  const oauth = getOAuthApi(providerOptions(origin), env);
  let cursor: string | undefined;
  do {
    const page = await oauth.listUserGrants(userId, { cursor });
    for (const g of page.items) if (!wsId || (g.metadata as { workspaceId?: string } | undefined)?.workspaceId === wsId) await oauth.revokeGrant(g.id, userId);
    cursor = page.cursor;
  } while (cursor);
}

function providerOptions(origin: string): OAuthProviderOptions<Env> {
  return {
    apiRoute: '/mcp',
    apiHandler: mcpHandler as never,
    defaultHandler: app,
    authorizeEndpoint: '/authorize',
    tokenEndpoint: '/oauth/token',
    clientRegistrationEndpoint: '/oauth/register',
    scopesSupported: ['read', 'write', 'offline_access'],
    resourceMetadata: { resource: `${origin}/mcp`, authorization_servers: [origin], resource_name: 'Sage workspace' },
    requiredScopes: ['read'],
    clientIdMetadataDocumentEnabled: true,
    async resolveExternalToken({ token, env }) {
      if (!isPersonalToken(token)) return null;
      const r = await directory().verifyToken(token);
      if (!r) return null;
      const props: McpProps = { userId: r.user.id, userName: r.user.name, workspaceId: r.workspaceId, scope: r.scope, clientName: r.tokenName, via: 'token' };
      return { props, audience: `${origin}/mcp` };
    },
    accessTokenTTL: 3600,
    // a connection lives while it's used: each refresh extends it, and 30 idle days end it
    refreshTokenTTL: 30 * 86400,
    refreshTokenIdleTTL: 30 * 86400,
  };
}

const providers = new Map<string, OAuthProvider<Env>>();
function provider(origin: string) {
  let p = providers.get(origin);
  if (!p) providers.set(origin, (p = new OAuthProvider<Env>(providerOptions(origin))));
  return p;
}

export default {
  async fetch(req: Request, bindings: Env, ctx: ExecutionContext) {
    const url = new URL(req.url);
    const env = await deploymentEnv(req, url, bindings, ctx);
    if (env instanceof Response) return env;
    // fast path for the app API, files, and standalone diagnostics page: no OAuth machinery needed
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/files/') || url.pathname === '/diag' || url.pathname === '/diag.html') return app.fetch!(req as never, env, ctx);
    // an agent Cloudflare Access signed in (Managed OAuth): served as that person, without Sage's own tokens
    if (url.pathname === '/mcp') {
      const viaAccess = await accessMcp(req, env, ctx, url);
      if (viaAccess) return viaAccess;
    }
    return provider(url.origin).fetch(req, env, ctx);
  },
} satisfies ExportedHandler<Env>;
