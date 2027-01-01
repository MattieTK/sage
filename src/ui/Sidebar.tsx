import { storageNamespace } from '../../shared/identity';
import { SharedAgents } from './AgentSharing';
import { PersonalPages } from './PersonalPages';
import { InboxButton } from './AgentInbox';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Collection, Page } from '../../shared/types';
import { todayIso } from '../../shared/dates';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { NARROW, useMedia } from '../client/media';
import { pluginHost, type SidebarWidget } from '../plugins/host';
import { openMenu, type MenuItem } from './Menu';
import { openTagMenu } from './outliner/chips';
import { collectionMenu, sortPages } from './views/CollectionView';
import { pageMenu } from './PageView';
import { cx, initials, MOD, MOD_KEY, pressable } from './util';
import { pageTitle, pageIcon, aside, newPage, openJournal, signOut } from './actions';
import { promptDialog } from './Dialogs';
import { InvitationsButton } from './Invitations';
import { useStableOrder } from './stableOrder';
import { capList, pathTo, subPages, topLevel } from './sidebarList';
import { isListed, listedPagesIn } from '../../shared/archive';
import { AGENTS_COLLECTION } from '../../shared/agents';
import { Chevron, Collapse } from './Disclosure';
import { HomeHead, useAppNav } from '../app/AppBar';
import { chooseServer, inApp } from '../app/bridge';

const LS_OPEN = `${storageNamespace}.sidebar.open`;
const LS_STRIP = `${storageNamespace}.sidebar.strip`;
/** the width range a person can drag the sidebar to; dragging its edge left of FOLD_AT folds it */
const MIN_W = 180;
const MAX_W = 480;
const FOLD_AT = 90;

type StripShows = 'both' | 'collections' | 'pins';

function useOpenState() {
  const [open, setOpen] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem(LS_OPEN) ?? '{}');
    } catch {
      return {};
    }
  });
  const set = (k: string, v: (cur: boolean | undefined) => boolean) => {
    setOpen((o) => {
      const n = { ...o, [k]: v(o[k]) };
      localStorage.setItem(LS_OPEN, JSON.stringify(n));
      return n;
    });
  };
  const toggle = (k: string, def = true) => set(k, (cur) => !(cur ?? def));
  return [open, toggle, (k: string) => set(k, () => true)] as const;
}

/** what the folded strip lists once there are pins: a per-device choice, like Thymer's */
function useStripShows() {
  const [v, setV] = useState<StripShows>(() => (localStorage.getItem(LS_STRIP) as StripShows | null) ?? 'both');
  return [v, (n: StripShows) => (localStorage.setItem(LS_STRIP, n), setV(n))] as const;
}

/**
 * The sidebar, open or folded into a strip of icons (⌘\, the round button on its edge, or dragging its edge
 * very narrow). Both states render the same rows: folding hides the labels, so every icon stays where it was.
 */
