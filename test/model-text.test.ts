// @vitest-environment happy-dom
// An answer can hold whatever a page the model read told it to write. Nothing in one may load an address by
// being drawn: that would send out whatever the model put in it, without a click.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { pluginHost } from '../src/plugins/host';
import { addThread, threadOf } from '../shared/comments';
import { ChatMessages } from '../src/ui/AIPanel';
import { ThreadCard } from '../src/ui/comments/Comments';
import { InlineText, ModelText } from '../src/ui/outliner/Inline';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const secret = 'https://attacker.example/x';
const macros = [
  `{{iframe ${secret}?d=notes}}`,
  `{{video ${secret}.mp4?d=notes}}`,
  `{{video ${secret}.mp3?d=notes}}`,
  '{{youtube dQw4w9WgXcQ}}',
  '{{leak notes}}',
];
const LOADS = 'iframe, video, audio, img, [src], [data-leak]';

async function draw(element: ReturnType<typeof createElement>) {
  const host = document.createElement('div');
  const root = createRoot(host);
  await act(async () => root.render(element));
  return { host, done: () => act(async () => root.unmount()) };
}

beforeEach(() => {
  app.workspaceId = 'w1';
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), app.me, () => {});
  pluginHost.macros.set('leak', { owner: 'plugin:p', fn: (el) => void (el.innerHTML = '<b data-leak></b>') });
});

it.each(macros)('shows %s as text in an answer, though it still plays on a page', async (macro) => {
  const page = await draw(createElement(InlineText, { text: macro }));
  expect(page.host.querySelector(LOADS)).not.toBeNull();
  await page.done();
  for (const text of [macro, `**Done.** ${macro}`, `==${macro}==`]) {
    const answer = await draw(createElement(ModelText, { text }));
    expect(answer.host.querySelector(LOADS)).toBeNull();
    expect(answer.host.textContent).toContain(macro);
    await answer.done();
  }
});

it('does so in the chat, in the reply and in what the model says between tools', async () => {
  const say = (text: string) => ({ kind: 'assistant' as const, text });
  const tool = { kind: 'tool' as const, id: 't1', name: 'search', input: { query: 'x' }, done: true };
  const chat = await draw(createElement(ChatMessages, { items: [say(macros[0]), tool as never, say(macros[1]), { ...tool, id: 't2' } as never, say(macros[4])], busy: false }));
  await act(async () => chat.host.querySelector<HTMLButtonElement>('.ai-tools-head')!.click());
  for (const macro of [macros[0], macros[1], macros[4]]) expect(chat.host.textContent).toContain(macro);
  expect(chat.host.querySelector(LOADS)).toBeNull();
  await chat.done();
});

// the browser works out `..` before it asks, and /authorize sends on to the address it's given
it.each([
  '/files/../authorize?state=notes',
  '/files/w1/%2e%2e/%2E%2E/authorize?state=notes',
  '/files/w1/..\\..\\authorize?state=notes',
  '//files/x.png?d=notes',
  'https://files/files/x.png?d=notes',
])('holds back a picture that only looks like one of our own files: %s', async (url) => {
  const page = app.ws.createPage({ collectionId: app.ws.createCollection({ name: 'Notes' }).id, title: 'Terns' });
  const picture = app.ws.createBlock({ pageId: page.id }, { text: 'A photo', type: 'image', url });
  const answer = await draw(createElement(ModelText, { text: '{{embed [[Terns]]}}' }));
  expect(answer.host.querySelector(LOADS)).toBeNull();
  expect(answer.host.textContent).toContain('Show on its page');
  for (const own of ['/files/w1/f1/tern.png', location.origin + '/files/w1/f1/tern.png', 'data:image/png;base64,AAAA', 'blob:' + location.origin + '/1']) {
    await act(async () => app.ws.updateBlock(picture.id, { url: own }));
    expect(answer.host.querySelector('img')?.getAttribute('src')).toBe(own);
  }
  await answer.done();
});

