// The "Search in <collection>" box above a collection's views, and what the views show for it: the count,
// the highlights, and a line under a result whose match isn't on show. Matching itself is in shared/collectionSearch.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useDebouncer } from '@tanstack/react-pacer';
import { useHotkey } from '@tanstack/react-hotkeys';
import type { Collection, Field, Page, View } from '../../../shared/types';
import { excerpt, matchesAll, textTerms, unseenMatches } from '../../../shared/collectionSearch';
import { norm, pageParts } from '../../../shared/pagesearch';
import { app } from '../../client/app';
import { Observable, useObservable } from '../../client/observable';
import { displayText } from '../outliner/tokens';
import { FIELD_ICONS } from '../Properties';
import { MOD, composing } from '../util';

// ---------------- matching ----------------

/** what each page of the open workspace says, as its readers see it; built once per page until the store changes */
const parts = () => pageParts(app.store, app.members(), displayText);

/** the pages the search text matches */
export function searchPages(pages: Page[], q: string): Page[] {
  const terms = textTerms(q);
  if (!terms.length) return pages;
  const of = parts();
  return pages.filter((p) => matchesAll(of(p), terms));
}

// ---------------- one collection view's search ----------------

interface SearchScope {
  /** the text in effect (the panel's route carries it) */
  q: string;
  terms: string[];
  /** how many pages the view shows, of how many it would without the search */
  counts: Observable<{ shown: number; total: number } | null>;
  /** change the text in effect */
  apply(q: string): void;
}

const SearchContext = createContext<SearchScope>({ q: '', terms: [], counts: new Observable<{ shown: number; total: number } | null>(null), apply: () => {} });
export const SearchProvider = SearchContext.Provider;

/** A collection view's search. The text lives in its panel's route, as the view does, so it survives switching
    views and going back and forward, and a route to another collection starts without it. */
export function useSearchScope(collectionId: string, q: string, panelId?: string): SearchScope {
  const [counts] = useState(() => new Observable<{ shown: number; total: number } | null>(null));
  return useMemo(
    () => ({
      q,
      terms: textTerms(q),
      counts,
      apply: (next: string) => {
        const u = app.ui.get();
        const idx = panelId ? u.panels.findIndex((p) => p.id === panelId) : u.active;
        const r = u.panels[idx]?.route;
        // the panel may have gone elsewhere since the text was typed
        if (r?.kind !== 'collection' || r.collectionId !== collectionId || (r.q ?? '') === next) return;
        app.navigate({ ...r, q: next || undefined }, { replace: true, panel: idx });
      },
    }),
    [collectionId, q, panelId, counts],
  );
}

/** The box. What's typed shows at once; the view follows at a pause in typing. */
export function CollectionSearchBox({ c, panelId }: { c: Collection; panelId?: string }) {
  const { q, counts, apply } = useContext(SearchContext);
  const [text, setText] = useState(q);
  /** the text this box last put in effect: anything else arriving in `q` came from outside (back, forward, a link) */
  const applied = useRef(q);
  const input = useRef<HTMLInputElement>(null);
  const set = (v: string) => {
    applied.current = v.trim();
    apply(applied.current);
  };
  const debouncer = useDebouncer(set, { wait: 120 });
  useEffect(() => {
    if (q === applied.current) return;
    applied.current = q;
    debouncer.cancel();
    setText(q);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);
  const change = (v: string) => {
    setText(v);
    if (v.trim()) debouncer.maybeExecute(v);
    else (debouncer.cancel(), set(''));
  };

  // ⌘F goes to this box while its panel is the active one. From the box itself, it's the browser's own find.
  useHotkey(
    'Mod+F',
    (e) => {
      const u = app.ui.get();
      const el = input.current;
      if (!el || u.palette || u.modal || (panelId && u.panels[u.active]?.id !== panelId) || document.activeElement === el) return;
      e.preventDefault();
      el.focus();
      el.select();
    },
    { ignoreInputs: false, preventDefault: false, stopPropagation: false, conflictBehavior: 'allow' },
  );

  const n = useObservable(counts);
  const count = q && text.trim() && n ? `${n.shown.toLocaleString()} of ${n.total.toLocaleString()}` : '';
  // the count and × lie over the box's right end; the text field stops short of them, so the box never changes size
  const meta = useRef<HTMLSpanElement>(null);
  const [pad, setPad] = useState(0);
  useLayoutEffect(() => setPad(meta.current?.offsetWidth ?? 0), [count, text === '']);
  return (
    <div className="view-search-wrap collection-search">
      <i aria-hidden="true" className="ti ti-search" />
      <input
        ref={input}
        className="view-search"
        placeholder={c.id === 'agents' ? 'Search workspace agents' : `Search in ${c.name} by title, property or text`}
        aria-label={c.id === 'agents' ? 'Search workspace agents' : `Search in ${c.name}`}
        title={`Finds pages by the words in their title, properties and text (${MOD}F)`}
        style={pad ? { paddingRight: pad + 8 } : undefined}
        spellCheck={false}
        autoComplete="off"
        value={text}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === 'Enter') debouncer.flush();
          else if (e.key === 'Escape') {
            // first press clears, the next leaves the box
            if (text) change('');
            else e.currentTarget.blur();
          }
        }}
      />
      {text && (
        <span className="search-meta" ref={meta}>
          {count && <span className="search-count" aria-live="polite">{count}</span>}
          <button
            className="icon-btn"
            title="Clear search (Esc)"
            aria-label="Clear search"
            onClick={() => {
              change('');
              input.current?.focus();
            }}
          >
            <i aria-hidden="true" className="ti ti-x" />
          </button>
        </span>
      )}
    </div>
  );
}

