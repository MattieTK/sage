// Outliner commands: structural editing over the visible rows of an outliner instance.
import type { Block, BlockType } from '../../../shared/types';
import { parseInline } from '../../../shared/inline';
import { pairedHeadings } from '../../../shared/structure';
import { app } from '../../client/app';
import { instructionNodes, isPrivateOutline } from '../../client/private-outline';
import { attach } from '../../client/uploads';
import { copiedTable, textTable, TABLE_LANGS } from '../../../shared/rich';
import { treeToMarkdown, parseMarkdown, type TreeBlock, type MdNode } from '../../../shared/markdown';
import { todayIso } from '../../../shared/dates';
import { copyText } from '../actions';
import { visibleText } from './lexical/bridge';
import { widgetMacro } from './tokens';
import { uid } from '../../../shared/hlc';
import type { Store } from '../../../shared/store';

export interface Row {
  block: Block;
  depth: number;
}

export interface OutlinerHandle {
  pageId: string;
  rootId: string | null;
  includeRoot: boolean;
  /** False for read-only outlines and query results, where adjacent rows need not be neighbours. */
  canGroup?: boolean;
  /** Adjacent rows can merge in a private outline, even though shared grouping actions are unavailable. */
  canMerge?: boolean;
  /** Lines picked out by a query: one added after them isn't in the list, so it couldn't be seen or typed in. */
  filtered?: boolean;
  rows(): Row[];
}

export const outliners = new Map<string, OutlinerHandle>();

export function rowsOf(key: string): Row[] {
  return outliners.get(key)?.rows() ?? [];
}

function indexOf(key: string, id: string) {
  return rowsOf(key).findIndex((r) => r.block.id === id);
}

/** Edit a block with the caret at `caret`, or with `caret`…`focus` selected (visible characters; -1 = end). */
export function focusBlock(key: string, id: string, caret = -1, focus?: number, goal?: { x: number; up: boolean }) {
  app.edit(key, id, caret, focus, goal);
}

/** The mouse press on a line's text in progress, if any (a line being read or the one being edited). Dragging
    it onto another line turns it into a block selection, upwards or downwards (`rows`); releasing it on the
    line it began on is a click, or a text selection there. One press at a time, so a line never mistakes a
    release for its own click because of a press that began somewhere else. */
export const press: { current: { key: string; id: string; x: number; y: number; rows: boolean } | null } = { current: null };

export function startPress(key: string, id: string, e: { clientX: number; clientY: number }) {
  press.current = { key, id, x: e.clientX, y: e.clientY, rows: false };
}

/** the parent an outliner instance inserts top-level blocks under */
function rootParent(key: string) {
  const h = outliners.get(key);
  return h?.rootId ?? null;
}

const continues = (b: Block): { type: BlockType; status?: 'todo' } => {
  if (b.type === 'task') return { type: 'task', status: 'todo' };
  if (b.type === 'numbered') return { type: 'numbered' };
  return { type: 'text' };
};

function inColumns(b: Block, store: typeof app.store) {
  if (!b.columns || b.parentId) return false;
  const roots = store.childrenOf(b.pageId, null);
  const i = roots.findIndex(row => row.id === b.id);
  return pairedHeadings(roots[i - 1], b) || pairedHeadings(b, roots[i + 1]);
}

/** Insert a divider and somewhere to type after it in a single undo step. A slash
 * command can be used on a populated line, which must keep its text and children. */
export function insertDivider(key: string, b: Block, caret: number, shortcut = false) {
  const ws = app.editorWorkspace(key);
  const root = outliners.get(key)?.rootId === b.id;
  const reuse = !root && !ws.store.hasChildren(b.id) && (shortcut || (b.type === 'text' && !b.text.trim()));
  if (outliners.get(key)?.filtered || (shortcut && !reuse)) return false;
  app.recordEdit({ key, blockId: b.id, caret }, () => {
    const pos = { pageId: b.pageId, parentId: root ? b.id : b.parentId };
    let divider = b;
    if (reuse) ws.updateBlock(b.id, { type: 'divider', text: '' });
    else {
      if (root && b.collapsed) ws.updateBlock(b.id, { collapsed: null });
      divider = ws.createBlock({ ...pos, after: root ? null : b.id }, { type: 'divider' });
    }
    focusBlock(key, ws.createBlock({ ...pos, after: divider.id }).id, 0);
  });
  return true;
}

