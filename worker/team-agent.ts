import type { TeamSettings } from '../shared/team-agent';
import type { ShareLink } from '../shared/agent-sharing';
import { backgroundModelInfo } from '../shared/agents';
import { isTimeZone, parseSchedule } from '../shared/schedule';
import { read, write, type Vault } from './encryption';

export const TEAM_TABLES = `
  CREATE TABLE IF NOT EXISTS team_agents (runtime TEXT PRIMARY KEY, share TEXT, data BLOB);
  CREATE UNIQUE INDEX IF NOT EXISTS team_active ON team_agents(share) WHERE data IS NOT NULL;
`;

export interface TeamRecord extends TeamSettings {
  publication: ShareLink;
  runtime: string;
  version: string;
  owner: string;
}

// Names for managed runs are disjoint from both workspace:page and personal
// runtimes. A synced entity, including an imported or restored page with the
// same ID, cannot configure a managed job or address its history.
export class TeamAgents {
  constructor(private sql: SqlStorage, private vault?: Vault) {}

  active(id: string): TeamRecord | null {
    const row = this.sql.exec('SELECT runtime,data FROM team_agents WHERE share=? AND data IS NOT NULL', id).toArray()[0];
    if (!row) return null;
    const record: TeamRecord = JSON.parse(read(this.vault, ['team-agent', id, String(row.runtime)], row.data));
    if (record.runtime !== row.runtime || record.publication.id !== id) throw new Error('Installation mismatch.');
    return record;
  }

  install(workspace: string, owner: string, publication: ShareLink, input: TeamSettings) {
    if (!input || typeof input.model !== 'string' || input.model !== backgroundModelInfo(input.model).id ||
        typeof input.allowRunners !== 'boolean' || typeof input.enabled !== 'boolean' ||
        typeof input.schedule !== 'string' || input.schedule.length > 150 || (input.enabled && !parseSchedule(input.schedule)) ||
        typeof input.timezone !== 'string' || !isTimeZone(input.timezone)) throw new Error('Review model, schedule and time zone.');
    const { enabled, schedule, timezone, allowRunners, model } = input;
    const runtime = 'team:' + workspace + ':' + crypto.randomUUID();
    const { id, revision, approval } = publication;
    const record: TeamRecord = { runtime, version: crypto.randomUUID(), owner, publication: { id, revision, approval },
      enabled, schedule: schedule.trim(), timezone, allowRunners, model };
    const data = write(this.vault, ['team-agent', id, runtime], JSON.stringify(record));
    this.sql.exec('INSERT INTO team_agents VALUES(?,?,?)', runtime, id, data);
    return record;
  }

  retire(runtime: string) {
    this.sql.exec('UPDATE team_agents SET data=NULL WHERE runtime=?', runtime);
  }

  runtimes() {
    return this.sql.exec('SELECT runtime FROM team_agents').toArray().map(row => String(row.runtime));
  }
}
