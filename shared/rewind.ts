// Workspace Rewind: roll a workspace back to an earlier point in time from its op log, and undo the
// last rewind (merging or discarding edits made afterwards). Pure functions over the op log so they
// run in WorkspaceDO and are unit-tested directly.
import type { EntityKind, ID } from './types';

export interface RewindOp {
  n: number;
  kind: EntityKind;
  id: ID;
  fields: Record<string, unknown>;
  actor: string | null;
  at: number;
}

export interface RewindPatch {
  kind: EntityKind;
  id: ID;
  /** fields to write back to roll back to targetAt */
  patch: Record<string, unknown>;
  /** exact values of those fields right before the rewind, kept so Undo Last Rewind can restore them */
  before: Record<string, unknown>;
}

export interface RewindPreview {
  targetAt: number;
  ops: number;
  entities: number;
  pages: number;
  blocks: number;
  actors: string[];
}

export interface RewindRecord {
  id: string;
  at: number;
  targetAt: number;
  minutes: number;
  by: string;
  /** highest oplog `n` belonging to the rewind itself; ops with `n > afterN` happened after the rewind */
  afterN: number;
  entities: { kind: EntityKind; id: ID; before: Record<string, unknown> }[];
}

/** Summarize what a rewind to `targetAt` would undo. */
export function previewRewind(ops: readonly RewindOp[], targetAt: number): RewindPreview {
  const entities = new Set<string>();
  const pages = new Set<string>();
  const blocks = new Set<string>();
  const actors = new Set<string>();
  let count = 0;
  for (const op of ops) {
    if (op.at < targetAt) continue;
    count++;
    const key = `${op.kind}:${op.id}`;
    entities.add(key);
    if (op.kind === 'page') pages.add(op.id);
    else if (op.kind === 'block') blocks.add(op.id);
    if (op.actor) actors.add(op.actor);
  }
  return { targetAt, ops: count, entities: entities.size, pages: pages.size, blocks: blocks.size, actors: [...actors] };
}

/**
 * Compute per-entity patches that restore the workspace to how it stood right before `targetAt`.
 * `ops` must be ordered by `n ASC` (the full op log for all affected entities, or the whole workspace).
 */
export function computeRewindPatches(ops: readonly RewindOp[], targetAt: number): RewindPatch[] {
  // Group ops by entity key in arrival order
  const byEntity = new Map<string, { kind: EntityKind; id: ID; prior: Record<string, unknown>; hadPrior: boolean; touched: Set<string>; latest: Record<string, unknown> }>();

  for (const op of ops) {
    const key = `${op.kind}:${op.id}`;
    let entry = byEntity.get(key);
    if (!entry) {
      entry = { kind: op.kind, id: op.id, prior: {}, hadPrior: false, touched: new Set(), latest: {} };
      byEntity.set(key, entry);
    }
    Object.assign(entry.latest, op.fields);
    if (op.at < targetAt) {
      entry.hadPrior = true;
      Object.assign(entry.prior, op.fields);
    } else {
      for (const f of Object.keys(op.fields)) entry.touched.add(f);
    }
  }

  const patches: RewindPatch[] = [];
  for (const e of byEntity.values()) {
    if (!e.touched.size) continue;
    if (!e.hadPrior) {
      // Entity was created at or after targetAt -> mark deleted, remember its pre-rewind fields for Undo
      patches.push({ kind: e.kind, id: e.id, patch: { deleted: true }, before: { ...e.latest, deleted: e.latest.deleted ?? null } });
      continue;
    }
    const patch: Record<string, unknown> = {};
    const before: Record<string, unknown> = {};
    for (const f of e.touched) {
      patch[f] = f in e.prior ? e.prior[f] : null;
      before[f] = f in e.latest ? e.latest[f] : null;
    }
    patches.push({ kind: e.kind, id: e.id, patch, before });
  }
  return patches;
}

/**
 * Compute patches to undo a previous rewind.
 * - `mode === 'merge'`: keep any field that someone edited after the rewind (`n > record.afterN`);
 *   restore every other pre-rewind field.
 * - `mode === 'discard'`: restore every pre-rewind field unconditionally AND roll back edits made
 *   to other entities after the rewind.
 */
export function computeUndoRewindPatches(
  record: RewindRecord,
  opsAfter: readonly RewindOp[],
  allOpsBeforeRewind: readonly RewindOp[],
  mode: 'merge' | 'discard',
): { kind: EntityKind; id: ID; patch: Record<string, unknown> }[] {
  const postTouched = new Map<string, Set<string>>();
  for (const op of opsAfter) {
    const key = `${op.kind}:${op.id}`;
    let set = postTouched.get(key);
    if (!set) postTouched.set(key, (set = new Set()));
    for (const f of Object.keys(op.fields)) set.add(f);
  }

  const out: { kind: EntityKind; id: ID; patch: Record<string, unknown> }[] = [];
  const handled = new Set<string>();

  for (const ent of record.entities) {
    const key = `${ent.kind}:${ent.id}`;
    handled.add(key);
    if (mode === 'discard') {
      out.push({ kind: ent.kind, id: ent.id, patch: { ...ent.before } });
    } else {
      const changedLater = postTouched.get(key);
      const patch: Record<string, unknown> = {};
      for (const [f, v] of Object.entries(ent.before)) {
        if (!changedLater?.has(f)) patch[f] = v;
      }
      if (Object.keys(patch).length) out.push({ kind: ent.kind, id: ent.id, patch });
    }
  }

  if (mode === 'discard' && opsAfter.length) {
    // Also revert any entities that were only touched AFTER the rewind
    const priorByKey = new Map<string, { hadPrior: boolean; state: Record<string, unknown> }>();
    for (const op of allOpsBeforeRewind) {
      const key = `${op.kind}:${op.id}`;
      let cur = priorByKey.get(key);
      if (!cur) priorByKey.set(key, (cur = { hadPrior: true, state: {} }));
      Object.assign(cur.state, op.fields);
    }
    for (const [key, fields] of postTouched) {
      if (handled.has(key)) continue;
      const [kind, id] = key.split(':') as [EntityKind, ID];
      const prior = priorByKey.get(key);
      if (!prior?.hadPrior) {
        out.push({ kind, id, patch: { deleted: true } });
      } else {
        const patch: Record<string, unknown> = {};
        for (const f of fields) patch[f] = f in prior.state ? prior.state[f] : null;
        out.push({ kind, id, patch });
      }
    }
  }

  return out;
}