/** Enter: split the block into `before` and `after` (markdown) at the caret */
export function splitBlock(key: string, b: Block, before: string, after: string, replacing = false) {
  const ws = app.editorWorkspace(key);
  const text = before + after;
  const h = outliners.get(key);
  const isRoot = h?.includeRoot && h.rootId === b.id;
  // The text is already saved. Splitting would put the rest on a line this list doesn't show, and the caret with it.
  if (h?.filtered) return app.stopEditing();
  // Enter at the end of a column title writes inside it, including the
  // first line of a fresh pair. A task list always starts with a task.
  if (b.type === 'heading' && !after && (b.taskProgress || b.illustration || inColumns(b, ws.store))) {
    ws.transact(() => {
      if (before !== b.text || b.collapsed) ws.updateBlock(b.id, { text: before, collapsed: null });
      const child = ws.createBlock({ pageId: b.pageId, parentId: b.id, after: null }, { type: b.taskProgress ? 'task' : 'text' });
      focusBlock(key, child.id, 0);
    }, 'start section');
    return;
  }
  // empty block: un-type, outdent, or just add a sibling
  if (!replacing && !text && !isRoot) {
    if (b.type === 'task' || b.type === 'heading' || b.type === 'quote' || b.type === 'numbered' || b.type === 'callout') {
      ws.updateBlock(b.id, { type: 'text', status: null, level: null });
      focusBlock(key, b.id, 0);
      return;
    }
    if (b.parentId && b.parentId !== rootParent(key)) {
      ws.outdent(b.id);
      focusBlock(key, b.id, 0);
      return;
    }
  }
  if (!replacing && !before && text && !isRoot) {
    ws.createBlock({ pageId: b.pageId, parentId: b.parentId, before: b.id }, { ...continues(b), text: '' });
    focusBlock(key, b.id, 0);
    return;
  }
  ws.transact(() => {
    if (before !== (b.text ?? '')) ws.updateBlock(b.id, { text: before });
    const kids = ws.store.childrenOf(b.pageId, b.id);
    let nb: Block;
    if (isRoot || (kids.length && !b.collapsed)) nb = ws.createBlock({ pageId: b.pageId, parentId: b.id, after: null }, { ...continues(b), text: after });
    else nb = ws.createBlock({ pageId: b.pageId, parentId: b.parentId, after: b.id }, { ...continues(b), text: after });
    focusBlock(key, nb.id, 0);
  }, 'split');
}

/** A caption or title is only part of the block. A text merge would discard its file or HTML. */
export function hasFileOrHtml(b: Block) {
  return b.type === 'file' || b.type === 'image' || b.type === 'artifact';
}

/** A table's text is its cells: words joined to it would break it. */
const isTable = (b: Block) => b.type === 'text' && !!textTable(b.text);

/** Undo the balanced marks Enter put on both halves of a run. For instance, simply
 * concatenating *ab* and *cd* would display ab**cd. Leave literal punctuation alone. */
export function joinText(left: string, right: string) {
  const joined = left + right;
  if (!left || !right || left.at(-1) !== right[0] || !'*_~=`'.includes(right[0])) return joined;
  let a = parseInline(left).at(-1);
  let b = parseInline(right).at(0);
  // Peel matching pairs from the outside in, including nested runs such as ***both***.
  let width = 0;
  while (a && b && a.t === b.t && left.at(-width - 1) === right[width]) {
    if (a.t === 'code') {
      width++;
      break;
    }
    if (!('c' in a && 'c' in b)) break;
    width += a.t === 'italic' ? 1 : 2;
    a = a.c.at(-1);
    b = b.c.at(0);
  }
  return width ? left.slice(0, -width) + right.slice(width) : joined;
}

