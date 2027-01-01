import { canWrite } from './permissions';
// A workspace's uploads: where they're kept (R2 when bound, else the workspace's Durable Object), what's
// recorded about each, and the routes that list and delete them. The upload itself is POST …/files in
// index.ts; serving is files() there.
import { fileRef } from '../shared/fileUsage';

// A sibling domain can send the same cookies. Keep direct visits, same-origin embeds
// and authenticated non-browser clients, even when a browser suppresses the referrer.
export function allowsFileRequest(headers: Headers, origin: string) {
  const site = headers.get('Sec-Fetch-Site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  if (headers.has('Origin') && headers.get('Origin') !== origin) return false;
  const ref = headers.get('Referer');
  if (ref) {
    try { return new URL(ref).origin === origin; } catch { return false; }
  }
  return true;
}

/** what the Files page lists for one upload */
export interface FileInfo {
  /** `<id>/<name>`, as stored */
  key: string;
  url: string;
  name: string;
  type: string;
  size: number;
  /** ms; unknown for files kept in the Durable Object before this was recorded */
  uploadedAt: number | null;
  /** the uploader's person id; unknown for files uploaded before it was recorded */
  by: string | null;
}

/** recorded at upload */
export interface UploadMeta {
  /** the name as the uploader gave it (the key's copy is made safe for an address) */
  name: string;
  type: string;
  size: number;
  uploadedAt: number;
  by: string;
}

export interface FilePage {
  files: FileInfo[];
  /** pass back to get the next page; null when this was the last */
  cursor: string | null;
}

export interface FileStore {
  put(key: string, data: ArrayBuffer, meta: UploadMeta): Promise<void>;
  list(opts: { cursor?: string | null; limit: number }): Promise<FilePage>;
  delete(keys: string[]): Promise<void>;
}

/** the Durable Object's side of the fallback store (WorkspaceDO, or its stub) */
export interface FileTable {
  putFile(key: string, type: string, data: ArrayBuffer, meta?: Omit<UploadMeta, 'type'>): Promise<unknown>;
  listFiles(cursor: string | null, limit: number): Promise<{ rows: Omit<FileInfo, 'url'>[]; more: boolean }>;
  deleteFiles(keys: string[]): Promise<unknown>;
}

const lastPart = (key: string) => key.split('/').pop() || 'file';

/** R2 keeps the upload's details as custom metadata beside it; files from before that have only R2's own */
export function r2Files(bucket: R2Bucket, wsId: string): FileStore {
  const prefix = wsId + '/';
  return {
    async put(key, data, meta) {
      await bucket.put(prefix + key, data, {
        httpMetadata: { contentType: meta.type },
        // custom metadata travels as headers in R2's other APIs: keep it to ASCII
        customMetadata: { name: encodeURIComponent(meta.name), uploadedAt: String(meta.uploadedAt), by: meta.by },
      });
    },
    async list({ cursor, limit }) {
      const res = await bucket.list({ prefix, cursor: cursor ?? undefined, limit, include: ['httpMetadata', 'customMetadata'] });
      const files = res.objects.map((o): FileInfo => {
        const key = o.key.slice(prefix.length);
        const cm = o.customMetadata ?? {};
        let name = lastPart(key);
        try {
          if (cm.name) name = decodeURIComponent(cm.name);
        } catch {
          /* keep the key's name */
        }
        return { key, url: `/files/${wsId}/${key}`, name, type: o.httpMetadata?.contentType ?? 'application/octet-stream', size: o.size, uploadedAt: Number(cm.uploadedAt) || o.uploaded.getTime(), by: cm.by || null };
      });
      return { files, cursor: res.truncated ? res.cursor : null };
    },
    async delete(keys) {
      for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000).map((k) => prefix + k));
    },
  };
}

/** the fallback: rows in the workspace's own Durable Object */
export function tableFiles(table: FileTable, wsId: string): FileStore {
  return {
    async put(key, data, { type, ...meta }) {
      await table.putFile(key, type, data, meta);
    },
    async list({ cursor, limit }) {
      const { rows, more } = await table.listFiles(cursor ?? null, limit);
      return { files: rows.map((r) => ({ ...r, url: `/files/${wsId}/${r.key}` })), cursor: more && rows.length ? rows[rows.length - 1].key : null };
    },
    async delete(keys) {
      await table.deleteFiles(keys);
    },
  };
}

export function fileStore(env: { FILES?: R2Bucket }, wsId: string, table: FileTable): FileStore {
  return env.FILES ? r2Files(env.FILES, wsId) : tableFiles(table, wsId);
}

/** a page of the list: 500 unless asked, at most 1,000 (R2's own limit) */
export const PAGE_SIZE = 500;
const MAX_PAGE = 1000;
/** files one request may delete */
export const MAX_DELETE = 1000;

export interface FilesApiContext {
  wsId: string;
  role: string;
  store: FileStore;
  /** of the given file ids, those something in the workspace still uses (the server's own replica decides) */
  inUse(ids: string[]): Promise<string[]>;
}

const json = (data: unknown, status = 200) => Response.json(data, { status, headers: { 'Cache-Control': 'private, no-store' } });
const refuse = (error: string, code: string, status: number, extra?: object) => json({ error, code, ...extra }, status);

/**
 * GET …/files lists a page of uploads (`cursor`, `limit`); anyone in the workspace may. DELETE …/files with
 * `{ urls }` deletes them, for admins and members: never a file of another workspace, and never one that's
 * still used somewhere (a page, a property, a banner, a template; in the trash too), so nothing breaks. It
 * can't be undone. Returns null for anything else.
 */
export async function filesApi(req: Request, url: URL, ctx: FilesApiContext): Promise<Response | null> {
  if (req.method === 'GET') {
    const limit = Math.min(MAX_PAGE, Math.max(1, Number(url.searchParams.get('limit')) || PAGE_SIZE));
    return json(await ctx.store.list({ cursor: url.searchParams.get('cursor'), limit }));
  }
  if (req.method !== 'DELETE') return null;
  if (!canWrite(ctx.role)) return refuse('You have read-only access to this workspace.', 'read_only', 403);
  const body = (await req.json().catch(() => ({}))) as { urls?: unknown };
  const urls = Array.isArray(body.urls) ? body.urls.filter((u): u is string => typeof u === 'string') : [];
  if (!urls.length) return refuse('Say which files to delete.', 'bad_request', 400);
  if (urls.length > MAX_DELETE) return refuse(`Delete up to ${MAX_DELETE.toLocaleString('en')} files at a time.`, 'bad_request', 400);
  const refs = [];
  for (const u of urls) {
    const r = fileRef(u);
    if (!r) return refuse(`“${u}” isn’t the address of an uploaded file.`, 'bad_request', 400);
    if (r.ws !== ctx.wsId) return refuse('That file belongs to another workspace.', 'other_workspace', 403);
    refs.push(r);
  }
  const used = await ctx.inUse(refs.map((r) => r.id));
  if (used.length) {
    const n = used.length;
    return refuse(`${n === 1 ? 'A file is' : `${n} files are`} still used in the workspace. Remove ${n === 1 ? 'it' : 'them'} from those places first.`, 'in_use', 409, { inUse: used });
  }
  await ctx.store.delete([...new Set(refs.map((r) => r.key))]);
  return json({ deleted: refs.length });
}
