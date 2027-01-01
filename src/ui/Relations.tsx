import { storageNamespace } from '../../shared/identity';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Field, Page } from '../../shared/types';
import type { RelationGroup } from '../../shared/workspace';
import { relationFields, hasValue } from '../../shared/relations';
import { app } from '../client/app';
import { Observable, shallowEqual, useData, useObservable } from '../client/observable';
import { Popover, MenuList, openMenu, selectable, type MenuItem } from './Menu';
import { PropValue, pageIsDone } from './Properties';
import { pageRowMenu, sortPages } from './views/CollectionView';
import { pageTitle, pageIcon, aside } from './actions';
import { cx, keyboardOverlayOpen, composing } from './util';
import { Chevron, Collapse } from './Disclosure';
import { preferListed } from '../../shared/archive';
import { rankNames } from '../../shared/jump';
import { Hit } from './nameMatch';

/** how many rows a relationship shows before "Show all" */
const CAP = 8;

// Folding a relationship is a choice about that relationship, not about one page: someone who folds a
// person's tickets wants them folded on the next person too, and in the panel beside this one. Kept per
// device, like the sidebar's folds.
const LS_FOLDED = `${storageNamespace}.relations.folded`;
const folds = new Observable<Record<string, boolean>>(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(LS_FOLDED) ?? '{}');
    } catch {
      return {};
    }
  })(),
);
function setFolded(key: string, on: boolean) {
  const { [key]: _was, ...rest } = folds.get();
  folds.set(on ? { ...rest, [key]: true } : rest);
  localStorage.setItem(LS_FOLDED, JSON.stringify(folds.get()));
}

/** A page's incoming relations. They're read again after every change to the store, but handed back as the
    same objects while nothing in them changed (the store replaces an entity when it's written), so typing
    in the outline re-renders nothing here. */
function useRelations(pageId: string): RelationGroup[] {
  const last = useRef<RelationGroup[]>([]);
  return useData(
    app.store,
    () => {
      const prev = last.current;
      last.current = app.ws.relatedByProperty(pageId).map((g) => {
        const old = prev.find((o) => o.collection === g.collection && o.field === g.field);
        return old && shallowEqual(old.pages, g.pages) ? old : g;
      });
      return last.current;
    },
    [pageId],
  );
}

/** A group's rows in the order they were ranked in when the page opened (or the sort they follow changed).
    Like other live lists they then hold still (see useStableOrder): a row edited elsewhere keeps its place
    though the edit made it the newest, and a page linked since goes first, where it shows even in a capped
    list. Unlike a search result, a row can leave and come back (unlinked, then undone): it returns to the
    place it had, so an undo puts the list back as it was. */
function useHeldOrder(ranked: string[], reset: string): string[] {
  const held = useRef<{ reset: string; rank: Map<string, number>; top: number } | null>(null);
  return useMemo(() => {
    let h = held.current;
    if (!h || h.reset !== reset) h = held.current = { reset, rank: new Map(ranked.map((id, i) => [id, i])), top: 0 };
    const rank = h.rank;
    // newcomers rank above everything seen so far, in the order given
    const fresh = ranked.filter((id) => !rank.has(id));
    for (let i = fresh.length - 1; i >= 0; i--) rank.set(fresh[i], --h.top);
    return [...ranked].sort((a, b) => rank.get(a)! - rank.get(b)!);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranked, reset]);
}

/** The pages that point at this one through a page-link property, grouped by relationship ("Projects · People",
    "Tickets · Assignee"): in effect the page's incoming properties, so they sit under its own. Nothing is
    rendered for a page nothing links to. */
export function Relations({ pageId }: { pageId: string }) {
  const groups = useRelations(pageId);
  if (!groups.length) return null;
  return (
    <div className="relations">
      {groups.map((g) => (
        <Group key={g.collection.id + ':' + g.field.id} pageId={pageId} group={g} />
      ))}
    </div>
  );
}

