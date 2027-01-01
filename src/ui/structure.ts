// Menu entries and commands for a page's structure: moving lines to another page or making a page of one,
// folding the whole outline to a level, the outline of headings, and moving or duplicating a page. The
// workspace side is shared/structure.ts; this is where the app asks for a page, says what happened and
// offers Undo.
import type { Block, Page } from '../../shared/types';
import { canNestUnder, duplicatePage, foldTo, moveToPage, turnIntoPage, cleanTitle, type FoldTarget } from '../../shared/structure';
import { app } from '../client/app';
import type { Command } from '../plugins/host';
import { openMenu, type MenuItem } from './Menu';
import { pickPage } from './PagePicker';
import { pageTitle, openLine } from './actions';
import { focusBlock, rowsOf, menuTargets } from './outliner/commands';
import { displayText, crumbLabel } from './outliner/tokens';
import { outlinerKey } from './outliner/zoom';
import { revealLine } from './outliner/reveal';
import { openOutline, shownOutline, OUTLINE_KEY } from './PageOutline';

const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;

// ---------------- lines ----------------

/** Entries for a line's menu (and so for the touch editing bar's More): Move to page…, Turn into page. */
export function lineStructureItems(b: Block, key: string): MenuItem[] {
  if (app.readOnly.get()) return [];
  const lines = menuTargets(b, key);
  const many = lines.length > 1;
  return [
    { id: 'movepage', label: many ? `Move ${lines.length} lines to page…` : 'Move to page…', icon: 'ti-file-arrow-right', run: () => void moveLines(lines.map((x) => x.id), key) },
    ...(many ? [] : [{ id: 'topage', label: 'Turn into page', icon: 'ti-file-symlink', run: () => turnLine(b, key) }]),
  ];
}

/** Ask for a page and move the lines there (each with its children), then say so with Undo and Open. */
export async function moveLines(ids: string[], key: string) {
  const roots = ids.map((id) => app.store.block(id)).filter((b): b is Block => !!b);
  if (!roots.length) return;
  const from = roots[0].pageId;
  const n = roots.length;
  const target = await pickPage({ placeholder: n === 1 ? 'Move this line to…' : `Move ${n} lines to…`, verb: 'move here', exclude: (p) => p.id === from });
  if (!target) return;
  // where the caret or the selection goes once the lines have left: the line above the first of them
  const rows = rowsOf(key);
  const gone = new Set(roots.map((b) => b.id));
  const first = rows.findIndex((r) => gone.has(r.block.id));
  const above = rows.slice(0, Math.max(0, first)).reverse().find((r) => !gone.has(r.block.id) && !app.store.ancestors(r.block.id).some((a) => gone.has(a.id)));
  const wasEditing = !!app.ui.get().editing;
  const { result: moved, change } = app.ws.record(() => moveToPage(app.ws, ids, target.id));
  if (!moved.length) return;
  if (above) wasEditing ? focusBlock(key, above.block.id, -1) : app.select(key, [above.block.id]);
  else app.ui.update({ editing: null, selection: null });
  const what = n === 1 ? `“${crumbLabel(moved[0].text, 40)}”` : plural(n, 'line');
  app.toast({
    title: `Moved ${what} to ${pageTitle(target)}`,
    kind: 'success',
    ttl: 8000,
    action: app.undoOnly(change),
    also: { label: 'Open', run: () => openLine(moved[0].id) },
  });
}

/** Make a sub-page of the line: its text the title, its children the body, a [[link]] left in its place. */
export function turnLine(b: Block, key: string) {
  const title = cleanTitle(displayText(b.text));
  if (!title) {
    app.toast({ title: 'Write the page’s title in the line first', ttl: 3000 });
    return;
  }
  const { result: p, change } = app.ws.record(() => turnIntoPage(app.ws, b.id, { title }));
  if (!p) return;
  if (app.ui.get().editing?.blockId === b.id) focusBlock(key, b.id, -1);
  app.toast({
    title: `Made the page “${pageTitle(p)}”`,
    message: p.title !== title ? 'Another page has that title, so this one is numbered.' : undefined,
    kind: 'success',
    ttl: 8000,
    action: app.undoOnly(change),
    also: { label: 'Open', run: () => app.openPage(p.id) },
  });
}

// ---------------- folds ----------------

const FOLDS: { target: FoldTarget; label: string; icon: string }[] = [
  { target: 'all', label: 'Collapse all', icon: 'ti-fold' },
  { target: 'none', label: 'Expand all', icon: 'ti-fold-down' },
  { target: 1, label: 'Fold to level 1', icon: 'ti-square-number-1' },
  { target: 2, label: 'Fold to level 2', icon: 'ti-square-number-2' },
  { target: 3, label: 'Fold to level 3', icon: 'ti-square-number-3' },
];

