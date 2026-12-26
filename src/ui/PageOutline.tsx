// The outline of a page: its headings (or, on a page without any, its top-level lines), to find a section of
// a long page and jump to it. It marks the section you're reading, filters as you type, and a pick scrolls to
// the line and flashes it, unfolding what it's folded under. A popover under the page's ⋯ button on a
// desktop, a sheet on a phone (Popover decides).
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHotkey } from '@tanstack/react-hotkeys';
import { todayIso } from '../../shared/dates';
import { app } from '../client/app';
import { Observable, useObservable } from '../client/observable';
import { useMedia, TOUCH } from '../client/media';
import { Popover } from './Menu';
import { cx, keyboardOverlayOpen, MOD, composing } from './util';
import { crumbLabel } from './outliner/tokens';
import { outlinerKey } from './outliner/zoom';
import { revealLine } from './outliner/reveal';

export const OUTLINE_KEY = `${MOD}⇧O`;

/** The outline a panel shows: its page and, when zoomed in, the line. */
export function shownOutline(): { pageId: string; rootId: string | null } | null {
  const r = app.activePanel.route;
  if (r.kind === 'page') return app.store.page(r.pageId) ? { pageId: r.pageId, rootId: r.focus ?? null } : null;
  if (r.kind === 'journal') {
    const p = app.store.journalPage(r.date ?? todayIso(), app.me.id);
    return p ? { pageId: p.id, rootId: null } : null;
  }
  return null;
}

interface Open {
  pageId: string;
  rootId: string | null;
  key: string;
  x: number;
  y: number;
}
const state = new Observable<Open | null>(null);

/** Open the outline of what the active panel shows (a second press closes it). */
export function openOutline() {
  if (state.get()) return state.set(null);
  const at = shownOutline();
  if (!at) return;
  const panelEl = document.querySelectorAll<HTMLElement>('.panel')[app.ui.get().active];
  // under the page's ⋯ button (in a zoom, under the crumbs) while it's on screen; scrolled down a long page,
  // at the top of the panel, right-aligned to the page's column
  const box = panelEl?.querySelector('.panel-scroll')?.getBoundingClientRect();
  const col = panelEl?.querySelector('.page')?.getBoundingClientRect();
  let btn = panelEl?.querySelector('.title-menu, .zoom-crumbs')?.getBoundingClientRect();
  if (btn && box && (btn.top < box.top || btn.bottom > box.bottom)) btn = undefined;
  const width = 340;
  const right = Math.min(col?.right ?? Infinity, box?.right ?? innerWidth) - 8;
  const x = btn ? (btn.width > 60 ? btn.left : btn.right - width) : right - width;
  const y = btn ? btn.bottom + 4 : (box?.top ?? 80) + 8;
  state.set({ ...at, key: outlinerKey(app.activePanel.id, at.pageId, at.rootId), x, y });
}

export function closeOutline() {
  state.set(null);
}

export interface OutlineEntry {
  id: string;
  label: string;
  /** indent, from 0 */
  depth: number;
  /** position among all of the outline's lines, folded or not */
  at: number;
}

/** A page's headings, indented by level; with none, its top-level lines. */
export function outlineEntries(pageId: string, rootId: string | null): { entries: OutlineEntry[]; headings: boolean } {
  const all = app.store.flatten(pageId, rootId);
  const heads: OutlineEntry[] = [];
  all.forEach((r, at) => r.block.type === 'heading' && heads.push({ id: r.block.id, label: crumbLabel(r.block.text, 90), depth: (r.block.level ?? 1) - 1, at }));
  if (heads.length) {
    const top = Math.min(...heads.map((h) => h.depth));
    return { entries: heads.map((h) => ({ ...h, depth: h.depth - top })), headings: true };
  }
  const entries: OutlineEntry[] = [];
  all.forEach((r, at) => r.depth === 0 && entries.push({ id: r.block.id, label: crumbLabel(r.block.text, 90), depth: 0, at }));
  return { entries, headings: false };
}

/** The entry for the part of the outline at the top of the panel: the last one at or above the first line
    showing below the panel's top edge. Side-by-side columns break vertical monotonicity across DOM order,
    so scan in reading order for the first visible row instead of assuming sorted rects. */