/** Remove just this row. By default its children take its place, in order. */
function removeRow(ws: typeof app.ws, b: Block, parentId = b.parentId, after: string | null = b.id) {
  for (const child of ws.store.childrenOf(b.pageId, b.id)) {
    ws.moveBlock(child.id, { pageId: b.pageId, parentId, after });
    after = child.id;
  }
  ws.deleteBlock(b.id);
}

/** Backspace at the start of a block */
export function mergeBackward(key: string, b: Block) {
  const ws = app.editorWorkspace(key);
  if (hasFileOrHtml(b)) return;
  if (b.type !== 'text' && b.type !== 'divider') {
    ws.updateBlock(b.id, { type: 'text', status: null, level: null, lang: null });
    focusBlock(key, b.id, 0);
    return;
  }
  const rows = rowsOf(key);
  const i = rows.findIndex((r) => r.block.id === b.id);
  const h = outliners.get(key);
  if (i < 0 || h?.canMerge === false || (h?.includeRoot && h.rootId === b.id)) return;
  const prev = rows[i - 1]?.block;
  if (!prev) {
    // first block: delete if empty and something follows
    if (!b.text && !ws.store.hasChildren(b.id) && rows.length > 1) {
      ws.deleteBlock(b.id);
      focusBlock(key, rows[1].block.id, 0);
    }
    return;
  }
  if (prev.type === 'divider') {
    if (h?.includeRoot && h.rootId === prev.id) return;
    ws.transact(() => removeRow(ws, prev));
    focusBlock(key, b.id, 0);
    return;
  }
  if (prev.type === 'code' || hasFileOrHtml(prev) || isTable(prev)) {
    if (!b.text && !ws.store.hasChildren(b.id)) {
      ws.deleteBlock(b.id);
      focusBlock(key, prev.id, -1);
    } else focusBlock(key, prev.id, -1);
    return;
  }
  const caret = visibleText(prev.text ?? '').length;
  ws.transact(() => {
    if (prev.id === b.parentId) removeRow(ws, b);
    else removeRow(ws, b, prev.id, ws.store.childrenOf(prev.pageId, prev.id).at(-1)?.id ?? null);
    if (b.text) ws.updateBlock(prev.id, { text: joinText(prev.text, b.text) });
  }, 'merge');
  focusBlock(key, prev.id, caret);
}

/** Delete at the end of a block: pull the next visible block in */
export function mergeForward(key: string, b: Block) {
  const ws = app.editorWorkspace(key);
  const rows = rowsOf(key);
  const i = rows.findIndex((r) => r.block.id === b.id);
  const h = outliners.get(key);
  if (i < 0 || !rows[i + 1] || h?.canMerge === false) return;
  // The editor hands over its block as of its last render, and rows can be a render behind too: typing into
  // a divider has already made it a text line in the store. Decide on what the store holds now.
  const cur = ws.store.block(b.id) ?? b;
  const next = ws.store.block(rows[i + 1].block.id) ?? rows[i + 1].block;
  // An empty divider holds nothing to merge: remove just it, its children taking its place.
  const bare = (x: Block) => x.type === 'divider' && !visibleText(x.text ?? '');
  if (bare(cur)) {
    if (h?.includeRoot && h.rootId === cur.id) {
      ws.updateBlock(cur.id, { type: 'text' });
      focusBlock(key, cur.id, 0);
      return;
    }
    ws.transact(() => removeRow(ws, cur), 'merge');
    focusBlock(key, next.id, 0);
    return;
  }
  if (bare(next)) {
    ws.transact(() => removeRow(ws, next), 'merge');
    focusBlock(key, cur.id, visibleText(cur.text ?? '').length);
    return;
  }
  if (cur.type === 'code' || next.type === 'code' || hasFileOrHtml(next) || hasFileOrHtml(cur) || isTable(next) || isTable(cur)) return;
  const caret = visibleText(cur.text ?? '').length;
  ws.transact(() => {
    // a divider never shows text, so a line merged into one must stop being a divider
    ws.updateBlock(cur.id, { text: joinText(cur.text, next.text), ...(cur.type === 'divider' ? { type: 'text' as const } : {}) });
    removeRow(ws, next);
  }, 'merge');
  focusBlock(key, cur.id, caret);
}

