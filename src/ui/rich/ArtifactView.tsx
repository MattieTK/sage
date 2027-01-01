// Sandboxed HTML artifact renderer for pages and slides.
// Artifacts run inside an iframe with `sandbox="allow-scripts"` (no `allow-same-origin`), so scripts are
// completely isolated from Sage's origin, storage and DOM, while inheriting Sage's current theme variables.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Block } from '../../../shared/types';
import { buildArtifactSrcDoc } from '../../../shared/rich';
import { app } from '../../client/app';
import { copyText } from '../actions';
import { cx } from '../util';

const THEME_VARS = ['--bg', '--bg-2', '--bg-3', '--fg', '--fg-2', '--fg-3', '--accent', '--accent-fg', '--line', '--line-2', '--font', '--mono'] as const;

export const STARTER_ARTIFACT_HTML = `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-radius:8px;background:var(--bg-2);border:1px solid var(--border)">
  <div>
    <div style="font-weight:600;margin-bottom:2px">Interactive Artifact</div>
    <div style="font-size:13px;color:var(--fg-2)">Click Code to edit this HTML, or ask an agent to build one.</div>
  </div>
  <button id="btn" style="padding:6px 12px;border-radius:6px;border:1px solid var(--border);background:var(--accent);color:var(--accent-fg,#fff);font:inherit;cursor:pointer">Clicks: 0</button>
</div>
<script>
  let n = 0;
  document.getElementById('btn').onclick = (e) => { e.target.textContent = 'Clicks: ' + (++n); };
</script>`;

/** read current Sage CSS variables from the host document so the artifact matches the active theme */
function themeCss(): string {
  if (typeof window === 'undefined') return '';
  const cs = getComputedStyle(document.documentElement);
  const active = document.documentElement.dataset.theme;
  const dark = active === 'dark' || active === 'phosphor' || (active === 'auto' && window.matchMedia?.('(prefers-color-scheme: dark)').matches);
  const vars = THEME_VARS.map((k) => {
    const v = cs.getPropertyValue(k).trim();
    return v ? `${k}:${v};` : '';
  }).join('');
  return `:root{color-scheme:${dark ? 'dark' : 'light'};${vars}--border:var(--line-2);--font-sans:var(--font);--font-mono:var(--mono);}*{box-sizing:border-box}html,body{margin:0;padding:0;background:transparent;color:var(--fg,#1f2328);font-family:var(--font-sans,system-ui,-apple-system,sans-serif);font-size:14px;line-height:1.5;}`;
}

/** Track the actual applied `data-theme` on `<html>` so `themeCss()` always reads post-update computed tokens. */
function useAppliedTheme(): string {
  const [applied, setApplied] = useState(() => (typeof document !== 'undefined' ? document.documentElement.dataset.theme ?? '' : ''));
  useEffect(() => {
    const el = document.documentElement;
    const sync = () => setApplied(el.dataset.theme ?? '');
    sync();
    const mo = new MutationObserver(sync);
    mo.observe(el, { attributes: true, attributeFilter: ['data-theme'] });
    return () => mo.disconnect();
  }, []);
  return applied;
}

