// The Android app on a phone: the bar along the bottom, and what Home (the sidebar, as a screen of its own) opens with.
import { useLayoutEffect, useRef } from 'react';
import { todayIso } from '../../shared/dates';
import { app } from '../client/app';
import { useMedia, NARROW } from '../client/media';
import { useObservable } from '../client/observable';
import { openJournal } from '../ui/actions';
import { openQuickCapture } from '../ui/QuickCapture';
import { cx } from '../ui/util';
import { inApp } from './bridge';
import { Landscape } from './Landscape';

/** whether the app's own navigation stands in for the menu button, the + and the status bar */
export const useAppNav = () => useMedia(NARROW) && inApp;

export function AppBar() {
  const on = useAppNav();
  const { home, route } = useObservable(app.ui, (u) => ({ home: u.sidebar, route: u.panels[u.active]?.route }));
  const searching = useObservable(app.ui, (u) => u.palette?.mode === 'jump');
  const readOnly = useObservable(app.readOnly);
  const waiting = useObservable(app.sync, (s) => s.status === 'offline' || s.status === 'error' || s.status === 'paused');
  if (!on) return null;
  const here = (kind: string) => !home && !searching && route?.kind === kind;
  const go = (run: () => void) => () => {
    app.ui.update({ palette: null });
    app.toggleSidebar(false);
    run();
  };
  const item = (label: string, icon: string, current: boolean, run: () => void, note?: string) => (
    <button type="button" className={cx('app-tab', current && 'on')} aria-current={current ? 'page' : undefined} aria-description={note} onClick={run}>
      <i aria-hidden="true" className={'ti ' + icon + (current && icon !== 'ti-search' ? '-filled' : '')} />
      {note && <span className="app-tab-dot" aria-hidden="true" />}
      <span>{label}</span>
    </button>
  );
  return (
    <nav className="app-bar" aria-label="Sage">
      {item('Home', 'ti-home', home && !searching, () => (app.ui.update({ palette: null }), app.toggleSidebar(true)), waiting ? 'Changes are waiting to sync' : undefined)}
      {item('Today', 'ti-calendar-event', here('journal') && route?.kind === 'journal' && (!route.date || route.date === todayIso()), go(() => openJournal()))}
      {!readOnly && (
        <button type="button" className="app-new" aria-label="Quick capture" onClick={() => openQuickCapture({})}>
          <i aria-hidden="true" className="ti ti-plus" />
        </button>
      )}
      {item('Search', 'ti-search', searching || here('search'), () => app.ui.update({ palette: { mode: 'jump' } }))}
      {item('Tasks', 'ti-square-check', here('tasks'), go(() => app.navigate({ kind: 'tasks' })))}
    </nav>
  );
}

function greeting(hour: number) {
  return hour >= 5 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** the top of Home: the homepage's valley, and who it belongs to */
export function HomeHead() {
  const on = useAppNav();
  const name = useObservable(app.session, (s) => s.user?.name);
  const head = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // the sync state sits in its corner (`.statusbar` in app.css), from elsewhere in the page
    const el = head.current;
    if (!el) return;
    const size = new ResizeObserver(() => document.documentElement.style.setProperty('--home-h', el.offsetHeight + 'px'));
    size.observe(el);
    return () => size.disconnect();
  }, [on]);
  if (!on) return null;
  const now = new Date();
  return (
    <div className="app-home" ref={head}>
      <Landscape />
      <p>{now.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      <h1>{greeting(now.getHours())}{name ? `, ${name.split(' ')[0]}` : ''}</h1>
    </div>
  );
}
