// Attaching files: the one way a file gets into Sage from the app (paste, /image, drop, paste over selected
// lines, file and image properties, page banners).
//
// The file's line (or property value, or banner) is written at once, in one undo step, already pointing at
// the URL the file will have: the app chooses the file id (`POST …/files?id=<uuid>`), so nothing is rewritten
// when the upload ends. Until then this device shows the file from memory, with its progress, and other
// members see that it's on its way (an `upload:<id>` setting) rather than a broken image. Files waiting for
// the network are kept in IndexedDB beside the outbox, so a paste made offline is sent once the connection
// is back, even after a reload. The queue itself (three at a time, retries that back off) is uploadQueue.ts.
//
// A workspace kept only on this device has no server to send to: its files go into the line as data URLs,
// as they always have.
import { app } from './app';
import { UploadError, UploadQueue, type Upload } from './uploadQueue';
import { Observable, useData, useObservable } from './observable';
import type { StoredUpload } from './db';
import { baseType, fileIdOf, fileUrl, previewType, uploadRefusal } from '../../shared/files';
import { placeFiles, type AttachTarget } from './attachTarget';

export type { Upload } from './uploadQueue';
export type { AttachTarget } from './attachTarget';

/** the setting that tells other members a file is on its way */
const marker = (id: string) => 'upload:' + id;

// ---------------- the queue ----------------

/** the files being sent, by id (a File, or the Blob kept in IndexedDB after a reload) */
const blobs = new Map<string, Blob>();
/** URLs that show a file from memory, by its final URL; kept for the session once it's uploaded */
const previews = new Map<string, string>();
/** counts previews that were read after their line was drawn */
const read = new Observable(0);
/** drawn while an SVG is read: an empty picture */
const READING = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';

const dataUrl = (f: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(f);
  });

/**
 * Show a file from memory until the server has it. An object URL runs as the app when it's opened in a tab, so
 * only types that can't hold a script keep theirs. An SVG becomes a data URL, which has no origin of its own to
 * lend and which browsers won't open in a tab.
 */
async function preview(url: string, blob: Blob): Promise<string | null> {
  if (baseType(blob.type) !== 'image/svg+xml') {
    const src = URL.createObjectURL(blob.slice(0, blob.size, previewType(blob.type)));
    previews.set(url, src);
    return src;
  }
  previews.set(url, READING);
  const src = await dataUrl(blob).catch(() => null);
  if (previews.get(url) !== READING) return null;
  if (src) previews.set(url, src);
  else previews.delete(url);
  read.set((n) => n + 1);
  return src;
}

function forgetPreview(url: string) {
  const src = previews.get(url);
  if (src?.startsWith('blob:')) URL.revokeObjectURL(src);
  previews.delete(url);
}
/** the IndexedDB write of each upload, so it's removed only after it was added */
const stored = new Map<string, Promise<unknown>>();
/** which workspace each upload belongs to */
const owner = new Map<string, string>();

const queue = new UploadQueue({
  online: () => navigator.onLine,
  send: (u, progress, signal) => send(u, progress, signal),
  done: (u) => {
    const ws = owner.get(u.id);
    if (ws !== app.workspaceId) return;
    arrived.set(u.id, ws!);
    unmark();
    const db = app.db;
    void (stored.get(u.id) ?? Promise.resolve())
      .catch(() => {})
      .then(() => db.removeUpload(u.id))
      .catch(() => {});
    blobs.delete(u.id);
    app.hooks.dispatchEvent(new Event('uploaded'));
  },
  failed: (u) => app.toast({ title: `Couldn’t upload “${u.name}”`, message: u.error, kind: 'error' }),
});

export const uploads = queue;

/** files the server has whose markers are still to clear, with their workspace: while signing out it only reads */
const arrived = new Map<string, string>();
function unmark() {
  if (app.readOnly.get() || !app.ready.get()) return;
  for (const [id, ws] of arrived) {
    if (ws !== app.workspaceId) continue;
    arrived.delete(id);
    app.ws.untracked(() => app.ws.setSetting(marker(id), null));
  }
}

