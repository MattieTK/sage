import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react';
import { app } from '../../client/app';
import { visibleBottom } from '../../client/media';
import { cx } from '../util';

export interface BoardComposerHandle {
  /** make a card of whatever is typed, as leaving the composer would */
  flush(): void;
  focus(): void;
}

/**
 * The card a board column is added to by typing: a card's box with a title field in it. Enter makes the card
 * and leaves the composer open and empty for the next; ⌘/Ctrl+Enter makes it and opens it; Escape closes;
 * leaving it any other way makes a card of what's typed, then closes.
 */
export function BoardComposer({ handle, icon, label, end, cards, onAdd, onClose }: {
  handle: Ref<BoardComposerHandle>;
  /** the icon a new card will have */
  icon: string;
  label: string;
  /** it ends the column, in place of the row that opened it */
  end: boolean;
  /** how many cards the column has: when that changes the composer has moved, and is kept in view */
  cards: number;
  onAdd: (title: string, open: boolean) => void;
  onClose: () => void;
}) {
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  // what's typed, readable at once: a blur can arrive before the render that follows a card being made
  const typed = useRef('');
  // nothing typed since the last card was made: ⌘Z then takes that card back
  const fresh = useRef(false);
  const type = (v: string) => {
    typed.current = v;
    fresh.current = false;
    setText(v);
  };
  const submit = (open = false) => {
    const title = typed.current.trim();
    if (!title) return;
    type('');
    fresh.current = true;
    onAdd(title, open);
  };
  const leave = () => {
    submit();
    onClose();
  };
  const latest = useRef({ submit, leave });
  latest.current = { submit, leave };
  useImperativeHandle(handle, () => ({ flush: () => latest.current.submit(), focus: () => input.current?.focus({ preventScroll: true }) }), []);

  // Shown in full wherever it opens, and again each time a card is added: the composer moves down a column
  // that grows above it. The browser's own scroll-into-view on focus is skipped, because it would also scroll
  // a composer that is already visible away from the edge, moving the page under the pointer.
  useLayoutEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  useLayoutEffect(() => {
    reveal(box.current);
  }, [cards]);
  useEffect(() => {
    // the on-screen keyboard comes up after the focus that asked for it
    const vv = window.visualViewport;
    const onResize = () => reveal(box.current);
    vv?.addEventListener('resize', onResize);
    return () => vv?.removeEventListener('resize', onResize);
  }, []);

  // A press outside ends the composer, but only when the press is over. Closing on the way down moves the
  // cards below a composer at the top, so the click would land on another card than the one pressed.
  const press = useRef({ down: false, left: false });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const down = () => {
      press.current.down = true;
    };
    const up = () => {
      const left = press.current.left;
      press.current = { down: false, left: false };
      if (!left) return;
      // after the click this press becomes; if that click came back to the composer, it stays
      timer = setTimeout(() => {
        timer = undefined;
        if (document.activeElement !== input.current) latest.current.leave();
      });
    };
    document.addEventListener('pointerdown', down, true);
    document.addEventListener('pointerup', up, true);
    document.addEventListener('pointercancel', up, true); // a drag started
    return () => {
      document.removeEventListener('pointerdown', down, true);
      document.removeEventListener('pointerup', up, true);
      document.removeEventListener('pointercancel', up, true);
      // the click went somewhere that took the board away: what was typed still becomes a card
      if (timer !== undefined) {
        clearTimeout(timer);
        latest.current.submit();
      }
    };
  }, []);

  return (
    <div
      ref={box}
      className={cx('card composing', end && 'end')}
      onMouseDown={(e) => {
        // the whole card is the field
        if (e.target === input.current) return;
        e.preventDefault();
        input.current?.focus({ preventScroll: true });
      }}
    >
      <div className="card-title">
        <i aria-hidden="true" className={'ti ' + icon} style={{ color: 'var(--fg-3)' }} />
        <textarea
          ref={input}
          className="card-input"
          rows={1}
          value={text}
          placeholder={label}
          aria-label={label}
          onChange={(e) => type(e.target.value.replace(/\s*\n\s*/g, ' '))}
          onKeyDown={(e) => {
            const mod = e.metaKey || e.ctrlKey;
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault();
              submit(mod);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              type('');
              onClose();
            } else if (mod && e.key.toLowerCase() === 'z' && fresh.current) {
              // the field has nothing of its own to undo yet, so undo is the app's: the card just added
              e.preventDefault();
              if (e.shiftKey) app.redo();
              else app.undo();
            }
          }}
          onBlur={(e) => {
            // the window lost focus, not the composer: it's still being typed in on coming back
            if (document.activeElement === e.target) return;
            if (press.current.down) press.current.left = true;
            else leave();
          }}
        />
      </div>
    </div>
  );
}

/** Scroll just enough to show the composer (no-op when it's visible): clear of the on-screen keyboard, and inside the board sideways. */
function reveal(el: HTMLElement | null) {
  if (!el) return;
  const scroller = el.closest<HTMLElement>('.panel-scroll');
  if (scroller) {
    const r = el.getBoundingClientRect();
    const v = scroller.getBoundingClientRect();
    const bottom = Math.min(v.bottom, visibleBottom());
    if (r.top < v.top) scroller.scrollTop -= v.top - r.top + GAP;
    else if (r.bottom > bottom) scroller.scrollTop += r.bottom - bottom + GAP;
  }
  const board = el.closest<HTMLElement>('.board');
  if (board) {
    const r = el.getBoundingClientRect();
    const v = board.getBoundingClientRect();
    if (r.left < v.left) board.scrollLeft -= v.left - r.left + GAP;
    else if (r.right > v.right) board.scrollLeft += r.right - v.right + GAP;
  }
}
/** the room kept between the composer and the edge it was scrolled in from: a column's padding */
const GAP = 8;
