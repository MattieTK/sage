// Quick Capture: mobile floating `+` button (tap to capture to default target, long-press to pick
// destination), PWA Web Share Target handler (/capture?title=&text=&url=), and command palette entry.
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  defaultCaptureTarget,
  sameCaptureTarget,
  setDefaultCaptureTarget,
  type CaptureTarget,
} from '../../shared/capture';
import { isListed } from '../../shared/archive';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import { CaptureDrafts, type CaptureDraft, type CaptureRequest, type CaptureSession } from '../client/captureDrafts';
import { cx, isMac } from './util';
export type { CaptureRequest } from '../client/captureDrafts';

const drafts = new CaptureDrafts();

export function openQuickCapture(req: CaptureRequest = {}) {
  if (!app.workspaceId || app.readOnly.get()) return;
  const user = app.me.id;
  drafts.open(app.workspaceId, user, defaultCaptureTarget(app.store, user), req);
}

export function closeQuickCapture() {
  drafts.close();
}

export function describeCaptureTarget(target: CaptureTarget): { label: string; icon: string } {
  if (target === 'today') return { label: "Today's journal", icon: 'ti-calendar-event' };
  if (target === 'tomorrow') return { label: "Tomorrow's journal", icon: 'ti-calendar-plus' };
  if (target === 'next_monday') return { label: 'Next Monday', icon: 'ti-calendar-week' };
  if (target === 'new_page') return { label: 'New page', icon: 'ti-file-plus' };
  const p = app.store.page(target.pageId);
  if (!isListed(p)) return { label: 'Choose destination', icon: 'ti-alert-circle' };
  return { label: app.ws.pageTitle(p), icon: p.icon || 'ti-file-text' };
}

export function QuickCaptureHost() {
  const active = useObservable(drafts.active);
  const readOnly = useObservable(app.readOnly);
  const userId = useObservable(app.session, () => app.me.id);
  const visible = active && active.workspaceId === app.workspaceId && active.userId === userId;
  useLayoutEffect(() => {
    if (active && (!visible || readOnly)) closeQuickCapture();
  }, [active, visible, readOnly]);

  const pressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressed = useRef(false);

  const onDown = () => {
    longPressed.current = false;
    pressTimer.current = setTimeout(() => {
      longPressed.current = true;
      openQuickCapture({ pickTarget: true });
    }, 450);
  };
  const cancelPress = () => {
    if (pressTimer.current) clearTimeout(pressTimer.current);
    pressTimer.current = null;
  };
  useLayoutEffect(() => cancelPress, []);
  const onClick = () => {
    if (longPressed.current) return;
    openQuickCapture({});
  };

  if (readOnly) return null;

  return (
    <>
      <button
        type="button"
        className="qc-fab"
        aria-label="Quick capture (hold to choose destination)"
        title="Quick capture (hold to pick destination)"
        onPointerDown={onDown}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onPointerLeave={cancelPress}
        onContextMenu={(e) => {
          e.preventDefault();
          cancelPress();
          openQuickCapture({ pickTarget: true });
        }}
        onClick={onClick}
      >
        <i aria-hidden="true" className="ti ti-plus" />
      </button>
      {visible && (
        <QuickCaptureSheet key={active.id} session={active} onClose={closeQuickCapture} />
      )}
    </>
  );
}

