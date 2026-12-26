// @vitest-environment happy-dom
import { act, Component, createElement, Suspense, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { lazyWithRetry } from '../src/ui/Boundary';

const loads = { count: 0, fail: false };
const load = async () => {
  loads.count++;
  if (loads.fail) throw new Error('offline');
  return { default: ({ name }: { name: string }) => createElement('p', null, `hello ${name}`) };
};

let fallbacks = 0;
function Fallback() {
  fallbacks++;
  return createElement('p', null, 'waiting');
}

class Catch extends Component<{ children?: ReactNode }, { error: unknown }> {
  state = { error: null as unknown };
  static getDerivedStateFromError = (error: unknown) => ({ error });
  render = () => (this.state.error ? createElement('p', null, 'failed') : this.props.children);
}

beforeEach(() => {
  loads.count = 0;
  loads.fail = false;
  fallbacks = 0;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount() {
  const host = document.body.appendChild(document.createElement('div'));
  return { host, root: createRoot(host) };
}

it('renders a preloaded component in the same commit, without the fallback, on every mount', async () => {
  const Lazy = lazyWithRetry(load);
  await Lazy.preload();
  for (const name of ['one', 'two']) {
    const { host, root } = mount();
    // a sync act flushes one render: had it suspended, the fallback would be what's shown here
    act(() => root.render(createElement(Suspense, { fallback: createElement(Fallback) }, createElement(Lazy, { name }))));
    expect(host.textContent).toBe(`hello ${name}`);
    act(() => root.unmount());
  }
  expect(fallbacks).toBe(0);
  expect(loads.count).toBe(1);
});

it('still loads on demand without a preload, showing the fallback meanwhile', async () => {
  const Lazy = lazyWithRetry(load);
  const { host, root } = mount();
  act(() => root.render(createElement(Suspense, { fallback: createElement(Fallback) }, createElement(Lazy, { name: 'you' }))));
  expect(host.textContent).toBe('waiting');
  await act(async () => {});
  expect(host.textContent).toBe('hello you');
});

it('tries again on the next render after a preload that failed', async () => {
  const Lazy = lazyWithRetry(load);
  loads.fail = true;
  await expect(Lazy.preload()).resolves.toBeUndefined();
  loads.fail = false;
  const { host, root } = mount();
  await act(async () => root.render(createElement(Suspense, { fallback: createElement(Fallback) }, createElement(Lazy, { name: 'again' }))));
  expect(host.textContent).toBe('hello again');
  expect(loads.count).toBe(2);
});

it('shows a load that keeps failing to the error boundary, and loads afresh when it retries', async () => {
  // outside act: React renders again a few times after an error before it gives up (each render starts a fresh
  // load here), then the boundary shows it
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', false);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const Lazy = lazyWithRetry(load);
  loads.fail = true;
  const { host, root } = mount();
  const tree = (key: number) => createElement(Catch, { key }, createElement(Suspense, { fallback: createElement(Fallback) }, createElement(Lazy, { name: 'later' })));
  root.render(tree(0));
  await vi.waitFor(() => expect(host.textContent).toBe('failed'));
  const failed = loads.count;
  expect(failed).toBeGreaterThan(1);
  loads.fail = false;
  // what Boundary's "try again" does: a fresh subtree, which gets a fresh React.lazy rather than the failed one
  root.render(tree(1));
  await vi.waitFor(() => expect(host.textContent).toBe('hello later'));
  expect(loads.count).toBe(failed + 1);
  vi.mocked(console.error).mockRestore();
  root.unmount();
});
