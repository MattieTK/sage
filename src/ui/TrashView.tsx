// The Trash: everything moved to the trash, newest first, grouped by the day it went. It finds a page by its
// title or collection, narrows to a collection or to who trashed it, and restores many at once. The list is
// virtual (the panel's own scroll), so 400 trashed tickets mount only the rows on screen.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { norm } from '../../shared/pagesearch';
import type { Collection, Page } from '../../shared/types';
import { openMenu, type MenuItem } from './Menu';
import { aside, pageIcon, pageTitle } from './actions';
import { cx } from './util';
import { restoreCollection, restoreFromTrash, trashedByOf, trashedTime, trasherName } from './trash';

interface Item {
  /** page id, or `c:` + collection id */
  key: string;
  kind: 'page' | 'collection';
  page?: Page;
  collection?: Collection;
  title: string;
  icon: string;
  /** the collection it belongs to (a trashed collection belongs to itself), for the filter */
  collId: string;
  collName: string;
  at: number;
  by: string;
  /** a page: the sub-pages trashed with it; a collection: the pages that come back with it */
  holds: number;
  /** a sub-page trashed with its parent: the parent's title */
  withTitle?: string;
  /** what the filter box matches: title and collection, folded */
  text: string;
}

type Row = { kind: 'day'; key: string; label: string; keys: string[] } | { kind: 'item'; key: string; item: Item };

const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;

