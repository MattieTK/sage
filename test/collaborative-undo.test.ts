import { expect, it } from 'vitest';
import { acceptSuggestion, addThread, threadsOnPage } from '../shared/comments';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';

function setup() {
  const store = new Store();
  const clock = new HLC('local');
  const ws = new Workspace(store, clock, { id: 'ada', name: 'Ada' }, () => {});
  const agent = new Workspace(store, clock, { id: 'agent:ada:review', name: 'Review' }, () => {});
  const pageId = ws.journal().id;
  const id = ws.createBlock({ pageId }, { text: 'Original' }).id;
  const other = (text: string) => store.applyOps([{ k: 'block', id, f: { text, updatedBy: 'bea' }, a: 'bea', t: clock.now() }], 'remote');
  return { ws, agent, other, id, pageId, store };
}

it('does not undo through a collaborator’s edit, even in one typing burst', () => {
  const { ws, id, other, store } = setup();
  ws.updateBlock(id, { text: 'Local' });
  other('Remote');
  ws.updateBlock(id, { text: 'Remote!' });
  ws.updateBlock(id, { text: 'Remote!!' });
  ws.undo();
  expect(store.block(id)?.text).toBe('Remote');
  expect(ws.undo()).toBe(false);
  expect(store.block(id)?.text).toBe('Remote');
  expect(ws.redo()).toBe(true);
  expect(store.block(id)?.text).toBe('Remote!!');
});

it('does not redo over an agent’s newer write, even if it restored the same words', () => {
  const { ws, id, agent, store } = setup();
  ws.updateBlock(id, { text: 'Edited' });
  ws.undo();
  agent.updateBlock(id, { text: 'Original' });
  expect(ws.redo()).toBe(false);
  expect(store.block(id)?.text).toBe('Original');
});

it('does not undo an accepted suggestion over newer text', () => {
  const { ws, id, other, agent, store } = setup();
  const c = addThread(agent, { blockId: id, text: 'Try this', suggest: 'Proposal' });
  expect(acceptSuggestion(ws, c.id)).toBe(true);
  other('Final');
  const version = store.version;
  expect(ws.undo()).toBe(false);
  expect(store.version).toBe(version);
  expect(store.block(id)?.text).toBe('Final');
});

it('keeps independent edits and still walks several undo and redo steps', () => {
  const { ws, id, agent, store } = setup();
  ws.updateBlock(id, { text: 'A' }, 'one');
  ws.updateBlock(id, { text: 'B' }, 'two');
  agent.updateBlock(id, { collapsed: true });
  ws.undo();
  ws.undo();
  expect(store.block(id)).toMatchObject({ text: 'Original', collapsed: true, updatedBy: agent.actor.id });
  ws.redo();
  ws.redo();
  expect(store.block(id)).toMatchObject({ text: 'B', collapsed: true });
});

it('keeps a new line that has acquired a comment or a child', () => {
  for (const comment of [true, false]) {
    const { ws, agent, id, store, pageId } = setup();
    if (comment) addThread(agent, { blockId: id, text: 'Please check' });
    else agent.createBlock({ pageId, parentId: id }, { text: 'New child' });
    expect(ws.undo()).toBe(false);
    expect(store.block(id)).toBeDefined();
    if (comment) expect(threadsOnPage(store, pageId)).toHaveLength(1);
    else expect(store.flatten(pageId)).toHaveLength(2);
  }
});

it('does not redo a deletion after another person edits the restored line', () => {
  const { ws, other, id, store } = setup();
  ws.deleteBlock(id);
  ws.undo();
  other('Keep this');
  expect(ws.redo()).toBe(false);
  expect(store.block(id)?.text).toBe('Keep this');
});

it('refuses a redo that would move a line under its new child', () => {
  const { ws, agent, id, pageId, store } = setup();
  const other = ws.createBlock({ pageId }).id;
  ws.moveBlock(id, { pageId, parentId: other });
  expect(ws.undo()).toBe(true);
  agent.moveBlock(other, { pageId, parentId: id });
  const version = store.version;
  expect(ws.redo()).toBe(false);
  expect(ws.replayConflict).toBe(true);
  expect(store.version).toBe(version);
});

it('refuses an entire toast undo after another person deletes its original parent', () => {
  const { ws, agent, id, pageId, store } = setup();
  const child = ws.createBlock({ pageId, parentId: id }).id;
  const { change } = ws.record(() => {
    ws.moveBlock(child, { pageId, parentId: null });
    ws.updateBlock(child, { text: 'Keep me' });
  });
  agent.deleteBlock(id);
  const version = store.version;
  expect(ws.revert(change!)).toBe(0);
  expect(store.version).toBe(version);
  expect(store.block(child)).toMatchObject({ parentId: null, text: 'Keep me' });
});

it.each(['delete', 'replace'])('deletes leaves first and restores a nested branch in one step (%s)', mode => {
  const { ws, id, pageId, store } = setup();
  const child = ws.createBlock({ pageId, parentId: id }).id;
  const leaf = ws.createBlock({ pageId, parentId: child }).id;
  if (mode === 'delete') ws.deleteBlock(id);
  else ws.replaceContent(pageId, '');
  const deletedAt = (blockId: string) => store.clocks.get('block:' + blockId)!.deleted;
  expect(deletedAt(leaf) < deletedAt(child) && deletedAt(child) < deletedAt(id)).toBe(true);
  expect(ws.undo()).toBe(true);
  expect(store.flatten(pageId).map(({ block }) => block.id)).toEqual([id, child, leaf]);
  expect(ws.redo()).toBe(true);
  expect(store.flatten(pageId)).toEqual([]);
});

it('does not apply a recorded toast to a different workspace with a matching line', () => {
  const { ws, id } = setup();
  const { change } = ws.record(() => ws.updateBlock(id, { text: 'After' }));
  const second = setup();
  second.ws.createBlock({ pageId: second.pageId }, { id, text: 'After' });
  expect(second.ws.revert(change!)).toBe(0);
  expect(second.store.block(id)?.text).toBe('After');
});

it('revives a setting when written again after undoing its creation', () => {
  const { ws, store } = setup();
  ws.setSetting('customCss', ':root { --accent: red; }');
  expect(store.setting('customCss')).toBe(':root { --accent: red; }');
  expect(ws.undo()).toBe(true);
  expect(store.setting('customCss')).toBeUndefined();
  ws.setSetting('customCss', ':root { --accent: blue; }');
  expect(store.setting('customCss')).toBe(':root { --accent: blue; }');
});
