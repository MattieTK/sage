import type { Block } from '../../../shared/types';
import { pairedHeadings } from '../../../shared/structure';
import { uid } from '../../../shared/hlc';
import { app } from '../../client/app';
import { focusBlock, outliners } from './commands';

// Only adjacent headings participate. An intervening paragraph, a move, or a
// deletion must never pull an unrelated branch into an existing pair.
function adjacent(key: string, lines: Block[]) {
  const outline = outliners.get(key);
  if (!outline?.canGroup || outline.rootId || app.readOnly.get() || !lines.length || lines.length > 2) return;
  if (lines.some(b => b.parentId || b.type !== 'heading')) return;
  const roots = app.store.childrenOf(outline.pageId, null);
  const i = roots.findIndex(b => b.id === lines[0].id);
  if (i < 0 || roots[i].type !== 'heading') return;
  if (lines.length === 2 && lines[1].id !== roots[i + 1]?.id) return;
  const start = lines.length === 1 && pairedHeadings(roots[i - 1], roots[i]) ? i - 1 : i;
  const left = roots[start], right = roots[start + 1];
  if (right?.type !== 'heading' || pairedHeadings(roots[start - 1], left) || pairedHeadings(right, roots[start + 2])) return;
  return { left, right, stacked: !pairedHeadings(left, right) };
}

export function columnAction(key: string, lines: Block[]) {
  const pair = adjacent(key, lines);
  if (!pair) return;
  const { left, right, stacked } = pair;
  return {
    id: 'outline-columns',
    label: stacked ? (lines.length === 1 ? 'Place beside next heading' : 'Show side by side') : 'Stack sections',
    icon: stacked ? 'ti-layout-columns' : 'ti-layout-rows',
    run: () => {
      const current = adjacent(key, lines);
      if (current?.left.id !== left.id || current.right.id !== right.id || current.stacked !== stacked) return;
      const columns = stacked ? { group: uid() } : null;
      app.ws.transact(() => {
        app.ws.updateBlock(left.id, { columns });
        app.ws.updateBlock(right.id, { columns });
      });
    },
  };
}

export function canStartColumns(key: string, b: Block) {
  const outline = outliners.get(key);
  return outline?.canGroup && outline.pageId === b.pageId && !outline.rootId && !b.parentId && b.type === 'text' && !app.readOnly.get();
}

// Reuse the current line and its children as the first section. Both headings
// stay ordinary outline blocks for Markdown, editing, navigation and undo.
export function startColumns(key: string, id: string) {
  const b = app.store.block(id);
  if (!b || !canStartColumns(key, b)) return;
  const columns = { group: uid() };
  const title = b.text || 'Notes';
  app.ws.transact(() => {
    app.ws.updateBlock(id, { type: 'heading', level: 3, text: title, columns });
    app.ws.createBlock({ pageId: b.pageId, after: id }, {
      type: 'heading', level: 3, text: 'Tasks', taskProgress: 'top', columns,
    });
  }, 'two columns');
  focusBlock(key, id, b.text ? -1 : 0, b.text ? undefined : title.length);
}
