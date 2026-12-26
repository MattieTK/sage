// @vitest-environment happy-dom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentShare } from '../shared/agent-sharing';
import { app } from '../src/client/app';
import { pathToRoute, routeToPath } from '../src/client/url';
import { ShareAgent, SharedAgentPage, SharedAgents } from '../src/ui/AgentSharing';

vi.mock('../src/ui/Dialogs', () => ({ confirmDialog: async () => true }));
vi.mock('../src/ui/TeamAgent', () => ({ TeamAgent: () => 'Team controls' }));
vi.mock('../src/ui/InstallAgent', () => ({ InstallAgent: () => 'Personal controls' }));

const members = [
  { id: 'ada', name: 'Ada', handle: 'ada', role: 'owner' as const },
  { id: 'bea', name: 'Bea', handle: 'bea', role: 'member' as const },
  { id: 'cal', name: 'Cal', handle: 'cal', role: 'reader' as const },
  { id: 'bot', name: 'Bot', handle: 'bot', role: 'member' as const, isAgent: true },
];
const sample: AgentShare = {
  name: 'Planner', instructions: 'Read the journal', id: 'share1', revision: 'r1', approval: 'token', teamApproval: '',
  owner: 'bea', version: 'v1', role: 'view', general: null,
};
const shareKey = ['agent-shares', 'ada', 'w1', 'share1'];
const post = vi.fn();
let host: HTMLDivElement, root: Root, client: QueryClient, publication: AgentShare;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', (path: string, init: RequestInit) => {
    if (init.method === 'POST') {
      post(path, init.headers, JSON.parse(String(init.body)));
      return Promise.resolve(Response.json({ id: 'share1' }));
    }
    return Promise.resolve(Response.json(path.endsWith('/share1') ? publication : [publication]));
  });
  vi.spyOn(app, 'navigate').mockImplementation(() => {});
  vi.spyOn(app, 'toast').mockReturnValue('toast');
  app.workspaceId = 'w1';
  app.session.set({ current: 'w1', user: { id: 'ada', name: 'Ada', handle: 'ada', email: 'ada@example.org' }, workspaces: [] });
  app.sync.update({ members });
  app.ws = { readOnly: false } as typeof app.ws;
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  publication = { ...sample };
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  post.mockClear();
});

function render(component: ReactElement) {
  act(() => root.render(createElement(QueryClientProvider, { client }, component)));
}
function page(update: Partial<AgentShare>) {
  publication = { ...sample, ...update };
  client.setQueryData(shareKey, publication);
  render(createElement(SharedAgentPage, { id: 'share1', workspace: 'w1' }));
}
const button = (label: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;
const click = (label: string) => act(async () => {
  expect(button(label).disabled).toBe(false);
  button(label).click();
  await new Promise(resolve => setTimeout(resolve, 0));
});
const select = (label: string) => [...host.querySelectorAll('select')].find(el =>
  el.getAttribute('aria-label') === label || el.closest('label')?.textContent?.startsWith(label))!;
function choose(label: string, value: string) {
  const el = select(label);
  act(() => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });
}

it('publishes the reviewed fields to accepted people only and navigates to a scoped link', async () => {
  render(createElement(ShareAgent, { read: () => ({ ...sample, memory: 'secret', grant: 'token' }) }));
  await click('Share');
  expect(button('Publish').disabled).toBe(true);
  expect([...select('Add a person').options].map(opt => opt.value)).toEqual(['', 'bea', 'cal']);
  choose('Add a person', 'bea');
  choose('Access for Bea @bea', 'run');
  choose('Add a person', 'cal');
  expect([...select('Access for Cal @cal').options].map(opt => opt.value)).toEqual(['view']);
  await click('Publish');
  expect(post).toHaveBeenCalledWith('/api/workspaces/w1/agent-shares', expect.objectContaining({ 'X-Sage-User': 'ada' }), {
    action: 'create', name: sample.name, instructions: sample.instructions,
    policy: { general: null, grants: [{ user: 'bea', role: 'run' }, { user: 'cal', role: 'view' }] },
  });
  const dest = { kind: 'shared-agent' as const, workspace: 'w1', id: 'share1' };
  expect(app.navigate).toHaveBeenCalledWith(dest);
  expect(pathToRoute(routeToPath(dest), '')).toEqual(dest);
  expect(pathToRoute('/shared-agents/w1/..', '')).toEqual({ kind: 'collection', collectionId: 'agents' });
});

it('shows role inheritance and clears named and general access for Only me', async () => {
  page({ owner: 'ada', role: 'owner', general: 'run', policy: { general: 'run', grants: [{ user: 'bea', role: 'view' }] } });
  await click('Manage access');
  expect(host.textContent).toContain('Removing keeps Run');
  expect(host.textContent).toContain('Effective Run');
  choose('General access', 'private');
  expect(select('Access for Bea @bea')).toBeUndefined();
  await click('Save access');
  expect(post.mock.calls[0][2]).toEqual({ action: 'access', id: 'share1', version: 'v1', policy: { general: null, grants: [] } });
});

