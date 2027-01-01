// Signed-out GETs only. The host and team domain come from the validated site.
// Never follow a redirect or print response bodies, cookies or login links.
import { setTimeout as sleep } from 'node:timers/promises';

async function readBody(response) {
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 64 * 1024) throw new Error('Unexpectedly large response.');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (type === 'application/json') return JSON.parse(text);
  if (type === 'text/html') return text;
}

async function check(url, status, valid, hint, signal) {
  // Retry transient DNS and edge failures during deployment propagation.
  const delays = [0, 1000, 2500];
  for (const [attempt, delay] of delays.entries()) {
    const retry = attempt + 1 < delays.length;
    let response;
    try {
      if (delay) await sleep(delay, undefined, { signal });
      response = await fetch(url, {
        method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', signal,
      });
    } catch {
      if (!signal.aborted && retry) continue;
      throw new Error('Cannot reach ' + url + '. Check DNS and TLS, then rerun sage doctor.');
    }
    try {
      if (response.status >= 500 && retry) continue;
      if (response.status === status && await valid(response)) return;
    } catch {
      // Report the failed check below, without including untrusted data.
    } finally {
      if (!response.bodyUsed) await response.body?.cancel().catch(() => {});
    }
    throw new Error(url + ' failed verification (HTTP ' + response.status + '). ' + hint + ' Then rerun sage doctor.');
  }
}

export async function verifyInstall(site) {
  const origin = 'https://' + site.host;
  const signal = AbortSignal.timeout(20000);
  const get = (path, status, valid, hint) => check(origin + path, status, valid, hint, signal);
  const results = [];

  if (site.deployment === 'private') {
    const login = response => {
      const target = new URL(response.headers.get('location'));
      return target.origin === 'https://' + site.access.teamDomain && !target.username && !target.password &&
        target.pathname === '/cdn-cgi/access/login/' + site.host;
    };
    for (const path of ['/', '/api/cli'])
      await get(path, 302, login, 'Check the Cloudflare Access login policy and team domain.');
    results.push('Cloudflare Access challenges signed-out visitors and protects CLI approval.');
  } else if (site.deployment === 'public') {
    await get('/', 200, async response => {
      const html = await readBody(response);
      return typeof html === 'string' && html.includes('<title>Sage</title>') && html.includes('id="root"');
    }, 'Check the public hostname and deployed Sage assets.');
    await get('/api/login-methods', 200, async response => {
      const info = await readBody(response);
      return info?.publicUrl === origin && Array.isArray(info.methods) && info.methods.some(m => m?.id === 'github');
    }, 'Check the hostname and GitHub OAuth credentials.');
    await get('/api/cli', 401, async response => (await readBody(response))?.code === 'signin_required',
      'Check that CLI approval requires sign-in.');
    results.push('Sage offers GitHub sign-in and requires sign-in for CLI approval.');
  } else throw new Error('Unknown Sage sign-in mode.');

  await get('/api/v1/whoami', 401, async response => {
    const error = (await readBody(response))?.error;
    return typeof error === 'string' && error.startsWith('Missing or invalid API token');
  }, 'Check the Sage token API and any Access exception for /api/v1/*.');
  results.push('The Sage API rejects requests without a workspace token.');
  return results;
}
