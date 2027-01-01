import { storageNamespace } from '../../shared/identity';
// The sync details panel: opened from the status bar, it says why the workspace is (or isn't) syncing and
// what the connection has been through, with a way to try again and to copy it all into a bug report.
import { useEffect, useRef, useState } from 'react';
import { app, type SyncState } from '../client/app';
import { useObservable } from '../client/observable';
import { api, useOnline } from '../client/network';
import type { SyncDiag } from '../client/sync';
import type { FilePage } from '../../worker/files';
import { Popover } from './Menu';

/** "4 s", "2 min", "1 h 5 min" */
function span(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`;
}

const clock = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

/** what's going on, in a sentence: the probe's answer explains a connection that won't open */
export function summary(s: SyncState, online: boolean): { title: string; text: string } {
  const d = s.diag;
  const kept = 'Your changes are saved on this device and sync once it’s back.';
  switch (s.status) {
    case 'local':
      return { title: 'On this device', text: 'This workspace lives only on this device and doesn’t sync.' };
    case 'synced':
      return { title: 'Synced', text: 'This device is up to date with Sage’s server.' };
    case 'syncing':
      return { title: 'Syncing', text: 'Sending and receiving changes.' };
    case 'offline':
      return { title: 'Offline', text: 'This device is offline. Your changes are saved here and sync when you’re back online.' };
    case 'paused':
      return { title: 'Syncing paused', text: 'Your changes stay on this device until you resume syncing or reload.' };
    case 'error':
      return { title: s.detail ?? 'Sync error', text: s.detail === 'Signed out' ? 'Sign in again to sync. Your changes are saved on this device.' : 'Syncing stopped. Your changes are saved on this device.' };
  }
  const p = d?.probe;
  if (!online) return { title: 'Offline', text: 'This device is offline. ' + kept };
  if (p?.status !== undefined && p.status >= 500) return { title: 'Server trouble', text: `Sage’s server is having trouble right now. ${kept}` };
  if (p?.timedOut) return { title: 'Server not answering', text: `Sage’s server isn’t answering. ${kept}` };
  if (p?.error) return { title: 'Can’t reach Sage', text: `This device can’t reach Sage’s server. Check the network. ${kept}` };
  if (p?.status !== undefined && p.status < 300) return { title: 'Connection keeps closing', text: `Sage’s server answers, but the sync connection doesn’t stay open. ${kept}` };
  return { title: 'Connecting', text: (d?.attempts ?? 0) > 1 ? 'Still trying to connect to Sage’s server.' : 'Opening the connection to Sage’s server.' };
}

/** the details as label/value rows (also what "Copy details" copies) */
function rows(s: SyncState, d: SyncDiag | null, online: boolean, now: number): [string, string][] {
  const out: [string, string][] = [];
  if (d?.failingSince && s.status !== 'synced' && s.status !== 'syncing') out.push(['Trying since', `${clock(d.failingSince)} (${span(now - d.failingSince)}, ${d.attempts} attempt${d.attempts === 1 ? '' : 's'})`]);
  const c = d?.lastClose;
  if (c && s.status !== 'synced' && s.status !== 'syncing') {
    const why = `code ${c.code}${c.reason ? `: ${c.reason}` : c.code === 1006 ? ', no reason given' : ''}`;
    out.push([c.opened ? 'Connection lost' : 'Last attempt', `${c.opened ? `at ${clock(c.at)} after ${span(c.afterMs)}` : `gave up after ${span(c.afterMs)}`} (${why})`]);
  }
  if (d?.attemptStarted && s.status === 'connecting') out.push(['Now', `waiting for the server for ${span(now - d.attemptStarted)}`]);
  if (d?.nextRetryAt && d.nextRetryAt > now) out.push(['Next attempt', `in ${span(d.nextRetryAt - now)}`]);
  const p = d?.probe;
  if (p) {
    const answer = p.timedOut ? `no answer after ${span(p.ms)}` : p.status !== undefined ? `${p.status} after ${span(p.ms)}` : 'failed';
    out.push(['Server check', `GET /api/me → ${answer} (${clock(p.at)})${p.error ? `\n${p.error}` : ''}`]);
  }
  if (s.pending > 0) out.push(['Waiting to sync', `${s.pending} change${s.pending === 1 ? '' : 's'}`]);
  if (d?.lastSyncedAt) out.push(['Last synced', clock(d.lastSyncedAt)]);
  out.push(['Network', online ? 'online' : 'offline']);
  if (app.workspaceId) out.push(['Workspace', app.workspaceId]);
  return out;
}

export function SyncDetails({ anchor, onClose }: { anchor: DOMRect; onClose: () => void }) {
  const sync = useObservable(app.sync);
  const online = useOnline();
  // durations count up while the panel is open
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [onClose]);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  useEffect(() => () => {
    if (copiedTimer.current) clearTimeout(copiedTimer.current);
  }, []);
  const [prefetch, setPrefetch] = useState<{ done: number; total: number; failed: number } | null>(null);
  const { title, text } = summary(sync, online);
  const list = rows(sync, sync.diag, online, now);
  const canRetry = !!app.syncClient && (sync.status === 'connecting' || sync.status === 'offline');
  const canPause = !!app.syncClient && sync.status !== 'local';
  const isPaused = sync.status === 'paused';

  const downloadAttachments = async () => {
    const ws = app.workspaceId;
    if (!ws || prefetch) return;
    const urls: string[] = [];
    try {
      let cursor: string | null = null;
      for (let i = 0; i < 20; i++) {
        const page: FilePage = await api<FilePage>(`/api/workspaces/${ws}/files?limit=1000${cursor ? '&cursor=' + encodeURIComponent(cursor) : ''}`);
        for (const f of page.files) if (f.url) urls.push(f.url);
        cursor = page.cursor;
        if (!cursor) break;
      }
    } catch (e) {
      app.toast({ title: 'Could not list attachments', message: (e as Error).message, kind: 'error' });
      return;
    }
    if (!urls.length) {
      app.toast({ title: 'No uploaded attachments in this workspace', ttl: 2000 });
      return;
    }
    setPrefetch({ done: 0, total: urls.length, failed: 0 });
    let done = 0;
    let failed = 0;
    for (const u of urls) {
      try {
        const res = await fetch(u, { headers: { [`x-${storageNamespace}-download`]: '1' } });
        if (!res.ok || !navigator.serviceWorker?.controller || !res.headers.has('content-disposition')) failed++;
      } catch {
        failed++;
      }
      done++;
      setPrefetch({ done, total: urls.length, failed });
    }
    app.toast({
      title: failed ? `Downloaded ${done - failed} of ${urls.length} attachments` : `All ${urls.length} attachment${urls.length === 1 ? '' : 's'} ready offline`,
      kind: failed ? 'info' : 'success',
      ttl: 3000,
    });
    setPrefetch(null);
  };

  const copy = () => {
    const report = [`Sage sync: ${title}`, text, '', ...list.map(([k, v]) => `${k}: ${v}`), `Page: ${location.origin}`, `Time: ${new Date(now).toISOString()}`, `Browser: ${navigator.userAgent}`].join('\n');
    if (!navigator.clipboard?.writeText) {
      app.toast({ title: 'Could not copy details', message: 'Clipboard access is unavailable in this browser.', kind: 'error' });
      return;
    }
    void navigator.clipboard.writeText(report).then(
      () => {
        setCopied(true);
        if (copiedTimer.current) clearTimeout(copiedTimer.current);
        copiedTimer.current = window.setTimeout(() => setCopied(false), 2000);
      },
      () => app.toast({ title: 'Could not copy details', message: 'Clipboard access was blocked.', kind: 'error' }),
    );
  };
  return (
    <Popover x={anchor.right - 340} y={anchor.bottom + 4} anchorBottom={anchor.top} width={340} onClose={onClose} className="sync-details">
      <div className="sync-details-head">
        {isPaused ? <i aria-hidden="true" className="ti ti-plane" style={{ color: 'var(--warn, #d97706)' }} /> : <span className={'sync-dot ' + sync.status} />}
        <b>{title}</b>
      </div>
      <p className="sync-details-text">{text}</p>
      <dl>
        {list.map(([k, v]) => (
          <div key={k}>
            <dt>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <div className="row-flex sync-details-actions" style={{ flexWrap: 'wrap' }}>
        {canRetry && (
          <button className="btn small primary" onClick={() => app.syncClient?.retryNow()}>
            <i aria-hidden="true" className="ti ti-refresh" /> Retry now
          </button>
        )}
        {canPause && (
          <button className={isPaused ? 'btn small primary' : 'btn small'} onClick={() => app.togglePauseSync()}>
            <i aria-hidden="true" className={'ti ' + (isPaused ? 'ti-player-play' : 'ti-plane')} /> {isPaused ? 'Resume syncing' : 'Pause syncing'}
          </button>
        )}
        {!app.isLocal() && online && (
          <button className="btn small" disabled={!!prefetch} onClick={() => void downloadAttachments()}>
            <i aria-hidden="true" className="ti ti-cloud-download" />{' '}
            {prefetch ? `${prefetch.done}/${prefetch.total}…` : 'Download attachments'}
          </button>
        )}
        <button className="btn small" onClick={copy}>
          <i aria-hidden="true" className={'ti ' + (copied ? 'ti-check' : 'ti-copy')} /> {copied ? 'Copied' : 'Copy details'}
        </button>
        <span className="spacer" />
        <a className="btn small ghost" href="/diag" title="Open standalone recovery and diagnostics">
          Diagnostics
        </a>
        <button
          className="btn small ghost"
          onClick={() => {
            onClose();
            app.navigate({ kind: 'settings', tab: 'account' });
          }}
        >
          Settings
        </button>
      </div>
    </Popover>
  );
}
