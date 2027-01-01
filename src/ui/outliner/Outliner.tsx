import { storageNamespace } from '../../../shared/identity';
import { memo, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react';
import type { Block, Page } from '../../../shared/types';
import type { VersionView } from '../../../shared/history';
import type { Table } from '../../../shared/rich';
import { flagByStatus, TASK_FLAGS } from '../../../shared/types';
import { taskTimeSummary } from '../../../shared/taskTime';
import type { Peer } from '../../../shared/protocol';
import { app, type SyncState } from '../../client/app';
import { isPrivateOutline } from '../../client/private-outline';
import { attach } from '../../client/uploads';
import { useData, useObservable } from '../../client/observable';
import { byTouch, isTouch } from '../../client/media';
import { cx, isMac, MOD } from '../util';
import { InlineText, InlineContext, MacroPreview } from './Inline';
import { QUERY_DRAG_MIME, contentClass, liveQueryLine, rowTypeClass, widgetMacro } from './tokens';
import { BlockEditor } from './BlockEditor';
import { isTable, readTable } from '../../../shared/grid';
import { TableLine, TableRead } from './TableLine';
import { caretAt, offsetIn } from './caret';
import { FileLine, ImageLine } from '../Uploads';
import { columnAction } from './columns';
import { layoutColumns } from './OutlineColumns';
import { duplicateLines } from '../../../shared/structure';
import { progressMenu, TaskListControls } from './TaskListControls';
import { SectionHeading } from './SectionHeading';
import { RowFocus } from './rowFocus';
import { outliners, focusBlock, selectRange, press, startPress, toggleCollapse, insertAfterRoot, blocksToMarkdown, selectedRoots, menuTargets, taskListAction, illustrationAction, scheduleToday, setBlockDate, firstDateToken, type Row } from './commands';
import { openDatePicker } from '../DatePicker';
import { openMenu, type MenuItem } from '../Menu';
import { aside, copyText, openLine, pageTitle } from '../actions';
import { zoomTo, holdEditing } from './zoom';
import { lineStructureItems } from '../structure';
import { presentLineItems } from '../present/Host';
import { pluginHost } from '../../plugins/host';
import { CodeBlock, builtinCode, useCodeRenderer } from './CodeBlock';
import { ArtifactLine, STARTER_ARTIFACT_HTML } from '../rich/ArtifactView';
import { fileMenuItems } from '../fileActions';
import { selectedLines, selectedWords, stageSelection } from '../askSelection';
import { author, openLineComments, pickedWords } from '../comments/state';

export interface OutlinerProps {
  workspace?: typeof app.ws;
  pageId: string;
  rootId?: string | null;
  includeRoot?: boolean;
  instanceKey: string;
  docMode?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  /** render only these blocks (no children), e.g. query results */
  only?: string[];
  /** On by default for filtered results (only). A task toolbar can supply its own button. */
  showTaskSource?: boolean;
  /** hang bullets in the left margin (page-level outlines) */
  hang?: boolean;
  /** show a version from the page's history instead of the page (read-only, every line open, changes marked) */
  version?: VersionView;
}

const DRAG_MIME = `application/x-${storageNamespace}-blocks`;
const PRIVATE_DRAG_MIME = 'application/x-sage-private-blocks';

export function computeRowNumbers(rows: { block: { parentId: string | null; type: string }; depth: number }[]): (number | undefined)[] {
  const counters: Record<string, number> = {};
  return rows.map((r) => {
    const key = (r.block.parentId ?? 'root') + ':' + r.depth;
    if (r.block.type === 'numbered') {
      counters[key] = (counters[key] ?? 0) + 1;
      return counters[key];
    }
    delete counters[key];
    return undefined;
  });
}

export function Outliner({ workspace, pageId, rootId = null, includeRoot = false, instanceKey, docMode, readOnly: readOnlyProp, placeholder, only, showTaskSource = !!only, hang, version }: OutlinerProps) {
  useLayoutEffect(() => {
    if (workspace) return app.registerPrivateEditor(instanceKey, workspace);
  }, [instanceKey, workspace]);
  const ws = workspace ?? app.ws;
  const store = version?.store ?? ws.store;
  const appReadOnly = useObservable(app.readOnly);
  const readOnly = readOnlyProp || appReadOnly || !!version;
  // One pass over the store gives every line what it shows: its place, whether it has children (the fold
  // arrow) and how many lines reference it. Rows don't subscribe to the store themselves: with thousands of
  // lines, a listener each made every write cost milliseconds before anything rendered.
  const flat = useData(
    store,
    () => {
      const out: (Block | number | boolean | string | Page | undefined)[] = [];
      // a version's lines are other states of live ones: their references are the live line's
      const live = store === app.store;
      // comment markers belong to a page's own outline (`hang`), not to lines shown again in a query or a reference
      const push = (b: Block, depth: number) => out.push(
        b, depth, store.hasChildren(b.id), live ? app.store.linkingBlocks({ blockId: b.id }).length : 0,
        live && hang ? app.store.openThreadMark(b.id) : '',
        live && showTaskSource && b.type === 'task' ? store.page(b.pageId) : undefined,
      );
      if (only) {
        for (const id of only) {
          const b = store.block(id);
          if (b) push(b, 0);
        }
        return out;
      }
      if (includeRoot && rootId) {
        const root = store.block(rootId);
        if (!root) return out;
        push(root, 0);
        if (!root.collapsed) for (const r of store.flatten(root.pageId, rootId, { skipCollapsed: true })) push(r.block, r.depth + 1);
        return out;
      }
      for (const r of store.flatten(pageId, rootId, { skipCollapsed: !version })) push(r.block, r.depth);
      return out;
    },
    [store, pageId, rootId, includeRoot, only?.join(','), hang, showTaskSource],
  );
  const rows: ViewRow[] = useMemo(() => {
    const r: ViewRow[] = [];
    for (let i = 0; i < flat.length; i += 6) r.push({
      block: flat[i] as Block, depth: flat[i + 1] as number, hasKids: flat[i + 2] as boolean,
      refCount: flat[i + 3] as number, comments: flat[i + 4] as string, source: flat[i + 5] as Page | undefined,
    });
    return r;
  }, [flat]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const pid = rows[0]?.block.pageId ?? pageId;

  useEffect(() => {
    outliners.set(instanceKey, { pageId: pid, rootId, includeRoot, canGroup: !workspace && !only && !readOnly, canMerge: !only && !readOnly, filtered: !!only, rows: () => rowsRef.current });
    return () => {
      outliners.delete(instanceKey);
    };
  }, [instanceKey, pid, rootId, includeRoot, !!only, readOnly, workspace]);

  // Other people's cursors on this page. The selector returns what the rows draw as a string, so presence
  // messages that move no cursor here (your own, or someone on another page) leave the outline alone.
  const peersHere = (s: SyncState) => (version || workspace ? [] : s.peers.filter((p) => p.pageId === pageId && p.blockId && p.userId !== s.you?.id));
  const peerKey = useObservable(app.sync, (s) => peersHere(s).map((p) => [p.sid, p.blockId, p.name, p.color, p.isAgent ? 1 : 0].join('\u0001')).join('\u0002'));
  const peerMap = useMemo(() => {
    const m = new Map<string, Peer[]>();
    for (const p of peersHere(app.sync.get())) m.set(p.blockId!, [...(m.get(p.blockId!) ?? []), p]);
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [peerKey]);

  // The line being edited and the selected lines, read once for the whole outline, waking only the rows
  // they change: moving the caret or the selection doesn't render the outline.
  const focus = useMemo(() => {
    const f = new RowFocus(instanceKey);
    f.read(app.ui.get());
    return f;
  }, [instanceKey]);
  useEffect(() => {
    const off = app.ui.subscribe(() => focus.read(app.ui.get()));
    focus.read(app.ui.get());
    return off;
  }, [focus]);

  // One handler for every row, reading what changes from a ref, so rows' props stay equal between renders.
  const latest = useRef({ instanceKey, version });
  latest.current = { instanceKey, version };
  const onContentMouseDown = useCallback((id: string, e: React.MouseEvent) => {
    const { instanceKey, version } = latest.current;
    // a version is read like a document: its lines are other states of live ones, so never selected
    if (e.button !== 0 || version) return;
    if (e.shiftKey) {
      const cur = app.ui.get().editing ?? app.ui.get().selection;
      const from = cur && 'blockId' in cur ? cur.blockId : cur && 'anchor' in cur ? cur.anchor : null;
      if (from && cur?.key === instanceKey) {
        e.preventDefault();
        press.current = null;
        selectRange(instanceKey, from, id);
        return;
      }
    }
    startPress(instanceKey, id, e);
  }, []);

  // ---- drag-select across rows (from a line being read or the one being edited, up or down) ----
  useEffect(() => {
    const move = (e: MouseEvent) => {
      const p = press.current;
      if (!p || p.key !== instanceKey || !(e.buttons & 1)) return;
      const el = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest<HTMLElement>('.row[data-key]');
      if (!el || el.dataset.key !== instanceKey) return;
      const id = el.dataset.id!;
      if (id !== p.id || p.rows) {
        p.rows = true;
        window.getSelection()?.removeAllRanges();
        selectRange(instanceKey, p.id, id);
      }
    };
    // Runs after the line's own mouseup (React listens below window), which takes the press if it was
    // released there. Released anywhere else (say on the bullet, having dragged past the line's start), text
    // highlighted on the line still opens it for editing.
    const up = () => {
      const p = press.current;
      if (!p || p.key !== instanceKey) return;
      press.current = null;
      const row = [...document.querySelectorAll<HTMLElement>('.row[data-key]')].find((r) => r.dataset.key === p.key && r.dataset.id === p.id);
      const host = row?.querySelector<HTMLElement>('.content');
      if (!readOnly && !p.rows && host && !host.classList.contains('lex')) editHighlight(p.key, p.id, host);
    };
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  }, [instanceKey, readOnly]);

  // ---- drag & drop ----
  const [drop, setDrop] = useState<{ id: string; where: 'before' | 'after' | 'child'; depth: number } | null>(null);
  const dragType = workspace ? PRIVATE_DRAG_MIME : DRAG_MIME;
  const onDragOver = (e: React.DragEvent) => {
    if (readOnly) return;
    const types = e.dataTransfer.types;
    if (!types.includes(dragType) && !types.includes(QUERY_DRAG_MIME) && !types.includes('Files')) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('.row[data-key]');
    if (!el || el.dataset.key !== instanceKey) return;
    e.preventDefault();
    e.stopPropagation();
    if (types.includes(QUERY_DRAG_MIME)) e.dataTransfer.dropEffect = 'copy';
    const r = el.getBoundingClientRect();
    const row = rowsRef.current.find((x) => x.block.id === el.dataset.id);
    if (!row) return;
    const contentLeft = r.left + (row.depth + 1) * 24;
    let where: 'before' | 'after' | 'child' = e.clientY < r.top + r.height / 2 ? 'before' : 'after';
    if (where === 'after' && e.clientX > contentLeft + 40) where = 'child';
    setDrop({ id: row.block.id, where, depth: row.depth + (where === 'child' ? 1 : 0) });
  };
  const onDrop = (e: React.DragEvent) => {
    const d = drop;
    setDrop(null);
    if (!d) return;
    e.preventDefault();
    const target = store.block(d.id);
    if (!target) return;
    const pos =
      d.where === 'child'
        ? { pageId: target.pageId, parentId: target.id, after: store.childrenOf(target.pageId, target.id).slice(-1)[0]?.id ?? null }
        : d.where === 'before'
          ? { pageId: target.pageId, parentId: target.parentId, before: target.id }
          : { pageId: target.pageId, parentId: target.parentId, after: target.id };
    if (e.dataTransfer.files.length) {
      if (workspace) return;
      attach(e.dataTransfer.files, { kind: 'lines', ...pos });
      return;
    }
    // a search dragged from the search panel becomes a live query line where it was dropped
    const query = e.dataTransfer.getData(QUERY_DRAG_MIME);
    if (query) {
      const text = liveQueryLine(query);
      if (text) ws.transact(() => ws.createBlock(pos, { text }));
      return;
    }
    const ids = (e.dataTransfer.getData(dragType) || '').split(',').filter(Boolean);
    if (!ids.length || ids.some(id => !store.block(id))) return;
    if (!workspace && (e.altKey || e.shiftKey)) {
      // transclude instead of moving
      ws.createBlock(pos, { text: ids.map((id) => `{{embed ((${id}))}}`).join(' ') });
      return;
    }
    ws.transact(() => {
      let p: typeof pos = pos;
      for (const id of ids) {
        if (id === target.id) continue;
        ws.moveBlock(id, p);
        p = { pageId: p.pageId, parentId: p.parentId ?? null, after: id };
      }
    }, 'move');
  };

  if (!rows.length) {
    if (readOnly || only) return null;
    return (
      <div className={cx('outliner', docMode && 'doc-mode', hang && 'hang')}>
        <div
          className="add-block"
          onClick={() => {
            const b = ws.createBlock({ pageId, parentId: rootId });
            focusBlock(instanceKey, b.id, 0);
          }}
        >
          {placeholder ?? `${isTouch() ? 'Tap' : 'Click'} to start writing…`}
        </div>
      </div>
    );
  }

  const numbers = computeRowNumbers(rows);
  const rendered = rows.map((r, i) => {
    const b = r.block;
    const number = numbers[i];
    return (
      <BlockRow
        key={b.id}
        workspace={workspace}
        block={b}
        listStore={!only && b.type === 'heading' && b.taskProgress ? store : undefined}
        depth={r.depth}
        instanceKey={instanceKey}
        docMode={!!docMode}
        readOnly={!!readOnly}
        number={number}
        peers={peerMap.get(b.id)}
        mark={version ? (version.added.has(b.id) ? 'added' : version.removed.has(b.id) ? 'removed' : version.edited.has(b.id) ? 'edited' : null) : undefined}
        was={version?.edited.get(b.id)}
        isRoot={includeRoot && i === 0}
        drop={drop?.id === b.id ? drop : null}
        onContentMouseDown={onContentMouseDown}
        focus={focus}
        hasKids={r.hasKids}
        refCount={r.refCount}
        source={r.source}
        comments={hang && !workspace && !version ? r.comments : undefined}
      />
    );
  });
  return (
    <div className={cx('outliner', docMode && 'doc-mode', hang && 'hang')} onDragOver={onDragOver} onDrop={onDrop} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDrop(null)}>
      {only || rootId ? rendered : layoutColumns(rows, rendered, !!readOnly)}
    </div>
  );
}

/** a line as the outline draws it */
interface ViewRow extends Row {
  hasKids: boolean;
  /** how many lines reference this one */
  refCount: number;
  source?: Page;
  /** its open comment threads, as its marker shows them (`Store.openThreadMark`) */
  comments: string;
}

interface RowProps {
  workspace?: typeof app.ws;
  listStore?: typeof app.store;
  block: Block;
  depth: number;
  instanceKey: string;
  docMode: boolean;
  readOnly: boolean;
  number?: number;
  peers?: Peer[];
  isRoot: boolean;
  drop: { where: 'before' | 'after' | 'child'; depth: number } | null;
  onContentMouseDown: (id: string, e: React.MouseEvent) => void;
  /** the outline's line being edited and selected lines */
  focus: RowFocus;
  hasKids: boolean;
  refCount: number;
  source?: Page;
  /** the line's open comment threads (`Store.openThreadMark`); undefined where lines take no comments (a query's results, a past version) */
  comments?: string;
  /** in a version: how the line changed since the version before (null: it didn't) */
  mark?: 'added' | 'edited' | 'removed' | null;
  /** an edited line's text before */
  was?: string;
}

/** Rows re-render only when what they show changes: peers arrive as new arrays with every presence message,
    and a drop target as a new object with every dragover, so those two compare by content. */
function sameRowProps(a: RowProps, b: RowProps): boolean {
  let n = 0;
  for (const k in b) {
    n++;
    const key = k as keyof RowProps;
    if (key === 'peers' ? !samePeers(a.peers, b.peers) : key === 'drop' ? !sameDrop(a.drop, b.drop) : !Object.is(a[key], b[key])) return false;
  }
  for (const _ in a) n--;
  return n === 0;
}

function samePeers(a: Peer[] | undefined, b: Peer[] | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  return a.every((p, i) => p.sid === b[i].sid && p.name === b[i].name && p.color === b[i].color && !!p.isAgent === !!b[i].isAgent);
}

function sameDrop(a: RowProps['drop'], b: RowProps['drop']): boolean {
  return a === b || (!!a && !!b && a.where === b.where && a.depth === b.depth);
}

const BlockRow = memo(function BlockRow({ workspace, block: b, listStore, depth, instanceKey, docMode, readOnly, number, peers, isRoot, drop, onContentMouseDown, focus, hasKids, refCount, source, comments, mark, was }: RowProps) {
  const ws = workspace ?? app.ws;
  const inVersion = mark !== undefined;
  const sub = useCallback((fn: () => void) => focus.subscribe(b.id, fn), [focus, b.id]);
  const editing = useSyncExternalStore(sub, () => focus.editingOf(b.id));
  const selected = useSyncExternalStore(sub, () => focus.isSelected(b.id));
  const table = useTable(b);
  // A table typed by hand stays the text it's being typed as until the line is left.
  const asText = useRef(false);
  if (!editing || editing.cell) asText.current = false;
  else if (!table) asText.current = true;
  const isTask = b.type === 'task';
  const flag = isTask ? flagByStatus(b.status) : null;
  const done = isTask && b.status === 'done';
  const canceled = isTask && b.status === 'canceled';

  const zoom = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (inVersion) return;
    if (workspace || e.shiftKey) {
      app.select(instanceKey, [b.id]);
      return;
    }
    if (aside(e)) app.openPage(b.pageId, { focus: b.id, aside: true });
    else zoomTo(b.pageId, b.id);
  };

  const contextMenu = (e: React.MouseEvent) => {
    // Text is for reading and selecting: a long press or double tap on it (a phone's way to select) and a
    // right-click in the line being edited (spelling, paste, look up) get the browser's own menu. A mouse
    // right-click anywhere else opens the block menu; on phones the editing bar's "More" does.
    const t = e.target as HTMLElement;
    if (inVersion) return;
    if (t.closest('.content') && (byTouch(e) || t.closest('.lex'))) return;
    e.preventDefault();
    // a line inside a {{query}} or {{embed}} is a row inside another row: without this the line holding the
    // query got the event next, and its menu replaced this one (so its Delete deleted the query)
    e.stopPropagation();
    openMenu(e, blockMenu(b, instanceKey, readOnly), { target: e.currentTarget });
  };

  const style: CSSProperties = drop ? ({ ['--drop-indent' as string]: (drop.depth + 1) * 24 + 'px' } as CSSProperties) : {};
  const topDoc = docMode && depth === 0;
  const scene = b.type === 'heading' && b.illustration;
  const content = (
    <>
      <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
        {(scene || listStore) && !b.text && <span className="list-placeholder" aria-hidden="true">{listStore ? 'List title' : 'Section title'}</span>}
        {peers?.map((p) => (
          <div key={p.sid}>
            <div className="peer-caret" style={{ background: p.color }} />
            <div className="peer-tag" style={{ background: p.color }}>
              {p.isAgent ? '✦ ' : ''}
              {p.name}
            </div>
          </div>
        ))}
        {table && readOnly ? (
          <TableRead block={b} table={table} instanceKey={instanceKey} comments={comments !== undefined} version={inVersion} personal={!!workspace} onMouseDown={(e) => onContentMouseDown(b.id, e)} />
        ) : table && !asText.current ? (
          <TableLine block={b} table={table} instanceKey={instanceKey} editing={editing} comments={comments !== undefined} onMouseDown={(e) => onContentMouseDown(b.id, e)} />
        ) : editing && !readOnly ? (
          <>
            <BlockEditor block={b} instanceKey={instanceKey} editing={editing} />
            {!workspace && b.text?.includes('{{') && <MacroPreview text={b.text} />}
          </>
        ) : (
          <BlockContent block={b} instanceKey={instanceKey} onMouseDown={(e) => onContentMouseDown(b.id, e)} readOnly={readOnly} />
        )}
      </div>
      {listStore && <TaskListControls block={b} store={listStore} instanceKey={instanceKey} readOnly={readOnly} />}
    </>
  );

  return (
    <div
      className={cx('row', rowTypeClass(b), scene && 'illustrated', source && 'task-result', selected && 'selected', drop && (drop.where === 'before' ? 'drop-before' : 'drop-after'), mark && 'v-' + mark)}
      title={mark === 'edited' ? `Before: ${was || '(empty)'}` : mark === 'added' ? 'Added in this version' : mark === 'removed' ? 'Deleted in this version' : undefined}
      data-id={b.id}
      data-key={instanceKey}
      style={style}
      onContextMenu={contextMenu}
    >
      {Array.from({ length: depth }, (_, i) => (
        <div key={i} className="guide" />
      ))}
      {!isRoot && (
        <div className={cx('gutter', !inVersion && b.collapsed && 'closed', !inVersion && b.collapsed && hasKids && 'show')} onClick={() => !inVersion && toggleCollapse(b, undefined, ws)} style={{ visibility: hasKids && !inVersion ? 'visible' : 'hidden' }}>
          <i aria-hidden="true" className="ti ti-chevron-down" />
        </div>
      )}
      {/* The marker column: a bullet, a number, or for a task its checkbox, so a task's text lines up with
          its siblings'. A bullet zooms in when clicked; a checkbox ticks the task (⌘-click still zooms). Either
          is the handle that drags the line. */}
      <div
        className={cx('bullet', isTask && 'task', !inVersion && b.collapsed && hasKids && 'collapsed', depth === 0 && 'top')}
        draggable={!readOnly}
        onDragStart={(e) => {
          const sel = app.ui.get().selection;
          const ids = sel && sel.key === instanceKey && sel.ids.includes(b.id) ? selectedRoots(sel.ids, ws.store).map((x) => x.id) : [b.id];
          e.dataTransfer.setData(workspace ? PRIVATE_DRAG_MIME : DRAG_MIME, ids.join(','));
          if (!workspace) e.dataTransfer.setData('text/plain', blocksToMarkdown(ids.map((id) => ws.store.block(id)!).filter(Boolean), {}, ws.store));
          e.dataTransfer.effectAllowed = 'copyMove';
        }}
        // ticking a task leaves the line being edited where it is. A bullet's press can't keep the editor's
        // focus (that would stop the drag), so it notes the line being edited for the zoom its click makes.
        onMouseDown={(e) => (isTask ? app.ui.get().editing && e.preventDefault() : holdEditing())}
        onClick={(e) => {
          if (!isTask || e.metaKey || e.ctrlKey) return zoom(e);
          e.preventDefault();
          e.stopPropagation();
          if (readOnly || inVersion) return;
          if (e.shiftKey) {
            const order = TASK_FLAGS.map((f) => f.status);
            const i = order.indexOf(b.status ?? 'todo');
            ws.setTaskStatus(b.id, order[(i + 1) % order.length]);
          } else ws.setTaskStatus(b.id, done ? 'todo' : 'done');
        }}
        onContextMenu={
          isTask
            ? (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (readOnly || inVersion) return;
                openMenu(e, TASK_FLAGS.map((f) => ({ id: f.status, label: f.label, icon: f.icon || 'ti-square', sub: `[${f.marker}]`, run: () => ws.setTaskStatus(b.id, f.status) })));
              }
            : undefined
        }
        title={
          inVersion
            ? undefined
            : isTask
              ? taskTimeSummary(b, flag?.label ?? 'To do', Date.now())
              : workspace ? 'Click to select · drag to move' : `Click to zoom in · ${isMac ? '⌘' : 'Ctrl'}-click to open aside · drag to move (hold ⇧ to transclude)`
        }
      >
        {isTask ? (
          <span
            className={cx('checkbox', done && 'done', canceled && 'canceled', flag && flag.status !== 'todo' && flag.status !== 'done' && flag.status !== 'canceled' && 'flag')}
            style={{ ['--flag' as string]: flag?.color } as CSSProperties}
          >
            {done ? <i aria-hidden="true" className="ti ti-check" /> : canceled ? <i aria-hidden="true" className="ti ti-x" /> : flag?.icon ? <i aria-hidden="true" className={'ti ' + flag.icon} style={{ fontSize: 11 }} /> : null}
          </span>
        ) : listStore ? (
          <i className="ti ti-flag-3 list-flag" aria-hidden="true" />
        ) : b.type === 'numbered' ? (
          <span className="num">{number ?? 1}.</span>
        ) : !topDoc || b.type === 'divider' ? (
          <span className="dot" />
        ) : null}
      </div>
      {scene ? <SectionHeading block={b} scene={scene} readOnly={readOnly}>{content}</SectionHeading> : content}
      <RefCount block={b} count={refCount} />
      {source && <TaskSourceButton blockId={b.id} page={source} />}
      {/* a table says it on its cells, and is commented on from their menus */}
      {comments !== undefined && !table && (comments || !readOnly) && <CommentMark block={b} mark={comments} instanceKey={instanceKey} />}
    </div>
  );
}, sameRowProps);

function TaskSourceButton({ blockId, page }: { blockId: string; page: Page }) {
  const label = `Show in ${pageTitle(page)}`;
  return (
    <button
      type="button"
      className="icon-btn"
      aria-label={label}
      title={`${label} (${MOD}-click to open aside)`}
      // Keep activation and tabbing out of the outliner's selection shortcuts.
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ' || e.key === 'Tab') e.stopPropagation();
      }}
      onClick={(e) => openLine(blockId, e)}
      onAuxClick={(e) => e.button === 1 && openLine(blockId, e)}
    >
      <i aria-hidden="true" className="ti ti-arrow-up-right" />
    </button>
  );
}

