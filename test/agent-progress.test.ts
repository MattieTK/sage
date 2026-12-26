// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { ChatItem } from '../src/ai/agent';
import type { AgentLogItem } from '../shared/agents';
import type { Page } from '../shared/types';
import { ChatMessages } from '../src/ui/AIPanel';
import { AgentActivity } from '../src/ui/AgentConsole';

// (only ModelText: both panels show a model's words, which mustn't be drawn with InlineText. See model-text.test.ts)
vi.mock('../src/ui/outliner/Inline', () => ({ ModelText: ({ text }: { text: string }) => text }));
vi.mock('../src/client/app', () => ({ app: { me: { id: 'ada' }, isLocal: () => false } }));
vi.mock('../src/ai/agent', () => ({}));
vi.mock('../src/ui/actions', () => ({}));
vi.mock('../src/ui/trash', () => ({}));
const status = { busy: false, log: [] as AgentLogItem[] };
const fullLog = vi.fn();
vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey, enabled }: { queryKey: unknown[]; enabled: boolean }) =>
    queryKey.includes('log') ? { data: enabled ? fullLog() : undefined } : { data: status },
}));

let root: Root;
let host: HTMLDivElement;
const click = (selector: string) => act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
const calls = (done: number): Extract<ChatItem, { kind: 'tool' }>[] => Array.from({ length: 9 }, (_, i) => ({
  kind: 'tool' as const, id: 'call-' + i, name: 'search', input: { query: 'Page ' + i },
  done: i < done, result: i < done ? 'Result ' + i : undefined,
}));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

it('folds multiple rounds into one bar per reply and preserves expanded details as calls finish', () => {
  const ask: ChatItem = { kind: 'user', text: 'Find my notes' };
  const render = (items: ChatItem[], busy = true) => act(() => root.render(createElement(ChatMessages, { items, busy })));
  const head = '.ai-tools-head';
  render([ask, ...calls(0)]);
  expect(host.querySelectorAll('.tool-cell.pending')).toHaveLength(9);
  expect(host.querySelector('.agent-step')).toBeNull();
  expect(host.textContent).toContain('0/9 tools');
  const partial = calls(4);
  partial[2].error = true;
  render([ask, ...partial]);
  expect(host.querySelectorAll('.tool-cell.done')).toHaveLength(3);
  expect(host.querySelectorAll('.tool-cell.failed')).toHaveLength(1);
  expect(host.textContent).toContain('4/9 tools · 1 failed');
  click(head);
  expect(host.querySelectorAll('.agent-step')).toHaveLength(9);
  click('.agent-step-head');
  expect(host.textContent).toContain('Result 0');
  const reply: ChatItem[] = [ask, ...calls(9), { kind: 'assistant', text: 'Checking once more' },
    { ...calls(1)[0], id: 'more' }, { kind: 'assistant', text: 'Found your notes.' }];
  render(reply, false);
  expect(host.querySelectorAll(head)).toHaveLength(1);
  expect(host.textContent).toContain('Result 0');
  expect(host.textContent).toContain('Checking once more');
  click(head);
  expect(host.textContent).not.toContain('Result 0');
  expect(host.textContent).not.toContain('Checking once more');
  expect(host.textContent).toContain('10 tool calls');
  expect(host.textContent).toContain('Found your notes.');
  render([...reply, ask, { ...calls(0)[0], id: 'new' }], false);
  expect(host.querySelectorAll(head)).toHaveLength(2);
  expect(host.querySelector('.pending')).toBeNull();
  expect(host.textContent).not.toContain('Thinking');
});

it('keeps a running background agent folded, fetches details on demand and leaves the answer visible', () => {
  const render = () => act(() => root.render(createElement(AgentActivity, { page: { id: 'planner' } as Page })));
  status.busy = true;
  status.log = [{ kind: 'trigger', at: 1, id: 't', source: 'manual', text: 'Plan' },
    ...calls(3).map(({ id, name, kind, done }) => ({ id, name, kind, done, hint: 'Project', at: 2 }))];
  fullLog.mockImplementation(() => status.log.map(s => ({ ...s, args: '{}', result: 'Project notes' })));
  render();
  expect(fullLog).not.toHaveBeenCalled();
  expect(host.querySelectorAll('.tool-cell.pending')).toHaveLength(6);
  expect(host.querySelector('.agent-run-head')?.getAttribute('aria-expanded')).toBe('false');
  click('.agent-run-head');
  click('.agent-step-head');
  expect(host.textContent).toContain('Project notes');
  expect(host.textContent).toContain('Full log');
  click('.agent-run-head');
  status.busy = false;
  status.log = [...status.log.map(s => s.kind === 'tool' ? { ...s, done: true } : s),
    { kind: 'assistant', id: 'answer', at: 3, text: 'Here is your plan.' }];
  render();
  expect(host.querySelectorAll('.tool-cell.done')).toHaveLength(9);
  expect(host.textContent).not.toContain('Project notes');
  expect(host.textContent).toContain('Here is your plan.');
});
