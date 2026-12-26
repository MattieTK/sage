import { storageNamespace } from '../../shared/identity';
import { SharedAgentPage } from './AgentSharing';
import { InboxButton } from './AgentInbox';
import { Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Boundary, lazyWithRetry } from './Boundary';
import type { Block, Page } from '../../shared/types';
import { todayIso, journalTitle } from '../../shared/dates';
import { app, type Panel as PanelT, type Route } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { pluginHost } from '../plugins/host';
import { panelObject } from '../plugins/api';
import { PageView, JournalStream } from './PageView';
import { CollectionView } from './views/CollectionView';
import { Outliner } from './outliner/Outliner';
import { EditBar } from './outliner/EditBar';
import { takeZoomAnchor, applyZoomAnchor } from './outliner/zoom';
import { InlineContext } from './outliner/Inline';
import { TasksView } from './TasksView';
import { SearchView } from './SearchView';
import { SplitPagePicker } from './SplitPagePicker';
import { JournalPlant } from './plant/JournalPlant';
import { openMenu } from './Menu';
import { cx, MOD } from './util';
import { pageTitle, pageIcon, aside } from './actions';

// Views opened now and then, whose code (Settings above all, with its forms and plugin manager) stays out of
// the first download. Each is fetched while the app is idle, so it opens at once, and offline, after that.
const SettingsView = lazyWithRetry(async () => ({ default: (await import('./Settings')).SettingsView }));
const PersonalAgentPage = lazyWithRetry(async () => ({ default: (await import('./PersonalAgent')).PersonalAgentPage }));
const FilesView = lazyWithRetry(async () => ({ default: (await import('./FilesView')).FilesView }));
const TrashView = lazyWithRetry(async () => ({ default: (await import('./TrashView')).TrashView }));
export function warmViews() {
  for (const v of [SettingsView, PersonalAgentPage, FilesView, TrashView]) void v.preload();
  // Settings → Data fetches the importers when an import starts
  void import('../../shared/import').catch(() => {});
}

export function Panels() {
  const ui = useObservable(app.ui, (u) => ({ panels: u.panels, active: u.active }));
  return (
    <div className={cx('panels', ui.panels.length > 1 && 'multi')}>
      {ui.panels.map((p, i) => (
        <PanelView key={p.id} panel={p} idx={i} active={i === ui.active} count={ui.panels.length} />
      ))}
    </div>
  );
}

function routeCrumbs(r: Route): { label: string; icon: string } {
  switch (r.kind) {
    case 'pick-page':
      return { label: 'New panel', icon: 'ti-layout-columns' };
    case 'shared-agent':
      return { label: 'Shared agent', icon: 'ti-user-share' };
    case 'personal-agent':
      return { label: 'Personal agent', icon: 'ti-lock' };
    case 'page': {
      const p = app.store.pages.get(r.pageId);
      return { label: pageTitle(p), icon: pageIcon(p) };
    }
    case 'collection':
      return { label: app.store.collection(r.collectionId)?.name ?? 'Collection', icon: app.store.collection(r.collectionId)?.icon ?? 'ti-folder' };
    case 'journal':
      return { label: journalTitle(r.date ?? todayIso()), icon: 'ti-calendar-event' };
    case 'search':
      return { label: 'Search', icon: 'ti-search' };
    case 'tasks':
      return { label: 'Tasks', icon: 'ti-checkbox' };
    case 'trash':
      return { label: 'Trash', icon: 'ti-trash' };
    case 'files':
      return { label: 'Files', icon: 'ti-files' };
    case 'settings':
      return { label: 'Settings', icon: 'ti-settings' };
    case 'graph':
      return { label: 'Graph', icon: 'ti-chart-dots-3' };
    case 'plugin':
      return { label: r.type, icon: 'ti-puzzle' };
    default:
      return { label: '', icon: 'ti-file' };
  }
}

