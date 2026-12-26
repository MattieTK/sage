import { expect, it, vi } from 'vitest';
import { handleMcp } from '../worker/mcp';
import type { Env } from '../worker/env';

vi.mock('../worker/objects', () => ({ workspace: () => ({}) }));
vi.mock('../worker/analytics', () => ({ track: async () => {} }));

it('introduces the server as Sage when an MCP client connects', async () => {
  const request = new Request('https://app.sage.tk.gg/mcp', {
    method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
  });
  const response = await handleMcp(request, {} as Env, { waitUntil: vi.fn() } as unknown as ExecutionContext, async () => ({
    userId: 'user', userName: 'Ada', workspaceId: 'workspace', scope: 'read', clientName: 'Test',
  }));
  expect(await response.json()).toMatchObject({
    result: { serverInfo: { name: 'sage', title: 'Sage' }, instructions: expect.stringMatching(/^Sage is /) },
  });
});
