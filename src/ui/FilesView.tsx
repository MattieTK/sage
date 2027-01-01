// The Files page: everything uploaded to the workspace, how much room it takes, where each file is used, and
// what nothing uses any more (which is the only thing it deletes). The list comes from the server (TanStack
// Query); where each file is used comes from this device's copy of the workspace (shared/fileUsage.ts).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { createColumnHelper, createSortedRowModel, rowSelectionFeature, rowSortingFeature, tableFeatures, useTable } from '@tanstack/react-table';
import type { FileInfo, FilePage } from '../../worker/files';
import { baseType, isImageType } from '../../shared/files';
import type { FileUse } from '../../shared/fileUsage';
import { parseInline, plainText } from '../../shared/inline';
import { app } from '../client/app';
import { api } from '../client/network';
import { useData, useObservable } from '../client/observable';
import { openMenu, type MenuItem } from './Menu';
import { confirmDialog } from './Dialogs';
import { showLine } from './showLine';
import { currentUsage, fileMenuItems, formatSize } from './fileActions';
import { pageIcon, pageTitle } from './actions';
import { cx } from './util';

// ---------------- where files are used ----------------

/** what a place is, in a few words: the line's text, or which part of the page */
function describeUse(u: FileUse): string {
  const s = app.store;
  if (u.where === 'collection') return 'Collection banner or template';
  if (u.where === 'banner') return 'Page banner';
  if (u.where === 'property') {
    if (u.blockId) return 'A line’s property';
    const p = u.pageId ? s.page(u.pageId) : undefined;
    const f = p && s.collection(p.collectionId)?.fields.find((x) => x.id === u.fieldId);
    return f ? `Property: ${f.label}` : 'Property';
  }
  const b = u.blockId ? s.block(u.blockId) : undefined;
  const text = b ? plainText(parseInline(b.text ?? '')).trim() : '';
  if (b?.type === 'image') return text ? `Image: ${text}` : 'Image line';
  if (b?.type === 'file') return text ? `File: ${text}` : 'File line';
  return text ? (text.length > 70 ? text.slice(0, 70) + '…' : text) : 'A line';
}

/** go to a place a file is used: its line, selected, or the page or collection it's part of */
function goToUse(u: FileUse) {
  if (u.collectionId) return app.navigate({ kind: 'collection', collectionId: u.collectionId });
  if (!u.pageId) return;
  if (!u.blockId) return app.openPage(u.pageId);
  // a line folded away under a parent shows by zooming into it, which writes nothing (unfolding would)
  const s = app.store;
  let hidden = false;
  for (let p = s.block(s.block(u.blockId)?.parentId ?? ''); p && !hidden; p = p.parentId ? s.block(p.parentId) : undefined) hidden = !!p.collapsed;
  showLine({ kind: 'page', pageId: u.pageId, focus: hidden ? u.blockId : null }, u.blockId);
}

/** the places a file is used, as menu items that go there */
function placeItems(uses: FileUse[]): MenuItem[] {
  const s = app.store;
  return uses.map((u, i) => {
    const page = u.pageId ? s.page(u.pageId) : undefined;
    const coll = u.collectionId ? s.collection(u.collectionId) : undefined;
    return {
      id: 'use' + i,
      label: coll ? coll.name : pageTitle(page),
      icon: coll ? (coll.icon ?? 'ti-folder') : pageIcon(page),
      desc: describeUse(u) + (u.trashed ? ' · in the trash' : ''),
      run: () => goToUse(u),
    };
  });
}

// ---------------- the list ----------------

interface FileRow extends FileInfo {
  /** the upload's id: the first part of its key */
  id: string;
  uses: FileUse[];
  image: boolean;
  /** PNG, PDF…: what the name says it is (types from uploads are often just application/octet-stream) */
  kind: string;
}

type Filter = 'all' | 'images' | 'documents' | 'unused';
const FILTERS: { id: Filter; label: string; test: (r: FileRow) => boolean }[] = [
  { id: 'all', label: 'All', test: () => true },
  { id: 'images', label: 'Images', test: (r) => r.image },
  { id: 'documents', label: 'Documents', test: (r) => !r.image },
  { id: 'unused', label: 'Unused', test: (r) => !r.uses.length },
];

