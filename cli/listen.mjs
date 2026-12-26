// Poll one occurrence at a time so a local failure never checkpoints later work.
import { spawn } from 'node:child_process';
import { CliError } from './client.mjs';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

async function deliver(command, event) {
  const line = JSON.stringify(event) + '\n';
  if (!command.length) {
    if (!process.stdout.write(line)) await once(process.stdout, 'drain');
    return;
  }
  // Only the local user chooses the executable and arguments. Shared text
  // never enters a command line. The program uses its own tool grants.
  const { SAGE_TOKEN, ...env } = process.env;
  if (env.SAGE_CLI_NAMESPACE) delete env[env.SAGE_CLI_NAMESPACE + '_TOKEN'];
  // A shell can still hold credentials issued under a previous CLI namespace.
  for (const [name, value] of Object.entries(env)) {
    if (name.endsWith('_TOKEN') && /^[a-z]+_[A-Za-z0-9_-]{32}$/.test(value) &&
        name.toLowerCase().startsWith(value.split('_')[0])) delete env[name];
  }
  const child = spawn(command[0], command.slice(1), { env, shell: false, stdio: ['pipe', 'inherit', 'inherit'] });
  const done = once(child, 'close');
  let failed = false;
  child.stdin.on('error', () => { failed = true; });
  child.stdin.end(line);
  const [code] = await done;
  if (failed || code !== 0) throw new Error('Local handler failed. The cursor was not advanced. Restart to retry.');
}

export async function listen(base, token, agentId, command) {
  const directory = join(homedir(), '.sage', 'listeners');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const key = createHash('sha256').update(JSON.stringify([base, token, agentId, command])).digest('hex');
  const file = join(directory, key);
  let cursor = existsSync(file) ? readFileSync(file, 'utf8') : null;
  const name = 'agent.run';
  let connected = false;
  for (;;) {
    let response;
    try {
      response = await fetch(base + '/api/v1/events/poll', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ agentId, cursor }),
      });
    } catch { /* a sleeping laptop can lose its connection */ }
    if (!response || response.status === 429 || response.status >= 500) {
      console.error('Sage is unavailable. Retrying in 15 seconds.');
      await sleep(15_000);
      continue;
    }
    if (response.status === 409) throw new Error('Check the MCP event agent.' + (cursor ? ' To start from now, move aside ' + file : ''));
    if (!response.ok) throw new CliError('Cannot listen (HTTP ' + response.status + '). Check the workspace token or profile.',
      [401, 403].includes(response.status) ? 3 : 1);
    const result = await response.json();
    if (typeof result?.cursor !== 'string' || !Array.isArray(result.events)) throw new Error('Invalid event response.');
    if (result.truncated) console.error('Some older events are no longer available. Check the agent page.');
    for (const event of result.events) {
      if (event.name !== name || event.data?.agentId !== agentId) throw new Error('Unexpected agent event.');
      await deliver(command, event);
    }
    if (cursor !== result.cursor) {
      const temp = file + '.' + process.pid;
      writeFileSync(temp, result.cursor, { mode: 0o600 });
      renameSync(temp, file);
      cursor = result.cursor;
    }
    if (!connected) console.error('Listening for Sage events. Press Ctrl+C to stop.');
    connected = true;
    if (!result.hasMore) await sleep(Math.max(1000, result.nextPollMs ?? 15_000));
  }
}
