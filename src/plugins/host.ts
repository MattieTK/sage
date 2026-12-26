import { storageNamespace } from '../../shared/identity';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { compileFormula } from './formula';
// Plugin runtime. Plugins are JavaScript classes stored in the workspace and synced to every device. They
// run in the app with the access of whoever has it open, like Thymer's, so the host is careful about three
// things: every registration belongs to its plugin and goes when the plugin does (unload, or hot reload
// when the code changes); a plugin that throws takes down its own callback and nothing else; and code this
// person didn't write waits for them to look at it before it runs on this device (docs/plugins.md).
import type { Block, Collection, Page } from '../../shared/types';
import type { ToolDef } from '../../shared/tools';
import { getHotkeyManager, normalizeHotkey, validateHotkey, type Hotkey } from '@tanstack/react-hotkeys';
import { Observable } from '../client/observable';
import { app } from '../client/app';
import { PluginLineItem, PluginRecord, recordOf } from './records';
import { normalizeSettings, settingValue, type SettingDef } from './settings';
import { makeApi, makeBaseClasses, type PluginApi } from './api';

export { PluginLineItem, PluginProperty, PluginRecord } from './records';

// ---------------- what plugins register ----------------

export interface Command {
  id: string;
  label: string;
  icon?: string;
  /** as shown (⌘⇧H) */
  shortcut?: string;
  group?: string;
  owner: string;
  run: () => void;
}

export interface SlashCommand {
  label: string;
  icon?: string;
  description?: string;
  owner: string;
  onSelected: (ctx: SlashContext) => void;
}

export interface SlashContext {
  block: PluginLineItem;
  pageId: string;
  insertText(text: string): void;
  replaceText(text: string): void;
  insertMarkdown(md: string): void;
}

export interface StatusItem {
  id: string;
  owner: string;
  label: string;
  /** markup instead of a label (the plugin's own; shown as given) */
  html?: string | null;
  icon?: string;
  tooltip?: string;
  hidden?: boolean;
  onClick?: () => void;
}

export interface SidebarItem {
  id: string;
  owner: string;
  label: string;
  icon?: string;
  tooltip?: string;
  onClick: () => void;
}

export interface SidebarWidget {
  id: string;
  owner: string;
  title?: string;
  icon?: string;
  render: (el: HTMLElement, api: { refresh(): void }) => void | (() => void);
  version: number;
}

/** an entry a plugin adds to a page's menu or a line's menu */
export interface MenuEntry<T> {
  id: string;
  owner: string;
  label: string;
  icon?: string;
  when?: (target: T) => boolean;
  run: (target: T) => void;
}

export interface PageMenuTarget {
  record: PluginRecord;
}
export interface LineMenuTarget {
  line: PluginLineItem;
  /** the lines the menu acts on: the selection when this line is part of one */
  lines: PluginLineItem[];
  record: PluginRecord | null;
}

export type MacroFn = (el: HTMLElement, arg: string, ctx: { record: PluginRecord | null }) => void | (() => void);
export type PanelFn = (panel: HTMLElement & Record<string, unknown>, state: unknown, api: { navigate: (id: string) => void; close: () => void; setTitle: (t: string) => void }) => void | (() => void);
export type FormulaFn = (ctx: { record: PluginRecord }) => unknown;
export type RenderFn = (ctx: { record: PluginRecord; value: unknown; el: HTMLElement }) => void;
export type CodeRenderFn = (el: HTMLElement, source: string, ctx: { lang: string; blockId: string | null; record: PluginRecord | null }) => unknown;

