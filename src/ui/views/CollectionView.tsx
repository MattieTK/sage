import { SharedAgents } from '../AgentSharing';
import { PersonalPages } from '../PersonalPages';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createColumnHelper, tableFeatures, useTable } from '@tanstack/react-table';
import type { Collection, Field, Page, TaskProgress, View, ViewType } from '../../../shared/types';
import { filterPages } from '../../../shared/query';
import { buildPageTree, parentPages, treeRows, type TreeRow } from '../../../shared/pageTree';
import { app } from '../../client/app';
import { useData, useObservable } from '../../client/observable';
import { openMenu, type MenuItem } from '../Menu';
import { PropValue, PropEditor, PropInput, typedAsText, FIELD_ICONS, addFieldMenu, fieldMenu, toggleCheckbox } from '../Properties';
import { pluginHost, PluginRecord, type ViewHooks } from '../../plugins/host';
import { cx, timeAgo, composing } from '../util';
import { pageTitle, pageIcon, newPageIcon, aside, newPage, openNewPage } from '../actions';
import { displayText } from '../outliner/tokens';
import { promptDialog, confirmDialog } from '../Dialogs';
import { ViewOptions } from './ViewOptions';
import { BoardScroll, BoardCards } from './BoardScroll';
import { CollectionSearchBox, NoMatches, SearchNote, SearchProvider, searchPages, useSearchResults, useSearchScope } from './CollectionSearch';
import { BoardComposer, type BoardComposerHandle } from './BoardComposer';
import { SceneArt, useDarkArt } from '../illustrations/Illustration';
import { resolveScene } from '../../../shared/illustrations';
import { VALLEY, ValleyCover } from './ValleyCover';
import { BoardPeek } from './BoardPeek';
import { TaskMeter } from '../TaskMeter';
import { adjacentCard } from './boardNavigation';
import { checklist, progressLabels } from './taskProgress';
import { cardPropClick } from './cardPropRules';
import { addCard, besideComposer, columnValue, type AddAt } from './boardAdd';
import { FilterChips, viewRules } from './ViewFilter';
import { CalendarGrid } from './CalendarGrid';
import { CardCrumb, RowCaret, RowCrumb, SubCount, TableRows, TitleCell, useOpenRows } from './subPages';
import { boardGroups, groupKey, groupPages, shownGroups, toggleFold } from '../../../shared/board';
import { useFolded, columnMenu, GroupLabel, FoldButton, FoldedColumn, type FoldChange } from './BoardFold';
import { CardProps, CardMore } from './CardProps';
import { archiveMenuItems } from '../archive';
import { moveToTrash, trashCollection } from '../trash';

const VIEW_ICONS: Record<ViewType, string> = { list: 'ti-list', table: 'ti-table', board: 'ti-layout-kanban', gallery: 'ti-layout-grid', calendar: 'ti-calendar-month', custom: 'ti-puzzle' };

export function CollectionView({ collectionId, viewId, q = '', panelId }: { collectionId: string; viewId?: string; q?: string; panelId?: string }) {
  const c = useData(app.store, () => app.store.collection(collectionId) ?? app.store.collections.get(collectionId) ?? null, [collectionId]);
  const readOnly = useObservable(app.readOnly);
  const cancelingTitle = useRef(false);
  const search = useSearchScope(collectionId, q, panelId);
  const [optionsAt, setOptionsAt] = useState<DOMRect | null>(null);
  // the filter rule View options should open on, when one of the chips under the tabs was clicked
  const [optionsRule, setOptionsRule] = useState<number | null>(null);
  const optionsBtn = useRef<HTMLButtonElement>(null);
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  if (!c) return <div className="page"><div className="empty-state">Collection not found.</div></div>;
  const agentSections = c.id === 'agents' && !app.isLocal();
  const view = c.views.find((v) => v.id === viewId) ?? c.views[0];
  const setView = (id: string) => app.navigate({ kind: 'collection', collectionId, viewId: id, q: q || undefined }, { replace: true });
  // a filter made of rules reads as words; any other query shows as written
  const rules = view?.query ? viewRules(c, view) : null;
  return (
    <div ref={setRoot} className={cx('page', view && ['table', 'board', 'calendar', 'gallery'].includes(view.type) && 'wide', view?.type === 'board' && 'board-page')}>
      <div className={cx('page-head', c.banner === VALLEY && 'valley')}>
        {c.banner === VALLEY && <ValleyCover />}
        <button className="collection-chip" onClick={(e) => openMenu(e, collectionMenu(c))}>
          <i aria-hidden="true" className={'ti ' + (c.kind === 'dynamic' ? 'ti-filter' : 'ti-folder')} /> {c.kind === 'dynamic' ? 'Dynamic collection' : c.kind === 'journal' ? 'Journal' : 'Collection'}
        </button>
        <div className="page-title">
          <i aria-hidden="true" className={'ti page-icon ' + (c.icon ?? 'ti-folder')} />
          <input
            className="title-input"
            defaultValue={c.name}
            key={c.name}
            readOnly={readOnly}
            onBlur={(e) => {
              if (cancelingTitle.current) {
                cancelingTitle.current = false;
                return;
              }
              if (readOnly) return;
              const name = e.target.value.trim();
              if (name && name !== c.name) app.ws.updateCollection(c.id, { name });
              else e.target.value = c.name;
            }}
            onKeyDown={(e) => {
              if (composing(e)) return;
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              else if (e.key === 'Escape') {
                cancelingTitle.current = true;
                (e.target as HTMLInputElement).value = c.name;
                (e.target as HTMLInputElement).blur();
              }
            }}
          />
          <button className="icon-btn title-menu" title="Collection options" aria-label="Collection options" onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), collectionMenu(c))}>
            <i aria-hidden="true" className="ti ti-dots" />
          </button>
        </div>
        {c.description && <div className="muted">{c.description}</div>}
      </div>
      {agentSections && <>
        {!readOnly && <PersonalPages collection />}
        <SharedAgents />
        <div className="row-flex agent-section">
          <h4>Workspace</h4>
          {!readOnly && <button className="btn small" onClick={() => newPage(c.id, '', { workspaceAgent: true })}>
            <i aria-hidden="true" className="ti ti-plus" /> New workspace agent
          </button>}
        </div>
      </>}
      <div className="view-bar">
        {c.views.map((v) => (
          <button type="button" key={v.id} aria-current={v.id === view?.id || undefined} className={cx('view-tab', v.id === view?.id && 'active')} onClick={() => setView(v.id)} onContextMenu={(e) => { if (readOnly) return; e.preventDefault(); openMenu(e, viewMenu(c, v)); }}>
            <i className={'ti ' + (v.icon ?? VIEW_ICONS[v.type])} aria-hidden="true" /> {v.label}
          </button>
        ))}
        {!readOnly && (
          <button className="icon-btn" title="Add view" aria-label="Add view" onClick={(e) => openMenu(e, addViewMenu(c, setView))}>
            <i aria-hidden="true" className="ti ti-plus" />
          </button>
        )}
        <span className="spacer" />
        {view && (
          <button ref={optionsBtn} className={cx('btn small', optionsAt && 'on')} onClick={(e) => setOptionsAt(optionsAt ? null : e.currentTarget.getBoundingClientRect())} title="View options">
            <i aria-hidden="true" className="ti ti-adjustments-horizontal" /> {view.sortFieldId ? sortLabel(c, view) : 'Options'}
            {view.query && <span className="dot-badge" title={`Filtered: ${view.query}`} />}
          </button>
        )}
        {c.kind !== 'dynamic' && !agentSections && !readOnly && (
          <button className="btn small" onClick={() => newPage(c.id)}>
            <i aria-hidden="true" className="ti ti-plus" /> New {c.itemName ?? 'page'}
          </button>
        )}
      </div>
      {view?.query && (
        <div className={cx('active-filter', rules && 'rules')}>
          <i aria-hidden="true" className="ti ti-filter" />
          {rules ? (
            <FilterChips
              c={c}
              view={view}
              rules={rules}
              onEdit={(i) => {
                setOptionsRule(i);
                setOptionsAt(optionsBtn.current?.getBoundingClientRect() ?? null);
              }}
            />
          ) : (
            <>
              <code className="inline">{view.query}</code>
              <button className="icon-btn" title="Edit filter" onClick={(e) => setOptionsAt(e.currentTarget.getBoundingClientRect())}><i aria-hidden="true" className="ti ti-pencil" /></button>
              {!readOnly && <button className="icon-btn" title="Clear filter" onClick={() => app.ws.updateView(c.id, view.id, { query: undefined })}><i aria-hidden="true" className="ti ti-x" /></button>}
            </>
          )}
        </div>
      )}
      {optionsAt && view && <ViewOptions c={c} view={view} anchor={optionsAt} focusRule={optionsRule} onClose={() => (setOptionsAt(null), setOptionsRule(null))} />}
      <SearchProvider value={search}>
        <CollectionSearchBox key={c.id} c={c} panelId={panelId} />
        {view ? <ViewBody c={c} view={view} q={q} root={root} /> : <div className="empty-state">No views</div>}
      </SearchProvider>
    </div>
  );
}