function kindOf(f: FileInfo): string {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(f.name)?.[1];
  if (ext) return ext.toUpperCase();
  const sub = baseType(f.type).split('/')[1];
  return sub && sub !== 'octet-stream' ? sub.toUpperCase().slice(0, 5) : 'File';
}

function fileIcon(r: FileRow): string {
  const t = baseType(r.type);
  const k = r.kind;
  if (k === 'PDF' || t === 'application/pdf') return 'ti-file-type-pdf';
  if (['CSV', 'XLS', 'XLSX', 'NUMBE', 'ODS'].includes(k)) return 'ti-file-spreadsheet';
  if (['ZIP', 'GZ', 'TAR', '7Z', 'RAR'].includes(k)) return 'ti-file-zip';
  if (t.startsWith('audio/') || ['MP3', 'WAV', 'M4A', 'OGG', 'FLAC'].includes(k)) return 'ti-music';
  if (t.startsWith('video/') || ['MP4', 'MOV', 'WEBM', 'MKV'].includes(k)) return 'ti-movie';
  if (t.startsWith('image/')) return 'ti-photo';
  if (t.startsWith('text/') || ['TXT', 'MD', 'DOC', 'DOCX', 'RTF', 'PAGES', 'ODT'].includes(k)) return 'ti-file-text';
  return 'ti-file';
}

const sameYear = (t: number) => new Date(t).getFullYear() === new Date().getFullYear();
const shortDate = (t: number) => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: sameYear(t) ? undefined : 'numeric' });