export interface ViewHooks {
  onLoad?(): void;
  onRefresh?(a: { records: PluginRecord[]; invalidatedGuids: Set<string> | null }): void | Promise<void>;
  onDestroy?(): void;
  onPanelResize?(): void;
  onFocus?(): void;
  onBlur?(): void;
  onKeyboardNavigation?(a: { e: KeyboardEvent }): void;
}
export interface ViewCtx {
  instanceId: string;
  element: HTMLElement;
  collection: { guid: string; name: string };
  getElement(): HTMLElement;
  isDestroyed(): boolean;
  getRecords(): PluginRecord[];
  getAllRecords(): PluginRecord[];
  getRecord(guid: string): PluginRecord | null;
  openRecord(guid: string, opts?: { aside?: boolean }): void;
  openRecordInThisPanel(guid: string): void;
  openRecordInOtherPanel(guid: string): void;
  createRecord(title?: string): string | null;
  supportsCreateRecord(): boolean;
  getRecordTypeName(): string;
  getVisiblePropertyIds(): string[];
  makeWideLayout(): void;
  makeNormalLayout(): void;
  setSortColumn(field: string, dir: 'asc' | 'desc'): void;
  isViewingOldVersion(): boolean;
}
export type ViewFactory = (ctx: ViewCtx) => ViewHooks;

/** something a plugin opens over the app: a dialog, a full-window layer, a list to pick from */
export type Surface =
  | { id: string; owner: string; kind: 'modal'; title?: string; width?: number; render: (el: HTMLElement, api: { close(): void }) => void | (() => void); onClose?: () => void }
  | { id: string; owner: string; kind: 'overlay'; label?: string; render: (el: HTMLElement, api: { close(): void }) => void | (() => void); onClose?: () => void }
  | { id: string; owner: string; kind: 'pick'; placeholder?: string; items: { label: string; value: unknown; icon?: string; description?: string }[]; resolve: (v: unknown) => void };

export interface UIRegistry {
  statusItems: StatusItem[];
  sidebarItems: SidebarItem[];
  widgets: SidebarWidget[];
}

// ---------------- what the app knows about each plugin ----------------

export type PluginState =
  /** loaded and running */
  | 'running'
  /** its code threw while loading */
  | 'error'
  /** someone else wrote the code that's there now: it runs here once this person has looked */
  | 'review'
  /** the last time it loaded on this device the tab never came back: left off until asked to try again */
  | 'skipped'
  /** plugins are off for this tab (safe mode) */
  | 'safe';

export interface LogEntry {
  at: number;
  level: 'error' | 'warn' | 'info';
  /** where it came from: "onLoad", "the command “Say hello”" */
  what?: string;
  message: string;
  stack?: string;
}

export interface PluginInfo {
  state: PluginState;
  /** the latest error, until the plugin reloads */
  error?: string;
  log: LogEntry[];
  settings: SettingDef[];
}

interface Loaded {
  id: string;
  name: string;
  instance: { onUnload?: () => void } | null;
  cleanups: (() => void)[];
  /** unloaded: its code may still be running (an await in onLoad, a timer) */
  dead?: boolean;
  code: string;
  css: string;
  api: PluginApi | null;
}

interface Wanted {
  code: string;
  css: string;
  name: string;
  collection?: Collection;
}

/** The shortcuts Sage itself uses: a plugin's command can't take one, since both would fire. */
export const CORE_HOTKEYS = ['Mod+P', 'Mod+K', 'Mod+J', 'Mod+S', 'Mod+Z', 'Mod+Shift+Z', 'Mod+Shift+F', 'Mod+Shift+A', 'Mod+Shift+O', 'Mod+Shift+J', 'Mod+Alt+P', 'Mod+Alt+M', 'Mod+\\', 'Mod+Shift+\\', 'Mod+Shift+Enter', 'Mod+[', 'Mod+]', 'Mod+/', 'Control+N', 'Alt+N', 'Mod+1', 'Mod+2', 'Mod+3', 'Mod+4', 'Mod+5', 'Mod+6'];

