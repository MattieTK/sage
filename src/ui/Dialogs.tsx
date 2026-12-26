// In-app replacements for window.prompt / window.confirm: promise-based, styled like the app,
// keyboard-first (Enter confirms, Escape cancels), never block the main thread.
import { useEffect, useRef, useState } from 'react';
import { Observable, useObservable } from '../client/observable';
import { cx, composing } from './util';

interface PromptReq {
  kind: 'prompt';
  title: string;
  label?: string;
  value?: string;
  placeholder?: string;
  confirmLabel?: string;
  multiline?: boolean;
  mono?: boolean;
  /** a line under the box; as a function, it answers what's typed (and the dialog keeps room for two lines) */
  hint?: string | ((v: string) => string | null);
  validate?: (v: string) => string | null;
  /** the confirm button says the answer destroys something */
  danger?: boolean;
  /**
   * Work the answer starts, done with the dialog still open: until it settles the dialog shows `busyLabel`
   * and takes no second answer (so a slow request can't be started twice); if it fails, its message shows
   * and the dialog stays open to try again.
   */
  submit?: (v: string) => Promise<unknown>;
  busyLabel?: string;
  resolve: (v: string | null) => void;
}

interface ConfirmReq {
  kind: 'confirm';
  title: string;
  message?: React.ReactNode;
  confirmLabel?: string;
  danger?: boolean;
  resolve: (v: boolean) => void;
}

/** a question with more than two answers; the first option is the default (Enter), Escape answers null */
interface ChooseReq {
  kind: 'choose';
  title: string;
  message?: React.ReactNode;
  options: { label: string; value: string; danger?: boolean }[];
  resolve: (v: string | null) => void;
}

type Req = PromptReq | ConfirmReq | ChooseReq;

const queue = new Observable<Req[]>([]);

export function promptDialog(o: Omit<PromptReq, 'kind' | 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => queue.set((q) => [...q, { ...o, kind: 'prompt', resolve }]));
}

export function confirmDialog(o: Omit<ConfirmReq, 'kind' | 'resolve'>): Promise<boolean> {
  return new Promise((resolve) => queue.set((q) => [...q, { ...o, kind: 'confirm', resolve }]));
}

export function chooseDialog(o: Omit<ChooseReq, 'kind' | 'resolve'>): Promise<string | null> {
  return new Promise((resolve) => queue.set((q) => [...q, { ...o, kind: 'choose', resolve }]));
}

export function DialogHost() {
  const q = useObservable(queue);
  const req = q[0];
  if (!req) return null;
  const done = () => queue.set((cur) => cur.slice(1));
  if (req.kind === 'choose') return <ChooseView key={q.length + req.title} req={req} done={done} />;
  return req.kind === 'prompt' ? <PromptView key={q.length + req.title} req={req} done={done} /> : <ConfirmView key={q.length + req.title} req={req} done={done} />;
}