function dayOf(ts: number) {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

function dayLabel(day: number) {
  const today = dayOf(Date.now());
  if (day === today) return 'Today';
  if (day === dayOf(today - 12 * 3600 * 1000)) return 'Yesterday';
  const d = new Date(day);
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
}

const clock = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

/** everything in the trash as rows to show; rebuilt per store version */
function trashItems(): Item[] {
  const s = app.store;
  const out: Item[] = [];
  const held = new Map<string, number>();
  for (const p of s.pages.values()) if (p.deleted && p.trashedWith) held.set(p.trashedWith, (held.get(p.trashedWith) ?? 0) + 1);
  const inColl = new Map<string, number>();
  for (const p of s.pages.values()) if (!p.deleted) inColl.set(p.collectionId, (inColl.get(p.collectionId) ?? 0) + 1);
  for (const c of s.collections.values()) {
    if (!c.deleted) continue;
    out.push({ key: 'c:' + c.id, kind: 'collection', collection: c, title: c.name, icon: c.icon ?? 'ti-folder', collId: c.id, collName: c.name, at: trashedTime(s, c), by: trashedByOf(c) ?? '', holds: inColl.get(c.id) ?? 0, text: norm(c.name) });
  }
  for (const p of s.pages.values()) {
    if (!p.deleted) continue;
    const c = s.collections.get(p.collectionId);
    const title = pageTitle(p);
    const parent = p.trashedWith ? s.pages.get(p.trashedWith) : undefined;
    out.push({
      key: p.id,
      kind: 'page',
      page: p,
      title,
      icon: pageIcon(p),
      collId: p.collectionId,
      collName: c?.name ?? 'No collection',
      at: trashedTime(s, p),
      by: trashedByOf(p) ?? '',
      holds: held.get(p.id) ?? 0,
      withTitle: parent?.deleted ? pageTitle(parent) : undefined,
      text: norm(title + ' ' + (c?.name ?? '')),
    });
  }
  return out.sort((a, b) => b.at - a.at || a.title.localeCompare(b.title));
}

export function TrashView() {
  const version = useData(app.store, () => app.store.version, []);
  const all = useMemo(trashItems, [version]);
  const [q, setQ] = useState('');
  const [coll, setColl] = useState<string | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [sel, setSel] = useState<Set<string>>(() => new Set());
  const [cur, setCur] = useState(-1);
  const anchor = useRef<string | null>(null);

  const words = useMemo(() => norm(q).split(/\s+/).filter(Boolean), [q]);
  const items = useMemo(() => all.filter((i) => (!coll || i.collId === coll) && (!who || i.by === who) && words.every((w) => i.text.includes(w))), [all, coll, who, words]);
  const keys = useMemo(() => items.map((i) => i.key), [items]);

  // a selection is of rows on show: narrowing the list (or restoring) drops the rest
  useEffect(() => {
    setSel((s) => {
      if (!s.size) return s;
      const shown = new Set(keys);
      const next = new Set([...s].filter((k) => shown.has(k)));
      return next.size === s.size ? s : next;
    });
    setCur((c) => Math.min(c, keys.length - 1));
  }, [keys]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    let head: Extract<Row, { kind: 'day' }> | null = null;
    for (const i of items) {
      const d = dayOf(i.at);
      if (head?.key !== 'd:' + d) out.push((head = { kind: 'day', key: 'd:' + d, label: dayLabel(d), keys: [] }));
      head!.keys.push(i.key);
      out.push({ kind: 'item', key: i.key, item: i });
    }
    return out;
  }, [items]);
  const rowOf = useMemo(() => new Map(rows.map((r, i) => [r.key, i])), [rows]);

  // ---- the virtual list, in the panel's scroll ----
  const list = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const [barH, setBarH] = useState(0);
  useLayoutEffect(() => {
    const el = list.current;
    const sc = el?.closest('.panel-scroll');
    if (!el || !sc) return;
    setMargin(Math.round(el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop));
    setBarH(bar.current?.offsetHeight ?? 0);
  });
  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => list.current?.closest('.panel-scroll') as HTMLElement | null,
    estimateSize: (i) => (rows[i].kind === 'day' ? 36 : 42),
    getItemKey: (i) => rows[i].key,
    overscan: 8,
    scrollMargin: margin,
    // the toolbar stays at the top while the list scrolls under it
    scrollPaddingStart: barH,
  });

  // ---- selecting ----
  const readOnly = useObservable(app.readOnly);
  const selected = keys.filter((k) => sel.has(k));
  const allOn = keys.length > 0 && selected.length === keys.length;
  const setMany = (ks: string[], on: boolean) =>
    setSel((s) => {
      const next = new Set(s);
      for (const k of ks) on ? next.add(k) : next.delete(k);
      return next;
    });
  /** a checkbox click: Shift extends from the last one clicked, to the state this one takes */
  const check = (key: string, shift: boolean) => {
    const on = !sel.has(key);
    const a = anchor.current ? keys.indexOf(anchor.current) : -1;
    const b = keys.indexOf(key);
    if (shift && a >= 0 && b >= 0) setMany(keys.slice(Math.min(a, b), Math.max(a, b) + 1), on);
    else setMany([key], on);
    anchor.current = key;
    setCur(b);
  };
  const restore = async (ks: string[]) => {
    if (readOnly) return;
    const colls = ks.filter((k) => k.startsWith('c:')).map((k) => k.slice(2));
    const pages = ks.filter((k) => !k.startsWith('c:'));
    for (const c of colls) restoreCollection(c);
    if (pages.length) await restoreFromTrash(pages);
    setMany(ks, false);
  };
  const open = (i: Item, e?: { metaKey?: boolean; ctrlKey?: boolean; button?: number }) => {
    if (i.page) app.openPage(i.page.id, { aside: aside(e) });
  };

  // ---- the keyboard: ↑/↓ move, Space selects, Enter opens, Shift+↑/↓ select as they move ----
  const listBox = useRef<HTMLDivElement>(null);
  const move = (to: number, extend: boolean) => {
    const n = Math.max(0, Math.min(keys.length - 1, to));
    if (extend && !readOnly && cur >= 0) setMany([keys[cur], keys[n]], true);
    setCur(n);
    const r = rowOf.get(keys[n]);
    if (r !== undefined) virt.scrollToIndex(r, { align: 'auto' });
  };
  const onKey = (e: React.KeyboardEvent) => {
    const onControl = e.target !== listBox.current; // a checkbox or button handles Space/Enter itself
    const k = keys[cur];
    if (e.key === 'ArrowDown') (e.preventDefault(), listBox.current?.focus({ preventScroll: true }), move(cur + 1, e.shiftKey));
    else if (e.key === 'ArrowUp') (e.preventDefault(), cur <= 0 && !e.shiftKey ? (setCur(-1), input.current?.focus()) : (listBox.current?.focus({ preventScroll: true }), move(cur - 1, e.shiftKey)));
    else if (!onControl && !readOnly && e.key === ' ' && k) (e.preventDefault(), check(k, e.shiftKey));
    else if (!onControl && e.key === 'Enter' && k) {
      e.preventDefault();
      const i = items[cur];
      if (i.kind === 'page') open(i, e);
      else if (!readOnly) check(k, false);
    } else if (!readOnly && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'a') (e.preventDefault(), setMany(keys, true));
    else if (e.key === 'Escape' && selected.length) (e.preventDefault(), setMany(keys, false));
  };
  const input = useRef<HTMLInputElement>(null);

  // ---- the filter chips ----
  const counts = (by: (i: Item) => string) => {
    const m = new Map<string, number>();
    for (const i of all) m.set(by(i), (m.get(by(i)) ?? 0) + 1);
    return m;
  };
  const collMenu = (r: DOMRect) => {
    const m = counts((i) => i.collId);
    const names = new Map(all.map((i) => [i.collId, i.collName]));
    const opts = [...m.entries()].sort((a, b) => (names.get(a[0]) ?? '').localeCompare(names.get(b[0]) ?? ''));
    const items: MenuItem[] = [
      { id: 'any', label: 'Any collection', icon: coll ? undefined : 'ti-check', run: () => setColl(null) },
      { id: 's', sep: true },
      ...opts.map(([id, n]) => ({ id, label: names.get(id), sub: n.toLocaleString(), icon: coll === id ? 'ti-check' : app.store.collections.get(id)?.icon ?? 'ti-folder', run: () => setColl(id) })),
    ];
    openMenu(r, items);
  };
  const whoMenu = (r: DOMRect) => {
    const m = counts((i) => i.by);
    const opts = [...m.entries()].sort((a, b) => trasherName(a[0]).localeCompare(trasherName(b[0])));
    openMenu(r, [
      { id: 'any', label: 'Anyone', icon: who ? undefined : 'ti-check', run: () => setWho(null) },
      { id: 's', sep: true },
      ...opts.map(([id, n]) => ({ id: id || '_', label: trasherName(id), sub: n.toLocaleString(), icon: who === id ? 'ti-check' : id.startsWith('agent:') ? 'ti-robot' : 'ti-user', run: () => setWho(id) })),
    ]);
  };
  const collName = coll ? (all.find((i) => i.collId === coll)?.collName ?? 'Collection') : null;

  if (!all.length)
    return (
      <div className="page">
        <div className="page-title">Trash</div>
        <div className="empty-state">
          <i aria-hidden="true" className="ti ti-trash" />
          The trash is empty.
        </div>
      </div>
    );

  const pagesN = all.filter((i) => i.kind === 'page').length;
  const collsN = all.length - pagesN;
  const total = [pagesN && plural(pagesN, 'page'), collsN && plural(collsN, 'collection')].filter(Boolean).join(' and ');
  const filtered = !!(words.length || coll || who);
  return (
    <div className="page trash-page">
      <div className="page-title">Trash</div>
      <div className="muted small trash-about">{total} in the trash. Nothing here is deleted for good; restore anything at any time.</div>
      <div className="view-search-wrap collection-search trash-search">
        <i aria-hidden="true" className="ti ti-search" />
        <input
          ref={input}
          className="view-search"
          placeholder="Find by title or collection"
          aria-label="Find in the trash"
          spellCheck={false}
          autoComplete="off"
          value={q}
          onChange={(e) => (setQ(e.target.value), setCur(-1))}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' && keys.length) (e.preventDefault(), listBox.current?.focus(), move(0, false));
            else if (e.key === 'Escape' && q) (e.preventDefault(), setQ(''));
          }}
        />
        {q && (
          <span className="search-meta">
            <span className="search-count" aria-live="polite">{items.length.toLocaleString()} of {all.length.toLocaleString()}</span>
            <button className="icon-btn" title="Clear (Esc)" aria-label="Clear" onClick={() => (setQ(''), input.current?.focus())}>
              <i aria-hidden="true" className="ti ti-x" />
            </button>
          </span>
        )}
      </div>
      <div className="tasks-filters trash-filters">
        <FilterChip label={collName ?? 'Collection'} on={!!coll} icon="ti-folder" onOpen={collMenu} onClear={() => setColl(null)} />
        <FilterChip label={who !== null ? `Trashed by ${trasherName(who)}` : 'Trashed by'} on={who !== null} icon="ti-user" onOpen={whoMenu} onClear={() => setWho(null)} />
      </div>
      {!readOnly && (
        <div className="trash-bar" ref={bar}>
          <label className="trash-all">
            <input
              type="checkbox"
              checked={allOn}
              ref={(el) => {
                if (el) el.indeterminate = selected.length > 0 && !allOn;
              }}
              disabled={!keys.length}
              onChange={() => setMany(keys, !allOn)}
            />
            <span>{selected.length ? `${selected.length.toLocaleString()} selected` : filtered ? `Select all ${keys.length.toLocaleString()}` : 'Select all'}</span>
          </label>
          <span className="spacer" />
          {selected.length > 0 && (
            <>
              <button className="btn small" onClick={() => setMany(keys, false)}>Clear</button>
              <button className="btn small primary" onClick={() => void restore(selected)}>
                <i aria-hidden="true" className="ti ti-restore" /> Restore {selected.length.toLocaleString()}
              </button>
            </>
          )}
        </div>
      )}
      {!items.length ? (
        <div className="empty-state">
          Nothing in the trash matches.
          <div>
            <button className="btn small" style={{ marginTop: 12 }} onClick={() => (setQ(''), setColl(null), setWho(null))}>
              <i aria-hidden="true" className="ti ti-x" /> Clear the filters
            </button>
          </div>
        </div>
      ) : (
        <div
          ref={listBox}
          className="trash-list"
          tabIndex={0}
          role="listbox"
          aria-multiselectable="true"
          aria-label="Trash"
          aria-activedescendant={cur >= 0 && keys[cur] ? `trash-${keys[cur]}` : undefined}
          onKeyDown={onKey}
          onFocus={(e) => e.target === e.currentTarget && cur < 0 && keys.length && setCur(0)}
        >
          <div ref={list} style={{ height: virt.getTotalSize(), position: 'relative' }}>
            {virt.getVirtualItems().map((vi) => {
              const r = rows[vi.index];
              const style = { position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${vi.start - margin}px)` } as const;
              if (r.kind === 'day') {
                const on = r.keys.filter((k) => sel.has(k)).length;
                return (
                  <div key={vi.key} data-index={vi.index} ref={virt.measureElement} className="trash-day" style={style}>
                    {!readOnly && (
                      <input
                        type="checkbox"
                        className="trash-check"
                        aria-label={`Select everything trashed ${r.label === 'Today' || r.label === 'Yesterday' ? r.label.toLowerCase() : 'on ' + r.label}`}
                        checked={on === r.keys.length}
                        ref={(el) => {
                          if (el) el.indeterminate = on > 0 && on < r.keys.length;
                        }}
                        onChange={() => setMany(r.keys, on < r.keys.length)}
                      />
                    )}
                    <span className="trash-day-label">{r.label}</span>
                    <span className="trash-day-count">{r.keys.length.toLocaleString()}</span>
                  </div>
                );
              }
              const i = r.item;
              const idx = keys.indexOf(i.key);
              return (
                <div
                  key={vi.key}
                  id={`trash-${i.key}`}
                  role="option"
                  aria-selected={sel.has(i.key)}
                  data-index={vi.index}
                  ref={virt.measureElement}
                  className={cx('trash-row', sel.has(i.key) && 'sel', idx === cur && 'cur')}
                  style={style}
                  onMouseDown={(e) => {
                    setCur(idx);
                    if (!(e.target as HTMLElement).closest('button, input, .link')) listBox.current?.focus({ preventScroll: true });
                  }}
                >
                  {!readOnly && (
                    <input
                      type="checkbox"
                      className="trash-check"
                      tabIndex={-1}
                      aria-label={`Select ${i.title}`}
                      checked={sel.has(i.key)}
                      // Shift-click extends the selection; it mustn't also select the text between the two rows
                      onMouseDown={(e) => e.shiftKey && e.preventDefault()}
                      onChange={(e) => {
                        check(i.key, (e.nativeEvent as MouseEvent).shiftKey);
                        listBox.current?.focus({ preventScroll: true });
                      }}
                    />
                  )}
                  <i aria-hidden="true" className={'ti trash-icon ' + i.icon} />
                  {i.kind === 'page' ? (
                    <span className="trash-title link" title={i.title} onClick={(e) => open(i, e)} onAuxClick={(e) => e.button === 1 && open(i, e)}>
                      {i.title}
                    </span>
                  ) : (
                    <span className="trash-title" title={i.title}>{i.title}</span>
                  )}
                  <span className="trash-sub">
                    <span className="trash-meta">
                      {i.kind === 'collection'
                        ? `Collection · ${plural(i.holds, 'page')}`
                        : i.withTitle
                          ? `${i.collName} · with “${i.withTitle}”`
                          : i.holds
                            ? `${i.collName} · with ${plural(i.holds, 'sub-page')}`
                            : i.collName}
                    </span>
                    <span className="trash-when" title={new Date(i.at).toLocaleString()}>
                      {clock(i.at)}
                      {i.by && i.by !== app.me.id ? ` · ${trasherName(i.by)}` : ''}
                    </span>
                  </span>
                  {!readOnly && (
                    <button className="btn small trash-restore" tabIndex={-1} onClick={() => void restore([i.key])}>
                      Restore
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** a chip that narrows the list: opens its menu, and once set shows what it's set to with a × */
function FilterChip({ label, on, icon, onOpen, onClear }: { label: string; on: boolean; icon: string; onOpen: (r: DOMRect) => void; onClear: () => void }) {
  return (
    <span className={cx('chip-toggle trash-chip', on && 'on')}>
      <button className="trash-chip-main" onClick={(e) => onOpen(e.currentTarget.getBoundingClientRect())} aria-haspopup="menu">
        <i aria-hidden="true" className={'ti ' + icon} />
        <span className="trash-chip-label">{label}</span>
        {!on && <i aria-hidden="true" className="ti ti-chevron-down" />}
      </button>
      {on && (
        <button className="trash-chip-x" aria-label="Clear" title="Clear" onClick={onClear}>
          <i aria-hidden="true" className="ti ti-x" />
        </button>
      )}
    </span>
  );
}
