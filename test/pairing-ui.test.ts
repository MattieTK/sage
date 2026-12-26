// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CliPairing } from '../src/ui/CliPairing';
import { app } from '../src/client/app';

const account = {
  user: { id: 'u_1', email: 'ada@example.org' },
  workspaces: [{ id: 'w1', name: 'Studio', role: 'owner' }, { id: 'w2', name: 'Shared', role: 'reader' }],
};
const post = vi.fn();
let host: HTMLDivElement, root: Root, client: QueryClient;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
    if (init.method !== 'POST') return Response.json(account);
    post(path, init.headers, JSON.parse(String(init.body)));
    return Response.json({ ok: true });
  });
  history.replaceState(null, '', '/cli?code=ABCD-EFGH&scope=write&workspaceId=w1');
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
});
afterEach(() => {
  act(() => root.unmount());
  client.clear();
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  post.mockClear();
  history.replaceState(null, '', '/');
});
function render() {
  act(() => root.render(createElement(QueryClientProvider, { client }, createElement(CliPairing))));
}
const select = (id: string) => [...host.querySelectorAll('select')].find(el => el.id === 'cli-' + id)!;
function choose(id: string, value: string) {
  const el = select(id);
  act(() => { el.value = value; el.dispatchEvent(new Event('change', { bubbles: true })); });
}
const button = (text: string) => [...host.querySelectorAll('button')].find(el => el.textContent?.trim() === text)!;
const click = async (text: string) => act(async () => {
  button(text).click();
  await new Promise(resolve => setTimeout(resolve, 5));
});

it('only pre-fills the short code and requires a checked match, workspace and permission', async () => {
  client.setQueryData(['cli-consent'], account);
  render();
  expect(host.textContent).toContain(account.user.email);
  expect(host.querySelector<HTMLInputElement>('#cli-code')?.value).toBe('ABCD-EFGH');
  const access = select('access');
  expect(access.value).toBe('read');
  expect(post).not.toHaveBeenCalled();
  expect(button('Allow access').disabled).toBe(true);
  choose('workspace', 'w1');
  choose('access', 'write');
  choose('workspace', 'w2');
  expect(access.value).toBe('read');
  expect(access.options.length).toBe(1);
  expect(button('Allow access').disabled).toBe(true);
  act(() => host.querySelector<HTMLInputElement>('input[type=checkbox]')!.click());
  expect(button('Allow access').disabled).toBe(false);
  await click('Allow access');
  expect(post).toHaveBeenCalledWith('/api/cli', expect.objectContaining({ 'X-Sage-User': 'u_1' }),
    { userCode: 'ABCD-EFGH', decision: 'approve', scope: 'read', workspaceId: 'w2' });
  expect(host.textContent).toContain('Approved for Shared');
});

it('allows denial without a workspace or checkbox', async () => {
  client.setQueryData(['cli-consent'], account);
  render();
  await click('Deny');
  expect(post).toHaveBeenCalledWith('/api/cli', expect.anything(), { userCode: 'ABCD-EFGH', decision: 'deny' });
  expect(host.textContent).toContain('Connection denied');
});

it('asks for normal Sage sign-in before granting access to any workspace', async () => {
  const signIn = vi.spyOn(app, 'signIn').mockResolvedValue(undefined);
  vi.stubGlobal('fetch', async (path: string) => path === '/api/login-methods'
    ? Response.json({ methods: [{ id: 'github', label: 'GitHub', icon: 'ti-brand-github' }] })
    : Response.json({}, { status: 401 }));
  render();
  await vi.waitFor(async () => {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 5)); });
    expect(button('Continue with GitHub')).toBeTruthy();
  });
  expect(host.querySelector('#cli-access')).toBeNull();
  await click('Continue with GitHub');
  expect(signIn).toHaveBeenCalledWith('github');
});