function sortLabel(c: Collection, v: View) {
  const id = v.sortFieldId;
  const name = id === 'title' ? 'Title' : id === 'created' ? 'Created' : id === 'modified' ? 'Modified' : id === 'custom' ? 'Custom order' : (c.fields.find((f) => f.id === id)?.label ?? 'Sort');
  return name + (id !== 'custom' ? (v.sortDir === 'desc' ? ' ↓' : ' ↑') : '');
}

/** `pages` is what the view shows; `all` is everything it could show, before its filter and the search box;
    `total` is how many there are before the search text narrows them */
export function useViewPages(c: Collection, view: View, q: string): { pages: Page[]; all: Page[]; error?: string; total: number } {
  const last = useRef<{ version: number; pages: Page[] }>({ version: -1, pages: [] });
  return useData(
    app.store,
    () => {
      let pages: Page[];
      if (c.kind === 'dynamic') {
        const sources = view.sources?.length ? view.sources : app.store.liveCollections().filter((x) => x.kind !== 'dynamic').map((x) => x.id);
        pages = sources.flatMap((id) => app.store.pagesIn(id));
      } else pages = app.store.pagesIn(c.id);
      const all = pages;
      // archived pages are left out unless the view shows them or its filter says @archived (shared/archive.ts)
      const r = filterPages(view.query, pages, { store: app.store, members: app.members(), me: app.me.id, includeArchived: !!view.showArchived });
      pages = r.pages;
      const total = pages.length;
      if (q) pages = searchPages(pages, q);
      pages = sortPages(c, view, pages);
      // Typing a letter that leaves the results as they were gives the same list, so nothing renders again. After a
      // change to the store the list is new, as before: cells show more than their own page (a linked page's title).
      const prev = last.current;
      if (prev.version === app.store.version && pages.length === prev.pages.length && pages.every((p, i) => p === prev.pages[i])) pages = prev.pages;
      else last.current = { version: app.store.version, pages };
      return { pages, all, error: r.error, total };
    },
    [c, view, q],
  );
}

/** the one ordering of a collection's pages, for its views and for its list in the sidebar */
export function sortPages(c: Collection, view: Pick<View, 'sortFieldId' | 'sortDir' | 'customOrder'>, pages: Page[]): Page[] {
  const key = view.sortFieldId ?? 'modified';
  const dir = view.sortDir === 'desc' ? -1 : 1;
  if (key === 'custom') {
    const order = view.customOrder ?? [];
    const idx = new Map(order.map((id, i) => [id, i]));
    return [...pages].sort((a, b) => (idx.get(a.id) ?? 1e9) - (idx.get(b.id) ?? 1e9) || b.createdAt - a.createdAt);
  }
  const f = c.fields.find((x) => x.id === key);
  const memberNames = f?.type === 'user' ? new Map(app.members().map((m) => [m.id, m.name.toLowerCase()])) : null;
  // Return null for blank values so they always sort after populated ones without mixing strings and numbers.
  const val = (p: Page): string | number | null => {
    if (key === 'title') return pageTitle(p).toLowerCase();
    if (key === 'created') return p.createdAt;
    if (key === 'modified') return p.updatedAt;
    const v = p.props?.[key];
    const one = Array.isArray(v) ? v[0] : v;
    if (f?.type === 'checkbox') return one ? 1 : 0;
    if (one === undefined || one === null || one === '') return null;
    if (f?.type === 'number') {
      const n = Number(one);
      return Number.isFinite(n) ? n : null;
    }
    if (f?.type === 'choice') {
      const i = f.choices?.findIndex((ch) => ch.id === one) ?? -1;
      return i >= 0 ? i : null;
    }
    if (f?.type === 'record') return app.store.page(String(one))?.title.toLowerCase() ?? '';
    if (f?.type === 'user') return memberNames?.get(String(one)) ?? String(one).toLowerCase();
    if (f?.type === 'datetime' && typeof one === 'object' && one && 'date' in one) {
      const d = one as { date?: string; time?: string | null };
      return d.date ? `${d.date} ${d.time ?? ''}`.trim() : null;
    }
    return String(one).toLowerCase();
  };
  return [...pages].sort((a, b) => {
    const x = val(a);
    const y = val(b);
    if (x === null && y === null) return 0;
    if (x === null) return 1;
    if (y === null) return -1;
    return (x < y ? -1 : x > y ? 1 : 0) * dir;
  });
}

const NO_PARENTS: ReadonlyMap<string, Page> = new Map();

/** `root`: the collection's page, where the search's matches are highlighted */
function ViewBody({ c, view, q, root }: { c: Collection; view: View; q: string; root: HTMLElement | null }) {
  const { pages, all, error, total } = useViewPages(c, view, q);
  useSearchResults(root, pages.length, total);
  // what's being looked for, when anything is: rows with matches under them open by themselves
  const filter = view.query || q ? `${view.query ?? ''}\n${q}` : null;
  // boards and galleries show pages flat, and say which page a sub-page belongs to
  const flat = view.type === 'board' || view.type === 'gallery';
  const parents = useMemo(() => (flat ? parentPages(all) : NO_PARENTS), [flat, all]);
  const cards = useMemo(() => (view.hideSubPages ? pages.filter((p) => !parents.has(p.id)) : pages), [view.hideSubPages, pages, parents]);
  // the same element while the pages are the same: a new search text alone re-renders only what reads it (the notes)
  const views = useMemo(
    () => (
      <>
        {view.type === 'table' && <TableView key={c.id + view.id} c={c} view={view} pages={pages} all={all} filter={filter} />}
        {view.type === 'board' && <BoardView key={c.id + view.id} c={c} view={view} pages={cards} parents={parents} />}
        {view.type === 'list' && <ListView c={c} view={view} pages={pages} all={all} filter={filter} />}
        {view.type === 'gallery' && <GalleryView c={c} view={view} pages={cards} parents={parents} />}
        {view.type === 'calendar' && <CalendarView key={c.id + view.id} c={c} view={view} pages={pages} />}
        {view.type === 'custom' && <CustomView c={c} view={view} pages={pages} />}
      </>
    ),
    [c, view, pages, all, filter, cards, parents],
  );
  if (q && !pages.length && !error) return <NoMatches c={c} view={view} />;
  return (
    <>
      {error && <div className="query-error">Filter error: {error}</div>}
      {views}
    </>
  );
}

