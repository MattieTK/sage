import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useDebouncedValue } from '@tanstack/react-pacer';
import type { Block, Page } from '../../shared/types';
import { searchTerms, filteredFields } from '../../shared/query';
import { todayIso } from '../../shared/dates';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { Outliner } from './outliner/Outliner';
import { InlineContext } from './outliner/Inline';
import { QueryInput } from './QueryInput';
import { cx } from './util';
import { pageTitle, pageIcon, aside } from './actions';
import { useStableOrder, outlineOrder } from './stableOrder';
import { SearchPageRow } from './SearchPageRow';
import { TASK_FLAGS } from '../../shared/types';
import { isSaved, shownRecent } from '../../shared/searches';
import { rememberSearch, toggleSavedSearch, useRecentSearches, useSavedSearches } from '../client/searches';
import { SearchStart } from './SearchStart';
import { showLine } from './showLine';
import { LIVE_QUERY_UNSAFE, QUERY_DRAG_MIME, liveQueryLine } from './outliner/tokens';
import { ArchivedMatches, IncludeArchivedChip } from './archive';

type Row = { kind: 'page'; page: Page } | { kind: 'more'; label: string; open: boolean } | { kind: 'group'; page: Page; count: number } | { kind: 'block'; block: Block };

/** the most results of each kind (pages, lines) a search loads */
const LIMIT = 500;
/** When lines matched as well, the pages shown before them: a property many pages share (a customer, a
    status) matches hundreds, and the lines would be buried under them. */
const PAGE_CAP = 10;

const counted = (n: number, noun: string) => `${n.toLocaleString()} ${noun}${n === 1 ? '' : 's'}${n > LIMIT ? ` (showing ${LIMIT})` : ''}`;

const CHIPS: [string, string][] = [
  ['@page', 'Pages'],
  ['@todo', 'Open tasks'],
  ['@done', 'Done'],
  ['@heading', 'Headings'],
  ['@modified_at >= "last week"', 'Changed this week'],
];