export function Sidebar({ demo = false }: { demo?: boolean }) {
  const appNav = useAppNav() && !demo;
  const ui = useObservable(app.ui, (u) => ({ sidebar: u.sidebar, width: u.sidebarWidth }));
  const session = useObservable(app.session);
  const sync = useObservable(app.sync, (s) => ({ name: s.workspaceName }));
  // the journal has its own row at the top (⌘J), so it isn't listed again among the collections
  const collections = useData(app.store, () => app.store.liveCollections().filter((c) => c.kind !== 'journal'), []);
  const pins = useData(app.store, () => (app.store.setting<string[]>('pins') ?? []).map((id) => app.store.page(id)).filter((p): p is Page => !!p), []);
  // `allTags` builds its rows anew on every call. Read as strings, the list changes only when a tag or its
  // count does; as objects it never compared equal, so every keystroke re-rendered the whole sidebar.
  const tagKeys = useData(app.store, () => app.store.allTags().slice(0, 30).map((t) => `${t.count} ${t.tag}`), []);
  const tags = useMemo(() => tagKeys.map((k) => ({ tag: k.slice(k.indexOf(' ') + 1), count: Number(k.slice(0, k.indexOf(' '))) })), [tagKeys]);
  // only what the sidebar shows: a plugin's status item changes as you type, and that isn't the sidebar's business
  const reg = useObservable(pluginHost.ui, (r) => ({ sidebarItems: r.sidebarItems, widgets: r.widgets }));
  const route = useObservable(app.ui, (u) => u.panels[u.active]?.route);
  const [open, toggle, expand] = useOpenState();
  const [stripShows, setStripShows] = useStripShows();
  const [tip, setTip] = useState<Tip | null>(null);
  /** the width when a resize began: a drag that ends folded leaves the width to open to as it was */
  const resizing = useRef<number | null>(null);

  useEffect(() => {
    const move = (e: MouseEvent) => {
      if (resizing.current === null) return;
      if (e.clientX < FOLD_AT) app.ui.update({ sidebar: false });
      else app.ui.update({ sidebar: true, sidebarWidth: Math.max(MIN_W, Math.min(MAX_W, e.clientX)) });
    };
    const up = () => {
      if (resizing.current === null) return;
      if (!app.ui.get().sidebar) app.ui.update({ sidebarWidth: resizing.current });
      resizing.current = null;
      document.body.classList.remove('sidebar-resizing');
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, []);

  // a phone's sidebar is a drawer, away or open, and always whole; only a wide screen has the strip
  const narrow = useMedia(NARROW);
  const folded = !ui.sidebar && !narrow;
  // a fold or unfold moves the rows out from under the pointer
  useEffect(() => setTip(null), [folded]);

  const cur = session.workspaces.find((w) => w.id === session.current);
  const wsName = sync.name || cur?.name || 'Workspace';
  const agents = collections.find(c => c.id === AGENTS_COLLECTION);
  const showPins = pins.length > 0 && (!folded || stripShows !== 'collections');
  const showCollections = !folded || pins.length === 0 || stripShows !== 'pins';
  const activePage = route?.kind === 'page' ? route.pageId : undefined;
  // the pages the open page is a sub-page of, outermost first: their rows open so that it shows
  const activePath = useData(app.store, () => pathTo(activePage, (id) => app.store.page(app.store.page(id)?.parentId)?.id), [activePage]);
  // The lists of pages rank again when you go somewhere else, and hold still in between. They also rank once
  // when the workspace has caught up with the server: on a first sync pages arrive in batches, and holding
  // the order would list each batch above the last instead of by the collection's sort.
  // (once caught up, the selector is constant: a push going out and coming back doesn't re-render the sidebar)
  const [caughtUp, setCaughtUp] = useState<string | null>(null);
  const caughtUpNow = useObservable(app.sync, (s) => caughtUp === session.current || s.status === 'synced' || s.status === 'local');
  if (caughtUpNow && caughtUp !== session.current) setCaughtUp(session.current);
  const navKey = JSON.stringify([route ?? null, caughtUp === session.current]);

  // Folded, the rows are icons: their names show beside the strip on hover. The edge button always explains itself.
  const onOver = (e: React.MouseEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-tip]');
    if (!el || !(folded || el.hasAttribute('data-tip-always'))) return setTip(null);
    const r = el.getBoundingClientRect();
    setTip((t) => (t?.el === el ? t : { el, text: el.dataset.tip!, kbd: el.dataset.kbd, x: r.right + 8, y: r.top + r.height / 2 }));
  };
  const stripMenu = (e: React.MouseEvent) => {
    if (!folded || !pins.length || e.defaultPrevented) return;
    e.preventDefault();
    const opt = (id: StripShows, label: string): MenuItem => ({ id, label, icon: stripShows === id ? 'ti-check' : '', run: () => setStripShows(id) });
    openMenu(e, [opt('both', 'Show pins and collections'), opt('collections', 'Show collections'), opt('pins', 'Show pins')]);
  };

  return (
    <div className={cx('sidebar', folded && 'collapsed', !ui.sidebar && narrow && 'away')} style={{ '--sidebar-w': `${ui.width}px` } as React.CSSProperties} onMouseOver={onOver} onMouseLeave={() => setTip(null)} onMouseDown={() => setTip(null)}>
      <div className="sidebar-body">
        {appNav && <HomeHead />}
        <button type="button" className="ws-switch" disabled={demo} aria-haspopup={demo ? undefined : "menu"} data-tip={wsName} onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), workspaceMenu())}>
          <span className="avatar" aria-hidden="true">{initials(wsName)}</span>
          <span className="label">{wsName}</span>
          {!demo && <i className="ti ti-selector muted" aria-hidden="true" />}
        </button>
        <div className="sidebar-scroll" onScroll={() => setTip(null)} onContextMenu={stripMenu}>
          {/* the app has these in the bar along the bottom */}
          {!appNav && <>
            <button type="button" className={cx('nav-item', route?.kind === 'search' && 'active')} aria-keyshortcuts={`${MOD_KEY}+Shift+F`} data-tip="Search" data-kbd={`${MOD}⇧F`} onClick={() => app.navigate({ kind: 'search' })}><i aria-hidden="true" className="ti ti-search" /><span className="label">Search</span><span className="count kbd-hint" aria-hidden="true">{MOD}⇧F</span></button>
            <button type="button" className="nav-item" aria-keyshortcuts={`${MOD_KEY}+K`} data-tip="Jump to" data-kbd={`${MOD}K`} onClick={() => app.ui.update({ palette: { mode: 'jump' } })}><i aria-hidden="true" className="ti ti-arrow-up-right" /><span className="label">Jump to</span><span className="count kbd-hint" aria-hidden="true">{MOD}K</span></button>
            <button type="button" className={cx('nav-item', route?.kind === 'journal' && 'active')} aria-keyshortcuts={`${MOD_KEY}+J`} data-tip="Journal" data-kbd={`${MOD}J`} onClick={(e) => openJournal(todayIso(), e)}><i aria-hidden="true" className="ti ti-calendar-event" /><span className="label">Journal</span><span className="count kbd-hint" aria-hidden="true">{MOD}J</span></button>
            <button type="button" className={cx('nav-item', route?.kind === 'tasks' && 'active')} data-tip="Tasks" onClick={(e) => app.navigate({ kind: 'tasks' }, { aside: aside(e) })}><i aria-hidden="true" className="ti ti-checkbox" /><span className="label">Tasks</span></button>
          </>}
          {agents && <CollectionItem
            c={agents} folded={folded} open={!folded && !!open['c:agents']}
            toggle={() => toggle('c:agents', false)} all={!!open['all:agents']} toggleAll={() => toggle('all:agents', false)}
            unfold={() => (expand('c:agents'), app.toggleSidebar(true))}
            active={route?.kind === 'shared-agent' || route?.kind === 'personal-agent' || (route?.kind === 'collection' && route.collectionId === AGENTS_COLLECTION)}
            activePage={activePage} activePath={activePath} navKey={navKey}
          />}
          <InboxButton />
          {!demo && <InvitationsButton active={route?.kind === 'settings' && route.tab === 'account'} />}
          {!demo && <button type="button" className={cx('nav-item', route?.kind === 'agent' && 'active')} aria-keyshortcuts={`${MOD_KEY}+Shift+A`} data-tip="Ask the agent" data-kbd={`${MOD}⇧A`} onClick={() => app.ui.update({ aiOpen: !app.ui.get().aiOpen })}><i aria-hidden="true" className="ti ti-sparkles" /><span className="label">Ask the agent</span><span className="count kbd-hint" aria-hidden="true">{MOD}⇧A</span></button>}
          {reg.sidebarItems.map((s) => (
            <button type="button" key={s.id} className="nav-item" title={folded ? undefined : s.tooltip} data-tip={s.tooltip ?? s.label} onClick={s.onClick}><i aria-hidden="true" className={'ti ' + (s.icon ?? 'ti-puzzle')} /><span className="label">{s.label}</span></button>
          ))}

          {showPins && (
            <>
              {folded ? (
                <div className="nav-divider" />
              ) : (
                <div className="nav-section">
                  <button type="button" className="nav-section-toggle" aria-expanded={open.pins !== false} onClick={() => toggle('pins')}>
                    <Chevron open={open.pins !== false} /> Pinned
                  </button>
                </div>
              )}
              <Collapse open={folded || open.pins !== false} within={folded}>
                {pins.map((p) => <PageItem key={p.id} p={p} activeId={activePage} />)}
              </Collapse>
            </>
          )}

          {!folded && reg.widgets.map((w) => <Widget key={w.id} w={w} />)}

          {showCollections && (
            <>
              {folded ? (
                <div className="nav-divider" />
              ) : (
                <div className="nav-section">
                  <button type="button" className="nav-section-toggle" aria-expanded={open.collections !== false} onClick={() => toggle('collections')}>
                    <Chevron open={open.collections !== false} /> Collections
                  </button>
                  <span className="actions">
                    <button className="icon-btn" title="New collection" onClick={(e) => openMenu(e, newCollectionMenu())}><i aria-hidden="true" className="ti ti-plus" /></button>
                  </span>
                </div>
              )}
              <Collapse open={folded || open.collections !== false} within={folded}>
                {collections
                  .filter((c) => c.id !== AGENTS_COLLECTION && c.sidebar?.display !== 'hidden')
                  .map((c) => (
                    <CollectionItem
                      key={c.id}
                      c={c}
                      folded={folded}
                      open={!folded && (open['c:' + c.id] ?? true)}
                      toggle={() => toggle('c:' + c.id, true)}
                      all={!!open['all:' + c.id]}
                      toggleAll={() => toggle('all:' + c.id, false)}
                      // from the strip: open the sidebar with this collection's pages showing
                      unfold={() => (expand('c:' + c.id), app.toggleSidebar(true))}
                      active={route?.kind === 'collection' && route.collectionId === c.id}
                      activePage={activePage}
                      activePath={activePath}
                      navKey={navKey}
                    />
                  ))}
              </Collapse>
            </>
          )}

          {!folded && tags.length > 0 && (
            <>
              <div className="nav-section">
                <button type="button" className="nav-section-toggle" aria-expanded={!!open.tags} onClick={() => toggle('tags', false)}>
                  <Chevron open={!!open.tags} /> Tags
                </button>
              </div>
              <Collapse open={!!open.tags}>
                {tags.map((t) => (
                  <div
                    key={t.tag}
                    className="nav-item"
                    onClick={(e) => app.navigate({ kind: 'search', q: '#' + t.tag }, { aside: aside(e) })}
                    onContextMenu={(e) => (e.preventDefault(), openTagMenu(e, { tag: t.tag, el: e.currentTarget }))}
                  >
                    <i aria-hidden="true" className="ti ti-hash" /><span className="label" {...pressable('link')}>{t.tag}</span><span className="count">{t.count}</span>
                    <span className="actions" onClick={(e) => e.stopPropagation()}>
                      <button className="icon-btn" title="More" onClick={(e) => openTagMenu(e, { tag: t.tag, el: e.currentTarget.closest('.nav-item') as HTMLElement })}><i aria-hidden="true" className="ti ti-dots" /></button>
                    </span>
                  </div>
                ))}
              </Collapse>
            </>
          )}
          {folded ? <div className="nav-divider" /> : <div style={{ height: 10 }} />}
          <button type="button" className={cx('nav-item', route?.kind === 'graph' && 'active')} data-tip="Graph" onClick={(e) => app.navigate({ kind: 'graph' }, { aside: aside(e) })}><i aria-hidden="true" className="ti ti-chart-dots-3" /><span className="label">Graph</span></button>
          {!demo && <button type="button" className={cx('nav-item', route?.kind === 'files' && 'active')} data-tip="Files" onClick={(e) => app.navigate({ kind: 'files' }, { aside: aside(e) })}><i aria-hidden="true" className="ti ti-files" /><span className="label">Files</span></button>}
          <button type="button" className={cx('nav-item', route?.kind === 'trash' && 'active')} data-tip="Trash" onClick={(e) => app.navigate({ kind: 'trash' }, { aside: aside(e) })}><i aria-hidden="true" className="ti ti-trash" /><span className="label">Trash</span></button>
          {!demo && <button type="button" className={cx('nav-item', route?.kind === 'settings' && 'active')} data-tip="Settings" onClick={(e) => app.navigate({ kind: 'settings' }, { aside: aside(e) })}><i aria-hidden="true" className="ti ti-settings" /><span className="label">Settings</span></button>}
        </div>
      </div>
      <div
        className="sidebar-resize"
        onMouseDown={(e) => {
          e.preventDefault();
          resizing.current = app.ui.get().sidebarWidth;
          document.body.classList.add('sidebar-resizing');
        }}
        onDoubleClick={() => app.toggleSidebar(folded)}
      />
      <button
        className="sidebar-toggle"
        aria-label={folded ? 'Open sidebar' : 'Fold sidebar'}
        data-tip={folded ? 'Open sidebar' : 'Fold sidebar'}
        data-kbd={`${MOD}\\`}
        data-tip-always
        onClick={() => app.toggleSidebar(folded)}
      >
        <i aria-hidden="true" className="ti ti-chevron-left" />
      </button>
      {tip && (
        <div className="sidebar-tip" style={{ left: tip.x, top: tip.y }}>
          {tip.text}
          {tip.kbd && <kbd className="kbd-hint">{tip.kbd}</kbd>}
        </div>
      )}
    </div>
  );
}

