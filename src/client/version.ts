// A tab keeps running the code it loaded, however many deploys ago: navigations are network-first, so only
// loading the page again picks up a new version. Sage is a tab people leave open all day, so it asks the
// deployment which build it serves (/version.json, written by vite.config.ts) whenever that's likely to have
// changed: back to the window, back online, sync reconnecting (a deploy restarts the Durable Objects, which drops
// every socket) and every half hour. When it's another build, a toast offers a reload. It never reloads by
// itself, since someone may be in the middle of a sentence.
import { throttle } from '@tanstack/react-pacer';
import { app } from './app';

declare const __SAGE_BUILD__: string;

const EVERY = 30 * 60_000;

export function watchForUpdates() {
  let told = false;
  const check = throttle(
    async () => {
      if (told || !navigator.onLine) return;
      try {
        const r = await fetch('/version.json', { cache: 'no-store' });
        if (!r.ok) return;
        const { build } = (await r.json()) as { build?: string };
        if (!build || build === __SAGE_BUILD__ || told) return;
        told = true;
        app.toast({
          title: 'A new version of Sage is ready',
          message: 'Reload to start using it. Everything you’ve written is kept.',
          ttl: 0,
          // what was typed in the last moment is still on its way to this device's copy: write it, then reload
          action: { label: 'Reload', run: () => void app.flush().finally(() => location.reload()) },
        });
      } catch {
        // offline, or caught mid-deploy: a later check will tell
      }
    },
    { wait: 60_000 },
  );

  // back in sync after the connection dropped
  let dropped = false;
  app.sync.subscribe(() => {
    const { status } = app.sync.get();
    if (status === 'connecting' || status === 'offline' || status === 'error') dropped = true;
    else if (status === 'synced' && dropped) {
      dropped = false;
      check();
    }
  });
  window.addEventListener('focus', () => check());
  window.addEventListener('online', () => check());
  setInterval(() => check(), EVERY);
  check();
}
