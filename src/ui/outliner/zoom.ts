// Zooming in and out of a line keeps your place. A page's outline is a different outliner instance for each
// zoom (its key names the line zoomed into), so the line being edited is a new editor after the zoom: the
// editing state moves to the new instance with the same caret, and zooming out puts the line you left where
// it was on screen rather than at the top of the page.
import { app } from '../../client/app';
import { activeEditor } from './active';

/** The key of a page's outline in a panel, zoomed into `focus` or not. */
export function outlinerKey(panelId: string, pageId: string, focus?: string | null): string {
  return `${panelId}:${pageId}:${focus ?? ''}`;
}

/** Where to put a line on screen once the panel shows its new route: `top` px below the scroller's top
    edge, or centred when it wasn't on screen. Read once by the panel (`takeZoomAnchor`). */
interface Anchor {
  panelId: string;
  key: string;
  blockId: string;
  top: number | null;
}
let pending: Anchor | null = null;

/** The line being edited as a press began that will take focus from it (a bullet, which must stay
    draggable): the click that follows zooms, and keeps that line, though the editor closed on the press. */
let held: { key: string; blockId: string; caret: number; at: number } | null = null;
export function holdEditing() {
  const ed = app.ui.get().editing;
  const a = activeEditor.get();
  held = ed && a && a.key === ed.key ? { key: ed.key, blockId: ed.blockId, caret: a.caret(), at: Date.now() } : null;
}

/** Whether `blockId` shows in the outline of `pageId` zoomed into `focus`: it's in that subtree and no line
    between them is folded. The zoomed-into line itself always shows. */
function shows(blockId: string, pageId: string, focus: string | null): 'yes' | 'no' | string {
  const b = app.store.block(blockId);
  if (!b || b.pageId !== pageId) return 'no';
  if (blockId === focus) return 'yes';
  const anc = app.store.ancestors(blockId);
  const stop = focus ? anc.findIndex((a) => a.id === focus) : -1;
  if (focus && stop < 0) return 'no';
  const between = focus ? anc.slice(stop + 1) : anc;
  // folded away: the outermost folded line above it is what shows
  const folded = between.find((a) => a.collapsed);
  return folded ? folded.id : 'yes';
}

/**
 * Zoom the active panel into `focus` (null: the whole page). The line being edited in that panel, if the new
 * view shows it, stays the line being edited, with the caret where it was (`caret`, when the caller read it
 * from the DOM; otherwise the editor's). Zooming out keeps the line you were on, or the line you were zoomed
 * into, at the same height on screen.
 */
export function zoomTo(pageId: string, focus: string | null, opts: { caret?: number } = {}) {
  const panel = app.activePanel;
  const route = panel.route;
  // the outline the panel shows now, if it's this page's (a journal day shows its page unzoomed)
  const day = route.kind === 'journal' ? app.store.journalPage(route.date ?? '', app.me.id) : undefined;
  const from = route.kind === 'page' && route.pageId === pageId ? (route.focus ?? null) : day?.id === pageId ? null : undefined;
  const oldKey = from !== undefined ? outlinerKey(panel.id, pageId, from) : null;
  const key = outlinerKey(panel.id, pageId, focus);
  const hold = held && Date.now() - held.at < 3000 ? held : null;
  held = null;
  const ed = app.ui.get().editing ?? (hold && { key: hold.key, blockId: hold.blockId, caret: hold.caret });
  const editing = ed && oldKey && ed.key === oldKey ? ed : null;
  const live = activeEditor.get()?.key === editing?.key ? activeEditor.get() : null;
  const caret = editing ? (opts.caret ?? (live ? live.caret() : editing.caret)) : undefined;

  // the line to keep in place: the one being edited, else the one we were zoomed into
  const keep = editing?.blockId ?? (from && from !== focus ? from : null);
  const seen = keep ? shows(keep, pageId, focus) : 'no';
  const target = seen === 'yes' ? keep : seen !== 'no' ? seen : null;
  if (target && keep && oldKey && from !== undefined) {
    const row = rowEl(oldKey, keep);
    const scroller = row?.closest<HTMLElement>('.panel-scroll');
    let top: number | null = null;
    if (scroller && row) {
      const s = scroller.getBoundingClientRect();
      const r = row.getBoundingClientRect();
      if (r.bottom > s.top && r.top < s.bottom) top = r.top - s.top;
    }
    // zooming in starts at the top of the line zoomed into, as it always has
    pending = focus === keep ? null : { panelId: panel.id, key, blockId: target, top };
  } else pending = null;

  app.openPage(pageId, { focus });
  if (editing && seen === 'yes') app.edit(key, editing.blockId, caret);
}

function rowEl(key: string, blockId: string): HTMLElement | null {
  for (const el of document.querySelectorAll<HTMLElement>(`.row[data-id="${CSS.escape(blockId)}"]`)) if (el.dataset.key === key) return el;
  return null;
}

/** For the panel, right after it has shown a new route: the line a zoom asked to keep in view, once. */
export function takeZoomAnchor(panelId: string): Anchor | null {
  const a = pending;
  if (!a || a.panelId !== panelId) return null;
  pending = null;
  return a;
}

/** Scroll `scroller` so the anchor's line is where it was (or centred). Returns false if it isn't rendered. */
export function applyZoomAnchor(scroller: HTMLElement, a: Anchor): boolean {
  const row = rowEl(a.key, a.blockId);
  if (!row) return false;
  const s = scroller.getBoundingClientRect();
  const r = row.getBoundingClientRect();
  const want = a.top ?? (s.height - r.height) / 2;
  scroller.scrollTop += r.top - s.top - want;
  return true;
}