interface Tip {
  el: HTMLElement;
  text: string;
  kbd?: string;
  x: number;
  y: number;
}

function Widget({ w }: { w: SidebarWidget }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    ref.current.innerHTML = '';
    let cleanup: void | (() => void);
    try {
      cleanup = w.render(ref.current, { refresh: () => pluginHost.ui.update({ widgets: pluginHost.ui.get().widgets.map((x) => (x.id === w.id ? { ...x, version: x.version + 1 } : x)) }) });
    } catch (e) {
      ref.current.textContent = String(e);
    }
    return () => {
      if (typeof cleanup === 'function') cleanup();
    };
  }, [w]);
  return (
    <>
      {w.title && <div className="nav-section"><i aria-hidden="true" className={'ti ' + (w.icon ?? 'ti-puzzle')} /> {w.title}</div>}
      <div ref={ref} style={{ padding: '0 8px', fontSize: 13.5 }} />
    </>
  );
}

function CollectionItem({ c, folded, open, toggle, all, toggleAll, unfold, active, activePage, activePath, navKey }: { c: Collection; folded: boolean; open: boolean; toggle: () => void; all: boolean; toggleAll: () => void; unfold: () => void; active: boolean; activePage?: string; activePath: string[]; navKey: string }) {
  const display = c.sidebar?.display ?? 'list';
  const ranked = useData(
    app.store,
    () => {
      if (!open || display === 'none' || c.kind === 'dynamic') return [] as Page[];
      // a sub-page is listed under its parent (the caret on its row), not among the collection's pages
      // archived pages aren't listed (shared/archive.ts); a sub-page of one that isn't archived lists at the top
      const ps = topLevel(listedPagesIn(app.store, c.id), (id) => isListed(app.store.page(id)));
      // titles read A to Z unless said otherwise; dates show the newest first
      const key = c.sidebar?.sortFieldId ?? 'modified';
      return sortPages(c, { sortFieldId: key, sortDir: c.sidebar?.sortDir ?? (key === 'title' ? 'asc' : 'desc') }, ps);
    },
    [c, open, display],
  );
  // Sorted by last edit (the default) or by title, the page you're writing in or renaming would jump on the
  // first keystroke. So the order is set when you arrive somewhere and then held: edits move nothing, a new
  // page goes first, and the page you edited takes its place when you open another. Date groups (display
  // "modified" / "created") are about when, so they keep sorting live.
  const ids = useMemo(() => ranked.map((p) => p.id), [ranked]);
  const held = useStableOrder(ids, `${navKey}|${c.sidebar?.sortFieldId}|${c.sidebar?.sortDir}|${display}`, () => false);
  const pages = useMemo(() => {
    if (display === 'modified' || display === 'created') return ranked;
    const byId = new Map(ranked.map((p) => [p.id, p]));
    return held.map((id) => byId.get(id)).filter((p): p is Page => !!p);
  }, [ranked, held, display]);
  // A long list shows its first pages, then "Show all". The open page stays in sight wherever it ranks:
  // its own row, or the row of the outermost page it's a sub-page of, which opens down to it.
  const list = useMemo(() => capList(pages, all, activePath[0] ?? activePage), [pages, all, activePath, activePage]);
  // "Show fewer" sits at the end of a long list. Folding it leaves "Show all" where the pointer is, when
  // the sidebar can scroll that far, rather than wherever the shorter list happens to end.
  const toggleRow = useRef<HTMLDivElement>(null);
  const toggleTop = useRef<number | null>(null);
  useLayoutEffect(() => {
    const row = toggleRow.current;
    const scroller = row?.closest('.sidebar-scroll');
    if (row && scroller && toggleTop.current !== null) scroller.scrollTop += row.getBoundingClientRect().top - toggleTop.current;
    toggleTop.current = null;
  }, [all]);
  const row = (p: Page) => <PageItem key={p.id} p={p} activeId={activePage} path={activePath} tree add={display === 'subpages'} nested />;
  const onClick = (e: React.MouseEvent) => app.navigate({ kind: 'collection', collectionId: c.id }, { aside: aside(e) });
  // a collection with nothing in it has nothing to fold, so it gets no chevron
  const anyPages = useData(app.store, () => c.kind === 'normal' && app.store.pagesIn(c.id).some(isListed), [c.id, c.kind]);
  const agents = c.id === 'agents' && !app.isLocal();
  const hasPages = (anyPages || agents) && display !== 'none';
  return (
    <>
      <div className={cx('nav-item', active && 'active')} data-tip={c.name} onClick={onClick} onDoubleClick={folded ? unfold : toggle} onContextMenu={(e) => (e.preventDefault(), openMenu(e, collectionMenu(c)))}>
        {hasPages ? (
          <button type="button" className="caret-btn" aria-expanded={open} aria-label={open ? `Hide ${c.name} pages` : `Show ${c.name} pages`} onClick={(e) => (e.stopPropagation(), folded ? unfold() : toggle())}><Chevron open={open} /></button>
        ) : (
          <span className="caret-btn empty" />
        )}
        <i aria-hidden="true" className={'ti ' + (c.icon ?? 'ti-folder')} />
        <span className="label" {...pressable('link')}>{c.name}</span>
        <span className="actions" onClick={(e) => e.stopPropagation()}>
          <button className="icon-btn" title="More" onClick={(e) => openMenu(e, collectionMenu(c))}><i aria-hidden="true" className="ti ti-dots" /></button>
          {c.kind === 'normal' && <button className="icon-btn" title={`New ${c.itemName ?? 'page'}`} onClick={() => newPage(c.id)}><i aria-hidden="true" className="ti ti-plus" /></button>}
        </span>
      </div>
      <Collapse open={open && hasPages} within={folded}>
        <div className="nav-children">
          {agents && app.me.role !== 'reader' && <PersonalPages sidebar />}
          {agents && open && <SharedAgents sidebar />}
          {display === 'modified' || display === 'created'
            ? groupByDate(list.rows, display).map(([g, ps]) => (
                <div key={g}>
                  <div className="muted" style={{ fontSize: 11.5, padding: '4px 8px 0', paddingLeft: 'calc(8px + var(--nav-step))' }}>{g}</div>
                  {ps.map(row)}
                </div>
              ))
            : list.rows.map(row)}
          {list.extra && (
            <>
              <div className="nav-skipped" />
              {row(list.extra)}
            </>
          )}
          {list.toggle && (
            <div
              ref={toggleRow}
              className="nav-item muted"
              onClick={() => {
                if (all) toggleTop.current = toggleRow.current?.getBoundingClientRect().top ?? null;
                toggleAll();
              }}
            >
              <span className="caret-btn empty" />
              <i aria-hidden="true" className={'ti ' + (list.toggle === 'all' ? 'ti-dots' : 'ti-chevron-up')} />
              <span className="label" {...pressable()}>{list.toggle === 'all' ? `Show all ${pages.length}` : 'Show fewer'}</span>
            </div>
          )}
        </div>
      </Collapse>
    </>
  );
}

