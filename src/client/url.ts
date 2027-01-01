// Keeps the browser URL (TanStack Router history) in sync with the active panel's route.
import type { AnyRouter } from '@tanstack/react-router';
import { todayIso } from '../../shared/dates';
import { app, type Route } from './app';
import { openQuickCapture } from '../ui/QuickCapture';

export function routeToPath(r: Route): string {
  switch (r.kind) {
    case 'shared-agent':
      return '/shared-agents/' + r.workspace + '/' + r.id;
    case 'personal-agent':
      return '/my-agents/' + r.id;
    case 'page':
      return `/p/${r.pageId}${r.focus ? `?focus=${r.focus}` : ''}`;
    case 'journal':
      return !r.date || r.date === todayIso() ? '/' : `/j/${r.date}`;
    case 'collection': {
      const params = [r.viewId && `view=${r.viewId}`, r.q && `q=${encodeURIComponent(r.q)}`].filter(Boolean).join('&');
      return `/c/${r.collectionId}${params ? '?' + params : ''}`;
    }
    case 'search':
      return `/search${r.q ? `?q=${encodeURIComponent(r.q)}` : ''}`;
    case 'tasks':
      return '/tasks';
    case 'trash':
      return '/trash';
    case 'files':
      // `/files/…` (with a slash) is where the files themselves are served
      return `/files${r.file ? `?file=${encodeURIComponent(r.file)}` : ''}`;
    case 'graph':
      return '/graph';
    case 'settings':
      return `/settings${r.tab ? '/' + r.tab : ''}`;
    case 'plugin':
      return `/x/${encodeURIComponent(r.type)}`;
    default:
      return '/';
  }
}

export function pathToRoute(pathname: string, search: string): Route {
  const q = new URLSearchParams(search);
  const parts = pathname.split('/').filter(Boolean).map(decodeURIComponent);
  switch (parts[0]) {
    case 'shared-agents':
      if (parts.length === 3 && parts.slice(1).every(id => /^[\w-]+$/.test(id)))
        return { kind: 'shared-agent', workspace: parts[1], id: parts[2] };
      return { kind: 'collection', collectionId: 'agents' };
    case 'my-agents':
      if (/^[\w-]+$/.test(parts[1] ?? '')) return { kind: 'personal-agent', id: parts[1] };
      return { kind: 'settings', tab: 'agents' };
    case 'p':
      return { kind: 'page', pageId: parts[1], focus: q.get('focus') };
    case 'j':
      return { kind: 'journal', date: parts[1] };
    case 'c':
      return { kind: 'collection', collectionId: parts[1], viewId: q.get('view') ?? undefined, q: q.get('q') || undefined };
    case 'search':
      return { kind: 'search', q: q.get('q') ?? '' };
    case 'tasks':
      return { kind: 'tasks' };
    case 'trash':
      return { kind: 'trash' };
    case 'files':
      return { kind: 'files', file: q.get('file') ?? undefined };
    case 'graph':
      return { kind: 'graph' };
    case 'settings':
      return { kind: 'settings', tab: parts[1] };
    case 'x':
      return { kind: 'plugin', type: parts[1] };
    default:
      return { kind: 'journal', date: todayIso() };
  }
}

/** two paths into a collection that differ only in one search parameter */
function sameBut(a: string, b: string, param: string) {
  const strip = (path: string) => {
    const [p, search = ''] = path.split('?');
    const q = new URLSearchParams(search);
    q.delete(param);
    return p + '?' + q;
  };
  return a.startsWith('/c/') && strip(a) === strip(b);
}

/** the URL has been read once: later starts follow a workspace switch, whose route wins over the old URL */
let loaded = false;

export function startUrlSync(router: AnyRouter) {
  const history = router.history;
  const current = () => history.location.pathname + history.location.search;
  // URL -> app (initial load, browser back/forward). The address is the active panel's, so the browser's
  // Back and Forward step that panel through its own history when they land where it would go; anything
  // else (an address typed or kept from long ago) replaces what the panel shows.
  const fromUrl = (moved = false) => {
    if (history.location.pathname === '/capture') {
      const q = new URLSearchParams(history.location.search);
      openQuickCapture({ title: q.get('title') ?? undefined, text: q.get('text') ?? undefined, url: q.get('url') ?? undefined });
      history.replace('/');
      return;
    }
    const r = pathToRoute(history.location.pathname, history.location.search);
    const path = routeToPath(r);
    const panel = app.activePanel;
    if (panel.route.kind !== 'pick-page' && routeToPath(panel.route) === path) return;
    const previous = routeToPath(panel.route);
    if (moved && panel.back.length && routeToPath(panel.back[panel.back.length - 1]) === path) {
      if (app.back() === false) history.replace(previous);
      return;
    }
    if (moved && panel.fwd.length && routeToPath(panel.fwd[0]) === path) {
      if (app.forward() === false) history.replace(previous);
      return;
    }
    if (app.navigate(r, { replace: true }) === false) history.replace(previous);
    app.lastNavKind = 'history';
  };
  // Sync stops while a workspace opens. The first time, the URL is a deep link or a reload to restore.
  // After that, the URL still points into the workspace that was left, so the app's route replaces it.
  if (!loaded) fromUrl();
  else if (routeToPath(app.activePanel.route) !== current()) history.replace(routeToPath(app.activePanel.route));
  loaded = true;
  const unHistory = history.subscribe(({ action }: { action: { type: string } }) => {
    if (action.type === 'BACK' || action.type === 'FORWARD' || action.type === 'GO' || action.type === 'POP') fromUrl(true);
  });
  // app -> URL
  let shown = app.activePanel.id;
  const unApp = app.ui.subscribe(() => {
    const panel = app.activePanel;
    // Keep the last real address until the empty split has a destination.
    if (panel.route.kind === 'pick-page') return;
    const switched = panel.id !== shown;
    shown = panel.id;
    const path = routeToPath(panel.route);
    if (path === current()) return;
    // Clicking into another panel shows its address in place: an entry for it made Back load the other
    // panel's page into this one. Text typed in a collection's search box rewrites the entry it's typed in,
    // so Back leaves the collection in one step.
    if (switched || sameBut(path, current(), 'q')) history.replace(path);
    else history.push(path);
  });
  return () => {
    unHistory();
    unApp();
  };
}