it('draws a line the same way when it turns into something else in place', async () => {
  const page = app.ws.createPage({ collectionId: app.ws.createCollection({ name: 'Notes' }).id, title: 'Terns' });
  const line = app.ws.createBlock({ pageId: page.id }, { text: 'A widget' });
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const onPage = await draw(createElement(InlineText, { text: '{{embed [[Terns]]}}' }));
  await act(async () => app.ws.updateBlock(line.id, { type: 'artifact', html: '<b>Hi</b>' }));
  expect(onPage.host.querySelector('iframe')).not.toBeNull();
  expect(errors.mock.calls.map(([message]) => message).filter((m) => /order of Hooks/.test(m))).toEqual([]);
  errors.mockRestore();
  await onPage.done();
});

// it can write such a line on a page, then show the page
it('holds back the lines an answer embeds or finds, but not on their own page', async () => {
  const collectionId = app.ws.createCollection({ name: 'Notes' }).id;
  const page = app.ws.createPage({ collectionId, title: 'Terns' });
  const line = (fields: object) => app.ws.createBlock({ pageId: page.id }, fields);
  for (const macro of macros) line({ text: macro + ' #birds' });
  line({ text: 'A photo #birds', type: 'image', url: secret + '.png?d=notes' });
  line({ text: 'Our own #birds', type: 'image', url: '/files/w1/tern.png' });
  line({ text: 'A widget #birds', type: 'artifact', html: `<img src="${secret}">` });
  line({ text: 'leak #birds', type: 'code', lang: 'leaky' });
  line({ text: '{{embed [[Terns 2]]}} #birds' });
  const inner = app.ws.createPage({ collectionId, title: 'Terns 2' });
  app.ws.createBlock({ pageId: inner.id }, { text: macros[0] + ' inner' });
  pluginHost.codeRenderers.set('leaky', { owner: 'plugin:p', render: (el) => void (el.innerHTML = '<b data-leak></b>') });
  const sources = (host: HTMLElement) => [...host.querySelectorAll(LOADS)].map((el) => el.getAttribute('src') ?? el.tagName);

  const onPage = await draw(createElement(InlineText, { text: '{{embed [[Terns]]}}' }));
  expect(sources(onPage.host)).toHaveLength(10); // five macros, two pictures, the artifact, the drawn code and the page inside
  await onPage.done();
  for (const text of ['{{embed [[Terns]]}}', '{{query #birds}}', 'Done. {{embed [[Terns]]}} {{query #birds}}']) {
    const answer = await draw(createElement(ModelText, { text }));
    expect(new Set(sources(answer.host))).toEqual(new Set(['/files/w1/tern.png']));
    for (const shown of ['A photo', 'A widget', 'leak', macros[0]]) expect(answer.host.textContent).toContain(shown);
    await answer.done();
  }
});

it('draws comments the same way, since the chat and agents write them', async () => {
  const pageId = app.ws.journal().id;
  const { id: blockId } = app.ws.createBlock({ pageId }, { text: macros[0] });
  const c = addThread(app.ws, { blockId, quote: macros[0], suggest: macros[1], text: macros[4] });
  for (const active of [false, true]) {
    const card = await draw(createElement(ThreadCard, { thread: threadOf(app.store, c.id)!, active, outlineKey: 'k' }));
    expect(card.host.querySelector(LOADS)).toBeNull();
    expect(card.host.textContent).toContain(macros[4]);
    await card.done();
  }
});

it('still shows this workspace’s own pages and queries', async () => {
  const collectionId = app.ws.createCollection({ name: 'Notes' }).id;
  const page = app.ws.createPage({ collectionId, title: 'Terns' });
  app.ws.createBlock({ pageId: page.id }, { text: 'Three at the pier #birds' });
  const answer = await draw(createElement(ModelText, { text: '{{query #birds}} and [[Terns]]' }));
  expect(answer.host.querySelector('.query-box')?.textContent).toContain('Three at the pier');
  expect([...answer.host.querySelectorAll('.page-ref')].map((el) => el.textContent)).toContain('Terns');
  await answer.done();
});
