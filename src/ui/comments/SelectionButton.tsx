// Keep the highlight and keyboard in the line until an action is chosen.
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { app } from '../../client/app';
import { useObservable } from '../../client/observable';
import { TOUCH, visibleBottom } from '../../client/media';
import { askAboutSelection } from '../askSelection';
import { isMac, MOD } from '../util';
import { commentOnSelection, pickedWords } from './state';

const GAP = 6;

export function SelectionButton() {
  const readOnly = useObservable(app.readOnly);
  const bar = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ first: DOMRect; last: DOMRect; top: number } | null>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!at || !el) return;
    const above = at.first.top - GAP - el.offsetHeight;
    const below = at.last.bottom + GAP;
    const bottom = visibleBottom() - el.offsetHeight - 4;
    // Leave room for touch selection handles above the text when there's space below it.
    const under = above < at.top + 4 || (matchMedia(TOUCH).matches && below <= bottom);
    const x = under ? at.last.left : at.first.left;
    el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px';
    el.style.top = Math.max(4, Math.min(under ? below : above, bottom)) + 'px';
  }, [at]);

  useEffect(() => {
    if (readOnly) return;
    let frame = 0;
    let pressing = false;
    const look = () => {
      frame = 0;
      const picked = pressing ? null : pickedWords();
      const rects = picked ? [...picked.range.getClientRects()].filter((r) => r.width > 0 && r.height > 0) : [];
      if (!rects.length) return setAt(null);
      const first = rects[0];
      const last = rects[rects.length - 1];
      const scroller = picked!.range.startContainer.parentElement?.closest('.panel-scroll')?.getBoundingClientRect();
      // out of view: nothing to stand beside
      if (scroller && (last.bottom < scroller.top || first.top > scroller.bottom)) return setAt(null);
      setAt({ first, last, top: scroller?.top ?? 0 });
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(look);
    };
    // not while the words are still being dragged over
    const down = (e: PointerEvent) => {
      if ((e.target as Element).closest?.('.csel')) return;
      pressing = true;
      setAt(null);
    };
    const up = () => {
      pressing = false;
      schedule();
      // a line being read opens for editing when the press ends, with the same words selected in its editor
      setTimeout(schedule, 60);
    };
    document.addEventListener('selectionchange', schedule);
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true);
    document.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    return () => {
      document.removeEventListener('selectionchange', schedule);
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      document.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [readOnly]);

  if (!at || readOnly) return null;
  return (
    <div className="csel" ref={bar} role="group" aria-label="Selected text"
      onMouseDown={e => e.preventDefault()} onPointerDown={e => e.preventDefault()}>
      <button type="button" title="Comment on these words" onClick={() => {
        if (commentOnSelection()) setAt(null);
      }}>
        <i aria-hidden="true" className="ti ti-message-plus" />
        Comment
        <kbd aria-hidden="true">{isMac ? '⌘⌥M' : 'Ctrl+Alt+M'}</kbd>
      </button>
      {!app.demo && <button type="button" onClick={() => askAboutSelection()}>
        <i aria-hidden="true" className="ti ti-sparkles" />
        Ask the agent
        <kbd aria-hidden="true">{MOD}⇧A</kbd>
      </button>}
    </div>
  );
}
