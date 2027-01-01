import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { ShareAction, SharePolicy } from '../shared/agent-sharing';
import { AgentShares, SHARE_TABLES } from '../worker/agent-sharing';
import { Vault } from '../worker/encryption';

const original = { name: 'Research assistant', instructions: 'Find open questions' };
const writer = { id: 'bea', role: 'member', generation: 3 };
const owner = { id: 'ada', role: 'member', generation: 1 };
const reader = { id: 'ray', role: 'reader', generation: 0 };
const admin = { id: 'admin', role: 'owner', generation: 0 };
const policy: SharePolicy = { general: null, grants: [{ user: writer.id, role: 'edit' }, { user: reader.id, role: 'view' }] };

function fixture(initial = policy) {
  const db = new DatabaseSync(':memory:');
  db.exec(SHARE_TABLES);
  const sql = {
    exec(q: string, ...args: unknown[]) {
      const rows = db.prepare(q).all(...args.map(a => a instanceof ArrayBuffer ? new Uint8Array(a) : a) as never[]);
      return Object.assign(rows, { toArray: () => rows });
    },
  };
  const key = randomBytes(32);
  const open = (members = [owner, writer, reader, admin]) => new AgentShares(sql as never, new Vault(key, false), members);
  const shares = open();
  const { id } = shares.change(owner.id, { action: 'create', ...original, policy: initial });
  const view = (user = owner.id) => shares.get(user, id)!;
  const access = (policy: SharePolicy) => shares.change(owner.id, { action: 'access', id, version: view().version, policy });
  return { id, db, open, shares, view, access };
}

it('keeps the policy and full text encrypted, separate from listings, and unavailable without a grant', () => {
  const { id, db, open, shares, view } = fixture();
  expect(shares.list(admin.id)).toEqual([]);
  expect(view(admin.id)).toBeNull();
  expect(shares.get(admin.id, 'missing')).toBeNull();
  for (const name of [id, 'missing']) {
    expect(() => shares.change(admin.id, { action: 'retire', id: name, version: view().version })).toThrow('unavailable');
  }
  expect(shares.list(reader.id)[0]).toEqual(expect.objectContaining({ name: original.name, role: 'view', approval: '' }));
  expect(shares.list(reader.id)[0]).not.toHaveProperty('instructions');
  expect(view(writer.id)).not.toHaveProperty('policy');
  expect(view(writer.id)).not.toHaveProperty('proposals');
  expect(view()).toMatchObject({ role: 'owner', owner: owner.id, policy, ...original });
  expect(open().get(reader.id, id)).toMatchObject({ role: 'view', ...original });
  expect(shares.current(reader.id, view(writer.id))).toBe(false);
  for (const name of ['agent_shares', 'agent_share_revisions']) {
    expect(db.prepare('SELECT typeof(data) AS kind FROM ' + name).get()).toEqual({ kind: 'blob' });
  }
});

it('proposes privately, publishes only after owner review and keeps installations pinned', () => {
  const { id, shares, view, open, db } = fixture();
  const before = view(writer.id);
  const draft = { id, name: 'New version', instructions: 'Look for assignees', version: before.version };
  expect(() => shares.change(writer.id, { action: 'publish', ...draft })).toThrow('permission');
  shares.change(writer.id, { action: 'propose', ...draft });
  expect(db.prepare('SELECT typeof(data) AS kind FROM agent_share_proposals').get()).toEqual({ kind: 'blob' });
  expect(view(writer.id).instructions).toBe(original.instructions);
  expect(view().proposals).toMatchObject([{ author: writer.id, instructions: draft.instructions }]);
  const proposal = view().proposals![0].id;
  expect(() => shares.change(owner.id, { action: 'approve', id, version: before.version, proposal })).toThrow('changed');
  expect(() => shares.change(writer.id, { action: 'approve', id, version: view(writer.id).version, proposal })).toThrow('permission');
  shares.change(owner.id, { action: 'approve', id, version: view().version, proposal });
  expect(view().proposals).toEqual([]);
  const fresh = open();
  expect(fresh.instructions(writer.id, before)).toEqual(original);
  expect(fresh.instructions(writer.id, before, true)).toBeNull();
  expect(fresh.instructions(writer.id, view(writer.id), true)?.instructions).toBe(draft.instructions);
  expect(fresh.instructions(writer.id, { ...before, revision: 'missing' })).toBeNull();
  expect(db.prepare('SELECT count(*) AS n FROM agent_share_revisions').get()).toEqual({ n: 2 });
});