/** every file of the workspace, a page of the list at a time */
async function fetchAll(ws: string): Promise<FileInfo[]> {
  const all: FileInfo[] = [];
  let cursor: string | null = null;
  do {
    const page: FilePage = await api<FilePage>(`/api/workspaces/${ws}/files?limit=1000${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
    all.push(...page.files);
    cursor = page.cursor;
  } while (cursor);
  return all;
}

/** what the browser kept of a deleted file goes too (the service worker keeps files for offline use) */
async function forget(urls: string[]) {
  try {
    const keys = await caches.keys();
    await Promise.all(keys.map(async (k) => {
      const c = await caches.open(k);
      await Promise.all(urls.map(async u => {
        const url = new URL(u, location.origin).href;
        await c.delete(url);
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('file:' + url));
        await c.delete('/_local-file/' + Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(''));
      }));
    }));
  } catch {
    /* no Cache API here */
  }
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const features = tableFeatures({ rowSortingFeature, rowSelectionFeature, sortedRowModel: createSortedRowModel() } as never);
const helper = createColumnHelper<typeof features, FileRow>();
type SortRow = { original: FileRow };
/** order by one value; files that tie (a batch uploaded together, the same size) go by name, so the order holds still */
const by = (f: (r: FileRow) => number | string) => (a: SortRow, b: SortRow) => {
  const x = f(a.original);
  const y = f(b.original);
  return (typeof x === 'string' ? collator.compare(x, y as string) : x - (y as number)) || collator.compare(a.original.name, b.original.name);
};
// sorting needs a value to read (a display column can't sort), so each column reads the one it orders by
const column = (id: string, value: (r: FileRow) => number | string, opts: { descFirst?: boolean } = {}) =>
  helper.accessor(value as never, { id, sortFn: by(value), sortDescFirst: opts.descFirst } as never);
const COLUMNS = [
  column('name', (r) => r.name),
  column('kind', (r) => r.kind),
  column('size', (r) => r.size, { descFirst: true }),
  // files from before uploads were dated sort as the oldest
  column('uploaded', (r) => r.uploadedAt ?? 0, { descFirst: true }),
  column('used', (r) => r.uses.length, { descFirst: true }),
];
const SORTS: { id: string; label: string }[] = [
  { id: 'uploaded', label: 'Date uploaded' },
  { id: 'name', label: 'Name' },
  { id: 'size', label: 'Size' },
  { id: 'kind', label: 'Type' },
  { id: 'used', label: 'Times used' },
];

interface TableApi {
  getRowModel(): { rows: { id: string; original: FileRow; getIsSelected(): boolean; getCanSelect(): boolean; toggleSelected(v?: boolean): void }[] };
  getSelectedRowModel(): { rows: { original: FileRow }[] };
  resetRowSelection(): void;
  getColumn(id: string): { getIsSorted(): false | 'asc' | 'desc'; toggleSorting(desc?: boolean): void } | undefined;
}

export function FilesView({ file }: { file?: string }) {
  const ws = app.workspaceId ?? '';
  const local = app.isLocal();
  const readOnly = useObservable(app.readOnly);
  const members = useObservable(app.sync, (s) => s.members);
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['files', ws], queryFn: () => fetchAll(ws), enabled: !!ws && !local, staleTime: 0, refetchOnMount: 'always' });
  const quota = useQuery({
    queryKey: ['files', ws, 'quota', app.me.id],
    queryFn: () => api<{ used: number; limit: number; uploadBytes?: number }>('/api/me/file-quota'),
    enabled: !!ws && !local && app.me.role === 'owner',
    staleTime: 0,
  });
  useEffect(() => {
    const refresh = () => void qc.invalidateQueries({ queryKey: ['files', ws] });
    app.hooks.addEventListener('uploaded', refresh);
    return () => app.hooks.removeEventListener('uploaded', refresh);
  }, [qc, ws]);
  const { uses } = useData(app.store, () => ({ uses: currentUsage() }), []);

  const rows = useMemo<FileRow[]>(
    () => (list.data ?? []).map((f) => ({ ...f, id: f.key.split('/')[0], uses: uses.get(f.key.split('/')[0]) ?? [], image: isImageType(f.type) || baseType(f.type).startsWith('image/'), kind: kindOf(f) })),
    [list.data, uses],
  );
  const [filter, setFilter] = useState<Filter>('all');
  const [q, setQ] = useState('');
  const shown = useMemo(() => {
    const test = FILTERS.find((f) => f.id === filter)!.test;
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => test(r) && words.every((w) => r.name.toLowerCase().includes(w)));
  }, [rows, filter, q]);

  const [sorting, setSorting] = useState([{ id: 'uploaded', desc: true }]);
  const [selection, setSelection] = useState<Record<string, boolean>>({});
  const canDelete = !readOnly;
  const table = useTable({
    features,
    columns: COLUMNS,
    data: shown,
    getRowId: (r: FileRow) => r.id,
    state: { sorting, rowSelection: selection },
    onSortingChange: setSorting,
    onRowSelectionChange: setSelection,
    // only what nothing uses can go
    enableRowSelection: (row: { original: FileRow }) => canDelete && !row.original.uses.length,
    enableSortingRemoval: false,
  } as never) as unknown as TableApi;
  const sorted = table.getRowModel().rows;
  // the selection is what's showing, can be deleted, and is still unused (a use may have appeared since)
  const selected = sorted.filter((r) => r.getIsSelected() && r.getCanSelect()).map((r) => r.original);
  const selectable = sorted.filter((r) => r.getCanSelect());

  // ---- virtual rows in the panel's own scroll ----
  const view = useRef<HTMLDivElement>(null);
  const listEl = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const scrollEl = () => view.current?.closest('.panel-scroll') as HTMLElement | null;
  useLayoutEffect(() => {
    const measure = () => {
      const s = scrollEl();
      const l = listEl.current;
      if (s && l) setMargin(l.getBoundingClientRect().top - s.getBoundingClientRect().top + s.scrollTop);
    };
    measure();
    const ro = new ResizeObserver(measure);
    if (view.current) ro.observe(view.current);
    return () => ro.disconnect();
  }, [list.isSuccess]);
  const virt = useVirtualizer({ count: sorted.length, getScrollElement: scrollEl, estimateSize: () => 48, overscan: 8, scrollMargin: margin, getItemKey: (i) => sorted[i]?.id ?? i });

  // ---- Show in Files: the file's row, in view and marked ----
  const [flash, setFlash] = useState<string | null>(null);
  const shownFile = useRef<string | null>(null);
  useEffect(() => {
    if (!file || !list.isSuccess || shownFile.current === file) return;
    if (!rows.some((r) => r.id === file)) return;
    shownFile.current = file;
    setFilter('all');
    setQ('');
    setFlash(file);
  }, [file, list.isSuccess, rows]);
  useEffect(() => {
    if (!flash) return;
    const i = sorted.findIndex((r) => r.id === flash);
    if (i >= 0) requestAnimationFrame(() => virt.scrollToIndex(i, { align: 'center' }));
    const t = setTimeout(() => setFlash(null), 2400);
    return () => clearTimeout(t);
    // once per file shown: later re-sorts don't scroll back to it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flash]);

  // ---- deleting ----
  const del = useMutation({
    mutationFn: (files: FileRow[]) => api<{ deleted: number }>(`/api/workspaces/${ws}/files`, { method: 'DELETE', body: JSON.stringify({ urls: files.map((f) => f.url) }) }),
    onSuccess: (_r, files) => {
      const gone = new Set(files.map((f) => f.key));
      qc.setQueryData<FileInfo[]>(['files', ws], (old) => old?.filter((f) => !gone.has(f.key)));
      void qc.invalidateQueries({ queryKey: ['files', ws, 'quota'] });
      setSelection({});
      void forget(files.map((f) => f.url));
      const n = files.length;
      app.toast({ title: n === 1 ? `Deleted “${files[0].name}”` : `Deleted ${n.toLocaleString()} files`, message: `${formatSize(files.reduce((s, f) => s + f.size, 0))} freed.` });
    },
    onError: (e: Error) => {
      app.toast({ title: 'Couldn’t delete', message: e.message, kind: 'error' });
      void qc.invalidateQueries({ queryKey: ['files', ws] });
    },
  });
  const askDelete = async (files: FileRow[]) => {
    const used = files.filter((f) => f.uses.length);
    if (used.length) return explainUsed(used[0]);
    const n = files.length;
    const bytes = files.reduce((s, f) => s + f.size, 0);
    const ok = await confirmDialog({
      title: n === 1 ? `Delete “${files[0].name}”?` : `Delete ${n.toLocaleString()} files?`,
      message: `Nothing in the workspace uses ${n === 1 ? 'it' : 'them'}. This frees ${formatSize(bytes)}, and can’t be undone.`,
      confirmLabel: n === 1 ? 'Delete file' : `Delete ${n.toLocaleString()} files`,
      danger: true,
    });
    if (ok) del.mutate(files);
  };
  const usesMenu = (r: FileRow, at: DOMRect | { clientX: number; clientY: number }, why?: string) =>
    openMenu(at, [
      { id: 'h', head: true, label: `Used in ${r.uses.length.toLocaleString()} ${r.uses.length === 1 ? 'place' : 'places'}` },
      ...(why ? [{ id: 'why', head: true, label: <span className="files-why">{why}</span> }] : []),
      ...placeItems(r.uses),
    ]);
  function explainUsed(r: FileRow) {
    const el = document.querySelector(`.files-row[data-file="${CSS.escape(r.id)}"] .files-used`);
    usesMenu(r, el?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, innerHeight / 3, 0, 0), `To delete “${r.name}”, remove it from ${r.uses.length === 1 ? 'this place' : 'these places'} first.`);
  }
  const rowMenu = (r: FileRow, at: DOMRect | { clientX: number; clientY: number }) =>
    openMenu(at, [
      ...fileMenuItems(r.url, { name: r.name }),
      ...(r.uses.length ? [{ id: 'where', label: `Used in ${r.uses.length.toLocaleString()}…`, icon: 'ti-list-search', run: () => setTimeout(() => usesMenu(r, at)) }] : []),
      ...(canDelete
        ? [
            { id: 's', sep: true },
            r.uses.length
              ? { id: 'del', label: 'Delete…', icon: 'ti-trash', desc: 'Used in the workspace: remove it from there first', run: () => setTimeout(() => explainUsed(r)) }
              : { id: 'del', label: 'Delete…', icon: 'ti-trash', danger: true, run: () => void askDelete([r]) },
          ]
        : []),
    ]);

  // ---- totals ----
  const sum = (xs: FileRow[]) => xs.reduce((s, f) => s + f.size, 0);
  const count = (f: Filter) => rows.filter(FILTERS.find((x) => x.id === f)!.test).length;
  const sortedBy = sorting[0];
  const sortHead = (id: string, label: string, cls?: string) => {
    const on = sortedBy?.id === id;
    return (
      <button className={cx('files-sort', cls, on && 'on')} onClick={() => table.getColumn(id)?.toggleSorting(on ? !sortedBy.desc : id === 'size' || id === 'uploaded' || id === 'used')} aria-sort={on ? (sortedBy.desc ? 'descending' : 'ascending') : undefined}>
        {label}
        {on && <i aria-hidden="true" className={'ti ' + (sortedBy.desc ? 'ti-chevron-down' : 'ti-chevron-up')} />}
      </button>
    );
  };
  const memberName = (id: string | null) => (id ? (members.find((m) => m.id === id)?.name ?? (id === app.me.id ? app.me.name : '')) : '');

  if (local)
    return (
      <div className="page wide files-view">
        <div className="page-title">Files</div>
        <div className="empty-state">A workspace kept only on this device stores its files inside its pages, so there’s no list of them here.</div>
      </div>
    );

  const allSelected = selectable.length > 0 && selectable.every((r) => r.getIsSelected());
  return (
    <div className={cx('page wide files-view', canDelete && 'can-delete')} ref={view}>
      <div className="page-title">Files</div>
      <div className="files-summary muted">
        {list.isSuccess
          ? `${rows.length.toLocaleString()} ${rows.length === 1 ? 'file' : 'files'} · ${formatSize(sum(rows))}${count('unused') ? ` · ${count('unused').toLocaleString()} unused, ${formatSize(sum(rows.filter((r) => !r.uses.length)))}` : ''}`
          : ' '}
        {quota.data && <div>{formatSize(quota.data.used)} of {formatSize(quota.data.limit)} used across workspaces you own{quota.data.uploadBytes && <> · {formatSize(quota.data.uploadBytes)} per file</>}</div>}
      </div>
      <div className="files-bar">
        <div className="seg" role="tablist" aria-label="Show">
          {FILTERS.map((f) => (
            <button key={f.id} role="tab" aria-selected={filter === f.id} className={cx(filter === f.id && 'on')} onClick={() => (setFilter(f.id), setSelection({}))}>
              {f.label} <span className="files-count">{list.isSuccess ? count(f.id).toLocaleString() : ''}</span>
            </button>
          ))}
        </div>
        <input className="input files-search" type="search" placeholder="Search by name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search files by name" />
        <button
          className="btn small files-sort-menu"
          onClick={(e) =>
            openMenu(e.currentTarget.getBoundingClientRect(), SORTS.map((s) => ({ id: s.id, label: s.label, icon: sortedBy?.id === s.id ? (sortedBy.desc ? 'ti-sort-descending' : 'ti-sort-ascending') : 'ti-point', run: () => table.getColumn(s.id)?.toggleSorting(sortedBy?.id === s.id ? !sortedBy.desc : s.id !== 'name' && s.id !== 'kind') })))
          }
        >
          <i aria-hidden="true" className="ti ti-arrows-sort" /> {SORTS.find((s) => s.id === sortedBy?.id)?.label}
        </button>
      </div>
      {list.isError ? (
        <div className="empty-state">
          Couldn’t load the list of files: {(list.error as Error).message}
          <div style={{ marginTop: 10 }}>
            <button className="btn small" onClick={() => void list.refetch()}>Try again</button>
          </div>
        </div>
      ) : !list.isSuccess ? (
        <div className="empty-state">Loading files…</div>
      ) : !rows.length ? (
        <div className="empty-state">Nothing uploaded yet. Images and files you paste or drop into a page show here.</div>
      ) : (
        <div className="files-table" role="table" aria-label="Files" aria-rowcount={sorted.length}>
          <div className="files-row files-head" role="row">
            <span className="files-check" role="columnheader">
              {canDelete && (
                <input type="checkbox" aria-label="Select every unused file shown" checked={allSelected} disabled={!selectable.length} onChange={() => setSelection(allSelected ? {} : Object.fromEntries(selectable.map((r) => [r.id, true])))} />
              )}
            </span>
            <span className="files-thumb" />
            {sortHead('name', 'Name', 'files-name')}
            {sortHead('kind', 'Type', 'files-kind')}
            {sortHead('size', 'Size', 'files-size')}
            {sortHead('uploaded', 'Uploaded', 'files-date')}
            <span className="files-by" role="columnheader">By</span>
            {sortHead('used', 'Used', 'files-used')}
            <span className="files-more" />
          </div>
          {canDelete && selectable.length > 0 && (
            <label className="files-narrow-all">
              <input type="checkbox" checked={allSelected} onChange={() => setSelection(allSelected ? {} : Object.fromEntries(selectable.map((r) => [r.id, true])))} />
              <span>{allSelected ? `All ${selectable.length.toLocaleString()} unused selected` : `Select all ${selectable.length.toLocaleString()} unused`}</span>
            </label>
          )}
          {!sorted.length && <div className="empty-state">{q ? `No file names match “${q}”.` : filter === 'unused' ? 'Every file is used somewhere.' : 'None here.'}</div>}
          <div ref={listEl} className="files-list" style={{ height: virt.getTotalSize() }}>
            {virt.getVirtualItems().map((vi) => {
              const row = sorted[vi.index];
              if (!row) return null;
              const r = row.original;
              const who = memberName(r.by);
              return (
                <div
                  key={vi.key}
                  ref={virt.measureElement}
                  data-index={vi.index}
                  data-file={r.id}
                  role="row"
                  className={cx('files-row', row.getIsSelected() && 'sel', flash === r.id && 'flash')}
                  style={{ transform: `translateY(${vi.start - margin}px)` }}
                  onContextMenu={(e) => (e.preventDefault(), rowMenu(r, e))}
                >
                  <span className="files-check" role="cell">
                    {canDelete && (
                      <input
                        type="checkbox"
                        aria-label={`Select ${r.name}`}
                        checked={row.getIsSelected()}
                        disabled={!row.getCanSelect()}
                        title={row.getCanSelect() ? undefined : 'Used in the workspace, so it can’t be deleted'}
                        onChange={() => row.toggleSelected()}
                      />
                    )}
                  </span>
                  <a className="files-thumb" href={r.url} target="_blank" rel="noreferrer" tabIndex={-1} aria-hidden>
                    {r.image ? <img src={r.url} alt="" loading="lazy" decoding="async" /> : <i aria-hidden="true" className={'ti ' + fileIcon(r)} />}
                  </a>
                  <a className="files-name" role="cell" href={r.url} target="_blank" rel="noreferrer" title={r.name}>
                    {r.name}
                  </a>
                  <span className="files-kind" role="cell" title={r.type}>{r.kind}</span>
                  <span className="files-size" role="cell">{formatSize(r.size)}</span>
                  <span className="files-date" role="cell" title={r.uploadedAt ? new Date(r.uploadedAt).toLocaleString() : 'Uploaded before Sage kept the date'}>
                    {r.uploadedAt ? shortDate(r.uploadedAt) : '—'}
                  </span>
                  <span className="files-by" role="cell" title={who || undefined}>{who || '—'}</span>
                  <span className="files-used" role="cell">
                    {r.uses.length ? (
                      <button className="files-used-btn" onClick={(e) => usesMenu(r, e.currentTarget.getBoundingClientRect())}>
                        Used in {r.uses.length.toLocaleString()}
                      </button>
                    ) : (
                      <span className="files-unused">Unused</span>
                    )}
                  </span>
                  <span className="files-more" role="cell">
                    <button className="icon-btn" aria-label={`More for ${r.name}`} onClick={(e) => rowMenu(r, e.currentTarget.getBoundingClientRect())}>
                      <i aria-hidden="true" className="ti ti-dots" />
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {/* after the list, pinned to the bottom of the panel: choosing files moves nothing */}
      {selected.length > 0 && (
        <div className="files-selection">
          <span>
            {selected.length.toLocaleString()} selected · {formatSize(sum(selected))}
          </span>
          <span className="spacer" />
          <button className="btn small ghost" onClick={() => setSelection({})}>Clear</button>
          <button className="btn small danger" disabled={del.isPending} onClick={() => void askDelete(selected)}>
            <i aria-hidden="true" className="ti ti-trash" /> {del.isPending ? 'Deleting…' : `Delete ${selected.length.toLocaleString()}…`}
          </button>
        </div>
      )}
    </div>
  );
}
