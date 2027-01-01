import { AGENTS_COLLECTION } from '../../shared/agents';
// Shared UI actions used by components, commands, plugins and keyboard shortcuts.
import type { Thread } from '../../shared/comments';
import { gridOf } from '../../shared/comments';
import { openLineComments, openPageComments, openTableComments, setActive } from './comments/state';
import { app } from '../client/app';
import { chooseDialog } from './Dialogs';
import { todayIso, journalTitle } from '../../shared/dates';
import type { Collection, Page } from '../../shared/types';
import { download } from './util';
import { outlinerKey } from './outliner/zoom';
import { revealLine } from './outliner/reveal';

export function signOut() {
  return app.logout(async workspace => {
    const choice = await chooseDialog({
      title: 'Some changes may not be synced',
      message: `Check “${workspace.name}” before signing out. Signing out deletes all unsynced edits and pending uploads from every cloud workspace on this device. To keep them, open each affected workspace and let it finish syncing.`,
      options: [
        { label: 'Open workspace', value: 'open' },
        { label: 'Discard and sign out', value: 'discard', danger: true },
      ],
    });
    if (choice === 'open') await app.openWorkspace(workspace.id);
    return choice === 'discard';
  });
}

export function aside(e?: { metaKey?: boolean; ctrlKey?: boolean; button?: number } | null) {
  return !!e && (e.metaKey || e.ctrlKey || e.button === 1);
}

export function openPageByTitle(title: string, e?: { metaKey?: boolean; ctrlKey?: boolean; button?: number } | null) {
  const ws = app.ws;
  if (/^\d{4}-\d{2}-\d{2}$/.test(title)) return openJournal(title, e);
  // a link to a page in the trash opens it there, with its Restore banner: making a new page with the title
  // would leave two pages with one name once the first is restored
  let p = app.store.pageByTitle(title) ?? app.store.trashedByTitle(title);
  if (!p) {
    if (app.readOnly?.get()) {
      app.toast({ title: `“${title}” doesn’t exist`, message: 'You have read-only access to this workspace.', ttl: 2500 });
      return;
    }
    p = ws.createPage({ title });
  }
  app.openPage(p.id, { aside: aside(e) });
}

export function openJournal(date: string = todayIso(), e?: { metaKey?: boolean; ctrlKey?: boolean; button?: number } | null) {
  app.navigate({ kind: 'journal', date }, { aside: aside(e) });
}

/** Open the page a line is on, with that line in view: unfolded, scrolled to and flashed. Your own journal
    day opens as the journal (the stream around it), anyone else's as the page it is. */
export function openLine(blockId: string, e?: { metaKey?: boolean; ctrlKey?: boolean; button?: number } | null) {
  const b = app.store.block(blockId);
  const page = b && app.store.page(b.pageId);
  if (!page) return;
  const me = app.sync.get().you?.id ?? app.me.id;
  if (page.journalDate && page.journalUser === me) app.navigate({ kind: 'journal', date: page.journalDate }, { aside: aside(e) });
  else app.openPage(page.id, { aside: aside(e) });
  // the panel just navigated is the active one, whether it was this one or the one aside
  revealLine(outlinerKey(app.activePanel.id, page.id, null), blockId);
}

export function openThread(thread: Thread) {
  const store = app.store;
  if (!store.page(thread.pageId)) return;
  if (thread.block) openLine(thread.block.id);
  else app.openPage(thread.pageId);
  if (!thread.open) return;
  const key = outlinerKey(app.activePanel.id, thread.pageId);
  requestAnimationFrame(() => {
    if (store !== app.store) return;
    if (thread.block && gridOf(thread.block)) openTableComments(key, thread.block, thread.anchor.cell ?? null, { thread: thread.id });
    else if (thread.block) openLineComments(key, thread.pageId, thread.block.id, { quote: null });
    else openPageComments(key, thread.pageId);
    setActive(thread.id);
  });
}

/** Make a page and open it, ready to type: in its title, or in its text when it's named already. Every "new
    page" control goes through here (sidebar, palette, views, sub-pages), so none leaves focus behind. */
