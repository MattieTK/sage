import { nativeToolNames } from '../../shared/tool-names';
import { storageNamespace } from '../../shared/identity';
// What a plugin is handed: this.ui, this.data, this.events, this.settings, this.storage, this.slides,
// this.agent, and for a collection's plugin this.collection, this.properties and this.views. Thymer's names
// are kept where it has them, with the same shapes, so a plugin written for Thymer loads; what Thymer's SDK
// leaves plugins to build by hand (shortcuts, dialogs, settings, menus, a place for errors) the host does.
// Every callback a plugin gives is run through the host's guard, and everything registered is removed on unload.
import type { Collection } from '../../shared/types';
import type { Store } from '../../shared/store';
import type { ToolDef } from '../../shared/tools';
import { parseDate, todayIso } from '../../shared/dates';
import { SLIDE_RULES, type DeckOptions } from '../../shared/slides';
import { app, type Route } from '../client/app';
import { promptDialog, confirmDialog } from '../ui/Dialogs';
import { openMenu, closeMenu } from '../ui/Menu';
import { revealLine } from '../ui/outliner/reveal';
import { outlinerKey } from '../ui/outliner/zoom';
import { currentDeck, deckFor, goToSlide, nextSlide, placeIn, present, presenting, prevSlide, stopPresenting, type PresentOptions } from '../ui/present/state';
import { BUILTIN_THEMES, deckShapers, pluginLayouts, pluginThemes, type DeckShaper, type DeckTheme, type LayoutRender } from '../ui/present/themes';
import type { CodeRenderFn, FormulaFn, LineMenuTarget, MacroFn, PageMenuTarget, PanelFn, PluginHost, RenderFn, SlashCommand, StatusItem, Surface, UIRegistry, ViewFactory } from './host';
import { PluginLineItem, PluginRecord, both, lineOf, recordOf } from './records';
import { deviceBagChanged, setSettingValue, settingValue, storageFor } from './settings';

const once = (fn: () => void) => {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    fn();
  };
};

/** an icon as the app's rows expect it (`ti-rocket`), however the plugin wrote it (`rocket`, `ti-rocket`) */
const ti = (name?: string | null) => (name ? (name.startsWith('ti-') ? name : 'ti-' + name) : undefined);
const iconClass = (name: string) => 'ti ' + ti(name);

// ---------------- panels, as Thymer's plugins know them ----------------

const PANEL_TYPES: Record<string, string> = { page: 'edit_panel', collection: 'overview', plugin: 'custom' };

/** A panel of the app as a plugin sees it. `el`: the plugin's own container, for a custom panel. */
export function panelObject(host: PluginHost, panelId: string, el?: HTMLElement) {
  const idx = () => app.ui.get().panels.findIndex((p) => p.id === panelId);
  const route = (): Route | undefined => app.ui.get().panels[idx()]?.route;
  const pageId = () => {
    const r = route();
    return r?.kind === 'page' ? r.pageId : r?.kind === 'journal' ? (app.store.journalPage(r.date ?? todayIso(), app.me.id)?.id ?? null) : null;
  };
  const go = (r: Route) => (idx() >= 0 ? app.navigate(r, { panel: idx() }) : undefined);
  return {
    getId: () => panelId,
    getType: () => {
      const r = route();
      return r ? (PANEL_TYPES[r.kind] ?? r.kind) : 'closed';
    },
    isActive: () => idx() === app.ui.get().active,
    isSidebar: () => false,
    getNavigation: () => {
      const r = route();
      if (!r) return null;
      const rootId = r.kind === 'page' ? r.pageId : r.kind === 'collection' ? r.collectionId : r.kind === 'plugin' ? r.type : null;
      const subId = r.kind === 'page' ? (r.focus ?? null) : r.kind === 'collection' ? (r.viewId ?? null) : null;
      return { type: PANEL_TYPES[r.kind] ?? r.kind, rootId, subId, workspaceGuid: app.workspaceId, state: r.kind === 'plugin' ? r.state : undefined };
    },
    navigateTo(n: { type?: string; rootId?: string | null; subId?: string | null; itemGuid?: string; highlight?: boolean; state?: unknown }) {
      if (n.itemGuid) {
        const b = app.store.block(n.itemGuid);
        if (!b) return Promise.resolve(false);
        go({ kind: 'page', pageId: b.pageId, focus: null });
        if (n.highlight) revealLine(outlinerKey(panelId, b.pageId, null), b.id, null);
        return Promise.resolve(true);
      }
      if (!n.rootId) return;
      if (n.type === 'overview') go({ kind: 'collection', collectionId: n.rootId, viewId: n.subId ?? undefined });
      else if (n.type === 'custom') go({ kind: 'plugin', type: n.rootId, state: n.state });
      else go({ kind: 'page', pageId: n.rootId, focus: n.subId ?? null });
    },
    navigateToCustomType: (type: string, state?: unknown) => go({ kind: 'plugin', type, state }),
    navigateToJournal(_user?: unknown, date?: unknown) {
      const d = date instanceof Date ? date : date && typeof (date as { toDate?: () => Date }).toDate === 'function' ? (date as { toDate: () => Date }).toDate() : null;
      go({ kind: 'journal', date: d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : typeof date === 'string' ? date : todayIso() });
      return true;
    },
    getElement: (): HTMLElement | null => el ?? document.querySelector<HTMLElement>(`.panel[data-panel="${idx()}"] .panel-scroll`),
    setTitle: (t: string) => host.panelTitles.set({ ...host.panelTitles.get(), [panelId]: String(t) }),
    getActiveRecord: () => recordOf(pageId()),
    getActiveCollection: () => {
      const r = route();
      const c = r?.kind === 'collection' ? app.store.collection(r.collectionId) : pageId() ? app.store.collection(app.store.page(pageId()!)?.collectionId ?? '') : undefined;
      return c ? collectionObject(c.id) : null;
    },
    // Sage's own, from before panels had methods
    get pageId() {
      return pageId();
    },
    get record() {
      return recordOf(pageId());
    },
  };
}

export type PluginPanel = ReturnType<typeof panelObject>;

