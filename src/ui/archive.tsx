// Archiving in the app: the menu entries (page menu, row menus, palette), the toast that undoes one, the
// banner on an archived page and a view's "Show archived". What archiving hides and keeps is in shared/archive.ts.
import { useMemo } from 'react';
import type { Collection, Page, View } from '../../shared/types';
import { archivePages, archivedPagesIn, canArchive, mentionsArchived, revertArchive, unarchivePages, type ArchiveChange } from '../../shared/archive';
import { parseQuery } from '../../shared/query';
import { cx } from './util';
import { formatDate, iso } from '../../shared/dates';
import { app } from '../client/app';
import { useData, useObservable } from '../client/observable';
import type { MenuItem } from './Menu';
import type { Command } from '../plugins/host';
import { pageTitle } from './actions';

const named = (change: ArchiveChange) => {
  const n = change.before.length;
  return n === 1 ? `“${pageTitle(app.store.page(change.before[0].id))}”` : `${n} pages`;
};

/** Archive pages (with their sub-pages), saying so with an Undo that puts back exactly what this changed. */
export function archive(ids: string[]) {
  if (app.readOnly.get()) return;
  const change = archivePages(app.ws, ids);
  if (!change.before.length) return;
  app.toast({ title: `Archived ${named(change)}`, message: 'Out of the sidebar, jump-to and views. Links to it still work.', kind: 'success', ttl: 8000, action: { label: 'Undo', run: () => revertArchive(app.ws, change) } });
}

export function unarchive(ids: string[]) {
  if (app.readOnly.get()) return;
  const change = unarchivePages(app.ws, ids);
  if (!change.before.length) return;
  app.toast({ title: `Unarchived ${named(change)}`, kind: 'success', ttl: 6000, action: { label: 'Undo', run: () => revertArchive(app.ws, change) } });
}

/** Archive or Unarchive, for a page's menus (the page itself, a sidebar row, a table, list or board row) */
export function archiveMenuItems(p: Page): MenuItem[] {
  if (app.readOnly.get() || !canArchive(p)) return [];
  return p.archivedAt
    ? [{ id: 'unarchive', label: 'Unarchive', icon: 'ti-archive-off', run: () => unarchive([p.id]) }]
    : [{ id: 'archive', label: 'Archive', icon: 'ti-archive', run: () => archive([p.id]) }];
}

/** the palette's entry for the page that's open */
export function archiveCommand(pageId: string): Command[] {
  const p = app.store.page(pageId);
  if (app.readOnly.get() || !canArchive(p)) return [];
  return p.archivedAt
    ? [{ id: 'unarchive', label: 'Unarchive page', icon: 'ti-archive-off', owner: 'core', group: 'Page', run: () => unarchive([pageId]) }]
    : [{ id: 'archive', label: 'Archive page', icon: 'ti-archive', owner: 'core', group: 'Page', run: () => archive([pageId]) }];
}

/** above an archived page: what that means, and the way back */
export function ArchivedBanner({ page }: { page: Page }) {
  const readOnly = useObservable(app.readOnly);
  useObservable(app.sync);
  if (!page.archivedAt || page.deleted) return null;
  const who = page.archivedBy ? app.members().find((m) => m.id === page.archivedBy || page.archivedBy?.startsWith(`agent:${m.id}:`)) : undefined;
  const by = who ? ` by ${page.archivedBy?.startsWith('agent:') ? 'an agent for ' + who.name : who.name}` : '';
  return (
    <div className="archived-banner">
      <div className="archived-banner-in">
        <i aria-hidden="true" className="ti ti-archive" />
        <span className="archived-banner-text">
          Archived {formatDate(iso(new Date(page.archivedAt)), { relative: false, weekday: false })}
          {by}. Lists leave it out; links to it still work.
        </span>
        {!readOnly && (
          <button className="btn small" onClick={() => unarchive([page.id])}>
            Unarchive
          </button>
        )}
      </div>
    </div>
  );
}

/** View options: whether this view lists the collection's archived pages too. Stored on the view. */
export function ShowArchivedOption({ c, view }: { c: Collection; view: View }) {
  const readOnly = useObservable(app.readOnly);
  const n = useData(app.store, () => (c.kind === 'dynamic' ? null : archivedPagesIn(app.store, c.id).length), [c.id, c.kind]);
  if (n === 0 && !view.showArchived) return null;
  return (
    <section>
      <label className="vo-check">
        <input
          type="checkbox"
          checked={!!view.showArchived}
          disabled={readOnly}
          onChange={(e) => {
            if (readOnly) return;
            app.ws.updateView(c.id, view.id, { showArchived: e.target.checked || undefined });
          }}
        />{' '}
        Show archived pages
        {n ? <span className="muted"> ({n})</span> : null}
      </label>
    </section>
  );
}

const saysArchived = (q: string) => {
  try {
    return mentionsArchived(parseQuery(q));
  } catch {
    return false;
  }
};

/** Search's "Include archived": archived pages and their lines join the results. A query that names @archived
    already says what it wants, so the chip shows that and stands aside. */
export function IncludeArchivedChip({ q, on, onToggle }: { q: string; on: boolean; onToggle: (on: boolean) => void }) {
  const named = saysArchived(q);
  return (
    <button
      className={cx('chip-toggle', (on || named) && 'on')}
      aria-pressed={on || named}
      disabled={named}
      title={named ? 'The query says @archived, so it decides' : 'Archived pages and their lines are left out of searches unless you include them'}
      onClick={() => onToggle(!on)}
    >
      <i aria-hidden="true" className="ti ti-archive" /> Include archived
    </button>
  );
}

/** Under a search that found little on pages that aren't archived: how many more there are on ones that are.
    `total` is what the search found without them. Counted once per query, not on every edit: it's a hint. */
export function ArchivedMatches({ q, total, onInclude }: { q: string; total: number; onInclude: () => void }) {
  const all = useMemo(() => (q.trim() && !saysArchived(q) ? app.ws.query(q, { limit: 0, mode: 'search', includeArchived: true }).total : 0), [q]);
  const n = Math.max(0, all - total);
  if (!n) return null;
  return (
    <div className="archived-matches muted small">
      <i aria-hidden="true" className="ti ti-archive" /> {n.toLocaleString()} more on archived pages.{' '}
      <button className="btn ghost small" onClick={onInclude}>
        Include archived
      </button>
    </div>
  );
}
