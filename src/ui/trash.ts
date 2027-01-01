// Moving pages to the trash and back, from every menu, command and the Trash view. One definition, so each
// way of trashing asks the same question about sub-pages, and each says what it did with a way to undo it.
import { app } from '../client/app';
import { trashedTime } from '../../shared/store';
import type { Collection, ID, Page } from '../../shared/types';
import { chooseDialog } from './Dialogs';
import { pageTitle } from './actions';

const count = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const quoted = (p: Page | undefined) => `“${pageTitle(p)}”`;

/** who put something in the trash, as a person reads it */
export function trasherName(actor: string | undefined): string {
  if (!actor) return 'Someone';
  if (actor === app.me.id) return 'You';
  const m = app.members().find((x) => x.id === actor);
  if (m) return m.name;
  if (actor.startsWith('agent:')) return actor.split(':').pop() + ' (agent)';
  return 'Someone';
}

/** who trashed it: recorded since trashing wrote `trashedBy`; before, whoever changed it last */
export const trashedByOf = (e: { trashedBy?: string | null; updatedBy?: string }) => e.trashedBy ?? e.updatedBy;

export { trashedTime };

/**
 * Move pages to the trash. When they have sub-pages, ask once whether those go too (they do by default).
 * `leave` is the panel showing the page: it goes back from it, and Undo opens it there again.
 * Resolves to the ids trashed, or null when cancelled.
 */
export async function moveToTrash(ids: ID[], opts: { leave?: number } = {}): Promise<ID[] | null> {
  const ws = app.ws;
  const live = ids.filter((id) => app.store.page(id));
  if (!live.length) return null;
  const picked = new Set(live);
  const subs = new Set<ID>();
  for (const id of live) for (const k of ws.subPagesOf(id)) if (!picked.has(k.id)) subs.add(k.id);
  let withSubPages = false;
  if (subs.size) {
    const one = live.length === 1;
    const answer = await chooseDialog({
      title: `Also move ${one ? 'its' : 'their'} ${count(subs.size, 'sub-page')} to the trash?`,
      message: one
        ? `Restoring ${quoted(app.store.page(live[0]))} brings them back with it. If they stay, they move up to the top of the collection.`
        : 'Restoring a page brings its sub-pages back with it. If they stay, they move up to the top of the collection.',
      options: [
        { label: subs.size === 1 ? 'Move it too' : 'Move them too', value: 'all' },
        { label: one ? 'Only this page' : 'Only these pages', value: 'only' },
      ],
    });
    if (!answer) return null;
    withSubPages = answer === 'all';
  }
  const done: ID[] = [];
  // one undo step for all of it
  ws.transact(() => {
    for (const id of live) done.push(...ws.trashPage(id, { withSubPages }));
  });
  if (!done.length) return null;
  const left = opts.leave !== undefined ? leave(opts.leave, live[0]) : false;
  const extra = done.length - live.length;
  const title =
    live.length === 1
      ? `${quoted(app.store.pages.get(live[0]))}${extra ? ` and ${count(extra, 'sub-page')}` : ''} moved to the trash`
      : `${count(done.length, 'page')} moved to the trash`;
  app.toast({
    title,
    kind: 'success',
    ttl: 8000,
    action: {
      label: 'Undo',
      run: () => {
        ws.transact(() => {
          for (const id of done) ws.restorePage(id);
        });
        if (left) app.openPage(live[0], { panel: opts.leave });
      },
    },
  });
  return done;
}

/** go back from a page that was just trashed, if that panel is showing it; says whether it did */
function leave(panel: number, pageId: ID): boolean {
  const r = app.ui.get().panels[panel]?.route;
  if (r?.kind !== 'page' || r.pageId !== pageId) return false;
  app.back(panel);
  return true;
}

/**
 * Take pages out of the trash. Pages that were trashed with one of them come back too, after asking once.
 * Says when a live page has taken the title meanwhile, or when the page's collection is still in the trash.
 */
