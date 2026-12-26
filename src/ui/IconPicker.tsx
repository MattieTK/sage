import { useEffect, useMemo, useState } from 'react';
import { isTouch } from '../client/media';
import { Popover } from './Menu';
import { composing } from './util';

const ICONS = (
  'file-text notes book bookmark star heart flag rocket world bulb target trophy briefcase building home users user id-badge ' +
  'calendar calendar-event clock alarm checklist list-check checkbox circle-check progress chart-bar chart-line chart-pie ' +
  'code terminal bug git-branch database server cloud lock key shield settings tool hammer puzzle sparkles wand ' +
  'brain school pencil writing feather quote message messages mail phone video microphone music camera photo palette brush ' +
  'map map-pin plane car bike run leaf plant-2 seedling tree flower sun moon cloud-rain snowflake flame bolt ' +
  'coffee pizza apple shopping-cart credit-card coin receipt cash gift package truck box archive folder files ' +
  'device-mobile device-laptop device-desktop headphones device-gamepad-2 ball-football movie book-2 news link ' +
  'hash tag at alert-triangle info-circle help question-mark exclamation-mark mood-smile mood-happy paw dog cat fish'
).split(' ');

export function IconPicker({ anchor, onPick, onClose }: { anchor: DOMRect; onPick: (icon: string | null) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return ICONS;
    return ICONS.filter((i) => words.every((w) => i.includes(w)));
  }, [q]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <Popover x={anchor.left} y={anchor.bottom + 4} anchorBottom={anchor.top} onClose={onClose} width={320}>
      <input
        className="input"
        aria-label="Search icons"
        autoFocus={!isTouch()}
        placeholder="Search icons…"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => {
          if (composing(e)) return;
          if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), onClose());
          else if (e.key === 'Enter' && list.length === 1) (e.preventDefault(), onPick('ti-' + list[0]));
        }}
      />
      {list.length > 0 ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 2, marginTop: 6, maxHeight: 240, overflowY: 'auto' }}>
          {list.map((i) => (
            <button key={i} type="button" className="icon-btn" style={{ width: 34, height: 34, fontSize: 18 }} title={i} aria-label={i.replace(/-/g, ' ')} onClick={() => onPick('ti-' + i)}>
              <i aria-hidden="true" className={'ti ti-' + i} />
            </button>
          ))}
        </div>
      ) : (
        <div className="muted small" style={{ padding: '16px 8px', textAlign: 'center' }}>No matching icons</div>
      )}
      <button type="button" className="bare-btn menu-item" style={{ width: '100%' }} onClick={() => onPick(null)}>
        <i aria-hidden="true" className="ti ti-x" /> Remove icon
      </button>
    </Popover>
  );
}
