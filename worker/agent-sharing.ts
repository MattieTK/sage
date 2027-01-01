import type { AgentShare, ShareAction, ShareLink, SharePolicy, ShareRole, ShareSummary, ShareText } from '../shared/agent-sharing';
import { read, write, type Vault } from './encryption';
import { canWrite } from './permissions';

export const SHARE_TABLES = `
  CREATE TABLE IF NOT EXISTS agent_shares (id TEXT PRIMARY KEY, data BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS agent_share_revisions (
    share TEXT, revision TEXT, data BLOB NOT NULL, PRIMARY KEY(share, revision)
  );
  CREATE TABLE IF NOT EXISTS agent_share_proposals (
    share TEXT, proposal TEXT, data BLOB NOT NULL, PRIMARY KEY(share, proposal)
  );
`;

export interface SharingMember { id: string; role: string; generation: number }
type Subject = { user: string; generation: number };
type Policy = { general: ShareRole | null; grants: (Subject & { role: ShareRole })[] };
interface Definition {
  owner: Subject;
  policy: Policy;
  name: string;
  version: string;
  revision: string;
  transfer?: Subject;
  // Keep a run approval only while effective Run access is uninterrupted.
  epoch: string;
  teamEpoch: string;
  retained: { user: string; epoch: string }[];
}
type Revision = ShareText & { author: Subject; at: number };

const roles: (ShareRole | null)[] = [null, 'view', 'run', 'edit'];
const runs = (role?: AgentShare['role'] | null) => role === 'run' || role === 'edit' || role === 'owner';
const uuid = () => crypto.randomUUID();
const subject = (member: SharingMember) => ({ user: member.id, generation: member.generation });
const same = (who: Subject, member?: SharingMember) => who.user === member?.id && who.generation === member.generation;
const epoch = (d: Definition, user: string) => d.retained.find(r => r.user === user)?.epoch ?? d.epoch;
const approval = (d: Definition, m: SharingMember) => m.generation + ':' + m.id + ':' + epoch(d, m.id);

function effective(d: Definition, member?: SharingMember): AgentShare['role'] | null {
  if (!member) return null;
  if (same(d.owner, member)) return canWrite(member.role) ? 'owner' : null;
  const direct = d.policy.grants.find(g => same(g, member))?.role ?? null;
  const role = roles[Math.max(roles.indexOf(direct), roles.indexOf(d.policy.general))];
  if (canWrite(member.role)) return role;
  return member.role === 'reader' && role ? 'view' : null;
}

export class ShareError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
function unavailable(): never { throw new ShareError('Shared agent unavailable.', 404); }
function conflict(): never { throw new ShareError('Sharing changed. Reload and review the agent again.', 409); }
function denied(): never { throw new ShareError('You do not have permission to make this change.', 403); }

function text(input: ShareText): ShareText {
  if (typeof input.name !== 'string' || !input.name.trim() || input.name.length > 240 ||
      typeof input.instructions !== 'string' || !input.instructions.trim() || input.instructions.length > 128000)
    throw new ShareError('Enter a name of up to 240 characters and instructions of up to 128,000 characters.');
  return { name: input.name.trim(), instructions: input.instructions };
}

// All methods are synchronous. Resolve directory membership first, then check
// the latest policy, version and caller together inside the workspace object.
export class AgentShares {
  private members: Map<string, SharingMember>;
  constructor(private sql: SqlStorage, private vault: Vault | undefined, members: SharingMember[]) {
    this.members = new Map(members.map(m => [m.id, m]));
  }

  private valid(s?: Subject) {
    return !!s && same(s, this.members.get(s.user));
  }

  private writer(s?: Subject) {
    return !!s && this.valid(s) && canWrite(this.members.get(s.user)?.role);
  }

  private policy(owner: string, input: SharePolicy): Policy {
    if (!input || !roles.includes(input.general) || !Array.isArray(input.grants))
      throw new ShareError('Choose general access and any named people.');
    const seen = new Set([owner]);
    const grants = input.grants.map(item => {
      const m = this.members.get(item?.user);
      if (!m || seen.has(m.id) || roles.indexOf(item.role) < 1 ||
          (!canWrite(m.role) && (m.role !== 'reader' || item.role !== 'view')))
        throw new ShareError('Choose each current member once. Workspace readers can only view.');
      seen.add(m.id);
      return { ...subject(m), role: item.role };
    });
    return { general: input.general, grants };
  }

  private load(id: string) {
    if (typeof id !== 'string') return;
    const row = this.sql.exec('SELECT data FROM agent_shares WHERE id=?', id).toArray()[0];
    if (row) return JSON.parse(read(this.vault, ['agent-share', id], row.data)) as Definition;
  }

  private access(user: string, d?: Definition) {
    return d && this.writer(d.owner) ? effective(d, this.members.get(user)) : null;
  }