/** the table a line is, if it is one: a line of text, or a block of CSV and the like that no plugin draws */
function useTable(b: Block): Table | null {
  const drawnByPlugin = !!useCodeRenderer(b.type === 'code' ? b.lang : null);
  const is = b.type === 'text' || (b.type === 'code' && !drawnByPlugin && builtinCode(b.lang) === 'table');
  return useMemo(() => (is ? readTable({ type: b.type, text: b.text ?? '', lang: b.lang }) : null), [is, b.type, b.text, b.lang]);
}

/** Text highlighted on a line being read opens its editor with the same text selected, so typing replaces it. */
function editHighlight(key: string, id: string, host: HTMLElement): boolean {
  const s = window.getSelection();
  if (!s || !s.rangeCount || s.isCollapsed || !s.toString() || !(host.contains(s.anchorNode) || host.contains(s.focusNode))) return false;
  focusBlock(key, id, offsetIn(host, s.anchorNode!, s.anchorOffset), offsetIn(host, s.focusNode!, s.focusOffset));
  return true;
}

/** A code block as it's read: its text, or what a plugin draws for its language (clicking it still opens the text to edit). */
function CodeContent({ block: b, common }: { block: Block; common: { onMouseDown: (e: React.MouseEvent) => void; onMouseUp: (e: React.MouseEvent) => void } }) {
  const drawn = !!useCodeRenderer(b.lang) || !!builtinCode(b.lang);
  if (drawn && b.text)
    return (
      <div className="content code-drawn" {...common}>
        <CodeBlock text={b.text} lang={b.lang ?? null} blockId={b.id} pageId={b.pageId} className="code-source" />
      </div>
    );
  return (
    <div className={contentClass(b)} {...common}>
      {b.text || <span className="placeholder">Code</span>}
    </div>
  );
}

