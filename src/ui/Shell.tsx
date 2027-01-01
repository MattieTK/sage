import { HostedTerms } from './HostedTerms';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useFileDropGuard } from './Uploads';
import { useHotkey } from '@tanstack/react-hotkeys';
import { app, type Route } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { pluginHost, workspaceCss, type Command } from '../plugins/host';
import { parseDate, todayIso, formatDate, addDays, iso, today } from '../../shared/dates';
import { askAboutSelection } from './askSelection';
import { Sidebar } from './Sidebar';
import { Panels, warmViews } from './Panel';
import { usePlantActivity } from './plant/activity';
import { blockMenu } from './outliner/Outliner';
import { tableControl } from './outliner/tableControl';
import { ContextMenuHost, MenuList, menuState, openMenu, selectable, type MenuItem } from './Menu';
import { columnAction } from './outliner/columns';
import { handleSelectionKey, pasteOverSelection, taskListAction, illustrationAction, menuTargets } from './outliner/commands';
import { CollectionSettings } from './CollectionSettings';
import { openHistory } from './PageHistory';
import { cx, initials, isMac, MOD, composing } from './util';
import { matchScore, nameMatch, nameQuery, pickBoost, dayCompletions, dayKey, DAY_WORDS, TIER } from '../../shared/jump';
import { Hit, pageEntries } from './nameMatch';
import { pageTitle, pageIcon, newPage, openJournal, exportPageMarkdown, togglePin } from './actions';
import { DialogHost } from './Dialogs';
import { PagePickerHost } from './PagePicker';
import { OutlineHost } from './PageOutline';
import { CommentsHost } from './comments/Comments';
import { TableFilterHost } from './outliner/TableFilter';
import { structureCommands } from './structure';
import { DatePickerHost } from './DatePicker';
import { CardPropEditorHost } from './views/CardProps';
import { LinkEditorHost } from './LinkEditor';
import { LinkPreviewHost } from './LinkPreview';
import { useMedia, NARROW } from '../client/media';
import { activeEditor, typeaheadVisible } from './outliner/active';
import { Boundary, lazyWithRetry } from './Boundary';
import { SyncDetails, summary } from './SyncDetails';
import { useOnline } from '../client/network';
import { createAgent } from '../../shared/agents';
import { keepFirstLine } from '../../shared/capture';
import { archiveCommand } from './archive';
import type { Page } from '../../shared/types';
import { isListed } from '../../shared/archive';
import { moveToTrash } from './trash';
import { PresentHost, presentCommands, warmPresenter } from './present/Host';
import { PluginSurfaces } from '../plugins/Surfaces';
import { QuickCaptureHost, openQuickCapture } from './QuickCapture';
import { AppBar } from '../app/AppBar';
import { AppGate } from '../app/AppGate';
import { inApp } from '../app/bridge';

// ---------------- core commands ----------------

