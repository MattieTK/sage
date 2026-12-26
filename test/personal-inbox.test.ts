// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentInbox } from '../src/ui/PersonalAgent';

const f = vi.hoisted(() => ({
  approve: vi.fn(), createBlock: vi.fn(),
  page: { id: 'shared', title: 'Team page' },
  log: [
    { kind: 'trigger', id: 'run', source: 'manual', at: 1 },
    { kind: 'tool', id: 'step', result: 'private tool output' },
    { kind: 'assistant', id: 'answer', text: 'Review #42 <img src="https://example.org">' },
  ],
}));
vi.mock('../src/ui/outliner/Outliner', () => ({}));
vi.mock('../src/ui/outliner/commands', () => ({}));
vi.mock('../src/ui/Connections', () => ({}));
vi.mock('../src/ui/Dialogs', () => ({ confirmDialog: f.approve }));
vi.mock('../src/client/app', () => ({ app: {
  workspaceId: 'w1', me: { id: 'ada' }, toast: vi.fn(),
  store: { pages: new Map(), page: () => f.page, livePages: () => [f.page] },
  ws: { createBlock: f.createBlock, pageTitle: () => f.page.title },
} }));
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey, enabled }: { queryKey: string[]; enabled?: boolean }) => ({
    data: enabled === false ? undefined : queryKey.includes('log') ? f.log :
      queryKey.includes('inbox') ? { instance: 'mine', log: f.log } : [{ instance: 'mine', agentId: 'planner', active: false }],
  }),
}));
afterEach(() => vi.unstubAllGlobals());

it('renders a private answer as text and shares only the reviewed draft after explicit confirmation', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  const click = (label: string) => act(async () => {
    [...host.querySelectorAll('button')].find(b => b.textContent?.includes(label))!.click();
  });
  const choose = (label: string, value: string) => act(() => {
    const select = [...host.querySelectorAll('select')].find(s => s.getAttribute('aria-label') === label)!;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  try {
    act(() => root.render(createElement(AgentInbox)));
    choose('My agent inbox', 'mine');
    await click('manual');
    expect(host.querySelector('img')).toBeNull();
    expect(f.createBlock).not.toHaveBeenCalled();
    await click('Publish to…');
    const draft = host.querySelector('textarea')!;
    expect(draft.value).toBe(f.log[2].text);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(draft, 'Review #42');
      draft.dispatchEvent(new Event('input', { bubbles: true }));
    });
    choose('Destination', 'page:shared');
    f.approve.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await click('Publish to workspace');
    expect(f.createBlock).not.toHaveBeenCalled();
    await click('Publish to workspace');
    expect(f.createBlock.mock.calls).toEqual([[{ pageId: 'shared' }, { text: 'Review #42' }]]);
  } finally {
    act(() => root.unmount());
  }
});
