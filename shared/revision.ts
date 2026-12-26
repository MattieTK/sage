// A page's revision, which agents echo back so an edit made after they last read the page isn't
// overwritten. Its own module so the app can show it without loading the whole tool registry.
import type { Page } from './types';
import type { Workspace } from './workspace';
import { hash } from './hash';

// Hash the complete set of live block clocks, including membership and order. A page timestamp
// alone misses same-millisecond edits and delayed writes to individual lines.
export function pageRevision(ws: Workspace, page: Page) {
  const clocks = (key: string) => Object.entries(ws.store.clocks.get(key) ?? {}).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
  const ids = ws.store.blocksOfPage(page.id).map(b => b.id).sort();
  return hash(JSON.stringify([page.id, clocks('page:' + page.id), ids.map(id => [id, clocks('block:' + id)])]));
}
