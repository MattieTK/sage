import { readMap } from '../../shared/comments';
import type { Block } from '../../shared/types';
import type { AgentSelection } from '../ai/draft';
import { app } from '../client/app';
import { isPrivateOutline } from '../client/private-outline';
import { pageTitle } from './actions';
import { pickedWords } from './comments/state';
import { rowsOf } from './outliner/commands';

function source(pageId: string) {
  return { pageId, title: pageTitle(app.store.page(pageId)) };
}

export function selectedWords(picked: NonNullable<ReturnType<typeof pickedWords>>): AgentSelection {
  const block = app.store.block(picked.blockId)!;
  return { ...source(block.pageId), quoteAt: picked.at, lines: [{ blockId: block.id, text: picked.quote, depth: 0 }] };
}

// Only the shared workspace's outlines: a Personal Agent's private instructions never go to the shared chat
const shared = (key: string) => !isPrivateOutline(key) && app.editorWorkspace(key) === app.ws;

// Structural menu commands take roots and implicitly move their subtrees. Here even a selected
// parent confers no permission to read its children. Intersect with the outline's visible rows.
export function selectedLines(key: string, clicked?: Block): AgentSelection | undefined {
  if (!shared(key)) return;
  const sel = app.ui.get().selection;
  const useSelection = sel?.key === key && (!clicked || sel.ids.includes(clicked.id));
  const ids = new Set(useSelection ? sel.ids : clicked ? [clicked.id] : []);
  const rows = rowsOf(key).filter(r => ids.delete(r.block.id));
  const first = rows[0]?.block;
  if (!first || rows.some(r => r.block.pageId !== first.pageId)) return;
  const lines = rows.map(({ block, depth }) => {
    const raw = block.text ?? '';
    const map = readMap(raw);
    // Never expand a query or embed, or include a link target, file URL or artifact source.
    const text = block.type === 'code' ? raw : map.opaque || block.type === 'divider' ? '' : map.read;
    return { blockId: block.id, text, depth };
  }).filter(line => line.text.trim());
  if (!lines.length) return;
  const base = lines.reduce((min, line) => Math.min(min, line.depth), lines[0].depth);
  return { ...source(first.pageId), lines: lines.map(line => ({ ...line, depth: line.depth - base })) };
}

export function stageSelection(selection: AgentSelection) {
  app.agentDraft.update({ selection });
  window.getSelection()?.removeAllRanges();
  app.ui.update({ aiOpen: true, selection: null, editing: null });
}

export function askAboutSelection(toggle = false) {
  const { selection, aiOpen } = app.ui.get();
  const words = pickedWords();
  const context = selection ? selectedLines(selection.key) : words && shared(words.key) ? selectedWords(words) : undefined;
  if (context) stageSelection(context);
  else if (selection) app.toast({ title: 'Select text or lines from one page' });
  else app.ui.update({ aiOpen: !toggle || !aiOpen });
}
