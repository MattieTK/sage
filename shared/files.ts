/**
 * Uploaded files: what a file's type means, decided in one place for the app and the Worker.
 *
 * A MIME type comes from whoever sent the file (the browser, an agent, an import), so it's matched
 * without regard to case or parameters (`Image/PNG; charset=…` is `image/png`).
 */

/** the bare, lower-case type: `Image/SVG+XML; x=1` → `image/svg+xml` */
export function baseType(type: string | null | undefined): string {
  return (type ?? '').split(';')[0].trim().toLowerCase();
}

/** image types every browser draws in an `<img>`; others (HEIC, TIFF, PSD) would show as a broken image */
const DRAWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp', 'image/svg+xml', 'image/x-icon', 'image/vnd.microsoft.icon', 'image/apng']);

/** whether an upload becomes an image line (drawn in the page) rather than a file line (a link to it) */
export const isImageType = (type: string | null | undefined) => DRAWN.has(baseType(type));

/**
 * Types a browser may show in a tab. Everything else downloads, so a file can never run as the app:
 * files are served from the app's own origin, and an uploaded `text/html` (or a type the uploader
 * made up) opened in a tab would otherwise have the app's cookies and API.
 */
function shownInline(type: string) {
  return DRAWN.has(type) || type === 'application/pdf' || type === 'text/plain' || /^(audio|video)\/[\w.+-]+$/.test(type);
}

/**
 * The type of the in-memory copy a device shows while it uploads. An object URL belongs to the app's own origin
 * and carries no headers, so it only keeps a type that can't run script. SVG can: opened in a tab, it would run as
 * the app (src/client/uploads.ts shows it another way).
 */
export function previewType(type: string | null | undefined): string {
  const t = baseType(type);
  return (DRAWN.has(t) && t !== 'image/svg+xml') || /^(audio|video)\/[\w.+-]+$/.test(t) ? t : 'application/octet-stream';
}

/**
 * Response headers for serving an uploaded file. The type is never sniffed, and the file runs no
 * script and loads nothing: an SVG opened in a tab is drawn but its scripts don't run (an `<img>`
 * never runs them anyway). PDFs skip the sandbox, which stops the browser's own PDF viewer.
 */
export function fileHeaders(type: string | null | undefined, name: string): Record<string, string> {
  const t = baseType(type) || 'application/octet-stream';
  const inline = shownInline(t);
  const file = name.replace(/["\\\r\n]/g, '_');
  return {
    'Content-Type': inline ? t : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${file}"`,
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': t === 'application/pdf' ? "default-src 'none'; frame-ancestors 'self'" : "default-src 'none'; img-src 'self' data:; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox",
  };
}

// ---------------- uploads: one limit, and URLs the uploader knows before sending ----------------

/** the largest file Sage stores; the app checks it before sending and the Worker enforces it */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** a size as people read it: `30 MB`, `840 KB` */
export function formatBytes(n: number): string {
  if (n >= 1024 * 1024) return `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} bytes`;
}

/** why a file can't be uploaded, naming it and the limit, or null when it can */
export function uploadRefusal(file: { name: string; size: number }): string | null {
  if (file.size > MAX_FILE_BYTES) return `“${file.name}” is ${formatBytes(file.size)}. Files can be up to ${formatBytes(MAX_FILE_BYTES)}.`;
  return null;
}

/** a file id is a UUID the uploader makes, so the file's URL is known before it's sent */
export const isFileId = (id: string | null | undefined): id is string => !!id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);

/** the name a file is stored under: what the uploader called it, kept to safe characters */
export const storedName = (name: string | null | undefined) => (name || 'file').replace(/[^\w.\- ]/g, '_').slice(0, 100);

/** where a workspace's file is served */
export const fileUrl = (workspaceId: string, id: string, name: string) => `/files/${workspaceId}/${id}/${storedName(name)}`;

/** the id in a file URL this workspace serves, or null for anything else (a data URL, a link elsewhere) */
export function fileIdOf(url: string | null | undefined): string | null {
  const m = /^\/files\/[\w-]+\/([0-9a-f-]{36})\//.exec(url ?? '');
  return m && isFileId(m[1]) ? m[1] : null;
}

/** the name a file URL ends in */
export function fileNameOf(url: string | null | undefined): string {
  const last = (url ?? '').split(/[?#]/)[0].split('/').pop() ?? '';
  try {
    return decodeURIComponent(last) || 'file';
  } catch {
    return last || 'file';
  }
}