/** send one file to the server, reporting progress (XHR: fetch can't report an upload's progress) */
function send(u: Upload, progress: (loaded: number) => void, signal: AbortSignal): Promise<void> {
  const blob = blobs.get(u.id);
  const ws = owner.get(u.id);
  if (!blob || !ws) return Promise.reject(new UploadError('The file is no longer on this device.', false));
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/workspaces/${ws}/files?id=${u.id}&name=${encodeURIComponent(u.name)}`);
    x.setRequestHeader('content-type', u.type || 'application/octet-stream');
    x.upload.onprogress = (e) => progress(e.loaded);
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) return resolve();
      let said = '';
      try {
        said = (JSON.parse(x.responseText) as { error?: string }).error ?? '';
      } catch {
        /* not JSON */
      }
      if (x.status === 401) return reject(new UploadError('You’ve been signed out. Sign in again, then retry.', false));
      // the server's own refusals (too big, read-only, a taken id) won't change by asking again
      if (x.status >= 400 && x.status < 500 && x.status !== 408 && x.status !== 429) return reject(new UploadError(said || `The server refused it (${x.status}).`, false));
      reject(new UploadError(said || `The server answered ${x.status}.`, true));
    };
    x.onerror = () => reject(new UploadError('Couldn’t reach Sage’s server.', true));
    x.ontimeout = x.onerror;
    signal.addEventListener('abort', () => x.abort());
    x.send(blob);
  });
}

/** files that failed for want of a network get another go when it's back */
function back() {
  queue.setOnline(true);
  for (const u of queue.all()) if (u.status === 'failed' && !u.refused) queue.retry(u.id);
}
if (typeof window !== 'undefined') {
  window.addEventListener('online', back);
  window.addEventListener('offline', () => queue.setOnline(false));
  // sync reconnecting is the surest sign the server can be reached again
  let was = app.sync.get().status;
  app.sync.subscribe(() => {
    const s = app.sync.get().status;
    if (s === 'synced' && was !== 'synced' && navigator.onLine) back();
    was = s;
  });
  app.readOnly.subscribe(unmark);
  // the workspace changed: what was being sent for the last one stops (it's still stored, and goes next time)
  app.hooks.addEventListener('workspace', () => (unmark(), void resume()));
}

/** take up the uploads this workspace's replica still holds, from before a reload or a switch */
async function resume() {
  queue.stop();
  blobs.clear();
  owner.clear();
  stored.clear();
  for (const url of [...previews.keys()]) forgetPreview(url);
  const ws = app.workspaceId;
  const db = app.db;
  if (!ws || !db || app.isLocal()) return;
  const waiting = await db.uploads().catch(() => [] as StoredUpload[]);
  if (app.workspaceId !== ws) return;
  for (const s of waiting) {
    blobs.set(s.id, s.blob);
    owner.set(s.id, ws);
    void preview(s.url, s.blob);
    queue.add({ id: s.id, name: s.name, type: s.type, size: s.size, url: s.url });
  }
  queue.setOnline(navigator.onLine);
}

// ---------------- attaching ----------------

interface Prepared {
  file: File;
  id: string;
  url: string;
}

/**
 * Put files where they belong and start sending them. Files over the size limit are refused at once, with
 * a message naming each one. Returns the ids of the files taken.
 */
export function attach(input: File[] | FileList, target: AttachTarget): string[] {
  const files = [...input];
  if (!files.length || app.readOnly.get()) return [];
  const refused = files.map(uploadRefusal).filter((m): m is string => !!m);
  if (refused.length) app.toast({ title: refused.length === 1 ? 'That file is too big' : `${refused.length} files are too big`, message: refused.join(' '), kind: 'error', ttl: 8000 });
  const ok = files.filter((f) => !uploadRefusal(f));
  if (!ok.length) return [];
  if (app.isLocal()) {
    void attachLocal(ok, target);
    return [];
  }
  const ws = app.workspaceId!;
  const items: Prepared[] = ok.map((file) => {
    const id = crypto.randomUUID();
    return { file, id, url: fileUrl(ws, id, file.name) };
  });
  const shown = new Map<string, Promise<string | null>>();
  for (const it of items) {
    blobs.set(it.id, it.file);
    owner.set(it.id, ws);
    shown.set(it.url, preview(it.url, it.file));
  }
  // first, so no member is ever shown the line without knowing its file is coming
  app.ws.untracked(() => {
    for (const it of items) app.ws.setSetting(marker(it.id), { by: app.me.id, name: it.file.name });
  });
  const made = placeFiles(
    app.ws,
    target,
    items.map((it) => ({ file: it.file, url: it.url })),
  );
  const db = app.db;
  for (const it of items) {
    const rec: StoredUpload = { id: it.id, workspaceId: ws, name: it.file.name, type: it.file.type, size: it.file.size, url: it.url, blob: it.file, createdAt: Date.now() };
    stored.set(it.id, db.putUpload(rec).catch(() => {}));
    queue.add({ id: it.id, name: it.file.name, type: it.file.type, size: it.file.size, url: it.url });
  }
  // an image line learns its size once the browser has read the file, so its box is reserved everywhere
  for (const b of made) if (b.type === 'image' && b.url) void shown.get(b.url)?.then((src) => void (src && recordSize(b.id, src)));
  return items.map((it) => it.id);
}

/** a workspace only on this device keeps its files in the line, as data URLs */
async function attachLocal(files: File[], target: AttachTarget) {
  try {
    const urls = await Promise.all(files.map(dataUrl));
    const made = placeFiles(
      app.ws,
      target,
      files.map((file, i) => ({ file, url: urls[i] })),
    );
    for (const b of made) if (b.type === 'image' && b.url) void recordSize(b.id, b.url);
  } catch (e) {
    app.toast({ title: 'Couldn’t read the file', message: (e as Error).message, kind: 'error' });
  }
}

/** an image's natural size, written to its line without becoming a step to undo */
async function recordSize(blockId: string, src: string) {
  const size = await imageSize(src);
  const b = app.store.block(blockId);
  if (!size || !b || b.deleted || app.readOnly.get()) return;
  app.ws.untracked(() => app.ws.updateBlock(blockId, { w: size.w, h: size.h }));
}

export async function imageSize(src: string): Promise<{ w: number; h: number } | null> {
  const img = new Image();
  img.src = src;
  try {
    await img.decode();
  } catch {
    return null;
  }
  return img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : null;
}

// ---------------- what the UI shows ----------------

/** try a failed upload again */
export const retryUpload = (id: string) => queue.retry(id);

/** give up on an upload: it stops, and its line (or value, or banner) goes, in one undo step */
export function removeUpload(id: string) {
  const u = queue.get(id);
  queue.remove(id);
  blobs.delete(id);
  const db = app.db;
  void (stored.get(id) ?? Promise.resolve()).then(() => db.removeUpload(id)).catch(() => {});
  if (!u) return;
  forgetPreview(u.url);
  if (app.readOnly.get()) return;
  const ws = app.ws;
  ws.untracked(() => ws.setSetting(marker(id), null));
  ws.transact(() => {
    for (const b of app.store.blocks.values()) if (!b.deleted && b.url === u.url) ws.deleteBlock(b.id);
    for (const p of app.store.pages.values()) {
      if (p.deleted) continue;
      if (p.banner === u.url) ws.updatePage(p.id, { banner: null });
      for (const [k, v] of Object.entries(p.props ?? {})) {
        if (v === u.url) ws.setProp(p.id, k, null);
        else if (Array.isArray(v) && v.includes(u.url)) ws.setProp(p.id, k, v.filter((x) => x !== u.url));
      }
    }
  });
}

export interface FileState {
  /** what to load: this device's copy while there is one, else the file's URL */
  src: string;
  /** this device is sending it (or has, this session) */
  upload?: Upload;
  /** another device is still sending it */
  elsewhere: boolean;
}

/** how a file URL should show right now, wherever it's used */
export function useFile(url: string | null | undefined): FileState {
  const id = fileIdOf(url);
  const upload = useObservable(queue.state, (s) => (id ? s[id] : undefined));
  useObservable(read);
  // it's made before the line is written, so the first render already has it
  const src = url ? (previews.get(url) ?? url) : '';
  const elsewhere = useData(app.store, () => !!id && !upload && !!app.store.setting(marker(id)), [id, !!upload]);
  return { src, upload, elsewhere };
}

/** the share of a file sent, 0 to 1 */
export const progressOf = (u: Upload) => (u.status === 'done' ? 1 : u.size ? Math.min(1, u.loaded / u.size) : 0);
