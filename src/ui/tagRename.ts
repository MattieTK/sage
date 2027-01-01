// Renaming a tag from its menu: one dialog that says what the new name will do as you type it (how many lines
// it renames, or which tag it merges into), then one write and a toast to undo it.
import { app } from '../client/app';
import { renameTagInQuery, tagKey, tagNameProblem } from '../../shared/tags';
import type { TagRenameCount } from '../../shared/workspace';
import { promptDialog } from './Dialogs';

const n = (k: number, one: string, many = one + 's') => `${k.toLocaleString()} ${k === 1 ? one : many}`;

/** "14 lines and 2 properties on 9 pages" */
function where(c: TagRenameCount) {
  const what = [c.lines && n(c.lines, 'line'), c.properties && n(c.properties, 'property', 'properties')].filter(Boolean).join(' and ');
  return `${what || 'nothing'} on ${n(c.pages, 'page')}`;
}

export async function renameTag(from: string) {
  const usage = app.ws.tagUsage(from);
  // lines per tag as the sidebar counts them, to say what a name that's taken merges into
  const lines = new Map(app.store.allTags().map((t) => [t.tag, t.count]));
  const nested = usage.nested ? ` and ${n(usage.nested, 'tag')} under it` : '';
  const check = (raw: string) => {
    const v = raw.trim();
    return tagNameProblem(v) ?? (v === from ? 'That’s its name now.' : null);
  };
  const to = await promptDialog({
    title: `Rename #${from}`,
    label: 'New name',
    value: from,
    confirmLabel: 'Rename',
    validate: check,
    hint: (raw) => {
      const v = raw.trim();
      // the name as it is says what renaming it will reach; the same name is only refused when submitted
      const problem = tagNameProblem(v);
      if (problem) return problem;
      const into = tagKey(v) !== tagKey(from) ? lines.get(tagKey(v)) : undefined;
      if (into) return `Merges into #${v}, which is on ${n(into, 'line')}`;
      return `Renames #${from}${nested} in ${where(usage)}`;
    },
  });
  if (to === null) return;
  const name = to.trim();
  const merged = tagKey(name) !== tagKey(from) && lines.has(tagKey(name));
  const { result: done, change } = app.ws.record(() => app.ws.renameTag(from, name));
  followSearches(from, name);
  app.toast({
    title: merged ? `Merged #${from} into #${name}` : `Renamed #${from} to #${name}`,
    message: `Changed ${where(done)}.`,
    kind: 'success',
    ttl: 10000,
    action: app.undoOnly(change, () => followSearches(name, from)),
  });
}

/** an open search for the old tag asks for the new one, so it keeps showing the same lines */
function followSearches(from: string, to: string) {
  app.ui.set((u) => ({
    ...u,
    panels: u.panels.map((p) => {
      const q = p.route.kind === 'search' && p.route.q ? renameTagInQuery(p.route.q, from, to) : null;
      return q === null ? p : { ...p, route: { kind: 'search', q } };
    }),
  }));
}