function coreCommands(): Command[] {
  const nav = (label: string, icon: string, route: Route, shortcut?: string): Command => ({ id: 'nav:' + label, label, icon, shortcut, owner: 'core', group: 'Go to', run: () => app.navigate(route) });
  const cur = () => app.activePanel.route;
  const curPage = () => {
    const r = cur();
    if (r.kind === 'page') return r.pageId;
    if (r.kind === 'journal') return app.store.journalPage(r.date ?? todayIso(), app.me.id)?.id;
    return undefined;
  };
  const cmds: Command[] = [
    nav('Today’s journal', 'ti-calendar-event', { kind: 'journal' }, `${MOD}J`),
    nav('Search', 'ti-search', { kind: 'search' }, `${MOD}⇧F`),
    nav('Tasks', 'ti-checkbox', { kind: 'tasks' }),
    nav('Graph view', 'ti-chart-dots-3', { kind: 'graph' }),
    nav('Files', 'ti-files', { kind: 'files' }),
    nav('Trash', 'ti-trash', { kind: 'trash' }),
    nav('Settings', 'ti-settings', { kind: 'settings' }),
    nav('Connect an agent (MCP)', 'ti-plug-connected', { kind: 'settings', tab: 'agents' }),
    nav('Plugins', 'ti-puzzle', { kind: 'settings', tab: 'plugins' }),
    nav('Keyboard shortcuts', 'ti-keyboard', { kind: 'settings', tab: 'shortcuts' }),
    { id: 'new', label: 'New page', icon: 'ti-file-plus', shortcut: isMac ? '⌃N' : 'Alt+N', owner: 'core', group: 'Create', run: () => newPage() },
    { id: 'capture', label: 'Quick capture', icon: 'ti-bolt', owner: 'core', group: 'Create', run: () => openQuickCapture({}) },
    { id: 'newagent', label: 'New background agent', icon: 'ti-robot', owner: 'core', group: 'Create', run: () => app.openPage(createAgent(app.ws).id) },
    { id: 'newin', label: 'New page in…', icon: 'ti-folder-plus', owner: 'core', group: 'Create', run: () => app.ui.update({ palette: { mode: 'new' } }) },
    { id: 'ai', label: 'Ask the agent', icon: 'ti-sparkles', shortcut: `${MOD}⇧A`, owner: 'core', group: 'Agent', run: () => askAboutSelection() },
    { id: 'split', label: 'Split panel', icon: 'ti-layout-columns', shortcut: `${MOD}⇧\\`, owner: 'core', group: 'Panels', run: () => app.splitPanel() },
    { id: 'close', label: 'Close panel', icon: 'ti-x', owner: 'core', group: 'Panels', run: () => app.closePanel(app.ui.get().active) },
    { id: 'focus', label: 'Toggle focus mode', icon: 'ti-maximize', shortcut: `${MOD}⇧↵`, owner: 'core', group: 'Panels', run: () => app.ui.update({ focusMode: !app.ui.get().focusMode }) },
    { id: 'sidebar', label: 'Toggle sidebar', icon: 'ti-layout-sidebar', shortcut: `${MOD}\\`, owner: 'core', group: 'Panels', run: () => app.toggleSidebar() },
    ...(app.syncClient ? [{ id: 'pause-sync', label: app.syncClient.isPaused ? 'Resume syncing' : 'Pause syncing (airplane mode)', icon: app.syncClient.isPaused ? 'ti-player-play' : 'ti-plane', owner: 'core', group: 'Sync', run: () => app.togglePauseSync() }] : []),
    { id: 'undo', label: 'Undo', icon: 'ti-arrow-back-up', shortcut: `${MOD}Z`, owner: 'core', group: 'Edit', run: () => app.undo() },
    { id: 'redo', label: 'Redo', icon: 'ti-arrow-forward-up', shortcut: `${MOD}⇧Z`, owner: 'core', group: 'Edit', run: () => app.redo() },
    ...['light', 'dark', 'paper', 'phosphor'].map((t) => ({ id: 'theme:' + t, label: `Theme: ${t[0].toUpperCase() + t.slice(1)}`, icon: 'ti-palette', owner: 'core', group: 'Appearance', run: () => app.setTheme(t) })),
    { id: 'export', label: 'Export workspace', icon: 'ti-download', owner: 'core', group: 'Data', run: () => import('./actions').then((m) => m.exportWorkspace()) },
  ];
  const selection = app.ui.get().selection;
  const first = selection && app.store.block(selection.ids[0]);
  if (selection && first) {
    const lines = menuTargets(first, selection.key);
    for (const action of [illustrationAction(selection.key, lines), taskListAction(selection.key, lines), columnAction(selection.key, lines)]) {
      if (action) cmds.unshift({ ...action, owner: 'core', group: 'Selection' });
    }
  }
  const pid = curPage();
  if (pid) {
    const p = app.store.page(pid);
    cmds.push(
      { id: 'pin', label: 'Pin / unpin this page', icon: 'ti-pin', owner: 'core', group: 'Page', run: () => togglePin(pid) },
      { id: 'doc', label: p?.docMode ? 'Switch page to outline mode' : 'Switch page to document mode', icon: 'ti-file-text', owner: 'core', group: 'Page', run: () => app.ws.updatePage(pid, { docMode: !p?.docMode }) },
      { id: 'md', label: 'Export page as Markdown', icon: 'ti-markdown', owner: 'core', group: 'Page', run: () => exportPageMarkdown(pid) },
      { id: 'move', label: 'Move page to collection…', icon: 'ti-folder-symlink', owner: 'core', group: 'Page', run: () => app.ui.update({ palette: { mode: 'move', payload: pid } }) },
      { id: 'hist', label: 'Page history', icon: 'ti-history', owner: 'core', group: 'Page', run: () => openHistory(pid) },
      { id: 'trash', label: 'Move page to trash', icon: 'ti-trash', owner: 'core', group: 'Page', run: () => void moveToTrash([pid], { leave: app.ui.get().active }) },
      ...archiveCommand(pid),
    );
  }
  cmds.push(...structureCommands(), ...presentCommands());
  for (const c of app.store.liveCollections()) cmds.push({ id: 'coll:' + c.id, label: `Open ${c.name}`, icon: c.icon ?? 'ti-folder', owner: 'core', group: 'Collections', run: () => app.navigate({ kind: 'collection', collectionId: c.id }) });
  return cmds;
}

// ---------------- palette ----------------

/**
 * What the jump palette offers for what's typed: days, pages, collections and people in one ranking. How well
 * a name answers the letters decides first (`matchScore`, in kinds that nothing else within a kind can reach
 * past); what was picked before for the same letters lifts an item up to one kind (`pickBoost`), and among
 * equals the pages opened or edited lately come first. A word like "to" is the start of today and tomorrow,
 * so their journal days are offered while it's typed.
 */
/** what having been opened (`recent`: 30 for the last page opened, down to 1) and edited lately adds to a page's rank */
const freshness = (recent: number, updatedAt: number) => 2 * recent + 2 * Math.max(0, Math.min(10, (updatedAt - Date.now() + 30 * 864e5) / (3 * 864e5)));
const FRESHEST = freshness(30, Infinity);