function collectionObject(id: string) {
  const c = () => app.store.collection(id);
  const records = () => app.store.pagesIn(id).map((p) => new PluginRecord(p));
  return {
    guid: id,
    get name() {
      return c()?.name ?? '';
    },
    getGuid: () => id,
    getName: () => c()?.name ?? '',
    getFields: () => c()?.fields ?? [],
    getConfiguration: () => ({ name: c()?.name ?? '', icon: c()?.icon ?? null, item_name: c()?.itemName ?? null, description: c()?.description ?? '', fields: c()?.fields ?? [], views: c()?.views ?? [] }),
    getRecords: () => records(),
    getAllRecords: () => both(records()),
    createRecord: (title = '', props?: Record<string, unknown>) => app.ws.createPage({ collectionId: id, title, props }).id,
    isJournalPlugin: () => c()?.kind === 'journal',
    hasSubPages: () => true,
  };
}

// ---------------- events ----------------

export interface PluginEvent {
  eventName: string;
  source: { isLocal: boolean; userId: string | null };
  collectionGuid: string | null;
  recordGuid: string | null;
  lineItemGuid: string | null;
  trashed?: boolean;
  type?: string;
  status?: string | null;
  parentGuid?: string | null;
  getCollection(): ReturnType<typeof collectionObject> | null;
  getRecord(): PluginRecord | null;
  getLineItem(): PromiseLike<PluginLineItem | null> | null;
  getSourceUser(): unknown;
  hasSegments(): boolean;
  getSegments(): null;
}

interface EntityListener {
  name: string;
  collection?: string;
  record?: string;
  fn: (e: PluginEvent) => void;
}

/**
 * record.* and lineitem.* events, worked out from what changed in the store. Whether something is new,
 * moved, trashed or brought back is a comparison with how it was, so the first listener takes a note of
 * every page and line (about a megabyte for ten thousand lines) and the last one to go drops it.
 */
class EntityEvents {
  private listeners = new Set<EntityListener>();
  private unsub: (() => void) | null = null;
  private store: Store | null = null;
  private seen = new Map<string, string>();

  add(l: EntityListener): () => void {
    this.listeners.add(l);
    if (!this.unsub || this.store !== app.store) this.begin();
    return () => {
      this.listeners.delete(l);
      if (!this.listeners.size) this.end();
    };
  }

  private end() {
    this.unsub?.();
    this.unsub = null;
    this.store = null;
    this.seen.clear();
  }

  private begin() {
    this.end();
    this.store = app.store;
    this.snapshot();
    this.unsub = app.store.subscribe((c) => {
      if (c.origin === 'load') {
        this.snapshot();
        return this.emit({ ...this.base('reload', false, null), collectionGuid: null, recordGuid: null, lineItemGuid: null });
      }
      for (const id of c.ids) this.changed(id, c.origin === 'local');
    });
  }

  private snapshot() {
    this.seen.clear();
    for (const p of app.store.pages.values()) this.seen.set('p' + p.id, `${p.deleted ? 1 : 0}|${p.parentId ?? ''}|${p.collectionId}`);
    for (const b of app.store.blocks.values()) this.seen.set('b' + b.id, `${b.deleted ? 1 : 0}|${b.pageId}|${b.parentId ?? ''}|${b.order}`);
    for (const c of app.store.collections.values()) this.seen.set('c' + c.id, '');
    for (const p of app.store.plugins.values()) this.seen.set('g' + p.id, '');
  }

  private base(eventName: string, isLocal: boolean, userId: string | null) {
    return {
      eventName,
      source: { isLocal, userId: isLocal ? null : userId },
      getSourceUser: () => (isLocal ? null : (app.members().find((m) => m.id === userId) ?? null)),
      hasSegments: () => false,
      getSegments: () => null,
      getCollection: () => null as ReturnType<typeof collectionObject> | null,
      getRecord: () => null as PluginRecord | null,
      getLineItem: () => null as PromiseLike<PluginLineItem | null> | null,
    };
  }

  private changed(id: string, isLocal: boolean) {
    const store = app.store;
    const b = store.blocks.get(id);
    if (b) {
      const now = `${b.deleted ? 1 : 0}|${b.pageId}|${b.parentId ?? ''}|${b.order}`;
      const was = this.seen.get('b' + id);
      this.seen.set('b' + id, now);
      const kind = was === undefined ? (b.deleted ? null : 'created') : was[0] !== now[0] ? (b.deleted ? 'deleted' : 'undeleted') : was !== now ? 'moved' : 'updated';
      if (!kind) return;
      const page = store.pages.get(b.pageId);
      this.emit({
        ...this.base('lineitem.' + kind, isLocal, b.updatedBy ?? null),
        collectionGuid: page?.collectionId ?? null,
        recordGuid: b.pageId,
        lineItemGuid: b.id,
        type: b.type,
        status: b.status ?? null,
        parentGuid: b.parentId,
        getCollection: () => (page ? collectionObject(page.collectionId) : null),
        getRecord: () => recordOf(b.pageId),
        getLineItem: () => Promise.resolve(lineOf(b.id)),
      });
      return;
    }
    const p = store.pages.get(id);
    if (p) {
      const now = `${p.deleted ? 1 : 0}|${p.parentId ?? ''}|${p.collectionId}`;
      const was = this.seen.get('p' + id);
      this.seen.set('p' + id, now);
      const kind = was === undefined ? 'created' : was.slice(1) !== now.slice(1) ? 'moved' : 'updated';
      this.emit({
        ...this.base('record.' + kind, isLocal, p.updatedBy ?? null),
        collectionGuid: p.collectionId,
        recordGuid: p.id,
        lineItemGuid: null,
        trashed: !!p.deleted,
        parentGuid: p.parentId ?? null,
        getCollection: () => collectionObject(p.collectionId),
        getRecord: () => recordOf(p.id),
      });
      return;
    }
    const c = store.collections.get(id);
    const g = c ? undefined : store.plugins.get(id);
    const e = c ?? g;
    if (!e) return;
    const key = (c ? 'c' : 'g') + id;
    const kind = this.seen.has(key) ? 'updated' : 'created';
    this.seen.set(key, '');
    this.emit({
      ...this.base((c ? 'collection.' : 'global-plugin.') + kind, isLocal, e.updatedBy ?? null),
      collectionGuid: c ? id : null,
      recordGuid: null,
      lineItemGuid: null,
      trashed: !!e.deleted,
      type: c ? 'collection' : 'plugin',
      getCollection: () => (c ? collectionObject(id) : null),
    });
  }