/**
 * A picture this device already holds, or one of Sage's own files. By where the browser would go, not how the
 * address starts: `/files/../authorize?…` is a page that can send it on to another site.
 */
function ownPicture(url: string): boolean {
  if (/^(blob|data):/i.test(url)) return true;
  try {
    const u = new URL(url, location.origin);
    return u.origin === location.origin && u.pathname.startsWith('/files/');
  } catch {
    return false;
  }
}

/** Whether drawing this line could load something from elsewhere: a picture by its address, an artifact's own code, or a plugin's drawing. */
function useLoads(b: Block): boolean {
  const drawnByPlugin = !!useCodeRenderer(b.lang);
  if (b.type === 'image') return !!b.url && !ownPicture(b.url);
  return b.type === 'artifact' || (b.type === 'code' && drawnByPlugin);
}

/** such a line where a model chose to show it: what it is, and its page a click away */
function HeldBack({ block: b }: { block: Block }) {
  return (
    <span className="muted">
      {b.type === 'code' ? <code className="inline">{b.text}</code> : b.text || (b.type === 'image' ? 'Image' : 'HTML artifact')}{' '}
      <button type="button" className="bare-btn page-ref" onMouseDown={(e) => e.stopPropagation()} onClick={(e) => (e.stopPropagation(), openLine(b.id, e))}>
        Show on its page
      </button>
    </span>
  );
}

