// Keeping Sage itself on the phone. The service worker (scripts/sw.js) saves what the page loads, but on a first visit
// most of it has loaded before there is a service worker, and the parts loaded on demand may never have been opened. An
// app has to open without a network after it has opened once, so it fetches the whole list (/offline.json, which
// vite.config.ts writes).
import { storageNamespace } from '../../shared/identity';

declare const __SAGE_BUILD__: string;

export async function keepOnPhone() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  // tells the service worker that it's in the app: Android gives it the plain web view's name
  await caches.open(storageNamespace + '-app');
  await navigator.serviceWorker.ready;
  const { build, files } = (await (await fetch('/offline.json', { cache: 'no-store' })).json()) as { build: string; files: string[] };
  // the server has a newer one, and the page for it isn't here yet
  if (build !== __SAGE_BUILD__) return;
  const shell = await caches.open(storageNamespace + '-shell-v1');
  const kept = new Set((await shell.keys()).map((r) => new URL(r.url).pathname));
  for (const file of files) if (!kept.has(file)) await shell.add(file);
  // all of this build is here, so the ones before it can go
  const needed = new Set(files);
  for (const path of kept) if (path.startsWith('/assets/') && !needed.has(path)) await shell.delete(path);
}