/** A shortcut a plugin may have: one key with ⌘/Ctrl or Alt held (Shift alone would fire while typing). */
const SHORTCUT = /^(?:(?:Mod|Meta|Cmd|Command|Control|Ctrl|Alt|Option|Shift)\+)*(?:Mod|Meta|Cmd|Command|Control|Ctrl|Alt|Option)\+(?:Shift\+)?(?:[a-z0-9]|F\d{1,2}|Enter|Space|Tab|Backspace|Delete|Arrow(?:Up|Down|Left|Right)|Home|End|PageUp|PageDown|[\\[\]/;',.`=-])$/i;

/** a shortcut as the app writes its own: ⌘⇧H on a Mac, Ctrl+Shift+H elsewhere */
function showKeys(keys: string): string {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const parts = keys.split('+').map((k) => k.trim());
  const key = parts.pop() ?? '';
  const has = (...names: string[]) => parts.some((x) => names.includes(x.toLowerCase()));
  const mods = [
    has('control', 'ctrl') || (!mac && has('mod')) ? (mac ? '⌃' : 'Ctrl') : '',
    has('alt', 'option') ? (mac ? '⌥' : 'Alt') : '',
    has('shift') ? (mac ? '⇧' : 'Shift') : '',
    has('meta', 'cmd', 'command') || (mac && has('mod')) ? (mac ? '⌘' : 'Win') : '',
  ].filter(Boolean);
  // the app's own labels put ⌘ first (⌘⇧F)
  if (mac) mods.sort((a, b) => (a === '⌘' ? -1 : b === '⌘' ? 1 : 0));
  const name = key.length === 1 ? key.toUpperCase() : key;
  return mac ? mods.join('') + name : [...mods, name].join('+');
}

const canon = (h: string): string | null => {
  try {
    return String(normalizeHotkey(h as Hotkey)).toLowerCase();
  } catch {
    return null;
  }
};

/** a short, stable fingerprint of a plugin's code: what this device agreed to run */
export function codeHash(code: string, css = ''): string {
  return bytesToHex(sha256(new TextEncoder().encode(JSON.stringify([code, css]))));
}

/** the workspace's custom CSS (Settings → Appearance), reviewed like a plugin's: it can restyle the review itself */
export const WORKSPACE_CSS = 'workspace:css';
export const workspaceCss = (): string => {
  const css = app.store.setting('customCss');
  return typeof css === 'string' ? css : '';
};

/** how many versions of the custom CSS stay approved on a device: undoing a change goes back to one already read */
const CSS_VERSIONS = 10;

const SAFE_KEY = `${storageNamespace}.plugins.safe`;
const LOADING_KEY = `${storageNamespace}.plugins.loading`;

/** this tab, across its reloads (a note it left before a reload is its own) */
function tabId(): string {
  try {
    let id = sessionStorage.getItem(`${storageNamespace}.tab`);
    if (!id) sessionStorage.setItem(`${storageNamespace}.tab`, (id = Math.random().toString(36).slice(2, 10)));
    return id;
  } catch {
    return 'tab';
  }
}

function readJson<T>(storage: Storage, key: string, fallback: T): T {
  try {
    const v = JSON.parse(storage.getItem(key) ?? 'null');
    return v && typeof v === 'object' ? v : fallback;
  } catch {
    return fallback;
  }
}

/** asked for in the address (`?safe_mode=yes`, as Thymer has it, or `?plugins=off`) or kept for this tab */
function safeModeAsked(): boolean {
  try {
    const q = new URLSearchParams(location.search);
    if (/^(yes|1|true|on)$/i.test(q.get('safe_mode') ?? '') || /^(off|0|no)$/i.test(q.get('plugins') ?? '')) sessionStorage.setItem(SAFE_KEY, '1');
    return sessionStorage.getItem(SAFE_KEY) === '1';
  } catch {
    return false;
  }
}

export class PluginHost {
  commands = new Map<string, Command>();
  slashCommands = new Map<string, SlashCommand>();
  macros = new Map<string, { owner: string; fn: MacroFn }>();
  panelTypes = new Map<string, { owner: string; fn: PanelFn }>();
  codeRenderers = new Map<string, { owner: string; render: CodeRenderFn }>();
  agentTools = new Map<string, ToolDef & { owner: string }>();
  pageMenu = new Map<string, MenuEntry<PageMenuTarget>>();
  lineMenu = new Map<string, MenuEntry<LineMenuTarget>>();
  formulas = new Map<string, Map<string, FormulaFn>>(); // collectionId -> label -> fn
  renderers = new Map<string, Map<string, RenderFn>>();
  views = new Map<string, Map<string, ViewFactory>>();
  /** titles custom panels gave themselves, by panel id */
  panelTitles = new Observable<Record<string, string>>({});
  ui = new Observable<UIRegistry>({ statusItems: [], sidebarItems: [], widgets: [] });
  surfaces = new Observable<Surface[]>([]);
  /** bumped whenever what's registered changes, for anything that draws from the maps above */
  version = new Observable(0);
  info = new Observable<Record<string, PluginInfo>>({});
  safe = new Observable<boolean>(safeModeAsked());
  private loaded = new Map<string, Loaded>();
  private formulaCache = new Map<string, (record: PluginRecord) => unknown>();
  private unsub: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private lastToast = new Map<string, number>();
  private asked = new Set<string>();
  private bumping = false;
  /** the custom CSS as of the last sync */
  private css = '';

  record = recordOf;

  slashContext(b: Block): SlashContext {
    return {
      block: new PluginLineItem(b),
      pageId: b.pageId,
      insertText: (t) => {
        const cur = app.store.block(b.id);
        if (cur) app.ws.updateBlock(b.id, { text: (cur.text ?? '') + t });
      },
      replaceText: (t) => app.ws.updateBlock(b.id, { text: t }),
      insertMarkdown: (md) => app.ws.insertMarkdown(b.pageId, md, { parentId: b.parentId, after: b.id }),
    };
  }

  // ---------------- lifecycle ----------------

  start() {
    this.stop();
    this.safe.set(safeModeAsked());
    this.noteHang();
    this.sync();
    this.unsub = app.store.subscribe((c) => {
      if (!c.kinds.has('plugin') && !c.kinds.has('collection') && workspaceCss() === this.css) return;
      if (this.timer) clearTimeout(this.timer);
      this.timer = setTimeout(() => this.sync(), 300);
    });
  }

  stop() {
    this.unsub?.();
    this.unsub = null;
    if (this.timer) clearTimeout(this.timer);
    for (const id of [...this.loaded.keys()]) this.unload(id);
    this.info.set({});
    this.asked.clear();
  }

  /** run without plugins in this tab (or with them again): the way out when one misbehaves */
  setSafeMode(on: boolean) {
    try {
      if (on) sessionStorage.setItem(SAFE_KEY, '1');
      else sessionStorage.removeItem(SAFE_KEY);
    } catch {
      /* private mode: it lasts until the next start */
    }
    this.safe.set(on);
    for (const id of [...this.loaded.keys()]) this.unload(id);
    this.sync();
  }

  /** every plugin and collection with code the workspace wants running, by owner id */
  private wanted(): Map<string, Wanted> {
    const want = new Map<string, Wanted>();
    // oldest first, on every device: when two plugins want the same shortcut or macro name, the same one has it everywhere
    const plugins = [...app.store.plugins.values()].filter((p) => !p.deleted && p.enabled).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
    for (const p of plugins) want.set('plugin:' + p.id, { code: p.code ?? '', css: p.css ?? '', name: p.name });
    for (const c of app.store.liveCollections()) if (c.code?.trim() || c.css?.trim()) want.set('coll:' + c.id, { code: c.code ?? '', css: c.css ?? '', name: c.name, collection: c });
    if (workspaceCss().trim()) want.set(WORKSPACE_CSS, { code: '', css: workspaceCss(), name: 'Custom CSS' });
    return want;
  }

  /** load, unload and reload to match the store, leaving what hasn't changed running */
  sync() {
    this.css = workspaceCss();
    const want = this.wanted();
    for (const id of [...this.loaded.keys()]) {
      const w = want.get(id);
      const l = this.loaded.get(id)!;
      if (!w || w.code !== l.code || w.css !== l.css) this.unload(id);
    }
    this.info.set(Object.fromEntries(Object.entries(this.info.get()).filter(([id]) => want.has(id))));
    const waiting: string[] = [];
    const skips = this.skips();
    for (const [id, w] of want) {
      if (this.loaded.has(id)) continue;
      const hash = codeHash(w.code, w.css);
      const held: PluginState | null = this.safe.get() ? 'safe' : skips[id] === hash ? 'skipped' : !this.isTrusted(id, hash) ? 'review' : null;
      if (held) {
        this.patchInfo(id, { state: held, error: undefined, settings: [] });
        if (held === 'review' && !this.asked.has(id + hash)) (this.asked.add(id + hash), waiting.push(w.name));
      } else this.load(id, w);
    }
    this.formulaCache.clear();
    this.version.set((v) => v + 1);
    if (waiting.length)
      app.toast({
        title: waiting.length === 1 ? `“${waiting[0]}” is waiting for you to review it` : `${waiting.length} things are waiting for you to review them`,
        message: 'Review the saved code and CSS before running this version.',
        ttl: 9000,
        action: { label: 'Review', run: () => app.navigate({ kind: 'settings', tab: 'plugins' }) },
      });
  }

  /** registrations made after loading (after an await, from a callback) reach what draws them too */
  touch() {
    if (this.bumping) return;
    this.bumping = true;
    queueMicrotask(() => {
      this.bumping = false;
      this.version.set((v) => v + 1);
    });
  }

  private patchInfo(id: string, patch: Partial<PluginInfo>) {
    const cur = this.info.get()[id] ?? { state: 'running' as PluginState, log: [], settings: [] };
    this.info.set({ ...this.info.get(), [id]: { ...cur, ...patch } });
  }

  private unload(id: string) {
    const l = this.loaded.get(id);
    if (!l) return;
    try {
      l.instance?.onUnload?.();
    } catch (e) {
      console.error(`[plugin ${l.name}] onUnload`, e);
    }
    // from here on, anything its code registers (after an await, from a timer) is taken straight back
    l.dead = true;
    for (const c of l.cleanups.splice(0).reverse()) {
      try {
        c();
      } catch (e) {
        console.error(e);
      }
    }
    this.loaded.delete(id);
  }

  private load(id: string, w: Wanted) {
    const l: Loaded = { id, name: w.name, instance: null, cleanups: [], code: w.code, css: w.css, api: null };
    this.loaded.set(id, l);
    this.patchInfo(id, { state: 'running', error: undefined, settings: [] });
    // (the app draws the workspace's own, from its first paint and after every other style)
    if (w.css.trim() && id !== WORKSPACE_CSS) {
      const style = document.createElement('style');
      style.dataset.plugin = id;
      style.textContent = w.css;
      document.head.appendChild(style);
      l.cleanups.push(() => style.remove());
    }
    if (!w.code.trim()) return;
    // a plugin that never returns from loading (a loop, a blocking call) would do it again on every start:
    // what was loading is noted until it's through, and found still noted the next time
    try {
      localStorage.setItem(LOADING_KEY, JSON.stringify({ ws: app.workspaceId, id, hash: codeHash(w.code, w.css), tab: tabId(), at: Date.now() }));
    } catch {
      /* no storage: no guard */
    }
    try {
      const api = makeApi(this, id, l, w.collection);
      l.api = api;
      const Base = makeBaseClasses(api);
      const src = w.code.replace(/^\s*export\s+(default\s+)?/m, '');
      const factory = new Function(
        'AppPlugin',
        'CollectionPlugin',
        'DynCollectionPlugin',
        'JournalCorePlugin',
        'PLUGIN_LINE_ITEM_TYPE_ARTIFACT',
        'PROP_TYPE_ARTIFACT',
        // (browsers have a global `Plugin` of their own, which isn't the class the code was meant to define)
        `"use strict";\n${src}\n;return typeof Plugin !== 'undefined' && Plugin !== globalThis.Plugin ? Plugin : null;`,
      );
      const Cls = factory(Base.AppPlugin, Base.CollectionPlugin, Base.CollectionPlugin, Base.CollectionPlugin, 'artifact', 'artifact');
      if (!Cls) throw new Error('Plugin code must define `class Plugin extends AppPlugin`');
      const inst = new Cls();
      l.instance = inst;
      const r = inst.onLoad?.();
      if (r && typeof r.catch === 'function') r.catch((e: Error) => this.fail(id, e));
    } catch (e) {
      this.fail(id, e as Error);
    } finally {
      try {
        localStorage.removeItem(LOADING_KEY);
      } catch {
        /* nothing was noted */
      }
    }
  }

  private fail(id: string, e: Error) {
    this.report(id, e, 'onLoad', { quiet: true });
    this.patchInfo(id, { state: 'error' });
  }

  // ---------------- errors and the log ----------------

  /** a plugin's own name, for messages */
  nameOf(owner: string): string {
    const l = this.loaded.get(owner);
    if (l) return l.name;
    if (owner === WORKSPACE_CSS) return 'Custom CSS';
    const [kind, id] = owner.split(/:(.*)/);
    return (kind === 'plugin' ? app.store.plugins.get(id)?.name : app.store.collection(id)?.name) ?? 'A plugin';
  }

  log(owner: string, level: LogEntry['level'], message: string, what?: string, stack?: string) {
    const cur = this.info.get()[owner];
    const log = [...(cur?.log ?? []), { at: Date.now(), level, what, message, stack }].slice(-60);
    this.patchInfo(owner, { log, ...(level === 'error' ? { error: what ? `${message} (in ${what})` : message } : {}) });
  }

  /**
   * Something a plugin did threw. It's kept in that plugin's log and shown on its row in Settings; the first
   * time in a while, a toast says so, since the thing the person asked for didn't happen.
   */
  report(owner: string, e: unknown, what?: string, o: { quiet?: boolean } = {}) {
    const err = e instanceof Error ? e : new Error(typeof e === 'string' ? e : 'Unknown error');
    // a write refused because this person can only read: the app's own notice says so, once in a while
    if (err.name === 'ReadOnlyError') return void setTimeout(() => void Promise.reject(err));
    console.error(`[plugin ${this.nameOf(owner)}]${what ? ' ' + what : ''}`, e);
    this.log(owner, 'error', err.message, what, err.stack);
    const last = this.lastToast.get(owner) ?? 0;
    if (o.quiet || Date.now() - last < 60_000) return;
    this.lastToast.set(owner, Date.now());
    app.toast({ title: `“${this.nameOf(owner)}” ran into a problem`, message: err.message, kind: 'error', ttl: 7000, action: { label: 'Details', run: () => app.navigate({ kind: 'settings', tab: 'plugins' }) } });
  }

  /** a plugin's callback, made safe to call from the app: what it throws (now or later) is the plugin's problem only */
  guard<A extends unknown[], R>(owner: string, what: string, fn: (...a: A) => R): (...a: A) => R | undefined {
    return (...a: A) => {
      try {
        const r = fn(...a);
        if (r && typeof (r as unknown as Promise<unknown>).then === 'function') (r as unknown as Promise<unknown>).then(undefined, (e) => this.report(owner, e, what));
        return r;
      } catch (e) {
        this.report(owner, e, what);
        return undefined;
      }
    };
  }

  // ---------------- review before it runs ----------------

  private trustKey() {
    return `${storageNamespace}.plugins.trust.v2.` + app.me.id + '.' + app.workspaceId;
  }
  private skipKey() {
    return `${storageNamespace}.plugins.skip.` + app.workspaceId;
  }
  private skips(): Record<string, string> {
    return readJson(localStorage, this.skipKey(), {});
  }

  // Synced author and enablement fields never grant permission to execute code.
  private isTrusted(owner: string, hash: string): boolean {
    return this.approvals(owner).includes(hash);
  }

  /** the versions agreed to, newest first: one for a plugin, whose older code may be what was fixed */
  private approvals(owner: string): string[] {
    return String(readJson<Record<string, string>>(localStorage, this.trustKey(), {})[owner] ?? '').split(' ').filter(Boolean);
  }

  private approve(owner: string, hash: string) {
    const kept = [hash, ...this.approvals(owner).filter((h) => h !== hash)].slice(0, owner === WORKSPACE_CSS ? CSS_VERSIONS : 1);
    try {
      localStorage.setItem(this.trustKey(), JSON.stringify({ ...readJson<Record<string, string>>(localStorage, this.trustKey(), {}), [owner]: kept.join(' ') }));
    } catch {
      /* no storage: it asks again next time */
    }
  }

  /** whether this person has agreed to this custom CSS on this device (there's nothing to agree to in none) */
  approvedCss(css: string): boolean {
    return !css.trim() || this.isTrusted(WORKSPACE_CSS, codeHash('', css));
  }

  /** whether the workspace's custom CSS may be drawn: agreed to on this device, and not in safe mode */
  mayStyle(css: string): boolean {
    return !!css.trim() && !this.safe.get() && this.approvedCss(css);
  }

  /** this person has looked at the code that's there now: run it on this device */
  trust(owner: string, reviewed: string) {
    const w = this.wanted().get(owner);
    if (!w) return;
    const hash = codeHash(w.code, w.css);
    if (hash !== reviewed) return;
    this.approve(owner, hash);
    const skips = this.skips();
    if (skips[owner]) {
      delete skips[owner];
      localStorage.setItem(this.skipKey(), JSON.stringify(skips));
    }
    this.sync();
  }

  /** the tab didn't come back from loading a plugin last time: leave that one off here until asked */
  private noteHang() {
    try {
      const was = readJson<{ ws?: string; id?: string; hash?: string; tab?: string; at?: number }>(localStorage, LOADING_KEY, {});
      if (!was.id || !was.hash) return;
      // another window's note, just written, is that window loading the plugin right now, not a hang
      if (was.tab !== tabId() && Date.now() - (was.at ?? 0) < 15_000) return;
      localStorage.removeItem(LOADING_KEY);
      if (was.ws !== app.workspaceId) return;
      localStorage.setItem(this.skipKey(), JSON.stringify({ ...this.skips(), [was.id]: was.hash }));
    } catch {
      /* no storage: nothing was noted */
    }
  }

  // ---------------- what the app asks of plugins ----------------

  /** a shortcut for a plugin's command; refused (and logged) when Sage or another plugin has it */
  bindShortcut(owner: string, keys: string, what: string, run: () => void): { shown: string; remove: () => void } | null {
    const want = SHORTCUT.test(keys.trim()) ? canon(keys.trim()) : null;
    let ok = !!want;
    try {
      ok = ok && validateHotkey(keys.trim() as Hotkey).valid !== false;
    } catch {
      ok = false;
    }
    if (!want || !ok) {
      this.log(owner, 'warn', `“${keys}” isn’t a shortcut Sage can use: write one key with Mod, Control or Alt, like Mod+Shift+H.`, what);
      return null;
    }
    if (CORE_HOTKEYS.some((k) => canon(k) === want)) {
      this.log(owner, 'warn', `${keys} is one of Sage’s own shortcuts, so ${what} has none.`, what);
      return null;
    }
    const taken = this.shortcuts.get(want);
    if (taken && taken !== owner) {
      this.log(owner, 'warn', `${keys} is already used by “${this.nameOf(taken)}”, so ${what} has none.`, what);
      return null;
    }
    this.shortcuts.set(want, owner);
    const handle = getHotkeyManager().register(keys as Hotkey, () => run(), { ignoreInputs: false });
    return {
      shown: showKeys(keys.trim()),
      remove: () => {
        handle.unregister();
        if (this.shortcuts.get(want) === owner) this.shortcuts.delete(want);
      },
    };
  }
  private shortcuts = new Map<string, string>();

  /** compute a formula field for a page (collection plugin formula, or the field's restricted expression) */
  formula(c: Collection, label: string, expr: string | undefined, page: Page): unknown {
    const fn = this.formulas.get(c.id)?.get(label.toLowerCase());
    const rec = new PluginRecord(page);
    try {
      if (fn) return fn({ record: rec });
      if (!expr) return null;
      let f = this.formulaCache.get(expr);
      if (!f) {
        f = compileFormula(expr);
        this.formulaCache.set(expr, f);
      }
      return f(rec);
    } catch {
      return '#ERR';
    }
  }

  allAgentTools(): ToolDef[] {
    return [...this.agentTools.values()];
  }

  /** the entries plugins add to a page's menu, for this page */
  pageMenuItems(page: Page): { id: string; label: string; icon: string; run: () => void }[] {
    const target = { record: new PluginRecord(page) };
    return [...this.pageMenu.values()].filter((m) => this.guard(m.owner, `the menu entry “${m.label}”`, () => !m.when || m.when(target))() === true).map((m) => ({ id: 'plugin:' + m.id, label: m.label, icon: m.icon ?? 'ti-puzzle', run: () => m.run(target) }));
  }

  /** the entries plugins add to a line's menu, for this line (and the selection it's part of) */
  lineMenuItems(b: Block, lines: Block[]): { id: string; label: string; icon: string; run: () => void }[] {
    const target = { line: new PluginLineItem(b), lines: lines.map((x) => new PluginLineItem(x)), record: recordOf(b.pageId) };
    return [...this.lineMenu.values()].filter((m) => this.guard(m.owner, `the menu entry “${m.label}”`, () => !m.when || m.when(target))() === true).map((m) => ({ id: 'plugin:' + m.id, label: m.label, icon: m.icon ?? 'ti-puzzle', run: () => m.run(target) }));
  }

  /** what a plugin has registered, in words, for its row in Settings */
  contributions(owner: string): { kind: string; names: string[] }[] {
    const out: { kind: string; names: string[] }[] = [];
    const add = (kind: string, names: string[]) => names.length && out.push({ kind, names });
    const ui = this.ui.get();
    add('Commands', [...this.commands.values()].filter((c) => c.owner === owner).map((c) => (c.shortcut ? `${c.label} (${c.shortcut})` : c.label)));
    add('Slash commands', [...this.slashCommands.values()].filter((c) => c.owner === owner).map((c) => '/' + c.label));
    add('Page menu', [...this.pageMenu.values()].filter((c) => c.owner === owner).map((c) => c.label));
    add('Line menu', [...this.lineMenu.values()].filter((c) => c.owner === owner).map((c) => c.label));
    add('Macros', [...this.macros].filter(([, m]) => m.owner === owner).map(([n]) => `{{${n}}}`));
    add('Code blocks', [...this.codeRenderers].filter(([, m]) => m.owner === owner).map(([n]) => n));
    add('Panels', [...this.panelTypes].filter(([, m]) => m.owner === owner).map(([n]) => n));
    add('Agent tools', [...this.agentTools.values()].filter((t) => t.owner === owner).map((t) => t.name));
    add('Status bar', ui.statusItems.filter((s) => s.owner === owner).map((s) => s.label || s.tooltip || 'item'));
    add('Sidebar', [...ui.sidebarItems.filter((s) => s.owner === owner).map((s) => s.label), ...ui.widgets.filter((s) => s.owner === owner).map((s) => s.title || 'widget')]);
    const l = this.loaded.get(owner);
    for (const [kind, names] of l?.api?.contributed() ?? []) add(kind, names);
    return out;
  }

  /** a setting's value for a plugin, as the plugin reads it */
  settingOf(owner: string, key: string): unknown {
    const def = this.info.get()[owner]?.settings.find((d) => d.key === key);
    return def ? settingValue(owner, def) : undefined;
  }

  defineSettings(owner: string, input: unknown) {
    this.patchInfo(owner, { settings: normalizeSettings(input) });
  }
}

export const pluginHost = new PluginHost();
(window as unknown as { pluginHost: PluginHost }).pluginHost = pluginHost;
