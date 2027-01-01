// @vitest-environment happy-dom
import { act, createElement, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const fetched = { count: 0, fail: false };

const nobody = { user: null, workspaces: [] };
const someone = { id: 'u1', name: 'A', email: 'a@example.test', handle: 'a' };
const workspace = { id: 'w1', name: 'W', role: 'owner' as const };

beforeEach(() => {
  vi.resetModules();
  fetched.count = 0;
  fetched.fail = false;
  // a module that failed to load is evaluated again on the next import, as a chunk is fetched again in a browser
  vi.doMock('../src/home/Home', () => {
    fetched.count++;
    if (fetched.fail) throw new Error('offline');
    return { default: () => createElement('p', null, 'home') };
  });
  vi.stubGlobal('__SAGE_HOME__', true);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

/** the homepage as the sign-in gate renders it, in a build that has one */
async function shellHome() {
  const { Home } = await import('../src/ui/Shell');
  if (!Home) throw new Error('no homepage in this build');
  return Home;
}

function render(Home: Awaited<ReturnType<typeof shellHome>>) {
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const props = { hasWorkspace: false, busy: false, error: null, signIn() {}, tryLocal() {} };
  return { host, root, el: createElement(Suspense, { fallback: createElement('p', null, 'waiting') }, createElement(Home, props)) };
}

it('expects the homepage only for a first visit to / on a build that has one', async () => {
  const { homeLikely } = await import('../src/home/load');
  expect(homeLikely({ user: someone, workspaces: [] }, '/')).toBe(false);
  expect(homeLikely({ user: null, workspaces: [{ ...workspace, local: true }] }, '/')).toBe(false);
  expect(homeLikely({ user: someone, workspaces: [workspace] }, '/')).toBe(false);
  expect(homeLikely(nobody, '/w1/p/abc')).toBe(false);
  expect(homeLikely(nobody, '/')).toBe(true);
  vi.stubGlobal('__SAGE_HOME__', false);
  expect(homeLikely(nobody, '/')).toBe(false);
});

it('fetches the homepage again when it renders after an early fetch that failed', async () => {
  const Home = await shellHome();
  fetched.fail = true;
  await Home.preload();
  fetched.fail = false;
  const { host, root, el } = render(Home);
  await act(async () => root.render(el));
  expect(host.textContent).toBe('home');
  expect(fetched.count).toBe(2);
  await act(async () => root.unmount());
});

it('renders a homepage fetched early without first showing the fallback', async () => {
  const Home = await shellHome();
  await Home.preload();
  const { host, root, el } = render(Home);
  // a commit that suspended would show the fallback here, and React would hold the homepage back afterwards
  act(() => root.render(el));
  expect(host.textContent).toBe('home');
  await act(async () => root.unmount());
  expect(fetched.count).toBe(1);
});