function fold(pageId: string, rootId: string | null, target: FoldTarget) {
  if (!foldTo(app.ws, pageId, rootId, target)) return;
  // the line being edited may have folded away: close it rather than leave the caret in a hidden line
  const ed = app.ui.get().editing;
  const anc = ed ? app.store.ancestors(ed.blockId) : [];
  const under = rootId ? anc.slice(anc.findIndex((a) => a.id === rootId) + 1) : anc;
  if (ed && under.some((a) => a.collapsed)) app.stopEditing();
}

// ---------------- pages ----------------

/** Entries for a page's menu: Outline, Fold…, and for a page that isn't a journal day, Move under page…,
    Move to top level and Duplicate. */
export function pageStructureItems(page: Page): MenuItem[] {
  const readOnly = app.readOnly.get();
  const items: MenuItem[] = [];
  // the outline and folds are for the page in front of you (the sidebar's menu is for any page)
  const shown = shownOutline();
  if (shown?.pageId === page.id && !shown.rootId) {
    items.push({ id: 'outline', label: 'Outline', icon: 'ti-list-search', kbd: OUTLINE_KEY, run: () => openOutline() });
    if (!readOnly)
      items.push({
        id: 'fold',
        label: 'Fold…',
        icon: 'ti-fold',
        run: () => {
          // the second menu opens where the page menu was, under the panel's ⋯ button, once the press that
          // picked this is over: the page menu closes on that press, and would take the new one with it
          const btn = document.querySelectorAll('.panel')[app.ui.get().active]?.querySelector('.title-menu');
          const at = btn?.getBoundingClientRect() ?? new DOMRect(300, 160, 0, 0);
          setTimeout(() => openMenu(at, FOLDS.map((f) => ({ id: 'fold:' + f.target, label: f.label, icon: f.icon, run: () => fold(page.id, null, f.target) }))), 0);
        },
      });
  }
  if (readOnly || page.journalDate) return items;
  const hasSubs = app.store.livePages().some((p) => p.parentId === page.id);
  items.push({ id: 'under', label: 'Move under page…', icon: 'ti-corner-down-right', run: () => void moveUnder(page) });
  if (page.parentId) items.push({ id: 'top', label: 'Move to top level', icon: 'ti-arrow-bar-to-left', run: () => setParent(page, null) });
  items.push({ id: 'dup', label: 'Duplicate', icon: 'ti-copy', run: () => duplicate(page, false) });
  if (hasSubs) items.push({ id: 'dupall', label: 'Duplicate with sub-pages', icon: 'ti-copy-plus', run: () => duplicate(page, true) });
  return items;
}

async function moveUnder(page: Page) {
  const parent = await pickPage({
    placeholder: `Move “${pageTitle(page)}” under…`,
    verb: 'move under',
    // not under itself, a page it's already under, one of its own sub-pages, or a journal day
    exclude: (p) => p.id === page.parentId || !!p.journalDate || !canNestUnder(app.store, page.id, p.id),
  });
  if (parent) setParent(page, parent);
}

function setParent(page: Page, parent: Page | null) {
  const { change } = app.ws.record(() => app.ws.updatePage(page.id, { parentId: parent?.id ?? null }));
  app.toast({ title: parent ? `Moved under ${pageTitle(parent)}` : 'Moved to the top level', kind: 'success', ttl: 6000, action: app.undoOnly(change) });
}

function duplicate(page: Page, subPages: boolean) {
  const { result: copy, change } = app.ws.record(() => duplicatePage(app.ws, page.id, { subPages }));
  app.openPage(copy.id);
  // the copy is gone: leave it if it's still open
  const leave = () => {
    const r = app.activePanel.route;
    if (r.kind === 'page' && r.pageId === copy.id) app.back();
  };
  app.toast({ title: `Duplicated as “${pageTitle(copy)}”`, kind: 'success', ttl: 6000, action: app.undoOnly(change, leave) });
}

/** Palette commands for the page (or zoomed-in line) the active panel shows. */
export function structureCommands(): Command[] {
  const at = shownOutline();
  if (!at) return [];
  const page = app.store.page(at.pageId);
  const cmds: Command[] = [{ id: 'page:outline', label: 'Outline: jump to a heading', icon: 'ti-list-search', shortcut: OUTLINE_KEY, owner: 'core', group: 'Page', run: () => openOutline() }];
  if (!app.readOnly.get()) for (const f of FOLDS) cmds.push({ id: 'page:fold:' + f.target, label: f.label, icon: f.icon, owner: 'core', group: 'Page', run: () => fold(at.pageId, at.rootId, f.target) });
  if (page && !page.journalDate && !app.readOnly.get() && !at.rootId) {
    cmds.push(
      { id: 'page:under', label: 'Move page under page…', icon: 'ti-corner-down-right', owner: 'core', group: 'Page', run: () => void moveUnder(page) },
      { id: 'page:dup', label: 'Duplicate page', icon: 'ti-copy', owner: 'core', group: 'Page', run: () => duplicate(page, false) },
    );
  }
  return cmds;
}

