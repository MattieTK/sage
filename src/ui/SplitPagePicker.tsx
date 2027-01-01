import { useId, useLayoutEffect, useRef, useState } from 'react';
import { isListed } from '../../shared/archive';
import { app, type Panel } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { pageIcon, pageTitle } from './actions';
import { Hit, rankPages } from './nameMatch';

// An empty split suggests pages that aren't already on screen. Typing a
// title still lets someone deliberately open a second view of the same page.
function choices(query: string, panels: Panel[]) {
  if (query) {
    const hits = rankPages(query, { limit: 30, filter: isListed });
    return hits.length ? hits : rankPages(query, { limit: 30, filter: (p) => !!p.archivedAt });
  }
  const open = new Set(panels.flatMap((p) => (p.route.kind === 'page' ? [p.route.pageId] : [])));
  const recent = app
    .recentPages()
    .filter((id) => !open.has(id))
    .map((id) => app.store.page(id))
    .filter(isListed);
  const pages = recent.length
    ? recent
    : app.store
        .livePages()
        .filter((p) => isListed(p) && !open.has(p.id))
        .sort((a, b) => b.updatedAt - a.updatedAt);
  return pages.slice(0, 8).map((item) => ({ item, name: pageTitle(item), match: null }));
}

export function SplitPagePicker({ idx, active }: { idx: number; active: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  const [query, setQuery] = useState('');
  const [cursor, setCursor] = useState(0);
  const panels = useObservable(app.ui, (u) => u.panels);
  const term = query.trim();
  const results = useData(app.store, () => choices(term, panels), [term, panels]);
  const selected = Math.min(cursor, results.length - 1);
  const label = !term ? 'Recent pages' : results[0]?.item.archivedAt ? 'Archived pages' : 'Pages';
  const change = (value: string) => {
    setQuery(value);
    setCursor(0);
  };
  useLayoutEffect(() => {
    if (active) input.current?.focus({ preventScroll: true });
    else input.current?.blur();
  }, [active]);
  useLayoutEffect(() => {
    list.current?.children[selected]?.scrollIntoView({ block: 'nearest' });
  }, [selected, term]);
  return (
    <div className="split-picker">
      <h2>Open a page</h2>
      <div className="split-field">
        <i className="ti ti-search" aria-hidden="true" />
        <input
          ref={input}
          type="text"
          role="combobox"
          aria-label="Search pages"
          placeholder="Search pages…"
          aria-expanded={!!results.length}
          aria-controls={id}
          aria-autocomplete="list"
          aria-activedescendant={selected >= 0 ? id + '-' + selected : undefined}
          value={query}
          onFocus={() => app.setActivePanel(idx)}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape') {
              if (panels.length > 1) app.closePanel(idx);
              else change('');
            } else if (results.length && e.key === 'ArrowDown') setCursor(Math.min(selected + 1, results.length - 1));
            else if (results.length && e.key === 'ArrowUp') setCursor(Math.max(0, selected - 1));
            else if (selected >= 0 && e.key === 'Enter') app.openPage(results[selected].item.id, { panel: idx });
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        />
        {query && (
          <button
            className="icon-btn"
            aria-label="Clear search"
            onClick={() => {
              change('');
              input.current?.focus();
            }}
          >
            <i className="ti ti-x" aria-hidden="true" />
          </button>
        )}
      </div>
      {results.length > 0 && <div className="menu-head">{label}</div>}
      <div id={id} ref={list} role="listbox" aria-label={label}>
        {results.map(({ item, name, match }, i) => (
          <button
            type="button"
            key={item.id}
            id={id + '-' + i}
            role="option"
            aria-selected={selected === i}
            tabIndex={-1}
            className="bare-btn split-result"
            onMouseMove={() => setCursor(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => app.openPage(item.id, { panel: idx })}
          >
            <i aria-hidden="true" className={'ti ' + pageIcon(item)} />
            <span>
              <Hit text={name} match={match} />
            </span>
            <small>{app.store.collection(item.collectionId)?.name}</small>
          </button>
        ))}
      </div>
      {!results.length && (
        <div className="split-empty muted" role="status">
          {term ? 'No matching pages' : 'Type a page title to get started'}
        </div>
      )}
      <div className="split-hints kbd-hint">
        {!!results.length && (
          <>
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> Navigate
            </span>
            <span>
              <kbd>↵</kbd> Open
            </span>
          </>
        )}
        {panels.length > 1 && (
          <span>
            <kbd>Esc</kbd> Close panel
          </span>
        )}
      </div>
    </div>
  );
}
