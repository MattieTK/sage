import { app } from '../client/app';
import { handToApp } from './bridge';

/** Give the Android app the file at an address. Read through the service worker, so a downloaded one works offline too. */
export async function handUrlToApp(url: string, name: string, what: 'save' | 'open') {
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    await handToApp(await r.blob(), name, what);
  } catch {
    app.toast({ title: `“${name}” couldn’t be ${what === 'save' ? 'downloaded' : 'opened'}`, message: navigator.onLine ? 'Try again in a moment.' : 'It isn’t on this device yet. Try again when you’re online.', kind: 'error' });
  }
}