const Group = memo(function Group({ pageId, group }: { pageId: string; group: RelationGroup }) {
  const { collection: c, field: f, pages } = group;
  const key = c.id + ':' + f.id;
  const readOnly = useObservable(app.readOnly);
  const folded = useObservable(folds, (m) => !!m[key]);
  const [all, setAll] = useState(false);
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const addBtn = useRef<HTMLButtonElement>(null);

  // rows follow the collection's first view, ranked when the page opens; after that they hold still
  const view = c.views[0];
  const ranked = useMemo(() => (view ? sortPages(c, view, pages) : pages).map((p) => p.id), [c, view, pages]);
  const order = useHeldOrder(ranked, `${pageId}|${view?.sortFieldId}|${view?.sortDir}`);
  const rows = useMemo(() => {
    const byId = new Map(pages.map((p) => [p.id, p]));
    return order.map((id) => byId.get(id)).filter((p): p is Page => !!p);
  }, [order, pages]);
  const fields = useMemo(() => relationFields(c, f.id, pages), [c, f, pages]);
  const shown = all ? rows : rows.slice(0, CAP);

  const toggle = () => setFolded(key, !folded);

  const rowMenu = (p: Page): MenuItem[] => {
    const items = pageRowMenu(p);
    // this menu is new on these rows, so someone who can only read gets the ways to open the page and no more
    if (readOnly) return items.filter((i) => i.id === 'open' || i.id === 'aside');
    const sep = items.findIndex((i) => i.sep);
    const at = sep < 0 ? items.length : sep;
    return [...items.slice(0, at), { id: 'unlink', label: `Remove from ${f.label}`, icon: 'ti-unlink', run: () => app.ws.setRelation(p.id, f.id, pageId, false) }, ...items.slice(at)];
  };

  // a journal's pages are days: they're linked from a day, not picked from a list of them.
  // A page in the trash can't be linked to.
  const canAdd = !readOnly && c.kind === 'normal' && !!app.store.page(pageId);
  const item = (c.itemName ?? 'page').toLowerCase();

  return (
    <section className="rel-group">
      <div className="rel-head" onClick={toggle}>
        <i aria-hidden="true" className={'ti ' + (c.icon ?? 'ti-folder')} />
        <button className="rel-toggle" aria-expanded={!folded} title={folded ? 'Show these pages' : 'Hide these pages'} onClick={(e) => (e.stopPropagation(), toggle())}>
          <span className="rel-name">{c.name}</span>
          <span className="rel-via">· {f.label}</span>
          <span className="n">{pages.length}</span>
          <Chevron open={!folded} />
        </button>
        <span className="spacer" />
        {canAdd && (
          <button
            ref={addBtn}
            className={cx('icon-btn', picker && 'on')}
            title={`Add ${/^[aeiou]/.test(item) ? 'an' : 'a'} ${item}`}
            aria-label={`Add ${/^[aeiou]/.test(item) ? 'an' : 'a'} ${item} to ${c.name} · ${f.label}`}
            // pressing the button while its picker is open closes it: without this the press would close it as a
            // click outside, and the click that follows would open it again
            onMouseDown={(e) => picker && e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              setPicker(picker ? null : e.currentTarget.getBoundingClientRect());
            }}
          >
            <i aria-hidden="true" className="ti ti-plus" />
          </button>
        )}
      </div>
      <Collapse open={!folded}>
        <div className="rel-rows" style={{ gridTemplateColumns: `minmax(min(12em, 45%), 1fr)${' auto'.repeat(fields.length)}` }}>
          {shown.map((p) => (
            <Row key={p.id} page={p} fields={fields} menu={rowMenu} />
          ))}
          {rows.length > CAP && (
            <button className="rel-more" onClick={() => setAll(!all)}>
              <i aria-hidden="true" className={'ti ' + (all ? 'ti-chevron-up' : 'ti-chevron-down')} />
              {all ? 'Show fewer' : `Show all ${rows.length}`}
            </button>
          )}
        </div>
      </Collapse>
      {picker && canAdd && (
        <RelationPicker
          pageId={pageId}
          collectionId={c.id}
          fieldId={f.id}
          anchor={picker}
          onClose={(refocus) => {
            setPicker(null);
            if (refocus) addBtn.current?.focus();
          }}
        />
      )}
    </section>
  );
});

function Row({ page: p, fields, menu }: { page: Page; fields: Field[]; menu: (p: Page) => MenuItem[] }) {
  return (
    <div
      className={cx('rel-row', pageIsDone(p) && 'done')}
      onClick={(e) => app.openPage(p.id, { aside: aside(e) })}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e, menu(p), { target: e.currentTarget });
      }}
    >
      <span className="rel-title" data-preview={'page:' + p.id}>
        <i aria-hidden="true" className={'ti ' + pageIcon(p)} />
        <span className="label">{pageTitle(p)}</span>
      </span>
      <span className="rel-props">
        {fields.map((f, i) =>
          // a property this page hasn't filled in leaves its column empty, so the others stay in line
          hasValue(f, p.props?.[f.id]) ? (
            <span key={f.id} className="rel-cell" style={{ gridColumn: i + 2 }} title={f.label}>
              <PropValue field={f} page={p} compact />
            </span>
          ) : null,
        )}
      </span>
    </div>
  );
}

/** how many pages the picker lists at once */
const PICK = 12;

/** The "+" of a relationship: pick a page of that collection to link to this one, searching by title as the
    page-link property's own picker does. Ticking a page writes *its* property: a property that holds several
    pages gains this one, a single-value one is replaced (the row says what it replaces). It stays open while
    it writes, so it reads the pages, the collection and the property from the store as they are now. */