export function focusSibling(key: string, b: Block, dir: -1 | 1, caret: number | 'start' | 'end' = 'end', defer = false, goalX?: number) {
  const rows = rowsOf(key);
  const i = rows.findIndex((r) => r.block.id === b.id);
  const t = rows[i + dir]?.block;
  if (!t) return false;
  const run = (fn: () => void) => (defer ? queueMicrotask(fn) : fn());
  if ((!isPrivateOutline(key) && widgetMacro(t.text)) || t.type === 'divider' || t.type === 'image') {
    run(() => app.select(key, [t.id]));
    return true;
  }
  const vt = visibleText(t.text ?? '', t.type === 'code');
  const lines = vt.split('\n');
  let c: number;
  if (caret === 'start') c = 0;
  else if (caret === 'end') c = -1;
  else if (dir < 0) {
    // keep the column on the target's last line
    const last = lines[lines.length - 1];
    c = vt.length - last.length + Math.min(caret, last.length);
  } else c = Math.min(caret, lines[0].length);
  run(() => focusBlock(key, t.id, c, undefined, goalX === undefined ? undefined : { x: goalX, up: dir < 0 }));
  return true;
}

export function indent(key: string, b: Block, caret: number) {
  app.editorWorkspace(key).indent(b.id);
  focusBlock(key, b.id, caret);
}

export function outdent(key: string, b: Block, caret: number) {
  if (b.parentId && b.parentId === rootParent(key)) return;
  app.editorWorkspace(key).outdent(b.id);
  focusBlock(key, b.id, caret);
}

export function moveBlock(key: string, b: Block, dir: -1 | 1, caret?: number) {
  const h = outliners.get(key);
  if (h?.includeRoot && h.rootId === b.id) return;
  // don't hop out of a zoomed root
  if (b.parentId === rootParent(key) && rootParent(key)) {
    const sibs = app.editorWorkspace(key).store.childrenOf(b.pageId, b.parentId);
    const i = sibs.findIndex((s) => s.id === b.id);
    if ((dir < 0 && i === 0) || (dir > 0 && i === sibs.length - 1)) return;
  }
  app.editorWorkspace(key).shift(b.id, dir);
  if (caret !== undefined) focusBlock(key, b.id, caret);
}

export function toggleCollapse(b: Block, value?: boolean, ws = app.ws) {
  if (!ws.store.hasChildren(b.id)) return;
  ws.updateBlock(b.id, { collapsed: (value ?? !b.collapsed) || null }, 'fold');
}

export function cycleTask(b: Block, ws = app.ws) {
  if (b.type !== 'task') ws.setTaskStatus(b.id, 'todo');
  else if (b.status !== 'done') ws.setTaskStatus(b.id, 'done');
  else ws.setTaskStatus(b.id, null);
}

export function scheduleToday(b: Block) {
  if (b.type !== 'task') app.ws.setTaskStatus(b.id, 'todo');
  const j = app.ws.journal(todayIso(), app.me.id);
  const on = !(b.scheduled ?? []).includes(j.id);
  app.ws.schedule(b.id, todayIso(), app.me.id, on);
  app.toast({ title: on ? 'Scheduled for today' : 'Removed from today', ttl: 2000 });
}

// ---------------- block selection ----------------

export function selectRange(key: string, fromId: string, toId: string) {
  const rows = rowsOf(key);
  const a = rows.findIndex((r) => r.block.id === fromId);
  const z = rows.findIndex((r) => r.block.id === toId);
  if (a < 0 || z < 0) return;
  const [lo, hi] = a < z ? [a, z] : [z, a];
  app.ui.update({ selection: { key, ids: rows.slice(lo, hi + 1).map((r) => r.block.id), anchor: fromId }, editing: null });
}

/** top-level selected blocks (descendants of a selected block are implied) */
export function selectedRoots(ids: string[], store = app.store): Block[] {
  const set = new Set(ids);
  return ids
    .map((id) => store.block(id))
    .filter((b): b is Block => !!b && !store.ancestors(b.id).some((a) => set.has(a.id)));
}