export async function restoreFromTrash(ids: ID[]): Promise<ID[] | null> {
  const ws = app.ws;
  const store = app.store;
  const pages = ids.map((id) => store.pages.get(id)).filter((p): p is Page => !!p?.deleted);
  if (!pages.length) return null;
  const picked = new Set(pages.map((p) => p.id));
  const along = new Set<ID>();
  for (const p of pages) for (const k of ws.trashedWith(p.id)) if (!picked.has(k.id)) along.add(k.id);
  let withSubPages = false;
  if (along.size) {
    const one = pages.length === 1;
    const answer = await chooseDialog({
      title: `Also restore the ${count(along.size, 'sub-page')} trashed with ${one ? 'it' : 'them'}?`,
      options: [
        { label: along.size === 1 ? 'Restore it too' : 'Restore them too', value: 'all' },
        { label: one ? 'Only this page' : 'Only these pages', value: 'only' },
      ],
    });
    if (!answer) return null;
    withSubPages = answer === 'all';
  }
  // what each page was, so Undo puts it back in the trash as it was (same time, same person, same parent)
  const before = new Map<ID, Partial<Page>>();
  // (one trashed before `trashedAt` was recorded gets the time it showed, which restoring moves otherwise)
  const keep = (p: Page) => before.set(p.id, { deleted: true, trashedAt: trashedTime(store, p), trashedBy: trashedByOf(p) ?? null, trashedWith: p.trashedWith ?? null });
  for (const p of pages) keep(p);
  if (withSubPages) for (const id of along) keep(store.pages.get(id)!);
  const done: ID[] = [];
  ws.transact(() => {
    for (const p of pages) done.push(...ws.restorePage(p.id, { withSubPages }));
  });
  if (!done.length) return null;
  const undo = {
    label: 'Undo',
    run: () =>
      ws.transact(() => {
        for (const id of done) ws.writeRaw('page', id, before.get(id) ?? { deleted: true });
      }),
  };

  const back = done.map((id) => store.pages.get(id)!);
  const extra = done.length - pages.length;
  const restored =
    pages.length === 1 && done.includes(pages[0].id)
      ? `${quoted(store.pages.get(pages[0].id))}${extra ? ` and ${count(extra, 'sub-page')}` : ''} restored`
      : `${count(done.length, 'page')} restored`;
  // a live page that has the title now: restoring makes two of them, so say which and offer to open it
  const taken = back.filter((p) => !p.journalDate && p.title.trim() && store.pagesByTitle(p.title).some((o) => o.id !== p.id));
  // in a collection that's still in the trash, the page stays out of reach
  const shut = new Map<ID, Collection>();
  for (const p of back) {
    const c = store.collections.get(p.collectionId);
    if (c?.deleted) shut.set(c.id, c);
  }
  if (shut.size) {
    const c = [...shut.values()][0];
    app.toast({
      title: restored,
      message: `${done.length === 1 ? 'It’s' : shut.size === 1 && back.every((p) => p.collectionId === c.id) ? 'They’re' : 'Some are'} in “${c.name}”, which is still in the trash.`,
      kind: 'info',
      ttl: 10000,
      action: { label: `Restore “${c.name}”`, run: () => restoreCollection(c.id) },
    });
  } else if (taken.length) {
    const p = taken[0];
    const other = store.pagesByTitle(p.title).find((o) => o.id !== p.id)!;
    app.toast({
      title: restored,
      message:
        taken.length === 1
          ? `Another page is already called ${quoted(p)}. Links to that title open the older of the two.`
          : `${count(taken.length, 'of them shares', 'of them share')} a title with a page that wasn’t in the trash, such as ${quoted(p)}.`,
      kind: 'info',
      ttl: 12000,
      action: { label: 'Open the other', run: () => app.openPage(other.id) },
    });
  } else
    app.toast({
      title: restored,
      kind: 'success',
      ttl: 6000,
      action: done.length === 1 ? { label: 'Open', run: () => app.openPage(done[0]) } : undo,
    });
  return done;
}

/** Move a collection to the trash, with its pages, and say so with Undo */
export function trashCollection(id: ID) {
  const c = app.store.collection(id);
  if (!c) return;
  app.ws.trashCollection(id);
  const n = app.store.pagesIn(id).length;
  app.toast({ title: `“${c.name}” moved to the trash${n ? ` with ${count(n, 'page')}` : ''}`, kind: 'success', ttl: 8000, action: { label: 'Undo', run: () => app.ws.restoreCollection(id) } });
}

/** Take a collection out of the trash: its pages that weren't trashed on their own come back with it */
export function restoreCollection(id: ID) {
  const c = app.store.collections.get(id);
  if (!c?.deleted) return;
  app.ws.restoreCollection(id);
  const n = app.store.pagesIn(id).length;
  app.toast({ title: `“${c.name}” restored${n ? ` with ${count(n, 'page')}` : ''}`, kind: 'success', ttl: 6000, action: { label: 'Open', run: () => app.navigate({ kind: 'collection', collectionId: id }) } });
}
