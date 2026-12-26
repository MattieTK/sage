// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DEFAULT_MODEL, OPENAI_MODELS } from '../shared/models';
import { app } from '../src/client/app';
import { ChatHandoff } from '../src/ui/ChatHandoff';

vi.mock('../src/client/app', async () => {
  const { Observable } = await import('../src/client/observable');
  return { app: {
    ws: {}, workspaceId: 'w1', me: { id: 'ada' }, isLocal: () => false,
    agentDraft: new Observable({ text: '' }), readOnly: new Observable(false),
    session: new Observable({ instance: { providers: { workers: true, openai: false } } }),
    flush: vi.fn(), toast: vi.fn(), navigate: vi.fn(),
  } };
});

const agents = [
  { active: true, name: 'Planner', agentId: 'agent1', version: 'v1', instance: 'one', model: DEFAULT_MODEL, hasNext: true },
  { active: true, name: 'Other', agentId: 'agent2', version: 'v2', instance: 'two', model: OPENAI_MODELS[0].id },
  { active: true, linked: true, name: 'Fixed job', agentId: 'shared_x', instance: 'fixed', version: 'v3' },
  { active: false, name: 'Archived', agentId: 'agent1', instance: 'old' },
];
const post = vi.fn();
let host: HTMLDivElement, root: Root, client: QueryClient;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => init.method === 'POST'
    ? post(path, init.headers, JSON.parse(String(init.body))) : Promise.resolve(Response.json(agents)));
  app.agentDraft.set({ text: '  Review plans  ' });
  client = new QueryClient();
  client.setQueryData(['subscriptions', 'ada', 'w1'], agents);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const submit = () => host.querySelector<HTMLButtonElement>('dialog button.primary')!;
function open() {
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(ChatHandoff, { disabled: false }))));
  act(() => host.querySelector('button')!.click());
}
function choose(version: string) {
  const select = host.querySelector('select')!;
  act(() => {
    select.value = version;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
}
async function send() {
  await act(async () => submit().click());
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(host.querySelector('dialog') === null || !!host.querySelector('[role=alert]')).toBe(true);
  });
}

it('requires explicit approval, hides archives and warns before using a pending note or an unavailable model', () => {
  open();
  expect(submit().disabled).toBe(true);
  expect(host.textContent).not.toContain('Archived');
  expect(host.textContent).not.toContain('Fixed job');
  choose('v2');
  expect(host.textContent).toContain('OpenAI key on the server');
  expect(submit().disabled).toBe(true);
  choose('v1');
  expect(host.textContent).toContain('Next run only');
  expect(submit().disabled).toBe(false);
  expect(post).not.toHaveBeenCalled();
});

it('sends just the message with the selected version, keeps an uncertain draft and reuses the id on retry', async () => {
  post.mockRejectedValueOnce(new Error('Lost response')).mockResolvedValueOnce(Response.json({ operationId: 'queued' }));
  open();
  choose('v1');
  await send();
  expect(app.agentDraft.get().text).toContain('Review plans');
  expect(host.querySelector('[role=alert]')?.textContent).toContain('Check Private results');
  await send();
  expect(post).toHaveBeenCalledTimes(2);
  expect(post.mock.calls[0]).toEqual(post.mock.calls[1]);
  expect(post).toHaveBeenCalledWith('/api/workspaces/w1/subscriptions/agent1/run', expect.objectContaining({ 'X-Sage-User': 'ada' }),
    { version: 'v1', chatRequestId: expect.stringMatching(/^[a-f0-9-]{36}$/), text: 'Review plans' });
  expect(app.agentDraft.get()).toEqual({ text: '' });
  expect(app.toast).toHaveBeenCalledOnce();
  expect(host.querySelector('dialog')).toBeNull();
});

it('refuses to send if the draft changed while syncing', async () => {
  open();
  choose('v1');
  vi.mocked(app.flush).mockImplementationOnce(async () => app.agentDraft.set({ text: 'Later' }));
  await send();
  expect(post).not.toHaveBeenCalled();
  expect(app.agentDraft.get().text).toBe('Later');
});
