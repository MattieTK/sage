import type { OAuthHelpers } from '@cloudflare/workers-oauth-provider';

// The Worker's own Durable Objects aren't bindings here: they're reached through `exports` (worker/objects.ts).
export interface Env {
  OAUTH_KV: KVNamespace;
  INSTANCE_ADMINS?: string;
  /** One verified login fingerprint, or a comma-separated list on hosted public Sage. */
  INSTANCE_ADMIN_EMAIL_SHA256?: string;
  FILES?: R2Bucket;
  FILE_QUOTA_MB_OVERRIDES?: string;
  ASSETS: Fetcher;
  OAUTH_PROVIDER: OAuthHelpers;
  /** Workers AI: the agent's default models. Absent when dev runs without it (SAGE_DEV_AI=off). */
  AI?: Ai;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  /** usage analytics (worker/analytics.ts). Previews have none, so their traffic isn't counted. */
  ANALYTICS?: AnalyticsEngineDataset;
  /** accounts (Better Auth): user, session and linked-account tables. Previews have none (cloudflare.config.ts). */
  DB?: D1Database;
  BETTER_AUTH_SECRET?: string;
  /** login methods: each is offered when both values are set (worker/auth.ts) */
  /** Separate GitHub App for outbound MCP. Never reuse a Sage account login. */
  GITHUB_MCP_CLIENT_ID?: string;
  GITHUB_MCP_CLIENT_SECRET?: string;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  GITLAB_CLIENT_ID?: string;
  GITLAB_CLIENT_SECRET?: string;
  DISCORD_CLIENT_ID?: string;
  DISCORD_CLIENT_SECRET?: string;
  MICROSOFT_CLIENT_ID?: string;
  MICROSOFT_CLIENT_SECRET?: string;
  /** `username:password` for app store reviewers, who can't use a social login. Unset, there's no such sign-in (worker/auth.ts). */
  REVIEW_LOGIN?: string;
  CONTENT_KEY_SHA256?: string;
  CONTENT_KEY?: { get(): Promise<string> };
  DEPLOYMENT?: 'private' | 'public';
  PREVIOUS_PUBLIC_URL?: string;
  PUBLIC_ALIAS?: string;
  /** Additional private origins mapped to their individual Access audiences. */
  PRIVATE_ALIASES?: string;
  LEGACY_URL?: string;
  LEGACY_ACCESS_AUD?: string;
  /** Canonical address of this deployment. Previews have none. */
  PUBLIC_URL?: string;
  /**
   * Optional Cloudflare Access in front of the app: its team domain (e.g. myteam.cloudflareaccess.com)
   * and application audience tag. When set, Access identities sign people in and replace accounts.
   */
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
}