function jumpResults(t: string, close: () => void): MenuItem[] {
  const picks = app.palettePicks();
  const now = Date.now();
  // `base`: how well the name alone answers what's typed; `picked`: it was picked before for these letters
  const scored: { item: MenuItem; s: number; base: number; picked?: boolean }[] = [];
  const pick = (key: string | undefined, go: () => void) => () => (close(), key && app.rememberPick(t, key), go());

  // days: the date typed, and the day words it's the start of (or that were picked for it before)
  const shownDays = new Set<string>();
  const addDay = (date: string, s: number, key?: string) => {
    if (shownDays.has(date)) return;
    shownDays.add(date);
    const relative = key !== undefined;
    scored.push({
      s,
      base: s,
      picked: !!key && pickBoost(picks, t, key, now) > 0,
      item: { id: 'day:' + date, label: `Journal: ${formatDate(date, { weekday: true })}`, icon: 'ti-calendar', sub: relative ? formatDate(date, { relative: false, weekday: true }) : date, run: pick(key, () => openJournal(date)) },
    });
  };
  const offsetOf = (date: string) => DAY_WORDS.find((d) => iso(addDays(today(), d.offset)) === date)?.offset;
  const completing = new Set(dayCompletions(t).map((d) => d.word));
  const exact = parseDate(t);
  for (const d of DAY_WORDS) {
    const date = iso(addDays(today(), d.offset));
    const boost = pickBoost(picks, t, dayKey(d.offset), now);
    if (!completing.has(d.word) && !boost && exact?.from !== date) continue;
    // "tod" reads as today though it's only the word's start; a name that starts with it can't outrank the day.
    // Today's journal is the page in use: it ranks as one just opened and edited (it's opened with ⌘J, which
    // the recent pages don't count), so a page opened lately doesn't push it down for the same letters.
    addDay(date, Math.max(matchScore(t, d.word), exact?.from === date ? 5 * TIER + 100 : 0) + (d.offset === 0 ? FRESHEST : 0) + boost, dayKey(d.offset));
  }
  if (exact) {
    const off = offsetOf(exact.from);
    const key = off !== undefined ? dayKey(off) : undefined;
    addDay(exact.from, 6 * TIER + (key ? pickBoost(picks, t, key, now) : 0), key);
  }

  // pages, by their titles; a journal day already offered as a day isn't listed twice. Each row marks the
  // parts of its name that matched.
  const tq = nameQuery(t);
  const recentRank = new Map(app.recentPages().map((id, i) => [id, 30 - i]));
  const scorePages = (pool: { page: Page; title: string }[]) => {
    const out: typeof scored = [];
    for (const { page: p, title } of pool) {
      if (p.journalDate && shownDays.has(p.journalDate)) continue;
      const m = nameMatch(tq, title);
      if (!m) continue;
      let s = m.score;
      const base = s;
      // journal days come after other pages of the same kind of match: "nov" means a page more often than a date
      if (p.journalDate) s = Math.max(Math.floor(s / TIER) * TIER, s - 50);
      const off = p.journalDate ? offsetOf(p.journalDate) : undefined;
      const key = off !== undefined ? dayKey(off) : p.id;
      const lift = pickBoost(picks, t, key, now);
      s += freshness(recentRank.get(p.id) ?? 0, p.updatedAt) + lift;
      out.push({ s, base, picked: lift > 0, item: { id: p.id, label: <Hit text={title} match={m} />, icon: pageIcon(p), sub: app.store.collection(p.collectionId)?.name, dim: !!p.archivedAt, run: pick(key, () => app.openPage(p.id)) } });
    }
    return out;
  };
  // archived pages only when no other page matches, after everything else under their own header (shared/archive.ts)
  const entries = pageEntries();
  const hits = scorePages(entries.filter((e) => !e.page.archivedAt));
  const archived = hits.length ? [] : scorePages(entries.filter((e) => e.page.archivedAt));
  scored.push(...hits);
  for (const c of app.store.liveCollections()) {
    const m = nameMatch(tq, c.name);
    const lift = m ? pickBoost(picks, t, 'c' + c.id, now) : 0;
    if (m) scored.push({ s: m.score + lift, base: m.score, picked: lift > 0, item: { id: 'c' + c.id, label: <Hit text={c.name} match={m} />, icon: c.icon ?? 'ti-folder', sub: 'Collection', run: pick('c' + c.id, () => app.navigate({ kind: 'collection', collectionId: c.id })) } });
  }
  for (const mb of app.members()) {
    const m = mb.isAgent ? null : nameMatch(tq, mb.name);
    const lift = m ? pickBoost(picks, t, 'm' + mb.id, now) : 0;
    if (m) scored.push({ s: m.score + lift, base: m.score, picked: lift > 0, item: { id: 'm' + mb.id, label: <Hit text={mb.name} match={m} />, icon: 'ti-user', sub: 'Person', run: pick('m' + mb.id, () => app.navigate({ kind: 'search', q: '@' + mb.handle })) } });
  }
  // names that only match by their initials ("tdtw") are for when nothing holds the letters as typed; next
  // to names that do, they're noise, unless they were picked for these letters before
  const ranked = (xs: typeof scored) => {
    const holds = xs.some((x) => x.base >= 2 * TIER);
    return xs
      .filter((x) => !holds || x.base >= 2 * TIER || x.picked)
      .sort((a, b) => b.s - a.s)
      .slice(0, 40)
      .map((x) => x.item);
  };
  const shelved = ranked(archived);
  return [...ranked(scored), ...(shelved.length ? [{ id: 'h-archived', head: true, label: 'Archived' }, ...shelved] : [])];
}