function QuickCaptureSheet({ session, onClose }: { session: CaptureSession; onClose: () => void }) {
  const savedDefault = useData(app.store, () => defaultCaptureTarget(app.store, app.me.id), [app.me.id]);
  const { hasOthers, resumed, draft, picking } = session;
  const { text, target, timestamp, task } = draft;
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const edit = (patch: Partial<CaptureDraft>) => {
    drafts.edit(patch);
    setError('');
  };

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useLayoutEffect(() => {
    if (picking) searchRef.current?.focus();
    else {
      setQuery('');
      const field = textRef.current!;
      field.focus();
      field.setSelectionRange(field.value.length, field.value.length);
    }
  }, [picking]);

  const { pinned, recent, all } = useData(app.store, () => {
    const live = app.store.livePages().filter((p) => !p.journalDate && isListed(p));
    const pinnedPages = live.filter((p) => p.pinned).sort((a, b) => (a.pinned ?? '').localeCompare(b.pinned ?? ''));
    const recentPages = [...live].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);
    return { pinned: pinnedPages, recent: recentPages, all: live };
  }, []);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return all
      .filter((p) => (p.title || '').toLowerCase().includes(q))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 12);
  }, [all, query]);

  const info = describeCaptureTarget(target);
  const unavailable = typeof target === 'object' && !isListed(app.store.page(target.pageId));
  const isDefault = sameCaptureTarget(target, savedDefault);

  const submit = () => {
    if (!text.trim() || unavailable) return;
    try {
      const res = drafts.submit(app.ws);
      app.toast({
        title: `Captured to ${res.pageTitle}`,
        kind: 'success',
        ttl: 5000,
        action: { label: 'Open', run: () => app.openPage(res.pageId, { focus: res.blockId }) },
        ...(!isDefault
          ? {
              also: {
                label: 'Set as default',
                run: () => {
                  setDefaultCaptureTarget(app.ws, app.me.id, target);
                  app.toast({ title: `Default capture set to ${info.label}`, ttl: 2000 });
                },
              },
            }
          : {}),
      });
    } catch (e) {
      setError((e as Error).message || 'Could not capture. Try again.');
    }
  };

  const pick = (next: CaptureTarget) => {
    edit({ target: next });
    drafts.active.update({ picking: false });
  };

  const targetRow = (t: CaptureTarget, label: string, icon: string) => {
    const active = sameCaptureTarget(t, target);
    const def = sameCaptureTarget(t, savedDefault);
    return (
      <button
        type="button"
        key={typeof t === 'string' ? t : t.pageId}
        className={cx('qc-target-row', active && 'active')}
        aria-pressed={active}
        onClick={() => pick(t)}
      >
        <i aria-hidden="true" className={'ti ' + icon} />
        <span className="qc-target-label">{label}</span>
        {def && <span className="chip">Default</span>}
      </button>
    );
  };

  return (
    <dialog
      ref={dialog}
      className="qc-backdrop"
      aria-label="Quick capture"
      onClick={onClose}
      onKeyDown={(e) => e.stopPropagation()}
      onCancel={(e) => {
        e.preventDefault();
        drafts.escape();
      }}
    >
      <div className="qc-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="qc-head">
          <button
            type="button"
            className="qc-dest-btn"
            aria-label={`Capture destination: ${info.label}`}
            aria-expanded={picking}
            onClick={() => drafts.active.update({ picking: !picking })}
          >
            <i aria-hidden="true" className={'ti ' + info.icon} />
            <span>{info.label}</span>
            <i aria-hidden="true" className={cx('ti ti-chevron-down qc-chev', picking && 'open')} />
          </button>
          <span className="spacer" />
          {!picking && target !== 'new_page' && (
            <button
              type="button"
              className={cx('qc-icon-btn', timestamp && 'active')}
              title={timestamp ? 'Timestamp on (click to turn off)' : 'Timestamp off (click to turn on)'}
              aria-label="Toggle timestamp prefix"
              aria-pressed={timestamp}
              onClick={() => edit({ timestamp: !timestamp })}
            >
              <i aria-hidden="true" className="ti ti-clock" />
            </button>
          )}
          <button type="button" className="qc-icon-btn" aria-label="Close" onClick={onClose}>
            <i aria-hidden="true" className="ti ti-x" />
          </button>
        </div>

        {picking ? (
          <div className="qc-picker">
            <input
              className="input"
              ref={searchRef}
              aria-label="Find a page"
              placeholder="Find a page…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query.trim() ? (
              <div className="qc-group">
                {filtered.map((p) => targetRow({ pageId: p.id }, p.title || 'Untitled', p.icon || 'ti-file-text'))}
                {!filtered.length && <div className="muted small" style={{ padding: '8px 10px' }}>No matching pages.</div>}
              </div>
            ) : (
              <>
                <div className="qc-group">
                  {targetRow('today', "Today's journal", 'ti-calendar-event')}
                  {targetRow('tomorrow', "Tomorrow's journal", 'ti-calendar-plus')}
                  {targetRow('next_monday', 'Next Monday', 'ti-calendar-week')}
                  {targetRow('new_page', 'New page in default collection', 'ti-file-plus')}
                </div>
                {pinned.length > 0 && (
                  <div className="qc-group">
                    <div className="qc-group-title">Pinned</div>
                    {pinned.map((p) => targetRow({ pageId: p.id }, p.title || 'Untitled', p.icon || 'ti-pin'))}
                  </div>
                )}
                {recent.length > 0 && (
                  <div className="qc-group">
                    <div className="qc-group-title">Recent</div>
                    {recent.map((p) => targetRow({ pageId: p.id }, p.title || 'Untitled', p.icon || 'ti-file-text'))}
                  </div>
                )}
              </>
            )}
          </div>
        ) : (
          <div className="qc-body">
            {(resumed || hasOthers) && (
              <div className="qc-draft">
                <span role="status" id="qc-draft">{resumed ? 'Draft resumed' : 'New capture'}</span>
                <span className="spacer" />
                {hasOthers && (
                  <button type="button" className="btn small ghost" onClick={() => {
                    drafts.close('next');
                    openQuickCapture();
                  }}>
                    Next draft
                  </button>
                )}
                <button type="button" className="btn small ghost danger" onClick={() => {
                  drafts.close('discard');
                  openQuickCapture();
                }}>
                  Discard
                </button>
              </div>
            )}
            <textarea
              ref={textRef}
              className="input qc-textarea"
              aria-label="Capture text"
              aria-describedby={resumed || hasOthers ? 'qc-draft' : undefined}
              autoComplete="off"
              placeholder={target === 'new_page' ? 'First line becomes the page title…' : task ? 'What needs doing?' : 'Write a note or paste a link…'}
              value={text}
              onChange={(e) => edit({ text: e.target.value })}
              onKeyDown={(e) => {
                if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  submit();
                }
              }}
            />
            {(unavailable || error) && (
              <div role="alert" className="qc-error">
                {unavailable ? 'Page unavailable. Choose another destination.' : error}
              </div>
            )}
            <div className="qc-foot">
              {target !== 'new_page' && (
                <button
                  type="button"
                  className="btn qc-task"
                  aria-pressed={task}
                  onClick={() => {
                    edit({ task: !task });
                    textRef.current?.focus();
                  }}
                >
                  <i aria-hidden="true" className={cx('ti', task ? 'ti-square-check' : 'ti-square')} />
                  Task
                </button>
              )}
              {!isDefault && !unavailable && (
                <button
                  type="button"
                  className="btn small ghost"
                  onClick={() => {
                    setDefaultCaptureTarget(app.ws, app.me.id, target);
                    app.toast({ title: `Default capture set to ${info.label}`, ttl: 2000 });
                  }}
                >
                  Set default
                </button>
              )}
              <button
                type="button"
                className="btn primary"
                disabled={!text.trim() || unavailable}
                aria-keyshortcuts="Meta+Enter Control+Enter"
                onClick={submit}
              >
                <i aria-hidden="true" className="ti ti-send" /> Capture <span aria-hidden="true" className="kbd-hint">{isMac ? '⌘↵' : 'Ctrl+↵'}</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