function PanelView({ panel, idx, active, count }: { panel: PanelT; idx: number; active: boolean; count: number }) {
  const scroll = useRef<HTMLDivElement>(null);
  const crumb = useData(app.store, () => routeCrumbs(panel.route), [panel.route]);
  // a plugin's panel can name itself (panel.setTitle)
  const ownTitle = useObservable(pluginHost.panelTitles, (t) => (panel.route.kind === 'plugin' ? t[panel.id] : undefined));
  // a collection's search text travels in its route but isn't a place of its own: typing it keeps the scroll position
  const routeKey = JSON.stringify(panel.route.kind === 'collection' ? { ...panel.route, q: undefined } : panel.route);
  // Scroll memory: positions are remembered per route; back/forward restore them, new navigation starts at the top.
  const positions = useRef(new Map<string, number>());
  const current = useRef(routeKey);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const prev = current.current;
    current.current = routeKey;
    if (prev === routeKey) return;
    const restore = app.lastNavKind === 'history' ? positions.current.get(routeKey) : undefined;
    el.scrollTop = restore ?? 0;
    // content may grow after the first paint (references, queries): re-apply once it has rendered
    if (restore) requestAnimationFrame(() => (el.scrollTop = restore));
    // zooming out keeps the line you left where it was on screen
    const anchor = restore === undefined ? takeZoomAnchor(panel.id) : null;
    if (anchor && applyZoomAnchor(el, anchor)) requestAnimationFrame(() => applyZoomAnchor(el, anchor));
  }, [routeKey, panel.id]);
  const onScroll = () => {
    if (scroll.current) positions.current.set(current.current, scroll.current.scrollTop);
  };
  return (
    <div className={cx('panel', !active && count > 1 && 'inactive')} data-panel={idx} onMouseDownCapture={() => app.setActivePanel(idx)} onDragOver={(e) => e.dataTransfer.types.includes(`application/x-${storageNamespace}-page`) && e.preventDefault()} onDrop={(e) => {
      const id = e.dataTransfer.getData(`application/x-${storageNamespace}-page`);
      if (id) {
        e.preventDefault();
        app.openPage(id, { panel: idx });
      }
    }}>
      <div className="panel-top">
        {idx === 0 && (
          <button className="icon-btn mobile-only" title="Menu" aria-label="Open sidebar" onClick={() => app.toggleSidebar(true)}>
            <i aria-hidden="true" className="ti ti-menu-2" />
          </button>
        )}
        {idx === 0 && <InboxButton mobile />}
        <button className="icon-btn" title={`Back (${MOD}[)`} aria-label="Back" disabled={!panel.back.length} onClick={() => app.back(idx)} style={{ opacity: panel.back.length ? 1 : 0.35 }}>
          <i aria-hidden="true" className="ti ti-arrow-left" />
        </button>
        <button className="icon-btn" title={`Forward (${MOD}])`} aria-label="Forward" disabled={!panel.fwd.length} onClick={() => app.forward(idx)} style={{ opacity: panel.fwd.length ? 1 : 0.35 }}>
          <i aria-hidden="true" className="ti ti-arrow-right" />
        </button>
        <div className="crumbs">
          {count > 1 && (
            <span className="c">
              <i aria-hidden="true" className={'ti ' + crumb.icon} /> {ownTitle ?? crumb.label}
            </span>
          )}
        </div>
        {active && <EditBar />}
        <button className="icon-btn mobile-only" title="Search" aria-label="Search" onClick={() => app.ui.update({ palette: { mode: 'jump' } })}>
          <i aria-hidden="true" className="ti ti-search" />
        </button>
        <button
          className="icon-btn wide-only"
          title="Panel options"
          aria-label="Panel options"
          aria-haspopup="menu"
          onClick={(e) =>
            openMenu(
              e.currentTarget.getBoundingClientRect(),
              [
                { id: 'split', label: 'Split this panel', icon: 'ti-layout-columns', kbd: `${MOD}⇧\\`, run: () => app.splitPanel(idx) },
                { id: 'focus', label: app.ui.get().focusMode ? 'Exit focus mode' : 'Focus mode', icon: 'ti-maximize', kbd: `${MOD}⇧↵`, run: () => app.ui.update({ focusMode: !app.ui.get().focusMode }) },
                ...(idx + 1 < count ? [{ id: 'swap', label: 'Swap with next panel', icon: 'ti-arrows-exchange', run: () => app.swapPanel(idx) }] : []),
              ],
              { target: e.currentTarget },
            )
          }
        >
          <i aria-hidden="true" className="ti ti-layout-columns" />
        </button>
        {count > 1 && (
          <button className="icon-btn" title="Close panel" aria-label="Close panel" onClick={() => app.closePanel(idx)}>
            <i aria-hidden="true" className="ti ti-x" />
          </button>
        )}
      </div>
      <div className="panel-scroll" ref={scroll} onScroll={onScroll}>
        <Boundary area="This view" resetKey={routeKey}>
          <Suspense fallback={null}>
            {panel.route.kind === 'pick-page'
              ? <SplitPagePicker idx={idx} active={active} />
              : <RouteView route={panel.route} panelId={panel.id} />}
          </Suspense>
        </Boundary>
      </div>
      {active && panel.route.kind === 'journal' && <Boundary area="The journal plant" resetKey={routeKey}><JournalPlant /></Boundary>}
    </div>
  );
}