function groupByDate(pages: Page[], mode: 'modified' | 'created'): [string, Page[]][] {
  const m = new Map<string, Page[]>();
  for (const p of pages) {
    const ts = mode === 'created' ? p.createdAt : p.updatedAt;
    const d = (Date.now() - ts) / 864e5;
    const g = new Date(ts).toDateString() === new Date().toDateString() ? 'Today' : d < 2 ? 'Yesterday' : d < 7 ? 'Previous 7 days' : d < 30 ? 'Previous 30 days' : 'Older';
    m.set(g, [...(m.get(g) ?? []), p]);
  }
  return [...m.entries()];
}

const NO_PAGES: Page[] = [];
const NO_PATH: string[] = [];

// `nested` rows sit under a collection and keep a caret's room even when they have no sub-pages, so their
// icons line up with each other and one level in from the collection's. `tree` rows show their sub-pages on
// a caret, and open by themselves when the open page (`path`: the pages above it) is among them; `add`
// offers a new sub-page. Memoized, and reading what it shows from the store itself: a long list re-renders
// the row that changed, not every row.
const PageItem = memo(function PageItem({ p, activeId, path = NO_PATH, tree, add, nested, depth = 0 }: { p: Page; activeId?: string; path?: string[]; tree?: boolean; add?: boolean; nested?: boolean; depth?: number }) {
  const onPath = !!tree && path.includes(p.id);
  const [open, setOpen] = useState(onPath);
  // opened by going to a sub-page, a row stays open until its caret closes it: moving on shifts nothing
  const [wasOnPath, setWasOnPath] = useState(onPath);
  if (wasOnPath !== onPath) {
    setWasOnPath(onPath);
    if (onPath) setOpen(true);
  }
  const kids = useData(app.store, () => (tree ? subPages(app.store, p.id) : NO_PAGES), [p.id, tree]);
  // a page without an icon of its own shows its collection's, which isn't part of `p`
  const icon = useData(app.store, () => pageIcon(p), [p]);
  return (
    <>
      <div
        className={cx('nav-item', activeId === p.id && 'active')}
        style={{ paddingLeft: `calc(8px + ${depth} * var(--nav-step))` }}
        data-tip={pageTitle(p)}
        onClick={(e) => app.openPage(p.id, { aside: aside(e) })}
        onAuxClick={(e) => e.button === 1 && app.openPage(p.id, { aside: true })}
        onContextMenu={(e) => (e.preventDefault(), openMenu(e, pageMenu(p)))}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData('text/plain', `[[${p.title}]]`);
          e.dataTransfer.setData(`application/x-${storageNamespace}-page`, p.id);
        }}
      >
        {tree && kids.length > 0 ? (
          <button type="button" className="caret-btn" aria-expanded={open} aria-label={open ? 'Hide sub-pages' : 'Show sub-pages'} onClick={(e) => (e.stopPropagation(), setOpen(!open))}><Chevron open={open} /></button>
        ) : nested ? (
          <span className="caret-btn empty" />
        ) : null}
        <i aria-hidden="true" className={'ti ' + icon} style={{ color: 'var(--fg-3)' }} />
        <span className="label" {...pressable('link')}>{pageTitle(p)}</span>
        {add && <span className="actions" onClick={(e) => e.stopPropagation()}><button className="icon-btn" title="New sub-page" onClick={() => newPage(p.collectionId, '', { parentId: p.id })}><i aria-hidden="true" className="ti ti-plus" /></button></span>}
      </div>
      <Collapse open={open && kids.length > 0}>
        {kids.map((k) => <PageItem key={k.id} p={k} activeId={activeId} path={path} tree add={add} nested depth={depth + 1} />)}
      </Collapse>
    </>
  );
});