  private emit(e: PluginEvent) {
    for (const l of this.listeners) {
      if (l.name !== e.eventName) continue;
      // *.moved and reload ignore filters, as in Thymer: a move's filter would be about where it left
      const filtered = !e.eventName.endsWith('.moved') && e.eventName !== 'reload';
      if (filtered && l.collection && l.collection !== '*' && e.collectionGuid !== l.collection) continue;
      if (filtered && l.record && e.recordGuid !== l.record) continue;
      l.fn(e);
    }
  }
}

const entityEvents = new EntityEvents();
const ENTITY_EVENT = /^(record|lineitem|collection|global-plugin)\.(created|updated|moved|deleted|undeleted)$|^reload$/;

/** panel.navigated, panel.focused and panel.closed, from the app's panels (watched while anyone listens) */
class PanelEvents {
  private listeners = new Set<{ name: string; fn: (e: { eventName: string; panel: PluginPanel }) => void; host: PluginHost }>();
  private unsub: (() => void) | null = null;
  add(l: { name: string; fn: (e: { eventName: string; panel: PluginPanel }) => void; host: PluginHost }) {
    this.listeners.add(l);
    if (!this.unsub) {
      let was = app.ui.get();
      this.unsub = app.ui.subscribe(() => {
        const now = app.ui.get();
        if (now.panels === was.panels && now.active === was.active) return;
        const emit = (name: string, id: string) => {
          for (const x of this.listeners) if (x.name === name) x.fn({ eventName: name, panel: panelObject(x.host, id) });
        };
        for (const p of was.panels) if (!now.panels.some((q) => q.id === p.id)) emit('panel.closed', p.id);
        for (const p of now.panels) {
          const old = was.panels.find((q) => q.id === p.id);
          if (!old || old.route !== p.route) emit('panel.navigated', p.id);
        }
        if (now.panels[now.active]?.id !== was.panels[was.active]?.id && now.panels[now.active]) emit('panel.focused', now.panels[now.active].id);
        was = now;
      });
    }
    return () => {
      this.listeners.delete(l);
      if (!this.listeners.size) (this.unsub?.(), (this.unsub = null));
    };
  }
}
const panelEvents = new PanelEvents();

// ---------------- the API ----------------