it('leaves private run, edit and ownership controls out of a view-only link', () => {
  page({ role: 'view' });
  expect(host.textContent).toContain(sample.instructions);
  expect(host.textContent).not.toMatch(/Personal controls|Team controls|Manage access|Suggest changes|Edit instructions|Retire/);
});

it('lets an editor propose a version without changing access or publishing directly', async () => {
  page({ role: 'edit' });
  expect(host.textContent).toContain('Personal controls');
  expect(host.textContent).not.toMatch(/Manage access|Edit instructions/);
  await click('Suggest changes');
  const editor = host.querySelector('textarea')!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(editor, 'Check this week');
    editor.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Send suggestion');
  expect(post.mock.calls[0][2]).toEqual({ action: 'propose', id: 'share1', version: 'v1', name: sample.name, instructions: 'Check this week' });
});

it('approves the exact proposal and version reviewed by the owner', async () => {
  page({ owner: 'ada', role: 'owner', proposals: [{ author: 'bea', name: 'New plan', instructions: 'Plan next week', id: 'p1' }] });
  expect(host.textContent).toContain('Plan next week');
  await click('Approve and publish');
  expect(post.mock.calls[0][2]).toEqual({ action: 'approve', id: 'share1', version: 'v1', proposal: 'p1' });
});

it('refuses a stale form even before posting to the server', async () => {
  page({ owner: 'ada', role: 'owner', policy: { general: null, grants: [] } });
  await click('Manage access');
  await act(async () => {
    client.setQueryData(shareKey, { ...publication, version: 'v2' });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(button('Save access').disabled).toBe(true);
  expect(host.textContent).toContain('This agent changed');
  expect(post).not.toHaveBeenCalled();
});

it('keeps account changes from applying an in-progress review to another member', async () => {
  render(createElement(ShareAgent, { read: () => sample }));
  await click('Share');
  choose('General access', 'everyone');
  app.workspaceId = 'w2';
  await click('Publish');
  expect(post).not.toHaveBeenCalled();
});

it('shows an ownership offer on the shared agent list', () => {
  client.setQueryData(shareKey.slice(0, -1), [{ ...sample, transfer: 'ada' }]);
  render(createElement(SharedAgents));
  expect(host.textContent).toContain('Ownership offered');
  expect(host.textContent).not.toContain(sample.instructions);
});

it('requires a new review before an automatic refresh can alter either approval', async () => {
  page({ role: 'run', general: 'run' });
  expect(host.textContent).toMatch(/Team controls/);
  await act(async () => {
    client.setQueryData(shareKey, { ...publication, revision: 'r2', version: 'v2', instructions: 'Different instructions' });
    await new Promise(resolve => setTimeout(resolve, 0));
  });
  expect(host.textContent).toContain('Different instructions');
  expect(host.textContent).not.toMatch(/Team controls|Personal controls/);
  await click('I’ve reviewed this version');
  expect(host.textContent).toContain('Personal controls');
  expect(host.textContent).toContain('Team controls');
});

it('offers ownership only to a writer who can already see this publication', async () => {
  page({ owner: 'ada', role: 'owner', policy: { general: null, grants: [{ user: 'bea', role: 'view' }, { user: 'cal', role: 'view' }] } });
  expect([...select('New owner').options].map(opt => opt.value)).toEqual(['', 'bea']);
  choose('New owner', 'bea');
  await click('Offer ownership');
  expect(post.mock.calls[0][2]).toEqual({ action: 'transfer', user: 'bea', id: 'share1', version: 'v1' });
});

it('allows a designated writer with View to accept a transfer', async () => {
  page({ transfer: 'ada' });
  await click('Accept ownership');
  expect(post.mock.calls[0][2]).toEqual({ action: 'accept', id: 'share1', version: 'v1' });
});

it('clears a retired agent from open panels without fetching the retired record', async () => {
  page({ owner: 'ada', role: 'owner' });
  const requests = vi.spyOn(globalThis, 'fetch');
  await click('Retire shared agent');
  expect(post.mock.calls[0][2]).toEqual({ action: 'retire', id: 'share1', version: 'v1' });
  expect(requests).toHaveBeenCalledTimes(1);
  expect(client.getQueryData(shareKey)).toBeNull();
  // The query cache changes synchronously, but the detail panel is notified on a later tick.
  await vi.waitFor(() => expect(host.textContent).toContain('This shared agent has been retired.'));
  expect(host.textContent).not.toContain(sample.instructions);
  expect(app.navigate).toHaveBeenCalledWith({ kind: 'collection', collectionId: 'agents' });
});
