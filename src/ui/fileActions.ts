// What can be done with one uploaded file from wherever it shows (an image or file line, the Files page).
import { fileRef, fileUsage, type FileUse } from '../../shared/fileUsage';
import type { Store } from '../../shared/store';
import { app } from '../client/app';
import type { MenuItem } from './Menu';
import { copyText } from './actions';
import { inApp } from '../app/bridge';
import { handUrlToApp } from '../app/files';

/** an uploaded file of this workspace (not a data URL or an address elsewhere) */
export const isOurFile = (url: string | null | undefined) => {
  const r = fileRef(url);
  return !!r && r.ws === app.workspaceId;
};

function fileProtocol(url: string) {
  try {
    return new URL(url, location.origin).protocol;
  } catch {
    return '';
  }
}

export function downloadFile(url: string, name: string) {
  if (!['http:', 'https:', 'data:', 'blob:'].includes(fileProtocol(url))) return;
  if (inApp && (isOurFile(url) || !/^https?:/.test(fileProtocol(url)))) return void handUrlToApp(url, name, 'save');
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/** go to the Files page with this file showing */
export function showInFiles(url: string) {
  const r = fileRef(url);
  if (r) app.navigate({ kind: 'files', file: r.id });
}

/** Open, Download, Copy link and (from a page) Show in Files, for a file at this address */
export function fileMenuItems(url: string, opts: { name?: string; showInFiles?: boolean } = {}): MenuItem[] {
  if (!['http:', 'https:', 'data:', 'blob:'].includes(fileProtocol(url))) return [];
  const name = opts.name || fileRef(url)?.name || 'file';
  // a local-only workspace keeps files inline as data URLs: a browser won't open one in a tab, and its link is the file itself
  const inline = url.startsWith('data:');
  return [
    ...(inline ? [] : [{ id: 'f-open', label: 'Open', icon: 'ti-external-link', run: () => (inApp && isOurFile(url) ? void handUrlToApp(url, name, 'open') : void window.open(url, '_blank', 'noopener')) }]),
    { id: 'f-download', label: 'Download', icon: 'ti-download', run: () => downloadFile(url, name) },
    ...(inline ? [] : [{ id: 'f-copy', label: 'Copy link', icon: 'ti-link', run: () => (copyText(new URL(url, location.origin).href), app.toast({ title: 'Link copied', message: 'It opens for people in this workspace.', ttl: 2500 })) }]),
    ...(opts.showInFiles && isOurFile(url) ? [{ id: 'f-show', label: 'Show in Files', icon: 'ti-files', run: () => showInFiles(url) }] : []),
  ];
}

// ---------------- where files are used ----------------

let cached: { store: Store; ws: string; version: number; uses: Map<string, FileUse[]> } | null = null;

/** file id → where it's used, worked out once per change to the workspace */
export function currentUsage(): Map<string, FileUse[]> {
  const store = app.store;
  const ws = app.workspaceId ?? '';
  if (!cached || cached.store !== store || cached.ws !== ws || cached.version !== store.version) cached = { store, ws, version: store.version, uses: fileUsage(store, ws) };
  return cached.uses;
}

/** bytes as people read them, in the same units as the upload limit (1 MB = 1,024 KB) */
export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) (v /= 1024), u++;
  return `${v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString()} ${units[u]}`;
}

