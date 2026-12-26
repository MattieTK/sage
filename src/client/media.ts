// Viewport facts the UI adapts to. CSS uses the same queries (see the phone and touch blocks in styles.css).
import { useSyncExternalStore } from 'react';

/** one panel, overlay sidebar, sheets instead of popovers */
export const NARROW = '(max-width: 760px)';
/** no hover and a finger for a pointer: no keyboard shortcuts to advertise, bigger targets */
export const TOUCH = '(hover: none) and (pointer: coarse)';

const mq = (q: string) => (typeof matchMedia === 'undefined' ? null : matchMedia(q));

export const matches = (q: string) => !!mq(q)?.matches;
export const isNarrow = () => matches(NARROW);
export const isTouch = () => matches(TOUCH);

// The kind of pointer behind the latest press. A long press fires `contextmenu`, which some browsers
// deliver as a plain MouseEvent; the press that started it says whether it was a finger.
let lastPointer = 'mouse';
if (typeof window !== 'undefined') window.addEventListener('pointerdown', (e) => (lastPointer = e.pointerType || 'mouse'), { capture: true, passive: true });

/** whether this event came from a finger or a pen (a long press), not a mouse button */
export function byTouch(e: { nativeEvent?: Event } | Event): boolean {
  const ev = ('nativeEvent' in e && e.nativeEvent ? e.nativeEvent : e) as Event & { pointerType?: string };
  const type = typeof ev.pointerType === 'string' && ev.pointerType ? ev.pointerType : lastPointer;
  return type === 'touch' || type === 'pen';
}

export function useMedia(q: string): boolean {
  return useSyncExternalStore(
    (fn) => {
      const m = mq(q);
      m?.addEventListener('change', fn);
      return () => m?.removeEventListener('change', fn);
    },
    () => matches(q),
    () => false,
  );
}

/**
 * Keep `--kb` (bottom viewport inset) and `--vvh` (visible viewport height) current for fixed bars and
 * sheets. A nonzero inset can also come from floating iPad keyboard controls.
 */
export function trackVisualViewport() {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return;
  const root = document.documentElement;
  const update = () => {
    const kb = Math.max(0, window.innerHeight - (vv.offsetTop + vv.height));
    root.style.setProperty('--kb', `${Math.round(kb)}px`);
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
  };
  update();
  vv.addEventListener('resize', update);
  vv.addEventListener('scroll', update);
}

/** the lowest y (client coordinates) that isn't covered by the keyboard or the touch editing bar */
export function visibleBottom(): number {
  const vv = window.visualViewport;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  // Only phones dock the bar below the editor. The tablet header sits above the scroll area.
  const bar = isNarrow() ? document.querySelector('.edit-bar') : null;
  return bar ? Math.min(bottom, bar.getBoundingClientRect().top) : bottom;
}