export function makeApi(host: PluginHost, owner: string, l: { cleanups: (() => void)[]; dead?: boolean }, collection?: Collection) {
  /** `fn` runs when the plugin unloads, or sooner if the plugin removes what it registered. A plugin that has
      already unloaded (its onLoad was still awaiting something) has what it registers taken straight back. */
  const track = (fn: () => void) => {
    const f = once(fn);
    if (l.dead) f();
    else l.cleanups.push(f);
    return f;
  };
  /** a name (a macro, a panel type, a language) belongs to the plugin that took it first, which is the oldest */
  const taken = (what: string, name: string, by?: string) => {
    if (!by || by === owner) return false;
    host.log(owner, 'warn', `${what} “${name}” is already provided by “${host.nameOf(by)}”, so this one isn’t used.`);
    return true;
  };
  const g = <A extends unknown[], R>(what: string, fn: (...a: A) => R) => host.guard(owner, what, fn);
  let n = 0;
  const nid = () => `${owner}:${n++}`;
  /** what it registered that isn't in one of the host's maps, for its row in Settings */
  const extra = new Map<string, string[]>();
  const note = (kind: string, name: string) => {
    extra.set(kind, [...(extra.get(kind) ?? []), name]);
    return () => extra.set(kind, (extra.get(kind) ?? []).filter((x) => x !== name));
  };
  const regUI = <K extends keyof UIRegistry>(k: K, item: UIRegistry[K][number]) => {
    host.ui.update({ [k]: [...host.ui.get()[k], item] } as Partial<UIRegistry>);
    return track(() => host.ui.update({ [k]: (host.ui.get()[k] as { id: string }[]).filter((x) => x.id !== item.id) } as Partial<UIRegistry>));
  };
  const patchUI = <K extends keyof UIRegistry>(k: K, id: string, p: Partial<UIRegistry[K][number]>) =>
    host.ui.update({ [k]: (host.ui.get()[k] as { id: string }[]).map((x) => (x.id === id ? { ...x, ...p } : x)) } as Partial<UIRegistry>);
  const surface = (s: Surface) => {
    host.surfaces.set([...host.surfaces.get(), s]);
    return track(() => host.surfaces.set(host.surfaces.get().filter((x) => x.id !== s.id)));
  };

  const ui = {
    // ---- commands, shortcuts, menus ----
    addCommandPaletteCommand(c: { label: string; icon?: string; shortcut?: string; onSelected?: () => void; run?: () => void }) {
      const id = nid();
      const what = `the command “${c.label}”`;
      const run = g(what, () => (c.onSelected ?? c.run)?.());
      const key = c.shortcut ? host.bindShortcut(owner, c.shortcut, what, run) : null;
      host.commands.set(id, { id, label: c.label, icon: ti(c.icon), shortcut: key?.shown, owner, group: host.nameOf(owner), run });
      host.touch();
      const remove = track(() => (host.commands.delete(id), key?.remove(), host.touch()));
      return { remove, setLabel: (label: string) => void (host.commands.has(id) && host.commands.set(id, { ...host.commands.get(id)!, label })) };
    },
    /** a shortcut with no command in the palette */
    registerShortcut(keys: string, fn: () => void) {
      const key = host.bindShortcut(owner, keys, `the shortcut ${keys}`, g(`the shortcut ${keys}`, fn));
      const undo = key ? note('Shortcuts', key.shown) : () => {};
      return { ok: !!key, remove: track(() => (key?.remove(), undo())) };
    },
    addSlashCommand(c: Omit<SlashCommand, 'owner'>) {
      const id = nid();
      host.slashCommands.set(id, { ...c, icon: ti(c.icon), owner, onSelected: g(`the slash command “${c.label}”`, c.onSelected) });
      host.touch();
      return { remove: track(() => (host.slashCommands.delete(id), host.touch())) };
    },
    addPageMenuItem(c: { label: string; icon?: string; when?: (t: PageMenuTarget) => boolean; onSelected: (t: PageMenuTarget) => void }) {
      const id = nid();
      host.pageMenu.set(id, { id, owner, label: c.label, icon: ti(c.icon), when: c.when, run: g(`the menu entry “${c.label}”`, c.onSelected) });
      host.touch();
      return { remove: track(() => (host.pageMenu.delete(id), host.touch())) };
    },
    addLineMenuItem(c: { label: string; icon?: string; when?: (t: LineMenuTarget) => boolean; onSelected: (t: LineMenuTarget) => void }) {
      const id = nid();
      host.lineMenu.set(id, { id, owner, label: c.label, icon: ti(c.icon), when: c.when, run: g(`the menu entry “${c.label}”`, c.onSelected) });
      host.touch();
      return { remove: track(() => (host.lineMenu.delete(id), host.touch())) };
    },

    // ---- the app's chrome ----
    addStatusBarItem(s: { label?: string; htmlLabel?: string | null; icon?: string; tooltip?: string; onClick?: () => void }) {
      const id = nid();
      const remove = regUI('statusItems', { id, owner, label: s.label ?? '', html: s.htmlLabel ?? null, icon: ti(s.icon), tooltip: s.tooltip, onClick: s.onClick && g('a status bar item', s.onClick) });
      const patch = (p: Partial<StatusItem>) => patchUI('statusItems', id, p);
      return {
        remove,
        setLabel: (label: string) => patch({ label, html: null }),
        setHtmlLabel: (html: string | null) => patch({ html }),
        setIcon: (icon: string) => patch({ icon: ti(icon) }),
        setTooltip: (tooltip: string) => patch({ tooltip }),
        hide: () => patch({ hidden: true }),
        show: () => patch({ hidden: false }),
        getElement: () => document.querySelector<HTMLElement>(`[data-plugin-item="${CSS.escape(id)}"]`),
      };
    },
    addSidebarItem(s: { label: string; icon?: string; tooltip?: string; onClick?: () => void }) {
      const id = nid();
      const remove = regUI('sidebarItems', { id, owner, label: s.label, icon: ti(s.icon), tooltip: s.tooltip, onClick: g(`the sidebar item “${s.label}”`, () => s.onClick?.()) });
      return { remove, setLabel: (label: string) => patchUI('sidebarItems', id, { label }), setIcon: (icon: string | null) => patchUI('sidebarItems', id, { icon: ti(icon) }), setTooltip: (tooltip: string) => patchUI('sidebarItems', id, { tooltip }) };
    },
    /** Thymer: addSidebarWidget(render). Sage: addSidebarWidget({ title, icon?, render }). render(el, { refresh }) may return a cleanup. */
    addSidebarWidget(w: ((el: HTMLElement, api: { refresh(): void }) => void | (() => void)) | { title?: string; icon?: string; render: (el: HTMLElement, api: { refresh(): void }) => void | (() => void) }) {
      const id = nid();
      const o = typeof w === 'function' ? { render: w } : w;
      const refresh = () => patchUI('widgets', id, { version: (host.ui.get().widgets.find((x) => x.id === id)?.version ?? 0) + 1 });
      const remove = regUI('widgets', { id, owner, version: 0, title: (o as { title?: string }).title, icon: ti((o as { icon?: string }).icon), render: g('a sidebar widget', o.render) as never });
      return { remove, refresh };
    },
    addToaster(t: { title: string; message?: string; messageHTML?: string; dismissible?: boolean; autoDestroyTime?: number; primaryLabel?: string; onPrimary?: () => void; secondaryLabel?: string; onSecondary?: () => void }) {
      const text = t.message ?? (t.messageHTML ? new DOMParser().parseFromString(t.messageHTML, 'text/html').body.textContent ?? '' : undefined);
      const id = app.toast({
        title: t.title,
        message: text,
        ttl: t.autoDestroyTime ?? (t.primaryLabel ? 0 : t.dismissible === false ? 4000 : 6000),
        action: t.primaryLabel ? { label: t.primaryLabel, run: g(`the toast “${t.title}”`, () => t.onPrimary?.()) } : undefined,
        also: t.secondaryLabel ? { label: t.secondaryLabel, run: g(`the toast “${t.title}”`, () => t.onSecondary?.()) } : undefined,
      });
      return { destroy: () => app.dismissToast(id), element: null, bounce() {}, center() {} };
    },

    // ---- drawing inside the app ----
    registerMacro(name: string, fn: MacroFn) {
      const key = name.toLowerCase();
      if (taken('The macro', key, host.macros.get(key)?.owner)) return { remove() {} };
      host.macros.set(key, { owner, fn });
      host.touch();
      return { remove: track(() => (host.macros.get(key)?.owner === owner && host.macros.delete(key), host.touch())) };
    },
    /** draws code blocks of a language (```mermaid) in place of their text, on the page and on slides */
    registerCodeBlockRenderer(lang: string | string[], render: CodeRenderFn) {
      const langs = (Array.isArray(lang) ? lang : [lang]).map((x) => String(x).toLowerCase()).filter((k) => !taken('The code block renderer for', k, host.codeRenderers.get(k)?.owner));
      for (const k of langs) host.codeRenderers.set(k, { owner, render });
      host.touch();
      return { remove: track(() => (langs.forEach((k) => host.codeRenderers.get(k)?.owner === owner && host.codeRenderers.delete(k)), host.touch())) };
    },
    registerCustomPanelType(type: string, fn: PanelFn) {
      if (taken('The panel type', type, host.panelTypes.get(type)?.owner)) return { remove() {} };
      host.panelTypes.set(type, { owner, fn });
      host.touch();
      return { remove: track(() => (host.panelTypes.get(type)?.owner === owner && host.panelTypes.delete(type), host.touch())) };
    },
    openPanel(type: string, state?: unknown, opts: { aside?: boolean } = {}) {
      app.navigate({ kind: 'plugin', type, state }, { aside: opts.aside });
    },
    /** a new panel beside the active one */
    createPanel() {
      app.splitPanel();
      return both(panelObject(host, app.activePanel.id));
    },
    getPanels: () => app.ui.get().panels.map((p) => panelObject(host, p.id)),
    getActivePanel: () => panelObject(host, app.activePanel.id),
    setActivePanel(panel: { getId(): string }) {
      const i = app.ui.get().panels.findIndex((p) => p.id === panel?.getId?.());
      if (i >= 0) app.setActivePanel(i);
    },
    closePanel(panel: { getId(): string }) {
      const i = app.ui.get().panels.findIndex((p) => p.id === panel?.getId?.());
      if (i >= 0) app.closePanel(i);
    },
    injectCSS(css: string) {
      const s = document.createElement('style');
      s.dataset.plugin = owner;
      s.textContent = css;
      document.head.appendChild(s);
      return { remove: track(() => s.remove()) };
    },

    // ---- asking and showing ----
    /** a dialog the plugin draws into; Escape, the close button or a click outside closes it */
    openModal(o: { title?: string; width?: number; render: (el: HTMLElement, api: { close(): void }) => void | (() => void); onClose?: () => void }) {
      const id = nid();
      const close = surface({ id, owner, kind: 'modal', title: o.title === undefined ? undefined : String(o.title), width: typeof o.width === 'number' ? o.width : undefined, render: g(`the dialog “${o.title ?? ''}”`, o.render) as never, onClose: o.onClose && g('a dialog closing', o.onClose) });
      return { close };
    },
    /** a layer over the whole window the plugin draws into (a board, a canvas, a reader); Escape closes it */
    openOverlay(o: { label?: string; render: (el: HTMLElement, api: { close(): void }) => void | (() => void); onClose?: () => void }) {
      const id = nid();
      const close = surface({ id, owner, kind: 'overlay', label: o.label === undefined ? undefined : String(o.label), render: g('an overlay', o.render) as never, onClose: o.onClose && g('an overlay closing', o.onClose) });
      return { close };
    },
    /** a list to choose from, filtered as you type; resolves to the chosen item's value, or null */
    pick<T = unknown>(o: { placeholder?: string; items: { label: string; value?: T; icon?: string; description?: string }[] }): Promise<T | null> {
      return new Promise((resolve) => {
        const id = nid();
        const close = surface({ id, owner, kind: 'pick', placeholder: o.placeholder === undefined ? undefined : String(o.placeholder), items: (o.items ?? []).map((it) => ({ label: String(it.label), icon: it.icon, description: it.description === undefined ? undefined : String(it.description), value: it.value === undefined ? it.label : it.value })), resolve: (v) => (close(), resolve(v as T | null)) });
      });
    },
    prompt(o: { title: string; label?: string; placeholder?: string; value?: string; multiline?: boolean }) {
      return promptDialog({ title: o.title, label: o.label, value: o.value, placeholder: o.placeholder, multiline: o.multiline });
    },
    confirm(o: string | { title: string; message?: string; confirmLabel?: string; danger?: boolean }) {
      return confirmDialog(typeof o === 'string' ? { title: o } : o);
    },
    createDropdown(o: { attachedTo: HTMLElement; options: { label: string; icon?: string; onSelected?: () => void }[] }) {
      openMenu(
        o.attachedTo.getBoundingClientRect(),
        o.options.map((x, i) => ({ id: 'd' + i, label: x.label, icon: ti(x.icon), run: g(`the menu entry “${x.label}”`, () => x.onSelected?.()) })),
      );
      return { destroy: () => closeMenu() };
    },
    navigate(target: string, opts: { aside?: boolean } = {}) {
      const p = app.store.page(target) ?? app.store.pageByTitle(target);
      if (p) app.openPage(p.id, opts);
      return !!p;
    },
    /** open search on a query (the same language as {{query}} and view filters) */
    openSearch(q: string, opts: { aside?: boolean } = {}) {
      app.navigate({ kind: 'search', q: String(q ?? '') }, opts);
    },

    // ---- small things ----
    icon(name: string) {
      const i = document.createElement('i');
      i.className = iconClass(name);
      i.setAttribute('aria-hidden', 'true');
      return i;
    },
    createIcon: (name: string) => ui.icon(name),
    createButton(b: { label?: string; icon?: string; onClick?: () => void }) {
      const el = document.createElement('button');
      el.className = 'btn small';
      if (b.icon) el.appendChild(ui.icon(b.icon));
      if (b.label) el.appendChild(document.createTextNode((b.icon ? ' ' : '') + b.label));
      el.onclick = g(`the button “${b.label ?? ''}”`, () => b.onClick?.());
      return el;
    },
    $html(raw: string) {
      const t = document.createElement('template');
      t.innerHTML = raw.trim();
      return (t.content.firstElementChild as HTMLElement) ?? document.createElement('span');
    },
    htmlEscape: (s: string) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!),
    getSpinnerHtml: () => '<i class="ti ti-loader-2 spin" aria-hidden="true"></i>',
    bounce(el: Element) {
      el.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 260, easing: 'ease-out' });
    },
    getThemes: () => [
      { id: 'light', name: 'Light', appearance: 'light' },
      { id: 'dark', name: 'Dark', appearance: 'dark' },
      { id: 'paper', name: 'Paper', appearance: 'light' },
      { id: 'phosphor', name: 'Phosphor', appearance: 'dark' },
    ],
    getCurrentTheme: () => {
      const id = app.ui.get().theme;
      const dark = id === 'dark' || id === 'phosphor';
      return { id, light: dark ? 'light' : id, dark: dark ? id : 'dark', appearance: dark ? 'dark' : 'light' };
    },
    setTheme(id: string) {
      if (!['light', 'dark', 'paper', 'phosphor', 'auto'].includes(id)) return false;
      app.setTheme(id);
      return true;
    },
  };

  // ---------------- data ----------------

  const data = {
    get ws() {
      return app.ws;
    },
    getAllCollections: () => both(app.store.liveCollections().map((c) => collectionObject(c.id))),
    getCollection(nameOrId: string) {
      const c = app.store.collection(nameOrId) ?? app.store.collectionByName(nameOrId);
      return c ? collectionObject(c.id) : null;
    },
    getAllRecords: () => both(app.store.livePages().map((p) => new PluginRecord(p))),
    getRecord: (guid: string) => recordOf(guid),
    getLineItem: (guid: string) => Promise.resolve(lineOf(guid)),
    /** a line by id, now */
    line: (guid: string) => lineOf(guid),
    findRecord(title: string) {
      const p = app.store.pageByTitle(title);
      return p ? new PluginRecord(p) : null;
    },
    createRecord(o: { collection?: string; title: string; properties?: Record<string, unknown>; markdown?: string }) {
      const c = o.collection ? (app.store.collection(o.collection) ?? app.store.collectionByName(o.collection)) : undefined;
      return new PluginRecord(app.ws.createPage({ collectionId: c?.id, title: o.title, props: o.properties, markdown: o.markdown }));
    },
    /** Thymer's: returns the new page's id */
    createNewRecord: (title: string) => data.createRecord({ title }).guid,
    async searchByQuery(q: string, max = 100) {
      const r = app.ws.query(q, { limit: max });
      return { records: r.pages.map((p) => new PluginRecord(p)), lines: r.blocks.map((b) => new PluginLineItem(b)), error: r.error };
    },
    getJournal(date = 'today') {
      const d = /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : (parseDate(date)?.from ?? todayIso());
      return new PluginRecord(app.ws.journal(d, app.me.id));
    },
    getActiveUsers: () => app.members().map((m) => ({ ...m, guid: m.id, getDisplayName: () => m.name, getEmail: () => m.email ?? null, isAdmin: () => m.role === 'admin' || m.role === 'owner', isOwner: () => m.role === 'owner' })),
    getPluginByGuid(guid: string) {
      const p = app.store.plugins.get(guid);
      if (p)
        return {
          guid,
          getGuid: () => guid,
          getName: () => p.name,
          getConfiguration: () => ({ name: p.name, icon: p.icon ?? 'ti-puzzle', description: p.description ?? '', ...(app.store.plugins.get(guid)?.config ?? {}) }),
          getExistingCodeAndConfig: () => ({ code: p.code, css: p.css ?? '', json: app.store.plugins.get(guid)?.config ?? {} }),
          saveConfiguration: (conf: Record<string, unknown>) => (app.ws.untracked(() => app.ws.updatePlugin(guid, { config: conf })), Promise.resolve(true)),
        };
      return app.store.collection(guid) ? collectionObject(guid) : null;
    },
  };

  // ---------------- events ----------------

  const handlers = new Map<string, () => void>();
  /** a handler's id as Thymer returns it (a string), which also carries remove(), as Sage's handles always have */
  const handle = (id: string, off: () => void) => Object.assign(new String(id), { remove: off }) as string & { remove(): void };
  const events = {
    on(name: string, fn: (d: never) => void, opts: { collection?: string; record?: string } = {}) {
      const id = nid();
      const run = g(`its “${name}” listener`, fn as (d: unknown) => void);
      let stop: () => void;
      // `block.*` was Sage's first name for what Thymer calls `lineitem.*`
      const ev = name.replace(/^block\./, 'lineitem.');
      if (name === 'change') stop = app.store.subscribe((c) => run(c));
      else if (ENTITY_EVENT.test(ev)) stop = entityEvents.add({ name: ev, collection: opts.collection ?? collection?.id, record: opts.record, fn: run });
      else if (/^panel\.(navigated|focused|closed)$/.test(name)) stop = panelEvents.add({ name, fn: run, host });
      else {
        const h = (e: Event) => run((e as CustomEvent).detail);
        app.hooks.addEventListener(name, h);
        stop = () => app.hooks.removeEventListener(name, h);
      }
      const off = track(() => (handlers.delete(id), stop()));
      handlers.set(id, off);
      return handle(id, off);
    },
    off(h: unknown) {
      handlers.get(String(h))?.();
    },
  };

  // ---------------- the agent ----------------

  const agent = {
    registerTool(t: { name: string; description: string; inputSchema?: Record<string, unknown>; run: (args: Record<string, unknown>) => unknown }) {
      const name = t.name.replace(/[^a-z0-9_]/gi, '_');
      if (nativeToolNames.has(name)) {
        host.log(owner, 'warn', `The agent tool “${name}” is built into Sage. Choose a different name.`);
        return { remove() {} };
      }
      if (taken('The agent tool', name, host.agentTools.get(name)?.owner)) return { remove() {} };
      const tool: ToolDef & { owner: string } = {
        name,
        description: t.description,
        inputSchema: t.inputSchema ?? { type: 'object', properties: {} },
        owner,
        // the agent is told what went wrong, so it can say so or try something else; the log keeps it too
        run: async (_ws, args) => {
          // Chat binds tools at the start of a turn. The plugin may be disabled or updated as the model replies.
          if (host.agentTools.get(name) !== tool) throw new Error('This plugin tool changed or was disabled. Start a new turn.');
          try {
            return await t.run(args);
          } catch (e) {
            host.log(owner, 'error', (e as Error)?.message ?? String(e), `the agent tool ${name}`, (e as Error)?.stack);
            throw e;
          }
        },
      };
      host.agentTools.set(name, tool);
      host.touch();
      return { remove: track(() => (host.agentTools.get(name) === tool && host.agentTools.delete(name), host.touch())) };
    },
  };

  // ---------------- storage and settings ----------------

  const storage = Object.assign(storageFor(owner, 'workspace'), { user: storageFor(owner, 'user'), device: storageFor(owner, 'device') });

  const defs = () => host.info.get()[owner]?.settings ?? [];
  const settings = {
    /** say what settings there are; Sage draws the form in Settings → Plugins */
    define(schema: unknown) {
      host.defineSettings(owner, schema);
      return settings;
    },
    get: (key: string) => host.settingOf(owner, key),
    set(key: string, value: unknown) {
      const def = defs().find((d) => d.key === key);
      if (def) setSettingValue(owner, def, value);
      return !!def;
    },
    all: (): Record<string, unknown> => Object.fromEntries(defs().filter((d) => d.type !== 'heading').map((d) => [d.key, settingValue(owner, d)])),
    /** called with all the values whenever one changes, on this device or another */
    onChange(fn: (values: Record<string, unknown>) => void) {
      let last = JSON.stringify(settings.all());
      const check = g('settings.onChange', () => {
        const now = JSON.stringify(settings.all());
        if (now === last) return;
        last = now;
        fn(settings.all());
      });
      const offStore = app.store.subscribe((c) => {
        if (c.kinds.has('setting')) check();
      });
      const onDevice = (e: Event) => (e as CustomEvent).detail === owner && check();
      deviceBagChanged.addEventListener('change', onDevice);
      return { remove: track(() => (offStore(), deviceBagChanged.removeEventListener('change', onDevice))) };
    },
  };

  // ---------------- presentations ----------------

  const pageOf = (target?: string | { guid: string } | null) => {
    if (!target) return null;
    const id = typeof target === 'string' ? target : target.guid;
    return app.store.page(id) ?? app.store.pageByTitle(id) ?? null;
  };
  const slides = {
    /** how a page becomes slides, in words */
    rules: SLIDE_RULES,
    /** present a page (a record, an id or a title; default: the one that's open) */
    present: (target?: string | { guid: string } | null, opts: PresentOptions = {}) => present(pageOf(target)?.id ?? null, opts),
    stop: () => stopPresenting({ reveal: true }),
    next: () => nextSlide(),
    prev: () => prevSlide(),
    /** to a slide by its number, from 1 */
    goTo: (number: number) => goToSlide(number - 1),
    isPresenting: () => !!presenting.get(),
    /** what's up now: the deck, the slide and its place; null when nothing is being presented */
    current() {
      const p = presenting.get();
      const deck = currentDeck();
      if (!p || !deck) return null;
      const index = placeIn(deck, p);
      return { deck, slide: deck.slides[index], index, number: index + 1, count: deck.slides.length, step: p.step };
    },
    /** the deck a page presents as, without presenting it */
    getDeck(target?: string | { guid: string } | null, options: Partial<DeckOptions> = {}) {
      const page = pageOf(target) ?? (presenting.get() ? app.store.page(presenting.get()!.pageId) : undefined) ?? recordOf(panelObject(host, app.activePanel.id).pageId)?.page;
      return page ? deckFor(page.id, null, options) : null;
    },
    getThemes: () => [...BUILTIN_THEMES, ...pluginThemes.get()].map((t) => ({ id: t.id, name: t.name, appearance: t.appearance })),
    /** a theme for decks: a name and the custom properties it sets (--dk-bg, --dk-fg, --dk-accent, …), plus CSS if it needs more */
    registerTheme(t: { id: string; name: string; appearance?: 'light' | 'dark'; vars?: Record<string, string>; css?: string }) {
      const theme: DeckTheme = { id: String(t.id), name: String(t.name ?? t.id), appearance: t.appearance, vars: t.vars, owner };
      if (BUILTIN_THEMES.some((x) => x.id === theme.id) || taken('The deck theme', theme.id, pluginThemes.get().find((x) => x.id === theme.id)?.owner)) return { remove() {} };
      pluginThemes.set([...pluginThemes.get().filter((x) => x.id !== theme.id), theme]);
      const css = t.css ? ui.injectCSS(t.css) : null;
      const undo = note('Deck themes', theme.name);
      return { remove: track(() => (pluginThemes.set(pluginThemes.get().filter((x) => !(x.id === theme.id && x.owner === owner))), css?.remove(), undo())) };
    },
    /** how slides of a layout are drawn: render(el, { slide, deck, index, step, live }) may return a cleanup */
    registerLayout(name: string, render: LayoutRender) {
      const set = (fn: (m: Map<string, { owner: string; render: LayoutRender }>) => void) => {
        const map = new Map(pluginLayouts.get().map);
        fn(map);
        pluginLayouts.set({ version: pluginLayouts.get().version + 1, map });
      };
      if (taken('The slide layout', name, pluginLayouts.get().map.get(name)?.owner)) return { remove() {} };
      set((m) => m.set(name, { owner, render: g(`the slide layout “${name}”`, render) as LayoutRender }));
      const undo = note('Slide layouts', name);
      return { remove: track(() => (set((m) => void (m.get(name)?.owner === owner && m.delete(name))), undo())) };
    },
    /** change a deck before it's shown: return a new deck (or nothing, to leave it). Runs on every change to the page. */
    shape(fn: DeckShaper) {
      const entry = { owner, fn };
      deckShapers.set({ version: deckShapers.get().version + 1, list: [...deckShapers.get().list, entry] });
      const undo = note('Deck shaping', 'reshapes decks');
      return { remove: track(() => (deckShapers.set({ version: deckShapers.get().version + 1, list: deckShapers.get().list.filter((x) => x !== entry) }), undo())) };
    },
  };

  // ---------------- a collection's plugin ----------------

  const coll = collection ? collectionObject(collection.id) : null;

  const properties = collection
    ? {
        formula(label: string, fn: FormulaFn) {
          const m = host.formulas.get(collection.id) ?? new Map();
          m.set(label.toLowerCase(), fn);
          host.formulas.set(collection.id, m);
          const undo = note('Formulas', label);
          track(() => (m.delete(label.toLowerCase()), undo()));
        },
        render(label: string, fn: RenderFn) {
          const m = host.renderers.get(collection.id) ?? new Map();
          m.set(label.toLowerCase(), g(`the “${label}” renderer`, fn));
          host.renderers.set(collection.id, m);
          const undo = note('Property renderers', label);
          track(() => (m.delete(label.toLowerCase()), undo()));
        },
        customSort() {},
        populateChoices() {},
      }
    : null;

  const views = collection
    ? {
        register(name: string, factory: ViewFactory) {
          const m = host.views.get(collection.id) ?? new Map();
          m.set(name, factory);
          host.views.set(collection.id, m);
          host.touch();
          const undo = note('Views', name);
          track(() => (m.delete(name), undo(), host.touch()));
        },
        getAll: () => (app.store.collection(collection.id)?.views ?? []).map((v) => ({ name: v.label, guid: v.id, type: v.type, getQuery: () => v.query ?? null })),
        getByName(nameOrGuid: string) {
          return views!.getAll().find((v) => v.guid === nameOrGuid || v.name === nameOrGuid) ?? null;
        },
        getAllRecordsInView: () => both(app.store.pagesIn(collection.id).map((p) => new PluginRecord(p))),
        afterRenderBoardCard() {},
        afterRenderBoardColumn() {},
        afterRenderTableCell() {},
        afterRenderGalleryCard() {},
        afterRenderCalendarEvent() {},
      }
    : null;

  // ---------------- messages between windows ----------------

  /** this.ws: the Workspace API, plus Thymer's broadcast / send / onMessage, which here reach this device's other windows */
  let channel: BroadcastChannel | null = null;
  const chan = () => {
    if (!channel && typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(`${storageNamespace}-plugins-` + app.workspaceId);
      track(() => (channel?.close(), (channel = null)));
    }
    return channel;
  };
  const messaging = {
    broadcast: (msg: { type: string; data?: unknown }) => chan()?.postMessage({ ...msg, fromPluginGuid: owner, fromUserGuid: app.me.id }),
    send: (msg: { type: string; data?: unknown }) => chan()?.postMessage({ ...msg, fromPluginGuid: owner, fromUserGuid: app.me.id }),
    onMessage(cb: (msg: unknown) => void) {
      const run = g('ws.onMessage', (e: MessageEvent) => cb(e.data));
      chan()?.addEventListener('message', run);
      return track(() => chan()?.removeEventListener('message', run));
    },
  };
  const ws = new Proxy({} as typeof app.ws & typeof messaging, {
    get: (_t, k) => (k in messaging ? messaging[k as keyof typeof messaging] : typeof (app.ws as never)[k] === 'function' ? ((app.ws as never)[k] as (...a: unknown[]) => unknown).bind(app.ws) : (app.ws as never)[k]),
  });

  return {
    owner,
    ui,
    data,
    events,
    agent,
    storage,
    settings,
    slides,
    ws,
    window,
    collection: coll,
    properties,
    views,
    track,
    guard: g,
    log: (level: 'info' | 'warn' | 'error', args: unknown[]) => host.log(owner, level, args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : safeJson(a))).join(' ')),
    contributed: () => [...extra.entries()],
  };
}

