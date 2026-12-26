// Page history, in the page itself (as Thymer does it): a strip of versions above the title, one mark per version,
// as tall as the change it made, with a gap where a new day starts. Hover a mark to see what it changed; click,
// drag or use the arrow keys to read the page as it was then, with what that version added, edited and deleted
// marked. Restore puts the page back to that version in one undoable step.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Page } from '../../shared/types';
import { restoreWrites, storeAt, timeline, versionView, type Step, type Version, type VersionView } from '../../shared/history';
import { app, type Route } from '../client/app';
import { api, isOffline } from '../client/network';
import { useObservable } from '../client/observable';
import { Outliner } from './outliner/Outliner';
import { pageTitle } from './actions';
import { journalTitle, todayIso } from '../../shared/dates';
import { cx } from './util';

/** whether a panel shows the page itself, not zoomed into a line: there its history opens in place */
function showsPage(route: Route, pageId: string) {
  if (route.kind === 'page') return route.pageId === pageId && !route.focus;
  // a journal shows its day's page at the top, the reader's own (JournalView)
  if (route.kind === 'journal') return app.store.journalPage(route.date ?? todayIso(), app.sync.get().you?.id ?? app.me.id)?.id === pageId;
  return false;
}

export function openHistory(pageId: string, panelId = app.activePanel.id) {
  const u = app.ui.get();
  const idx = u.panels.findIndex((p) => p.id === panelId);
  const panel = idx >= 0 ? u.panels[idx] : app.activePanel;
  // elsewhere, open the page first; if the panel can't leave what it shows, there's nowhere to show the history
  if (!showsPage(panel.route, pageId) && app.navigate({ kind: 'page', pageId, focus: null }, { panel: idx >= 0 ? idx : undefined }) === false) return;
  app.ui.update({ history: { panelId: panel.id, pageId }, editing: null, selection: null });
}

export function closeHistory() {
  app.ui.update({ history: null });
}

const whoName = (actor: string) => {
  const m = app.members().find((x) => x.id === actor);
  if (m) return m.name;
  if (actor.startsWith('agent:')) return actor.split(':').pop() + ' (agent)';
  return actor || 'Someone';
};
const isAgent = (actor: string) => actor.startsWith('agent:') || !!app.members().find((x) => x.id === actor)?.isAgent;

