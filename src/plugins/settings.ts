import { storageNamespace } from '../../shared/identity';
// A plugin's settings: it declares what it has (`this.settings.define([...])`), Sage draws the form in
// Settings → Plugins and keeps the values. Each setting says where its value lives:
//   workspace  with the workspace, the same for every member (the default)
//   user       with the workspace, one value per person, on all their devices
//   device     on this device only, never synced: where a key or a token belongs, since everything in a
//              workspace is readable by all its members
import { app } from '../client/app';

export type SettingScope = 'workspace' | 'user' | 'device';
export type SettingType = 'text' | 'longtext' | 'number' | 'toggle' | 'select' | 'secret' | 'color' | 'page' | 'collection' | 'heading';

export interface SettingDef {
  key: string;
  type: SettingType;
  label: string;
  description?: string;
  default?: unknown;
  placeholder?: string;
  /** select: the choices */
  options?: { value: string; label: string }[];
  /** number */
  min?: number;
  max?: number;
  step?: number;
  scope: SettingScope;
}

const TYPES: readonly SettingType[] = ['text', 'longtext', 'number', 'toggle', 'select', 'secret', 'color', 'page', 'collection', 'heading'];

/** What a plugin passed to define(), made safe to draw: unknown types read as text, a secret stays on the device. */
export function normalizeSettings(input: unknown): SettingDef[] {
  if (!Array.isArray(input)) return [];
  const out: SettingDef[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const type = (TYPES as readonly unknown[]).includes(r.type) ? (r.type as SettingType) : r.type === 'boolean' || r.type === 'checkbox' ? 'toggle' : r.type === 'enum' || r.type === 'dropdown' ? 'select' : r.type === 'password' ? 'secret' : r.type === 'string' || r.type === 'textfield' ? 'text' : 'text';
    const key = typeof r.key === 'string' && r.key ? r.key : type === 'heading' ? `heading:${out.length}` : '';
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const options = (Array.isArray(r.options) ? r.options : Array.isArray(r.enumChoices) ? r.enumChoices : [])
      .map((o: unknown) => (o && typeof o === 'object' ? { value: String((o as { value?: unknown }).value ?? (o as { label?: unknown }).label ?? ''), label: String((o as { label?: unknown }).label ?? (o as { value?: unknown }).value ?? '') } : { value: String(o), label: String(o) }))
      .filter((o: { value: string }) => o.value !== '');
    const asked = r.scope === 'user' || r.scope === 'device' || r.scope === 'workspace' ? r.scope : undefined;
    out.push({
      key,
      type,
      label: String(r.label ?? r.title ?? key),
      description: typeof r.description === 'string' ? r.description : undefined,
      default: r.default,
      placeholder: typeof r.placeholder === 'string' ? r.placeholder : undefined,
      options: type === 'select' ? options : undefined,
      min: typeof r.min === 'number' ? r.min : undefined,
      max: typeof r.max === 'number' ? r.max : undefined,
      step: typeof r.step === 'number' ? r.step : undefined,
      // a secret never leaves the device, whatever the plugin asked for
      scope: type === 'secret' ? 'device' : (asked ?? 'workspace'),
    });
  }
  return out;
}

/** a value as its type would have it, or the default when it can't be */
export function coerceSetting(def: SettingDef, v: unknown): unknown {
  if (v === undefined || v === null) return def.default ?? (def.type === 'toggle' ? false : def.type === 'number' ? null : '');
  switch (def.type) {
    case 'toggle':
      return v === true || v === 'true';
    case 'number': {
      const n = typeof v === 'number' ? v : Number(v);
      if (v === '' || Number.isNaN(n)) return def.default ?? null;
      return Math.min(def.max ?? Infinity, Math.max(def.min ?? -Infinity, n));
    }
    case 'select':
      return def.options?.some((o) => o.value === String(v)) ? String(v) : (def.default ?? def.options?.[0]?.value ?? '');
    default:
      return typeof v === 'string' ? v : String(v);
  }
}

// ---------------- where values live ----------------

export type Bag = Record<string, unknown>;

const workspaceKey = (owner: string) => 'pluginstore:' + owner;
const userKey = (owner: string) => `pluginstore:${owner}:${app.me.id}`;
const deviceKey = (owner: string) => `${storageNamespace}.plugin.${app.workspaceId}.${owner}`;

export function readBag(owner: string, scope: SettingScope): Bag {
  if (scope === 'device') {
    try {
      const v = JSON.parse(localStorage.getItem(deviceKey(owner)) ?? '{}');
      return v && typeof v === 'object' ? v : {};
    } catch {
      return {};
    }
  }
  const v = app.store.setting<Bag>(scope === 'user' ? userKey(owner) : workspaceKey(owner));
  return v && typeof v === 'object' ? v : {};
}

/** device changes, which the store doesn't carry: plugins and the settings form listen here */
export const deviceBagChanged = new EventTarget();

export function writeBag(owner: string, scope: SettingScope, patch: Bag) {
  const next = { ...readBag(owner, scope) };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete next[k];
    else next[k] = v;
  }
  if (scope === 'device') {
    try {
      localStorage.setItem(deviceKey(owner), JSON.stringify(next));
    } catch {
      // storage full or blocked: the value lasts as long as the tab
    }
    deviceBagChanged.dispatchEvent(new CustomEvent('change', { detail: owner }));
    return;
  }
  // a preference isn't an edit to a page: it never lands on the undo stack
  app.ws.untracked(() => app.ws.setSetting(scope === 'user' ? userKey(owner) : workspaceKey(owner), next));
}

/** a plugin's own key-value store in one scope (this.storage, this.storage.user, this.storage.device) */
export function storageFor(owner: string, scope: SettingScope) {
  return {
    get: (key: string) => readBag(owner, scope)[key],
    set: (key: string, value: unknown) => writeBag(owner, scope, { [key]: value }),
    remove: (key: string) => writeBag(owner, scope, { [key]: undefined }),
    keys: () => Object.keys(readBag(owner, scope)),
    all: () => ({ ...readBag(owner, scope) }),
  };
}

/** settings values sit under one key of each scope's store, apart from what the plugin keeps there itself */
const SETTINGS = '$settings';

export function settingValue(owner: string, def: SettingDef): unknown {
  const bag = readBag(owner, def.scope)[SETTINGS];
  return coerceSetting(def, bag && typeof bag === 'object' ? (bag as Bag)[def.key] : undefined);
}

export function setSettingValue(owner: string, def: SettingDef, value: unknown) {
  const bag = readBag(owner, def.scope)[SETTINGS];
  writeBag(owner, def.scope, { [SETTINGS]: { ...(bag && typeof bag === 'object' ? (bag as Bag) : {}), [def.key]: coerceSetting(def, value) } });
}