function currentEntry(key: string, entries: OutlineEntry[], pageId: string, rootId: string | null): number {
  const rows = [...document.querySelectorAll<HTMLElement>('.row[data-key]')].filter((r) => r.dataset.key === key);
  const scroller = rows[0]?.closest<HTMLElement>('.panel-scroll');
  if (!rows.length || !scroller) return -1;
  const edge = scroller.getBoundingClientRect().top + 40;
  const first = rows.find((r) => r.getBoundingClientRect().bottom > edge) ?? rows[rows.length - 1];
  const id = first.dataset.id!;
  const at = app.store.flatten(pageId, rootId).findIndex((r) => r.block.id === id);
  let cur = -1;
  for (let i = 0; i < entries.length && entries[i].at <= at; i++) cur = i;
  return cur;
}

export function OutlineHost() {
  useHotkey('Mod+Shift+O', () => openOutline(), { ignoreInputs: false });
  const s = useObservable(state);
  // the panel moved on (another page, a zoom): the outline was for what it showed
  const route = useObservable(app.ui, (u) => u.panels[u.active]?.route);
  useEffect(() => {
    const at = shownOutline();
    if (state.get() && (!at || at.pageId !== state.get()!.pageId || at.rootId !== state.get()!.rootId)) state.set(null);
  }, [route]);
  if (!s) return null;
  return <OutlineView key={s.key} o={s} />;
}

function OutlineView({ o }: { o: Open }) {
  const touch = useMedia(TOUCH);
  const [q, setQ] = useState('');
  const { entries, headings } = useMemo(() => outlineEntries(o.pageId, o.rootId), [o.pageId, o.rootId]);
  const current = useMemo(() => currentEntry(o.key, entries, o.pageId, o.rootId), [o.key, entries]);
  const shown = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return entries.map((e, i) => ({ e, i })).filter(({ e }) => words.every((w) => e.label.toLowerCase().includes(w)));
  }, [entries, q]);
  const [active, setActive] = useState(() => Math.max(0, current));
  useEffect(() => setActive(q ? 0 : Math.max(0, shown.findIndex((x) => x.i === current))), [q]);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.querySelector('.outline-item.active')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // the palette or a dialog opened over the outline: Escape is theirs
      if (e.key !== 'Escape' || e.defaultPrevented || keyboardOverlayOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      closeOutline();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const jump = (e: OutlineEntry) => {
    closeOutline();
    revealLine(o.key, e.id, o.rootId);
  };
  const count = headings ? `${entries.length} heading${entries.length === 1 ? '' : 's'}` : `${entries.length} line${entries.length === 1 ? '' : 's'}`;
  return (
    <Popover x={o.x} y={o.y} width={340} onClose={closeOutline} className="outline-pop">
      <div className="outline-head">
        <input
          className="outline-filter"
          autoFocus={!touch}
          placeholder={headings ? 'Filter headings…' : 'Filter lines…'}
          value={q}
          aria-label="Filter the outline"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Escape') (e.preventDefault(), closeOutline());
            else if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(shown.length - 1, a + 1)));
            else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
            else if (e.key === 'Enter') {
              e.preventDefault();
              const x = shown[active];
              if (x) jump(x.e);
            }
          }}
        />
        <span className="outline-count">{count}</span>
      </div>
      <div className="outline-list" ref={list} role="listbox" aria-label="Outline">
        {!headings && entries.length > 0 && <div className="outline-note">No headings on this page: its top-level lines</div>}
        {shown.map(({ e, i }, n) => (
          <div
            key={e.id}
            role="option"
            aria-selected={n === active}
            aria-current={i === current ? 'location' : undefined}
            className={cx('outline-item', n === active && 'active', i === current && 'current')}
            style={{ paddingLeft: 10 + e.depth * 14 }}
            onMouseEnter={() => setActive(n)}
            onMouseDown={(ev) => ev.preventDefault()}
            onClick={() => jump(e)}
          >
            {e.label}
          </div>
        ))}
        {!shown.length && <div className="outline-note">{entries.length ? 'Nothing matches' : 'This page is empty'}</div>}
      </div>
    </Popover>
  );
}
