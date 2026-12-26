// Page property edits are ordinary LWW fields on the wire. The complete props map
// alongside them is for older clients, which don't understand the individual keys.
// A props-only write from an older client still replaces the map (including clears).
import type { EntityState } from './store';
import type { Op } from './types';

type Fields = Record<string, unknown>;
export const propField = (name: string) => 'prop:' + name;
export const isProp = (name: string) => name.startsWith('prop:');
export const propName = (field: string) => field.slice(5);

export function fieldValue(k: string, entity: Fields | undefined, field: string) {
  if (k !== 'page' || !isProp(field)) return entity?.[field];
  const props = entity?.props as Fields | undefined;
  const key = propName(field);
  return props && Object.hasOwn(props, key) ? props[key] : null;
}

/**
 * propsBase dates the last whole-map write. It also dates every key absent
 * from that map, so a delayed patch can't resurrect a deleted property.
 * props dates the full projection, for readers that only know that field.
 */
export function mergeProps(s: EntityState, prev: Fields | undefined, clocks: Record<string, string>, snapshot = false): Fields | undefined {
  const edits = Object.keys(s.f).filter(isProp);
  let latest = '';
  for (const field of edits) if (s.c[field] > latest) latest = s.c[field];
  // An old reader can have retained the extra fields before writing its
  // own replacement. Its newer props clock then supersedes the old marker.
  let base: string | undefined;
  if ('props' in s.f) {
    if (s.c.props > latest) base = s.c.props;
    else if ('propsBase' in s.f) base = s.c.propsBase;
    else if (snapshot && latest && s.c.props === latest && Object.keys(s.f.props ?? {}).some(name => !(propField(name) in s.f))) {
      // A pre-upgrade cache may have received individual edits before ever
      // seeing a new snapshot. Preserve its untouched keys below any real clock.
      base = '0000000000000-0000-legacy';
    }
  }
  let next: Map<string, unknown> | undefined;
  if (base && base > (clocks.propsBase ?? '')) {
    next = new Map(Object.entries(s.f.props ?? {}));
    clocks.propsBase = base;
    clocks.props = clocks.props > base ? clocks.props : base;
    for (const field of Object.keys(clocks)) {
      if (!isProp(field)) continue;
      if (clocks[field] <= base) {
        delete clocks[field];
        continue;
      }
      const value = fieldValue('page', prev, field);
      if (value == null) next.delete(propName(field));
      else next.set(propName(field), value);
    }
  }
  for (const field of edits) {
    const t = s.c[field];
    if (!t || t <= (clocks[field] ?? clocks.propsBase ?? '')) continue;
    next ??= new Map(Object.entries(prev?.props ?? {}));
    if (s.f[field] == null) next.delete(propName(field));
    else next.set(propName(field), s.f[field]);
    clocks[field] = t;
    clocks.props = clocks.props > t ? clocks.props : t;
  }
  // Make serialized state independent of delivery order.
  if (next) return Object.fromEntries([...next.keys()].sort().map(key => [key, next.get(key)]));
}

/** Rewind and actor rollback replay fields in arrival order. Give them only
 * the properties actually changed by each op, including in legacy logs. */
export function propertyLog() {
  const pages = new Map<string, { props: Fields; c: Record<string, string> }>();
  return (k: string, id: string, f: Fields, t: string): Fields => {
    if (k !== 'page' || !('props' in f || Object.keys(f).some(isProp))) return f;
    const page = pages.get(id) ?? { props: {}, c: {} };
    const c = Object.fromEntries(Object.keys(f).map(key => [key, t]));
    const props = mergeProps({ k, id, f, c }, page, page.c);
    const patch = Object.fromEntries(Object.entries(f).filter(([key]) => !isProp(key) && key !== 'props' && key !== 'propsBase'));
    if (props) {
      for (const name of new Set([...Object.keys(page.props), ...Object.keys(props)])) {
        const field = propField(name);
        const value = fieldValue(k, { props }, field);
        if (value !== fieldValue(k, page, field)) patch[field] = value;
      }
      // A log fragment (e.g. after a rewind) may start with a clear.
      for (const key of Object.keys(f)) if (isProp(key) && page.c[key] === t) patch[key] = f[key];
      pages.set(id, { props, c: page.c });
    }
    return patch;
  };
}

/** Imported snapshots may contain many property clocks. Broadcasting every key
 * at the newest clock would cause live clients to reject valid delayed edits. */
export function pageOps(s: EntityState, actor: string): Op[] {
  const byTime = new Map<string, Fields>();
  for (const [key, value] of Object.entries(s.f)) {
    if (key === 'props') continue;
    const t = s.c[key];
    const f = byTime.get(t) ?? {};
    // Keep the complete compatibility projection only on the last edit.
    if (key === 'propsBase') {
      f.props = Object.fromEntries(Object.entries(s.f.props ?? {}).filter(([name]) => !(propField(name) in s.c)));
    } else if (isProp(key) && t === s.c.props) f.props = s.f.props;
    if (key !== 'propsBase') f[key] = value;
    byTime.set(t, f);
  }
  return [...byTime.keys()].sort().map(t => ({ k: s.k, id: s.id, f: byTime.get(t)!, t, a: actor }));
}
