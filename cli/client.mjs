import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';

export class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

export function usage(message) {
  throw new CliError(message, 2);
}

export function originOf(value) {
  // Reject paths before URL canonicalisation (including /..), userinfo, and query strings.
  if (!/^https?:\/\/[^/\\@?#%\s]+\/?$/i.test(value)) usage('Supply only the Sage origin, for example https://notes.example.org.');
  let url;
  try { url = new URL(value); } catch { usage('Invalid Sage origin.'); }
  if (url.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))
    usage('Sage needs HTTPS except on localhost.');
  return url.origin;
}

export function validateToken(value) {
  if (typeof value !== 'string' || !/^[\w-]{1,1024}$/.test(value)) throw new CliError('Invalid workspace token.', 3);
  return value;
}

export async function readStdin() {
  if (process.stdin.isTTY) return '';
  let value = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) value += chunk;
  return value;
}

export const interactive = () => !!process.stdin.isTTY && !!process.stderr.isTTY && !process.env.CI;

export async function ask(prompt, hidden = false) {
  if (!interactive()) usage('Run in a terminal or supply explicit options.');
  const output = hidden ? new Writable({ write(_chunk, _enc, done) { done(); } }) : process.stderr;
  const input = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const controller = new AbortController();
  input.once('SIGINT', () => controller.abort());
  input.once('close', () => controller.abort());
  try {
    if (hidden) process.stderr.write(prompt);
    return (await input.question(hidden ? '' : prompt, { signal: controller.signal })).trim();
  } catch {
    throw new CliError('Cancelled.');
  } finally {
    input.close();
    if (hidden) process.stderr.write('\n');
  }
}

export async function request({ origin, token }, path, body, { polling = false, timeout = 30000 } = {}) {
  let response;
  try {
    response = await fetch(origin + '/api/v1' + path, {
      method: body === undefined ? 'GET' : 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(timeout),
      headers: {
        ...(token && { authorization: 'Bearer ' + validateToken(token) }),
        'content-type': 'application/json',
        'user-agent': 'sage-cli',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof CliError) throw error;
    throw new CliError('Cannot reach ' + origin + '. Check the Sage address and network. Redirects are refused.', 4);
  }
  if (polling && response.status === 429) {
    const delay = response.headers.get('retry-after');
    const seconds = /^\d+$/.test(delay) ? Number(delay) : Math.ceil((Date.parse(delay) - Date.now()) / 1000);
    return { status: 'pending', retry: seconds > 0 ? seconds : 5 };
  }
  if (response.status === 401) throw new CliError('Missing or invalid API token. Connect again to ' + origin + '.', 3);
  let data;
  try { data = await response.json(); } catch {
    throw new CliError('Expected a Sage JSON response from ' + origin + ' (HTTP ' + response.status + '). Check the URL and Access policy.', 4);
  }
  if (!response.ok) {
    // Never echo device credentials from an untrusted host's error response.
    const detail = path.startsWith('/cli/') ? (response.status === 404 ? 'CLI pairing unavailable. Try connect --token-prompt.' :
      response.status === 429 ? 'Too many pairing attempts. Wait before trying again.' : null)
      : typeof data?.error === 'string' ? data.error.replaceAll(token, '[redacted]') : null;
    throw new CliError(detail || 'Sage returned HTTP ' + response.status, response.status === 403 ? 3 : response.status >= 500 ? 4 : 1);
  }
  return data;
}

export async function identity(connection) {
  const info = await request(connection, '/whoami');
  if (typeof info?.user?.id !== 'string' || !info.user.id || typeof info.workspaceId !== 'string' || !info.workspaceId ||
      !['read', 'write'].includes(info.scope)) throw new CliError('Unexpected Sage identity response.', 4);
  if (connection.userId && (connection.userId !== info.user.id || connection.workspaceId !== info.workspaceId ||
      (connection.tokenId && connection.tokenId !== info.tokenId))) throw new CliError('Workspace identity changed. Reconnect before continuing.', 3);
  return info;
}

export function launch(url) {
  const [binary, ...args] = process.platform === 'darwin' ? ['open', url]
    : process.platform === 'win32' ? ['rundll32.exe', 'url.dll,FileProtocolHandler', url] : ['xdg-open', url];
  const child = spawn(binary, args, { shell: false, stdio: 'ignore', detached: true });
  child.on('error', () => console.error('Could not launch your browser. Open the address above.'));
  child.unref();
}

export async function pair(origin, noBrowser) {
  const start = await request({ origin }, '/cli/start', {});
  const { deviceCode, userCode, expiresIn, interval } = start ?? {};
  if (typeof deviceCode !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(deviceCode) || typeof userCode !== 'string' || !/^[a-z0-9-]{4,32}$/i.test(userCode) ||
      !Number.isSafeInteger(expiresIn) || expiresIn <= 0 || !Number.isSafeInteger(interval) || interval <= 0)
    throw new CliError('Unexpected Sage pairing response.', 4);
  const url = origin + '/cli?code=' + userCode;
  const deadline = Date.now() + Math.min(900, expiresIn) * 1000;
  console.error('Open ' + url + '\nConfirm code ' + userCode + ' in Sage and approve one workspace.');
  if (!noBrowser) launch(url);
  let delay = interval;
  while (Date.now() < deadline) {
    await sleep(Math.min(delay * 1000, deadline - Date.now()));
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const result = await request({ origin }, '/cli/poll', { deviceCode }, { polling: true, timeout: Math.min(remaining, 30000) });
    if (result?.status === 'approved') return validateToken(result.token);
    if (result?.status === 'denied') throw new CliError('Connection denied in Sage.', 3);
    if (result?.status === 'expired') break;
    if (result?.status !== 'pending') throw new CliError('Unexpected Sage approval response.', 4);
    delay = Math.max(interval, result.retry || 0);
  }
  throw new CliError('Pairing code expired. Run sage connect again.', 3);
}