function RouteView({ route, panelId }: { route: Route; panelId: string }) {
  switch (route.kind) {
    case 'shared-agent':
      return <SharedAgentPage key={app.me.id + ':' + route.workspace + ':' + route.id} workspace={route.workspace} id={route.id} />;
    case 'personal-agent':
      return <PersonalAgentPage panelId={panelId} key={app.me.id + ':' + app.workspaceId + ':' + route.id} id={route.id} initialTitle={route.initialTitle} />;
    case 'page':
      return <PageView key={route.pageId + (route.focus ?? '')} pageId={route.pageId} focus={route.focus} panelId={panelId} />;
    case 'journal':
      return <JournalStream key={route.date} date={route.date ?? todayIso()} panelId={panelId} />;
    case 'collection':
      return <CollectionView key={route.collectionId} collectionId={route.collectionId} viewId={route.viewId} q={route.q} panelId={panelId} />;
    case 'search':
      return <SearchView q={route.q ?? ''} panelId={panelId} />;
    case 'tasks':
      return <TasksView panelId={panelId} />;
    case 'trash':
      return <TrashView />;
    case 'files':
      return <FilesView file={route.file} />;
    case 'settings':
      return <SettingsView tab={route.tab} />;
    case 'graph':
      return <GraphView />;
    case 'plugin':
      return <PluginPanel type={route.type} state={route.state} panelId={panelId} />;
    default:
      return null;
  }
}

// ---------------- plugin panel ----------------

function PluginPanel({ type, state, panelId }: { type: string; state: unknown; panelId: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const reg = useObservable(pluginHost.version, () => pluginHost.panelTypes.get(type));
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!reg || !el) return;
    el.innerHTML = '';
    setError(null);
    // The panel a plugin is given is its container with the panel's methods on it, so both shapes work:
    // Thymer's `(panel) => panel.getElement()…` and Sage's `(el, state, api) => el…`.
    const panel = Object.assign(el, panelObject(pluginHost, panelId, el)) as never;
    const setTitle = (t: string) => pluginHost.panelTitles.set({ ...pluginHost.panelTitles.get(), [panelId]: t });
    let cleanup: void | (() => void);
    try {
      cleanup = reg.fn(panel, state, { navigate: (id) => app.openPage(id), close: () => app.back(), setTitle });
    } catch (e) {
      pluginHost.report(reg.owner, e, `the “${type}” panel`, { quiet: true });
      setError((e as Error).message);
    }
    return () => {
      try {
        if (typeof cleanup === 'function') cleanup();
      } catch (e) {
        console.error(e);
      }
      const { [panelId]: _gone, ...rest } = pluginHost.panelTitles.get();
      pluginHost.panelTitles.set(rest);
    };
  }, [reg, state, panelId, type]);
  if (!reg) return <div className="page"><div className="empty-state">Panel “{type}” is provided by a plugin that isn’t loaded.</div></div>;
  return (
    <>
      {error && <div className="page"><div className="empty-state">“{pluginHost.nameOf(reg.owner)}” couldn’t draw this panel: {error}</div></div>}
      <div className="page wide" ref={ref} />
    </>
  );
}