export function newPage(collectionId?: string, title = '', opts: { workspaceAgent?: boolean; aside?: boolean; parentId?: string; props?: Record<string, unknown> } = {}) {
  const c = collectionId ? app.store.collection(collectionId) : app.ws.defaultCollection();
  if (!c || c.kind === 'dynamic') return null;
  // Decide before creating any shared record, even an empty one.
  if (c.id === AGENTS_COLLECTION && !app.isLocal() && !opts.workspaceAgent && !opts.parentId && !opts.props) {
    const ws = app.ws;
    void chooseDialog({
      title: 'New agent',
      message: 'Personal agents can use your connections. Workspace agents are visible to everyone and use workspace tools only.',
      options: [{ value: 'personal', label: 'Personal · Only me' }, { value: 'workspace', label: 'Workspace · Everyone' }],
    }).then(choice => {
      if (!choice || ws !== app.ws || ws.readOnly) return;
      if (choice === 'personal') app.navigate({ kind: 'personal-agent', id: 'new', initialTitle: title }, { aside: opts.aside });
      else openNewPage(ws.createPage({ collectionId: c.id, title }), opts.aside);
    });
    return null;
  }
  return openNewPage(app.ws.createPage({ collectionId: c.id, title, parentId: opts.parentId, props: opts.props }), opts.aside);
}

/** Open a page that was just made, ready to type, as `newPage` does. */
export function openNewPage(p: Page, aside?: boolean) {
  app.openPage(p.id, { aside });
  if (p.title.trim()) {
    // named already (Jump to → Create): start in its text, as Enter in the title would
    const first = app.store.childrenOf(p.id, null)[0] ?? app.ws.createBlock({ pageId: p.id });
    app.edit(`${app.activePanel.id}:${p.id}:`, first.id, 0);
  } else setTimeout(() => document.querySelector<HTMLTextAreaElement>(`[data-title-for="${p.id}"]`)?.focus(), 50);
  return p;
}

export function pageTitle(p: Page | undefined) {
  if (!p) return 'Untitled';
  if (p.journalDate) return journalTitle(p.journalDate);
  return p.title || 'Untitled';
}

export function pageIcon(p: Page | undefined) {
  if (!p) return 'ti-file';
  if (p.icon) return p.icon;
  if (p.journalDate) return 'ti-calendar-event';
  return collectionPageIcon(app.store.collection(p.collectionId));
}

const collectionPageIcon = (c: Collection | undefined) => (c?.icon && c.icon !== 'ti-folder' ? c.icon : 'ti-file-text');

/** the icon a page made in this collection now would show: its template's, else the collection's */
export function newPageIcon(c: Collection) {
  return c.template?.icon ?? collectionPageIcon(c);
}

export function exportPageMarkdown(pageId: string) {
  const p = app.store.page(pageId);
  if (!p) return;
  download(`${pageTitle(p).replace(/[\\/:*?"<>|]/g, '_')}.md`, app.ws.pageMarkdown(pageId), 'text/markdown');
}

export async function exportWorkspace() {
  // a zip-free export: one JSON bundle (re-importable) and a markdown bundle
  const pages = app.store.livePages();
  const md = pages
    .map((p) => {
      const c = app.store.collection(p.collectionId);
      return `<!-- ${c?.name}/${pageTitle(p)} -->\n` + app.ws.pageMarkdown(p.id);
    })
    .join('\n\n');
  download(`sage-export-${todayIso()}.md`, md, 'text/markdown');
  download(`sage-export-${todayIso()}.json`, JSON.stringify({ version: 1, states: app.store.allStates() }), 'application/json');
}

export function copyText(s: string) {
  navigator.clipboard?.writeText(s).catch(() => {});
}

export function togglePin(pageId: string) {
  const pins = app.store.setting<string[]>('pins') ?? [];
  app.ws.setSetting('pins', pins.includes(pageId) ? pins.filter((x) => x !== pageId) : [...pins, pageId]);
}
