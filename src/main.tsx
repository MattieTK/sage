import { StrictMode, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HotkeysProvider } from '@tanstack/react-hotkeys';
import { createRootRoute, createRoute, createRouter, RouterProvider, Outlet } from '@tanstack/react-router';
import './styles.css';
import './app/app.css';
import { app } from './client/app';
import { useObservable } from './client/observable';
import { Home, Shell, SignInGate, warmLazyChunks } from './ui/Shell';
import { CliPairing } from './ui/CliPairing';
import { AppCrash } from './ui/Boundary';
import { pluginHost } from './plugins/host';
import { trackVisualViewport } from './client/media';
import { move } from './client/motion';
import { startUrlSync } from './client/url';
import { ApiError } from './client/network';
import { watchForUpdates } from './client/version';
import { startAnalytics } from './client/analytics';
import { homeLikely } from './home/load';
import { inApp } from './app/bridge';
import { readyInApp, startInApp } from './app/native';

// Requests fail fast with an ApiError the UI can explain (offline, Access ended, server said no) instead of
// pausing silently while offline; only transient server trouble is retried.
const retryable = (n: number, e: unknown) => n < 2 && e instanceof ApiError && (e.code === 'unreachable' || e.status >= 500);
const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 10_000, networkMode: 'always', retry: retryable },
    mutations: { networkMode: 'always', retry: false },
  },
});

/** back from signing in for the first time on this device: there's nothing to open until the server answers */
const signingIn = app.takeSigningIn() && !app.session.get().user;
// a first visit is likely to end on the homepage: fetch it while /api/me is asked, not after
if (!inApp && !signingIn && homeLikely(app.session.get(), location.pathname)) void Home?.preload();

function Root() {
  const session = useObservable(app.session);
  const ready = useObservable(app.ready);
  const account = useObservable(app.accountState);
  const workspaceId = app.workspaceId;
  const [booted, setBooted] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      // local-first: open this device's copy right away, then confirm who we are
      const cached = app.session.get();
      const id = cached.current ?? cached.workspaces[0]?.id;
      // a workspace kept only on this device needs no account, so it opens even when no one is signed in
      if (id && (cached.user || cached.workspaces.find((w) => w.id === id)?.local)) {
        await app.openWorkspace(id);
        setBooted(true);
      }
      const first = app.workspaceId === null;
      const state = await app.refreshAccount();
      const s = app.session.get();
      if (state === 'ok' && s.current && s.current !== app.workspaceId) await app.openWorkspace(s.current);
      // signed in with nothing on this device yet: the app arrives with its pages in it
      if (first && app.ready.get()) {
        await app.firstPages();
        if (live) await move('arrive', () => flushSync(() => setBooted(true)));
      } else setBooted(true);
    })().catch(() => setOpenFailed(true));
    // leaving, or hidden (a phone may discard a hidden tab without a pagehide): send edits now, not at the next pause
    const leave = () => app.leave();
    const hidden = () => document.visibilityState === 'hidden' && leave();
    window.addEventListener('pagehide', leave);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      live = false;
      window.removeEventListener('pagehide', leave);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  // signed out while working (the session expired, or was ended elsewhere): keep the local copy usable, ask to sign in again
  useEffect(() => {
    if (account === 'required' && ready && app.session.get().user)
      app.toast({ title: 'You’ve been signed out', message: 'Edits stay on this device. Sign in to sync them.', kind: 'error', ttl: 0, action: { label: 'Sign in', run: () => void app.signIn() } });
  }, [account, ready]);

  useEffect(() => {
    if (!ready) return;
    pluginHost.start();
    // code loaded on demand is fetched while idle, so the service worker has it before the network goes away
    const idle = window.requestIdleCallback ? window.requestIdleCallback(warmLazyChunks, { timeout: 5000 }) : window.setTimeout(warmLazyChunks, 3000);
    const stop = startUrlSync(router);
    readyInApp();
    return () => {
      pluginHost.stop();
      stop();
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle);
      else window.clearTimeout(idle);
    };
  }, [ready, workspaceId]);

  if (openFailed) return <div className="landing"><div className="boundary-card" role="alert">
    <div className="boundary-title">Sage couldn’t open the workspace</div>
    <p>Keep this browser’s site data intact. Check that you’re using HTTPS or localhost and that the device has free storage, then retry.</p>
    <button className="btn primary" onClick={() => location.reload()}>Retry</button>
  </div></div>;
  if (!booted) return signingIn ? <SignInGate state="unknown" hasWorkspaces={false} /> : null;
  if (!ready && app.switching) return null;
  if (!ready) return <SignInGate state={account} hasWorkspaces={session.workspaces.length > 0} />;
  return (
    <>
      <Shell />
      <Outlet />
    </>
  );
}

// A bookmarked guide should remain readable after starting a workspace. Ordinary visits to /
// still open the local replica first, and slide fragments and workspace deep links belong to the app.
const readingHome = __SAGE_HOME__ && location.pathname === '/' && /^#(guides|compare|hosting|install|knowledge|connections|agent-example|faq|product|write|organise|ahead|little|coming-from|top)$/.test(location.hash)
  && app.session.get().workspaces.length > 0;
// CLI consent uses a fresh account check, without opening replicas or starting plugins.
const pairing = location.pathname === '/cli' || location.pathname === '/cli/';
const rootRoute = createRootRoute({
  component: pairing ? CliPairing : readingHome ? () => <SignInGate state="required" hasWorkspaces readingHome /> : Root,
  errorComponent: AppCrash,
});
const anyRoute = createRoute({ getParentRoute: () => rootRoute, path: '$', component: () => null });
const indexRoute = createRoute({ getParentRoute: () => rootRoute, path: '/', component: () => null });
const router = createRouter({ routeTree: rootRoute.addChildren([indexRoute, anyRoute]), defaultErrorComponent: AppCrash });

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

trackVisualViewport();
startInApp();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <HotkeysProvider>
        <RouterProvider router={router} />
      </HotkeysProvider>
    </QueryClientProvider>
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/sw.js').catch(() => {});
if (import.meta.env.PROD) watchForUpdates();
if (!pairing) startAnalytics();
