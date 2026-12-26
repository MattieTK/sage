// Usage analytics in Workers Analytics Engine (the ANALYTICS dataset, cloudflare.config.ts). Nothing leaves
// Cloudflare and nothing identifies anyone: no emails, names, ids, workspace content or IP addresses, and
// error messages (which can quote a page title) aren't kept either, only whether a call worked.
//
// People are counted, not known: each data point's index is a hash of the person's id with a salt for the
// day. The salt is random, lives only in the DirectoryDO, and is deleted after two days, so a day's hashes
// can't be linked to a person or to any other day's, even by whoever runs the server. docs/analytics.md has
// the columns and example queries.
//
// Nothing is recorded for someone who switched analytics off (Settings → Account), for anything they or their
// agents do, nor for a request that carries Global Privacy Control or Do Not Track. MCP has no such signal
// of its own, so the person's setting is what covers their agents.
import type { Env } from './env';
import { b64url } from './crypto';
import { directory } from './objects';

export interface Event {
  /** what happened: `mcp.tool`, `app.route`, `background.run`… */
  event: string;
  /** which one: the tool, the route, the trigger… */
  name?: string;
  outcome?: 'ok' | 'error' | (string & {});
  /** the agent app (a well-known name or "Other") */
  client?: string;
  /** what the agent said it's doing, already scrubbed (scrubIntent) */
  intent?: string;
  /** how the caller got in */
  auth?: 'oauth' | 'token' | 'access' | 'session';
  scope?: 'read' | 'write';
  /** one more fixed value, per event (a protocol version, a model, a kind of screen) */
  detail?: string;
  durationMs?: number;
}

/** the dataset's columns, in order: blob1 = event, blob2 = name, … (docs/analytics.md) */
const BLOBS = ['event', 'name', 'outcome', 'client', 'intent', 'auth', 'scope', 'detail'] as const;

const utcDay = (at = Date.now()) => new Date(at).toISOString().slice(0, 10);

// this isolate's key for today: one directory call a day, not one per event
let key: { day: string; key: Promise<CryptoKey> } | null = null;

function dayKey(day: string): Promise<CryptoKey> {
  if (key?.day !== day) {
    const k = directory()
      .analyticsSalt(day)
      .then((salt) => crypto.subtle.importKey('raw', new TextEncoder().encode(salt), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']));
    // a failed lookup is tried again by the next event
    k.catch(() => {
      if (key?.key === k) key = null;
    });
    key = { day, key: k };
  }
  return key.key;
}

// what this isolate knows of people's settings, for a minute: one directory call per person, not per event
const SETTING_TTL = 60_000;
const settings = new Map<string, { on: Promise<boolean>; at: number }>();

function sharing(who: string): Promise<boolean> {
  const known = settings.get(who);
  if (known && Date.now() - known.at < SETTING_TTL) return known.on;
  if (settings.size > 10_000) settings.clear();
  // when the directory can't say, record nothing, and ask again next time
  const on = directory()
    .analyticsOn(who)
    .catch(() => {
      settings.delete(who);
      return false;
    });
  settings.set(who, { on, at: Date.now() });
  return on;
}

/** a person's new setting, here right away (other isolates see it within a minute) */
export function rememberSetting(who: string, on: boolean) {
  settings.set(who, { on: Promise.resolve(on), at: Date.now() });
}

/** the request asks not to be tracked: Global Privacy Control or Do Not Track, from whatever sent it */
export const requestDeclines = (req: Request) => req.headers.get('Sec-GPC') === '1' || req.headers.get('DNT') === '1';

/** who did it, as a number for the day: the same person gives the same value until midnight UTC */
async function visitor(who: string): Promise<string> {
  const mac = await crypto.subtle.sign('HMAC', await dayKey(utcDay()), new TextEncoder().encode(who));
  return b64url(new Uint8Array(mac).slice(0, 16));
}

/**
 * Record an event for a person (or agent's owner) id, or for nobody in particular, unless they switched
 * analytics off or `req` (the request it came with) declines. It never throws or fails the request it's
 * part of; pass the promise to ctx.waitUntil so the response doesn't wait for it.
 */
export async function track(env: Pick<Env, 'ANALYTICS'>, who: string | null, e: Event, req?: Request): Promise<void> {
  const dataset = env.ANALYTICS;
  if (!dataset || (req && requestDeclines(req))) return;
  try {
    if (who && !(await sharing(who))) return;
    dataset.writeDataPoint({
      indexes: [who ? await visitor(who) : ''],
      blobs: BLOBS.map((k) => String(e[k] ?? '').slice(0, 200)),
      doubles: [Math.max(0, Math.round(e.durationMs ?? 0))],
    });
  } catch (err) {
    console.error('analytics', err);
  }
}