// ---------------- table (TanStack Table) ----------------

const features = tableFeatures({});
const helper = createColumnHelper<typeof features, Page>();

function TableView({ c, view, pages, all, filter }: { c: Collection; view: View; pages: Page[]; all: Page[]; filter: string | null }) {
  const [edit, setEdit] = useState<{ page: Page; field: Field; rect: DOMRect } | null>(null);
  const readOnly = useObservable(app.readOnly);
  // sub-pages nest under their parent: the table's rows are the tree's rows that are showing
  const tree = useMemo(() => buildPageTree(pages, all), [pages, all]);
  const { isOpen, setOpen } = useOpenRows(`${c.id}:${view.id}`, filter);
  const treed = useMemo(() => treeRows(tree, isOpen), [tree, isOpen]);
  const data = useMemo(() => treed.map((r) => r.page), [treed]);
  const fields = (view.fieldIds ?? c.fields.map((f) => f.id)).map((id) => c.fields.find((f) => f.id === id)).filter((f): f is Field => !!f);
  const columns = useMemo(
    () => [
      helper.display({
        id: 'title',
        header: () => (
          <span onClick={() => app.ws.updateView(c.id, view.id, { sortFieldId: 'title', sortDir: view.sortFieldId === 'title' && view.sortDir !== 'desc' ? 'desc' : 'asc' })}>
            <i aria-hidden="true" className="ti ti-letter-case" /> Title
          </span>
        ),
        cell: (ctx) => <TitleCell p={ctx.row.original} />,
      }),
      ...(c.kind === 'dynamic'
        ? [helper.display({ id: '_coll', header: () => <span><i aria-hidden="true" className="ti ti-folder" /> Collection</span>, cell: (ctx) => <span className="muted">{app.store.collection(ctx.row.original.collectionId)?.name}</span> })]
        : []),
      ...fields.map((f) =>
        helper.display({
          id: f.id,
          header: () => (
            <span
              onClick={(e) => openMenu(e, [
                { id: 'asc', label: 'Sort ascending', icon: 'ti-sort-ascending', run: () => app.ws.updateView(c.id, view.id, { sortFieldId: f.id, sortDir: 'asc' }) },
                { id: 'desc', label: 'Sort descending', icon: 'ti-sort-descending', run: () => app.ws.updateView(c.id, view.id, { sortFieldId: f.id, sortDir: 'desc' }) },
                { id: 'hide', label: 'Hide in this view', icon: 'ti-eye-off', run: () => app.ws.updateView(c.id, view.id, { fieldIds: (view.fieldIds ?? c.fields.map((x) => x.id)).filter((x) => x !== f.id) }) },
                { id: 'view-sep', sep: true },
                ...fieldMenu(c, f),
              ])}
            >
              <i aria-hidden="true" className={'ti ' + (f.icon ?? FIELD_ICONS[f.type])} /> {f.label}
            </span>
          ),
          cell: (ctx) => <PropValue field={f} page={ctx.row.original} compact />,
        }),
      ),
      ...(!readOnly
        ? [
            helper.display({
              id: '_add',
              header: () => {
                const hidden = c.fields.filter((f) => !fields.includes(f));
                return (
                  <span
                    title="Add property"
                    onClick={(e) =>
                      openMenu(e, [
                        ...hidden.map((f) => ({ id: f.id, label: 'Show ' + f.label, icon: 'ti-eye', run: () => app.ws.updateView(c.id, view.id, { fieldIds: [...fields.map((x) => x.id), f.id] }) })),
                        ...(hidden.length ? [{ id: 's', sep: true }] : []),
                        ...addFieldMenu(c),
                      ])
                    }
                  >
                    <i aria-hidden="true" className="ti ti-plus" />
                  </span>
                );
              },
              cell: () => null,
            }),
          ]
        : []),
    ],
    // Cells and header menus hold the field and view objects they were built with, so rebuild whenever either
    // changes (an option added, "Allow multiple values" flipped). Both are replaced on every write, while
    // page edits leave them alone, so editing values doesn't rebuild the columns.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [c.id, c.kind, c.fields, view, readOnly],
  );
  const table = useTable({ features, columns, data, getRowId: (p: Page) => p.id } as never) as unknown as ReturnType<typeof useTable>;
  const t = table as unknown as {
    getHeaderGroups(): { id: string; headers: { id: string; isPlaceholder: boolean }[] }[];
    getRowModel(): { rows: { id: string; original: Page; getAllCells(): { id: string; column: { id: string } }[] }[] };
    FlexRender: React.FC<{ header?: unknown; cell?: unknown }>;
  };
  // The selection is a page, not a position: rows come and go above it as others open and close. A selected
  // row that has been folded away hands the selection to the row it's inside.
  const [selId, setSelId] = useState<string | null>(null);
  const sel = useMemo(() => {
    for (let id = selId; id; id = tree.parent.get(id) ?? null) {
      const i = data.findIndex((p) => p.id === id);
      if (i >= 0) return i;
    }
    return -1;
  }, [selId, data, tree]);
  const setSel = (next: number | ((s: number) => number)) => setSelId(data[typeof next === 'function' ? next(sel) : next]?.id ?? null);
  const toggle = (row: TreeRow) => (setSelId(row.page.id), setOpen(row.page.id, !row.open));
  const rowCtx = useMemo(() => ({ byId: new Map(treed.map((r) => [r.page.id, r])), nested: tree.kids.size > 0, onToggle: toggle }), [treed, tree, setOpen]);
  const wrap = useRef<HTMLDivElement>(null);
  // values typed as text are edited in their cell; others (choices, dates, people…) open their picker
  const editable = (p: Page, f: Field) => !readOnly && f.type !== 'formula' && (c.kind !== 'dynamic' || !!app.store.collection(p.collectionId)?.fields.some((x) => x.id === f.id));
  /** Tab from a text cell: on to the next one typed as text, across rows, as in a spreadsheet */
  const tabFrom = (rowIdx: number, f: Field, dir: 1 | -1) => {
    const rows = t.getRowModel().rows;
    const cells = rows.flatMap((r, ri) => fields.filter((x) => typedAsText(x) && editable(r.original, x)).map((x) => ({ ri, f: x, p: r.original })));
    const at = cells.findIndex((x) => x.ri === rowIdx && x.f.id === f.id);
    const next = cells[at + dir];
    if (!next) return;
    setSel(next.ri);
    setEdit({ page: next.p, field: next.f, rect: new DOMRect() });
  };
  return (
    <div className="table-wrap" ref={wrap} tabIndex={0} onKeyDown={(e) => {
      if ((e.target as HTMLElement).closest('input, textarea')) return; // typing in a cell
      const rows = t.getRowModel().rows;
      if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(rows.length - 1, s + 1)));
      else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)));
      // → opens the row, then steps into it; ← closes it, then steps out to the row it's under
      else if (e.key === 'ArrowRight' && treed[sel]?.kids) (e.preventDefault(), treed[sel].open ? setSel(sel + 1) : setOpen(treed[sel].page.id, true));
      else if (e.key === 'ArrowLeft' && treed[sel]?.open) (e.preventDefault(), setOpen(treed[sel].page.id, false));
      else if (e.key === 'ArrowLeft' && treed[sel]?.parentId) (e.preventDefault(), setSelId(treed[sel].parentId));
      else if (e.key === 'Enter' && rows[sel]) app.openPage(rows[sel].original.id, { aside: e.metaKey || e.ctrlKey });
      else if (e.key === ' ' && rows[sel]) (e.preventDefault(), app.openPage(rows[sel].original.id, { aside: true }));
      else if (!readOnly && (e.key === 'Backspace' && (e.metaKey || e.ctrlKey)) && rows[sel]) void moveToTrash([rows[sel].original.id]);
    }} style={{ outline: 'none' }}>
      <TableRows.Provider value={rowCtx}>
      <table className="grid">
        <thead>
          {t.getHeaderGroups().map((g) => (
            <tr key={g.id}>
              {g.headers.map((h) => (
                <th key={h.id} style={h.id === '_add' ? { width: 32 } : undefined}>{h.isPlaceholder ? null : <t.FlexRender header={h} />}</th>
              ))}
            </tr>
          ))}
        </thead>
        <tbody>
          {t.getRowModel().rows.map((row, i) => (
            <tr key={row.id} className={cx(i === sel && 'sel', !!row.original.archivedAt && 'archived')} onContextMenu={(e) => (e.preventDefault(), openMenu(e, pageRowMenu(row.original, () => setOpen(row.original.id, true))))}>
              {row.getAllCells().map((cell) => {
                const colId = cell.column.id;
                const f = c.fields.find((x) => x.id === colId);
                const inPlace = !!f && edit?.page.id === row.original.id && edit.field.id === f.id && typedAsText(f);
                return (
                  <td
                    key={cell.id}
                    className={cx(colId === 'title' ? 'title-cell' : f && editable(row.original, f) && 'cell', inPlace && 'editing')}
                    onClick={(e) => {
                      setSel(i);
                      if (inPlace) return;
                      if (colId === 'title') app.openPage(row.original.id, { aside: aside(e) });
                      else if (f && editable(row.original, f)) {
                        if (f.type === 'checkbox') toggleCheckbox(f, row.original);
                        else setEdit({ page: row.original, field: f, rect: (e.currentTarget as HTMLElement).getBoundingClientRect() });
                      }
                    }}
                  >
                    {inPlace ? (
                      <>
                        {/* the value stays, hidden, so the column keeps its width while the input lies over it */}
                        <span className="cell-hold"><t.FlexRender cell={cell} /></span>
                        <PropInput field={f} page={app.store.page(row.original.id) ?? row.original} onClose={() => setEdit(null)} onTab={(dir) => tabFrom(i, f, dir)} />
                      </>
                    ) : (
                      <t.FlexRender cell={cell} />
                    )}
                    {colId === 'title' && <SearchNote page={row.original} fields={fields} />}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      </TableRows.Provider>
      {c.kind !== 'dynamic' && !readOnly && (
        <div className="new-row" onClick={() => newPage(c.id, '', { aside: true })}>
          <i aria-hidden="true" className="ti ti-plus" /> New {c.itemName ?? 'page'}
        </div>
      )}
      {edit && !typedAsText(edit.field) && <PropEditor field={edit.field} page={app.store.page(edit.page.id) ?? edit.page} anchor={edit.rect} onClose={() => setEdit(null)} />}
    </div>
  );
}

/** `onSubPage` runs when a sub-page is made from the menu: a row that nests its sub-pages opens to show it */
export function pageRowMenu(p: Page, onSubPage?: () => void): MenuItem[] {
  return [
    { id: 'open', label: 'Open', icon: 'ti-file', run: () => app.openPage(p.id) },
    { id: 'aside', label: 'Open aside', icon: 'ti-layout-sidebar-right', wideOnly: true, run: () => app.openPage(p.id, { aside: true }) },
    // the new page opens beside the view, as the view's own "New" row does, so the row it went under stays in sight
    ...(app.readOnly.get() ? [] : [{ id: 'sub', label: 'New sub-page', icon: 'ti-file-plus', run: () => newPage(p.collectionId, '', { aside: true, parentId: p.id }) && onSubPage?.() }]),
    { id: 'move', label: 'Move to collection…', icon: 'ti-folder-symlink', run: () => app.ui.update({ palette: { mode: 'move', payload: p.id } }) },
    { id: 's', sep: true },
    ...archiveMenuItems(p),
    { id: 'trash', label: 'Move to trash', icon: 'ti-trash', danger: true, run: () => void moveToTrash([p.id]) },
  ];
}

// ---------------- board ----------------

// a card's column is its value for the property the view groups by (shared/board.ts has the columns' rules)
const valueKey = groupKey;

function BoardView({ c, view, pages, parents }: { c: Collection; view: View; pages: Page[]; parents: ReadonlyMap<string, Page> }) {
  const f = c.fields.find((x) => x.id === view.groupFieldId);
  const groups = boardGroups(f, pages, { members: app.members().filter((m) => !m.isAgent), title: (id) => pageTitle(app.store.page(id)) });
  const byGroup = groupPages(groups, f, pages);
  const [over, setOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const shown = shownGroups(groups, (id) => byGroup.get(id)?.length ?? 0, !!dragging);
  const { folded, change } = useFolded(c, view);
  // The column a fold was made from holds still: "Fold all others" and "Unfold all" change the widths of the
  // columns to its left, so the board scrolls by as much as the column would have moved. Focus stays with it
  // too (its fold control and its strip replace each other), so the keyboard can fold a column and open it again.
  const board = useRef<HTMLDivElement>(null);
  const acted = useRef<{ id: string; left: number } | null>(null);
  const column = (id: string) => [...(board.current?.children ?? [])].find((el) => (el as HTMLElement).dataset.group === id);
  const fold = (fn: FoldChange, from: string) => {
    acted.current = { id: from, left: column(from)?.getBoundingClientRect().left ?? 0 };
    change(fn);
  };
  useLayoutEffect(() => {
    const a = acted.current;
    acted.current = null;
    const el = a && column(a.id);
    if (el && board.current) board.current.scrollLeft += el.getBoundingClientRect().left - a.left;
  });
  const cardFields = (view.fieldIds ?? []).map((id) => c.fields.find((x) => x.id === id)).filter((x): x is Field => !!x && x.id !== f?.id);
  // what a card says about its page, for the search: its own properties and the column it's in
  const onCard = f ? [...cardFields, f] : cardFields;
  // the "…" on a card lists the column's own property first: it has no chip on the card, the column stands for it
  const menuFields = f ? [f, ...cardFields] : cardFields;
  // Adding cards by typing: the column and the end of it a composer is open at, and the cards made in it so
  // far. Those stay beside the composer while it's open, read from the store as they are now.
  const readOnly = useObservable(app.readOnly);
  const edit = !readOnly;
  const canAdd = c.kind !== 'dynamic' && !readOnly;
  const [adding, setAdding] = useState<{ gid: string; at: AddAt; made: string[] } | null>(null);
  const composer = useRef<BoardComposerHandle>(null);
  const added = useData(app.store, () => (adding && f ? adding.made.map((id) => app.store.page(id)).filter((p): p is Page => !!p && p.collectionId === c.id && valueKey(f, p) === adding.gid) : []), [adding, f, c.id]);
  const compose = (gid: string, at: AddAt) => {
    composer.current?.flush(); // what's typed in the open one becomes a card where it was typed
    if (adding?.gid === gid && adding.at === at) composer.current?.focus();
    else setAdding({ gid, at, made: [] });
  };
  const add = (title: string, open: boolean) => {
    const now = app.store.collection(c.id);
    const v = now?.views.find((x) => x.id === view.id);
    if (!adding || !f || !now || !v) return;
    const column = v.sortFieldId === 'custom' ? sortPages(now, v, app.store.pagesIn(c.id)).filter((p) => valueKey(f, p) === adding.gid).map((p) => p.id) : [];
    const p = addCard(app.ws, { collectionId: c.id, view: v, field: f, columnId: adding.gid, column, title, at: adding.at });
    if (open) openNewPage(p, true);
    else setAdding((a) => a && { ...a, made: [...a.made, p.id] });
  };
  // a composer can't stay open in a column that was folded from elsewhere ("Fold all others")
  const addingFolded = !!adding && folded.has(adding.gid);
  useEffect(() => {
    if (addingFolded) setAdding(null);
  }, [addingFolded]);
  const drop = (gid: string, beforeId: string | null) => {
    const id = dragging;
    setOver(null);
    setDragging(null);
    if (!id || !f || readOnly) return;
    const p = app.store.page(id);
    if (!p) return;
    app.ws.transact(() => {
      if (valueKey(f, p) !== gid) app.ws.setProp(id, f.id, f.type === 'checkbox' ? gid === 'true' : gid || null);
      // custom order within the column
      const order = (view.customOrder ?? pages.map((x) => x.id)).filter((x) => x !== id);
      const at = beforeId ? order.indexOf(beforeId) : -1;
      if (at >= 0) order.splice(at, 0, id);
      else order.push(id);
      app.ws.updateView(c.id, view.id, { customOrder: order, sortFieldId: 'custom' });
    });
  };
  const [cursor, setCursor] = useState<string | null>(null);
  const [peek, setPeek] = useState<string | null>(null);
  const columns = shown.filter((g) => !folded.has(g.id)).map((g) => byGroup.get(g.id) ?? []);
  const preview = peek ? pages.find((p) => p.id === peek && !folded.has(valueKey(f, p))) : undefined;
  const pendingFocus = useRef<string | null>(null);
  // Keep a destination mounted even across a virtual scroll or a move between columns.
  const focusCard = (id: string) => {
    pendingFocus.current = id;
    setCursor(id);
  };
  useLayoutEffect(() => {
    if (peek && !preview) setPeek(null);
    const id = pendingFocus.current;
    if (!id) return;
    pendingFocus.current = null;
    const title = board.current?.querySelector<HTMLElement>('[data-card="' + CSS.escape(id) + '"] .board-title');
    title?.focus({ preventScroll: true });
    title?.closest('.card')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  });
  // Opening the dock, resizing a panel or changing preview height can clip a
  // selected card. Never reset a manual scroll just because another page synced.
  useLayoutEffect(() => {
    const el = board.current;
    if (!el || !peek) return;
    const reveal = () => el.querySelector('.peeking')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const resize = new ResizeObserver(reveal);
    resize.observe(el);
    reveal();
    return () => resize.disconnect();
  }, [peek]);
  const closePeek = () => {
    if (peek) focusCard(peek);
    setPeek(null);
  };
  const showPeek = (id: string) => {
    if (peek === id) return closePeek();
    setCursor(id);
    setPeek(id);
  };
  const navigate = (id: string, key: string) => {
    const next = adjacentCard(columns, id, key);
    if (!next) return;
    if (peek === id) showPeek(next.id);
    else {
      setPeek(null);
      focusCard(next.id);
    }
  };
  const rename = async (p: Page, button: HTMLElement) => {
    const title = await promptDialog({ title: 'Rename page', value: p.title, confirmLabel: 'Rename', validate: (v) => v.trim() ? null : 'Enter a title' });
    const current = app.store.page(p.id);
    if (title && current && !app.readOnly.get() && current.title !== title.trim()) {
      if (current.title !== p.title) app.toast({ title: 'This title changed while you were editing. Try again.', kind: 'error' });
      else {
        const dup = app.store.pageByTitle(title.trim());
        if (dup && dup.id !== p.id) app.toast({ title: 'Another page has this title', message: 'Links to this title will point to the older page.', kind: 'error' });
        app.ws.renamePage(p.id, title.trim());
      }
    }
    button.focus();
  };
  if (!f) return <div className="empty-state">Choose a property to group by: <span className="muted">open View options (top right of this view).</span></div>;
  const canMove = (p: Page) => edit && groups.length > 1 && !!cardPropClick(f, app.store.collection(p.collectionId)?.fields);
  const move = (p: Page, button: HTMLElement) => {
    const choices = groups.filter((g) => g.id !== valueKey(f, p)).map((g) => ({
      id: 'move:' + g.id, label: g.label, run: () => {
        if (app.readOnly.get() || !app.store.page(p.id)) return;
        app.ws.transact(() => {
          app.ws.setProp(p.id, f.id, columnValue(f.type, g.id));
          if (folded.has(g.id)) change((now) => now.filter((id) => id !== g.id));
        });
        focusCard(p.id);
      },
    }));
    if (choices.length) openMenu(button.getBoundingClientRect(), [{ id: 'head', head: true, label: 'Move to' }, ...choices], { target: button });
  };
  // Only custom order can honour "below". A property-sorted board keeps its sort.
  const canInsert = canAdd && view.sortFieldId === 'custom';
  const insertBelow = async (p: Page, button: HTMLElement) => {
    const title = await promptDialog({ title: 'Insert card below', value: '', confirmLabel: 'Add', validate: (v) => v.trim() ? null : 'Enter a title' });
    const now = app.store.collection(c.id);
    const v = now?.views.find((x) => x.id === view.id);
    const field = now?.fields.find((x) => x.id === v?.groupFieldId);
    const anchor = app.store.page(p.id);
    if (!title || !now || !field || v?.sortFieldId !== 'custom' || anchor?.collectionId !== c.id || app.readOnly.get()) return button.focus();
    const gid = valueKey(field, anchor);
    // The end of the prefix through this card is directly below it, even for a
    // partly ordered column. Include filtered-out cards to preserve their order.
    const ids = sortPages(now, v, app.store.pagesIn(c.id)).filter((x) => valueKey(field, x) === gid).map((x) => x.id);
    const added = addCard(app.ws, { collectionId: c.id, view: v, field, columnId: gid, column: ids.slice(0, ids.indexOf(p.id) + 1), title: title.trim(), at: 'bottom' });
    setPeek(null);
    focusCard(added.id);
  };
  const cardKey = (e: React.KeyboardEvent<HTMLButtonElement>, p: Page) => {
    if (e.altKey || e.metaKey || e.ctrlKey || e.nativeEvent.isComposing || e.currentTarget.hasAttribute('data-menu-open')) return;
    if (e.shiftKey) {
      if (e.key === 'Enter' && canInsert) {
        e.preventDefault();
        e.stopPropagation();
        void insertBelow(p, e.currentTarget);
      }
      return;
    }
    if (e.key.startsWith('Arrow')) navigate(p.id, e.key);
    else if (e.key === ' ') showPeek(p.id);
    else if (e.key === 'Escape' && peek) closePeek();
    else if (e.key === 'r' && edit && !p.journalDate) void rename(p, e.currentTarget);
    else if (e.key === 'm' && canMove(p)) move(p, e.currentTarget);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  const grid = (
    <BoardScroll id={c.id + ':' + view.id} boardRef={board}>
      {shown.map((g) => {
        const here = canAdd && adding?.gid === g.id ? adding.at : null;
        const inGroup = byGroup.get(g.id) ?? [];
        const items = here ? besideComposer(inGroup, added, here) : inGroup;
        const itemName = c.itemName ?? 'page';
        const composing = here && (
          <BoardComposer key="add" handle={composer} icon={newPageIcon(c)} label={`New ${itemName}`} end={here === 'bottom'} cards={items.length} onAdd={add} onClose={() => setAdding(null)} />
        );
        const isFolded = folded.has(g.id);
        const toggle = () => {
          // folding the column a card is being typed into: what's typed becomes a card first, as clicking away does
          if (here) (composer.current?.flush(), setAdding(null));
          fold((now) => toggleFold(now, g.id), g.id);
        };
        const menu = (e: React.MouseEvent) => (e.preventDefault(), openMenu(e, columnMenu(g, groups, shown, folded, (fn) => fold(fn, g.id))));
        // a folded column is still a place to drop a card
        const target = {
          onDragOver: (e: React.DragEvent) => {
            e.preventDefault();
            setOver(g.id);
          },
          onDragLeave: (e: React.DragEvent) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver((cur) => (cur === g.id ? null : cur));
          },
          onDrop: (e: React.DragEvent) => {
            e.preventDefault();
            const card = (e.target as HTMLElement).closest<HTMLElement>('[data-card]');
            drop(g.id, card && card.dataset.card !== dragging ? card.dataset.card! : null);
          },
        };
        // its cards aren't mounted: folding the long columns is also what keeps a big board light
        if (isFolded)
          return (
            <div key={g.id || '_none'} data-group={g.id} className={cx('board-col folded', over === g.id && 'over')} {...target} onContextMenu={menu}>
              <FoldedColumn g={g} count={items.length} onUnfold={toggle} focus={acted.current?.id === g.id} />
            </div>
          );
        return (
          <div key={g.id || '_none'} data-group={g.id} className={cx('board-col', over === g.id && 'over')} {...target}>
            <div className="board-col-head" onContextMenu={menu}>
              <GroupLabel g={g} />
              <span className="n">{items.length}</span>
              <span className="spacer" />
              <FoldButton g={g} onFold={toggle} focus={acted.current?.id === g.id} />
              {canAdd && (
                <button className="icon-btn" title={`New ${itemName} at the top`} aria-label={`New ${itemName} at the top of ${g.label}`} onClick={() => compose(g.id, 'top')}>
                  <i aria-hidden="true" className="ti ti-plus" />
                </button>
              )}
            </div>
            {here === 'top' && composing}
            <BoardCards column={g.id} items={items} keep={dragging ?? cursor} adding={here}>{(p) => (
              <div
                key={p.id}
                data-card={p.id}
                className={cx('card', peek === p.id && 'peeking', dragging === p.id && 'dragging', !!p.archivedAt && 'archived')}
                draggable={edit}
                onDragStart={(e) => {
                  setDragging(p.id);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', pageTitle(p));
                }}
                onDragEnd={() => {
                  setDragging(null);
                  setOver(null);
                }}
                onClick={() => app.openPage(p.id, { aside: true })}
                onContextMenu={(e) => (e.preventDefault(), openMenu(e, pageRowMenu(p)))}
              >
                <CardCrumb parent={parents.get(p.id)} openAside />
                <div className="card-title">
                  <button
                    type="button"
                    className="bare-btn board-title"
                    data-insert={canInsert || undefined}
                    data-move={canMove(p) || undefined}
                    data-rename={(edit && !p.journalDate) || undefined}
                    onFocus={(e) => {
                      const panel = e.currentTarget.closest<HTMLElement>('[data-panel]');
                      if (panel) app.setActivePanel(Number(panel.dataset.panel));
                      setCursor(p.id);
                    }}
                    onKeyDown={(e) => cardKey(e, p)}
                  >
                    <i aria-hidden="true" className={'ti ' + pageIcon(p)} /> {pageTitle(p)}
                  </button>
                  <CardMore page={p} fields={menuFields} edit={edit} />
                </div>
                <SearchNote page={p} fields={onCard} />
                <CardMeta mode={view.taskProgress} p={p} fields={cardFields} edit={edit} onPeek={() => showPeek(p.id)} expanded={peek === p.id} />
              </div>
            )}</BoardCards>
            {here === 'bottom'
              ? composing
              : canAdd && (
                  <button className="board-add" onClick={() => compose(g.id, 'bottom')}>
                    <i aria-hidden="true" className="ti ti-plus" /> New {itemName}
                  </button>
                )}
          </div>
        );
      })}
    </BoardScroll>
  );
  return (
    <>
      {grid}
      {preview && <BoardPeek mode={view.taskProgress} page={preview} edit={edit} close={closePeek} navigate={(key) => navigate(preview.id, key)} />}
    </>
  );
}

function CardMeta({ p, fields, edit, onPeek, expanded, mode = 'all' }: { mode?: TaskProgress; p: Page; fields: Field[]; edit: boolean; onPeek?: () => void; expanded?: boolean }) {
  // Arrowing between cards changes focus without changing the outline.
  const { done, total } = useMemo(() => {
    const progress = checklist(app.store.flatten(p.id), mode);
    return { done: progress.done, total: progress.total };
  }, [p.id, mode, app.store.version]);
  const summary = total ? progressLabels[mode] + ' · ' + done + ' of ' + total + ' done' : undefined;
  const meter = total ? <TaskMeter done={done} total={total} label={progressLabels[mode]} /> : null;
  return (
    <div className="card-props">
      <CardProps page={p} fields={fields} edit={edit} />
      {onPeek ? (
        <button className="bare-btn peek-trigger" aria-label={'Peek at ' + pageTitle(p)} aria-expanded={expanded}
          aria-description={summary} title={[summary, expanded ? 'Close peek' : 'Peek (Space)'].filter(Boolean).join(' · ')} onClick={(e) => { e.stopPropagation(); onPeek(); }}>
          {meter}
          <i aria-hidden="true" className="ti ti-eye" />
        </button>
      ) : meter}
    </div>
  );
}

// ---------------- list ----------------

function preview(p: Page, n = 3): string {
  return app.store
    .flatten(p.id)
    .slice(0, n)
    .map((r) => displayText(r.block.text ?? ''))
    .filter(Boolean)
    .join(' · ');
}

function bucket(ts: number) {
  const d = (Date.now() - ts) / 864e5;
  if (d < 1 && new Date(ts).toDateString() === new Date().toDateString()) return 'Today';
  if (d < 2) return 'Yesterday';
  if (d < 7) return 'Previous 7 days';
  if (d < 30) return 'Previous 30 days';
  if (new Date(ts).getFullYear() === new Date().getFullYear()) return 'Earlier this year';
  return 'Older';
}

function ListView({ c, view, pages, all, filter }: { c: Collection; view: View; pages: Page[]; all: Page[]; filter: string | null }) {
  const f = c.fields.find((x) => x.id === view.groupFieldId);
  // sub-pages nest under their parent, and go where it goes: a group holds its top-level pages and what's under them
  const tree = useMemo(() => buildPageTree(pages, all), [pages, all]);
  const { isOpen, setOpen } = useOpenRows(`${c.id}:${view.id}`, filter);
  const rows = useMemo(() => treeRows(tree, isOpen), [tree, isOpen]);
  const nested = tree.kids.size > 0;
  const toggle = (row: TreeRow) => setOpen(row.page.id, !row.open);
  const groups = new Map<string, { label: string; rows: TreeRow[] }>();
  if (f) {
    const defs = boardGroups(f, pages, { members: app.members(), title: (id) => pageTitle(app.store.page(id)) });
    for (const def of defs) groups.set(def.id, { label: def.label, rows: [] });
    let cur = '';
    for (const row of rows) {
      if (!row.depth) {
        const k = valueKey(f, row.page);
        cur = groups.has(k) ? k : '';
      }
      groups.get(cur)?.rows.push(row);
    }
    for (const [k, entry] of groups) if (!entry.rows.length) groups.delete(k);
  } else {
    let g = '';
    for (const row of rows) {
      const p = row.page;
      if (!row.depth) g = view.sortFieldId === 'modified' || view.sortFieldId === 'created' ? bucket(view.sortFieldId === 'created' ? p.createdAt : p.updatedAt) : '';
      const entry = groups.get(g);
      if (entry) entry.rows.push(row);
      else groups.set(g, { label: g, rows: [row] });
    }
  }
  const fields = (view.fieldIds ?? []).map((id) => c.fields.find((x) => x.id === id)).filter((x): x is Field => !!x);
  const menuFields = f ? [f, ...fields] : fields;
  const edit = !useObservable(app.readOnly);
  if (!pages.length) return <div className="empty-state">Nothing here yet.</div>;
  return (
    <div className={cx('list-view', nested && 'nested')}>
      {[...groups.entries()].map(([gid, { label, rows: rs }]) => (
        <div key={gid}>
          {label && <div className="list-group-head">{label}</div>}
          {rs.map((row) => {
            const p = row.page;
            return (
            <div key={p.id} className={cx('list-item tree-row', !!p.archivedAt && 'archived')} style={{ ['--depth' as string]: row.depth } as React.CSSProperties} onClick={(e) => app.openPage(p.id, { aside: aside(e) })} onContextMenu={(e) => (e.preventDefault(), openMenu(e, pageRowMenu(p, () => setOpen(p.id, true))))}>
              <div className="t">
                {nested && <RowCaret row={row} onToggle={toggle} />}
                <i aria-hidden="true" className={'ti ' + pageIcon(p)} style={{ color: 'var(--fg-3)' }} /> <RowCrumb pages={row.crumb} />{pageTitle(p)}
                <SubCount row={row} />
                <span className="spacer" />
                <span className="muted small list-time" style={{ fontWeight: 400 }}>
                  {timeAgo(p.updatedAt)}
                  <CardMore page={p} fields={menuFields} edit={edit} />
                </span>
              </div>
              <SearchNote page={p} fields={f ? [...fields, f] : fields} lines={view.showPreviews !== false ? 3 : 0} />
              {view.showPreviews !== false && <div className="p">{preview(p)}</div>}
              {fields.length > 0 && (
                <div className="card-props">
                  <CardProps page={p} fields={fields} edit={edit} />
                </div>
              )}
            </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

// ---------------- gallery ----------------

function GalleryView({ c, view, pages, parents }: { c: Collection; view: View; pages: Page[]; parents: ReadonlyMap<string, Page> }) {
  const dark = useDarkArt();
  const cover = c.fields.find((f) => f.id === view.coverFieldId) ?? c.fields.find((f) => f.type === 'image');
  const fields = (view.fieldIds ?? []).map((id) => c.fields.find((x) => x.id === id)).filter((x): x is Field => !!x);
  const edit = !useObservable(app.readOnly);
  return (
    <div className="gallery">
      {pages.map((p) => {
        const img = cover ? (p.props?.[cover.id] as string | undefined) : undefined;
        const scene = !img && p.banner?.startsWith('sage:') ? resolveScene(p.banner.slice(5), p.title) : null;
        const bg = scene ? undefined : img ? `url(${Array.isArray(img) ? img[0] : img})` : p.banner ? (p.banner.startsWith('linear') ? p.banner : `url(${p.banner})`) : undefined;
        return (
          <div key={p.id} className={cx('card', !!p.archivedAt && 'archived')} onClick={(e) => app.openPage(p.id, { aside: aside(e) })} onContextMenu={(e) => (e.preventDefault(), openMenu(e, pageRowMenu(p)))}>
            <div className="cover" style={bg ? { backgroundImage: bg } : undefined}>{scene ? <SceneArt id={scene.id} dark={dark} /> : !bg && preview(p, 6)}</div>
            <div className="card-body">
              <CardCrumb parent={parents.get(p.id)} />
              <div className="card-title">
                <i aria-hidden="true" className={'ti ' + pageIcon(p)} style={{ color: 'var(--fg-3)' }} /> {pageTitle(p)}
                <CardMore page={p} fields={fields} edit={edit} />
              </div>
              <SearchNote page={p} fields={fields} lines={bg ? 0 : 6} />
              <CardMeta mode={view.taskProgress} p={p} fields={fields} edit={edit} />
            </div>
          </div>
        );
      })}
      {c.kind !== 'dynamic' && (
        <div className="card" style={{ display: 'grid', placeItems: 'center', minHeight: 160, color: 'var(--fg-3)' }} onClick={() => newPage(c.id)}>
          <span><i aria-hidden="true" className="ti ti-plus" /> New</span>
        </div>
      )}
    </div>
  );
}

// ---------------- calendar ----------------

/** A calendar needs a date to place pages on. Rather than only saying so, offer to add one, and use it here. */
function CalendarNeedsDate({ c, view }: { c: Collection; view: View }) {
  const readOnly = useObservable(app.readOnly);
  const canAdd = c.kind !== 'dynamic' && !readOnly;
  const add = async () => {
    const label = await promptDialog({
      title: 'New Date & Time property',
      label: 'Name',
      value: 'Date',
      confirmLabel: 'Add property',
      validate: (v) => (!v.trim() ? 'Give it a name' : c.fields.some((x) => x.label.toLowerCase() === v.trim().toLowerCase()) ? 'A property with this name exists' : null),
    });
    if (!label) return;
    const field = app.ws.addField(c.id, { label: label.trim(), type: 'datetime' });
    app.ws.updateView(c.id, view.id, { dateFieldId: field.id });
  };
  return (
    <div className="empty-state">
      <div>A calendar places pages by a Date & Time property, and {c.name} has none yet.</div>
      {canAdd && (
        <button className="btn small" style={{ marginTop: 12 }} onClick={add}>
          <i aria-hidden="true" className="ti ti-calendar-plus" /> Add a date property
        </button>
      )}
    </div>
  );
}

function CalendarView({ c, view, pages }: { c: Collection; view: View; pages: Page[] }) {
  const f = c.fields.find((x) => x.id === view.dateFieldId) ?? c.fields.find((x) => x.type === 'datetime');
  if (!f) return <CalendarNeedsDate c={c} view={view} />;
  return <CalendarGrid c={c} field={f} pages={pages} />;
}

// ---------------- plugin custom view ----------------

function CustomView({ c, view, pages }: { c: Collection; view: View; pages: Page[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const factory = useObservable(pluginHost.version, () => pluginHost.views.get(c.id)?.get(view.customType ?? view.label));
  const hooks = useRef<ViewHooks | null>(null);
  const pagesRef = useRef(pages);
  pagesRef.current = pages;
  const [error, setError] = useState<string | null>(null);
  /** the view has had its first onRefresh (when it was made), with the pages as they were then */
  const primed = useRef(false);
  const owner = 'coll:' + c.id;
  useEffect(() => {
    const el = ref.current;
    if (!factory || !el) return;
    el.innerHTML = '';
    setError(null);
    let destroyed = false;
    const records = () => pagesRef.current.map((p) => new PluginRecord(p));
    const open = (guid: string, aside?: boolean) => app.openPage(guid, { aside });
    // each hook is the plugin's: one that throws is reported and the view carries on
    const call = <K extends keyof ViewHooks>(k: K, ...a: Parameters<NonNullable<ViewHooks[K]>>) => pluginHost.guard(owner, `the “${view.label}” view’s ${k}`, () => (hooks.current?.[k] as ((...x: unknown[]) => unknown) | undefined)?.(...a))();
    primed.current = false;
    try {
      hooks.current = factory({
        instanceId: view.id + ':' + Math.random().toString(36).slice(2, 8),
        element: el,
        collection: { guid: c.id, name: c.name },
        getElement: () => el,
        isDestroyed: () => destroyed,
        getRecords: records,
        getAllRecords: records,
        getRecord: (guid) => pluginHost.record(guid),
        openRecord: (guid, o) => open(guid, o?.aside),
        openRecordInThisPanel: (guid) => open(guid),
        openRecordInOtherPanel: (guid) => open(guid, true),
        createRecord: (title = '') => (c.kind === 'dynamic' ? null : app.ws.createPage({ collectionId: c.id, title }).id),
        supportsCreateRecord: () => c.kind !== 'dynamic' && !app.readOnly.get(),
        getRecordTypeName: () => c.itemName ?? 'page',
        getVisiblePropertyIds: () => view.fieldIds ?? c.fields.map((f) => f.id),
        makeWideLayout: () => el.closest('.page')?.classList.add('wide'),
        makeNormalLayout: () => el.closest('.page')?.classList.remove('wide'),
        setSortColumn: (field, dir) => {
          const f = app.ws.resolveField(c, field);
          if (!app.readOnly.get()) app.ws.updateView(c.id, view.id, { sortFieldId: f?.id ?? field, sortDir: dir });
        },
        isViewingOldVersion: () => false,
      });
    } catch (e) {
      pluginHost.report(owner, e, `the “${view.label}” view`, { quiet: true });
      setError((e as Error).message);
      return;
    }
    call('onLoad');
    call('onRefresh', { records: records(), invalidatedGuids: null });
    const win = el.ownerDocument.defaultView!;
    const ro = new win.ResizeObserver(() => call('onPanelResize'));
    ro.observe(el);
    const key = (e: KeyboardEvent) => call('onKeyboardNavigation', { e });
    const focus = () => call('onFocus');
    const blur = () => call('onBlur');
    el.addEventListener('keydown', key);
    el.addEventListener('focusin', focus);
    el.addEventListener('focusout', blur);
    return () => {
      destroyed = true;
      ro.disconnect();
      el.removeEventListener('keydown', key);
      el.removeEventListener('focusin', focus);
      el.removeEventListener('focusout', blur);
      call('onDestroy');
      hooks.current = null;
    };
  }, [factory, c.id, view.id]);
  // which pages changed since the last refresh, so a view can redraw only those
  const last = useRef<Map<string, Page>>(new Map());
  useEffect(() => {
    const changed = new Set<string>();
    const now = new Map(pages.map((p) => [p.id, p]));
    for (const [id, p] of now) if (last.current.get(id) !== p) changed.add(id);
    for (const id of last.current.keys()) if (!now.has(id)) changed.add(id);
    const first = !primed.current;
    primed.current = true;
    last.current = now;
    if (first || !hooks.current) return;
    pluginHost.guard(owner, `the “${view.label}” view’s onRefresh`, () => hooks.current?.onRefresh?.({ records: pages.map((p) => new PluginRecord(p)), invalidatedGuids: changed }))();
  }, [pages]);
  if (!factory) return <div className="empty-state">This view is provided by a plugin (“{view.customType ?? view.label}”) that isn’t loaded.</div>;
  return (
    <>
      {error && <div className="empty-state">This view couldn’t be drawn: {error}</div>}
      <div ref={ref} className="custom-view" />
    </>
  );
}

// ---------------- menus ----------------

export function collectionMenu(c: Collection): MenuItem[] {
  const ws = app.ws;
  const isDefault = app.store.setting<string>('defaultCollection') === c.id;
  return [
    { id: 'settings', label: 'Collection settings…', icon: 'ti-settings', run: () => app.ui.update({ modal: { kind: 'collection', props: { collectionId: c.id } } }) },
    ...(c.kind !== 'dynamic' ? [{ id: 'new', label: `New ${c.itemName ?? 'page'}`, icon: 'ti-plus', run: () => newPage(c.id) }] : []),
    { id: 'rename', label: 'Rename…', icon: 'ti-pencil', run: async () => { const n = await promptDialog({ title: 'Rename collection', value: c.name, confirmLabel: 'Rename' }); if (n?.trim()) ws.updateCollection(c.id, { name: n.trim() }); } },
    ...(!app.readOnly.get() && (!c.banner || c.banner === VALLEY) ? [{
      id: 'valley', icon: 'ti-mountain', label: c.banner ? 'Remove landscape cover' : 'Add landscape cover',
      run: () => ws.updateCollection(c.id, { banner: c.banner ? null : VALLEY }),
    }] : []),
    ...(c.kind === 'normal' ? [{ id: 'default', label: isDefault ? 'Default for new pages ✓' : 'Default for new pages', icon: 'ti-star', run: () => ws.setSetting('defaultCollection', c.id) }] : []),
    {
      id: 'display',
      label: 'Display in sidebar',
      icon: 'ti-layout-sidebar',
      submenu: (['list', 'subpages', 'modified', 'created', 'none', 'hidden'] as const).filter((d) => c.id !== 'agents' || d !== 'hidden').map((d) => ({
        id: d,
        label: { list: 'List', subpages: 'Sub-pages (tree)', modified: 'By date modified', created: 'By date created', none: "Don't show pages", hidden: 'Hide completely' }[d],
        icon: (c.sidebar?.display ?? 'list') === d ? 'ti-check' : '',
        run: () => ws.updateCollection(c.id, { sidebar: { ...(c.sidebar ?? { display: 'list' }), display: d } }),
      })),
    },
    ...(c.id === 'agents' ? [] : [
      { id: 's', sep: true },
      { id: 'trash', label: 'Move collection to trash', icon: 'ti-trash', danger: true, run: async () => (await confirmDialog({ title: `Move “${c.name}” to the trash?`, message: 'Its pages go with it. You can restore both from Trash.', confirmLabel: 'Move to trash', danger: true })) && trashCollection(c.id) },
    ]),
  ];
}

function addViewMenu(c: Collection, select: (id: string) => void): MenuItem[] {
  const types: ViewType[] = ['table', 'board', 'list', 'gallery', 'calendar'];
  const custom = [...(pluginHost.views.get(c.id)?.keys() ?? [])];
  return [
    ...types.map((t) => ({ id: t, label: t[0].toUpperCase() + t.slice(1), icon: VIEW_ICONS[t], run: () => select(app.ws.addView(c.id, { type: t }).id) })),
    ...custom.map((name) => ({ id: 'c' + name, label: name, icon: 'ti-puzzle', sub: 'plugin', run: () => select(app.ws.addView(c.id, { type: 'custom', customType: name, label: name }).id) })),
  ];
}

function viewMenu(c: Collection, v: View): MenuItem[] {
  return [
    { id: 'rename', label: 'Rename view…', icon: 'ti-pencil', run: async () => { const n = await promptDialog({ title: 'Rename view', value: v.label, confirmLabel: 'Rename' }); if (n?.trim()) app.ws.updateView(c.id, v.id, { label: n.trim() }); } },
    { id: 'del', label: 'Delete view', icon: 'ti-trash', danger: true, run: () => app.ws.removeView(c.id, v.id) },
  ];
}
