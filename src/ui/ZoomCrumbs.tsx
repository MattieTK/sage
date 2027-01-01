// The path above a zoomed-in line: the page, then each line it's under. It stays on one line: when the
// crumbs don't fit the width they're given (a phone, a panel opened aside, a deep zoom), the middle ones fold
// into a "…" menu, keeping the page and the line just above. Widths are measured from the crumbs themselves,
// so it's the panel's width that decides, not how deep the zoom is.
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Block, Page } from '../../shared/types';
import { app } from '../client/app';
import { useData } from '../client/observable';
import { openMenu } from './Menu';
import { pageIcon, pageTitle } from './actions';
import { crumbLabel } from './outliner/tokens';
import { zoomTo } from './outliner/zoom';

interface Crumb {
  id: string;
  focus: string | null;
  icon: string;
  label: string;
}

/** Which crumbs show, given each one's width, the room, the gap and the "…" button's width: all of them if
    they fit; otherwise the first and the last, and as many of those just before the last as fit beside "…". */
export function fitCrumbs(widths: number[], room: number, gap: number, more: number): { shown: number[]; hidden: number[] } {
  const n = widths.length;
  const all = widths.reduce((a, w) => a + w, 0) + gap * Math.max(0, n - 1);
  if (n <= 2 || all <= room) return { shown: widths.map((_, i) => i), hidden: [] };
  let used = widths[0] + gap + more + gap + widths[n - 1];
  let from = n - 1;
  while (from - 1 > 0 && used + widths[from - 1] + gap <= room) {
    from--;
    used += widths[from] + gap;
  }
  const hidden = Array.from({ length: from - 1 }, (_, i) => i + 1);
  return { shown: [0, ...Array.from({ length: n - from }, (_, i) => from + i)], hidden };
}

export function ZoomCrumbs({ page, block }: { page: Page; block: Block }) {
  // a string, so the crumbs re-render only when the path or a label in it changes
  const path = useData(app.store, () => app.store.ancestors(block.id).map((a) => a.id + '\u0000' + crumbLabel(a.text, 40)).join('\u0001'), [block.id]);
  const title = pageTitle(page);
  const icon = pageIcon(page);
  const sig = `${icon}\u0002${title}\u0002${path}`;
  const crumbs = useMemo(() => {
    const out: Crumb[] = [{ id: page.id, focus: null, icon, label: title }];
    for (const a of path ? path.split('\u0001') : []) {
      const [id, label] = a.split('\u0000');
      out.push({ id, focus: id, icon: 'ti-chevron-right', label });
    }
    return out;
  }, [page.id, sig]);
  const box = useRef<HTMLDivElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [hidden, setHidden] = useState<number[]>([]);

  useLayoutEffect(() => {
    const el = box.current;
    const m = measure.current;
    if (!el || !m) return;
    const fit = () => {
      const kids = [...m.children] as HTMLElement[];
      const more = kids.pop()!;
      const gap = parseFloat(getComputedStyle(m).columnGap) || 0;
      const next = fitCrumbs(kids.map((k) => k.getBoundingClientRect().width), el.clientWidth, gap, more.getBoundingClientRect().width).hidden;
      setHidden((cur) => (cur.join() === next.join() ? cur : next));
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sig]);

  const go = (c: Crumb) => zoomTo(page.id, c.focus);
  // a press on a crumb leaves the line being edited open, so zooming out keeps it
  const keep = (e: React.MouseEvent) => app.ui.get().editing && e.preventDefault();
  const item = (c: Crumb, i: number): ReactNode => (
    <button key={c.id} type="button" className="zoom-crumb" title={i ? c.label : undefined} onMouseDown={keep} onClick={() => go(c)}>
      <i aria-hidden="true" className={'ti ' + c.icon} /> <span className="zoom-crumb-label">{c.label}</span>
    </button>
  );
  const hide = new Set(hidden);
  return (
    <nav className="zoom-crumbs" ref={box} aria-label="Zoomed into">
      {crumbs.map((c, i) => {
        if (hide.has(i)) {
          if (i !== hidden[0]) return null;
          return (
            <button
              key="more"
              type="button"
              className="zoom-crumb more"
              title={`${hidden.length} more`}
              aria-label={`${hidden.length} more levels`}
              aria-haspopup="menu"
              onMouseDown={keep}
              onClick={(e) =>
                openMenu(
                  e.currentTarget.getBoundingClientRect(),
                  hidden.map((j) => ({ id: crumbs[j].id, label: crumbs[j].label, icon: 'ti-corner-down-right', run: () => go(crumbs[j]) })),
                  { target: e.currentTarget },
                )
              }
            >
              <i aria-hidden="true" className="ti ti-chevron-right" /> <span className="zoom-crumb-label">…</span>
            </button>
          );
        }
        return item(c, i);
      })}
      {/* the same crumbs, unshrunk and out of sight, to measure */}
      <div className="zoom-crumbs-measure" ref={measure} aria-hidden>
        {crumbs.map((c) => (
          <span key={c.id} className="zoom-crumb">
            <i aria-hidden="true" className={'ti ' + c.icon} /> <span className="zoom-crumb-label">{c.label}</span>
          </span>
        ))}
        <span className="zoom-crumb more">
          <i aria-hidden="true" className="ti ti-chevron-right" /> <span className="zoom-crumb-label">…</span>
        </span>
      </div>
    </nav>
  );
}
