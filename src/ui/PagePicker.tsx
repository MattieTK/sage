// Choosing a page to move something to: keyboard-first, laid out as the palette is (a sheet from the top of
// a phone's screen, so the keyboard never covers it). Empty, it offers today's journal and the pages opened
// recently; typing narrows every page by title.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Page } from '../../shared/types';
import { todayIso } from '../../shared/dates';
import { app } from '../client/app';
import { Observable, useObservable } from '../client/observable';
import { useMedia, TOUCH } from '../client/media';
import { MenuList, selectable, type MenuItem } from './Menu';
import { matchScore } from '../../shared/jump';
import { pageIcon, pageTitle } from './actions';
import { keyboardOverlayOpen, composing } from './util';
import { preferListed } from '../../shared/archive';

interface PickReq {
  /** what the box asks, e.g. "Move 3 lines to…" */
  placeholder: string;
  /** what Enter does, shown in the footer */
  verb: string;
  /** pages that can't be picked (the page the lines are on; a page's own sub-pages) */
  exclude?: (p: Page) => boolean;
  resolve: (p: Page | null) => void;
  seq: number;
}

const req = new Observable<PickReq | null>(null);

/** Ask for a page. Resolves with null when dismissed. */
let seq = 0;
export function pickPage(o: Omit<PickReq, 'resolve' | 'seq'>): Promise<Page | null> {
  req.get()?.resolve(null);
  return new Promise((resolve) => req.set({ ...o, resolve, seq: ++seq }));
}

/** Pages matching what's typed, best first, by the matcher jump-to uses (`matchScore`): the kind of match
    decides, then a page opened recently, then the title, so the list is the same on every keystroke. Archived
    pages only when no other page matches, as in every picker (`preferListed`). */
export function matchPages(q: string, pages: Iterable<Page>, limit = 30): Page[] {
  const recent = new Map(app.recentPages().map((id, i) => [id, 30 - i]));
  const rank = (pool: Page[]) => {
    const hits: { p: Page; s: number; t: string }[] = [];
    for (const p of pool) {
      const t = pageTitle(p);
      const s = matchScore(q, t);
      if (s > 0) hits.push({ p, s: s + (recent.get(p.id) ?? 0), t });
    }
    return hits
      .sort((a, b) => b.s - a.s || a.t.localeCompare(b.t))
      .slice(0, limit)
      .map((h) => h.p);
  };
  const { hits, archived } = preferListed([...pages], rank);
  return hits.length ? hits : archived;
}

/** Nothing typed: today's journal, then the pages opened recently (most recent first, excluding archived). */
function startPages(exclude: (p: Page) => boolean): Page[] {
  const out: Page[] = [];
  const today = app.store.journalPage(todayIso(), app.me.id);
  if (today && !today.archivedAt) out.push(today);
  for (const id of app.recentPages()) {
    const p = app.store.page(id);
    if (p && p !== today && !p.archivedAt) out.push(p);
  }
  return out.filter((p) => !exclude(p)).slice(0, 12);
}

export function PagePickerHost() {
  const r = useObservable(req);
  if (!r) return null;
  return <PickerView key={r.seq} r={r} />;
}

function PickerView({ r }: { r: PickReq }) {
  const touch = useMedia(TOUCH);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const done = useCallback((p: Page | null) => {
    if (req.get() === r) req.set(null);
    r.resolve(p);
  }, [r]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // the palette or a dialog opened over the picker: Escape is theirs
      if (e.key !== 'Escape' || e.isComposing || keyboardOverlayOpen(box.current)) return;
      e.preventDefault();
      e.stopPropagation();
      done(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [done]);
  const items: MenuItem[] = useMemo(() => {
    const exclude = r.exclude ?? (() => false);
    const t = q.trim();
    const pages = t ? matchPages(t, (function* () { for (const p of app.store.livePages()) if (!exclude(p)) yield p; })()) : startPages(exclude);
    const out: MenuItem[] = [];
    if (!t && pages.length) out.push({ id: 'h-recent', head: true, label: 'Recent' });
    for (const p of pages) {
      const col = app.store.collection(p.collectionId)?.name;
      out.push({
        id: p.id,
        label: pageTitle(p),
        icon: pageIcon(p),
        dim: !!p.archivedAt,
        sub: p.archivedAt ? (col ? `${col} · Archived` : 'Archived') : col,
        run: () => done(p),
      });
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, r, done]);
  const sel = selectable(items);
  return (
    <>
      <div className="overlay dim" onMouseDown={() => done(null)} />
      <div ref={box} className="palette page-picker" role="dialog" aria-label={r.placeholder}>
        <input
          // on a touch screen a field that takes focus by itself raises the keyboard over the list
          autoFocus={!touch}
          placeholder={r.placeholder}
          value={q}
          onChange={(e) => (setQ(e.target.value), setActive(0))}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), done(null));
            else if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => (sel.length ? Math.min(sel.length - 1, a + 1) : 0)));
            else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
            else if (e.key === 'Enter') {
              e.preventDefault();
              sel[active]?.run?.();
            }
          }}
        />
        <div className="list">
          <MenuList items={items} active={active} onActive={setActive} onPick={(it) => it.run?.()} />
          {!items.length && <div className="muted" style={{ padding: 12 }}>{q.trim() ? 'No pages match' : 'Type to find a page'}</div>}
        </div>
        <div className="foot kbd-hint">
          <span><kbd>↵</kbd> {r.verb}</span>
          <span><kbd>esc</kbd> cancel</span>
        </div>
      </div>
    </>
  );
}
