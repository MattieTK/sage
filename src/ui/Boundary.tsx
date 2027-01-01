// Error boundaries: a failure in one part of the app (a page view, the agent panel, a dialog) is caught
// there and explained, with a way out, instead of replacing the whole app. Code that loads on demand gets
// special handling: offline it waits for the network, and online a missing chunk means Sage was updated
// since this tab opened, so the fix is a reload.
import { Component, lazy, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { app } from '../client/app';
import { useOnline } from '../client/network';
import { cx } from './util';

export function isChunkLoadError(e: unknown): boolean {
  const m = String((e as Error)?.message ?? e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|ChunkLoadError|Loading chunk .* failed/i.test(m);
}

/** flush pending edits to this device's storage, then reload */
export async function reloadApp() {
  await app.flush().catch(() => {});
  location.reload();
}

/**
 * React.lazy remembers a failed import forever, so retrying would rethrow the same error. This version
 * starts a fresh import after a failure: an error boundary's "try again" (or coming back online) works.
 *
 * `preload()` fetches the code ahead of time (while idle, so it's there offline, or alongside a request whose
 * answer decides what to show); it resolves once the attempt is over, even if it failed. Once the code has
 * arrived the component renders without suspending: React.lazy suspends on its first render even when the
 * import has finished, because a promise only answers in a later microtask, so the fallback is committed
 * (a click, a sync update, commits it at once) and React then holds the content back for 300 ms after it.
 * A thenable that answers at once doesn't suspend.
 */
export function lazyWithRetry<P extends object>(load: () => Promise<{ default: ComponentType<P> }>): ComponentType<P> & { preload: () => Promise<void> } {
  type M = { default: ComponentType<P> };
  let loaded: M | null = null;
  const get = () => load().then((m) => (loaded = m));
  const make = () =>
    lazy(() => {
      const m = loaded;
      if (m) return { then: (ok: (m: M) => void) => ok(m) } as Promise<M>;
      return get().catch((e) => {
        current = make();
        throw e;
      });
    });
  let current = make();
  function Retryable(props: P) {
    const C = current;
    return <C {...props} />;
  }
  return Object.assign(Retryable, { preload: () => get().then(() => {}, () => {}) });
}

interface Props {
  /** what failed, as people would name it: "This page", "The agent" */
  area: string;
  children: ReactNode;
  /** clears the error when it changes (e.g. the route, so navigating away recovers) */
  resetKey?: unknown;
  onClose?: () => void;
  className?: string;
}

export class Boundary extends Component<Props, { error: Error | null; attempt: number }> {
  state = { error: null as Error | null, attempt: 0 };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: { componentStack?: string | null }) {
    console.error(`[${this.props.area}]`, error, info.componentStack);
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  reset = () => this.setState((s) => ({ error: null, attempt: s.attempt + 1 }));

  render() {
    const { error, attempt } = this.state;
    if (!error) return <Keyed key={attempt}>{this.props.children}</Keyed>;
    return <Fallback error={error} area={this.props.area} reset={this.reset} onClose={this.props.onClose} className={this.props.className} />;
  }
}

function Keyed({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

function Fallback({ error, area, reset, onClose, className }: { error: Error; area: string; reset: () => void; onClose?: () => void; className?: string }) {
  const online = useOnline();
  const chunk = isChunkLoadError(error);
  const [showDetail, setShowDetail] = useState(false);
  // code that couldn't download offline loads by itself once the network comes back (once: no retry loop)
  const wasOffline = useRef(!online);
  useEffect(() => {
    if (!online) wasOffline.current = true;
    else if (chunk && wasOffline.current) {
      wasOffline.current = false;
      reset();
    }
  }, [chunk, online, reset]);

  const title = chunk ? (online ? `${area} couldn’t load` : `${area} isn’t available offline yet`) : `${area} ran into a problem`;
  const body = chunk
    ? online
      ? 'Sage was probably updated since this tab opened. Reload to get the new version; your edits are saved on this device.'
      : 'This part of Sage hasn’t been downloaded to this device yet. It will load as soon as you’re back online. Everything else works offline.'
    : 'Your edits are safe on this device. Try again, or reload Sage if it keeps happening.';
  return (
    <div className={cx('boundary', className)} role="alert">
      <div className="boundary-card">
        <div className="boundary-title">
          <i aria-hidden="true" className={'ti ' + (chunk && !online ? 'ti-cloud-off' : 'ti-alert-triangle')} /> {title}
          {onClose && (
            <button className="icon-btn" title="Close" aria-label="Close" onClick={onClose} style={{ marginLeft: 'auto' }}>
              <i aria-hidden="true" className="ti ti-x" />
            </button>
          )}
        </div>
        <p className="muted small">{body}</p>
        <div className="row-flex">
          {chunk && online && <button className="btn small primary" onClick={reloadApp}>Reload Sage</button>}
          {(online || !chunk) && <button className={cx('btn small', !chunk && 'primary')} onClick={reset}>Try again</button>}
          {!chunk && <button className="btn small" onClick={reloadApp}>Reload Sage</button>}
          {!chunk && (
            <button className="btn small ghost" onClick={() => setShowDetail(!showDetail)}>
              {showDetail ? 'Hide details' : 'Details'}
            </button>
          )}
        </div>
        {showDetail && <pre className="snippet boundary-detail">{error.message}</pre>}
      </div>
    </div>
  );
}

/** the last line of defence: shown instead of the app only if something fails outside every boundary */
export function AppCrash({ error }: { error: unknown }) {
  const e = error instanceof Error ? error : new Error(String(error));
  return (
    <div className="landing">
      <div className="boundary-card" role="alert" style={{ maxWidth: 440 }}>
        <div className="boundary-title">
          <i aria-hidden="true" className="ti ti-alert-triangle" /> Sage ran into a problem
        </div>
        <p className="muted">Your edits are saved on this device and will sync when Sage reloads.</p>
        <div className="row-flex">
          <button className="btn primary" onClick={reloadApp}>Reload Sage</button>
          <button className="btn ghost" onClick={() => navigator.clipboard?.writeText(`${e.message}\n${e.stack ?? ''}`)}>Copy details</button>
        </div>
      </div>
    </div>
  );
}
