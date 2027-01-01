import { AGENTS_COLLECTION } from '../shared/agents';
import { isProp } from '../shared/page-props';
import type { EntityState } from '../shared/store';
import { advance, type Vault } from './encryption';

export const entityContext = (kind: string, id: string) => ['entity', kind, id];
export const opContext = (kind: string, id: string, n: number) => ['op', kind, id, n];
export const fileContext = (key: string, part: number) => ['file', key, part];

// A property id may be a user-supplied label. Keep its clock beside the value
// inside the sealed payload, never in the plaintext SQLite clocks column. Only
// decode this representation at the storage boundary, never on client input.
export function packPropertyClocks(s: EntityState) {
  if (s.k === 'page') for (const key of Object.keys(s.c)) {
    if (!isProp(key)) continue;
    s.f[key] = [s.c[key], s.f[key]];
    delete s.c[key];
  }
  return s;
}

export function unpackPropertyClocks(s: EntityState) {
  if (s.k === 'page') for (const key of Object.keys(s.f)) {
    if (!isProp(key) || key in s.c) continue;
    [s.c[key], s.f[key]] = s.f[key] as [string, unknown];
  }
  return s;
}

// Stored filenames must not appear in the SQLite index. The public URL stays unchanged.
// Upload IDs are unique and the legacy key always includes a non-empty filename.
export const fileId = (key: string) => key.split('/')[0];
export const storedKey = (key: string) => fileId(key) + '/';

export function fileDetails(vault: Vault | undefined, key: string, name: unknown): { key: string; name: string | null } {
  if (key.endsWith('/')) {
    if (!vault || typeof name === 'string') throw new Error('Missing encrypted file metadata');
    return JSON.parse(vault.read(['file-name', key], name));
  }
  if (vault && !vault.migrating) throw new Error('Unexpected legacy file');
  return { key, name: name as string | null };
}

function convertFile(sql: SqlStorage, vault: Vault, key: string, name: unknown) {
  const opaque = storedKey(key);
  const details = vault.convert(['file-name', opaque], JSON.stringify({ key, name }));
  // Convert one part at a time, keeping the entire rename atomic even for 25 MB files.
  for (const { part } of sql.exec('SELECT part FROM files WHERE key=? ORDER BY part', key).toArray()) {
    const data = sql.exec('SELECT data FROM files WHERE key=? AND part=?', key, part).toArray()[0].data;
    const blob = vault.convert(fileContext(key, Number(part)), data as ArrayBuffer);
    sql.exec('UPDATE files SET key=?, data=?, name=? WHERE key=? AND part=?', opaque, blob, part === 0 ? details : null, key, part);
  }
}

/** No changes to clocks, op numbers, sync cursors or ownership. Never rewrite a row that
 * a concurrent client has already replaced with a sealed version. */
export function advanceWorkspace(storage: DurableObjectStorage, vault: Vault) {
  const sql = storage.sql;
  advance(storage, vault, [
    () => {
      for (const { k, v } of sql.exec("SELECT k,v FROM meta WHERE k IN ('name','last_rewind','web_access','tool_grants') AND typeof(v)='text'").toArray())
        sql.exec('UPDATE meta SET v=? WHERE k=?', vault.convert(['meta', String(k)], String(v)), k);
      for (const { id, data } of sql.exec("SELECT id,data FROM members WHERE typeof(data)='text'").toArray())
        sql.exec('UPDATE members SET data=? WHERE id=?', vault.convert(['member', String(id)], String(data)), id);
      for (const { instance, data } of sql.exec("SELECT instance,data FROM personal_agents WHERE typeof(data)='text'").toArray())
        sql.exec('UPDATE personal_agents SET data=? WHERE instance=?', vault.convert(['subscription', String(instance)], String(data)), instance);
      for (const { id, data } of sql.exec("SELECT id,data FROM agent_shares WHERE typeof(data)='text'").toArray())
        sql.exec('UPDATE agent_shares SET data=? WHERE id=?', vault.convert(['agent-share', String(id)], String(data)), id);
      for (const { share, revision, data } of sql.exec("SELECT share,revision,data FROM agent_share_revisions WHERE typeof(data)='text'").toArray())
        sql.exec('UPDATE agent_share_revisions SET data=? WHERE share=? AND revision=?',
          vault.convert(['agent-share-revision', String(share), String(revision)], String(data)), share, revision);
      for (const { share, proposal, data } of sql.exec("SELECT share,proposal,data FROM agent_share_proposals WHERE typeof(data)='text'").toArray())
        sql.exec('UPDATE agent_share_proposals SET data=? WHERE share=? AND proposal=?',
          vault.convert(['agent-share-proposal', String(share), String(proposal)], String(data)), share, proposal);
      for (const { runtime, share, data } of sql.exec("SELECT runtime,share,data FROM team_agents WHERE typeof(data)='text'").toArray())
        sql.exec('UPDATE team_agents SET data=? WHERE runtime=?', vault.convert(['team-agent', String(share), String(runtime)], String(data)), runtime);
      sql.exec('CREATE TABLE IF NOT EXISTS agent_migrations (id TEXT PRIMARY KEY)');
      return null;
    },
    (after) => {
      let last = null;
      let bytes = 0;
      for (const row of sql.exec('SELECT rowid AS pos,kind,id,data FROM entities WHERE rowid>? ORDER BY rowid LIMIT 256', after)) {
        last = Number(row.pos);
        const kind = String(row.kind),
          id = String(row.id);
        const context = entityContext(kind, id);
        if (kind === 'page' && JSON.parse(vault.read(context, row.data)).collectionId === AGENTS_COLLECTION)
          sql.exec('INSERT OR IGNORE INTO agent_migrations VALUES (?)', id);
        if (typeof row.data === 'string') {
          sql.exec('UPDATE entities SET data=? WHERE rowid=?', vault.convert(context, row.data), last);
          bytes += row.data.length;
          if (bytes >= 2_000_000) break;
        }
      }
      return last;
    },
    (after) => {
      let last = null;
      let bytes = 0;
      for (const row of sql.exec('SELECT n,kind,id,fields FROM oplog WHERE n>? ORDER BY n LIMIT 256', after)) {
        last = Number(row.n);
        if (typeof row.fields !== 'string') continue;
        const kind = String(row.kind),
          id = String(row.id);
        if (kind === 'block') {
          const page = JSON.parse(row.fields).pageId;
          if (typeof page === 'string') sql.exec('INSERT OR IGNORE INTO block_pages VALUES (?,?)', page, id);
        }
        if (kind === 'page' && JSON.parse(row.fields).collectionId === AGENTS_COLLECTION)
          sql.exec('INSERT OR IGNORE INTO agent_migrations VALUES (?)', id);
        sql.exec('UPDATE oplog SET fields=? WHERE n=?', vault.convert(opContext(kind, id, last), row.fields), last);
        bytes += row.fields.length;
        if (bytes >= 2_000_000) break;
      }
      if (last === null) sql.exec("INSERT OR REPLACE INTO meta VALUES ('block_pages','1')");
      return last;
    },
    (after) => {
      const row = sql
        .exec("SELECT rowid AS pos,key,name FROM files WHERE part=0 AND rowid>? AND substr(key,-1)!='/' ORDER BY rowid LIMIT 1", after)
        .toArray()[0];
      if (!row) return null;
      convertFile(sql, vault, String(row.key), row.name);
      return Number(row.pos);
    },
  ]);
}
