import { storageNamespace } from '../../../shared/identity';
// Sub-pages in collection views. Tables and lists nest them under their parent (the tree itself is built in
// shared/pageTree.ts); boards, galleries and calendars stay flat and say which page a card belongs to.
import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { Chevron } from '../Disclosure';
import { pressable } from '../util';
import type { Page } from '../../../shared/types';
import type { TreeRow } from '../../../shared/pageTree';
import { app } from '../../client/app';
import { Observable, useObservable } from '../../client/observable';
import { pageTitle, pageIcon, aside } from '../actions';

// ---------------- which rows are open ----------------

const LS_OPEN = `${storageNamespace}.views.open`;

function saved(): Record<string, string[]> {
  try {
    return JSON.parse(localStorage.getItem(LS_OPEN) ?? '{}');
  } catch {
    return {};
  }
}

/** the rows opened in each view, by `collection:view`. Kept on this device: how far a table is unfolded is
    where you are in it, like the sidebar's folds, not something to sync to everyone. */
const openRows = new Observable<Record<string, string[]>>(saved());

const NONE: ReadonlySet<string> = new Set();

/**
 * Which rows of a view show their sub-pages.
 *
 * Rows start closed, and the ones a person opens are remembered. While a filter or a search is on (`filter`
 * is what's being looked for), every row that has matches under it starts open instead, so a match is never
 * hidden inside a closed parent; closing one then lasts until the filter changes.
 */
export function useOpenRows(viewKey: string, filter: string | null) {
  const ids = useObservable(openRows, (s) => s[viewKey]);
  const open = useMemo(() => new Set(ids ?? []), [ids]);
  const scope = viewKey + '\n' + filter;
  const [closed, setClosed] = useState<{ scope: string; ids: ReadonlySet<string> }>({ scope, ids: NONE });
  const shut = closed.scope === scope ? closed.ids : NONE;
  const isOpen = useCallback((id: string) => (filter === null ? open.has(id) : !shut.has(id)), [filter, open, shut]);
  const setOpen = useCallback(
    (id: string, on: boolean) => {
      if (filter !== null) {
        const next = new Set(shut);
        if (on) next.delete(id);
        else next.add(id);
        setClosed({ scope, ids: next });
        return;
      }
      openRows.set((s) => {
        // pages that are gone drop out as the list is rewritten
        const next = (s[viewKey] ?? []).filter((x) => x !== id && app.store.page(x));
        if (on) next.push(id);
        const all = { ...s, [viewKey]: next };
        if (!next.length) delete all[viewKey];
        try {
          localStorage.setItem(LS_OPEN, JSON.stringify(all));
        } catch {
          // storage full or blocked: the rows still open for this visit
        }
        return all;
      });
    },
    [filter, scope, shut, viewKey],
  );
  return { isOpen, setOpen };
}

// ---------------- a row's parts ----------------

/** The fold arrow before a row's icon. A row without sub-pages keeps the arrow's room, so icons line up. */
export function RowCaret({ row, onToggle }: { row: TreeRow; onToggle: (row: TreeRow) => void }) {
  if (!row.kids) return <span className="caret-btn empty" />;
  return (
    <span
      className="caret-btn"
      {...pressable()}
      aria-expanded={row.open}
      aria-label={row.open ? 'Hide sub-pages' : 'Show sub-pages'}
      title={row.open ? 'Hide sub-pages' : 'Show sub-pages'}
      onClick={(e) => (e.stopPropagation(), onToggle(row))}
    >
      <Chevron open={row.open} />
    </span>
  );
}

/** The pages a row belongs to that aren't showing above it: "Scale API keys ›" before its title. */
export function RowCrumb({ pages }: { pages: Page[] }) {
  if (!pages.length) return null;
  return (
    <span className="row-crumb">
      <span className="path" title={pages.map((p) => pageTitle(p)).join(' › ')}>
        {pages.map((p, i) => (
          <span key={p.id}>
            {i > 0 && ' › '}
            <span className="crumb" onClick={(e) => (e.stopPropagation(), app.openPage(p.id, { aside: aside(e) }))}>
              {pageTitle(p)}
            </span>
          </span>
        ))}
      </span>
      <span className="sep">›</span>
    </span>
  );
}

export function SubCount({ row }: { row: TreeRow }) {
  if (!row.kids) return null;
  return (
    <span className="sub-count" title={row.kids === 1 ? '1 sub-page' : `${row.kids} sub-pages`}>
      {row.kids}
    </span>
  );
}

// ---------------- table ----------------

/** what the table's Title cells need to know about their rows; the columns themselves don't change with it */
export const TableRows = createContext<{ byId: ReadonlyMap<string, TreeRow>; nested: boolean; onToggle: (row: TreeRow) => void }>({ byId: new Map(), nested: false, onToggle: () => {} });

export function TitleCell({ p }: { p: Page }) {
  const { byId, nested, onToggle } = useContext(TableRows);
  const row = byId.get(p.id);
  return (
    <span className={'row-flex tree-row' + (row?.depth ? ' sub' : '')} style={{ gap: 6, ['--depth' as string]: row?.depth ?? 0 } as React.CSSProperties}>
      {nested && row && <RowCaret row={row} onToggle={onToggle} />}
      <i aria-hidden="true" className={'ti ' + pageIcon(p)} style={{ color: 'var(--fg-3)' }} />
      {row && <RowCrumb pages={row.crumb} />}
      <span className="title-text" title={row?.depth ? pageTitle(p) : undefined}>{pageTitle(p)}</span>
      {row && <SubCount row={row} />}
    </span>
  );
}

// ---------------- cards ----------------

/** On a board or in a gallery a sub-page is a card like any other; this line above its title says whose it is. */
export function CardCrumb({ parent, openAside }: { parent: Page | undefined; openAside?: boolean }) {
  if (!parent) return null;
  return (
    <div className="card-crumb">
      {/* opens the parent where a click on the card itself would open the card's page */}
      <span className="crumb" title={`Sub-page of ${pageTitle(parent)}`} onClick={(e) => (e.stopPropagation(), app.openPage(parent.id, { aside: aside(e) || openAside }))}>
        {pageTitle(parent)}
      </span>
      <span className="sep">›</span>
    </div>
  );
}
