// What plugins open over the app: a dialog they draw into (ui.openModal), a layer over the whole window
// (ui.openOverlay) and a list to pick from (ui.pick). The host draws the frame, closes on Escape, a click
// outside or the close button, and gives focus back, so a plugin doesn't build any of that by hand.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useObservable } from '../client/observable';
import { matchScore } from '../../shared/jump';
import { MenuList, type MenuItem } from '../ui/Menu';
import { cx, composing } from '../ui/util';
import { pluginHost, type Surface } from './host';

export function PluginSurfaces() {
  const surfaces = useObservable(pluginHost.surfaces);
  if (!surfaces.length) return null;
  return (
    <>
      {surfaces.map((s) => (s.kind === 'pick' ? <Pick key={s.id} s={s} /> : <Drawn key={s.id} s={s} />))}
    </>
  );
}

const close = (s: Surface) => {
  pluginHost.surfaces.set(pluginHost.surfaces.get().filter((x) => x.id !== s.id));
  if (s.kind !== 'pick') s.onClose?.();
};

/** a modal or an overlay: the plugin's render(el, { close }) fills it */
function Drawn({ s }: { s: Extract<Surface, { kind: 'modal' | 'overlay' }> }) {
  const body = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el) return;
    const before = document.activeElement as HTMLElement | null;
    // drawn afresh each time (development mounts everything twice); what it throws is the plugin's, and is
    // logged there by the host's guard
    el.innerHTML = '';
    const cleanup = s.render(el, { close: () => close(s) });
    // focus goes into the dialog: to what the plugin focused, its first control, or the frame itself
    if (!frame.current?.contains(document.activeElement)) (el.querySelector<HTMLElement>('[autofocus], input, textarea, select, button, [tabindex]') ?? frame.current)?.focus({ preventScroll: true });
    return () => {
      try {
        if (typeof cleanup === 'function') cleanup();
      } catch (e) {
        console.error(e);
      }
      before?.focus?.({ preventScroll: true });
    };
  }, [s]);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), close(s));
  };
  if (s.kind === 'overlay')
    return (
      <div ref={frame} className="plugin-overlay" role="dialog" aria-modal="true" aria-label={s.label ?? pluginHost.nameOf(s.owner)} tabIndex={-1} onKeyDown={onKeyDown}>
        <button className="icon-btn plugin-overlay-close" title="Close (Esc)" aria-label="Close" onClick={() => close(s)}>
          <i aria-hidden="true" className="ti ti-x" />
        </button>
        <div className="plugin-overlay-body" ref={body} />
      </div>
    );
  return (
    <>
      <div className="overlay dim" onMouseDown={() => close(s)} />
      <div ref={frame} className="modal plugin-modal" role="dialog" aria-modal="true" aria-label={s.title ?? pluginHost.nameOf(s.owner)} tabIndex={-1} style={s.width ? { width: s.width } : undefined} onKeyDown={onKeyDown}>
        <div className="modal-head plugin-modal-head">
          <span>{s.title ?? pluginHost.nameOf(s.owner)}</span>
          <button className="icon-btn" title="Close (Esc)" aria-label="Close" onClick={() => close(s)}>
            <i aria-hidden="true" className="ti ti-x" />
          </button>
        </div>
        <div className="modal-body plugin-modal-body" ref={body} />
      </div>
    </>
  );
}

/** a list to choose from, laid out and ranked like the command palette */
function Pick({ s }: { s: Extract<Surface, { kind: 'pick' }> }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const answer = (v: unknown) => s.resolve(v);
  const items: MenuItem[] = useMemo(() => {
    const t = q.trim();
    return s.items
      .map((it, i) => ({ it, i, score: t ? Math.max(matchScore(t, it.label), it.description ? matchScore(t, it.description) / 2 : 0) : 1 }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .slice(0, 80)
      .map(({ it, i }) => ({ id: String(i), label: it.label, icon: it.icon ? (it.icon.startsWith('ti-') ? it.icon : 'ti-' + it.icon) : undefined, sub: it.description, run: () => answer(it.value) }));
  }, [q, s]);
  return (
    <>
      <div className="overlay dim" onMouseDown={() => answer(null)} />
      <div className={cx('palette', 'plugin-pick')} role="dialog" aria-modal="true" aria-label={s.placeholder ?? 'Choose'}>
        <input
          autoFocus
          placeholder={s.placeholder ?? 'Choose…'}
          value={q}
          onChange={(e) => (setQ(e.target.value), setActive(0))}
          onKeyDown={(e) => {
            if (composing(e)) return;
            if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), answer(null));
            else if (e.key === 'ArrowDown') (e.preventDefault(), setActive((a) => Math.min(items.length - 1, a + 1)));
            else if (e.key === 'ArrowUp') (e.preventDefault(), setActive((a) => Math.max(0, a - 1)));
            else if (e.key === 'Enter') (e.preventDefault(), items[active]?.run?.());
          }}
        />
        <div className="list">
          <MenuList items={items} active={active} onActive={setActive} onPick={(it) => it.run?.()} />
          {!items.length && <div className="muted" style={{ padding: 12 }}>No matches</div>}
        </div>
      </div>
    </>
  );
}