  // The owner's form can include named people. If any of them leave and
  // rejoin, a stale form must not grant their new membership the old rights.
  private version(d: Definition, role: AgentShare['role']) {
    if (role !== 'owner') return d.version;
    const stale = d.policy.grants.flatMap((g, i) => this.valid(g) ? [] : [i]);
    return stale.length ? d.version + '.' + stale.join('.') : d.version;
  }

  private summary(id: string, d: Definition, user: string, role: AgentShare['role']): ShareSummary {
    const transfer = d.transfer;
    return {
      id, name: d.name, owner: d.owner.user, role, version: this.version(d, role), revision: d.revision,
      general: d.policy.general, teamApproval: d.policy.general ? d.teamEpoch : '',
      approval: runs(role) ? approval(d, this.members.get(user)!) : '',
      ...(transfer && this.writer(transfer) && (role === 'owner' || user === transfer.user) && { transfer: transfer.user }),
    };
  }

  list(user: string): ShareSummary[] {
    const items: ShareSummary[] = [];
    for (const row of this.sql.exec('SELECT id,data FROM agent_shares ORDER BY rowid DESC')) {
      const id = String(row.id);
      const d: Definition = JSON.parse(read(this.vault, ['agent-share', id], row.data));
      const role = this.access(user, d);
      if (role) items.push(this.summary(id, d, user, role));
    }
    return items;
  }

  private revision(id: string, revision: string): Revision {
    const row = this.sql.exec('SELECT data FROM agent_share_revisions WHERE share=? AND revision=?', id, revision).toArray()[0];
    return JSON.parse(read(this.vault, ['agent-share-revision', id, revision], row.data));
  }

  private proposals(id: string) {
    return this.sql.exec('SELECT proposal,data FROM agent_share_proposals WHERE share=?', id).toArray().map(row => {
      const proposal = String(row.proposal);
      const body: Revision = JSON.parse(read(this.vault, ['agent-share-proposal', id, proposal], row.data));
      return { id: proposal, ...body };
    });
  }

  get(user: string, id: string): AgentShare | null {
    const d = this.load(id);
    const role = this.access(user, d);
    if (!d || !role) return null;
    const result: AgentShare = { ...this.summary(id, d, user, role), instructions: this.revision(id, d.revision).instructions };
    if (role === 'owner') {
      result.policy = { general: d.policy.general, grants: d.policy.grants.filter(g => this.valid(g)).map(({ user, role }) => ({ user, role })) };
      result.proposals = this.proposals(id).filter(p => this.writer(p.author) && this.access(p.author.user, d) === 'edit')
        .map(({ id, author, name, instructions }) => ({ id, author: author.user, name, instructions }));
    }
    return result;
  }

  // A local recheck after an await can only narrow a previous membership check.
  // Runtime authorization always supplies fresh membership data.
  current(user: string, link: ShareLink, install = false, localOnly = false) {
    const d = this.load(link?.id);
    if (!d || !link.approval || typeof link.approval !== 'string' || typeof link.revision !== 'string') return false;
    const member = localOnly ? { id: user, generation: Number(link.approval.split(':')[0]), role: 'member' } : this.members.get(user);
    if (!member || (!localOnly && !this.writer(d.owner)) || !runs(effective(d, member)) ||
        link.approval !== approval(d, member)) return false;
    return d.revision === link.revision || (!install && !!this.sql.exec(
      'SELECT 1 FROM agent_share_revisions WHERE share=? AND revision=?', link.id, link.revision).toArray().length);
  }

  // A team installation has its own authority. Individual Run grants only
  // allow triggering it while the publication is visible to the whole team.
  teamCurrent(link: ShareLink, install = false, localOnly = false) {
    const d = this.load(link?.id);
    if (!d || !d.policy.general || (!localOnly && !this.writer(d.owner)) ||
        link.approval !== d.teamEpoch || typeof link.revision !== 'string') return false;
    return d.revision === link.revision || (!install && !!this.sql.exec(
      'SELECT 1 FROM agent_share_revisions WHERE share=? AND revision=?', link.id, link.revision).toArray().length);
  }

  team(link: ShareLink, install = false): ShareText | null {
    if (!this.teamCurrent(link, install)) return null;
    const { name, instructions } = this.revision(link.id, link.revision);
    return { name, instructions };
  }

  canTeamRun(user: string, link: ShareLink) {
    return this.teamCurrent(link) && runs(this.access(user, this.load(link.id)));
  }

  instructions(user: string, link: ShareLink, install = false): ShareText | null {
    if (!this.current(user, link, install, false)) return null;
    const { name, instructions } = this.revision(link.id, link.revision);
    return { name, instructions };
  }

  private publish(id: string, d: Definition, revision: Revision) {
    d.revision = uuid();
    d.name = revision.name;
    const data = write(this.vault, ['agent-share-revision', id, d.revision], JSON.stringify(revision));
    this.sql.exec('INSERT INTO agent_share_revisions VALUES(?,?,?)', id, d.revision, data);
    // Proposals and transfer offers apply only to the revision reviewed.
    this.sql.exec('DELETE FROM agent_share_proposals WHERE share=?', id);
    delete d.transfer;
  }

