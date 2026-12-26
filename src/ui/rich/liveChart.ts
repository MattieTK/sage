import type { Workspace } from '../../../shared/workspace';
import type { ChartSpec } from '../../../shared/rich';
import { displayValues } from '../../../shared/pagesearch';

export interface Contribution {
  title: string;
  fields: { label: string; value: string }[];
}
export interface Data {
  groups?: Map<string, Contribution[]>;
  labels: string[];
  series: { name: string | null; values: (number | null)[] }[];
  error: string | null;
}

/** counts (or sums) of the pages a query finds, by a property: the live form of a chart */
export function liveData(ws: Workspace, live: NonNullable<ChartSpec['live']>, pageId: string | null, interactive: boolean): Data {
  const res = ws.query(live.query, { limit: 2000, vars: pageId ? { currentpage: pageId } : undefined });
  if (res.error) return { labels: [], series: [], error: res.error };
  const members = ws.members;
  // Only the presenting stage needs the audience fields. Never copy whole pages into a deck.
  const groups = interactive && live.details?.length ? new Map<string, Contribution[]>() : undefined;
  const totals = new Map<string, number>();
  let order: string[] | null = null;
  for (const p of res.pages) {
    const c = ws.store.collection(p.collectionId);
    const amount = live.sum ? Number(p.props?.[(c && ws.resolveField(c, live.sum))?.id ?? live.sum]) : 1;
    if (live.sum && !Number.isFinite(amount)) continue;
    const f = c && live.by ? ws.resolveField(c, live.by) : undefined;
    // a property's options come in the order they were given (a board's columns), not by size
    if (f?.type === 'choice' && !order) order = (f.choices ?? []).map((x) => x.label);
    const keys = !live.by ? [c?.name ?? 'Pages'] : f ? displayValues(f, p.props?.[f.id], ws.store, members) : [];
    const fields: Contribution['fields'] = [];
    if (groups && c) {
      const seen = new Set<string>();
      for (const name of [live.sum, ...live.details!]) {
        if (!name) continue;
        const field = ws.resolveField(c, name);
        if (!field || seen.has(field.id) || field.type === 'file') continue;
        seen.add(field.id);
        const value = displayValues(field, p.props?.[field.id], ws.store, members).join(', ');
        if (value) fields.push({ label: field.label, value });
      }
    }
    for (const k of keys.length ? keys : [`No ${live.by ?? 'value'}`]) {
      totals.set(k, (totals.get(k) ?? 0) + amount);
      if (groups) {
        const items = groups.get(k) ?? [];
        items.push({ title: ws.pageTitle(p) || 'Untitled', fields });
        groups.set(k, items);
      }
    }
  }
  // lines a query finds have no properties: they're counted by the page they're on
  if (!res.pages.length)
    for (const b of res.blocks) {
      const page = ws.store.page(b.pageId);
      const k = page ? ws.pageTitle(page) : 'Lines';
      totals.set(k, (totals.get(k) ?? 0) + 1);
    }
  const labels = order ? [...order.filter((k) => totals.has(k)), ...[...totals.keys()].filter((k) => !order!.includes(k))] : [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)!);
  if (!labels.length) return { labels: [], series: [], error: 'Nothing matches this query yet.' };
  return { groups, labels: labels.slice(0, 24), series: [{ name: null, values: labels.slice(0, 24).map((k) => totals.get(k)!) }], error: null };
}
