import { RUN_EVENT, type EventActivity, type EventData, type EventPoll } from '../shared/agent-events';
import { read, write, type Vault } from './encryption';

// A client owns its cursor. Never mark an occurrence read for every other subscriber.
const KEEP = 100;
export const EVENT_TABLES = `
  CREATE TABLE IF NOT EXISTS event_streams (agent TEXT PRIMARY KEY, stream TEXT NOT NULL, seq INTEGER NOT NULL, last_poll INTEGER);
  CREATE TABLE IF NOT EXISTS agent_events (agent TEXT NOT NULL, seq INTEGER NOT NULL, at INTEGER NOT NULL, scheduled INTEGER NOT NULL,
    event_id TEXT NOT NULL UNIQUE, payload BLOB NOT NULL, PRIMARY KEY (agent, seq));
`;

export class AgentEvents {
  constructor(private sql: SqlStorage, private vault?: Vault) {}

  clear(agent: string) {
    this.sql.exec('DELETE FROM meta WHERE k = ?', 'event_size_error:' + agent);
    this.sql.exec('DELETE FROM event_streams WHERE agent = ?', agent);
    this.sql.exec('DELETE FROM agent_events WHERE agent = ?', agent);
  }

  private stream(agent: string) {
    const row = this.sql.exec('SELECT stream, seq FROM event_streams WHERE agent = ?', agent).toArray()[0];
    if (row) return { id: String(row.stream), seq: Number(row.seq) };
    const id = crypto.randomUUID();
    this.sql.exec('INSERT INTO event_streams (agent, stream, seq) VALUES (?, ?, 0)', agent, id);
    return { id, seq: 0 };
  }

  activity(agent: string): EventActivity {
    const poll = this.sql.exec('SELECT last_poll FROM event_streams WHERE agent = ?', agent).toArray()[0];
    const recent = this.sql.exec('SELECT at, scheduled, event_id FROM agent_events WHERE agent = ? ORDER BY seq DESC LIMIT 20', agent)
      .toArray().map(r => ({ at: Number(r.at), scheduled: !!r.scheduled, eventId: String(r.event_id) }));
    const error = this.sql.exec('SELECT v FROM meta WHERE k = ?', 'event_size_error:' + agent).toArray()[0];
    return { lastPoll: Number(poll?.last_poll) || null, oversizedAt: Number(error?.v) || null, recent };
  }

  hasRequest(agent: string, requestId: string) {
    return !!this.sql.exec('SELECT 1 FROM agent_events WHERE agent = ? AND event_id = ?', agent, requestId).toArray().length;
  }

  publish(data: EventData, at: number, requestId?: string) {
    const agent = data.agentId;
    const { id, seq } = this.stream(agent);
    const scheduled = data.source === 'schedule';
    const eventId = scheduled ? id + ':' + at : requestId ?? crypto.randomUUID();
    if (this.hasRequest(agent, eventId)) return false;
    // A page can span many SQLite rows. Keep each event and each ten-event
    // reply bounded. A failed alarm must leave its note and re-arm normally.
    const json = JSON.stringify(data);
    if (new TextEncoder().encode(json).length > 128 * 1024) {
      this.sql.exec('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)', 'event_size_error:' + agent, String(at));
      return 'oversized' as const;
    }
    this.sql.exec('DELETE FROM meta WHERE k = ?', 'event_size_error:' + agent);
    const payload = write(this.vault, ['event', agent, eventId], json);
    this.sql.exec('INSERT INTO agent_events VALUES (?, ?, ?, ?, ?, ?)', agent, seq + 1, at, Number(scheduled), eventId, payload);
    this.sql.exec('UPDATE event_streams SET seq = ? WHERE agent = ?', seq + 1, agent);
    this.sql.exec('DELETE FROM agent_events WHERE agent = ? AND seq <= ?', agent, seq + 1 - KEEP);
    return true;
  }

  poll({ agentId: agent, cursor, maxEvents = 10, maxAgeMs }: EventPoll) {
    const { id, seq } = this.stream(agent);
    const position = (n: number) => id + ':' + n;
    const after = cursor == null ? seq : Number(cursor.split(':')[1]);
    if (!Number.isSafeInteger(after) || after < 0 || after > seq || (cursor != null && cursor !== position(after))) return null;
    const now = Date.now();
    this.sql.exec('UPDATE event_streams SET last_poll = ? WHERE agent = ? AND (last_poll IS NULL OR last_poll < ?)', now, agent, now - 15_000);
    const oldest = maxAgeMs === undefined ? 0 : now - maxAgeMs;
    const rows = this.sql.exec('SELECT * FROM agent_events WHERE agent = ? AND seq > ? AND at >= ? ORDER BY seq LIMIT ?',
      agent, after, oldest, Math.min(maxEvents, 10) + 1).toArray();
    const hasMore = rows.length > Math.min(maxEvents, 10);
    if (hasMore) rows.pop();
    let n = after;
    let truncated = false;
    const events = rows.map(row => {
      if (Number(row.seq) !== n + 1) truncated = true;
      n = Number(row.seq);
      const eventId = String(row.event_id);
      const data = JSON.parse(read(this.vault, ['event', agent, eventId], row.payload)) as EventData;
      return { name: RUN_EVENT, eventId, timestamp: new Date(Number(row.at)).toISOString(), data };
    });
    if (!hasMore && n < seq) truncated = true;
    return { events, cursor: position(hasMore ? n : seq), truncated, hasMore, nextPollMs: 15_000 };
  }
}