function PromptView({ req, done }: { req: PromptReq; done: () => void }) {
  const [v, setV] = useState(req.value ?? '');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the guard itself: a second Enter can land before React re-renders with `busy`
  const working = useRef(false);
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const submit = async () => {
    if (working.current) return;
    const e = req.validate?.(v) ?? null;
    if (e) return setErr(e);
    if (req.submit) {
      working.current = true;
      setBusy(true);
      setErr(null);
      try {
        await req.submit(v);
      } catch (x) {
        working.current = false;
        setBusy(false);
        return setErr((x as Error).message || 'Something went wrong. Try again.');
      }
    }
    req.resolve(v);
    done();
  };
  const cancel = () => {
    if (working.current) return;
    req.resolve(null);
    done();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (composing(e)) return e.stopPropagation();
    if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), cancel());
    if (e.key === 'Enter' && (!req.multiline || e.metaKey || e.ctrlKey)) (e.preventDefault(), void submit());
  };
  return (
    <>
      <div className="overlay dim" onMouseDown={cancel} />
      <div
        className="modal dialog"
        role="dialog"
        aria-modal="true"
        aria-label={req.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), cancel());
        }}
      >
        <div className="modal-head">{req.title}</div>
        <div className="modal-body">
          {req.label && <label className="dialog-label">{req.label}</label>}
          {req.multiline ? (
            <textarea ref={ref} className={cx('input', req.mono && 'mono')} rows={4} readOnly={busy} value={v} placeholder={req.placeholder} onChange={(e) => (setV(e.target.value), setErr(null))} onKeyDown={onKeyDown} spellCheck={!req.mono} />
          ) : (
            <input ref={ref} className={cx('input', req.mono && 'mono')} readOnly={busy} value={v} placeholder={req.placeholder} onChange={(e) => (setV(e.target.value), setErr(null))} onKeyDown={onKeyDown} spellCheck={!req.mono} />
          )}
          {typeof req.hint === 'function' ? (
            // the line changes as you type, and the dialog is centred: a fixed height keeps the box where it is
            <div className="dialog-live" aria-live="polite">
              {err ? <div className="dialog-error">{err}</div> : <div className="dialog-hint">{req.hint(v)}</div>}
            </div>
          ) : err ? (
            <div className="dialog-error">{err}</div>
          ) : req.hint ? (
            <div className="dialog-hint">{req.hint}</div>
          ) : null}
        </div>
        <div className="modal-foot">
          <button className="btn" disabled={busy} onClick={cancel}>Cancel</button>
          <button className={cx('btn', req.danger ? 'danger-solid' : 'primary')} aria-busy={busy} onClick={() => void submit()}>
            {req.submit ? (
              // both labels hold their place, so the buttons don't shift when it starts working
              <span className="btn-swap">
                <span className={cx(busy && 'off')}>{req.confirmLabel ?? 'OK'}</span>
                <span className={cx(!busy && 'off')}>
                  <i aria-hidden="true" className="ti ti-loader-2 spin" /> {req.busyLabel ?? req.confirmLabel ?? 'OK'}
                </span>
              </span>
            ) : (
              (req.confirmLabel ?? 'OK')
            )}
          </button>
        </div>
      </div>
    </>
  );
}

function ConfirmView({ req, done }: { req: ConfirmReq; done: () => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ok.current?.focus();
  }, []);
  const answer = (v: boolean) => {
    req.resolve(v);
    done();
  };
  return (
    <>
      <div className="overlay dim" onMouseDown={() => answer(false)} />
      <div
        className="modal dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={req.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), answer(false));
        }}
      >
        <div className="modal-head">{req.title}</div>
        {req.message && <div className="modal-body dialog-message">{req.message}</div>}
        <div className="modal-foot">
          <button className="btn" onClick={() => answer(false)}>Cancel</button>
          <button ref={ok} className={cx('btn', req.danger ? 'danger-solid' : 'primary')} onClick={() => answer(true)}>{req.confirmLabel ?? 'OK'}</button>
        </div>
      </div>
    </>
  );
}

function ChooseView({ req, done }: { req: ChooseReq; done: () => void }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
  }, []);
  const answer = (v: string | null) => {
    req.resolve(v);
    done();
  };
  const [main, ...rest] = req.options;
  return (
    <>
      <div className="overlay dim" onMouseDown={() => answer(null)} />
      <div
        className="modal dialog"
        role="alertdialog"
        aria-modal="true"
        aria-label={req.title}
        onKeyDown={(e) => {
          if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), answer(null));
        }}
      >
        <div className="modal-head">{req.title}</div>
        {req.message && <div className="modal-body dialog-message">{req.message}</div>}
        {/* the default answer sits where OK does in every other dialog: last, and focused */}
        <div className="modal-foot">
          <button className="btn" onClick={() => answer(null)}>Cancel</button>
          {[...rest].reverse().map((o) => (
            <button key={o.value} className={cx('btn', o.danger && 'danger')} onClick={() => answer(o.value)}>{o.label}</button>
          ))}
          <button ref={first} className={cx('btn', main.danger ? 'danger-solid' : 'primary')} onClick={() => answer(main.value)}>{main.label}</button>
        </div>
      </div>
    </>
  );
}
