import { AGENTS_COLLECTION } from '../shared/agents';
import type { Op } from '../shared/types';
import { fields, timestamp, validOp } from '../shared/ops';
import { HLC } from '../shared/hlc';

/** how far ahead of the server a device's clock may run before its edits are sent back to be re-dated */
const MAX_AHEAD = 60 * 60_000;

export function acceptedOp(op: Op): boolean {
  return validOp(op) && fields(op.f) && timestamp(op.t)
    && !(op.k === 'collection' && op.id === AGENTS_COLLECTION && op.f.deleted);
}

/**
 * The latest time an edit may be dated. The newest timestamp wins every field and every copy's clock moves up to
 * it, so one far in the future would outrank everyone else's edits until that day, and use up the clock they
 * share. A workspace that already holds a later date goes on from there (`latest`), a millisecond at most
 * per push, or its members' clocks, which have moved up to it, couldn't write any more.
 */
export function latestAllowed(latest: number): number {
  return Math.max(Date.now() + MAX_AHEAD, latest + 1);
}

export function tooEarly(t: string, limit: number): boolean {
  return HLC.parse(t).wall > limit;
}