function Palette({ demo }: { demo: boolean }) {
  const pal = useObservable(app.ui, (u) => u.palette);
  const narrow = useMedia(NARROW);
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  useEffect(() => {
    setQ(pal?.q ?? '');
    setActive(0);
  }, [pal?.mode]);
  const items: MenuItem[] = useMemo(() => {
    if (!pal) return [];
    let mode = pal.mode;
    let query = q;
    if (mode === 'jump' && q.startsWith('>')) (mode = 'commands'), (query = q.slice(1));
    if (mode === 'commands' && q.startsWith('@')) (mode = 'jump'), (query = q.slice(1));
    if ((mode === 'commands' || mode === 'jump') && q.startsWith('+')) (mode = 'new'), (query = q.slice(1));
    const close = () => app.ui.update({ palette: null });
    if (mode === 'commands') {
      const all = [...coreCommands(), ...pluginHost.commands.values()].filter(c =>
        !demo || !['ai', 'newagent', 'export', 'nav:Files', 'nav:Settings', 'nav:Connect an agent (MCP)', 'nav:Plugins', 'nav:Keyboard shortcuts'].includes(c.id));
      const picks = app.palettePicks();
      const t = query.trim();
      return all
        .map((c) => ({ c, s: matchScore(t, c.label) }))
        .filter((x) => x.s > 0)
        .map(({ c, s }) => ({ c, s: s + pickBoost(picks, t, 'cmd:' + c.id) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 60)
        .map(({ c }) => ({ id: c.id, label: c.label, icon: c.icon ?? 'ti-terminal-2', sub: c.shortcut ? undefined : c.group, kbd: c.shortcut, run: () => (close(), app.rememberPick(t, 'cmd:' + c.id), c.run()) }));
    }
    if (mode === 'new' || mode === 'move') {
      const pageId = pal.payload as string | undefined;
      return app.store
        .liveCollections()
        .filter((c) => c.kind === 'normal' && matchScore(query, c.name) > 0)
        .map((c) => ({
          id: c.id,
          label: mode === 'move' ? `Move to ${c.name}` : `New ${c.itemName ?? 'page'} in ${c.name}`,
          icon: c.icon ?? 'ti-folder',
          run: () => {
            close();
            if (mode === 'move' && pageId) app.ws.movePageToCollection(pageId, c.id);
            else newPage(c.id, query.trim() && pal.mode !== 'new' ? query.trim() : '');
          },
        }));
    }
    // jump
    const out: MenuItem[] = [];
    const t = query.trim();
    if (!t) {
      // nothing typed: the pages opened lately
      const recents = app.recentPages().map((id) => app.store.page(id)).filter(isListed);
      if (recents.length) out.push({ id: 'h-recent', head: true, label: 'Recent' });
      for (const p of recents) out.push({ id: p.id, label: pageTitle(p), icon: pageIcon(p), sub: app.store.collection(p.collectionId)?.name, run: () => (close(), app.openPage(p.id)) });
    } else {
      const found = jumpResults(t, close);
      out.push(...found);
      const create: MenuItem[] = app.store.pageByTitle(t) ? [] : [{ id: 'create', label: `Create “${t}”`, icon: 'ti-plus', sub: app.ws.defaultCollection()?.name, run: () => (close(), newPage(undefined, t)) }];
      const search: MenuItem = { id: 'search', label: `Search for “${t}”`, icon: 'ti-search', run: () => (close(), app.navigate({ kind: 'search', q: t })) };
      // with no page to jump to, what was typed is more likely a search (or a slip) than a new page's name, so
      // Search comes first and Enter searches; a page made by mistake is worse than a search with no results
      if (found.some((it) => app.store.page(it.id))) out.push(...create, search);
      else out.push(search, ...create);
    }
    return out;
  }, [pal, q, demo]);
  useEffect(() => {
    if (!pal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      app.ui.update({ palette: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pal]);
  if (!pal) return null;
  const sel = selectable(items);
  const placeholder = pal.mode === 'commands' ? (narrow ? 'Type a command…' : 'Type a command…   (@ jump, + new)') : pal.mode === 'jump' ? (narrow ? 'Jump to a page, date or person…' : 'Jump to a page, date, collection or person…   (> commands, + new)') : pal.mode === 'move' ? 'Move to collection…' : 'New page in…';
  return (
    <>
      <div className="overlay dim" onMouseDown={() => app.ui.update({ palette: null })} />
      <div className={cx('palette', pal.mode)}>
        <input
          autoFocus
          placeholder={placeholder}
          value={q}
          onChange={(e) => (setQ(e.target.value), setActive(0))}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), app.ui.update({ palette: null }));
            else if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(sel.length - 1, a + 1)));
            else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
            else if (e.key === 'Enter') {
              e.preventDefault();
              const it = sel[active];
              if (it && (e.metaKey || e.ctrlKey) && pal.mode === 'jump' && app.store.page(it.id)) {
                app.ui.update({ palette: null });
                if (q.trim()) app.rememberPick(q.trim(), it.id);
                app.openPage(it.id, { aside: true });
              } else it?.run?.();
            }
          }}
        />
        <div className="list">
          <MenuList items={items} active={active} onActive={setActive} onPick={(it) => it.run?.()} />
          {!items.length && <div className="muted" style={{ padding: 12 }}>{q.trim() || pal.mode !== 'jump' ? 'No matches' : 'Pages you open show up here.'}</div>}
        </div>
        <div className="foot kbd-hint">
          <span><kbd>↵</kbd> open</span>
          {pal.mode === 'jump' && <span><kbd>{MOD}↵</kbd> open aside</span>}
          <span><kbd>esc</kbd> close</span>
        </div>
      </div>
    </>
  );
}

