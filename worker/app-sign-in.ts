// Signing in to the Android app happens in the phone's browser (RFC 8252): login providers refuse embedded
// views, and a password typed in one would be readable by the app. The browser then hands the sign-in over:
//
//   1. The app makes a secret, and opens /authorize/app?challenge=<SHA-256 of it> in the browser.
//   2. The person signs in there and confirms. The browser goes to the app's own address with a one-time code.
//   3. The app sends the code and its secret to /api/v1/app/session, and gets a sign-in of its own.
//
// Another app could claim the same address and catch the code, but it's worth nothing without the secret (PKCE).
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { randomToken } from './crypto';

/** where the browser returns: the app's own scheme. android/app/src/main/AndroidManifest.xml claims it. */
export const APP_REDIRECT = 'gg.tk.sage:/signed-in';
/** what this server's handoff can do, for an app that is newer or older than it */
export const APP_PROTOCOL = 1;

/** 32 bytes in base64url: a challenge, a code or a verifier */
export const isAppSecret = (v: unknown): v is string => typeof v === 'string' && /^[\w-]{43}$/.test(v);

const LIFETIME = 2 * 60_000;
const digest = (value: string) => createHash('sha256').update(value).digest('base64url');

/** what the browser was signed in with: a Better Auth user, a Cloudflare Access token, or both */
export interface AppGrant {
  account: string | null;
  access: string | null;
}

// The Access token is a working credential, so it's kept under a key only the code gives. The code itself
// is never stored.
const keyOf = (code: string) => createHash('sha256').update('sage app sign-in\0' + code).digest();
function seal(code: string, text: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyOf(code), iv);
  return Buffer.concat([iv, cipher.update(text, 'utf8'), cipher.final(), cipher.getAuthTag()]).toString('base64url');
}
function unseal(code: string, sealed: string) {
  const data = Buffer.from(sealed, 'base64url');
  const decipher = createDecipheriv('aes-256-gcm', keyOf(code), data.subarray(0, 12));
  decipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([decipher.update(data.subarray(12, -16)), decipher.final()]).toString('utf8');
}

/** The codes on their way from a browser to the app, in the directory's SQLite. */
export class AppSignIn {
  constructor(private sql: SqlStorage) {
    sql.exec(`CREATE TABLE IF NOT EXISTS app_codes (
      code TEXT PRIMARY KEY, challenge TEXT NOT NULL, origin TEXT NOT NULL, user TEXT UNIQUE NOT NULL,
      account TEXT, access TEXT, expires INTEGER NOT NULL
    );`);
  }

  cleanup(now: number) {
    this.sql.exec('DELETE FROM app_codes WHERE expires<=?', now);
  }

  nextExpiry() {
    const row = this.sql.exec('SELECT MIN(expires) AS expiry FROM app_codes').toArray()[0];
    return row?.expiry == null ? Infinity : Number(row.expiry);
  }

  /** a code for the app. One at a time for each person: a new one replaces the last. */
  start(origin: string, user: string, challenge: string, grant: AppGrant): string {
    const code = randomToken();
    this.sql.exec('INSERT OR REPLACE INTO app_codes(code,challenge,origin,user,account,access,expires) VALUES (?,?,?,?,?,?,?)',
      digest(code), challenge, origin, user, grant.account, grant.access && seal(code, grant.access), Date.now() + LIFETIME);
    return code;
  }

  /** Trade a code for what it stands for. It works once, whether or not the secret is the right one. */
  finish(origin: string, code: string, verifier: string): AppGrant | null {
    const row = this.sql.exec('DELETE FROM app_codes WHERE code=? RETURNING challenge, origin, account, access, expires', digest(code))
      .toArray()[0] as unknown as (AppGrant & { challenge: string; origin: string; expires: number }) | undefined;
    if (!row || row.origin !== origin || row.expires <= Date.now() || row.challenge !== digest(verifier)) return null;
    return { account: row.account, access: row.access && unseal(code, row.access) };
  }
}