function BlockContent({ block: b, instanceKey, onMouseDown, readOnly }: { block: Block; instanceKey: string; onMouseDown: (e: React.MouseEvent) => void; readOnly: boolean }) {
  const personal = isPrivateOutline(instanceKey);
  const widget = !personal && widgetMacro(b.text);
  const { model } = useContext(InlineContext);
  const held = useLoads(b) && !!model;
  const enter = (e: React.MouseEvent) => {
    if (readOnly) return;
    if (widget) {
      // a widget line is selected, not turned into raw text, when clicked
      if (!(e.target as HTMLElement).closest('.query-box, .embed-box, iframe')) app.select(instanceKey, [b.id]);
      return;
    }
    // only a press that began on this line counts, and not one that went on to select blocks
    const p = press.current;
    if (!p || p.key !== instanceKey || p.id !== b.id || p.rows) return;
    press.current = null;
    const host = e.currentTarget as HTMLElement;
    if (editHighlight(instanceKey, b.id, host)) return;
    // any other drag is not a click
    if (Math.abs(e.clientX - p.x) + Math.abs(e.clientY - p.y) > 6) return;
    focusBlock(instanceKey, b.id, caretAt(host, e.clientX, e.clientY));
  };

  const common = { onMouseDown, onMouseUp: enter };

  if (held) return <div className="content"><HeldBack block={b} /></div>;
  if (b.type === 'divider') return <div className="content" {...common}><div className="divider-line" /></div>;
  if (b.type === 'code') return <CodeContent block={b} common={common} />;
  if (b.type === 'image')
    return (
      <div className="content" {...common}>
        {b.url && <ImageLine block={b} />}
        {b.text && <div className="muted small"><InlineText text={b.text} /></div>}
      </div>
    );
  if (b.type === 'file')
    return (
      <div className="content" {...common}>
        <FileLine block={b} />
      </div>
    );
  if (b.type === 'artifact')
    return (
      <div className="content widget" {...common}>
        <ArtifactLine block={b} readOnly={readOnly} />
      </div>
    );
  return (
    <div className={cx(contentClass(b), widget && 'widget')} {...common}>
      <InlineContext.Consumer>
        {(ctx) => (
          <InlineContext.Provider value={{ ...ctx, blockId: personal ? undefined : b.id, editable: !personal && !readOnly, personal }}>
            {b.text ? <InlineText text={b.text} /> : <span className="placeholder">{'\u200b'}</span>}
          </InlineContext.Provider>
        )}
      </InlineContext.Consumer>
    </div>
  );
}

