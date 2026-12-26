import { adminEmailHash } from '../shared/admin-email';
import type { Identity } from './auth';
import type { Env } from './env';
import type { Providers } from '../shared/instance';

// The hosted account can be designated before its first sign-in. A profile,
// invitation, secondary address or linked login is never a substitute for
// the current provider's verified identity.
export type AdminLogin = Pick<Identity, 'source' | 'sub' | 'email' | 'emailVerified' | 'agentClient'>;
export function instanceAdmin(env: Env, id: string, login?: AdminLogin) {
  if (!id || login?.agentClient) return false;
  if (env.INSTANCE_ADMINS?.split(',').some(admin => admin.trim() === id)) return true;
  const owners = env.INSTANCE_ADMIN_EMAIL_SHA256;
  if (!owners || !login?.sub || login.emailVerified !== true || !login.email) return false;
  const hash = adminEmailHash(login.email);
  if (env.DEPLOYMENT === 'private') return login.source === 'access' && owners === hash;
  return env.DEPLOYMENT === 'public' && login.source === 'account' && owners.split(',').includes(hash);
}

export function modelProviders(env: Env): Providers {
  return { workers: !!env.AI, openai: !!env.OPENAI_API_KEY, anthropic: !!env.ANTHROPIC_API_KEY };
}

export function instanceFeatures(env: Env) {
  return {
    mode: env.DEPLOYMENT ?? 'development',
    providers: modelProviders(env),
    githubApp: !!(env.GITHUB_MCP_CLIENT_ID && env.GITHUB_MCP_CLIENT_SECRET),
    analytics: !!env.ANALYTICS,
    overrides: !!env.FILE_QUOTA_MB_OVERRIDES,
    storage: env.FILES ? 'R2' : 'SQLite',
  } as const;
}
