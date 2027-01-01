import { storageNamespace } from '../../shared/identity';
// Usage analytics from the app: which parts of Sage get used, never who uses them or what's in them.
// Events are names and values from fixed lists (APP_EVENTS in shared/analytics.ts, which the server checks
// again): a route's kind but not the page, a palette's mode but not what was typed. They're batched, sent
// only for people signed in (the server counts them anonymously, worker/analytics.ts), held while offline,
// and not collected at all when the browser asks not to be tracked (Global Privacy Control, Do Not Track)
// or the person switched analytics off (Settings → Account; the server keeps that setting and drops their
// events whatever this device does).
import { throttle } from '@tanstack/react-pacer';
import type { AppEvent } from '../../shared/analytics';
import { app, type Route } from './app';
import { isNarrow } from './media';

const ENDPOINT = '/api/events';
/** what's kept while offline; older events go first */
const MAX_QUEUED = 200;
const BATCH = 50;

const queue: AppEvent[] = [];
const LS_OFF = `${storageNamespace}.analytics.off`;

/** the person's setting as this device last heard it, so it stops sending too (Settings → Account) */
export function rememberAnalytics(on: boolean) {
  try {
    if (on) localStorage.removeItem(LS_OFF);
    else localStorage.setItem(LS_OFF, '1');
  } catch {
    /* storage unavailable: the server still drops the events */
  }
  if (!on) queue.length = 0;
}

function declined(): boolean {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (nav.globalPrivacyControl === true || nav.doNotTrack === '1') return true;
  try {
    return localStorage.getItem(LS_OFF) === '1';
  } catch {
    return false;
  }
}

/** record that something happened in the app (dropped unless someone is signed in and hasn't declined) */
export function track(event: string, fields: Omit<AppEvent, 'event'> = {}) {
  if (declined() || !app.session.get().user) return;
  queue.push({ event, ...fields });
  if (queue.length > MAX_QUEUED) queue.splice(0, queue.length - MAX_QUEUED);
  send();
}

/** send what's queued; `leaving`: the page is going away, so hand it to the browser to deliver */
function flush(leaving = false) {
  if (!navigator.onLine) return;
  while (queue.length) {
    const body = JSON.stringify({ events: queue.splice(0, BATCH) });
    if (leaving && navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }))) continue;
    // analytics never gets in anyone's way: a failed send is dropped, not retried
    fetch(ENDPOINT, { method: 'POST', body, headers: { 'content-type': 'application/json' }, keepalive: true, redirect: 'manual' }).catch(() => {});
  }
}

// the first event goes right away, then at most one request every 15 seconds
const send = throttle(() => flush(), { wait: 15_000 });

/** a route as a place: the same page zoomed or searched again isn't another visit */
const place = (r: Route) => [r.kind, 'pageId' in r ? r.pageId : '', 'collectionId' in r ? r.collectionId : '', 'date' in r ? (r.date ?? '') : '', 'tab' in r ? (r.tab ?? '') : '', 'type' in r ? r.type : ''].join('\u0000');

/** watch the app for what's worth counting; call once */
export function startAnalytics() {
  let opened = false;
  const open = () => {
    if (opened || !app.ready.get()) return;
    opened = true;
    const s = app.session.get();
    track('app.open', { name: s.workspaces.find((w) => w.id === s.current)?.local ? 'local' : 'account', detail: isNarrow() ? 'phone' : 'desktop' });
  };
  app.ready.subscribe(open);
  open();

  let prev = app.ui.get();
  let seen = new Map(prev.panels.map((p) => [p.id, place(p.route)]));
  app.ui.subscribe(() => {
    const u = app.ui.get();
    const now = new Map(u.panels.map((p) => [p.id, place(p.route)]));
    for (const p of u.panels) if (seen.get(p.id) !== now.get(p.id)) track('app.route', { name: p.route.kind });
    seen = now;
    if (u.palette && u.palette.mode !== prev.palette?.mode) track('app.palette', { name: u.palette.mode });
    if (u.aiOpen && !prev.aiOpen) track('app.agent_open');
    if (u.history && !prev.history) track('app.history_open');
    prev = u;
  });

  window.addEventListener('online', () => send());
  window.addEventListener('pagehide', () => flush(true));
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush(true));
}
