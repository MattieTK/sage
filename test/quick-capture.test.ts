// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { QuickCaptureHost } from '../src/ui/QuickCapture';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('backs out of the picker, resumes after dismissal, then captures the task exactly once', () => {
  app.workspaceId = 'capture-test';
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('local'), app.me, () => {});
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const click = (selector: string) => act(() => host.querySelector<HTMLButtonElement>(selector)!.click());
  const text = () => host.querySelector('textarea')!;
  // The browser sends cancel to the topmost modal dialog on Escape.
  const cancel = () => act(() => {
    host.querySelector('dialog')!.dispatchEvent(new Event('cancel', { cancelable: true }));
  });

  try {
    act(() => root.render(createElement(QuickCaptureHost)));
    click('.qc-fab');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text(), 'Water basil');
      text().dispatchEvent(new Event('input', { bubbles: true }));
    });
    click('.qc-task');
    click('[aria-label="Toggle timestamp prefix"]');
    click('.qc-dest-btn');
    expect(document.activeElement).toBe(host.querySelector('input'));
    cancel();
    expect(document.activeElement).toBe(text());
    expect(text().value).toBe('Water basil');
    cancel();
    expect(host.querySelector('dialog')).toBeNull();
    click('.qc-fab');
    expect(host.textContent).toContain('Draft resumed');
    expect(text().value).toBe('Water basil');
    act(() => {
      text().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
    });
    const page = app.ws.journal();
    expect(app.store.blocksOfPage(page.id)).toMatchObject([{ type: 'task', text: 'Water basil' }]);
    click('.qc-fab');
    expect(text().value).toBe('');
    expect(host.textContent).not.toContain('Discard');
    cancel();
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
