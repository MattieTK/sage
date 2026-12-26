// What the search page shows before anything is typed: the searches this person saved, the ones they ran
// lately, and the query language guide (folded away once there is something of their own to show).
import { useEffect, useRef, type ReactNode } from 'react';
import type { SavedSearch } from '../../shared/searches';
import { app } from '../client/app';
import { byTouch } from '../client/media';
import { clearRecentSearches, forgetSearch, recentSearches, rememberSearch, renameSavedSearch, setGuideOpen, toggleSavedSearch, useGuideOpen } from '../client/searches';
import { promptDialog } from './Dialogs';
import { openMenu, type MenuItem } from './Menu';
import { cx } from './util';
import { Chevron, Collapse } from './Disclosure';

function savedMenu(s: SavedSearch): MenuItem[] {
  return [
    {
      id: 'rename',
      label: 'Rename…',
      icon: 'ti-pencil',
      run: async () => {
        const name = await promptDialog({ title: 'Rename saved search', label: 'Name', value: s.name ?? s.q, hint: `Runs ${s.q}. Leave the name empty to show the query itself.`, confirmLabel: 'Rename' });
        if (name !== null) renameSavedSearch(s.q, name);
      },
    },
    { id: 'remove', label: 'Remove from saved', icon: 'ti-star-off', run: () => toggleSavedSearch(s.q) },
  ];
}

function recentMenu(q: string, canSave: boolean): MenuItem[] {
  return [
    ...(canSave ? [{ id: 'save', label: 'Save this search', icon: 'ti-star', run: () => toggleSavedSearch(q) }] : []),
    { id: 'forget', label: 'Forget this search', icon: 'ti-x', run: () => forgetSearch(q) },
  ];
}

function clearRecent() {
  const had = recentSearches();
  clearRecentSearches();
  // oldest first, so putting them back leaves them in the order they were in
  app.toast({ title: 'Recent searches cleared', ttl: 6000, action: { label: 'Undo', run: () => [...had].reverse().forEach(rememberSearch) } });
}

/**
 * `saved` and `recent` are listed in that order, and `sel` is the keyboard's place in the two lists taken
 * together (-1 while the caret is in the search box). `children` is the query language guide.
 */
export function SearchStart({ saved, recent, sel, canSave, onRun, children }: { saved: SavedSearch[]; recent: string[]; sel: number; canSave: boolean; onRun: (q: string) => void; children: ReactNode }) {
  const guidePref = useGuideOpen();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (sel >= 0) root.current?.querySelector('.nav-item.search-sel')?.scrollIntoView({ block: 'nearest' });
  }, [sel]);
  // nothing of their own yet (a new workspace): the guide is the page, as it always was
  if (!saved.length && !recent.length) return <>{children}</>;
  const guideOpen = guidePref ?? false;
  return (
    <div className="search-start" ref={root}>
      {saved.length > 0 && (
        <>
          <div className="search-section">Saved</div>
          {saved.map((s, i) => (
            <div
              key={s.q}
              className={cx('nav-item', i === sel && 'search-sel')}
              title={s.q}
              onClick={() => onRun(s.q)}
              onContextMenu={(e) => {
                if (!canSave || byTouch(e)) return;
                e.preventDefault();
                openMenu(e, savedMenu(s));
              }}
            >
              <i aria-hidden="true" className="ti ti-star-filled" />
              {s.name && <span className="search-name">{s.name}</span>}
              <span className={cx('label search-q', s.name && 'named')}>{s.q}</span>
              {canSave && (
                <span className="actions" onClick={(e) => e.stopPropagation()}>
                  <button className="icon-btn" title="Rename or remove" aria-label={`Rename or remove the saved search ${s.name ?? s.q}`} onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), savedMenu(s), { target: e.currentTarget })}>
                    <i aria-hidden="true" className="ti ti-dots" />
                  </button>
                </span>
              )}
            </div>
          ))}
        </>
      )}
      {recent.length > 0 && (
        <>
          <div className="search-section">
            Recent
            <span className="spacer" />
            <button className="btn ghost small" title="Forget every recent search on this device" onClick={clearRecent}>Clear</button>
          </div>
          {recent.map((q, i) => (
            <div
              key={q}
              className={cx('nav-item', saved.length + i === sel && 'search-sel')}
              title={q}
              onClick={() => onRun(q)}
              onContextMenu={(e) => {
                if (byTouch(e)) return;
                e.preventDefault();
                openMenu(e, recentMenu(q, canSave));
              }}
            >
              <i aria-hidden="true" className="ti ti-history" />
              <span className="label search-q">{q}</span>
              <span className="actions" onClick={(e) => e.stopPropagation()}>
                <button className="icon-btn" title="Forget this search" aria-label={`Forget the search ${q}`} onClick={() => forgetSearch(q)}>
                  <i aria-hidden="true" className="ti ti-x" />
                </button>
              </span>
            </div>
          ))}
        </>
      )}
      <button className="search-section fold" aria-expanded={guideOpen} onClick={() => setGuideOpen(!guideOpen)}>
        <Chevron open={guideOpen} /> Query language
      </button>
      <Collapse open={guideOpen}>
        <div className="search-guide">{children}</div>
      </Collapse>
    </div>
  );
}