/** The lines a status key acts on: every selected task, however deep, and nothing else selected with them (a
    heading isn't a task because its tasks are). With no task selected, the top lines become tasks. */
function statusTargets(ids: string[], roots: Block[], store: Store): Block[] {
  const tasks = ids.map((id) => store.block(id)).filter((b): b is Block => b?.type === 'task');
  return tasks.length ? tasks : roots;
}

export function blocksToMarkdown(blocks: Block[], opts: { flat?: boolean } = {}, store = app.store): string {
  const tree = (b: Block): TreeBlock => ({ id: b.id, type: b.type, text: b.text, status: b.status, level: b.level, url: b.url, lang: b.lang, html: b.html, children: store.childrenOf(b.pageId, b.id).map(tree) });
  return treeToMarkdown(blocks.map(tree), { flat: opts.flat }).trimEnd();
}

/** The lines a line's menu acts on: the whole selection when the line is part of it (a right-click on any
    selected line), otherwise the line alone. Top-level lines only, in outline order; children come along. */
export function menuTargets(b: Block, key: string): Block[] {
  const sel = app.ui.get().selection;
  if (!sel || sel.key !== key || !sel.ids.includes(b.id)) return [b];
  const at = new Map(rowsOf(key).map((r, i) => [r.block.id, i]));
  return selectedRoots(sel.ids, app.editorWorkspace(key).store).sort((x, y) => (at.get(x.id) ?? 0) - (at.get(y.id) ?? 0));
}

// A group is one contiguous run of siblings. Never pull lines out of another
// branch or move a hidden sibling when acting on a selection in a filtered view.
function groupable(key: string, lines: Block[]) {
  const outline = outliners.get(key);
  const first = lines[0];
  if (!first || !outline?.canGroup || outline.rootId === first.id || app.readOnly.get()) return false;
  const siblings = app.store.childrenOf(first.pageId, first.parentId);
  const start = siblings.findIndex((b) => b.id === first.id);
  return start >= 0 && lines.every((line, i) => siblings[start + i]?.id === line.id);
}

// Both styles decorate a normal heading. When wrapping lines we move their
// entire branches as a single undo step, without rewriting any of their text.
function sectionAction(key: string, lines: Block[], illustrated: boolean) {
  if (!groupable(key, lines)) return;
  const first = lines[0];
  const heading = lines.length === 1 && first.type === 'heading';
  if (heading && !illustrated && first.taskProgress) return;
  const remove = heading && illustrated && !!first.illustration;
  const style: Partial<Block> = illustrated ? { illustration: remove ? null : 'auto' } : { taskProgress: 'top' };
  const label = illustrated
    ? remove ? 'Remove illustration' : heading ? 'Add illustration' : 'Group into illustrated section'
    : heading ? 'Show task progress' : 'Group into task list';
  return {
    id: illustrated ? 'section' : 'task-list', icon: illustrated ? 'ti-photo' : 'ti-list-check', label,
    run: () => {
      if (!groupable(key, lines)) return;
      if (heading) {
        if (app.store.block(first.id)?.type === 'heading') app.ws.updateBlock(first.id, style, label);
        return;
      }
      const { pageId, parentId } = first;
      const title = illustrated ? 'Section' : 'Task list';
      const section = app.ws.transact(() => {
        const block = app.ws.createBlock({ pageId, parentId, before: first.id }, { type: 'heading', level: illustrated ? 2 : 3, text: title, ...style });
        for (const line of lines) app.ws.moveBlock(line.id, { pageId, parentId: block.id });
        return block;
      });
      focusBlock(key, section.id, 0, title.length);
    },
  };
}

export const taskListAction = (key: string, lines: Block[]) => sectionAction(key, lines, false);
export const illustrationAction = (key: string, lines: Block[]) => sectionAction(key, lines, true);

export function startSection(key: string, id: string) {
  const b = app.store.block(id);
  if (!b || !groupable(key, [b])) return;
  if (b.type !== 'text' || b.text.trim()) {
    illustrationAction(key, [b])?.run();
    return;
  }
  const text = 'Section';
  app.ws.updateBlock(id, { type: 'heading', level: 2, text, illustration: 'auto' }, 'start section');
  focusBlock(key, id, 0, text.length);
}