  private save(id: string, d: Definition) {
    d.version = uuid();
    this.sql.exec('INSERT OR REPLACE INTO agent_shares VALUES(?,?)', id, write(this.vault, ['agent-share', id], JSON.stringify(d)));
    return { id };
  }

  private setAccess(id: string, d: Definition, policy: Policy) {
    // When general Run access ends, issue a fresh epoch. Carry previous
    // approval only for those who retain Run through a named grant, or vice versa.
    const next = { ...d, policy };
    const newEpoch = runs(d.policy.general) && runs(policy.general) ? d.epoch : uuid();
    const retained = [];
    const affected = new Set([d.owner.user, ...d.retained.map(r => r.user),
      ...d.policy.grants.map(g => g.user), ...policy.grants.map(g => g.user)]);
    for (const user of affected) {
      const m = this.members.get(user);
      if (!runs(effective(d, m)) || !runs(effective(next, m))) continue;
      const token = epoch(d, user);
      if (token !== newEpoch) retained.push({ user, epoch: token });
    }
    if (!policy.general) d.teamEpoch = uuid();
    Object.assign(d, { policy, epoch: newEpoch, retained });
    delete d.transfer;
    for (const p of this.proposals(id)) {
      if (!this.writer(p.author) || this.access(p.author.user, d) !== 'edit')
        this.sql.exec('DELETE FROM agent_share_proposals WHERE share=? AND proposal=?', id, p.id);
    }
  }

  change(user: string, a: ShareAction) {
    const member = this.members.get(user);
    if (!member || !canWrite(member.role)) denied();
    if (!a || typeof a !== 'object') throw new ShareError('Choose a sharing action.');
    const author = subject(member);
    if (a.action === 'create') {
      const id = uuid();
      const d: Definition = { owner: author, version: '', revision: '', name: '', policy: this.policy(user, a.policy), epoch: uuid(), teamEpoch: uuid(), retained: [] };
      this.publish(id, d, { ...text(a), author, at: Date.now() });
      return this.save(id, d);
    }
    const id = a.id, d = this.load(id);
    const role = this.access(user, d);
    if (!d || !role) unavailable();
    if (a.version !== this.version(d, role)) conflict();

    if (a.action === 'propose') {
      if (role !== 'edit') denied();
      const proposal = uuid(), data = write(this.vault, ['agent-share-proposal', id, proposal],
        JSON.stringify({ ...text(a), author, at: Date.now() }));
      for (const p of this.proposals(id)) if (p.author.user === user)
        this.sql.exec('DELETE FROM agent_share_proposals WHERE share=? AND proposal=?', id, p.id);
      this.sql.exec('INSERT INTO agent_share_proposals VALUES(?,?,?)', id, proposal, data);
    } else if (a.action === 'accept' || a.action === 'decline') {
      if (!d.transfer || !same(d.transfer, member)) denied();
      if (a.action === 'accept') {
        d.owner = author;
        d.policy.grants = d.policy.grants.filter(g => g.user !== user);
        d.epoch = uuid();
        d.teamEpoch = uuid();
        d.retained = [];
        this.sql.exec('DELETE FROM agent_share_proposals WHERE share=?', id);
      }
      delete d.transfer;
    } else {
      if (role !== 'owner') denied();
      switch (a.action) {
        case 'access': this.setAccess(id, d, this.policy(user, a.policy)); break;
        case 'publish': this.publish(id, d, { ...text(a), author, at: Date.now() }); break;
        case 'approve':
        case 'reject': {
          const p = this.proposals(id).find(p => p.id === a.proposal);
          if (!p || !this.writer(p.author) || this.access(p.author.user, d) !== 'edit') conflict();
          if (a.action === 'approve') this.publish(id, d, { ...text(p), author: p.author, at: Date.now() });
          else this.sql.exec('DELETE FROM agent_share_proposals WHERE share=? AND proposal=?', id, p.id);
          break;
        }
        case 'transfer': {
          if (a.user === null) { delete d.transfer; break; }
          const target = this.members.get(a.user);
          if (!target || target.id === user || !canWrite(target.role) || !effective(d, target))
            throw new ShareError('Choose a workspace writer who already has access to this agent.');
          d.transfer = subject(target);
          break;
        }
        case 'retire':
          this.sql.exec('DELETE FROM agent_share_proposals WHERE share=?', id);
          this.sql.exec('DELETE FROM agent_share_revisions WHERE share=?', id);
          this.sql.exec('DELETE FROM agent_shares WHERE id=?', id);
          return { id };
        default: throw new ShareError('Choose a sharing action.');
      }
    }
    return this.save(id, d);
  }
}
