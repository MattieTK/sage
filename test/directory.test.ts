import { adminEmailHash } from '../shared/admin-email';
// The directory's sign-ins: one person, several ways to sign in (an account, Cloudflare Access), linked
// explicitly, merged when the other sign-in already made its own account. Runs the real DirectoryDO against
// SQLite (node:sqlite) standing in for Durable Object storage.
import { describe, expect, it, vi } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import type { Identity } from '../worker/auth';

vi.mock('cloudflare:workers', () => ({
  DurableObject: class {
    ctx: unknown;
    env: unknown;
    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

const { DirectoryDO, ruleInput } = await import('../worker/directory');

/** a DirectoryDO on a fresh in-memory database, with legacy rows if given */
function directory(setup?: (db: DatabaseSync) => void) {
  const db = new DatabaseSync(':memory:');
  const sql = {
    exec(q: string, ...args: unknown[]) {
      // several statements at once (schema set-up) take no parameters
      if (!args.length && /;\s*\S/.test(q.trim().replace(/;\s*$/, ''))) {
        db.exec(q);
        return { toArray: () => [] };
      }
      const rows = db.prepare(q).all(...(args as never[]));
      return { toArray: () => rows.map((r) => ({ ...r })) };
    },
  };
  const setAlarm = vi.fn();
  const ctx = { storage: { sql, setAlarm, transactionSync: <T>(fn: () => T) => fn() } };
  if (setup) {
    new DirectoryDO(ctx as never, {} as never); // create the schema as it was
    setup(db);
  }
  // `restart`: a new instance on the same storage, as after an eviction (the constructor's migrations run again)
  const env: Partial<import('../worker/env').Env> = {};
  return { dir: new DirectoryDO(ctx as never, env as never), db, env, setAlarm, restart: () => new DirectoryDO(ctx as never, env as never) };
}

const github = (sub: string, email: string, verifiedEmails = [email]): Identity => ({ source: 'account', sub, email, emailVerified: true, name: 'Matt', groups: [], verifiedEmails });
const access = (sub: string, email: string, extra: Partial<Identity> = {}): Identity => ({ source: 'access', sub, email, emailVerified: true, name: email.split('@')[0], groups: [], idp: 'onetimepin', ...extra });

async function person(dir: InstanceType<typeof DirectoryDO>, id: Identity, other?: Identity | null) {
  const r = await dir.resolve(id, other);
  if (!('user' in r)) throw new Error('not resolved: ' + JSON.stringify(r));
  return r;
}

describe('sign-ins', () => {
  it('carries over the single account and Access logins people had before', async () => {
    const { dir } = directory((db) => {
      db.prepare("INSERT INTO users (id, email, name, handle, pw, created, auth_id, access_sub) VALUES ('u_1', 'matt@tk.example', 'Matt', 'matt', '', 1, 'ba_1', 'acc_1')").run();
    });
    const logins = await dir.logins('u_1');
    expect(logins.map((l) => [l.source, l.sub, l.email])).toEqual([
      ['account', 'ba_1', 'matt@tk.example'],
      ['access', 'acc_1', 'matt@tk.example'],
    ]);
    // found by the sign-in, not the email
    expect((await person(dir, github('ba_1', 'renamed@tk.example'))).user.id).toBe('u_1');
  });

  it('an Access identity with a different email is a new person until it is linked', async () => {
    const { dir } = directory();
    const me = (await person(dir, github('ba_1', 'matt@tk.example'))).user;
    // an agent signs in with Access alone (Managed OAuth) before anything is linked: a separate, empty person
    const stranger = (await person(dir, access('acc_g', 'matt@gmail.example'))).user;
    expect(stranger.id).not.toBe(me.id);
  });

  it('offers the request’s other sign-in for linking, and links it on request', async () => {
    const { dir } = directory();
    const acct = github('ba_1', 'matt@tk.example');
    const acs = access('acc_g', 'matt@gmail.example');
    const first = await person(dir, acct, acs);
    expect(first.used.source).toBe('account');
    expect(first.offer).toMatchObject({ source: 'access', email: 'matt@gmail.example', takenBy: null });
    // offered, never linked by itself
    expect((await dir.logins(first.user.id)).map((l) => l.source)).toEqual(['account']);

    expect(await dir.link(first.user.id, acs, false)).toEqual({ ok: true, changed: [] });
    expect((await person(dir, acct, acs)).offer).toBeNull();
    // the agent's Access sign-in alone now reaches the same person and workspaces
    const viaAccess = await person(dir, acs);
    expect(viaAccess.user.id).toBe(first.user.id);
    expect(viaAccess.personal).toBeNull();
  });

  it('lets whichever sign-in is already linked lead, so an Access person can add an account', async () => {
    const { dir } = directory();
    const acs = access('acc_1', 'ada@example.org');
    const me = (await person(dir, acs)).user;
    const acct = github('ba_new', 'ada@github.example');
    const r = await person(dir, acct, acs);
    expect(r.used.source).toBe('access');
    expect(r.user.id).toBe(me.id);
    expect(r.offer).toMatchObject({ source: 'account', email: 'ada@github.example' });
    await dir.link(me.id, acct, false);
    expect((await person(dir, acct)).user.id).toBe(me.id);
  });

  it('merges an account the other sign-in made on its own, only when asked', async () => {
    const { dir } = directory();
    const acct = github('ba_1', 'matt@tk.example');
    const acs = access('acc_g', 'matt@gmail.example');
    const me = await person(dir, acct);
    const other = await person(dir, acs); // made by an agent signing in with Access alone
    expect(other.personal).not.toBeNull();
    await dir.createToken(other.user.id, other.personal!.id, 'agent', 'write');

    const r = await person(dir, acct, acs);
    expect(r.offer?.takenBy).toMatchObject({ handle: other.user.handle, workspaces: 1 });
    expect(await dir.link(me.user.id, acs, false)).toEqual({ taken: expect.objectContaining({ handle: other.user.handle }) });

    expect(await dir.link(me.user.id, acs, true)).toEqual({ ok: true, changed: [other.personal!.id] });
    expect((await dir.workspaces(me.user.id)).map((w) => [w.id, w.role]).sort()).toEqual(
      [
        [me.personal!.id, 'owner'],
        [other.personal!.id, 'owner'],
      ].sort(),
    );
    expect(await dir.user(other.user.id)).toBeNull();
    expect((await dir.listTokens(me.user.id)).map((t) => t.name)).toEqual(['agent']);
    expect((await person(dir, acs)).user.id).toBe(me.user.id);
  });

  it('won’t merge away an account that has other sign-ins of its own', async () => {
    const { dir } = directory();
    const me = (await person(dir, github('ba_1', 'matt@tk.example'))).user;
    const acs = access('acc_g', 'sam@example.org');
    const sam = (await person(dir, acs)).user;
    await dir.link(sam.id, github('ba_sam', 'sam@github.example'), false);
    expect(await dir.link(me.id, acs, true)).toEqual({ error: expect.stringContaining('other ways to sign in') });
  });

  it('removes a sign-in, but not the last one or the one in use, and it stays removed', async () => {
    const { dir, restart } = directory((db) => {
      db.prepare("INSERT INTO users (id, email, name, handle, pw, created, auth_id, access_sub) VALUES ('u_1', 'matt@tk.example', 'Matt', 'matt', '', 1, 'ba_1', 'acc_1')").run();
    });
    const [acct, acs] = await dir.logins('u_1');
    expect(await dir.unlink('u_1', acs.id, { source: 'access', sub: 'acc_1' })).toEqual({ error: expect.stringContaining('right now') });
    expect(await dir.unlink('u_1', acs.id, { source: 'account', sub: 'ba_1' })).toEqual({ ok: true });
    expect(await dir.unlink('u_1', acct.id, { source: 'access', sub: 'acc_1' })).toEqual({ error: expect.stringContaining('only way') });
    // the old single-login columns don't bring it back when the directory starts again
    expect((await restart().logins('u_1')).map((l) => l.source)).toEqual(['account']);
  });

  it('invitations match any linked email, once accepted', async () => {
    const { dir } = directory();
    const owner = await person(dir, github('ba_o', 'owner@example.org'));
    const me = await person(dir, github('ba_1', 'matt@tk.example'));
    await dir.addRule(owner.personal!.id, { kind: 'email', value: 'matt@gmail.example', role: 'member' }, owner.user.id, false);
    expect(await dir.role(me.user.id, owner.personal!.id)).toBeNull();
    expect(await dir.invitations(me.user.id)).toEqual([]);
    await dir.link(me.user.id, access('acc_g', 'matt@gmail.example'), false);
    expect(await dir.role(me.user.id, owner.personal!.id)).toBeNull();
    const [invitation] = await dir.invitations(me.user.id);
    await dir.acceptInvitation(me.user.id, invitation.id);
    expect(await dir.role(me.user.id, owner.personal!.id)).toBe('member');
  });

  it('deleting a person forgets every account login they had', async () => {
    const { dir } = directory();
    const me = (await person(dir, github('ba_1', 'matt@tk.example'))).user;
    await dir.link(me.id, github('ba_2', 'matt@other.example'), false);
    const gone = await dir.deleteUser(me.id, true);
    expect(gone.accountLogins.sort()).toEqual(['ba_1', 'ba_2']);
    expect(await dir.resolve(github('ba_2', 'matt@other.example'))).toEqual({ deleted: true });
  });
});

describe('daily AI requests', () => {
  it('shares the last slot across callers, persists across eviction, and renews at UTC midnight', async () => {
    const { dir, restart } = directory();
    const { user } = await person(dir, github('a', 'a@example.org'));
    const other = await person(dir, github('b', 'b@example.org'));
    await expect(dir.takeWorkspaceAiRequest('w_missing')).rejects.toThrow('Agent access revoked');
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-15T23:59:59Z'));
      const attempts = await Promise.all(Array.from({ length: 14 }, () => dir.takeAiRequest(user.id)));
      expect(attempts.filter(Boolean)).toHaveLength(10);
      const resumed = restart();
      expect(await resumed.takeAiRequest(user.id)).toBe(false);
      expect(await resumed.aiQuota(user.id)).toEqual({ limit: 10, remaining: 0 });
      expect(await resumed.takeAiRequest(other.user.id)).toBe(true);
      expect(await resumed.takeAiRequest('missing')).toBe(false);
      vi.setSystemTime(new Date('2026-12-16T00:00:00Z'));
      expect(await resumed.aiQuota(user.id)).toEqual({ limit: 10, remaining: 10 });
      expect(await resumed.takeAiRequest(user.id)).toBe(true);
      expect(await resumed.aiQuota(user.id)).toEqual({ limit: 10, remaining: 9 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives each workspace its own for agents, apart from chat and from each other', async () => {
    const { dir, restart } = directory();
    const { user, personal } = await person(dir, github('a', 'a@example.org'));
    const second = (await dir.newWorkspace(user.id, 'Second'))!;
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-15T23:59:59Z'));
      const attempts = await Promise.all(Array.from({ length: 14 }, () => dir.takeWorkspaceAiRequest(personal!.id)));
      expect(attempts.filter(Boolean)).toHaveLength(10);
      expect(await restart().takeWorkspaceAiRequest(personal!.id)).toBe(false);
      expect(await dir.workspaceAiQuota(personal!.id)).toEqual({ limit: 10, remaining: 0 });
      expect(await dir.workspaceAiQuota(second.id)).toEqual({ limit: 10, remaining: 10 });
      expect(await dir.aiQuota(user.id)).toEqual({ limit: 10, remaining: 10 });
      for (let i = 0; i < 10; i++) await dir.takeAiRequest(user.id);
      expect(await dir.takeWorkspaceAiRequest(second.id)).toBe(true);
      vi.setSystemTime(new Date('2026-12-16T00:00:00Z'));
      expect(await dir.takeWorkspaceAiRequest(personal!.id)).toBe(true);
      expect(await dir.workspaceAiQuota(personal!.id)).toEqual({ limit: 10, remaining: 9 });
    } finally {
      vi.useRealTimers();
    }
  });

  it('isn’t refilled by deleting a workspace and making another, nor lost by those who have many', async () => {
    const { dir, env } = directory();
    const login = github('a', 'a@example.org');
    const { user } = await person(dir, login);
    const use = async (ws: string) => {
      let n = 0;
      while (n < 50 && (await dir.takeWorkspaceAiRequest(ws))) n++;
      return n;
    };
    let total = 0;
    for (let i = 0; i < 6; i++) {
      const w = (await dir.newWorkspace(user.id, 'W' + i))!;
      total += await use(w.id);
      await dir.deleteWorkspace(w.id);
    }
    expect(total).toBe(30);
    // carried along when the account is merged into another
    const other = await person(dir, github('b', 'b@example.org'));
    await dir.link(other.user.id, login, true);
    expect(await use((await dir.newWorkspace(other.user.id, 'More'))!.id)).toBe(0);
    // an account from before the limit on workspaces: each still has its own
    const many = await person(dir, github('c', 'c@example.org'));
    env.DEPLOYMENT = 'private';
    for (let i = 0; i < 4; i++) await dir.newWorkspace(many.user.id, 'W' + i);
    expect(await dir.workspaceAiQuota(many.personal!.id)).toBeNull();
    expect(await use(many.personal!.id)).toBe(50);
    env.DEPLOYMENT = undefined;
    for (const w of await dir.workspaces(many.user.id)) expect(await use(w.id)).toBe(10);
  });

  describe('after an account is reset or deleted', () => {
    const left = async (dir: InstanceType<typeof DirectoryDO>, p: Awaited<ReturnType<typeof person>>) => ({
      chat: (await dir.aiQuota(p.user.id))!.remaining, agents: (await dir.workspaceAiQuota(p.personal!.id))!.remaining,
    });
    const spend = async (dir: InstanceType<typeof DirectoryDO>, p: Awaited<ReturnType<typeof person>>, chat: number, agents: number) => {
      for (let i = 0; i < chat; i++) await dir.takeAiRequest(p.user.id);
      for (let i = 0; i < agents; i++) await dir.takeWorkspaceAiRequest(p.personal!.id);
    };

    it('carries the day’s use over however often it’s reset, until midnight UTC', async () => {
      const { dir, db, setAlarm } = directory();
      const login = github('a', 'a@example.org');
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date('2026-12-15T12:00:00Z'));
        let chat = 0, agents = 0;
        for (let i = 0; i < 6; i++) {
          const p = await person(dir, login);
          expect(p.created).toBe(true);
          while (await dir.takeAiRequest(p.user.id)) chat++;
          while (await dir.takeWorkspaceAiRequest(p.personal!.id)) agents++;
          await dir.deleteUser(p.user.id, false);
        }
        expect([chat, agents]).toEqual([10, 30]);
        expect(setAlarm).toHaveBeenLastCalledWith(Date.parse('2026-12-16T00:00:00Z'));
        vi.setSystemTime(new Date('2026-12-16T00:00:00Z'));
        await dir.alarm();
        expect(db.prepare('SELECT * FROM spent_today').all()).toEqual([]);
        expect(await left(dir, await person(dir, login))).toEqual({ chat: 10, agents: 10 });
      } finally {
        vi.useRealTimers();
      }
    });

    it('knows someone who deleted their account by their email, and keeps nothing readable about them', async () => {
      const { dir, db } = directory();
      const p = await person(dir, github('login-one', 'ada@example.org'));
      await spend(dir, p, 4, 10);
      await dir.deleteUser(p.user.id, true);
      const kept = JSON.stringify(db.prepare('SELECT * FROM spent_today').all()) + JSON.stringify(db.prepare('SELECT * FROM agent_requests').all());
      expect(kept).not.toMatch(/ada|example|login-one/);
      expect(kept).not.toContain(p.user.id);
      expect(kept).not.toContain(p.personal!.id);
      // someone else isn't affected, and nor is an address the sign-in doesn't prove
      expect(await left(dir, await person(dir, github('other', 'grace@example.org')))).toEqual({ chat: 10, agents: 10 });
      const again = await person(dir, github('login-two', 'new@example.org', ['new@example.org', 'Ada@example.org']));
      expect(await left(dir, again)).toEqual({ chat: 6, agents: 10 });
      const more = await Promise.all([1, 2].map((i) => dir.newWorkspace(again.user.id, 'W' + i)));
      let n = 0;
      for (const w of [again.personal!, ...more]) while (await dir.takeWorkspaceAiRequest(w!.id)) n++;
      expect(n).toBe(20);
    });

    it('goes by the sign-in and by proven addresses, never by one only claimed', async () => {
      const { dir } = directory();
      const claimed = (sub: string) => ({ ...github(sub, 'ada@example.org', []), emailVerified: false });
      const p = await person(dir, claimed('a'));
      await spend(dir, p, 10, 0);
      await dir.deleteUser(p.user.id, false);
      const ada = await person(dir, github('b', 'ada@example.org'));
      expect((await left(dir, ada)).chat).toBe(10);
      await spend(dir, ada, 10, 0);
      await dir.deleteUser(ada.user.id, true);
      const stranger = await person(dir, claimed('c'));
      expect((await left(dir, stranger)).chat).toBe(10);
      await dir.deleteUser(stranger.user.id, false);
      // the first one again: known by the sign-in alone
      expect((await left(dir, await person(dir, claimed('a')))).chat).toBe(0);
    });

    it('can’t be got round with a second sign-in, linked and reset in turn', async () => {
      const { dir } = directory();
      const a = github('a', 'a@example.org');
      const b = access('b', 'b@example.org');
      const first = await person(dir, a);
      await spend(dir, first, 10, 10);
      await dir.link(first.user.id, b, false);
      await dir.deleteUser(first.user.id, false);
      const viaB = await person(dir, b);
      expect((await left(dir, viaB)).chat).toBe(0);
      const viaA = await person(dir, a);
      expect((await left(dir, viaA)).chat).toBe(0);
      // linked to someone who used less, whose own reset doesn't lower what's kept
      await dir.deleteUser(viaA.user.id, false);
      const other = await person(dir, github('c', 'c@example.org'));
      await spend(dir, other, 3, 0);
      await dir.link(other.user.id, a, false);
      await dir.deleteUser(other.user.id, false);
      expect((await left(dir, await person(dir, a))).chat).toBe(0);
    });
  });

  it('combines requests on account merge and exempts only the private deployment', async () => {
    const { dir } = directory();
    const { user } = await person(dir, github('a', 'a@example.org'));
    const login = access('b', 'b@example.org');
    const other = await person(dir, login);
    await dir.takeAiRequest(user.id);
    await dir.takeAiRequest(other.user.id);
    const pending = await dir.reserveUpload(other.personal!.id, 'file', 123);
    if (!('token' in pending)) throw Error('upload refused');
    await dir.link(user.id, login, true);
    await dir.finishUpload(pending.token, 'saved');
    expect(await dir.fileQuota(user.id)).toMatchObject({ used: 123 });
    expect(await dir.aiQuota(user.id)).toEqual({ limit: 10, remaining: 8 });
    expect(await dir.takeAiRequest(other.user.id)).toBe(false);
    const { dir: single, env } = directory();
    env.DEPLOYMENT = 'private';
    const owner = await person(single, login);
    for (let i = 0; i < 12; i++) expect(await single.takeAiRequest(owner.user.id)).toBe(true);
    expect(await single.aiQuota(owner.user.id)).toBeNull();
  });
});

describe('storage across owned workspaces', () => {
  const mb = 1024 * 1024;
  it('charges the owner, serializes simultaneous uploads, and carries reservations through eviction', async () => {
    const { dir, db, env, restart } = directory();
    const a = (await dir.newWorkspace('owner', 'A'))!;
    const b = (await dir.newWorkspace('owner', 'B'))!;
    const c = (await dir.newWorkspace('member', 'C'))!;
    db.prepare("INSERT INTO memberships VALUES ('member', ?, 'member')").run(a.id);
    expect(await dir.role('member', a.id)).toBe('member');
    expect(await dir.fileQuota('owner')).toEqual({ used: 0, limit: 100 * mb });
    env.FILE_QUOTA_MB_OVERRIDES = '{"owner":1}';
    const [first, second] = await Promise.all([dir.reserveUpload(a.id, '1', mb), dir.reserveUpload(b.id, '2', 1)]);
    if (!('token' in first)) throw Error('first upload refused');
    expect(second).toEqual({ error: 'full' });
    expect(await dir.reserveUpload(a.id, '1', 1)).toEqual({ error: 'busy' });
    const next = restart();
    expect(await next.fileQuota('owner')).toEqual({ used: mb, limit: mb });
    await next.finishUpload(first.token, 'saved');
    await next.finishUpload(first.token, 'saved');
    expect(await next.reserveUpload(b.id, '2', 1)).toEqual({ error: 'full' });
    expect(await next.fileQuota('member')).toEqual({ used: 0, limit: 100 * mb });
    expect(await next.reserveUpload(c.id, '1', 1)).toHaveProperty('token');
    await next.deleteWorkspace(a.id);
    expect(await next.fileQuota('owner')).toEqual({ used: 0, limit: mb });
    env.FILE_QUOTA_MB_OVERRIDES = '{"owner":0}';
    expect(await next.reserveUpload(b.id, '3', 1)).toEqual({ error: 'full' });
    for (const bad of ['{"owner":-1}', '{"owner":"1000"}', '{broken']) {
      env.FILE_QUOTA_MB_OVERRIDES = bad;
      expect(await next.fileQuota('owner')).toEqual({ used: 0, limit: 100 * mb });
    }
  });

  it('counts existing objects once, recovers interrupted writes and rechecks after deletion', async () => {
    const { dir, db, env } = directory();
    const list = vi.fn(async () => ({ objects: [{ size: 77 }], truncated: false }));
    env.FILES = { list } as never;
    db.exec("INSERT INTO workspaces (id,name,owner,created) VALUES ('old','A','me',1)");
    expect(await dir.fileQuota('me')).toMatchObject({ used: 77 });
    const pending = await dir.reserveUpload('old', '1', 20);
    if (!('token' in pending)) throw Error('upload refused');
    expect(list).toHaveBeenCalledTimes(1);
    await dir.finishUpload(pending.token, 'uncertain');
    expect(await dir.fileQuota('me')).toMatchObject({ used: 77 });
    await dir.reserveUpload('old', '1', 20);
    db.exec('UPDATE uploads SET started = 0');
    list.mockResolvedValue({ objects: [{ size: 77 }, { size: 20 }], truncated: false });
    expect(await dir.fileQuota('me')).toMatchObject({ used: 97 });
    await dir.filesDeleted('old');
    list.mockResolvedValue({ objects: [], truncated: false });
    expect(await dir.fileQuota('me')).toMatchObject({ used: 0 });
  });
});

describe('invitations', () => {
  const invite = (dir: InstanceType<typeof DirectoryDO>, ws: string, by: string, email: string, role: 'admin' | 'member' | 'reader' = 'member') =>
    dir.addRule(ws, { kind: 'email', value: email, role }, by, false);

  it('share nothing until accepted, and don’t tell the inviter whether the address has an account', async () => {
    const { dir } = directory();
    const owner = await person(dir, github('ba_o', 'owner@example.org'));
    const ws = owner.personal!.id;
    const me = await person(dir, github('ba_1', 'ada@example.com'));
    const known = await invite(dir, ws, owner.user.id, 'Ada@Example.com');
    const unknown = await invite(dir, ws, owner.user.id, 'nobody@example.com');
    expect(Object.keys(known)).toEqual(Object.keys(unknown));
    await person(dir, github('ba_1', 'ada@example.com')); // signing in again doesn't join either
    expect((await dir.members(ws)).map((m) => m.id)).toEqual([owner.user.id]);
    expect((await dir.workspaces(me.user.id)).map((w) => w.id)).toEqual([me.personal!.id]);

    const [invitation] = await dir.invitations(me.user.id);
    expect(invitation).toEqual({ id: known.rule.id, workspace: owner.personal!.name, role: 'member', created: expect.any(Number), from: { name: 'Matt', email: 'owner@example.org' } });
    expect(await dir.acceptInvitation(me.user.id, invitation.id)).toEqual({ id: ws, name: owner.personal!.name, role: 'member' });
    // the older workspace is someone else's: the person's own still comes first
    expect((await dir.workspaces(me.user.id)).map((w) => w.id)).toEqual([me.personal!.id, ws]);
    expect((await dir.rules(ws)).map((r) => r.value)).toEqual(['nobody@example.com']);
    expect(await dir.acceptInvitation(me.user.id, invitation.id)).toBeNull();
  });

  it('refuses a value that isn’t text or is too long before any pattern sees it', async () => {
    const { dir } = directory();
    const owner = await person(dir, access('admin', 'owner@example.org'));
    const ws = owner.personal!.id;
    const add = (kind: 'email' | 'domain' | 'group' | 'everyone', value: unknown) => dir.addRule(ws, { kind, value: value as string, role: 'member' }, owner.user.id, true);
    for (const value of [{ toString: () => 'x' }, 'everybody', null]) {
      expect(() => ruleInput(value, 'ada@example.com', 'member')).toThrow('Unknown kind');
      expect(() => ruleInput('email', 'ada@example.com', value)).toThrow('Pick a role');
    }
    for (const value of [5, {}, ['ada@example.com'], true]) await expect(add('email', value)).rejects.toThrow('as text');
    const match = vi.spyOn(RegExp.prototype, 'test');
    for (const [kind, size] of [['email', 255], ['email', 200_000], ['domain', 200_000], ['group', 200_000], ['everyone', 200_000]] as const)
      await expect(add(kind, '@' + '.'.repeat(size))).rejects.toThrow('too long');
    expect(match).not.toHaveBeenCalled();
    match.mockRestore();
    // a group's name comes from the identity provider, and can be longer than an address
    expect((await add('group', 'g'.repeat(1000))).rule.value).toHaveLength(1000);
    // the longest address there can be still gets its invitation
    expect((await add('email', 'a'.repeat(64) + '@' + 'b'.repeat(185) + '.com')).rule.value).toHaveLength(254);
    expect(await dir.rules(ws)).toHaveLength(2);
  });

  it('someone invited before their first sign-in still starts in a workspace of their own', async () => {
    const { dir } = directory();
    const owner = await person(dir, github('ba_o', 'owner@example.org'));
    await invite(dir, owner.personal!.id, owner.user.id, 'ada@example.com');
    const me = await person(dir, github('ba_1', 'ada@example.com'));
    expect(me.personal).not.toBeNull();
    expect((await dir.workspaces(me.user.id)).map((w) => w.id)).toEqual([me.personal!.id]);
    expect(await dir.invitations(me.user.id)).toHaveLength(1);
  });

  it('can only be answered by the person they were sent to, with a verified email', async () => {
    const { dir } = directory();
    const owner = await person(dir, github('ba_o', 'owner@example.org'));
    const ws = owner.personal!.id;
    const { rule } = await invite(dir, ws, owner.user.id, 'ada@example.com');
    const stranger = (await person(dir, github('ba_2', 'eve@example.com'))).user.id;
    const unverified = (await person(dir, { ...github('ba_3', 'ada@example.com', []), emailVerified: false })).user.id;
    for (const id of [stranger, unverified]) {
      expect(await dir.invitations(id)).toEqual([]);
      expect(await dir.acceptInvitation(id, rule.id)).toBeNull();
      expect(await dir.declineInvitation(id, rule.id)).toBe(false);
      expect(await dir.role(id, ws)).toBeNull();
    }
  });

  it('can’t be used to join through a domain rule’s id', async () => {
    const { dir } = directory();
    const owner = await person(dir, access('admin', 'owner@example.org'));
    const { rule } = await dir.addRule(owner.personal!.id, { kind: 'domain', value: 'example.com', role: 'admin' }, owner.user.id, true);
    const me = (await person(dir, github('ba_1', 'ada@example.com'))).user.id;
    expect(await dir.acceptInvitation(me, rule.id)).toBeNull();
    expect(await dir.role(me, owner.personal!.id)).toBeNull();
  });

  it('declining hides one without telling the inviter; withdrawing closes it; inviting again replaces it', async () => {
    const { dir } = directory();
    const owner = await person(dir, github('ba_o', 'owner@example.org'));
    const ws = owner.personal!.id;
    const me = (await person(dir, github('ba_1', 'ada@example.com'))).user.id;
    const first = (await invite(dir, ws, owner.user.id, 'ada@example.com', 'admin')).rule;
    const before = await dir.rules(ws);
    expect(await dir.declineInvitation(me, first.id)).toBe(true);
    expect(await dir.rules(ws)).toEqual(before);
    expect(await dir.invitations(me)).toEqual([]);
    expect(await dir.acceptInvitation(me, first.id)).toBeNull();

    const second = (await invite(dir, ws, owner.user.id, 'ada@example.com', 'reader')).rule;
    expect((await dir.rules(ws)).map((r) => [r.id, r.role])).toEqual([[second.id, 'reader']]);
    expect(await dir.invitations(me)).toHaveLength(1);
    await dir.removeRule(ws, second.id);
    expect(await dir.acceptInvitation(me, second.id)).toBeNull();
  });

  it('never changes the role of someone who is already a member', async () => {
    const { dir } = directory();
    const owner = await person(dir, github('ba_o', 'owner@example.org'));
    const ws = owner.personal!.id;
    const me = (await person(dir, github('ba_1', 'ada@example.com'))).user.id;
    await invite(dir, ws, owner.user.id, 'ada@example.com', 'reader');
    await dir.acceptInvitation(me, (await dir.invitations(me))[0].id);
    await expect(invite(dir, ws, owner.user.id, 'ada@example.com', 'admin')).rejects.toThrow(/already a member/);
    // another of their addresses: nothing to accept, and nothing said about whose it is
    await dir.link(me, github('ba_2', 'ada@work.example'), false);
    const { rule } = await invite(dir, ws, owner.user.id, 'ada@work.example', 'admin');
    expect(await dir.invitations(me)).toEqual([]);
    expect(await dir.acceptInvitation(me, rule.id)).toBeNull();
    expect(await dir.role(me, ws)).toBe('reader');
  });

  it('keeps members who joined before invitations needed accepting, and leaves the rest pending', async () => {
    const { dir, restart } = directory((db) => {
      db.exec(`ALTER TABLE rules DROP COLUMN declined;
        INSERT INTO users (id, email, name, handle, pw, created) VALUES ('u_o', 'owner@example.org', 'O', 'o', '', 1), ('u_1', 'Ada@example.com', 'Ada', 'ada', '', 1), ('u_2', 'bob@example.com', 'Bob', 'bob', '', 1);
        INSERT INTO workspaces (id, name, owner, created) VALUES ('w_1', 'Team', 'u_o', 1);
        INSERT INTO memberships VALUES ('u_o', 'w_1', 'owner'), ('u_1', 'w_1', 'member');
        INSERT INTO rules VALUES ('r_1', 'w_1', 'email', 'ada@example.com', 'member', 1, 'u_o'), ('r_2', 'w_1', 'email', 'bob@example.com', 'member', 1, 'u_o'), ('r_3', 'w_1', 'domain', 'example.com', 'reader', 1, 'u_o');`);
    });
    for (const d of [dir, restart()]) {
      expect(await d.role('u_1', 'w_1')).toBe('member');
      expect((await d.rules('w_1')).map((r) => r.id)).toEqual(['r_2', 'r_3']);
      expect(await d.invitations('u_2')).toHaveLength(1);
      expect(await d.role('u_2', 'w_1')).toBeNull();
    }
  });
});

describe('Managed OAuth verification', () => {
  it('shows the same five words across devices and expires exactly 24 hours from the first request', async () => {
    const { dir, restart, db, setAlarm } = directory();
    const { user, personal } = await person(dir, access('one', 'one@example.org'));
    const ws = personal!.id;
    const start = Date.now();
    const expires = start + 86_400_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const words = await dir.requestAccess(user.id, 'client', ws);
      expect(words).toMatch(/^[a-z]+( [a-z]+){4}$/);
      expect(new Set(words!.split(' ')).size).toBe(5);
      expect(setAlarm).toHaveBeenCalledWith(expires);
      clock.mockReturnValue(expires - 1);
      const again = restart();
      expect(await again.requestAccess(user.id, 'client', ws)).toBe(words);
      expect(await again.pendingAccess(user.id, ws)).toEqual([{ words, expires }]);
      clock.mockReturnValue(expires);
      expect(await again.pendingAccess(user.id, ws)).toEqual([]);
      expect(await again.verifyAccess(user.id, words!, ws, 'read')).toBe(false);
      const fresh = await again.requestAccess(user.id, 'client', ws);
      expect(fresh).not.toBe(words);
      await again.alarm();
      expect(db.prepare('SELECT words FROM access_attempts').all()).toEqual([{ words: fresh }]);
      expect(setAlarm).toHaveBeenLastCalledWith(expires + 86_400_000);
    } finally {
      clock.mockRestore();
    }
  });

  it('bounds outstanding requests while preserving retries and isolating accounts', async () => {
    const { dir } = directory();
    const { user, personal } = await person(dir, access('one', 'one@example.org'));
    const other = await person(dir, access('two', 'two@example.org'));
    const phrases = await Promise.all(Array.from({ length: 20 }, (_, i) => dir.requestAccess(user.id, 'c' + i, '')));
    expect(new Set(phrases).size).toBe(20);
    expect(await dir.requestAccess(user.id, 'overflow', '')).toBeNull();
    expect(await dir.requestAccess(user.id, 'c0', '')).toBe(phrases[0]);
    expect(await dir.requestAccess(other.user.id, 'c0', '')).toBeTruthy();
    expect(await dir.pendingAccess(user.id, personal!.id)).toHaveLength(20);
  });

  it('binds approval to the person, requested workspace and signed client, and consumes it once', async () => {
    const { dir } = directory();
    const { user, personal } = await person(dir, access('one', 'one@example.org'));
    const other = await person(dir, access('two', 'two@example.org'));
    const ws = personal!.id;
    const second = dir.createWorkspace(user.id, 'Office').id;
    const words = (await dir.requestAccess(user.id, 'client', 'office'))!;
    expect(await dir.pendingAccess(user.id, ws)).toEqual([]);
    expect(await dir.pendingAccess(other.user.id, second)).toEqual([]);
    expect(await dir.verifyAccess(user.id, words, ws, 'read')).toBe(false);
    expect(await dir.verifyAccess(user.id, 'client', second, 'write')).toBe(false);
    const any = (await dir.requestAccess(user.id, 'client', ''))!;
    expect(await dir.verifyAccess(other.user.id, any, other.personal!.id, 'write')).toBe(false);
    expect(await dir.pendingAccess(user.id, second)).toHaveLength(2);
    expect(await dir.accessClients(user.id)).toEqual([]);
    expect(await dir.verifyAccess(user.id, words, second, 'read')).toBe(true);
    expect(await dir.accessClients(user.id)).toEqual([{ client: 'client', workspaceId: second, scope: 'read' }]);
    expect(await dir.verifyAccess(user.id, any, ws, 'write')).toBe(false);
    expect(await dir.requestAccess(user.id, 'client', ws)).toBeNull();
    await dir.revokeAccessClient(user.id, 'client', second);
    expect(await dir.verifyAccess(user.id, words, second, 'read')).toBe(false);
    expect(await dir.accessClients(user.id)).toEqual([]);
  });
});

describe('workspace authorization', () => {
  it('keeps demotions and removals across sign-in and does not revive agent grants on re-invite', async () => {
    const { dir, restart } = directory();
    const owner = await person(dir, access('admin', 'owner@example.org'));
    const ws = owner.personal!.id;
    const login = access('second', 'member@example.org');
    const member = (await person(dir, login)).user.id;
    await dir.addRule(ws, { kind: 'domain', value: 'example.org', role: 'member' }, owner.user.id, true);
    const first = await dir.createToken(member, ws, 'first', 'write');
    const words = await dir.requestAccess(member, 'client-a', ws);
    expect(await dir.verifyAccess(member, words!, ws, 'write')).toBe(true);
    await expect(dir.setRole(ws, member, 'unknown' as never)).rejects.toThrow();
    expect(await dir.personalAccess(member, ws)).toEqual({ generation: 0, valid: true });
    await dir.setRole(ws, member, 'reader');
    expect(await dir.personalAccess(member, ws)).toBeNull();
    await person(dir, login);
    expect(await dir.role(member, ws)).toBe('reader');
    expect((await dir.verifyToken(first.token))?.scope).toBe('read');
    const next = await dir.requestAccess(member, 'client-b', ws);
    expect(await dir.verifyAccess(member, next!, ws, 'write')).toBe(false);
    const second = await dir.createToken(member, ws, 'second', 'write');
    expect(second.info.scope).toBe('read');
    await dir.setRole(ws, member, 'member');
    expect(await dir.personalAccess(member, ws)).toEqual({ generation: 1, valid: true });
    expect(await dir.sharingMembers(ws)).toContainEqual({ id: member, role: 'member', generation: 1 });
    expect((await dir.verifyToken(second.token))?.scope).toBe('read');
    await dir.removeMember(ws, member);
    const again = restart();
    await person(again, login);
    expect(await again.role(member, ws)).toBeNull();
    await expect(again.createToken(member, ws, 'denied', 'read')).rejects.toThrow();
    expect(await again.verifyAccess(member, next!, ws, 'read')).toBe(false);
    await again.addRule(ws, { kind: 'email', value: login.email, role: 'reader' }, owner.user.id, true);
    expect(await again.role(member, ws)).toBeNull();
    expect(await again.sharingMembers(ws)).toEqual([{ id: owner.user.id, role: 'owner', generation: 0 }]);
    expect(await again.acceptInvitation(member, (await again.invitations(member))[0].id)).toMatchObject({ id: ws, role: 'reader' });
    expect(await again.sharingMembers(ws)).toContainEqual({ id: member, role: 'reader', generation: 2 });
    expect(await again.role(member, ws)).toBe('reader');
    expect(await again.generation(member, ws)).toBe(2);
    expect(await again.verifyToken(first.token)).toBeNull();
    expect(await again.accessClients(member)).toEqual([]);
  });
});

describe('how many workspaces an account can own', () => {
  it('stops at three, counting only those it owns, and frees a place when one is deleted', async () => {
    const { dir, restart } = directory();
    const { user, personal } = await person(dir, github('a', 'a@example.org'));
    const host = await person(dir, github('b', 'b@example.org'));
    await dir.addRule(host.personal!.id, { kind: 'email', value: 'a@example.org', role: 'member' }, host.user.id, false);
    const [invitation] = await dir.invitations(user.id);
    const attempts = await Promise.all(Array.from({ length: 5 }, (_, i) => dir.newWorkspace(user.id, 'W' + i)));
    expect(attempts.filter(Boolean)).toHaveLength(2);
    expect(await restart().newWorkspace(user.id, 'More')).toBeNull();
    // other people's don't count, either way
    expect(await dir.acceptInvitation(user.id, invitation.id)).toBeTruthy();
    expect(await dir.newWorkspace(host.user.id, 'Theirs')).toMatchObject({ role: 'owner' });
    expect(await dir.workspaces(user.id)).toHaveLength(4);
    await dir.deleteWorkspace(personal!.id);
    expect(await dir.newWorkspace(user.id, 'Room again')).toMatchObject({ role: 'owner' });
    expect(await dir.newWorkspace(user.id, 'More')).toBeNull();
  });

  it('keeps what someone already has, and leaves the private deployment alone', async () => {
    const { dir, env } = directory();
    const { user } = await person(dir, github('a', 'a@example.org'));
    env.DEPLOYMENT = 'private';
    for (let i = 0; i < 4; i++) expect(await dir.newWorkspace(user.id, 'W' + i)).not.toBeNull();
    env.DEPLOYMENT = undefined;
    expect(await dir.workspaces(user.id)).toHaveLength(5);
    expect(await dir.newWorkspace(user.id, 'More')).toBeNull();
  });
});

describe('instance settings', () => {
  it('applies validated limits across evictions without resetting usage or overriding individual storage', async () => {
    const { dir, env, restart } = directory();
    const { user, personal } = await person(dir, github('1', 'owner@example.org'));
    const ws = personal!.id;
    const limits = { chat: 1, agents: 2, workspaces: 1, uploadMB: 1, storageMB: 2 };
    expect(dir.updateInstancePolicy(user.id, 0, limits)).toMatchObject({ status: 403 });
    env.INSTANCE_ADMINS = 'other, ' + user.id;
    expect(dir.updateInstancePolicy('other-person', 0, limits)).toMatchObject({ status: 403 });
    for (const bad of [null, {}, { ...limits, chat: null }, { ...limits, chat: '0' }, { ...limits, uploadMB: 26 },
      { ...limits, agents: -1 }, { ...limits, workspaces: 0 }, { ...limits, storageMB: 0.1 }, { ...limits, extra: 1 }])
      expect(dir.updateInstancePolicy(user.id, 0, bad)).toMatchObject({ status: 400 });
    await dir.takeAiRequest(user.id);
    await dir.takeWorkspaceAiRequest(ws);
    expect(dir.updateInstancePolicy(user.id, 0, limits)).toEqual({ revision: 1, limits });
    const next = restart();
    expect(next.instancePolicy()).toEqual({ revision: 1, limits });
    expect(next.updateInstancePolicy(user.id, 0, limits)).toMatchObject({ status: 409 });
    expect(await next.takeAiRequest(user.id)).toBe(false);
    expect(await next.newWorkspace(user.id, 'Another')).toBeNull();
    expect(await next.workspaceAiQuota(ws)).toEqual({ remaining: 1, limit: 2 });
    expect(await next.takeWorkspaceAiRequest(ws)).toBe(true);
    expect(await next.takeWorkspaceAiRequest(ws)).toBe(false);
    expect(await next.reserveUpload(ws, 'big', 1048577)).toEqual({ error: 'size', max: 1048576 });
    expect(await next.fileQuota(user.id)).toEqual({ used: 0, limit: 2097152 });
    env.FILE_QUOTA_MB_OVERRIDES = JSON.stringify({ [user.id]: 0 });
    expect(await next.reserveUpload(ws, 'small', 1)).toEqual({ error: 'full' });
    expect(next.updateInstancePolicy(user.id, 1, { ...limits, chat: 2 })).toMatchObject({ revision: 2 });
    expect(await next.aiQuota(user.id)).toEqual({ remaining: 1, limit: 2 });
  });

  it('can cap private instances and disable included inference even on the first request of a day', async () => {
    const { dir, env } = directory();
    env.DEPLOYMENT = 'private';
    env.INSTANCE_ADMINS = 'admin';
    const { user, personal } = await person(dir, access('1', 'me@example.org'));
    const { limits } = dir.instancePolicy();
    expect(limits).toMatchObject({ chat: null, agents: null, workspaces: null });
    dir.updateInstancePolicy('admin', 0, { ...limits, chat: 0, agents: 0 });
    expect(await dir.takeAiRequest(user.id)).toBe(false);
    expect(await dir.takeWorkspaceAiRequest(personal!.id)).toBe(false);
  });
});

it('allows either public administrator to save settings and checks that each owns the active login', async () => {
  const { env, dir } = directory();
  env.DEPLOYMENT = 'public';
  const primary = github('first', 'first@example.org');
  const additional = github('second', 'second@example.org');
  env.INSTANCE_ADMIN_EMAIL_SHA256 = [primary, additional].map(login => adminEmailHash(login.email)).join(',');
  const first = await person(dir, primary);
  const second = await person(dir, additional);
  const outsider = github('third', 'third@example.org');
  const third = await person(dir, outsider);
  const { limits } = dir.instancePolicy();
  expect(dir.updateInstancePolicy(first.user.id, 0, limits, primary)).toMatchObject({ revision: 1 });
  expect(dir.updateInstancePolicy(first.user.id, 1, limits, additional)).toMatchObject({ status: 403 });
  expect(dir.updateInstancePolicy(third.user.id, 1, limits, outsider)).toMatchObject({ status: 403 });
  expect(dir.updateInstancePolicy(second.user.id, 1, limits, { ...additional, emailVerified: false })).toMatchObject({ status: 403 });
  expect(dir.updateInstancePolicy(second.user.id, 1, limits, additional)).toMatchObject({ revision: 2 });
  env.INSTANCE_ADMIN_EMAIL_SHA256 = adminEmailHash(primary.email);
  expect(dir.updateInstancePolicy(second.user.id, 2, limits, additional)).toMatchObject({ status: 403 });
});

it('limits hosted administration to the currently verified provider login and rechecks its owner on writes', async () => {
  for (const mode of ['private', 'public'] as const) {
    const { env, dir } = directory();
    env.DEPLOYMENT = mode;
    env.INSTANCE_ADMIN_EMAIL_SHA256 = adminEmailHash('Owner@Example.org');
    const owner = (mode === 'private' ? access : github)('admin-login', 'owner@example.org');
    const other = (mode === 'private' ? access : github)('second-login', 'other@example.org');
    const { user } = await person(dir, owner);
    const second = await person(dir, other);
    const { limits } = dir.instancePolicy();
    for (const login of [undefined, other, { ...owner, emailVerified: false }, { ...owner, sub: other.sub },
      { ...owner, agentClient: 'agent' }, { ...owner, email: other.email, verifiedEmails: [owner.email] }]) {
      expect(dir.updateInstancePolicy(user.id, 0, limits, login)).toMatchObject({ status: 403 });
    }
    expect(dir.updateInstancePolicy(second.user.id, 0, limits, owner)).toMatchObject({ status: 403 });
    expect(dir.updateInstancePolicy(user.id, 0, limits, owner)).toMatchObject({ revision: 1 });
    await person(dir, { ...owner, emailVerified: false });
    expect(dir.updateInstancePolicy(user.id, 1, limits, owner)).toMatchObject({ status: 403 });
  }
});

it('limits the access rules of a workspace and the API tokens of a person', async () => {
  const { dir, db } = directory();
  const owner = await person(dir, github('g_1', 'ada@example.org'));
  const ws = owner.personal!.id;
  const rule = db.prepare("INSERT INTO rules (id, workspace_id, kind, value, role, created, created_by) VALUES (?, ?, 'email', ?, 'member', 1, ?)");
  for (let i = 0; i < 199; i++) rule.run('r' + i, ws, `p${i}@example.org`, owner.user.id);
  const invite = (value: string) => dir.addRule(ws, { kind: 'email', value, role: 'member' }, owner.user.id, false);
  await invite('last@example.org');
  await expect(invite('over@example.org')).rejects.toThrow(/200 invitations/);
  await invite('last@example.org'); // sending one again replaces it
  for (let i = 0; i < 50; i++) await dir.createToken(owner.user.id, ws, 't' + i, 'read');
  await expect(dir.createToken(owner.user.id, ws, 'over', 'read')).rejects.toThrow(/50 API tokens/);
});