/**
 * A line's comments, in the page's margin to its right: who started the first open thread on it (and how many
 * there are), or on a line without any, a button shown on hover to start one. It lies over the margin, so it
 * never takes room from the line, and pressing it shows the threads.
 */
function CommentMark({ block: b, mark, instanceKey }: { block: Block; mark: string; instanceKey: string }) {
  const bar = mark.indexOf('|');
  const count = mark ? Number(mark.slice(0, bar)) : 0;
  const who = count ? author(mark.slice(bar + 1)) : null;
  const label = who ? (count === 1 ? `Comment by ${who.name} on this line` : `${count} comment threads on this line, the first by ${who.name}`) : 'Comment on this line';
  return (
    <button
      className={cx('cmark', count > 0 && 'has')}
      title={who ? label : `Comment (${isMac ? '⌘⌥M' : 'Ctrl+Alt+M'})`}
      aria-label={label}
      // keeps the line being edited open while its comments are looked at
      onMouseDown={(e) => (e.preventDefault(), e.stopPropagation())}
      onClick={(e) => {
        e.stopPropagation();
        openLineComments(instanceKey, b.pageId, b.id);
      }}
    >
      {who ? (
        <span className={cx('cavatar', who.agent && 'agent')} style={{ background: who.color }} aria-hidden="true">
          {who.agent ? '✦' : who.name.slice(0, 1).toUpperCase()}
        </span>
      ) : (
        <i aria-hidden="true" className="ti ti-message-plus" />
      )}
      {count > 1 && (
        <span className="cmark-n" aria-hidden="true">
          {count}
        </span>
      )}
    </button>
  );
}

