// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { addThread, threadOf } from '../shared/comments';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { Suggestion } from '../src/ui/comments/Suggestion';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('reviews the exact proposal, refuses a stale click and offers a safe copy without resolving', async () => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), app.me, () => {});
  const text = 'Three **terns**.';
  const suggest = 'Five **terns**!';
  const blockId = app.ws.createBlock({ pageId: app.ws.journal().id }, { text }).id;
  const c = addThread(app.ws, { blockId, suggest, text: 'Recount' });
  const card = document.createElement('div');
  const root = createRoot(card);
  const render = (readOnly = false) => act(async () => root.render(createElement(Suggestion, {
    thread: threadOf(app.store, c.id)!, readOnly, onResize: () => {},
  })));
  const button = (name: string) => Array.from(card.querySelectorAll('button')).find(b => b.textContent === name);
  const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
  const toast = vi.spyOn(app, 'toast').mockReturnValue('toast');
  try {
    await render();
    expect(card.querySelector('del')?.textContent).toBe('Three');
    expect(card.querySelector('ins')?.textContent).toBe('Five');
    expect(card.textContent).toContain('**terns**');
    const edited = text + ' One had a blue ring.';
    app.ws.updateBlock(blockId, { text: edited });
    await act(async () => button('Accept')!.click());
    expect(toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Suggestion not applied' }));
    await render();
    expect(button('Accept')).toBeUndefined();
    expect(card.textContent).toContain('One had a blue ring.');
    await act(async () => button('Copy suggestion')!.click());
    expect(copy).toHaveBeenCalledWith(suggest);
    expect(app.store.block(blockId)?.text).toBe(edited);
    expect(threadOf(app.store, c.id)?.open).toBe(true);
    await render(true);
    expect(card.querySelector('button')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
  }
});