function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v) ?? String(v);
  } catch {
    return String(v);
  }
}

export type PluginApi = ReturnType<typeof makeApi>;

export function makeBaseClasses(api: PluginApi) {
  const [kind, id] = api.owner.split(/:(.*)/);
  class AppPlugin {
    ui = api.ui;
    data = api.data;
    events = api.events;
    agent = api.agent;
    storage = api.storage;
    settings = api.settings;
    slides = api.slides;
    ws = api.ws;
    window = api.window;
    onLoad(): void | Promise<void> {}
    onUnload(): void {}
    getGuid() {
      return id;
    }
    getWorkspaceGuid() {
      return app.workspaceId;
    }
    getName() {
      return (kind === 'plugin' ? app.store.plugins.get(id)?.name : app.store.collection(id)?.name) ?? '';
    }
    /** the plugin's own configuration: `custom` holds what it was installed with (Thymer's plugin.json) */
    getConfiguration() {
      const p = kind === 'plugin' ? app.store.plugins.get(id) : undefined;
      const config = (p?.config ?? {}) as Record<string, unknown>;
      return { name: this.getName(), icon: p?.icon ?? 'ti-puzzle', description: p?.description ?? '', ...config, custom: (config.custom as Record<string, unknown>) ?? {} };
    }
    /** shown in the plugin's log in Settings → Plugins */
    log(...a: unknown[]) {
      api.log('info', a);
    }
    warn(...a: unknown[]) {
      api.log('warn', a);
    }
    /** run `fn` when the plugin unloads */
    register(fn: () => void) {
      return api.track(fn);
    }
    /** timers and listeners that are cleared when the plugin unloads */
    setInterval(fn: () => void, ms: number) {
      const t = setInterval(api.guard('a timer', fn), ms);
      api.track(() => clearInterval(t));
      return t;
    }
    setTimeout(fn: () => void, ms: number) {
      const t = setTimeout(api.guard('a timer', fn), ms);
      api.track(() => clearTimeout(t));
      return t;
    }
    listen(target: EventTarget, type: string, fn: EventListenerOrEventListenerObject, opts?: boolean | AddEventListenerOptions) {
      const run = typeof fn === 'function' ? (api.guard(`its “${type}” listener`, fn) as EventListener) : fn;
      target.addEventListener(type, run, opts);
      return api.track(() => target.removeEventListener(type, run, opts));
    }
  }
  class CollectionPlugin extends AppPlugin {
    collection = api.collection;
    properties = api.properties;
    views = api.views;
    addCollectionNavigationButton(b: { label?: string; icon?: string; onClick?: (a: unknown) => void }) {
      return api.ui.addCommandPaletteCommand({ label: `${api.collection?.name}: ${b.label ?? 'action'}`, icon: b.icon, onSelected: () => b.onClick?.({ record: api.ui.getActivePanel().getActiveRecord(), panel: api.ui.getActivePanel() }) });
    }
    setSidebarWidget(render: (el: HTMLElement, api: { refresh(): void }) => void | (() => void)) {
      return api.ui.addSidebarWidget({ title: api.collection?.name, render });
    }
    customizeRecordTitle() {}
    customizeSidebarItems() {}
  }
  return { AppPlugin, CollectionPlugin };
}