// ---------------- status bar ----------------

// Keep the editor selection local to the hints. Ordinary caret movement mustn't
// invalidate the shell, and shortcuts should reflect the focused panel only.
function StatusHints() {
  const editing = useObservable(activeEditor);
  const menu = useObservable(menuState, m => !m ? null : m.items.some(it => it.submenu) ? 'actions' : 'menu');
  const typeahead = useObservable(typeaheadVisible);
  const { palette, lines } = useObservable(app.ui, (u) => ({ palette: u.palette?.mode, lines: u.selection?.ids.length }));
  const [focus, setFocus] = useState<Element | null>(null);
  const [words, setWords] = useState(0);
  useEffect(() => {
    const update = () => {
      const el = document.activeElement;
      setFocus(el);
      const s = window.getSelection();
      const selected = s && !s.isCollapsed && el?.matches('.lex:not(.code-block)') && el.contains(s.anchorNode) && el.contains(s.focusNode);
      setWords(selected ? s.toString().match(/\S+/g)?.length ?? 0 : 0);
    };
    const blur = () => setFocus(null);
    update();
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', blur);
    document.addEventListener('selectionchange', update);
    return () => {
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', blur);
      document.removeEventListener('selectionchange', update);
    };
  }, []);
  const hint = (k: string, label: string, run?: () => void) => {
    const content = <><kbd>{k}</kbd> {label}</>;
    return run ? (
      <button className="bare-btn hint" onMouseDown={(e) => e.preventDefault()} onClick={run}>{content}</button>
    ) : <span className="hint idle">{content}</span>;
  };
  if (palette || menu || typeahead) return <>
    {menu === 'actions' && <><span className="hint idle">Type to search</span>{hint('←→', 'Submenu')}</>}
    {hint('↑↓', 'Navigate')}{hint('↵', typeahead ? 'Insert' : 'Select')}
    {palette === 'jump' && hint(MOD + '↵', 'Open aside')}{hint('Esc', 'Close')}
  </>;
  if (focus?.matches('.board-title')) return <>
    {hint('←↑↓→', 'Navigate')}{hint('Space', 'Peek')}{hint('↵', 'Open aside')}
    {focus.hasAttribute('data-insert') && hint('⇧↵', 'Insert below')}
    {focus.hasAttribute('data-rename') && hint('R', 'Rename')}{focus.hasAttribute('data-move') && hint('M', 'Move')}
  </>;
  if (focus?.closest('.board-peek')) return <>
    {hint('←↑↓→', 'Navigate')}{focus.matches('.board-peek') && hint('↵', 'Open aside')}
    {focus.matches('input[type=checkbox]') && hint('Space', 'Toggle task')}{hint('Esc', 'Close peek')}
  </>;
  if (editing && words && focus?.matches('.lex')) return <>
    <span className="hint idle">{words} {words === 1 ? 'word' : 'words'}</span>
    {hint(MOD + '⇧A', 'Ask the agent', () => askAboutSelection())}
    {hint(MOD + 'B', 'Bold', () => editing.format('bold'))}
    {hint(MOD + 'I', 'Italic', () => editing.format('italic'))}
    {hint(MOD + 'E', 'Code', () => editing.format('code'))}
    {hint(MOD + '⇧H', 'Highlight', () => editing.format('highlight'))}
  </>;
  if (lines) return <>
    <span className="hint idle">{lines} {lines === 1 ? 'line' : 'lines'}</span>
    {hint(MOD + '⇧A', 'Ask the agent', () => askAboutSelection())}
    {hint(MOD + 'P', 'Commands', () => app.ui.update({ palette: { mode: 'commands' } }))}
    {hint('⇧↑↓', 'Select')}{hint('Tab', 'Indent')}{hint('⇧Tab', 'Outdent')}{hint('↵', 'Edit')}{hint('Esc', 'Cancel')}
  </>;
  return <>
    {hint(`${MOD}P`, 'Commands', () => app.ui.update({ palette: { mode: 'commands' } }))}
    {hint(`${MOD}K`, 'Jump to', () => app.ui.update({ palette: { mode: 'jump' } }))}
    {hint(`${MOD}J`, 'Today', () => openJournal())}
    {hint(`${MOD}⇧F`, 'Search', () => app.navigate({ kind: 'search' }))}
    {hint(`${MOD}⇧A`, 'Agent', () => askAboutSelection(true))}
    {hint('/', 'Insert', editing ? () => editing.type('/') : undefined)}
  </>;
}

