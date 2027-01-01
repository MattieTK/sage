import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from './util';

/**
 * Everything that folds uses these two pieces, so it looks and moves the same everywhere.
 *
 * `Chevron` is one glyph that turns (styles.css `.chev`), never two glyphs swapped, so opening reads as motion.
 * `Collapse` holds what folds away: mounted only while open, it grows in on an ease-out when opened and
 * shrinks away a little quicker when closed, then unmounts. Content that's open when the view first renders
 * just appears; only a fold or unfold someone made animates. `within` is the state of whatever it's in (the
 * sidebar folding to a strip): when that changes, what's inside is already in its new place, without a fold of
 * its own.
 */
export function Chevron({ open }: { open: boolean }) {
  return <i className={cx('ti ti-chevron-right chev', open && 'open')} aria-hidden="true" />;
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Collapse({ open, children, id, className, within }: { open: boolean; children: ReactNode; id?: string; className?: string; within?: unknown }) {
  const [shown, setShown] = useState(open);
  // 'enter' while it grows in, 'leave' while it shrinks away, null when settled
  const [phase, setPhase] = useState<'enter' | 'leave' | null>(null);
  const first = useRef(true);
  const around = useRef(within);
  useLayoutEffect(() => {
    const moved = around.current !== within;
    around.current = within;
    if (first.current) {
      first.current = false;
      return;
    }
    if (moved || reduced()) {
      setShown(open);
      setPhase(null);
    } else if (open) {
      setShown(true);
      setPhase('enter');
    } else {
      setPhase('leave');
    }
  }, [open, within]);
  // a fold that never finishes its transition (the panel was hidden meanwhile) still ends
  useLayoutEffect(() => {
    if (!phase) return;
    const t = setTimeout(() => settle(), 600);
    return () => clearTimeout(t);
  });
  const settle = () => {
    if (phase === 'leave') setShown(false);
    setPhase(null);
  };
  if (!shown) return null;
  return (
    <div
      id={id}
      className={cx('collapse', phase, className)}
      onTransitionEnd={(e) => e.target === e.currentTarget && e.propertyName === 'grid-template-rows' && settle()}
    >
      <div className="collapse-inner">{children}</div>
    </div>
  );
}