/** in place of a view when the search matches none of its pages */
export function NoMatches({ c, view }: { c: Collection; view: View }) {
  const { q, apply } = useContext(SearchContext);
  return (
    <div className="empty-state">
      <div>
        Nothing in {c.name} matches <b>“{q}”</b>{view.query ? ' within this view’s filter' : ''}.
      </div>
      <button className="btn small" style={{ marginTop: 12 }} onClick={() => apply('')}>
        <i aria-hidden="true" className="ti ti-x" /> Clear search
      </button>
    </div>
  );
}

// ---------------- in the views ----------------

/** Why a page is among the results when nothing on show says so: the property or line that matched,
    as "Customer: Halcyon Health" or the line's text. Null when the view already shows every match. */
export function useSearchNote(): (page: Page, fields: readonly Field[], lines?: number) => { icon: string; text: string } | null {
  const { terms } = useContext(SearchContext);
  return (page, fields, lines = 0) => {
    if (!terms.length) return null;
    const unseen = unseenMatches(parts()(page), terms, { fields, lines });
    if (!unseen.length) return null;
    const f = unseen[0].field;
    return { icon: f ? (f.icon ?? FIELD_ICONS[f.type]) : 'ti-align-left', text: unseen.map((p) => excerpt(p, terms)).join(' · ') };
  };
}

/** that line, under a row's or card's title. `fields` and `lines` say what the view shows of the page. */
export function SearchNote({ page, fields, lines }: { page: Page; fields: readonly Field[]; lines?: number }) {
  const note = useSearchNote()(page, fields, lines);
  if (!note) return null;
  return (
    <div className="search-note" title={note.text}>
      <i aria-hidden="true" className={'ti ' + note.icon} />
      <span>{note.text}</span>
    </div>
  );
}

/** parts of a collection's page that aren't a result's text: its own head, tabs, filter and search box, and in
    the views their headers, counts and controls */
const NOT_RESULTS = '.page-head, .view-bar, .active-filter, .collection-search, .popover, thead, button:not(.board-title), input, textarea, .new-row, .empty-state, .cal-head, .cal-dow, .cal-day > .d, .board-col-head .n, .list-item .t .muted, .chip[title="Tasks done"]';

const highlights = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
const Highlight = (globalThis as unknown as { Highlight?: new () => { add(r: AbstractRange): void } }).Highlight;
/** every view body's matches: one registered highlight serves all open panels */
const painted = new Map<object, StaticRange[]>();

function publish() {
  if (!highlights || !Highlight) return;
  const h = new Highlight();
  let any = false;
  for (const ranges of painted.values()) for (const r of ranges) (h.add(r), (any = true));
  if (any) highlights.set('collection-search', h);
  else highlights.delete('collection-search');
}

function matchRanges(root: HTMLElement, terms: string[]): StaticRange[] {
  const out: StaticRange[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (n) =>
    n.nodeType === Node.TEXT_NODE ? NodeFilter.FILTER_ACCEPT : (n as Element).matches(NOT_RESULTS) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
  );
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const raw = node.textContent ?? '';
    const text = norm(raw);
    // offsets in the normalized text are offsets in the node only when normalizing kept its length
    if (text.length !== raw.length) continue;
    for (const t of terms) {
      for (let i = text.indexOf(t); i >= 0; i = text.indexOf(t, i + t.length)) out.push(new StaticRange({ startContainer: node, startOffset: i, endContainer: node, endOffset: i + t.length }));
    }
  }
  return out;
}

/** For a view: tells the box how many pages are shown, and highlights the matches in whatever the view renders
    inside `body` (CSS Custom Highlight API, so nothing in the DOM changes), again whenever that changes. */
export function useSearchResults(body: HTMLElement | null, shown: number, total: number) {
  const { terms, counts } = useContext(SearchContext);
  useLayoutEffect(() => counts.set({ shown, total }), [counts, shown, total]);
  const key = terms.join('\n');
  useEffect(() => {
    // one letter matches nearly everything: it filters, but marking every "a" on the page says nothing
    const words = key.split('\n').filter((t) => t.length > 1);
    if (!body || !highlights || !Highlight || !words.length) return;
    const owner = {};
    let frame = 0;
    const paint = () => {
      frame = 0;
      painted.set(owner, matchRanges(body, words));
      publish();
    };
    paint();
    const seen = new MutationObserver(() => (frame ||= requestAnimationFrame(paint)));
    seen.observe(body, { subtree: true, childList: true, characterData: true });
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
      painted.delete(owner);
      publish();
    };
  }, [body, key]);
}