// store.page() hides trashed pages, so ask the trash itself: a page is in it alone or with its collection
const inTrash = (store: Store, pageId: string) => !!store.trashOf(store.pages.get(pageId));

export function handleSelectionKey(e: KeyboardEvent): boolean {
  const sel = app.ui.get().selection;
  if (!sel) return false;
  const { key, ids } = sel;
  const rows = rowsOf(key);
  const ws = app.editorWorkspace(key);
  const isMod = e.metaKey || e.ctrlKey;
  const first = rows.findIndex((r) => r.block.id === ids[0]);
  const last = rows.findIndex((r) => r.block.id === ids[ids.length - 1]);
  const roots = selectedRoots(ids, ws.store);
  const readOnly = app.readOnly.get() || roots.some((b) => inTrash(ws.store, b.pageId));
  switch (e.key) {
    case 'Escape': {
      // Escape after a select-all goes back to what was there before it, as it cancels a text selection
      const prior = sel.prior;
      if (prior && 'blockId' in prior) app.edit(key, prior.blockId, 0, prior.length);
      else app.ui.update({ selection: prior ? { key, ...prior } : null });
      return true;
    }
    case 'ArrowUp':
    case 'ArrowDown': {
      const dir = e.key === 'ArrowUp' ? -1 : 1;
      if (isMod && e.shiftKey) {
        if (readOnly) return true;
        ws.transact(() => {
          const list = dir < 0 ? roots : [...roots].reverse();
          for (const b of list) ws.shift(b.id, dir);
        }, 'move');
        return true;
      }
      if (e.altKey && e.shiftKey) {
        if (readOnly) return true;
        ws.transact(() => {
          const list = dir < 0 ? roots : [...roots].reverse();
          for (const b of list) ws.shift(b.id, dir);
        }, 'move');
        return true;
      }
      if (e.shiftKey) {
        const anchor = sel.anchor;
        const ai = rows.findIndex((r) => r.block.id === anchor);
        const moving = ai === first ? last : first;
        const ni = Math.max(0, Math.min(rows.length - 1, moving + dir));
        selectRange(key, anchor, rows[ni].block.id);
        return true;
      }
      const ni = dir < 0 ? Math.max(0, first - 1) : Math.min(rows.length - 1, last + 1);
      if (rows[ni]) app.select(key, [rows[ni].block.id]);
      return true;
    }
    case 'Enter': {
      if (readOnly) return true;
      if (isMod) {
        const lines = statusTargets(ids, roots, ws.store);
        const next = lines.some((b) => b.type !== 'task') ? 'todo' : lines.some((b) => b.status !== 'done') ? 'done' : null;
        ws.transact(() => lines.forEach((b) => ws.setTaskStatus(b.id, next)), 'status');
        return true;
      }
      const b = ws.store.block(ids[0]);
      // a table opens at its first cell
      if (b) focusBlock(key, b.id, isTable(b) || (b.type === 'code' && TABLE_LANGS.includes(b.lang?.toLowerCase() ?? '')) ? 0 : -1);
      return true;
    }
    case 'Tab': {
      if (readOnly) return true;
      // indent the selection as a unit: if its first block can't indent, nothing moves (structure is kept)
      if (!e.shiftKey) {
        const first = roots[0];
        const sibs = first ? ws.store.childrenOf(first.pageId, first.parentId) : [];
        if (!first || sibs.findIndex((x) => x.id === first.id) <= 0) return true;
      }
      ws.transact(() => {
        for (const b of e.shiftKey ? [...roots].reverse() : roots) e.shiftKey ? ws.outdent(b.id) : ws.indent(b.id);
      }, 'indent');
      return true;
    }
    case 'Backspace':
    case 'Delete': {
      if (readOnly) return true;
      const prev = rows[first - 1]?.block;
      ws.transact(() => roots.forEach((b) => ws.deleteBlock(b.id)), 'delete');
      app.ui.update({ selection: null });
      if (prev) app.select(key, [prev.id]);
      return true;
    }
  }
  if (isMod && (e.key === 'c' || e.key === 'x')) {
    if (e.key === 'x' && readOnly) return true;
    const md = blocksToMarkdown(roots, {}, ws.store);
    copyText(md);
    if (e.key === 'x') ws.transact(() => roots.forEach((b) => ws.deleteBlock(b.id)), 'cut');
    app.toast({ title: e.key === 'x' ? 'Cut' : 'Copied as Markdown', ttl: 1500 });
    if (e.key === 'x') app.ui.update({ selection: null });
    return true;
  }
  if (isMod && e.key === 'a') {
    if (ids.length < rows.length) app.ui.update({ selection: { key, ids: rows.map((r) => r.block.id), anchor: rows[0]?.block.id, prior: sel.prior ?? { ids, anchor: sel.anchor } } });
    return true;
  }
  // typing a character replaces the selected lines, as typing replaces selected text
  if (!isMod && e.key.length === 1 && !e.isComposing && !readOnly && roots.length) {
    typeOver(key, roots, e.key);
    return true;
  }
  if (isMod && e.key === 'l') {
    if (readOnly) return true;
    const lines = statusTargets(ids, roots, ws.store);
    const next = lines.every((b) => b.status === 'done') ? 'todo' : 'done';
    ws.transact(() => lines.forEach((b) => ws.setTaskStatus(b.id, next)), 'status');
    return true;
  }
  if (isMod && e.key === '.') {
    if (readOnly) return true;
    ws.transact(() => roots.forEach((b) => toggleCollapse(b, undefined, ws)), 'fold');
    return true;
  }
  return false;
}

