import { storageNamespace } from '../shared/identity';
// pi-durable 1.10 stores messages, tool results and pending work in JSON columns. Preserve
// the indexed routing columns and SQLite constraints. The wrapper must cover transactions
// as well as ordinary reads, including pi's recovery reads before any new model request.
import { Buffer } from 'node:buffer';
import { SqliteStorage, type SqliteDatabase, type SqliteExecutor, type SqliteValue } from '@earendil-works/pi-durable/storage/sqlite';
import { DurableObjectSqliteDatabase } from '@earendil-works/pi-durable/storage/sqlite/cloudflare';
import { advance, type Vault } from './encryption';

const tables = ['pi_conversations', 'pi_entries', 'pi_tasks', 'pi_submissions', 'pi_documents', 'pi_document_revisions'];
const payloadKey = storageNamespace + '_v1';
const marker = `{"${payloadKey}":"`;
const revisions = 'pi_document_revisions';

function encode(vault: Vault, context: string[], text: string, verify = false) {
  const data = verify ? vault.convert(context, text) : vault.seal(context, text);
  return JSON.stringify({ [payloadKey]: Buffer.from(data).toString('base64') });
}

function decode(vault: Vault, context: string[], text: string) {
  if (!text.startsWith(marker)) return vault.read(context, text);
  return vault.open(context, Buffer.from(JSON.parse(text)[payloadKey], 'base64')).toString('utf8');
}

export function advanceAgent(storage: DurableObjectStorage, vault: Vault) {
  advance(
    storage,
    vault,
    tables.map((table) => (after) => {
      const revision = table === revisions;
      const column = revision ? 'content' : 'record';
      const identity = revision ? 'document_id,seq' : 'id';
      let last = null;
      let bytes = 0;
      for (const row of storage.sql.exec(
        `SELECT rowid AS pos,${identity},${column} FROM ${table} WHERE rowid>? ORDER BY rowid LIMIT 64`,
        after,
      )) {
        last = Number(row.pos);
        const text = String(row[column]);
        const context = revision ? [table, String(row.document_id), String(row.seq)] : [table, String(row.id)];
        if (text.startsWith(marker)) decode(vault, context, text);
        else storage.sql.exec(`UPDATE ${table} SET ${column}=? WHERE rowid=?`, encode(vault, context, text, true), last);
        bytes += text.length;
        if (bytes > 1_000_000) break;
      }
      return last;
    }),
  );
}

function encryptedExecutor(db: SqliteExecutor, vault: Vault): SqliteExecutor {
  function select(sql: string) {
    const table = /\bFROM (pi_\w+)/i.exec(sql)?.[1];
    if (!table || !tables.includes(table) || !/\b(record|content)\b/i.test(sql))
      return { sql, unpack: <T extends object>(row: T) => row };
    const revision = table === revisions;
    const column = revision ? 'content' : 'record';
    return {
      sql: sql.replace(/^SELECT /, revision ? 'SELECT document_id, ' : 'SELECT id, '),
      unpack<T extends object>(row: T) {
        const r = row as Record<string, unknown>;
        const context = revision ? [table!, String(r.document_id), String(r.seq)] : [table!, String(r.id)];
        return { ...row, [column]: decode(vault, context, String(r[column])) };
      },
    };
  }
  // pi-durable batches small rows as one JSON array, and binds larger rows
  // column by column. Each payload needs its own authenticated row identity.
  function sealRows(sql: string, args: SqliteValue[]) {
    const target = /^(?:INSERT INTO|UPDATE) (pi_\w+)/i.exec(sql)?.[1];
    if (!/\b(record|content)\b/i.test(sql) && !(target && tables.includes(target))) return args;
    const insert = /^INSERT INTO (pi_\w+) \(([^)]+)\) (SELECT|VALUES) /.exec(sql);
    if (!insert || !tables.includes(insert[1])) throw new Error('Unrecognised agent payload write');
    const [, table, names, mode] = insert;
    const columns = names.split(', ');
    const revision = table === revisions;
    const width = columns.length;
    if (
      columns.at(-1) !== (revision ? 'content' : 'record') ||
      (revision ? columns[0] !== 'document_id' || columns[1] !== 'seq' : columns[0] !== 'id')
    )
      throw new Error('Unsupported agent storage columns');
    function seal(row: SqliteValue[], start: number) {
      const i = start + width - 1;
      const text = row[i];
      if (typeof text !== 'string') throw new Error('Missing agent payload');
      const context = [table, String(row[start])];
      if (revision) context.push(String(row[start + 1]));
      row[i] = encode(vault, context, text);
    }
    if (mode === 'SELECT') {
      if (args.length !== 1 || typeof args[0] !== 'string' || !sql.includes('FROM json_each(?) AS item'))
        throw new Error('Unsupported agent payload batch');
      const rows: SqliteValue[][] = JSON.parse(args[0]);
      for (const row of rows) {
        if (row.length !== width) throw new Error('Unexpected agent row width');
        seal(row, 0);
      }
      return [JSON.stringify(rows)];
    }
    for (let i = 0; i < args.length; i += width) seal(args, i);
    return args;
  }
  return {
    exec: (sql) => db.exec(sql),
    async get<T extends object>(sql: string, ...args: SqliteValue[]) {
      const q = select(sql);
      const row = await db.get<T>(q.sql, ...args);
      return row && q.unpack(row);
    },
    async all<T extends object>(sql: string, ...args: SqliteValue[]) {
      const q = select(sql);
      return (await db.all<T>(q.sql, ...args)).map((row) => q.unpack(row));
    },
    run: (sql, ...args) => db.run(sql, ...sealRows(sql, args)),
    runCounted: (sql, ...args) => db.runCounted(sql, ...sealRows(sql, args)),
  };
}

export function agentDatabase(db: SqliteDatabase, vault: Vault): SqliteDatabase {
  return {
    ...encryptedExecutor(db, vault),
    transaction: (fn) => db.transaction((tx) => fn(encryptedExecutor(tx, vault))),
    close: () => db.close(),
  };
}

export async function protectAgent(store: SqliteStorage, storage: DurableObjectStorage, vault: Vault) {
  // PiHarness has already applied its migrations, but has yet to open a session.
  advanceAgent(storage, vault);
  const db = agentDatabase(new DurableObjectSqliteDatabase(storage), vault);
  const secured = await SqliteStorage.open(db, { prefix: 'pi_' });
  // The SDK itself does three lookups outside Harness.open for retries and child sessions.
  store.submissionByRequest = secured.submissionByRequest.bind(secured);
  store.conversation = secured.conversation.bind(secured);
  store.scanConversations = secured.scanConversations.bind(secured);
  return secured;
}