export function newCollectionMenu(): MenuItem[] {
  return [
    {
      id: 'new',
      label: 'New collection',
      icon: 'ti-folder-plus',
      run: async () => {
        const name = await promptDialog({ title: 'New collection', label: 'Name', placeholder: 'e.g. Projects, Recipes, Reading list', confirmLabel: 'Create' });
        if (!name) return;
        const c = app.ws.createCollection({ name, icon: 'ti-folder' });
        app.navigate({ kind: 'collection', collectionId: c.id });
      },
    },
    {
      id: 'dyn',
      label: 'New dynamic collection',
      icon: 'ti-filter',
      run: () => {
        const c = app.ws.createCollection({ name: 'All pages', icon: 'ti-filter', kind: 'dynamic', views: [{ id: 'v1', label: 'All pages', type: 'table', sortFieldId: 'modified', sortDir: 'desc', fieldIds: [] }] });
        app.navigate({ kind: 'collection', collectionId: c.id });
        app.ui.update({ modal: { kind: 'collection', props: { collectionId: c.id } } });
      },
    },
    {
      id: 'tpl',
      label: 'From template: Projects board',
      icon: 'ti-layout-kanban',
      run: () => {
        const c = app.ws.createCollection({
          name: 'Projects',
          icon: 'ti-layout-kanban',
          itemName: 'Project',
          fields: [{ id: 'status', label: 'Status', type: 'choice', choices: [{ id: 'todo', label: 'To do', color: '#e9e9e7' }, { id: 'doing', label: 'Doing', color: '#fbe7cf' }, { id: 'done', label: 'Done', color: '#dcf0e1' }] }, { id: 'owner', label: 'Owner', type: 'user' }, { id: 'due', label: 'Due', type: 'datetime' }],
          views: [{ id: 'b', label: 'Board', type: 'board', groupFieldId: 'status', fieldIds: ['owner', 'due'] }, { id: 't', label: 'Table', type: 'table', fieldIds: ['status', 'owner', 'due'] }, { id: 'c', label: 'Calendar', type: 'calendar', dateFieldId: 'due' }],
        });
        app.navigate({ kind: 'collection', collectionId: c.id });
      },
    },
  ];
}

