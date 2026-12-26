import { useContext, useId, useMemo, useState, useEffect } from 'react';
import { parseInline } from '../../../shared/inline';
import { app } from '../../client/app';
import { useData, useObservable } from '../../client/observable';
import { Outliner } from './Outliner';
import { InlineContext } from './Inline';
import { pageTitle, pageIcon, aside, openPageByTitle } from '../actions';
import { LIVE_QUERY_UNSAFE, liveQueryLine } from './tokens';
import { cx, composing } from '../util';
import { Chevron, Collapse } from '../Disclosure';
import { useStableOrder, outlineOrder } from '../stableOrder';
import type { Block, Page } from '../../../shared/types';

const stop = (e: React.MouseEvent) => e.stopPropagation();

/** {{embed [[Page]]}} or {{embed ((blockId))}}: one copy, editable in both places */
export function Embed({ arg, depth, model }: { arg: string; depth: number; model?: boolean }) {
  const uid = useId();
  const node = parseInline(arg)[0];
  const target = useData(
    app.store,
    () => {
      if (node?.t === 'page') return app.store.pageByTitle(node.title) ?? null;
      if (node?.t === 'ref') return app.store.block(node.id) ?? null;
      return null;
    },
    [arg],
  );
  if (!node || (node.t !== 'page' && node.t !== 'ref')) return <span className="muted">{`{{embed ${arg}}}`}</span>;
  if (!target)
    return (
      <div className="embed-box" onMouseDown={stop} onMouseUp={stop}>
        <span className="muted small">
          {node.t === 'page' && app.store.trashedByTitle(node.title) ? (
            <>
              Embedded page <span className="page-ref trashed" data-preview={'title:' + node.title} onClick={(e) => openPageByTitle(node.title, e)}>{node.title}</span> is in the trash
            </>
          ) : node.t === 'page' ? (
            <>
              Embedded page <span className="page-ref missing" onClick={(e) => openPageByTitle(node.title, e)}>{node.title}</span> doesn’t exist yet
            </>
          ) : (
            'Embedded block not found'
          )}
        </span>
      </div>
    );
  const isPage = node.t === 'page';
  const page = isPage ? (target as Page) : app.store.page((target as Block).pageId);
  if (!isPage) {
    const rawPage = app.store.pages.get((target as Block).pageId);
    const trashedPage = rawPage && app.store.trashOf(rawPage) ? rawPage : null;
    if (trashedPage) {
      return (
        <div className="embed-box" onMouseDown={stop} onMouseUp={stop}>
          <span className="muted small">
            Embedded block is on trashed page{' '}
            <span className="page-ref trashed" data-preview={'page:' + trashedPage.id} onClick={(e) => app.openPage(trashedPage.id, { aside: aside(e) })}>
              {pageTitle(trashedPage)}
            </span>
          </span>
        </div>
      );
    }
    if (!page) {
      return (
        <div className="embed-box" onMouseDown={stop} onMouseUp={stop}>
          <span className="muted small">Embedded block not found</span>
        </div>
      );
    }
  }
  return (
    <div className="embed-box" onMouseDown={stop} onMouseUp={stop} onClick={stop}>
      <div className="embed-head">
        <i aria-hidden="true" className={'ti ' + pageIcon(page)} />
        <span onClick={(e) => (isPage ? app.openPage(target.id, { aside: aside(e) }) : app.openPage((target as Block).pageId, { focus: target.id, aside: aside(e) }))}>
          {pageTitle(page)}
        </span>
        <i aria-hidden="true" className="ti ti-arrows-join" style={{ marginLeft: 'auto' }} title="Transclusion: edits change the original" />
      </div>
      <InlineContext.Provider value={{ depth, model }}>
        {isPage ? (
          <Outliner pageId={target.id} instanceKey={`embed:${uid}:${target.id}`} docMode={!!page?.docMode} readOnly={!!page?.deleted} />
        ) : (
          <Outliner pageId={(target as Block).pageId} rootId={target.id} includeRoot instanceKey={`embed:${uid}:${target.id}`} readOnly={!!page?.deleted} />
        )}
      </InlineContext.Provider>
    </div>
  );
}

