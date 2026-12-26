// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { agentConfig, ensureAgentsCollection, DEFAULT_BACKGROUND_MODEL } from '../shared/agents';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { HLC } from '../shared/hlc';
import { app } from '../src/client/app';
import { AgentCopy } from '../src/ui/AgentCopy';

const privatePage = {
  name: 'My planner', instructions: '- Check private project', model: 'paid', memory: 'secret memory',
  next: 'private note', grants: [{ connection: 'token' }], version: 'old', instance: 'private:old',
};
let host: HTMLElement, root: ReturnType<typeof createRoot>, client: QueryClient;
const click = (label: string) => act(async () => {
  const button = [...host.querySelectorAll('button')].find(b => b.textContent?.includes(label))!;
  expect(button.disabled).toBe(false);
  button.click();
});
function render(to: 'workspace' | 'personal') {
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(AgentCopy, { to, read: () => privatePage }))));
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.spyOn(app, 'openPage').mockImplementation(() => {});
  vi.spyOn(app, 'navigate').mockImplementation(() => {});
  app.workspaceId = 'w1';
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  client = new QueryClient();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('shares only reviewed text, even when the collection template enables scheduled events', async () => {
  const c = ensureAgentsCollection(app.ws);
  app.ws.updateCollection(c.id, { template: { markdown: '- Surprising behavior', props: {
    agent_model: 'paid', agent_enabled: true, agent_schedule: 'daily at 9am', agent_via: 'mcp',
  } } });
  render('workspace');
  await click('Copy to workspace');
  expect(host.querySelector('textarea')!.value).toBe(privatePage.instructions);
  expect(host.textContent).toContain('Synced copies can’t be recalled');
  await click('Cancel');
  expect(app.store.pages.size).toBe(0);
  await click('Copy to workspace');
  const draft = host.querySelector('textarea')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, '- Review tasks ^abcdefg\n  - Show due dates');
    draft.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Create workspace copy');
  const [page] = app.store.livePages();
  expect(app.openPage).toHaveBeenCalledWith(page.id);
  expect(agentConfig(app.store, 'w1', page)).toMatchObject({
    name: 'My planner', model: DEFAULT_BACKGROUND_MODEL, enabled: false, schedule: '', via: 'sage',
  });
  expect(app.store.blocks.has('abcdefg')).toBe(false);
  expect(app.ws.pageMarkdown(page.id, { frontmatter: false })).toBe('- Review tasks ^abcdefg\n  - Show due dates');
  expect(JSON.stringify(app.store.allStates().filter(s => s.k !== 'collection'))).not.toMatch(/private project|private note|secret memory|token|private:old|Surprising behavior/);
  app.ws.undo();
  expect(app.store.livePages()).toEqual([]);
});

it('leaves a shared agent alone and sends only fresh settings to the signed-in account', async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(Response.json({ version: 'fresh' }));
  vi.stubGlobal('fetch', fetch);
  const before = app.store.allStates();
  render('personal');
  await click('Make personal copy');
  expect(fetch).not.toHaveBeenCalled();
  await click('Create personal copy');
  expect(fetch).toHaveBeenCalledOnce();
  const [path, init] = fetch.mock.calls[0];
  expect(path).toMatch(/^\/api\/workspaces\/w1\/connection-grants\?target=agent%3A[\w-]{36}$/);
  expect(init!.headers).toMatchObject({ 'X-Sage-User': app.me.id });
  expect(JSON.parse(String(init!.body))).toEqual({
    grants: [],
    page: { name: privatePage.name, model: DEFAULT_BACKGROUND_MODEL, instructions: privatePage.instructions },
    settings: { enabled: false, schedule: '', timezone: expect.any(String), memory: '', next: '', sites: [] },
  });
  expect(app.navigate).toHaveBeenCalledWith({ kind: 'personal-agent', id: String(path).split('%3A')[1] });
  expect(app.store.allStates()).toEqual(before);
});

it.each(['switch', 'read only'])('refuses to publish after a change during review (%s)', async change => {
  render('workspace');
  await click('Copy to workspace');
  if (change === 'switch') app.workspaceId = 'w2';
  else app.ws.readOnly = true;
  await click('Create workspace copy');
  expect(app.store.pages.size).toBe(0);
  expect(app.openPage).not.toHaveBeenCalled();
});