function StatusBar() {
  const sync = useObservable(app.sync, (s) => ({ status: s.status, pending: s.pending, peers: s.peers, detail: s.detail, probe: s.diag?.probe }));
  const items = useObservable(pluginHost.ui, (u) => u.statusItems);
  const readOnly = useObservable(app.readOnly);
  const online = useOnline();
  const [details, setDetails] = useState<DOMRect | null>(null);
  const closeDetails = useCallback(() => setDetails(null), []);
  const others = sync.peers.filter((p, i, a) => a.findIndex((x) => x.userId === p.userId) === i && p.userId !== app.me.id);
  // a connection that won't open says why once the server check has an answer ("Server trouble")
  const connecting = sync.probe ? summary(app.sync.get(), online).title : 'Connecting…';
  const label = { local: 'On this device', connecting, syncing: 'Syncing…', synced: 'Synced', offline: 'Offline — changes saved locally', paused: 'Syncing paused', error: sync.detail ?? 'Sync error' }[sync.status];
  return (
    <div className="statusbar">
      <div className="status-hints"><StatusHints /></div>
      <span className="spacer" />
      {readOnly && (
        <span className="status-item" title="You can read this workspace; ask an admin for member access to edit">
          <i aria-hidden="true" className="ti ti-eye" /> Read only
        </span>
      )}
      {items.map((s) =>
        s.hidden ? null : (
          <span key={s.id} className={cx('status-item', s.onClick && 'click')} data-plugin-item={s.id} title={s.tooltip} onClick={s.onClick}>
            {s.icon && <i aria-hidden="true" className={'ti ' + s.icon} />}
            {/* a plugin's own markup, when it gave markup instead of a label */}
            {s.html ? <span dangerouslySetInnerHTML={{ __html: s.html }} /> : s.label}
          </span>
        ),
      )}
      {others.length > 0 && (
        <span className="peers" title={others.map((p) => p.name + (p.activity ? ` — ${p.activity}` : '')).join('\n')}>
          {others.slice(0, 6).map((p) => (
            <span key={p.sid} className="peer" style={{ background: p.color }}>{p.isAgent ? '✦' : initials(p.name)}</span>
          ))}
        </span>
      )}
      {/* stops its own mousedown while the details are open, so a second click closes them instead of reopening */}
      <span className={cx('status-item click', details && 'open')} title={label} onMouseDown={(e) => details && e.stopPropagation()} onClick={(e) => setDetails(details ? null : e.currentTarget.getBoundingClientRect())}>
        {sync.status === 'paused' ? <i aria-hidden="true" className="ti ti-plane" style={{ color: 'var(--warn, #d97706)' }} /> : <span className={'sync-dot ' + sync.status} />}
        {sync.pending > 0 && sync.status !== 'synced' ? `${sync.pending} pending` : label}
      </span>
      {details && <SyncDetails anchor={details} onClose={closeDetails} />}
    </div>
  );
}

function Toasts() {
  const toasts = useObservable(app.ui, (u) => u.toasts);
  return (
    <div className="toasts">
      {toasts.map((t) => (
        <div key={t.id} className={cx('toast', t.kind)} onClick={() => app.dismissToast(t.id)}>
          <i aria-hidden="true" className={'ti ' + (t.kind === 'error' ? 'ti-alert-circle' : t.kind === 'success' ? 'ti-circle-check' : 'ti-info-circle')} style={{ marginTop: 3 }} />
          <div style={{ flex: 1 }}>
            <div className="t">{t.title}</div>
            {t.message && <div className="m">{t.message}</div>}
          </div>
          {t.action && <button className="btn small" onClick={t.action.run}>{t.action.label}</button>}
          {t.also && <button className="btn small" onClick={t.also.run}>{t.also.label}</button>}
        </div>
      ))}
    </div>
  );
}

function Modals() {
  const modal = useObservable(app.ui, (u) => u.modal);
  if (!modal) return null;
  const close = () => app.ui.update({ modal: null });
  return (
    <>
      <div className="overlay dim" onMouseDown={close} />
      <Boundary area="This dialog" className="modal" resetKey={modal} onClose={close}>
        {modal.kind === 'collection' && <CollectionSettings collectionId={String(modal.props?.collectionId)} tab={modal.props?.tab as 'properties' | undefined} field={modal.props?.field as string | undefined} onClose={close} />}
      </Boundary>
    </>
  );
}

const AIPanel = lazyWithRetry(() => import('./AIPanel'));
/** fetch the code loaded on demand once the app is idle, so it's cached for offline use before anyone opens it */
export const warmLazyChunks = () => (void AIPanel.preload(), warmPresenter(), warmViews());

// ---------------- sign-in gate (before a workspace is open) ----------------

/** the public site's homepage; main.tsx preloads it on a first visit to `/` */
export const Home = __SAGE_HOME__ ? lazyWithRetry(() => import('../home/Home')) : null;