/** how many blocks reference this one; shown beside the line in both view and edit mode */
function RefCount({ block: b, count }: { block: Block; count: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="ref-count"
      title="Referenced elsewhere — click to see where"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        app.navigate({ kind: 'search', q: `@linkto=${b.id}` }, { aside: true });
      }}
    >
      {count}
    </span>
  );
}

export function blockMenu(clicked: Block, instanceKey: string, readOnly = app.readOnly.get()): MenuItem[] {
  const ws = app.editorWorkspace(instanceKey);
  const personal = ws !== app.ws;
  const lines = menuTargets(clicked, instanceKey);
  const many = lines.length > 1;
  const b = lines[0] ?? clicked;
  const isTask = b.type === 'task';
  const table = isTable(b);
  const heading = b.type === 'heading';
  const file = !many && (b.type === 'image' || b.type === 'file') && b.url
    ? fileMenuItems(b.url, { name: b.type === 'file' ? b.text : undefined, showInFiles: true }) : [];
  const copy: MenuItem = { id: 'copy', label: 'Copy as', icon: 'ti-copy', submenu: [
    { id: 'copymd', label: 'Markdown', icon: 'ti-markdown', run: () => copyLines(lines) },
    { id: 'copyflat', label: 'Text without bullets', icon: 'ti-align-left', keywords: 'plain text', run: () => copyLines(lines, { flat: true }) },
    { id: 'copyref', label: 'Block reference', icon: 'ti-link', run: () => {
      copyText(lines.map(line => `((${line.id}))`).join('\n'));
      app.toast({ title: many ? 'References copied' : 'Reference copied', ttl: 1500 });
    } },
    { id: 'copyembed', label: 'Transclusion', icon: 'ti-arrows-join', keywords: 'embed', run: () => {
      copyText(lines.map(line => `{{embed ((${line.id}))}}`).join('\n'));
      app.toast({ title: many ? 'Transclusions copied' : 'Transclusion copied', ttl: 1500 });
    } },
  ] };
  const open: MenuItem[] = [
    { id: 'zoom', label: 'Zoom in', icon: 'ti-zoom-in', kbd: 'Alt+↓', run: () => zoomTo(b.pageId, b.id) },
    { id: 'aside', label: 'Open aside', icon: 'ti-layout-sidebar-right', wideOnly: true, run: () => app.openPage(b.pageId, { focus: b.id, aside: true }) },
  ];
  if (readOnly) return [...file, ...(!many ? open : []), copy];

  const words = pickedWords();
  const selection = app.demo || ws !== app.ws ? null : words?.key === instanceKey && words.blockId === clicked.id
    ? selectedWords(words) : selectedLines(instanceKey, clicked);
  const ask = selection ? [{ id: 'ask', label: 'Ask the agent', icon: 'ti-sparkles', run: () => { if (app.ws === ws) stageSelection(selection); } }] : [];
  const list = taskListAction(instanceKey, lines);
  const section = illustrationAction(instanceKey, lines);
  const columns = personal ? undefined : columnAction(instanceKey, lines);
  const structure = personal ? [] : lineStructureItems(b, instanceKey);
  const move = structure.filter(i => i.id === 'movepage');
  const plugins = !personal && pluginHost.lineMenu.size ? pluginHost.lineMenuItems(clicked, lines) : [];
  const status: MenuItem = {
    id: 'status', label: 'Task status', icon: 'ti-checkbox',
    sub: many ? undefined : flagByStatus(b.status)?.label,
    submenu: TASK_FLAGS.map(f => ({
      id: f.status, label: f.label, icon: f.icon || 'ti-square',
      sub: lines.every(line => line.status === f.status) ? 'Current' : undefined,
      run: () => ws.transact(() => lines.forEach(line => ws.setTaskStatus(line.id, f.status))),
    })),
  };
  const actions: MenuItem[] = [
    personal ? { id: 'copy', label: 'Copy as Markdown', icon: 'ti-copy', run: () => copyText(blocksToMarkdown(lines, {}, ws.store)) } : copy,
    ...(lines.every(line => line.pageId === b.pageId && line.parentId === b.parentId) ? [{
      id: 'dup', label: many ? `Duplicate ${lines.length} lines` : 'Duplicate', icon: 'ti-copy-plus',
      run: () => duplicateLines(ws, lines),
    }] : []),
    ...move,
    ...(plugins.length ? [{ id: 'plugins', label: 'Plugins', icon: 'ti-puzzle', submenu: plugins }] : []),
    { id: 's-delete', sep: true },
    { id: 'del', label: many ? `Delete ${lines.length} lines` : 'Delete', icon: 'ti-trash', danger: true, run: () => {
      ws.transact(() => lines.forEach(line => ws.deleteBlock(line.id)));
      if (app.ui.get().selection?.key === instanceKey) app.ui.update({ selection: null });
    } },
  ];
  if (many) {
    const bulk = [columns, list, section, lines.every(line => line.type === 'task') ? status : undefined].filter((i): i is NonNullable<typeof i> => !!i);
    return [...ask, ...bulk, ...(bulk.length ? [{ id: 's-selection', sep: true }] : []), ...actions];
  }

  const turn = (patch: Partial<Block>) => () => ws.updateBlock(b.id, { status: null, ...patch });
  const types: MenuItem[] = [
    { id: 'text', label: 'Text', icon: 'ti-letter-t', run: turn({ type: 'text', status: null, level: null }) },
    { id: 'task', label: 'Task', icon: 'ti-checkbox', run: () => ws.setTaskStatus(b.id, 'todo') },
    { id: 'h1', label: 'Heading 1', icon: 'ti-h-1', run: turn({ type: 'heading', level: 1 }) },
    { id: 'h2', label: 'Heading 2', icon: 'ti-h-2', run: turn({ type: 'heading', level: 2 }) },
    { id: 'h3', label: 'Heading 3', icon: 'ti-h-3', run: turn({ type: 'heading', level: 3 }) },
    { id: 'num', label: 'Numbered', icon: 'ti-list-numbers', run: turn({ type: 'numbered' }) },
    { id: 'quote', label: 'Quote', icon: 'ti-quote', run: turn({ type: 'quote' }) },
    { id: 'callout', label: 'Callout', icon: 'ti-info-square-rounded', run: turn({ type: 'callout', lang: 'note' }) },
    { id: 'code', label: 'Code', icon: 'ti-code', run: turn({ type: 'code' }) },
    { id: 'artifact', label: 'HTML Artifact', icon: 'ti-app-window', run: turn({ type: 'artifact', text: b.text || 'Artifact', html: b.html || STARTER_ARTIFACT_HTML }) },
  ];
  if (personal) return [{ id: 'type', label: 'Turn into', icon: 'ti-transform', submenu: types.filter(t => t.id !== 'artifact') }, ...actions].filter(i => !table || i.id !== 'type');
  const [date, assign, schedule]: MenuItem[] = [
    {
      id: 'date',
      label: firstDateToken(b.text ?? '') ? 'Change date…' : isTask ? 'Set due date…' : 'Set date…', keywords: 'due deadline',
      icon: 'ti-calendar',
      run: () => {
        const el = document.querySelector(`.row[data-id="${b.id}"] .content`);
        const r = el?.getBoundingClientRect() ?? new DOMRect(300, 200, 0, 0);
        const old = firstDateToken(b.text ?? '');
        openDatePicker({ anchor: new DOMRect(r.left, r.top, 0, r.height), value: old?.slice(1), title: b.type === 'task' ? 'Due date' : 'Date', onPick: (d) => setBlockDate(b.id, old, d) });
      },
    },
    {
      id: 'assign',
      label: 'Assign to…',
      icon: 'ti-user-plus',
      run: () => {
        const el = document.querySelector(`.row[data-id="${b.id}"] .content`);
        const r = el?.getBoundingClientRect() ?? new DOMRect(300, 200, 0, 0);
        const members = app.members().filter(m => !m.isAgent);
        if (!members.length) return app.toast({ title: 'No members available' });
        openMenu(new DOMRect(r.left, r.top, 0, r.height), members.map((m) => {
          const tok = '@' + m.handle;
          const has = new RegExp(`(^|\\s)${tok}(?![\\w.-])`).test(b.text ?? '');
          return { id: m.id, label: m.name, icon: has ? 'ti-check' : 'ti-user', run: () => app.ws.updateBlock(b.id, { text: has ? (b.text ?? '').replace(new RegExp(`\\s?${tok}(?![\\w.-])`), '') : `${(b.text ?? '').replace(/\s+$/, '')} ${tok}` }) };
        }));
      },
    },
    { id: 'sched', label: 'Schedule for today', icon: 'ti-calendar-plus', kbd: (isMac ? '⌘' : 'Ctrl') + '⇧J', run: () => scheduleToday(b) },
  ];
  const fold: MenuItem = { id: 'fold', label: b.collapsed ? 'Expand' : 'Collapse', icon: 'ti-fold', run: () => toggleCollapse(b) };
  const hasKids = app.store.hasChildren(b.id);
  const organise: MenuItem[] = [
    { id: 'edit', label: 'Edit', icon: 'ti-pencil', run: () => focusBlock(instanceKey, b.id, table ? 0 : -1) },
    ...(section ? [section] : []),
    ...(!heading && list ? [list] : []),
    ...(!heading && hasKids ? [fold] : []),
    ...structure.filter(i => i.id !== 'movepage'),
    ...(isTask ? [schedule] : []),
    ...presentLineItems(b),
    ...(file.length ? open : []),
  ];
  return [
    ...(file.length ? file : open),
    { id: 'comment', label: table ? 'Comment on table' : 'Comment', icon: 'ti-message-plus', kbd: isMac ? '⌘⌥M' : 'Ctrl+Alt+M', run: () => openLineComments(instanceKey, b.pageId, b.id, { fresh: true }) },
    ...ask,
    { id: 's-tools', sep: true },
    ...(heading && list ? [list] : []),
    ...(heading && b.taskProgress ? [{ id: 'progress', label: 'Task progress', icon: 'ti-progress-check', submenu: progressMenu(b, app.store) }] : []),
    ...(columns ? [columns] : []),
    ...(heading && hasKids ? [fold] : []),
    ...(isTask ? [status, date, assign] : []),
    // as anything else a table would be the text it's stored as
    ...(table ? [] : [{ id: 'turn', label: 'Turn into', icon: 'ti-transform', submenu: types.filter(i => !isTask || i.id !== 'task') }]),
    { id: 'organise', label: 'Organise', icon: 'ti-folders', submenu: organise },
    ...(!isTask && !table ? [{ id: 'task-actions', label: 'Task', icon: 'ti-checkbox', submenu: [date, assign, schedule] }] : []),
    { id: 's-actions', sep: true },
    ...actions,
  ];
}

/** Copies lines (with their children) as Markdown: as an outline, or `flat` as plain paragraphs for pasting
    where there's no outline. */
function copyLines(lines: Block[], opts: { flat?: boolean } = {}) {
  copyText(blocksToMarkdown(lines, opts));
  app.toast({ title: `${lines.length > 1 ? `${lines.length} lines` : 'Line'} copied ${opts.flat ? 'without bullets' : 'as Markdown'}`, ttl: 1500 });
}

export function OutlinerFooter({ instanceKey }: { instanceKey: string }) {
  return <div style={{ minHeight: 60, cursor: 'text' }} onClick={() => !app.readOnly.get() && insertAfterRoot(instanceKey)} />;
}