/** the selected line nearest the top of the outline; what replaces a selection goes where it was */
function topmost(key: string, roots: Block[]): Block {
  const rows = rowsOf(key);
  const at = (b: Block) => rows.findIndex((r) => r.block.id === b.id);
  return roots.reduce((a, b) => (at(b) >= 0 && at(b) < at(a) ? b : a));
}

/** Selected lines (with their children) give way to one text line holding `text`, where the topmost of them
    was: same parent, so the same depth. It shares the undo step of the typing that follows (the editor's
    `edit:<id>`), so one undo brings the selected lines back. */
function typeOver(key: string, roots: Block[], text: string) {
  const ws = app.editorWorkspace(key);
  const top = topmost(key, roots);
  const id = uid();
  const line = ws.transact(() => {
    const nb = ws.createBlock({ pageId: top.pageId, parentId: top.parentId, before: top.id }, { id, text });
    roots.forEach((b) => ws.deleteBlock(b.id));
    return nb;
  }, 'edit:' + id);
  app.ui.update({ selection: null });
  focusBlock(key, line.id, text.length);
}

/**
 * Pasting over selected lines replaces them, as typing does. Pasted text becomes lines (a markdown outline
 * keeps its nesting) and pasted files become file or image lines, starting where the topmost selected line was,
 * at its depth. One step to undo; the caret ends after the last pasted line, as a paste in a line leaves it.
 */
export function pasteOverSelection(data: DataTransfer): boolean {
  const sel = app.ui.get().selection;
  if (!sel || app.readOnly.get()) return false;
  const ws = app.editorWorkspace(sel.key);
  const roots = selectedRoots(sel.ids, ws.store);
  if (!roots.length) return false;
  const files = [...data.files];
  const cells = copiedCells(data);
  if (files.length && !cells) {
    if (ws !== app.ws) return true;
    // the files replace the lines at once; they're selected afterwards, as there's no caret to leave behind
    let made: Block[] = [];
    attach(files, { kind: 'over', write: (nodes) => (made = replaceLines(sel.key, roots, nodes)) });
    if (made.length) app.select(sel.key, made.filter((b) => b.parentId === made[0].parentId).map((b) => b.id));
    return true;
  }
  const text = cells ?? data.getData('text/plain');
  const nodes = ws === app.ws ? parseMarkdown(text).nodes : instructionNodes(text);
  if (!nodes.length) return false;
  replaceWith(sel.key, roots, nodes);
  return true;
}