export function SignInGate({ state, hasWorkspaces, readingHome }: { readingHome?: boolean; state: 'unknown' | 'ok' | 'required' | 'offline'; hasWorkspaces: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  // trying it without an account makes a workspace, and the homepage stays until that one is open
  const marketing = !!Home && !inApp && state === 'required' && location.pathname === '/' && (!hasWorkspaces || readingHome || busy === 'local');
  const methods = useObservable(app.loginMethods);
  const review = useObservable(app.reviewLogin);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!marketing && state === 'required' && !methods) void app.loadLoginMethods();
  }, [state, methods, marketing]);

  const signIn = async (id?: string) => {
    setBusy(id ?? 'sign-in');
    setError(null);
    try {
      await app.signIn(id);
      // the app's browser was closed without signing in
      if (inApp) setBusy(null);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };
  const withoutAccount = async (markdown?: string) => {
    setBusy('local');
    try {
      const w = app.createLocalWorkspace();
      if (marketing && location.hash) history.replaceState(history.state, '', '/');
      await app.openWorkspace(w.id, { arrive: true });
      if (markdown) keepFirstLine(app.ws, markdown);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  if (marketing && Home) {
    return <Boundary area="Sage homepage"><Suspense fallback={null}>
      <Home hasWorkspace={hasWorkspaces && !busy} busy={!!busy} error={error} signIn={() => void signIn('github')} tryLocal={line => void withoutAccount(line)} />
    </Suspense></Boundary>;
  }

  if (inApp) return <AppGate state={state} methods={methods} review={review} busy={busy} error={error} signIn={(id) => void signIn(id)} withoutAccount={() => void withoutAccount()} />;

  const body =
    state === 'required'
      ? {
          title: 'Sign in to Sage',
          text: 'Your notes, tasks and journal, in workspaces only you and the people you invite can open.',
          action: (
            <div className="gate-actions">
              {methods === null ? (
                <div className="muted small">Loading sign-in options…</div>
              ) : methods.length ? (
                methods.map((m) => (
                  <button key={m.id} className="btn primary gate-btn" disabled={!!busy} onClick={() => void signIn(m.id)}>
                    <i aria-hidden="true" className={'ti ' + (busy === m.id ? 'ti-loader-2 spin' : m.icon)} /> Continue with {m.label}
                  </button>
                ))
              ) : (
                <div className="muted small">No sign-in methods are set up on this server yet.</div>
              )}
              <HostedTerms signIn />
              {error && <div className="error small">{error}</div>}
              <button className="btn ghost gate-btn" disabled={!!busy} onClick={() => void withoutAccount()}>
                <i aria-hidden="true" className="ti ti-device-laptop" /> Use without an account, on this device
              </button>
            </div>
          ),
        }
      : state === 'offline'
        ? {
            title: 'You’re offline',
            text: hasWorkspaces ? 'Opening your workspace from this device…' : 'This device has no copy of your workspaces yet. Connect once and they’ll be available offline from then on.',
            action: <button className="btn gate-btn" onClick={() => location.reload()}><i aria-hidden="true" className="ti ti-refresh" /> Try again</button>,
          }
        : { title: 'Opening Sage…', text: 'Checking who’s signed in.', action: null };
  return (
    <div className="landing">
      <div className="landing-card">
        <div className="row-flex" style={{ color: 'var(--accent)', fontWeight: 700, marginBottom: 18 }}><i aria-hidden="true" className="ti ti-plant-2" style={{ fontSize: 22 }} /> Sage</div>
        <h1>{body.title}</h1>
        <p className="lead">{body.text}</p>
        {body.action}
        <div className="features">
          <div><i aria-hidden="true" className="ti ti-list-tree" /> Outliner by default, documents when you want</div>
          <div><i aria-hidden="true" className="ti ti-database" /> Collections with table, board, calendar views</div>
          <div><i aria-hidden="true" className="ti ti-wifi-off" /> Local-first: works fully offline</div>
          <div><i aria-hidden="true" className="ti ti-plug-connected" /> Remote MCP server for any agent</div>
        </div>
      </div>
    </div>
  );
}

// ---------------- the app ----------------

export function Shell({ demo = false }: { demo?: boolean }) {
  const ui = useObservable(app.ui, (u) => ({ focusMode: u.focusMode, aiOpen: u.aiOpen, theme: u.theme }));
  const css = useData(app.store, workspaceCss, []);
  const approvals = useObservable(pluginHost.version);
  const safe = useObservable(pluginHost.safe);
  const customCss = useMemo(() => (pluginHost.mayStyle(css) ? css : ''), [css, approvals, safe]);
  usePlantActivity(useObservable(app.ui, u => u.journalPlant) && !demo);
  useFileDropGuard();

  useEffect(() => {
    if (ui.theme !== 'auto') {
      document.documentElement.dataset.theme = ui.theme;
      return;
    }
    const mq = matchMedia('(prefers-color-scheme: dark)');
    const apply = () => {
      document.documentElement.dataset.theme = mq.matches ? 'dark' : 'light';
    };
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, [ui.theme]);

  // keyboard: global hotkeys (TanStack Hotkeys)
  const opts = { ignoreInputs: false } as const;
  useHotkey('Mod+P', () => app.ui.update({ palette: { mode: 'commands' } }), opts);
  useHotkey('Control+O', (e) => {
    const { selection, editing, palette } = app.ui.get();
    if (palette || menuState.get() || typeaheadVisible.get()) return;
    const key = selection?.key ?? editing?.key;
    const id = selection?.anchor ?? editing?.blockId;
    if (!id || !key) return;
    const row = document.querySelector<HTMLElement>(`.row[data-key="${CSS.escape(key)}"][data-id="${CSS.escape(id)}"]`);
    const block = app.editorWorkspace(key).store.block(id);
    if (!row || !block || (editing && !row.contains(document.activeElement))) return;
    e.preventDefault();
    // in a table it's the cell's menu; Esc first for the whole table's
    const cells = editing?.cell && tableControl(key, id)?.menu();
    openMenu((cells ? document.activeElement ?? row : row).getBoundingClientRect(), cells || blockMenu(block, key), { target: cells ? undefined : row });
  }, { ...opts, preventDefault: false });
  useHotkey('Mod+K', () => app.ui.update({ palette: { mode: 'jump' } }), opts);
  useHotkey('Mod+Shift+F', () => app.navigate({ kind: 'search' }), opts);
  useHotkey('Mod+J', () => openJournal(), opts);
  useHotkey('Mod+Shift+A', () => askAboutSelection(true), { ...opts, enabled: !demo });
  useHotkey('Mod+\\', () => app.toggleSidebar(), opts);
  useHotkey('Mod+Shift+\\', () => app.splitPanel(), opts);
  useHotkey('Mod+Shift+Enter', () => app.ui.update({ focusMode: !app.ui.get().focusMode }), opts);
  useHotkey('Mod+[', () => app.back(), opts);
  useHotkey('Mod+]', () => app.forward(), opts);
  useHotkey(isMac ? 'Control+N' : 'Alt+N', () => newPage(), opts);
  // a habit from other apps: everything is already saved, so ⌘S pushes what the server hasn't had yet and
  // says so, instead of opening the browser's "Save page as" dialog (⌘P is the palette, so never Print)
  useHotkey(
    'Mod+S',
    () => {
      void app.flush().catch(() => {});
      app.toast({ title: 'Saved', message: 'Sage saves as you type.', ttl: 1500 });
    },
    opts,
  );
  for (const n of [1, 2, 3, 4, 5, 6]) {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    useHotkey(`Mod+${n}` as 'Mod+1', () => app.setActivePanel(Math.min(n - 1, app.ui.get().panels.length - 1)), opts);
  }

  // block selection mode keys, and undo outside editors
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target;
      const inField = t instanceof Element && !!t.closest('input, textarea, [contenteditable="true"]');
      const inOverlay = !!document.querySelector('.modal, .palette') || (t instanceof Element && !!t.closest('button, a, select, .board, .board-peek, .modal, .popover, .palette'));
      if (!inField && !inOverlay && handleSelectionKey(e)) {
        e.preventDefault();
        return;
      }
      if ((!inField || (t instanceof Element && t.matches('.board-peek input[type=checkbox]'))) && !document.querySelector('.modal, .palette') && (e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) app.redo();
        else app.undo();
      }
    };
    window.addEventListener('keydown', onKey);
    // ⌘V over selected blocks replaces them (the browser sends a paste event, not a key the app acts on)
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target;
      if ((t instanceof Element && t.closest('input, textarea, [contenteditable="true"], .modal, .popover, .palette')) || document.querySelector('.modal, .palette') || !e.clipboardData) return;
      if (pasteOverSelection(e.clipboardData)) e.preventDefault();
    };
    window.addEventListener('paste', onPaste);
    // any write refused by the Workspace API (read-only members) explains itself once in a while
    let lastNote = 0;
    const onRejection = (e: PromiseRejectionEvent | ErrorEvent) => {
      const err = 'reason' in e ? e.reason : e.error;
      if ((err as Error)?.name !== 'ReadOnlyError') return;
      e.preventDefault();
      if (Date.now() - lastNote > 4000) app.toast({ title: 'Read-only access', message: 'Ask a workspace admin for member access to make changes.', ttl: 3500 });
      lastNote = Date.now();
    };
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('error', onRejection);
    const down = (e: MouseEvent) => {
      if (app.ui.get().selection && !(e.target as HTMLElement).closest('.row, .status-hints, .palette, .context-menu')) app.ui.update({ selection: null });
    };
    window.addEventListener('mousedown', down);
    // the mouse's back and forward buttons step the panel under the pointer through its history, as its
    // arrows do; left to the browser they'd follow its history, which only knows the active panel
    const historyButton = (e: MouseEvent) => {
      if (e.button !== 3 && e.button !== 4) return;
      e.preventDefault();
      if (e.type !== 'mouseup') return;
      const el = (e.target as HTMLElement).closest?.('[data-panel]') as HTMLElement | null;
      const idx = el ? Number(el.dataset.panel) : app.ui.get().active;
      if (e.button === 3) app.back(idx);
      else app.forward(idx);
    };
    window.addEventListener('mousedown', historyButton);
    window.addEventListener('mouseup', historyButton);
    return () => {
      window.removeEventListener('mousedown', historyButton);
      window.removeEventListener('mouseup', historyButton);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('error', onRejection);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('mousedown', down);
    };
  }, []);

  return (
    <div className={cx('app', demo && 'sample-workspace', ui.focusMode && 'focus-mode')}>
      {customCss && <style>{customCss}</style>}
      <div className="main">
        <Sidebar demo={demo} />
        <div className="sidebar-backdrop" onClick={() => app.ui.update({ sidebar: false })} />
        <Panels />
        {ui.aiOpen && !demo && (
          <Boundary area="The agent" className="ai-panel" onClose={() => app.ui.update({ aiOpen: false })}>
            <Suspense fallback={<div className="ai-panel" />}>
              <AIPanel />
            </Suspense>
          </Boundary>
        )}
      </div>
      {!demo && <StatusBar />}
      <Palette demo={demo} />
      <Modals />
      <Toasts />
      <ContextMenuHost />
      <DialogHost />
      <PagePickerHost />
      <OutlineHost />
      <CommentsHost />
      <TableFilterHost />
      <DatePickerHost />
      <CardPropEditorHost />
      <LinkEditorHost />
      <LinkPreviewHost />
      <PluginSurfaces />
      <PresentHost />
      <QuickCaptureHost />
      {!demo && <AppBar />}
    </div>
  );
}

