// Editing a link in place: its text and its address, in a popover under the link (a sheet on phones). Opened
// from the link's right-click menu (chips.ts), in a line being read or the one being edited.
import { useEffect, useRef, useState } from 'react';
import { Popover } from './Menu';
import { keyboardOverlayOpen, composing } from './util';
import { Observable, useObservable } from '../client/observable';

export interface LinkValue {
  label: string;
  href: string;
}

interface LinkReq extends LinkValue {
  anchor: DOMRect;
  onSave: (v: LinkValue) => void;
  /** closed without saving (Escape, a click elsewhere) */
  onCancel?: () => void;
}

const state = new Observable<LinkReq | null>(null);

export function openLinkEditor(r: LinkReq) {
  state.set(r);
}

export function LinkEditorHost() {
  const r = useObservable(state);
  if (!r) return null;
  return <LinkEditor key={r.anchor.top + r.href} req={r} close={() => state.set(null)} />;
}

/** An address as typed, made into one a link can hold: `example.com` gets https://, and the characters that
    would end a markdown link early (spaces, a closing bracket) are escaped. Paths inside the app stay as they are. */
export function normalizeHref(s: string) {
  let h = s.trim();
  if (h && !/^[a-z][\w+.-]*:/i.test(h) && !h.startsWith('/') && !h.startsWith('#')) h = 'https://' + h;
  return h.replace(/\s/g, '%20').replace(/\)/g, '%29');
}

function LinkEditor({ req, close }: { req: LinkReq; close: () => void }) {
  // a bare address shows an empty text field: it's what to type into to give the link a name
  const [label, setLabel] = useState(req.label === req.href ? '' : req.label);
  const [href, setHref] = useState(req.href);
  const [err, setErr] = useState<string | null>(null);
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    first.current?.select();
  }, []);

  const cancel = () => {
    close();
    req.onCancel?.();
  };
  const save = () => {
    const h = normalizeHref(href);
    if (!h) return setErr('A link needs an address.');
    const l = label.trim();
    if (l.includes(']')) return setErr('The text can’t contain ].');
    close();
    req.onSave({ label: l || h, href: h });
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // the palette or a dialog opened over the editor: Escape is theirs
      if (e.key !== 'Escape' || e.defaultPrevented || keyboardOverlayOpen()) return;
      e.preventDefault();
      e.stopPropagation();
      cancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [req]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (composing(e)) return;
    if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), cancel());
    if (e.key === 'Enter') (e.preventDefault(), save());
  };

  return (
    <Popover x={req.anchor.left} y={req.anchor.bottom + 6} anchorBottom={req.anchor.top} onClose={cancel} width={340} className="link-editor">
      <label className="dialog-label" htmlFor="link-label">Text</label>
      <input ref={first} id="link-label" className="input" value={label} placeholder={href || 'Link text'} onChange={(e) => (setLabel(e.target.value), setErr(null))} onKeyDown={onKeyDown} />
      <label className="dialog-label" htmlFor="link-href">Address</label>
      <input id="link-href" className="input mono" value={href} placeholder="https://" spellCheck={false} onChange={(e) => (setHref(e.target.value), setErr(null))} onKeyDown={onKeyDown} />
      {err && <div className="dialog-error">{err}</div>}
      <div className="link-editor-foot">
        <button className="btn" onClick={cancel}>Cancel</button>
        <button className="btn primary" onClick={save}>Save</button>
      </div>
    </Popover>
  );
}