/** {{query …}}: live results, real lines you can edit and tick off */
export function LiveQuery({ query, depth, pageId, blockId, model }: { query: string; depth: number; pageId?: string; blockId?: string; model?: boolean }) {
  const [editingQ, setEditingQ] = useState(false);
  const uid = useId();
  const [open, setOpen] = useState(true);
  // debounce recomputation: queries scan the workspace
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const off = app.store.subscribe((c) => {
      if (t) return;
      t = setTimeout(() => {
        t = null;
        setTick((x) => x + 1);
      }, c.origin === 'local' ? 400 : 150);
    });
    return () => {
      off();
      if (t) clearTimeout(t);
    };
  }, []);
  const q = query.trim() || '@today';
  const res = useMemo(() => app.ws.query(q, { limit: 100, vars: pageId ? { currentpage: pageId } : undefined }), [q, tick, pageId]);
  // the order is fixed when the query runs: editing or ticking a line leaves it where it was, and a line
  // that stops matching stays until reload (Thymer semantics), so a ticked task doesn't vanish
  const reset = `${q}\n${pageId ?? ''}`;
  // with @sort the query gives the order: pages and lines follow it, and new matches take their place in it
  const sorted = !!res.sorted;
  const pageIds = useStableOrder(useMemo(() => res.pages.map((p) => p.id), [res]), reset, (id) => !!app.store.page(id), sorted);
  const shown = useStableOrder(useMemo(() => res.blocks.map((b) => b.id), [res]), reset, (id) => !!app.store.block(id), sorted);
  const byPage = useMemo(() => {
    const m = new Map<string, string[]>();
    const all = new Set(shown);
    for (const id of shown) {
      const b = app.store.block(id);
      if (!b) continue;
      // skip results nested under another result (they render as its children)
      if (app.store.ancestors(b.id).some((a) => all.has(a.id))) continue;
      m.set(b.pageId, [...(m.get(b.pageId) ?? []), id]);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shown, tick]);
  const groupIds = useStableOrder(useMemo(() => [...byPage.keys()], [byPage]), reset, (pid) => byPage.has(pid), sorted);
  const groups = useMemo(
    () => groupIds.filter((pid) => byPage.has(pid)).map((pid) => [pid, sorted ? byPage.get(pid)! : outlineOrder(app.store, pid, byPage.get(pid)!)] as const),
    [groupIds, byPage, sorted],
  );
  const pages = pageIds.map((id) => app.store.page(id)).filter((p): p is Page => !!p);

  const ctx = useContext(InlineContext);
  const readOnly = useObservable(app.readOnly);
  const canEdit = !!blockId && ctx.editable !== false && !readOnly && !(pageId && app.store.trashOf(app.store.pages.get(pageId)));

  return (
    <div className="query-box" onMouseDown={stop} onMouseUp={stop} onClick={stop}>
      <div className="query-head">
        <button type="button" className="bare-btn query-fold" aria-expanded={open} aria-label={open ? 'Hide results' : 'Show results'} onClick={() => setOpen(!open)}>
          <Chevron open={open} />
        </button>
        <i aria-hidden="true" className="ti ti-filter" />
        {editingQ && canEdit ? (
          <input
            className="q q-input"
            autoFocus
            defaultValue={q}
            spellCheck={false}
            onKeyDown={(e) => {
              if (composing(e)) return;
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setEditingQ(false);
              }
            }}
            onBlur={(e) => {
              const v = e.target.value.trim();
              setEditingQ(false);
              if (!canEdit || !v || v === q || !app.store.block(blockId)) return;
              const line = liveQueryLine(v);
              if (line) app.ws.updateBlock(blockId, { text: line });
              else app.toast({ title: 'Query not changed', message: LIVE_QUERY_UNSAFE, kind: 'error' });
            }}
          />
        ) : (
          <span className={cx('q', canEdit && 'q-editable')} title={canEdit ? 'Click to change the query' : q} onClick={() => canEdit && setEditingQ(true)}>
            {q}
          </span>
        )}
        <span>{res.error ? '' : res.total > 100 ? '100+' : String(res.pages.length + res.blocks.length)}</span>
        <button type="button" className="bare-btn query-fold" title="Open in search" onClick={(e) => app.navigate({ kind: 'search', q }, { aside: aside(e) || true })}>
          <i aria-hidden="true" className="ti ti-external-link" />
        </button>
      </div>
      <Collapse open={open}>
        <div className="query-body">
          {res.error && <div className="query-error">{res.error}</div>}
          {!res.error && !pages.length && !groups.length && <div className="query-empty">No results</div>}
          {pages.map((p) => (
            <div key={p.id} className="query-group" onClick={(e) => app.openPage(p.id, { aside: aside(e) })}>
              <i aria-hidden="true" className={'ti ' + pageIcon(p)} /> {pageTitle(p)}
              <span className="muted small" style={{ marginLeft: 'auto' }}>{app.store.collection(p.collectionId)?.name}</span>
            </div>
          ))}
          <InlineContext.Provider value={{ depth, model }}>
            {groups.map(([pid, ids]) => (
              <div key={pid}>
                <div className="query-group" onClick={(e) => app.openPage(pid, { aside: aside(e) })}>
                  <i aria-hidden="true" className={'ti ' + pageIcon(app.store.page(pid))} /> {pageTitle(app.store.page(pid))}
                </div>
                {ids.map((id) => (
                  <Outliner showTaskSource key={id} pageId={pid} rootId={id} includeRoot instanceKey={`q:${uid}:${id}`} />
                ))}
              </div>
            ))}
          </InlineContext.Provider>
        </div>
      </Collapse>
    </div>
  );
}
