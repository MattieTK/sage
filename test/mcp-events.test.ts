import { expect, it, vi } from 'vitest';
import { Client, StreamableHTTPClientTransport } from 'mcp-events-client';
import { EventsClientExtension } from 'mcp-events-client/ext/events';
import { handleMcp } from '../worker/mcp';
import type { Env } from '../worker/env';

const poll = vi.hoisted(() => vi.fn());
vi.mock('../worker/objects', () => ({ workspace: () => ({ pollEvents: poll, listTools: () => [] }) }));
vi.mock('../worker/analytics', () => ({ track: async () => {} }));

const grant = { userId: 'user', userName: 'Ada', workspaceId: 'workspace', scope: 'read' as const, clientName: 'Test' };
const authorize = vi.fn(async (): Promise<typeof grant | Response> => grant);
const serve = (request: Request) => handleMcp(request, {} as Env, { waitUntil: vi.fn() } as unknown as ExecutionContext, authorize);
const url = new URL('https://example.org/mcp');

it('supports the official MCP Events client on the same endpoint as tools', async () => {
  const events = new EventsClientExtension();
  const client = new Client({ name: 'test', version: '1' }, { versionNegotiation: { mode: 'auto' }, extensions: [events] });
  const data = { agentId: 'planner', instructions: 'Plan', title: 'Planner', source: 'manual', next: '', timezone: 'UTC', memory: '' };
  poll.mockResolvedValueOnce({ events: [{ name: 'agent.run', eventId: 'e', timestamp: new Date().toISOString(), data }], cursor: 'after' });
  try {
    await client.connect(new StreamableHTTPClientTransport(url, { fetch: async (input, init) => serve(new Request(input, init)) }));
    expect(events.supported).toBe(true);
    expect((await client.listTools()).tools).toEqual([]);
    const sub = await events.subscribe({ name: 'agent.run', arguments: { agentId: 'planner' }, cursor: 'before' });
    expect(sub.deliveryMode).toBe('poll');
    expect(poll).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'planner', cursor: 'before' }));
    expect((await sub[Symbol.asyncIterator]().next()).value).toMatchObject({ data, eventId: 'e' });
    await sub.cancel();
  } finally {
    await client.close();
  }
});

it('checks authorization on every poll and refuses malformed filters before reading events', async () => {
  const request = (args: object) => serve(new Request(url, { method: 'POST', body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'events/poll', params: { name: 'agent.run', arguments: args },
  }) }));
  poll.mockClear();
  authorize.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await request({ agentId: 'a' })).status).toBe(401);
  expect(await (await request({ agentId: 'a', workspace: 'another' })).json()).toMatchObject({ error: { code: -32602 } });
  expect(poll).not.toHaveBeenCalled();
});
