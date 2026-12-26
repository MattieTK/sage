// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { outliners } from '../src/ui/outliner/commands';
import { blockMenu } from '../src/ui/outliner/Outliner';
import { askAboutSelection, selectedLines, selectedWords, stageSelection } from '../src/ui/askSelection';
import { privateOutline } from '../src/client/private-outline';
import { agentState, ask, resetAgent, retryLast } from '../src/ai/agent';

const key = 'survey';
let pageId: string;
const requests: { messages: {role: string; content: string}[]; forwardedProps: {system: string} }[] = [];
const finish = () => new Response('data: {"type":"RUN_FINISHED","threadId":"t","runId":"r","finishReason":"stop"}\n\n', {
  headers: { 'Content-Type': 'text/event-stream' },
});

beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
  const collection = app.ws.createCollection({ name: 'Notes' });
  pageId = app.ws.createPage({ collectionId: collection.id, title: 'Survey' }).id;
  outliners.set(key, { pageId, rootId: null, includeRoot: false, rows: () => app.store.flatten(pageId, null, { skipCollapsed: true }) });
  app.ui.update({ selection: null, editing: null, aiOpen: false });
  app.ready.set(true);
  requests.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (_, init) => {
    requests.push(JSON.parse(init.body));
    return finish();
  }));
});
afterEach(() => {
  app.ready.set(false);
  outliners.delete(key);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('stages only visible, explicitly picked rows once, even when the menu sees a single root', () => {
  const a = app.ws.createBlock({ pageId }, { text: '**Shade**' });
  const b = app.ws.createBlock({ pageId, parentId: a.id }, { text: '[Count](https://example.org/private)' });
  const hidden = app.ws.createBlock({ pageId, parentId: b.id }, { text: 'Folded' });
  app.ws.updateBlock(b.id, { collapsed: true });
  const other = app.ws.createBlock({ pageId, parentId: a.id }, { text: 'Unselected' });
  app.select(key, [b.id, hidden.id, a.id]);
  app.agentDraft.set({ text: 'Compare' });
  const menu = blockMenu(b, key);
  menu.find(i => i.id === 'ask')!.run!();
  app.ws.updateBlock(a.id, { text: 'Revised' });
  expect(app.agentDraft.get()).toEqual({ text: 'Compare', selection: { pageId, title: 'Survey', lines: [
    { blockId: a.id, text: 'Shade', depth: 0 }, { blockId: b.id, text: 'Count', depth: 1 },
  ] } });
  expect(app.ui.get()).toMatchObject({ aiOpen: true, selection: null });
  expect(selectedLines(key, other)?.lines.map(l => l.text)).toEqual(['Unselected']);
  expect(fetch).not.toHaveBeenCalled();
});

it('sends the exact quote as user data, never as instructions or on a later turn', async () => {
  const block = app.ws.createBlock({ pageId }, { text: 'Private prefix and selected passage' });
  const selection = selectedWords({ blockId: block.id, quote: 'selected passage', at: 19, key, range: document.createRange() });
  stageSelection(selection);
  expect(await ask()).toBe('empty');
  expect(fetch).not.toHaveBeenCalled();
  app.agentDraft.update({ text: 'Explain' });
  await ask();
  expect(requests).toHaveLength(1);
  const message = requests[0].messages.at(-1)!;
  expect(message.role).toBe('user');
  expect(message.content).toContain('Explain');
  expect(JSON.parse(message.content.split('\n').at(-1)!)).toEqual(selection);
  expect(JSON.stringify(requests[0])).not.toContain('Private prefix');
  expect(requests[0].forwardedProps.system).not.toContain('selected passage');
  expect(app.agentDraft.get()).toEqual({ text: '' });
  expect(agentState.get().items[0]).toMatchObject({ kind: 'user', text: 'Explain', selection });
  await retryLast();
  expect(requests[1].messages.at(-1)?.content).toBe(message.content);
  app.agentDraft.set({ text: 'Next' });
  await ask();
  expect(JSON.stringify(requests[2])).not.toContain('selected passage');
  app.ready.set(false);
  expect(agentState.get().items).toEqual([]);
});

it('keeps offline and busy drafts local until explicitly sent, clears on workspace exit', async () => {
  const block = app.ws.createBlock({ pageId }, { text: 'Count' });
  const draft = { text: 'Check', selection: selectedLines(key, block) };
  app.agentDraft.set(draft);
  const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  expect(await ask()).toBe('offline');
  expect(app.agentDraft.get()).toEqual(draft);
  expect(fetch).not.toHaveBeenCalled();
  online.mockReturnValue(true);
  resetAgent();
  expect(app.agentDraft.get().selection).toBeUndefined();
  const pending = ask();
  app.agentDraft.set(draft);
  expect(await ask()).toBe('busy');
  await pending;
  expect(requests).toHaveLength(1);
  expect(requests[0].messages.at(-1)?.content).toBe('Check');
  expect(app.agentDraft.get()).toEqual(draft);
  app.ready.set(false);
  expect(app.agentDraft.get()).toEqual({ text: '' });
});

it('never stages a Personal Agent\'s private instructions for the shared chat', () => {
  const { key: own, ws, pageId: privatePage } = privateOutline('- Private standing instruction', () => {});
  const close = app.registerPrivateEditor(own, ws);
  outliners.set(own, { pageId: privatePage, rootId: null, includeRoot: false, rows: () => ws.store.flatten(privatePage) });
  try {
    const line = ws.store.flatten(privatePage)[0].block;
    app.select(own, [line.id]);
    expect(selectedLines(own)).toBeUndefined();
    expect(blockMenu(line, own).some(i => i.id === 'ask')).toBe(false);
    askAboutSelection(true);
    expect(app.agentDraft.get().selection).toBeUndefined();
  } finally {
    outliners.delete(own);
    close();
  }
});