const dayKey = (t: number) => new Date(t).toDateString();
const dayLabel = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(new Date(t).getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
const clock = (t: number) => new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
function when(s: Step) {
  const d = new Date(s.to);
  const today = dayKey(Date.now()) === dayKey(s.to);
  const yesterday = dayKey(Date.now() - 864e5) === dayKey(s.to);
  const day = today ? 'Today' : yesterday ? 'Yesterday' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  const a = clock(s.from);
  const b = clock(s.to);
  return `${day}, ${a === b ? a : `${a}–${b}`}`;
}
const PAGE_FIELD: Record<string, string> = { title: 'title', icon: 'icon', banner: 'banner', props: 'properties', docMode: 'layout', collectionId: 'collection', parentId: 'parent page', deleted: 'trash' };
function summary(s: Step) {
  const c = s.change;
  const parts: string[] = [];
  if (c.created) parts.push('Page created');
  // the first count says what it counts ("3 lines added, 1 edited")
  let named = false;
  const count = (n: number, noun: string, verb: string) => {
    if (!n) return;
    parts.push(`${n} ${named ? '' : n === 1 ? noun + ' ' : noun + 's '}${verb}`);
    named = true;
  };
  count(c.added, 'line', 'added');
  count(c.edited, 'line', 'edited');
  count(c.removed, 'line', 'deleted');
  if (c.tasks) parts.push(`${c.tasks} task${c.tasks === 1 ? '' : 's'} updated`);
  if (c.moved) parts.push(`${c.moved} line${c.moved === 1 ? '' : 's'} moved`);
  if (c.restyled) parts.push(`${c.restyled} line${c.restyled === 1 ? '' : 's'} restyled`);
  const fields = c.page.filter((f) => f !== 'deleted').map((f) => PAGE_FIELD[f] ?? f);
  if (fields.length) parts.push(`${fields.join(' and ')} changed`.replace(/^./, (x) => (parts.length ? x : x.toUpperCase())));
  if (c.page.includes('deleted')) parts.push(parts.length ? 'moved to or from the trash' : 'Moved to or from the trash');
  return parts.join(', ');
}

/** mark heights: the smallest change is still a mark, the biggest fills the strip; log-scaled so a burst of
    typing doesn't flatten every other version */
const MIN_H = 4;
const MAX_H = 28;

export function PageHistory({ page, panelId }: { page: Page; panelId: string }) {
  const local = app.isLocal();
  const q = useQuery({
    queryKey: ['versions', app.workspaceId, page.id],
    queryFn: () => api<Version[]>(`/api/workspaces/${app.workspaceId}/versions?page=${encodeURIComponent(page.id)}`),
    enabled: !local,
    refetchOnWindowFocus: true,
  });
  const versions = q.data;
  const steps = useMemo(() => (versions ? timeline(page.id, versions) : []), [versions, page.id]);
  // null follows the latest version, also when a refresh brings newer ones
  const [picked, setPicked] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [showChanges, setShowChanges] = useState(true);
  const readOnly = useObservable(app.readOnly);
  // open on the latest version, which is the page as it is, with its last changes marked
  const sel = steps.length ? Math.min(picked ?? steps.length - 1, steps.length - 1) : null;
  const setSel = (i: number) => setPicked(i === steps.length - 1 ? null : i);

  const step = sel !== null ? steps[sel] : undefined;
  const latest = sel === steps.length - 1;
  const view = useMemo<VersionView | null>(() => {
    if (!versions || !step || sel === null) return null;
    const v = versionView(page.id, versions, step.index, sel > 0 ? steps[sel - 1].index : -1, { showRemoved: showChanges });
    return showChanges ? v : { ...v, added: new Set(), edited: new Map(), removed: new Set() };
  }, [versions, step, sel, steps, page.id, showChanges]);

  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    bar.current?.focus({ preventScroll: true });
  }, []);
  // going anywhere else in the panel closes the history
  const route = useObservable(app.ui, (u) => u.panels.find((p) => p.id === panelId)?.route);
  const opened = useRef(route);
  useEffect(() => {
    if (route !== opened.current) closeHistory();
  }, [route]);

  const go = (i: number) => {
    if (steps.length) setSel(Math.max(0, Math.min(steps.length - 1, i)));
  };
  const keyRef = useRef({ sel, len: steps.length, go });
  keyRef.current = { sel, len: steps.length, go };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
      const u = app.ui.get();
      if (u.panels[u.active]?.id !== panelId || u.palette) return;
      if (document.querySelector('.modal, .popover, dialog[open]')) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"]')) return;
      const { sel: s, len, go: move } = keyRef.current;
      if (e.key === 'ArrowLeft') move((s ?? len) - 1);
      else if (e.key === 'ArrowRight') move((s ?? -1) + 1);
      else if (e.key === 'Home') move(0);
      else if (e.key === 'End') move(len - 1);
      else if (e.key === 'Escape') closeHistory();
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panelId]);

  const restore = () => {
    if (!versions || !step) return;
    const { page: patch, blocks } = restoreWrites(page.id, storeAt(versions, step.index), app.store);
    const label = when(step);
    const { change } = app.ws.record(() => {
      if (patch) app.ws.updatePage(page.id, patch);
      for (const b of blocks) app.ws.writeRaw('block', b.id, { ...b.f, updatedAt: Date.now(), updatedBy: app.ws.actor.id });
      if (!patch) app.ws.updatePage(page.id, {});
    });
    closeHistory();
    app.toast({ title: `Restored the version from ${label}`, kind: 'success', ttl: 8000, action: app.undoOnly(change) });
  };

  const shown = hover ?? sel;
  const info = shown !== null ? steps[shown] : undefined;
  const title = view?.page?.title ?? page.title;

  let status: React.ReactNode = null;
  if (local) status = 'History is kept by the sync server. Sync this workspace to keep its history.';
  else if (q.isLoading) status = 'Loading history…';
  else if (q.isError) status = isOffline(q.error) ? 'History needs a connection. It will load when you’re back online.' : `Couldn’t load the history: ${(q.error as Error).message}`;
  else if (!steps.length) status = 'No changes recorded for this page yet.';

  return (
    <>
      <div className="history-bar" ref={bar} tabIndex={-1} role="group" aria-label="Page history">
        <div className="history-top">
          <i aria-hidden="true" className="ti ti-history history-icon" />
          {status ? (
            <div className="history-status muted">{status}</div>
          ) : (
            <>
              <Strip steps={steps} sel={sel} onSelect={setSel} onHover={setHover} />
              <button className="icon-btn" title="Earlier version (←)" aria-label="Earlier version" disabled={!sel} onClick={() => go((sel ?? 0) - 1)}>
                <i aria-hidden="true" className="ti ti-chevron-left" />
              </button>
              <button className="icon-btn" title="Later version (→)" aria-label="Later version" disabled={latest} onClick={() => go((sel ?? 0) + 1)}>
                <i aria-hidden="true" className="ti ti-chevron-right" />
              </button>
            </>
          )}
          <button className="icon-btn" title="Close history (Esc)" aria-label="Close history" onClick={closeHistory}>
            <i aria-hidden="true" className="ti ti-x" />
          </button>
        </div>
        {!status && (
          <div className="history-info">
            <span className={cx('history-when', hover !== null && hover !== sel && 'preview')}>
              {info ? (
                <>
                  <b>{when(info)}</b>
                  <span className="muted">
                    {' · '}
                    {isAgent(info.actor) && <i aria-hidden="true" className="ti ti-robot" />} {whoName(info.actor)}
                    {summary(info) && ` · ${summary(info)}`}
                  </span>
                </>
              ) : null}
            </span>
            <span className="spacer" />
            <label className="history-toggle">
              <input type="checkbox" checked={showChanges} onChange={(e) => setShowChanges(e.target.checked)} /> Show changes
            </label>
            {!readOnly && (
              <button className="btn small primary" disabled={!step || latest} title={latest ? 'This is how the page is now' : undefined} onClick={restore}>
                Restore this version
              </button>
            )}
          </div>
        )}
      </div>
      {view && (
        <div className="history-version">
          <div className="page-head">
            <div className="page-title">
              <div>{page.journalDate ? journalTitle(page.journalDate) : title || pageTitle(page)}</div>
            </div>
          </div>
          <div style={{ marginTop: 14 }}>
            {view.store.flatten(page.id).length ? (
              <Outliner pageId={page.id} instanceKey={`history:${page.id}`} docMode={!!(view.page?.docMode ?? page.docMode)} version={view} hang />
            ) : (
              <div className="muted">The page was empty at this version.</div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

/** the versions as marks, scrubbed with the mouse (press and drag) and tapped on touch screens, where the
    strip scrolls sideways instead */
function Strip({ steps, sel, onSelect, onHover }: { steps: Step[]; sel: number | null; onSelect: (i: number) => void; onHover: (i: number | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const scrubbing = useRef(false);
  const max = useMemo(() => Math.max(1, ...steps.map((s) => s.size)), [steps]);
  const height = (size: number) => MIN_H + (MAX_H - MIN_H) * (Math.log1p(size) / Math.log1p(max));
  // a day's label sits under its first mark when there's room for it since the last one
  const marks = useMemo(() => {
    let lastLabelAt = -Infinity;
    let x = 0;
    return steps.map((s, i) => {
      const newDay = i > 0 && dayKey(s.to) !== dayKey(steps[i - 1].to);
      if (newDay) x += 6;
      const label = (i === 0 || newDay) && x - lastLabelAt >= 64 ? dayLabel(s.to) : null;
      if (label) lastLabelAt = x;
      x += 7;
      return { newDay, label };
    });
  }, [steps]);

  // start at the latest versions
  useLayoutEffect(() => {
    const el = ref.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [steps.length]);
  // keep the selected mark in view
  useEffect(() => {
    const el = ref.current;
    const t = sel !== null ? el?.querySelector<HTMLElement>(`[data-i="${sel}"]`) : null;
    if (!el || !t) return;
    const l = t.offsetLeft - el.scrollLeft;
    if (l < 12) el.scrollLeft = t.offsetLeft - 12;
    else if (l > el.clientWidth - 24) el.scrollLeft = t.offsetLeft - el.clientWidth + 24;
  }, [sel]);

  const at = (clientX: number) => {
    const el = ref.current!;
    let best = -1;
    let dist = Infinity;
    for (const t of el.querySelectorAll<HTMLElement>('[data-i]')) {
      const r = t.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - clientX);
      if (d < dist) {
        dist = d;
        best = Number(t.dataset.i);
      }
    }
    return best;
  };

  return (
    <div
      ref={ref}
      className="history-strip"
      onPointerDown={(e) => {
        if (e.pointerType !== 'mouse' || e.button !== 0) return;
        e.preventDefault();
        scrubbing.current = true;
        onHover(null);
        e.currentTarget.setPointerCapture(e.pointerId);
        const i = at(e.clientX);
        if (i >= 0) onSelect(i);
      }}
      onPointerMove={(e) => {
        if (e.pointerType !== 'mouse') return;
        const i = at(e.clientX);
        if (scrubbing.current) i >= 0 && onSelect(i);
        else onHover(i >= 0 ? i : null);
      }}
      onPointerUp={() => (scrubbing.current = false)}
      onPointerCancel={() => (scrubbing.current = false)}
      onPointerLeave={() => !scrubbing.current && onHover(null)}
      onClick={(e) => {
        // taps (touch, pen) select; the mouse already did on press
        if ((e.nativeEvent as PointerEvent).pointerType === 'mouse') return;
        const i = at(e.clientX);
        if (i >= 0) onSelect(i);
      }}
    >
      {steps.map((s, i) => (
        <div
          key={s.index}
          data-i={i}
          className={cx('h-tick', i === sel && 'sel', marks[i].newDay && 'new-day', isAgent(s.actor) && 'agent')}
          style={{ '--h': `${height(s.size).toFixed(1)}px` } as CSSProperties}
        >
          {marks[i].label && <span className="h-day">{marks[i].label}</span>}
        </div>
      ))}
    </div>
  );
}
