// Coalescing a run of ops before they're stored or sent.
import type { Op } from './types';
import { BASE_KINDS, validKind } from './types';
import { isProp } from './page-props';
import type { EntityState } from './store';

/**
 * Whether something off the wire is an op a replica can take. Its kind only has to be a valid name, not one
 * this build knows: a newer build's entities are stored and passed on as they are (shared/types.ts). An op
 * dropped here never reaches the workspace; the sender is told so (`refused` in shared/protocol.ts).
 */
export function validOp(o: Op): boolean {
  return !!o && validKind(o.k) && typeof o.id === 'string' && o.id.length > 0 && o.id.length < 100 && typeof o.t === 'string' && /^\d{13}-[0-9a-z]{4}-/.test(o.t) && !!o.f && typeof o.f === 'object' && !Array.isArray(o.f);
}

/**
 * What of a batch (ops or states) an app may be sent: everything, if it said it keeps kinds it doesn't know;
 * otherwise only the kinds every build has always known. An app that old would throw on anything else, and
 * it fetches the whole workspace again the first time it runs a build that keeps them (src/client/sync.ts).
 */
export function forApp<T extends { k: string }>(items: T[], keepsAnyKind: boolean): T[] {
  return keepsAnyKind || items.every((x) => BASE_KINDS.includes(x.k)) ? items : items.filter((x) => BASE_KINDS.includes(x.k));
}

/**
 * Drop what later ops in the run overwrite anyway. Every field merges last-writer-wins on its own clock, so a
 * field set by an op with a later clock on the same entity makes the earlier write of that field moot: the
 * earlier op keeps only the fields nothing later sets, and goes when none are left. Typing a line is one op
 * per keystroke, each carrying the whole line (and a touch of its page); a run of them comes out as one op
 * per entity. Writes by different actors are kept apart so each stays attributed.
 *
 * Applying the result gives the same state as applying every op, in any order.
 */
export function coalesceOps(ops: Op[]): Op[] {
  if (ops.length < 2) return ops;
  // walking backwards: the fields a later op by the same actor has already claimed, per entity
  const later = new Map<string, { t: string; fields: Set<string> }[]>();
  const out: Op[] = [];
  for (let i = ops.length - 1; i >= 0; i--) {
    const op = ops[i];
    // A creation or legacy whole-map write supplies the baseline for later property
    // edits. Their compatibility projection cannot replace that baseline.
    if (op.k === 'page' && 'props' in op.f && !Object.keys(op.f).some(isProp)) {
      out.push(op);
      continue;
    }
    const key = `${op.k}:${op.id}:${op.a ?? ''}`;
    const claims = later.get(key) ?? [];
    const covered = (f: string) => claims.some((c) => c.t > op.t && c.fields.has(f));
    const names = Object.keys(op.f);
    const kept = names.filter((f) => !covered(f));
    if (kept.length) {
      out.push(kept.length === names.length ? op : { ...op, f: Object.fromEntries(kept.map((f) => [f, op.f[f]])) });
      claims.push({ t: op.t, fields: new Set(kept) });
      later.set(key, claims);
    }
  }
  return out.reverse();
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// These names are used as dictionary keys in replica clocks. Treat unknown entity
// kinds like known kinds so a newer device can still sync through an older server.
export function fields(value: unknown): value is Record<string, unknown> {
  return record(value) && Object.keys(value).every(key => !Object.hasOwn(Object.prototype, key) && key !== 'prototype');
}

export function timestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{13}-[0-9a-z]{4}-[\w-]{1,100}$/.test(value);
}

/** whether something is a list of entity states: an export, or a workspace made on a device */
export function validImport(states: unknown): states is EntityState[] {
  return Array.isArray(states) && states.every(s => {
    if (!record(s) || !validKind(s.k) || typeof s.id !== 'string' || !s.id) return false;
    const { f, c } = s;
    return fields(f) && fields(c) && Object.keys(f).every(key => Object.hasOwn(c, key) && timestamp(c[key]));
  });
}