const quoteName = (s: string) => (/[\s"().=<>]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/** The query language as a person reads it: what each filter does, grouped, each one a chip that starts a
    query with it. The examples about collections use one of this workspace's, when there is one. */
function queryGuide(): { label: string; items: [string, string][] }[] {
  const c = app.store.liveCollections().find((x) => x.kind === 'normal' && x.fields.some((f) => f.type === 'choice' && f.choices?.length));
  const f = c?.fields.find((x) => x.type === 'choice' && x.choices?.length);
  const coll = c ? quoteName(c.name) : 'Projects';
  const prop = c && f ? `@${coll}.${quoteName(f.label)}=${quoteName(f.choices![0].label)}` : '@Projects.Status="In progress"';
  return [
    { label: 'Text', items: [['words', 'lines with all of them'], ['"exact phrase"', ''], ['#tag', ''], ['a OR b', ''], ['NOT word', ''], ['(a OR b) c', '']] },
    {
      label: 'Tasks',
      items: [['@task', 'any task'], ['@todo', 'open'], ['@done', 'finished'], ['@due', 'with a date'], ['@overdue', ''], ['@scheduled', 'on a journal day'], ['@assigned', ''], ['@unassigned', ''], ...TASK_FLAGS.filter((x) => !['todo', 'done'].includes(x.status)).map((x) => ['@' + x.query, ''] as [string, string])],
    },
    { label: 'People', items: [['@me', 'mentions me'], ['@modified_by=@me', 'last changed by me']] },
    { label: 'Dates', items: [['@today', ''], ['@tomorrow', ''], ['@thisweek', ''], ['@"next monday"', ''], ['@due <= today', ''], ['@created_at >= "last week"', ''], ['@modified_at = today', '']] },
    { label: 'Pages', items: [['@page', 'pages, not lines'], [`@${coll}`, 'in a collection'], [prop, 'by a property'], ['@linkto="Page title"', 'linking to a page'], ['@heading', ''], ['@archived', 'only archived pages']] },
    { label: 'Order', items: [['@sort=due', 'soonest first'], ['@sort=modified', 'last changed first'], ['@sort=created', 'newest first'], ['@sort=title', 'A to Z'], ['@sort=due:desc', 'the other way round']] },
  ];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const tokenRe = (tok: string) => new RegExp(`(^|\\s)${escapeRe(tok)}(?=\\s|$)`);

function hasToken(q: string, tok: string) {
  return tokenRe(tok).test(q);
}

export function SearchView({ q: initial, panelId }: { q: string; panelId: string }) {
  const [q, setQ] = useState(initial);
  useEffect(() => setQ(initial), [initial]);
  const [debounced] = useDebouncedValue(q, { wait: 120 });
  const version = useData(app.store, () => app.store.version, []);
  // archived pages are left out unless asked for here or the query says @archived (shared/archive.ts)
  const [withArchived, setWithArchived] = useState(false);
  // plain words find pages as well as lines: by title, and by what their properties say (mode 'search')
  const res = useMemo(() => (debounced.trim() ? app.ws.query(debounced, { limit: LIMIT, mode: 'search', includeArchived: withArchived }) : null), [debounced, version, withArchived]);
  // the query's positive words, phrases and tags, for highlighting and ranking
  const words = useMemo(() => searchTerms(debounced).filter((t) => t.length > 1), [debounced]);
  // the properties the query filters on, per collection: a result shows them first
  const named = useMemo(() => new Map(app.store.liveCollections().map((c) => [c.id, filteredFields(debounced, c)])), [debounced, version]);

  // rank once per query: pages come ranked by the query (title matches first, then matches in properties,
  // then the most recently changed), page groups by title match and recency. After that the order holds
  // while you edit results, and a line that stops matching stays put until the query changes, so ticking
  // a task or making a line a task doesn't move it.
  const lw = useMemo(() => words.map((w) => w.toLowerCase()), [words]);
  const titleHit = (p: Page | undefined) => (p && lw.length ? lw.filter((w) => pageTitle(p).toLowerCase().includes(w)).length : 0);
  // a query with @sort says the order itself: pages, groups and lines follow it, and new matches take
  // their place in it rather than going first
  const sorted = !!res?.sorted;
  const orderKey = `${debounced}\0${withArchived ? 1 : 0}`;
  const rankedPages = useMemo(() => res?.pages.map((p) => p.id) ?? [], [res]);
  const pageIds = useStableOrder(rankedPages, orderKey, (id) => !!app.store.page(id), sorted);
  const matched = useMemo(() => res?.blocks.map((b) => b.id) ?? [], [res]);
  const blockIds = useStableOrder(matched, orderKey, (id) => !!app.store.block(id), sorted);
  const byPage = useMemo(() => {
    const m = new Map<string, Block[]>();
    for (const id of blockIds) {
      const b = app.store.block(id);
      if (b && app.store.page(b.pageId)) m.set(b.pageId, [...(m.get(b.pageId) ?? []), b]);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [blockIds, version]);
  const rankedGroups = useMemo(
    () =>
      // sorted: a page comes where its first line does
      sorted
        ? [...byPage.keys()]
        : [...byPage.entries()]
        .sort(([a, as], [b, bs]) => titleHit(app.store.page(b)) - titleHit(app.store.page(a)) || Math.max(...bs.map((x) => x.updatedAt)) - Math.max(...as.map((x) => x.updatedAt)))
        .map(([pid]) => pid),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [byPage, lw, sorted],
  );
  const groupIds = useStableOrder(rankedGroups, orderKey, (pid) => byPage.has(pid), sorted);

  const [allPages, setAllPages] = useState(false);
  useEffect(() => setAllPages(false), [orderKey]);
  const pageTotal = res?.pageTotal ?? 0;
  const rows: Row[] = useMemo(() => {
    const out: Row[] = [];
    // with lines to show as well, the first few pages and a row that shows the rest
    const fold = byPage.size > 0 && pageIds.length > PAGE_CAP;
    for (const id of fold && !allPages ? pageIds.slice(0, PAGE_CAP) : pageIds) {
      const page = app.store.page(id);
      if (page) out.push({ kind: 'page', page });
    }
    if (fold) {
      const n = Math.max(pageTotal, pageIds.length);
      const all = n > pageIds.length ? `Show the first ${pageIds.length.toLocaleString()} of ${n.toLocaleString()} pages` : `Show all ${n.toLocaleString()} pages`;
      out.push({ kind: 'more', open: allPages, label: allPages ? `Show only the first ${PAGE_CAP} pages` : all });
    }
    for (const pid of groupIds) {
      const page = app.store.page(pid);
      const bs = byPage.get(pid);
      if (!page || !bs) continue;
      out.push({ kind: 'group', page, count: bs.length });
      for (const id of sorted ? bs.map((b) => b.id) : outlineOrder(app.store, pid, bs.map((b) => b.id))) out.push({ kind: 'block', block: app.store.block(id)! });
    }
    return out;
  }, [pageIds, groupIds, byPage, allPages, pageTotal, sorted]);

  // before anything is typed: the searches this person saved, then the ones they ran lately. Recent ones
  // hold their places while they're on screen (running one makes it the newest), like any live list.
  const readOnly = useObservable(app.readOnly);
  const starting = !debounced.trim();
  const saved = useSavedSearches();
  const recentAll = useRecentSearches();
  const ranked = useMemo(() => shownRecent(recentAll, saved), [recentAll, saved]);
  const recent = useStableOrder(ranked, starting ? 'start' : 'results', () => false);
  const startQs = starting ? [...saved.map((s) => s.q), ...recent] : [];
  const starred = isSaved(saved, debounced);

  // keyboard selection over results (group headers are skipped), or over the saved and recent searches
  const selectable = starting ? startQs.map((_, i) => i) : rows.map((r, i) => (r.kind === 'group' ? -1 : i)).filter((i) => i >= 0);
  const [sel, setSel] = useState(-1);
  useEffect(() => setSel(-1), [q, debounced, withArchived]);
  const parent = useRef<HTMLDivElement>(null);
  const virt = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current?.closest('.panel-scroll') as HTMLElement, estimateSize: (i) => (rows[i].kind === 'block' ? 32 : 30), overscan: 10 });
  // folding the pages again happens from below them: bring the fold row, where the pages now end, into view
  const togglePages = () => {
    setAllPages(!allPages);
    if (allPages) requestAnimationFrame(() => virt.scrollToIndex(PAGE_CAP, { align: 'auto' }));
  };
  // A search is worth remembering once it was used: run with Enter, or one of its results opened. Results
  // open from several places (a page row, a group's page, a line's bullet or a link in it), so this
  // watches for a page opening while a click in the results is being handled. The flag is set as the
  // click starts (capture) and dropped by a task, which runs once every handler of that click has.
  // the search as a live query, at the end of today's journal
  const saveLive = () => {
    const text = liveQueryLine(debounced);
    if (!text) return app.toast({ title: 'Can’t save as a live query', message: LIVE_QUERY_UNSAFE, kind: 'error' });
    const j = app.ws.journal(todayIso(), app.me.id);
    const line = app.ws.createBlock({ pageId: j.id }, { text });
    app.toast({ title: 'Live query added to today’s journal', message: 'It’s the last line of today’s page.', ttl: 8000, action: { label: 'Show', run: () => showLine({ kind: 'journal', date: j.journalDate ?? todayIso() }, line.id) } });
  };
  const opening = useRef(false);
  const fromResults = () => {
    opening.current = true;
    setTimeout(() => (opening.current = false), 0);
  };
  useEffect(() => {
    const onOpen = () => {
      if (opening.current) rememberSearch(debounced);
    };
    app.hooks.addEventListener('page.open', onOpen);
    return () => app.hooks.removeEventListener('page.open', onOpen);
  }, [debounced]);
  const openRow = (i: number, asideOpen: boolean) => {
    const r = rows[i];
    if (!r || r.kind === 'group') return;
    if (r.kind === 'more') return togglePages();
    fromResults();
    if (r.kind === 'page') app.openPage(r.page.id, { aside: asideOpen });
    else app.openPage(r.block.pageId, { focus: r.block.parentId ? r.block.id : null, aside: asideOpen });
  };

  // highlight matches without touching the DOM (CSS Custom Highlight API)
  useEffect(() => {
    const reg = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
    const HL = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!reg || !HL || !parent.current) return;
    const ranges: Range[] = [];
    const lw = words.map((w) => w.toLowerCase());
    if (lw.length) {
      const walker = document.createTreeWalker(parent.current, NodeFilter.SHOW_TEXT);
      let t: Node | null;
      while ((t = walker.nextNode())) {
        const text = (t.textContent ?? '').toLowerCase();
        for (const w of lw) {
          let i = text.indexOf(w);
          while (i >= 0) {
            const r = new Range();
            r.setStart(t, i);
            r.setEnd(t, i + w.length);
            ranges.push(r);
            i = text.indexOf(w, i + w.length);
          }
        }
      }
    }
    reg.set('search', new HL(...ranges));
    return () => void reg.delete('search');
  });

  const input = useRef<HTMLInputElement>(null);
  // a filter from the guide starts the query, with the caret at its end to go on typing
  const addToken = (tok: string) => {
    setQ(tok + ' ');
    requestAnimationFrame(() => {
      const el = input.current;
      el?.focus();
      el?.setSelectionRange(el.value.length, el.value.length);
    });
  };
  /** run a saved or recent search again */
  const run = (s: string) => {
    setQ(s);
    app.navigate({ kind: 'search', q: s }, { replace: true });
    rememberSearch(s);
    input.current?.focus();
  };
  const toggleChip = (tok: string) => setQ((cur) => (hasToken(cur, tok) ? cur.replace(tokenRe(tok), '$1').replace(/\s{2,}/g, ' ').trim() : `${cur.trim()} ${tok}`.trim()));

  return (
    <div className="page wide">
      <QueryInput
        className="search-input"
        inputRef={input}
        autoFocus
        placeholder='Search… words, "phrases", #tags, @todo @overdue, @Projects.Status="In progress"'
        value={q}
        onChange={setQ}
        onSubmit={(v) => {
          if (sel >= 0) return;
          app.navigate({ kind: 'search', q: v }, { replace: true });
          if (v.trim() && !app.ws.query(v, { limit: 1 }).error) rememberSearch(v);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const pos = selectable.indexOf(sel);
            const next = e.key === 'ArrowDown' ? selectable[Math.min(selectable.length - 1, pos + 1)] : pos <= 0 ? -1 : selectable[pos - 1];
            setSel(next ?? -1);
            if (!starting && next !== undefined && next >= 0) virt.scrollToIndex(next, { align: 'auto' });
          } else if (e.key === 'Enter' && sel >= 0) {
            e.preventDefault();
            if (!starting) openRow(sel, e.metaKey || e.ctrlKey);
            else if (startQs[sel]) run(startQs[sel]);
          }
        }}
      />
      <div className="tasks-filters">
        {CHIPS.map(([tok, label]) => (
          <button key={tok} className={cx('chip-toggle', hasToken(q, tok) && 'on')} onClick={() => toggleChip(tok)}>
            {label}
          </button>
        ))}
        <IncludeArchivedChip q={debounced} on={withArchived} onToggle={setWithArchived} />
        <span className="spacer" />
        {res && !res.error && <span className="muted small">{pageTotal > 0 && res.total > pageTotal ? `${counted(pageTotal, 'page')} · ${counted(res.total - pageTotal, 'line')}` : counted(res.total, 'result')}</span>}
        {res && !res.error && !starting && !readOnly && (
          <button
            className={cx('btn small search-star', starred && 'on')}
            aria-pressed={starred}
            aria-label={starred ? 'Remove from saved searches' : 'Save this search'}
            title={starred ? 'Saved. Click to remove it from your saved searches' : 'Save this search: it stays at the top of Search, on all your devices'}
            onClick={() => toggleSavedSearch(debounced)}
          >
            <i aria-hidden="true" className={'ti ' + (starred ? 'ti-star-filled' : 'ti-star')} />
          </button>
        )}
        {res && !res.error && !starting && !readOnly && (
          // a click adds it to today's journal; dragging it puts it on any page, where it's dropped
          // (a div: Firefox won't drag a <button>)
          <div
            role="button"
            tabIndex={0}
            draggable
            className="btn small search-live"
            title="Click to add this search to today’s journal as a live query, or drag it onto a page"
            onDragStart={(e) => {
              const text = liveQueryLine(debounced);
              if (!text) {
                e.preventDefault();
                app.toast({ title: 'Can’t make a live query of this search', message: LIVE_QUERY_UNSAFE, kind: 'error' });
                return;
              }
              e.dataTransfer.setData(QUERY_DRAG_MIME, debounced.trim());
              e.dataTransfer.setData('text/plain', text);
              e.dataTransfer.effectAllowed = 'copy';
            }}
            onClick={saveLive}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), saveLive());
            }}
          >
            <i aria-hidden="true" className="ti ti-pin" /> Save as live query
          </div>
        )}
      </div>
      {starting && (
        <SearchStart saved={saved} recent={recent} sel={sel} canSave={!readOnly} onRun={run}>
          <div className="search-help">
            <div className="muted small" style={{ marginBottom: 8 }}>Try</div>
            {['@todo @me', '@todo @overdue', '@todo @due <= "this week"', '@scheduled=@me @todo', '@todo and not @scheduled', '@modified_at = today @page'].map((s) => (
              <button key={s} className="chip-toggle mono" onClick={() => setQ(s)}>{s}</button>
            ))}
            <div className="query-guide">
              {queryGuide().map((g) => (
                <div key={g.label} className="query-guide-group">
                  <div className="muted small">{g.label}</div>
                  <div>
                    {g.items.map(([tok, hint]) => (
                      <button key={tok} className="chip-toggle mono" title={hint ? `${tok}: ${hint}` : tok} onClick={() => addToken(tok)}>
                        {tok}
                        {hint && <span className="hint">{hint}</span>}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </SearchStart>
      )}
      {res && !res.error && !rows.length && <div className="empty-state">No results for <code className="inline">{debounced}</code></div>}
      {res && !res.error && !withArchived && rows.length < 20 && <ArchivedMatches q={debounced} total={res.total} onInclude={() => setWithArchived(true)} />}
      <div ref={parent} className="search-results" onClickCapture={fromResults} style={{ height: virt.getTotalSize(), position: 'relative' }}>
        <InlineContext.Provider value={{ depth: 1 }}>
          {virt.getVirtualItems().map((vi) => {
            const r = rows[vi.index];
            return (
              <div key={vi.key} data-index={vi.index} ref={virt.measureElement} className={cx('search-row', vi.index === sel && 'search-sel')} style={{ position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${vi.start}px)` }}>
                {r.kind === 'page' && <SearchPageRow page={r.page} words={words} named={named} />}
                {r.kind === 'more' && (
                  <div className="nav-item search-more" onClick={togglePages}>
                    <i aria-hidden="true" className={'ti ' + (r.open ? 'ti-chevron-up' : 'ti-chevron-down')} /> <span className="label">{r.label}</span>
                  </div>
                )}
                {r.kind === 'group' && (
                  <div className={cx('query-group search-group', !!r.page.archivedAt && 'archived')} onClick={(e) => app.openPage(r.page.id, { aside: aside(e) })}>
                    <i aria-hidden="true" className={'ti ' + pageIcon(r.page)} /> {pageTitle(r.page)} <span className="muted">· {r.count}{r.page.archivedAt ? ' · archived' : ''}</span>
                  </div>
                )}
                {r.kind === 'block' && <Outliner pageId={r.block.pageId} only={[r.block.id]} instanceKey={`search:${panelId}:${r.block.id}`} />}
              </div>
            );
          })}
        </InlineContext.Provider>
      </div>
    </div>
  );
}