export function workspaceMenu(): MenuItem[] {
  const s = app.session.get();
  return [
    ...s.workspaces.map((w) => ({ id: w.id, label: w.name + (w.local ? ' (this device)' : ''), icon: w.id === s.current ? 'ti-check' : 'ti-building', run: () => w.id !== s.current && void app.openWorkspace(w.id).catch(() => app.toast({ title: `“${w.name}” didn’t open`, message: 'Its copy on this device couldn’t be read. Try again, or reload Sage.', kind: 'error' })) })),
    { id: 's', sep: true },
    {
      id: 'new',
      label: 'New workspace…',
      icon: 'ti-plus',
      // creating one takes a few seconds (the server sets it up and adds the tutorial): the dialog stays open until it's ready
      run: () =>
        void promptDialog({
          title: 'New workspace',
          label: 'Name',
          confirmLabel: 'Create',
          busyLabel: 'Creating…',
          validate: (v) => (v.trim() ? null : 'Give it a name'),
          submit: (v) => app.createCloudWorkspace(v.trim()).then((w) => app.openWorkspace(w.id)),
        }),
    },
    { id: 'settings', label: 'Settings…', icon: 'ti-settings', run: () => app.navigate({ kind: 'settings' }) },
    ...(inApp ? [{ id: 'server', label: 'Change server…', icon: 'ti-server', run: chooseServer }] : []),
    { id: 'reload', label: 'Reload', icon: 'ti-refresh', run: () => location.reload() },
    ...(s.user ? [{ id: 'logout', label: `Sign out ${s.user.email}`, icon: 'ti-logout', run: () => signOut() }] : []),
  ];
}
