import { expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

it('checkpoints only successful local commands and keeps shared text on stdin', () => {
  const home = mkdtempSync(join(tmpdir(), 'sage-listener-'));
  const event = { name: 'agent.run', eventId: 'abc', data: { agentId: 'test', instructions: 'Quotes " $HOME && echo hi' } };
  // Keep the real CLI, child process and checkpoint files. Stop the loop on its next fetch.
  const mock = `let polls = 0;
    globalThis.fetch = async (url, init) => {
      if (!url.endsWith('/api/v1/events/poll')) process.exit(2);
      if (polls++) process.exit(0);
      const params = JSON.parse(init.body);
      if (params.agentId !== 'test') process.exit(3);
      console.error('cursor=' + params.cursor);
      const start = params.cursor === null;
      return Response.json({events: start ? [] : [${JSON.stringify(event)}],cursor:start?'first':'second',hasMore:true});
    };`;
  const program = `if (process.env.SAGE_TOKEN || process.env.ORIGINAL_TOKEN || process.env.GARDEN_TOKEN) process.exit(2);
    if (process.env.FAIL) process.exit(1);
    process.stdin.pipe(process.stdout)`;
  const run = (fail = '') => spawnSync(process.execPath, [
    '--import', 'data:text/javascript,' + encodeURIComponent(mock), 'cli/sage.mjs', 'listen', 'test', '--', process.execPath, '-e', program,
  ], { encoding: 'utf8', timeout: 5000, env: { HOME: home, USERPROFILE: home, SAGE_TOKEN: 'synthetic', SAGE_CLI_NAMESPACE: 'ORIGINAL', ORIGINAL_URL: 'https://example.org', ORIGINAL_TOKEN: 'old', GARDEN_TOKEN: 'gar_' + 'x'.repeat(32), FAIL: fail } });
  try {
    expect(run().stderr).toContain('cursor=null');
    expect(run('yes').stderr).toContain('Local handler failed');
    const retry = run();
    expect(retry.stderr).toContain('cursor=first');
    expect(JSON.parse(retry.stdout)).toEqual(event);
    expect(run().stderr).toContain('cursor=second');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
