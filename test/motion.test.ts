// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest';
import { move, paneMove } from '../src/client/motion';
import { NARROW } from '../src/client/media';

const root = document.documentElement;
const phone = (is: boolean) => vi.stubGlobal('matchMedia', (q: string) => ({ matches: is && q === NARROW, addEventListener() {}, removeEventListener() {} }));

/** the browser's side of a view transition, finished by hand */
function fakeTransitions() {
  const started: { finish: () => void }[] = [];
  Object.assign(document, {
    startViewTransition: (change: () => Promise<void>) => {
      let finish = () => {};
      const finished = new Promise<void>((r) => (finish = r));
      started.push({ finish });
      return { updateCallbackDone: Promise.resolve().then(change), ready: Promise.reject(new Error('skipped')), finished };
    },
  });
  return started;
}

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'startViewTransition');
  for (const k of ['motion', 'direction', 'moved']) delete root.dataset[k];
});

it('just makes the change where view transitions aren’t supported', async () => {
  const change = vi.fn();
  await move('sidebar', change);
  expect(change).toHaveBeenCalledOnce();
  expect(root.dataset.motion).toBeUndefined();
});

it('names the motion while it plays, and an overtaken one doesn’t clear the next one’s', async () => {
  const started = fakeTransitions();
  await move('sidebar', () => expect(root.hasAttribute('data-moved')).toBe(false));
  expect(root.dataset).toMatchObject({ motion: 'sidebar', direction: 'next' });
  expect(root.hasAttribute('data-moved')).toBe(true);
  await move('workspace', () => {}, 'prev');
  started[0].finish();
  await new Promise((r) => setTimeout(r));
  expect(root.dataset).toMatchObject({ motion: 'workspace', direction: 'prev' });
  started[1].finish();
  await new Promise((r) => setTimeout(r));
  expect(root.dataset.motion).toBeUndefined();
});

it('passes on a change that fails', async () => {
  fakeTransitions();
  await expect(move('workspace', () => Promise.reject(new Error('no storage')))).rejects.toThrow('no storage');
});

it('moves between the panes of Settings on a phone only', () => {
  const list = { kind: 'settings' } as const;
  const section = { kind: 'settings', tab: 'ai' } as const;
  phone(true);
  expect(paneMove(list, section)).toBe('next');
  expect(paneMove(section, list)).toBe('prev');
  expect(paneMove({ kind: 'journal' }, list)).toBeNull();
  expect(paneMove({ kind: 'page', pageId: 'p' }, { kind: 'page', pageId: 'q' })).toBeNull();
  // a swipe back is drawn by the browser
  window.dispatchEvent(Object.assign(new Event('popstate'), { hasUAVisualTransition: true }));
  expect(paneMove(section, list)).toBeNull();
  phone(false);
  expect(paneMove(list, section)).toBeNull();
});
