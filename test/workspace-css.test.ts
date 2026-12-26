// @vitest-environment happy-dom
// Another member's CSS can restyle the whole app, the buttons that approve code included, so it's only drawn
// once this person has approved it. These draw the settings a person approves it from.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { HotkeysProvider } from '@tanstack/react-hotkeys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { WORKSPACE_CSS, codeHash, pluginHost, workspaceCss } from '../src/plugins/host';
import { PluginsTab } from '../src/ui/PluginsTab';
import { SettingsView } from '../src/ui/Settings';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { __SAGE_HOME__?: boolean }).__SAGE_HOME__ = false; // (the build sets it)
const { Shell } = await import('../src/ui/Shell');

const theirs = '.btn { position: fixed; inset: 0; opacity: 0; }';
let host: HTMLElement;
let root: ReturnType<typeof createRoot>;
const button = (name: string) => [...host.querySelectorAll('button')].find((b) => b.textContent!.trim() === name);
const drawn = () => pluginHost.mayStyle(workspaceCss());
const show = (element: ReturnType<typeof createElement>) => act(async () => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, element)));

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  app.workspaceId = 'w1';
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), app.me, () => {});
  pluginHost.start();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  pluginHost.stop();
});

it('shows CSS someone else saved in Settings → Plugins, and uses it once approved', async () => {
  new Workspace(app.store, new HLC('other'), { id: 'u2', name: 'Grace' }, () => {}).setSetting('customCss', theirs);
  pluginHost.sync();
  await show(createElement(PluginsTab));
  expect(host.textContent).toContain('Needs your review');
  expect(host.querySelector('pre.snippet:not(.plug-docs)')?.textContent).toBe(theirs);
  expect(drawn()).toBe(false);
  await act(async () => button('Use on this device')!.click());
  expect(drawn()).toBe(true);
  expect(button('Use on this device')).toBeUndefined();
});

const box = () => host.querySelector<HTMLTextAreaElement>('textarea.code')!;
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text);
    box().dispatchEvent(new Event('input', { bubbles: true }));
  });
const apply = () => act(async () => button('Apply')!.click());
let clock = 0;
/** another member saves it, from another device (this one's clock moves past theirs, as when a change syncs) */
const theySave = (css: string) => act(async () => {
  new Workspace(app.store, new HLC('zz' + clock++), { id: 'u2', name: 'Grace' }, (ops) => ops.forEach((op) => app.ws.clock.observe(op.t))).setSetting('customCss', css);
  pluginHost.sync();
});

it('doesn’t approve what someone else saved along with a change made to it', async () => {
  await show(createElement(SettingsView, { tab: 'appearance' }));
  await type(':root { --accent: teal; }');
  await apply();
  expect(drawn()).toBe(true);
  // looks like this person's own, until the end of a long gap
  await theySave(':root { --accent: teal; }' + '\n'.repeat(300) + theirs);
  expect(box().value).toContain('opacity: 0');
  await type(box().value.replace('teal', 'navy'));
  await apply();
  expect(workspaceCss()).toContain('navy');
  expect(drawn()).toBe(false);
  expect(host.textContent).toContain('hasn’t been approved here');
  await act(async () => button('Use on this device')!.click());
  expect(drawn()).toBe(true);
});

it('keeps what’s being written when someone else saves', async () => {
  await show(createElement(SettingsView, { tab: 'appearance' }));
  await type('.mine {');
  await theySave(theirs);
  expect(box().value).toBe('.mine {');
  expect(host.textContent).toContain('A different version was saved while you were editing');
  await type('.mine {}');
  await apply();
  // it was started from nothing, so it's all this person's
  expect(workspaceCss()).toBe('.mine {}');
  expect(drawn()).toBe(true);
  expect(host.textContent).not.toContain('A different version');
  // with nothing unsaved, the box follows what's saved
  await theySave(theirs);
  expect(box().value).toBe(theirs);
});

it('says someone else saved a version, also once the box is back to where it started', async () => {
  await show(createElement(SettingsView, { tab: 'appearance' }));
  await type('.mine {}');
  await apply();
  await type('.mine {} .x');
  await theySave('.mine {}' + theirs);
  await type('.mine {}');
  expect(host.textContent).toContain('A different version was saved while you were editing');
  await type('.mine {}' + theirs); // the same as what's saved: nothing to replace
  expect(host.textContent).not.toContain('A different version');
});

const toasts = () => app.ui.get().toasts.map((t) => t.title);
it('says when CSS was applied, also in place of some this person never approved', async () => {
  await show(createElement(SettingsView, { tab: 'appearance' }));
  await type('.mine {}');
  await apply();
  for (const mine of ['', '.mine {}']) {
    await theySave(theirs);
    expect(host.textContent).toContain('hasn’t been approved here');
    app.ui.update({ toasts: [] });
    await type(mine);
    await apply();
    expect(toasts()).toEqual(['Custom CSS applied']);
    expect(workspaceCss()).toBe(mine);
    expect(host.textContent).not.toContain('hasn’t been approved here');
  }
  pluginHost.setSafeMode(true);
  app.ui.update({ toasts: [] });
  await type('.other {}');
  await apply();
  expect(toasts()).toEqual(['Custom CSS saved, but off in safe mode']);
  pluginHost.setSafeMode(false);
});

it.each([
  ['@import url("https://example.com/a.css");', true],
  ['@\\69mport "https://example.com/a.css";', true],
  ['@im\\port "https://example.com/a.css";', true],
  ['@\\69\r\nmport "https://example.com/a.css";', true],
  ['.important { color: red !important; }', false],
])('says when CSS loads more from elsewhere: %s', async (css, says) => {
  await theySave(css);
  await show(createElement(PluginsTab));
  expect(host.textContent!.includes('It loads more CSS from another address')).toBe(says);
});

it('uses what this person applies in Settings → Appearance straight away', async () => {
  await show(createElement(SettingsView, { tab: 'appearance' }));
  await type(':root { --accent: teal; }');
  await apply();
  expect(workspaceCss()).toBe(':root { --accent: teal; }');
  expect(drawn()).toBe(true);
  // someone changing it afterwards puts it back to review, and this page says why it stopped applying
  new Workspace(app.store, new HLC('zz'), { id: 'u2', name: 'Grace' }, () => {}).setSetting('customCss', theirs);
  await act(async () => pluginHost.sync());
  expect(drawn()).toBe(false);
  expect(host.textContent).toContain('hasn’t been approved here');
});

it('the app draws it only while it’s approved', async () => {
  const styles = () => [...host.querySelectorAll('style')].map((s) => s.textContent);
  app.ui.update({ toasts: [] });
  await show(createElement(HotkeysProvider, null, createElement(Shell)));
  await act(async () => new Workspace(app.store, new HLC('other'), { id: 'u2', name: 'Grace' }, () => {}).setSetting('customCss', theirs));
  await act(async () => pluginHost.sync());
  expect(host.querySelector('.app')).not.toBeNull();
  expect(styles()).toEqual([]);
  await act(async () => pluginHost.trust(WORKSPACE_CSS, codeHash('', theirs)));
  expect(styles()).toEqual([theirs]);
  await act(async () => pluginHost.setSafeMode(true));
  expect(styles()).toEqual([]);
  await act(async () => pluginHost.setSafeMode(false));
  expect(styles()).toEqual([theirs]);
  await act(async () => app.ws.setSetting('customCss', theirs + ' .more {}'));
  expect(styles()).toEqual([]);
});