export function ArtifactLine({ block: b, readOnly }: { block: Block; readOnly: boolean }) {
  const theme = useAppliedTheme();
  const [editing, setEditing] = useState(!b.html && !readOnly);
  const [expanded, setExpanded] = useState(false);
  const [draftTitle, setDraftTitle] = useState(b.text || 'Artifact');
  const [draftHtml, setDraftHtml] = useState(b.html ?? '');
  const [height, setHeight] = useState(180);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const token = useMemo(() => 'art_' + Math.random().toString(36).slice(2, 12), []);

  useEffect(() => {
    if (!editing) {
      setDraftTitle(b.text || 'Artifact');
      setDraftHtml(b.html ?? '');
    }
  }, [b.text, b.html, editing]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (!iframeRef.current || e.source !== iframeRef.current.contentWindow) return;
      const d = e.data as { type?: string; token?: string; h?: number } | null;
      if (d?.type === 'sage:artifact:h' && d.token === token && typeof d.h === 'number' && Number.isFinite(d.h)) {
        setHeight(Math.max(120, Math.min(680, Math.ceil(d.h) + 4)));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, [token]);

  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded]);

  const srcDoc = useMemo(() => buildArtifactSrcDoc(b.html ?? '', token, { themeCss: themeCss() }), [b.html, token, theme]);
  const fullSrcDoc = useMemo(() => (expanded ? buildArtifactSrcDoc(b.html ?? '', null, { full: true, themeCss: themeCss() }) : ''), [b.html, expanded, theme]);

  const save = () => {
    try {
      app.ws.updateArtifact(b.id, { title: draftTitle, html: draftHtml });
      setEditing(false);
    } catch (e) {
      app.toast({ title: 'Could not save artifact', message: (e as Error).message, kind: 'error' });
    }
  };

  return (
    <div className="artifact-card" onMouseDown={(e) => e.stopPropagation()} onMouseUp={(e) => e.stopPropagation()}>
      <div className="artifact-head">
        <i aria-hidden="true" className="ti ti-app-window artifact-ico" />
        {editing ? (
          <input
            className="artifact-title-input"
            value={draftTitle}
            onChange={(e) => setDraftTitle(e.target.value)}
            placeholder="Artifact title"
            aria-label="Artifact title"
          />
        ) : (
          <span className="artifact-title">{b.text || 'Artifact'}</span>
        )}
        <span className="spacer" />
        {!readOnly && (
          <button
            type="button"
            className={cx('artifact-btn', editing && 'active')}
            aria-label={editing ? 'Preview artifact' : 'Edit artifact HTML'}
            title={editing ? 'Preview' : 'Edit HTML'}
            onClick={() => (editing ? save() : setEditing(true))}
          >
            <i aria-hidden="true" className={'ti ' + (editing ? 'ti-eye' : 'ti-code')} />
            <span>{editing ? 'Preview' : 'Code'}</span>
          </button>
        )}
        <button
          type="button"
          className="artifact-btn"
          aria-label="Copy artifact HTML"
          title="Copy HTML"
          onClick={() => (copyText(b.html ?? ''), app.toast({ title: 'HTML copied', ttl: 1500 }))}
        >
          <i aria-hidden="true" className="ti ti-copy" />
        </button>
        <button
          type="button"
          className="artifact-btn"
          aria-label="Expand artifact"
          title="Expand"
          onClick={() => setExpanded(true)}
        >
          <i aria-hidden="true" className="ti ti-arrows-maximize" />
        </button>
      </div>
      {editing ? (
        <div className="artifact-editor">
          <textarea
            className="input code artifact-code"
            value={draftHtml}
            onChange={(e) => setDraftHtml(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                save();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                setEditing(false);
              }
            }}
            placeholder="<div>Write self-contained HTML, CSS, and JS…</div>"
            aria-label="Artifact HTML source"
          />
          <div className="artifact-editor-bar">
            <span className="muted small">Sandboxed iframe · uses theme vars (--bg, --fg, --accent)</span>
            <span className="spacer" />
            <button type="button" className="btn small" onClick={() => setEditing(false)}>Cancel</button>
            <button type="button" className="btn small primary" onClick={save}>Save</button>
          </div>
        </div>
      ) : (
        <iframe
          ref={iframeRef}
          className="artifact-frame"
          style={{ height }}
          title={b.text || 'HTML artifact'}
          sandbox="allow-scripts"
          srcDoc={srcDoc}
        />
      )}
      {expanded && (
        <div className="artifact-modal-bg" role="dialog" aria-modal="true" aria-label={b.text || 'HTML artifact'} onClick={() => setExpanded(false)}>
          <div className="artifact-modal" onClick={(e) => e.stopPropagation()}>
            <div className="artifact-head">
              <i aria-hidden="true" className="ti ti-app-window artifact-ico" />
              <span className="artifact-title">{b.text || 'Artifact'}</span>
              <span className="spacer" />
              <button type="button" className="artifact-btn" aria-label="Copy artifact HTML" title="Copy HTML" onClick={() => (copyText(b.html ?? ''), app.toast({ title: 'HTML copied', ttl: 1500 }))}>
                <i aria-hidden="true" className="ti ti-copy" />
                <span>Copy HTML</span>
              </button>
              <button type="button" className="artifact-btn" aria-label="Close" title="Close (Esc)" onClick={() => setExpanded(false)}>
                <i aria-hidden="true" className="ti ti-x" />
              </button>
            </div>
            <iframe className="artifact-frame full" title={b.text || 'HTML artifact'} sandbox="allow-scripts" srcDoc={fullSrcDoc} />
          </div>
        </div>
      )}
    </div>
  );
}

/** Artifact shown on a presentation slide: live iframe on stage, calm placeholder on thumbnails/print. */
export function SlideArtifact({ title, html, live }: { title: string; html: string; live: boolean }) {
  const theme = useAppliedTheme();
  const srcDoc = useMemo(() => (live ? buildArtifactSrcDoc(html, null, { full: true, themeCss: themeCss() }) : ''), [html, live, theme]);
  if (!live) {
    return (
      <figure className="sl-pic k-frame">
        <div className="sl-frame still">
          <span className="sl-still">
            <i aria-hidden="true" className="ti ti-app-window" /> {title || 'Artifact'}
          </span>
        </div>
      </figure>
    );
  }
  return (
    <figure className="sl-pic k-frame">
      <div className="sl-frame">
        <iframe title={title || 'HTML artifact'} sandbox="allow-scripts" srcDoc={srcDoc} />
      </div>
    </figure>
  );
}