function RelationPicker({ pageId, collectionId, fieldId, anchor, onClose }: { pageId: string; collectionId: string; fieldId: string; anchor: DOMRect; onClose: (refocus?: boolean) => void }) {
  const c = useData(app.store, () => app.store.collection(collectionId) ?? null, [collectionId]);
  const f = c?.fields.find((x) => x.id === fieldId && x.type === 'record');
  const here = useData(app.store, () => app.store.page(pageId) ?? null, [pageId]);
  // The collection's pages in its first view's order, as they were when the picker opened: linking a page
  // makes it the newest, and it mustn't jump to the top of the list under the pointer. Pages linked already
  // go last (they're listed in the group itself), so the picker opens on pages that can be added, and a
  // search still finds a linked one, ticked.
  const [base, setBase] = useState<string[]>(() => {
    const col = app.store.collection(collectionId);
    const ps = app.store.pagesIn(collectionId).filter((p) => p.id !== pageId && !p.journalDate);
    const sorted = col?.views[0] ? sortPages(col, col.views[0], ps) : ps;
    const has = (p: Page) => {
      const v = p.props?.[fieldId];
      return v === pageId || (Array.isArray(v) && v.includes(pageId));
    };
    return [...sorted.filter((p) => !has(p)), ...sorted.filter(has)].map((p) => p.id);
  });
  const pages = useData(app.store, () => base.map((id) => app.store.page(id)).filter((p): p is Page => !!p && p.collectionId === collectionId), [base, collectionId]);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      if (keyboardOverlayOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  const gone = !c || !f || !here;
  useEffect(() => {
    // the property, its collection or this page was deleted while the picker was open
    if (gone) onClose();
  }, [gone, onClose]);
  const matches = useMemo(() => {
    const query = q.trim();
    // nothing typed: the collection's pages in its first view's order; otherwise the ones whose title has every
    // word typed, the best matches first and then the view's order. Archived pages only when nothing else
    // matches (shared/archive.ts).
    if (!query) return pages.filter((p) => !p.archivedAt).slice(0, PICK).map((item) => ({ item, match: null }));
    const { hits, archived } = preferListed(pages, (pool) => rankNames(query, pool, pageTitle, { limit: PICK, keepOrder: true }));
    return hits.length ? hits : archived;
  }, [pages, q]);
  if (gone) return null;

  const linked = (p: Page) => {
    const v = p.props?.[f.id];
    return v === pageId || (Array.isArray(v) && v.includes(pageId));
  };
  /** what a single-value property points at now, when linking would replace it */
  const replaces = (p: Page): ReactNode => {
    if (f.many || linked(p)) return undefined;
    const v = p.props?.[f.id];
    const cur = Array.isArray(v) ? v[0] : v;
    const was = app.store.page(String(cur));
    return hasValue(f, cur) ? <span className="rel-replaces">replaces {was ? pageTitle(was) : 'a missing page'}</span> : undefined;
  };
  const name = q.trim();
  const items: (MenuItem & { pick?: () => void })[] = [
    { id: 'head', head: true, label: `${c.name} with ${pageTitle(here)} ${f.many ? 'in' : 'as'} ${f.label}` },
    ...matches.map(({ item: p, match }) => ({
      id: p.id,
      label: <Hit text={pageTitle(p)} match={match} />,
      icon: linked(p) ? 'ti-check' : pageIcon(p),
      sub: replaces(p) ?? (p.archivedAt ? 'Archived' : undefined),
      dim: !!p.archivedAt,
      pick: () => {
        if (app.readOnly.get()) return;
        app.ws.setRelation(p.id, f.id, pageId, !linked(p));
      },
    })),
  ];
  if (name && !pages.some((p) => p.title.toLowerCase() === name.toLowerCase()))
    items.push({
      id: 'new',
      label: `Create “${name}”`,
      icon: 'ti-plus',
      pick: () => {
        if (app.readOnly.get()) return;
        const np = app.ws.createPage({ collectionId: c.id, title: name, props: { [f.id]: f.many ? [pageId] : pageId } });
        setBase((b) => [np.id, ...b]);
        setQ('');
        setActive(0);
      },
    });
  const sel = selectable(items) as (MenuItem & { pick?: () => void })[];
  const width = 400;

  return (
    <Popover x={anchor.right - width} y={anchor.bottom + 4} anchorBottom={anchor.top} onClose={onClose} width={width}>
      <div role="dialog" aria-label={`Link ${c.name} to ${pageTitle(here)}`}>
      <input
        ref={inputRef}
        className="input"
        style={{ marginBottom: 4 }}
        placeholder={`Search ${c.name}…`}
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onClose(true);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActive((a) => (sel.length ? Math.min(sel.length - 1, a + 1) : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            sel[active]?.pick?.();
          }
        }}
      />
      <MenuList items={items} active={active} onActive={setActive} onPick={(it) => (it as { pick?: () => void }).pick?.()} />
      {sel.length === 0 && <div className="muted small" style={{ padding: '4px 8px 6px' }}>Nothing in {c.name} to link yet. Type a title to create one.</div>}
      </div>
    </Popover>
  );
}
