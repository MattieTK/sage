// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { pullRequestRecipe } from '../shared/recipes';
import type { GrantSettings } from '../shared/connections';
import { useGrantEditor } from '../src/ui/Connections';

const { post, approve, toast } = vi.hoisted(() => ({ post: vi.fn(), approve: vi.fn(), toast: vi.fn() }));
vi.mock('../src/client/app', () => ({ app: { me: { id: 'ada' }, workspaceId: 'w1', toast } }));
vi.mock('../src/client/network', () => ({ personalApi: () => post }));
vi.mock('../src/ui/Dialogs', () => ({ confirmDialog: approve }));
vi.mock('../src/ai/agent', () => ({ resetAgent: vi.fn() }));

function Editor({ data }: { data: GrantSettings }) {
  const tools = useGrantEditor(data, 'agent:private', () => {});
  return createElement('div', {}, tools.picker, createElement('button', { onClick: () => tools.save({}) }, 'Save'));
}

const example = { name: 'list_pull_requests', description: 'Open PRs', readOnly: true, schema: {}, version: 't1' };
const github = { id: 'gh1', name: 'GitHub', github: true, host: 'github.example', tools: [example] };
const data = { connections: [github], grants: [], version: 'prior' };
let host: HTMLDivElement, root: Root, client: QueryClient;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  client = new QueryClient();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  client.clear();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const render = (props: GrantSettings) => act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Editor, { data: props }))));
const click = (name: string) => act(async () => {
  Array.from(host.querySelectorAll('button')).find(b => b.textContent === name)!.click();
});
const input = (selector: string, value: string) => act(() => {
  const el = host.querySelector(selector) as HTMLInputElement;
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});

it('renders imported limits and asks before binding a recipe without granting raw calls', async () => {
  render(data);
  await click('Add recipe');
  const definition = structuredClone(pullRequestRecipe);
  definition.settings[0].maxItems = 2;
  definition.settings[1].default = 4;
  input('textarea', JSON.stringify(definition));
  expect(host.textContent).toContain('up to 2');
  expect(host.querySelector<HTMLInputElement>('input[type=number]')?.placeholder).toBe('4');
  input('select', 'gh1');
  input('input[placeholder="owner/repo, owner/other"]', 'Ada/Notes, Ada/App');
  expect(host.textContent).toContain('2 GitHub calls');
  approve.mockResolvedValueOnce(false);
  await click('Save');
  expect(approve).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('ada/notes, ada/app') }));
  expect(post).not.toHaveBeenCalled();
  approve.mockResolvedValueOnce(true);
  post.mockResolvedValueOnce(data);
  await click('Save');
  expect(JSON.parse(post.mock.calls[0][1].body)).toMatchObject({ version: data.version, grants: [], recipes: [
    { definition, version: 't1', connection: 'gh1', repositories: ['ada/notes', 'ada/app'], limit: 4 },
  ] });
});

it('requires reapproval after a tool change, allows removal and keeps invalid JSON local', async () => {
  render({ ...data, recipes: [{ definition: pullRequestRecipe, connection: 'gh1', version: 'stale', limit: 4, repositories: ['ada/notes'] }] });
  expect(host.textContent).toContain('This tool changed');
  await click('Save');
  expect(post).not.toHaveBeenCalled();
  input('textarea', '{"code":"unsupported"}');
  expect(host.textContent).toContain('Remove any extra fields');
  await click('Save');
  expect(post).not.toHaveBeenCalled();
  await click('Remove recipe');
  post.mockResolvedValueOnce(data);
  await click('Save');
  expect(JSON.parse(post.mock.calls[0][1].body).recipes).toEqual([]);
});
