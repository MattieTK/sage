import { expect, it } from 'vitest';
import { acceptSuggestion, addThread, reviewSuggestion, setResolved, suggestedText, threadOf } from '../shared/comments';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { runTool } from '../shared/tools';
import { Workspace } from '../shared/workspace';
import { wordDiff } from '../src/ui/comments/wordDiff';

function setup(text = 'We saw three terns.') {
  const store = new Store();
  const ws = new Workspace(store, new HLC('a'), { id: 'u1', name: 'Ada' }, () => {});
  const blockId = ws.createBlock({ pageId: ws.journal().id }, { text }).id;
  const propose = (suggest: string, quote?: string) => addThread(ws, { blockId, text: 'Check count', suggest, quote });
  return { store, ws, blockId, propose };
}

it('refuses an agent’s whole-line replacement if a newer edit lands after review, without resolving or touching the page', async () => {
  const { store, ws, blockId } = setup();
  const suggest = 'We saw five terns.';
  const { thread } = await runTool(ws, 'add_comment', { block: blockId, text: 'Count again', suggestion: suggest }) as { thread: string };
  const t = threadOf(store, thread)!;
  expect(suggestedText(t)).toBe(suggest);
  expect(t.start.suggestTextClock).toBe(store.state('block', blockId)!.c.text);
  expect(JSON.stringify(store.state('comment', thread))).not.toContain('three terns');
  ws.updateBlock(blockId, { text: 'We saw three terns. One had a blue ring.' });
  const version = store.version;
  expect(acceptSuggestion(ws, thread, { before: t.block!.text, suggest })).toBe(false);
  expect(store.version).toBe(version);
  expect(reviewSuggestion(threadOf(store, thread)!)).toEqual({ before: 'We saw three terns. One had a blue ring.', next: null, problem: 'changed' });
});

it('round-trips a suggestion through replica state, ignores unrelated changes and preserves undo', () => {
  const { store, blockId, propose } = setup();
  const c = propose('');
  const replica = new Store();
  const ws = new Workspace(replica, new HLC('b'), { id: 'u2', name: 'Bea' }, () => {});
  replica.mergeStates(JSON.parse(JSON.stringify(store.allStates())));
  ws.updateBlock(blockId, { collapsed: true });
  expect(acceptSuggestion(ws, c.id)).toBe(true);
  expect(replica.block(blockId)?.text).toBe('');
  expect(threadOf(replica, c.id)?.open).toBe(false);
  ws.undo();
  expect(replica.block(blockId)?.text).toBe('We saw three terns.');
  expect(acceptSuggestion(ws, c.id)).toBe(false);
});

it('keeps legacy whole-line suggestions for manual review only, with no backfill', () => {
  const { store, ws, blockId } = setup();
  ws.writeRaw('comment', 'old', { blockId, threadId: null, pageId: store.block(blockId)!.pageId, text: 'Count again', suggest: 'Five.' });
  const version = store.version;
  expect(reviewSuggestion(threadOf(store, 'old')!)?.problem).toBe('legacy');
  expect(acceptSuggestion(ws, 'old')).toBe(false);
  expect(store.version).toBe(version);
});

it('applies quoted edits to the latest surrounding text and previews the exact markdown replaced', () => {
  const { store, ws, blockId, propose } = setup('We saw **three terns** today.');
  const c = propose('five terns yesterday', 'three terns today');
  expect(c).not.toHaveProperty('suggestTextClock');
  const before = reviewSuggestion(threadOf(store, c.id)!)!.before;
  expect(before).toBe('**three terns** today');
  ws.updateBlock(blockId, { text: 'At dawn we saw **three terns** today. One had a blue ring.' });
  expect(acceptSuggestion(ws, c.id, { before, suggest: c.suggest! })).toBe(true);
  expect(store.block(blockId)?.text).toBe('At dawn we saw five terns yesterday. One had a blue ring.');
});

it('refuses ambiguous or detached quotes, edits to the reviewed source, and resolved threads', () => {
  const { store, ws, blockId, propose } = setup();
  const c = propose('five', 'three');
  ws.updateBlock(blockId, { text: 'three terns and three ducks' });
  expect(reviewSuggestion(threadOf(store, c.id)!)?.problem).toBe('ambiguous');
  expect(acceptSuggestion(ws, c.id)).toBe(false);
  ws.updateBlock(blockId, { text: 'four terns' });
  expect(reviewSuggestion(threadOf(store, c.id)!)?.problem).toBe('detached');
  ws.updateBlock(blockId, { text: '[three](https://example.test) terns' });
  expect(acceptSuggestion(ws, c.id, { before: 'three', suggest: 'five' })).toBe(false);
  setResolved(ws, c.id, true);
  expect(acceptSuggestion(ws, c.id)).toBe(false);
});

it('removes paired marks along with their contents', () => {
  const { store, ws, blockId, propose } = setup('Birds **today**');
  const c = propose('', 'today');
  expect(acceptSuggestion(ws, c.id)).toBe(true);
  expect(store.block(blockId)?.text).toBe('Birds ');
});

it('keeps exact sides through punctuation, Unicode and formatting changes, insertions and deletions', () => {
  for (const [before, after] of [
    ['**Café**, today?', '**Café** today!'],
    ['Terns', 'Arctic terns 🐦'],
    ['Not yet', ''],
    ['', 'First line'],
    ['One  two', 'One two'],
    ['x'.repeat(33000), 'short'],
  ]) {
    const parts = wordDiff(before, after);
    expect(parts.filter(p => !p.added).map(p => p.text).join('')).toBe(before);
    expect(parts.filter(p => !p.removed).map(p => p.text).join('')).toBe(after);
  }
  expect(wordDiff('Three terns.', 'Five terns.').map(p => p.text)).toEqual(['Three', 'Five', ' terns.']);
});

it('only shortens unchanged context, preserving the spaces next to each edit', () => {
  const context = 'At dawn on the west bank '.repeat(12);
  const parts = wordDiff(context + 'three terns.', context + 'five terns.');
  expect(parts[0].text).toBe(context);
  expect(parts[0].excerpt).toMatch(/^… .*bank $/);
  expect(parts.filter(p => p.removed || p.added).map(p => p.text)).toEqual(['three', 'five']);
});