function replaceWith(key: string, roots: Block[], nodes: MdNode[]) {
  const parentId = topmost(key, roots).parentId;
  const ws = app.editorWorkspace(key);
  ws.transact(() => {
    const created = replaceLines(key, roots, nodes);
    app.ui.update({ selection: null });
    const tops = created.filter((b) => b.parentId === parentId);
    const last = tops[tops.length - 1];
    if (last) focusPasted(key, last, -1);
  }, 'paste');
}

/** Cells copied from a spreadsheet or a web page, as a markdown table. Asked before looking at the clipboard's files:
    Excel also puts a picture of the cells there. */
export const copiedCells = (data: DataTransfer): string | null => copiedTable(data.getData('text/plain'), data.getData('text/html'));

/** The caret after a paste goes in the last line pasted. A table is left drawn rather than opened as its text, so
    there it goes in the line below: an empty one that's there, or a new one. */
export function focusPasted(key: string, last: Block, caret: number) {
  const ws = app.editorWorkspace(key);
  const h = outliners.get(key);
  if (last.type !== 'text' || !textTable(last.text) || h?.filtered || (h?.includeRoot && h.rootId === last.id)) return focusBlock(key, last.id, caret);
  const kids = ws.store.childrenOf(last.pageId, last.id);
  const sibs = ws.store.childrenOf(last.pageId, last.parentId);
  const next = kids.length ? undefined : sibs[sibs.findIndex((x) => x.id === last.id) + 1];
  const line = next?.type === 'text' && !next.text ? next : ws.createBlock({ pageId: last.pageId, parentId: last.parentId, after: last.id });
  focusBlock(key, line.id, 0);
}

/** put lines where the selected ones were, in one step */
function replaceLines(key: string, roots: Block[], nodes: MdNode[]): Block[] {
  const ws = app.editorWorkspace(key);
  const top = topmost(key, roots);
  return ws.transact(() => {
    const sibs = ws.store.childrenOf(top.pageId, top.parentId);
    const i = sibs.findIndex((x) => x.id === top.id);
    const made = ws.insertNodes(top.pageId, nodes, { parentId: top.parentId, after: i > 0 ? sibs[i - 1].id : null });
    roots.forEach((b) => ws.deleteBlock(b.id));
    return made;
  }, 'paste');
}

export function insertAfterRoot(key: string): void {
  const h = outliners.get(key);
  const ws = app.editorWorkspace(key);
  if (!h || app.readOnly.get() || inTrash(ws.store, h.pageId)) return;
  const kids = ws.store.childrenOf(h.pageId, h.rootId);
  const last = kids[kids.length - 1];
  if (last && !last.text && last.type === 'text') {
    focusBlock(key, last.id, 0);
    return;
  }
  const nb = app.editorWorkspace(key).createBlock({ pageId: h.pageId, parentId: h.rootId });
  focusBlock(key, nb.id, 0);
}

export { indexOf };

/** set a block's date: replace `old` (a token like "@2026-10-28") or append; null removes it */
export function setBlockDate(blockId: string, old: string | null, next: { date: string; time?: string | null } | null) {
  const b = app.store.block(blockId);
  if (!b) return;
  const token = next ? `@${next.date}${next.time ? 'T' + next.time : ''}` : '';
  let text = b.text ?? '';
  if (old && text.includes(old)) {
    text = next ? text.replace(old, token) : text.replace(new RegExp(`\\s?${old.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), '');
  } else if (next) {
    // replace the first existing date, else append
    const m = /@\d{4}-\d{2}-\d{2}(?:T\d{1,2}:\d{2})?/.exec(text);
    text = m ? text.replace(m[0], token) : `${text.replace(/\s+$/, '')} ${token}`.trimStart();
  }
  app.ws.updateBlock(blockId, { text: text.replace(/ {2,}/g, ' ') }, 'date:' + blockId);
}

/** first date token in a block, if any */
export function firstDateToken(text: string): string | null {
  return /@\d{4}-\d{2}-\d{2}(?:T\d{1,2}:\d{2})?/.exec(text)?.[0] ?? null;
}
