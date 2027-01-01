// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ChatClient } from '@tanstack/ai-client';
import { Workspace } from '../shared/workspace';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { app } from '../src/client/app';
import { agentState, ask, resetAgent } from '../src/ai/agent';

vi.mock('../src/plugins/host', () => ({ pluginHost: { allAgentTools: () => [] } }));

function open(id: string) {
  app.ready.set(false);
  app.workspaceId = id;
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC(id), app.me, () => {});
  app.ws.createCollection({ name: id });
  app.ready.set(true);
  app.hooks.dispatchEvent(new Event('workspace'));
}

const requests: { messages: unknown[]; threadId: string }[] = [];
beforeEach(() => {
  requests.length = 0;
  vi.stubGlobal('fetch', async (_input: string, init: RequestInit) => {
    requests.push(JSON.parse(String(init.body)));
    return new Response('', { headers: { 'Content-Type': 'text/event-stream' } });
  });
  open('First');
});
afterEach(() => {
  resetAgent();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function tools(text: string) {
  const options = vi.spyOn(ChatClient.prototype, 'updateOptions');
  await ask(text);
  const { tools } = options.mock.calls.at(-1)![0] as { tools: { name: string; execute: (args: unknown) => Promise<unknown> }[] };
  return (name: string, args = {}) => tools.find(t => t.name === name)!.execute(args);
}

it('starts a clean conversation and reads only the newly opened replica', async () => {
  const first = await tools('Private first question');
  expect(await first('list_collections')).toMatchObject([{ name: 'First' }]);
  open('Second');
  expect(agentState.get().items).toEqual([]);
  const second = await tools('Second question');
  expect(JSON.stringify(requests.at(-1))).not.toContain('Private first question');
  expect(requests.at(-1)?.threadId).not.toBe(requests[0].threadId);
  expect(await second('list_collections')).toMatchObject([{ name: 'Second' }]);
});

it('rejects a delayed first tool call instead of creating a page in the next workspace', async () => {
  const late = await tools('Start a draft');
  open('Second');
  await expect(late('create_page', { title: 'Private first draft' })).rejects.toThrow();
  expect(app.store.livePages()).toHaveLength(0);
});

it('invalidates previously issued reads even after reopening the same workspace id', async () => {
  const first = await tools('Read this');
  await first('list_collections');
  open('First');
  await expect(first('list_collections')).rejects.toThrow();
});

it('invalidates tools when starting a new conversation without switching', async () => {
  const first = await tools('Read this');
  resetAgent();
  await expect(first('list_collections')).rejects.toThrow();
});

it('clears chat on an account change, even if the local workspace remains open', async () => {
  const first = await tools('Private question');
  app.session.update({ user: { id: 'other', name: 'Other', email: '', handle: 'other' } });
  expect(agentState.get().items).toEqual([]);
  await expect(first('list_collections')).rejects.toThrow();
  app.session.update({ user: null });
});

it('aborts a pending request on switch without posting an error to the new panel', async () => {
  let started!: (signal: AbortSignal) => void;
  const request = new Promise<AbortSignal>(resolve => { started = resolve; });
  vi.stubGlobal('fetch', (_input: string, init: RequestInit) => new Promise((_resolve, reject) => {
    started(init.signal!);
    init.signal!.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')));
  }));
  const sending = ask('Still streaming');
  const signal = await request;
  open('Second');
  expect(signal.aborted).toBe(true);
  await sending;
  expect(agentState.get()).toMatchObject({ items: [], busy: false, problem: null });
});

it('offers a reader only reading tools, and stops a write issued before access was reduced', async () => {
  const before = await tools('Draft something');
  app.ws.readOnly = true;
  await expect(before('create_page', { title: 'Too late' })).rejects.toThrow(/only read/);
  expect(await before('list_collections')).toMatchObject([{ name: 'First' }]);
  expect(app.store.livePages()).toHaveLength(0);
  const reader = await tools('And now?');
  expect(() => reader('create_page', { title: 'Not offered' })).toThrow();
  expect(await reader('list_collections')).toMatchObject([{ name: 'First' }]);
});

it('lets chat update a scheduled note and memory without changing the standing job', async () => {
  const { createAgent, AGENT_FIELDS } = await import('../shared/agents');
  const page = createAgent(app.ws, { instructions: '- Review pull requests' });
  app.ws.setProp(page.id, AGENT_FIELDS.via, 'MCP event');
  vi.spyOn(app, 'activePanel', 'get').mockReturnValue({ ...app.activePanel, route: { kind: 'page', pageId: page.id } });
  const call = await tools('Tomorrow also check the release');
  expect(JSON.stringify(requests.at(-1))).toContain('scheduled_only');
  const read = await call('get_page', { page: page.id }) as { revision: string };
  await call('update_page', { page: page.id, revision: read.revision, event_next: 'Check the release', scheduled_only: true, event_memory: 'London' });
  expect(await call('get_page', { page: page.id })).toMatchObject({
    event: { next: { text: 'Check the release', scheduledOnly: true }, memory: 'London' },
    markdown: expect.stringContaining('Review pull requests'),
  });
});

it('runs web requests through the original workspace and rejects late calls', async () => {
  const run = await tools('Look up a public repository');
  const result = { untrusted: true, text: 'example' };
  const fetch = vi.fn(async () => Response.json(result));
  vi.stubGlobal('fetch', fetch);
  const args = { url: 'https://api.github.com/repos/octocat/Hello-World' };
  expect(await run('web_fetch', args)).toEqual(result);
  expect(fetch).toHaveBeenCalledWith('/api/workspaces/First/web-fetch', expect.objectContaining({ method: 'POST', body: JSON.stringify(args) }));
  open('Second');
  await expect(run('web_fetch', args)).rejects.toThrow(/ended/);
  expect(fetch).toHaveBeenCalledOnce();
});

it('binds chat tool calls to the account and reviewed version and previews subsequent workspace writes', async () => {
  const run = await tools('Check my PRs');
  const call = { connection: 'github', tool: 'list_pull_requests', arguments_json: '{}' };
  await expect(run('call_connected_tool', call)).rejects.toThrow(/List connected tools/);
  const fetch = vi.fn(async () => Response.json({ version: 'v1', result: 'Private' }));
  vi.stubGlobal('fetch', fetch);
  await run('list_connected_tools');
  await run('call_connected_tool', call);
  expect(fetch).toHaveBeenLastCalledWith('/api/workspaces/First/connected-tools', expect.objectContaining({
    headers: expect.objectContaining({ 'X-Sage-User': app.me.id }),
    body: JSON.stringify({ connection: 'github', tool: 'list_pull_requests', args: {}, version: 'v1' }),
  }));
  const dialogs = await import('../src/ui/Dialogs');
  const confirm = vi.spyOn(dialogs, 'confirmDialog').mockResolvedValue(false);
  await expect(run('create_page', { title: 'Private' })).rejects.toThrow(/declined/);
  expect(confirm).toHaveBeenCalledOnce();
  expect(app.store.livePages()).toHaveLength(0);
});