it('invalidates grants, stale forms, proposals and ownership offers across membership changes', () => {
  const { id, shares, open, view } = fixture();
  const before = view(writer.id);
  shares.change(writer.id, { ...original, id, version: before.version, action: 'propose' });
  shares.change(owner.id, { id, version: view().version, action: 'transfer', user: writer.id });
  const stale = view();
  const next = open([owner, { ...writer, generation: writer.generation + 1 }, reader]);
  expect(next.get(writer.id, id)).toBeNull();
  expect(next.instructions(writer.id, before)).toBeNull();
  expect(next.get(owner.id, id)?.proposals).toEqual([]);
  expect(next.get(owner.id, id)?.transfer).toBeUndefined();
  expect(next.get(owner.id, id)?.policy?.grants).toEqual([{ user: reader.id, role: 'view' }]);
  expect(() => next.change(owner.id, { action: 'access', id, version: stale.version, policy })).toThrow('changed');
  for (const departed of [open([writer]), open([{ ...owner, role: 'reader' }, writer]), open([{ ...owner, generation: 2 }, writer])]) {
    expect(departed.list(writer.id)).toEqual([]);
    expect(departed.current(writer.id, before)).toBe(false);
  }
});

it('retains effective Run through fallback grants, then requires fresh approval after revocation', () => {
  const { id, shares, view, access, open } = fixture();
  const before = view(writer.id);
  access({ general: 'run', grants: policy.grants });
  expect(view(reader.id).role).toBe('view');
  expect(view(writer.id).role).toBe('edit');
  expect(view(admin.id).role).toBe('run');
  const sameGeneration = open([owner, { ...admin, generation: 1 }]);
  expect(sameGeneration.current(admin.id, view(owner.id))).toBe(false);
  expect(open([{ ...writer, generation: 4 }, owner]).current(writer.id, before)).toBe(false);
  access({ general: 'run', grants: [] });
  expect(view(writer.id).role).toBe('run');
  expect(shares.current(writer.id, before)).toBe(true);
  expect(() => shares.change(writer.id, { action: 'propose', id, version: view(writer.id).version, ...original })).toThrow('permission');
  access(policy);
  expect(shares.current(writer.id, before)).toBe(true);
  access({ general: 'view', grants: [] });
  expect(shares.current(writer.id, before)).toBe(false);
  access(policy);
  expect(shares.current(writer.id, before)).toBe(false);
  expect(shares.current(writer.id, view(writer.id))).toBe(true);
});

it('separates team approval from individual run grants and invalidates a withdrawn audience', () => {
  const { shares, view, access, open } = fixture({ ...policy, general: 'view' });
  const team = { ...view(), approval: view().teamApproval };
  expect(shares.team(team, true)).toEqual(original);
  expect(shares.team(view(writer.id))).toBeNull();
  expect(shares.canTeamRun(admin.id, team)).toBe(false);
  expect(shares.canTeamRun(writer.id, team)).toBe(true);
  expect(open([writer]).team(team)).toBeNull();
  access({ general: 'view', grants: [] });
  expect(shares.canTeamRun(writer.id, team)).toBe(false);
  expect(shares.team(team)).toEqual(original);
  access(policy);
  expect(shares.team(team)).toBeNull();
  access({ ...policy, general: 'view' });
  expect(shares.team(team)).toBeNull();
});

it('requires an accepted offer, resets approvals and removes all access on retirement', () => {
  const { id, shares, view, db } = fixture({ general: 'run', grants: [] });
  const offer = () => shares.change(owner.id, { action: 'transfer', id, version: view().version, user: writer.id });
  const prior = view(writer.id);
  offer();
  expect(view().role).toBe('owner');
  expect(view(admin.id).transfer).toBeUndefined();
  expect(() => shares.change(admin.id, { id, action: 'accept', version: view(admin.id).version })).toThrow('permission');
  shares.change(writer.id, { id, action: 'decline', version: view(writer.id).version });
  expect(view().transfer).toBeUndefined();
  offer();
  shares.change(writer.id, { id, action: 'accept', version: view(writer.id).version });
  expect(view().role).toBe('run');
  expect(view(writer.id).role).toBe('owner');
  expect(shares.current(writer.id, prior)).toBe(false);
  expect(shares.team({ ...prior, approval: prior.teamApproval })).toBeNull();
  shares.change(writer.id, { id, action: 'retire', version: view(writer.id).version });
  expect(view(writer.id)).toBeNull();
  expect(db.prepare('SELECT count(*) AS n FROM agent_share_revisions').get()).toEqual({ n: 0 });
});

it('rejects invalid roles, unaccepted people, malformed input and reader writes', () => {
  const { id, shares, access, view } = fixture();
  for (const grant of [{ user: owner.id, role: 'view' }, { user: 'invite', role: 'run' },
    { user: reader.id, role: 'run' }, { user: writer.id, role: 'owner' }, null]) {
    expect(() => access({ general: null, grants: [grant as never] })).toThrow('member');
  }
  expect(() => access({ general: 'unknown' as never, grants: [] })).toThrow('general');
  expect(() => shares.change(owner.id, { action: 'create', ...original, instructions: ' ', policy })).toThrow('instructions');
  expect(() => shares.change(reader.id, { action: 'create', ...original, policy })).toThrow('permission');
  expect(() => shares.change(owner.id, { action: 'promote', id, version: view().version } as unknown as ShareAction)).toThrow('action');
});
