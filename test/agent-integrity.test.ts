import { expect, it } from 'vitest';
import { addThread, suggestedText, threadOf, threadsOnPage } from '../shared/comments';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { runTool } from '../shared/tools';
import { Workspace } from '../shared/workspace';

function setup() {
  const store = new Store();
  const clock = new HLC('client');
  const ws = new Workspace(store, clock, { id: 'ada', name: 'Ada' }, () => {});
  const agent = new Workspace(store, clock, { id: 'agent:ada:review', name: 'Review' }, () => {});
  const page = ws.createPage({ title: 'Review', collectionId: ws.createCollection({ name: 'Notes' }).id }).id;
  const read = () => runTool(agent, 'get_page', { page }) as Promise<{ markdown: string; revision: string }>;
  const replace = (markdown: string, revision?: string) => runTool(agent, 'replace_page_content', { page, markdown, revision });
  return { store, ws, agent, page, read, replace };
}

it('rejects stale page replacements before any write, even when a collaborator only inserted a line', async () => {
  const { store, ws, page, read, replace } = setup();
  ws.insertMarkdown(page, '- Original');
  const { markdown, revision } = await read();
  ws.insertMarkdown(page, '- Added while reviewing');
  const version = store.version;
  await expect(replace(markdown, revision)).rejects.toThrow(/get_page/);
  await expect(replace(markdown)).rejects.toThrow(/get_page/);
  expect(store.version).toBe(version);
});

it('an agent editing a neighbour keeps the identities, comments and whole-line suggestions on unchanged lines', async () => {
  const { store, ws, page, read, replace } = setup();
  ws.updatePage(page, { docMode: true });
  const lines = [
    ws.createBlock({ pageId: page }, { type: 'heading', level: 2, text: 'Heading' }),
    ws.createBlock({ pageId: page }, { text: 'First\nSecond' }),
    ws.createBlock({ pageId: page }, { text: '' }),
    ws.createBlock({ pageId: page }, { type: 'callout', lang: 'tip', text: 'Read me' }),
    ws.createBlock({ pageId: page }, { type: 'file', text: 'Notes', url: '/files/notes.txt' }),
    ws.createBlock({ pageId: page }, { type: 'numbered', text: 'One' }),
  ];
  ws.createBlock({ pageId: page, parentId: lines[3].id }, { text: 'Child' });
  const edited = ws.createBlock({ pageId: page }, { text: 'Change me' });
  const threads = lines.map(b => addThread(ws, { blockId: b.id, text: 'Consider', suggest: 'Suggestion' }));
  const { markdown, revision } = await read();
  await replace(markdown.replace('Change me', 'Edited'), revision);
  expect(store.block(edited.id)?.text).toBe('Edited');
  expect(store.childrenOf(page, null).slice(0, -1)).toEqual(lines);
  expect(store.childrenOf(page, lines[3].id)[0].text).toBe('Child');
  expect(threadsOnPage(store, page)).toHaveLength(lines.length);
  for (const c of threads) expect(suggestedText(threadOf(store, c.id)!)).toBe('Suggestion');
  const latest = await read();
  const version = store.version;
  await replace(latest.markdown, latest.revision);
  expect(store.version).toBe(version);
});

it('rejects duplicate and foreign block ids without touching either page', async () => {
  const { store, ws, page, read, replace } = setup();
  const [b] = ws.insertMarkdown(page, '- Original');
  const [other] = ws.insertMarkdown(ws.journal().id, '- Other');
  const { revision } = await read();
  const version = store.version;
  for (const id of [b.id, other.id]) {
    await expect(replace(`- Edited ^${b.id}\n  - Nested ^${id}`, revision)).rejects.toThrow(/block id/i);
    expect(store.version).toBe(version);
  }
});

it('refuses stale insertion and move destinations across pages', async () => {
  const { store, ws, agent, page } = setup();
  const [b] = ws.insertMarkdown(page, '- Target');
  const [other] = ws.insertMarkdown(ws.journal().id, '- Other');
  const version = store.version;
  for (const tool of ['insert_markdown', 'create_artifact', 'move_block']) {
    for (const where of ['parentBlock', 'afterBlock']) {
      await expect(runTool(agent, tool, { page, block: b.id, markdown: '- Hi', title: 'Hi', html: 'Hi', [where]: other.id })).rejects.toThrow(/page/);
      expect(store.version).toBe(version);
    }
  }
});

it('rejects an unterminated fence that would absorb an existing commented line', async () => {
  const { store, ws, page, read, replace } = setup();
  const [b] = ws.insertMarkdown(page, '- Original');
  addThread(ws, { blockId: b.id, text: 'Keep' });
  const { markdown, revision } = await read();
  const version = store.version;
  await expect(replace('- ```js\n' + markdown, revision)).rejects.toThrow(/block id/i);
  expect(store.version).toBe(version);
});

it('returns usable revisions for a mirror push and protects the metadata follow-up too', async () => {
  const { ws, agent, page, read, replace } = setup();
  const { revision } = await read();
  const saved = await replace('- Fresh', revision) as { revision: string };
  expect(saved.revision).toBe((await read()).revision);
  ws.updatePage(page, { title: 'Newer title' });
  await expect(runTool(agent, 'update_page', { page, title: 'Old', revision: saved.revision })).rejects.toThrow(/stale/i);
  expect(ws.store.page(page)?.title).toBe('Newer title');
});