// ---------------- graph ----------------

function GraphView() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const data = useData(
    app.store,
    () => {
      const pages = app.store.livePages().filter((p) => !p.journalDate);
      const byId = new Map(pages.map((p, i) => [p.id, i]));
      const byTitle = new Map(pages.map((p, i) => [p.title.toLowerCase(), i]));
      const edges: [number, number][] = [];
      const seen = new Set<string>();
      const addEdge = (a: number, b: number) => {
        if (a === b) return;
        const key = a < b ? `${a}:${b}` : `${b}:${a}`;
        if (seen.has(key)) return;
        seen.add(key);
        edges.push([a, b]);
      };
      pages.forEach((p, i) => {
        for (const b of app.store.blocksOfPage(p.id)) for (const t of app.store.refsOf(b.id)?.pages ?? []) {
          const j = byTitle.get(t.toLowerCase());
          if (j !== undefined) addEdge(i, j);
        }
        if (p.parentId) {
          const j = byId.get(p.parentId);
          if (j !== undefined) addEdge(i, j);
        }
      });
      return { pages, edges };
    },
    [],
  );
  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const ctx = cv.getContext('2d')!;
    const n = data.pages.length;
    // the layout runs in its own space; each frame is drawn fitted into the canvas, whatever its size, so a
    // narrow panel or a big graph never puts nodes or labels off the edge
    const pos = data.pages.map((_, i) => ({ x: Math.cos(i) * (100 + i * 3), y: Math.sin(i) * (100 + i * 3), vx: 0, vy: 0 }));
    const deg = new Array(n).fill(0);
    for (const [a, b] of data.edges) (deg[a]++, deg[b]++);
    const style = getComputedStyle(cv);
    const radius = (i: number) => 3 + Math.sqrt(deg[i]) * 2;
    const label = (i: number) => pageTitle(data.pages[i]).slice(0, 28);
    let fit = { k: 1, ox: 0, oy: 0 };
    let hover = -1;
    const draw = () => {
      const dpr = devicePixelRatio;
      const w = cv.clientWidth;
      const h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.font = `12px ${style.getPropertyValue('--font')}`;
      // fit the nodes, with room at the sides for labels; a label that would still run off one side goes on the
      // other, and only if neither has room is it shortened (fitting labels instead would squash the graph)
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const p of pos) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
      const mx = Math.min(80, w * 0.15);
      const my = 24;
      const k = n > 1 ? Math.min(1.5, (w - mx * 2) / Math.max(1, x1 - x0), (h - my * 2) / Math.max(1, y1 - y0)) : 1;
      fit = { k, ox: w / 2 - ((x0 + x1) / 2) * k, oy: h / 2 - ((y0 + y1) / 2) * k };
      const at = (p: { x: number; y: number }) => [p.x * k + fit.ox, p.y * k + fit.oy] as const;
      ctx.strokeStyle = style.getPropertyValue('--line-2');
      ctx.lineWidth = 1;
      for (const [a, b] of data.edges) {
        ctx.beginPath();
        ctx.moveTo(...at(pos[a]));
        ctx.lineTo(...at(pos[b]));
        ctx.stroke();
      }
      data.pages.forEach((_, i) => {
        const [x, y] = at(pos[i]);
        const r = radius(i);
        ctx.fillStyle = style.getPropertyValue('--accent');
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = style.getPropertyValue(i === hover ? '--fg' : '--fg-2');
        const right = w - 4 - (x + r + 3);
        const left = x - r - 3 - 4;
        let text = label(i);
        const room = ctx.measureText(text).width <= right ? right : Math.max(right, left);
        while (text.length > 1 && ctx.measureText(text).width > room) text = text.slice(0, -2) + '…';
        if (room === right) ctx.fillText(text, x + r + 3, y + 4);
        else ctx.fillText(text, x - r - 3 - ctx.measureText(text).width, y + 4);
      });
    };
    let frame = 0;
    let raf = 0;
    const tick = () => {
      for (let i = 0; i < n; i++)
        for (let j = i + 1; j < n; j++) {
          const dx = pos[i].x - pos[j].x;
          const dy = pos[i].y - pos[j].y;
          const d2 = dx * dx + dy * dy + 0.01;
          const f = 2400 / d2;
          pos[i].vx += dx * f * 0.05;
          pos[i].vy += dy * f * 0.05;
          pos[j].vx -= dx * f * 0.05;
          pos[j].vy -= dy * f * 0.05;
        }
      for (const [a, b] of data.edges) {
        const dx = pos[b].x - pos[a].x;
        const dy = pos[b].y - pos[a].y;
        pos[a].vx += dx * 0.004;
        pos[a].vy += dy * 0.004;
        pos[b].vx -= dx * 0.004;
        pos[b].vy -= dy * 0.004;
      }
      for (const p of pos) {
        p.vx -= p.x * 0.002;
        p.vy -= p.y * 0.002;
        p.x += p.vx *= 0.6;
        p.y += p.vy *= 0.6;
      }
      draw();
      if (frame++ < 400) raf = requestAnimationFrame(tick);
    };
    tick();
    // the node under the pointer, in the same fitted space the frame was drawn in
    const nodeAt = (e: MouseEvent) => {
      const r = cv.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      let best = -1;
      let bd = 20 * 20;
      pos.forEach((p, i) => {
        const d = (p.x * fit.k + fit.ox - x) ** 2 + (p.y * fit.k + fit.oy - y) ** 2;
        if (d < bd) (bd = d, (best = i));
      });
      return best;
    };
    const click = (e: MouseEvent) => {
      const i = nodeAt(e);
      if (i >= 0) app.openPage(data.pages[i].id, { aside: aside(e) });
    };
    const move = (e: MouseEvent) => {
      const i = nodeAt(e);
      cv.style.cursor = i >= 0 ? 'pointer' : '';
      if (i !== hover) (hover = i), draw();
    };
    const leave = () => {
      cv.style.cursor = '';
      if (hover !== -1) (hover = -1), draw();
    };
    const ro = new ResizeObserver(() => draw());
    ro.observe(cv);
    const mo = new MutationObserver(() => draw());
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'style', 'class'] });
    const darkMql = matchMedia('(prefers-color-scheme: dark)');
    const contrastMql = matchMedia('(prefers-contrast: more)');
    const onMedia = () => draw();
    darkMql.addEventListener('change', onMedia);
    contrastMql.addEventListener('change', onMedia);
    cv.addEventListener('click', click);
    cv.addEventListener('mousemove', move);
    cv.addEventListener('mouseleave', leave);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      darkMql.removeEventListener('change', onMedia);
      contrastMql.removeEventListener('change', onMedia);
      cv.removeEventListener('click', click);
      cv.removeEventListener('mousemove', move);
      cv.removeEventListener('mouseleave', leave);
    };
  }, [data]);
  return (
    <div className="page wide graph-page">
      <div className="page-title">Graph</div>
      <div className="muted small">{data.pages.length} pages · {data.edges.length} links · click a node to open it</div>
      <canvas ref={canvas} className="graph-canvas" />
    </div>
  );
}
