import { openAIReasoning } from '../shared/models';
import { backgroundModelInfo, type AgentConfig } from '../shared/agents';
import type { PersonalSettings, PersonalPage, ToolGrant } from '../shared/connections';
import { isTimeZone, parseSchedule } from '../shared/schedule';
import { read, write, type Vault } from './encryption';

export interface Subscription {
  publication?: import('../shared/agent-sharing').ShareLink;
  user: string;
  target: string;
  generation: number;
  instance: string;
  version: string;
  grants: ToolGrant[];
  recipes?: import('../shared/recipes').InstalledRecipe[];
  // Keep the old snapshot field so existing private runs and alarms survive.
  approved?: PersonalPage;
  settings?: PersonalSettings;
  lastScheduled?: string;
  claim?: { operation: string; note: string; at: number };
}

export const SUBSCRIPTION_TABLES = `
  CREATE TABLE IF NOT EXISTS personal_agents (
    instance TEXT PRIMARY KEY, user_id TEXT, target TEXT, generation INTEGER,
    active INTEGER, data BLOB
  );
  CREATE UNIQUE INDEX IF NOT EXISTS personal_active ON personal_agents(user_id, target) WHERE active=1;
  CREATE INDEX IF NOT EXISTS personal_target ON personal_agents(target);
`;

// Personal data is deliberately outside the entity log. Archives keep only the
// ownership index needed to find old private answers and clean up their objects.
export class Subscriptions {
  constructor(private sql: SqlStorage, private vault?: Vault) {}

  private decode(row?: Record<string, unknown>): Subscription | undefined {
    if (!row?.data) return;
    const record: Subscription = JSON.parse(read(this.vault, ['subscription', String(row.instance)], row.data));
    if (record.user !== row.user_id || record.target !== row.target || record.generation !== row.generation || record.instance !== row.instance)
      throw new Error('Subscription identity mismatch');
    return record;
  }

  current(user: string, target: string) {
    return this.decode(this.sql.exec('SELECT * FROM personal_agents WHERE user_id=? AND target=? AND active=1', user, target).toArray()[0]);
  }

  byInstance(instance: string) {
    return this.decode(this.sql.exec('SELECT * FROM personal_agents WHERE instance=? AND active=1', instance).toArray()[0]);
  }

  put(record: Subscription) {
    const { instance, user, target, generation } = record;
    const data = write(this.vault, ['subscription', instance], JSON.stringify(record));
    this.sql.exec('INSERT OR REPLACE INTO personal_agents VALUES(?,?,?,?,1,?)', instance, user, target, generation, data);
  }

  remove(instance: string) {
    this.sql.exec('DELETE FROM personal_agents WHERE instance=?', instance);
  }

  archive(instance: string) {
    this.sql.exec('UPDATE personal_agents SET active=0,data=NULL WHERE instance=?', instance);
  }

  rows(user?: string, target?: string) {
    return this.sql.exec('SELECT instance,user_id,target,generation,active FROM personal_agents WHERE (? IS NULL OR user_id=?) AND (? IS NULL OR target=?) ORDER BY rowid DESC',
      user ?? null, user ?? null, target ?? null, target ?? null).toArray()
      .map(r => ({ instance: String(r.instance), user: String(r.user_id), target: String(r.target), generation: Number(r.generation), active: !!r.active }));
  }

  forget(user: string) {
    this.sql.exec('DELETE FROM personal_agents WHERE user_id=?', user);
  }
}

export function personalPage(page: PersonalPage | undefined): PersonalPage {
  if (!page || typeof page.name !== 'string' || !page.name.trim() || page.name.length > 240 ||
      typeof page.instructions !== 'string' || page.instructions.length > 128000)
    throw new Error('Enter an agent name and keep instructions under 128,000 characters.');
  const model = backgroundModelInfo(page.model);
  if (model.id !== page.model) throw new Error('Choose an available model.');
  return { name: page.name.trim(), instructions: page.instructions, model: model.id,
    ...(model.provider === 'openai' && { reasoning: openAIReasoning(page.reasoning) }) };
}

export function personalSettings(v: PersonalSettings | undefined, sites: string[]): PersonalSettings {
  if (!v || typeof v.enabled !== 'boolean' || typeof v.schedule !== 'string' || v.schedule.length > 150 ||
      typeof v.timezone !== 'string' || !isTimeZone(v.timezone) || (v.enabled && !parseSchedule(v.schedule)))
    throw new Error('Choose a valid time zone and schedule, for example daily at 9am.');
  if (typeof v.memory !== 'string' || typeof v.next !== 'string' || v.memory.length > 8000 || v.next.length > 8000)
    throw new Error('Keep each private note under 8,000 characters.');
  if (!Array.isArray(v.sites) || v.sites.length > 16 || v.sites.some(h => !sites.includes(h))) throw new Error('Review the allowed websites.');
  return { enabled: v.enabled, schedule: v.schedule.trim(), timezone: v.timezone, memory: v.memory, next: v.next, sites: [...new Set(v.sites)] };
}

export function personalConfig(record: Subscription, workspaceId: string, ownerId: string): AgentConfig {
  const { name, model, reasoning } = record.approved!;
  const { enabled, schedule, timezone } = record.settings!;
  return { workspaceId, ownerId, agentId: record.target.slice(6), instance: record.instance, subscriber: record.user,
    ...(record.publication && { linked: true }), via: 'sage', name, model, reasoning, enabled, schedule, timezone, spec: parseSchedule(schedule) };
}
