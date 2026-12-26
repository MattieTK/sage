// Showing one line of an outline: unfold what it's folded under, scroll it into view, and flash it so the
// eye finds it. Used by the outline (jumping to a heading) and by "Open" after moving lines to a page.
import { app } from '../../client/app';
import { unfoldTo } from '../../../shared/structure';

function rowEl(key: string, blockId: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`.row[data-id="${CSS.escape(blockId)}"]`)) if (el.dataset.key === key) return el;
  return null;
}

/** The line itself, or when it's folded away and can't be unfolded (read-only), the folded line it's under. */
function shownLine(blockId: string, rootId: string | null): string {
  const anc = app.store.ancestors(blockId);
  const stop = rootId ? anc.findIndex((a) => a.id === rootId) : -1;
  const between = stop >= 0 ? anc.slice(stop + 1) : anc;
  return between.find((a) => a.collapsed)?.id ?? blockId;
}

/**
 * Bring `blockId` into view in the outline `key` (rendered now, or about to be after a navigation): its folded
 * ancestors are opened (one undo step, the same fold the arrow makes), then it's scrolled into view and flashes.
 */
export function revealLine(key: string, blockId: string, rootId: string | null = null) {
  if (!app.readOnly.get()) unfoldTo(app.ws, blockId, rootId);
  const id = shownLine(blockId, rootId);
  let tries = 0;
  const step = () => {
    const row = rowEl(key, id);
    if (!row) {
      // a page just opened renders on the next frame
      if (tries++ < 20) requestAnimationFrame(step);
      return;
    }
    const scroller = row.closest<HTMLElement>('.panel-scroll');
    if (scroller) {
      const s = scroller.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      // A task needs context on both sides, especially the heading or instructions above it.
      // Keep the start visible for very tall tasks. Headings still lead with the section below.
      const inset = app.store.block(id)?.type === 'task' ? Math.max(0, (s.height - r.height) / 2) : 24;
      scroller.scrollTop += r.top - s.top - inset;
    }
    row.classList.remove('flash');
    // restart the animation when the same line is revealed twice in a row
    void row.offsetWidth;
    row.classList.add('flash');
    row.addEventListener('animationend', () => row.classList.remove('flash'), { once: true });
  };
  requestAnimationFrame(step);
}
