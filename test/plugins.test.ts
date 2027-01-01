// @vitest-environment happy-dom
// The plugin host, driven the way the app drives it: plugins saved to the workspace, loaded from the store,
// and asked for what they registered. What's checked is what the host promises plugin authors and the people
// running their code: registrations come and go with the plugin, a plugin that throws hurts only itself,
// code someone else wrote waits to be read, and the SDK reference names nothing that isn't there.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import type { Member } from '../shared/types';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { PLUGIN_SDK_DOCS } from '../shared/sdk-docs';
import { HELLO_PLUGIN } from '../shared/seed';
import { nativeToolNames } from '../shared/tool-names';
import { runTool, toolByName } from '../shared/tools';

const { app } = await import('../src/client/app');
const { pluginHost, codeHash, workspaceCss, WORKSPACE_CSS } = await import('../src/plugins/host');
const { makeApi, makeBaseClasses } = await import('../src/plugins/api');
const { STARTERS } = await import('../src/plugins/starters');
const { findPlugin, manifestCandidates } = await import('../src/plugins/install');
const { normalizeSettings, coerceSetting } = await import('../src/plugins/settings');
const { deckFor } = await import('../src/ui/present/state');
const { pluginThemes, pluginLayouts } = await import('../src/ui/present/themes');

const members: Member[] = [
  { id: 'local', name: 'Me', handle: 'me', role: 'owner' },
  { id: 'u2', name: 'Grace Hopper', handle: 'grace', role: 'member' },
];
let collectionId = '';

/** another member's (or an agent's) hand on the same workspace */
const as = (id: string, name: string) => new Workspace(app.store, app.ws.clock, { id, name }, () => {}, () => members);

function fresh() {
  pluginHost.stop();
  localStorage.clear();
  sessionStorage.clear();
  app.workspaceId = 'w1';
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('t1'), { id: 'local', name: 'Me' }, () => {}, () => members);
  collectionId = app.ws.createCollection({ name: 'Notes' }).id;
  app.ui.update({ toasts: [] });
  pluginHost.start();
}

/** save a plugin as this person and load it */
function install(code: string, o: { name?: string; enabled?: boolean } = {}) {
  const p = app.ws.savePlugin({ name: o.name ?? 'Test', code, enabled: o.enabled ?? true });
  approve('plugin:' + p.id);
  return { id: p.id, owner: 'plugin:' + p.id, info: () => pluginHost.info.get()['plugin:' + p.id] };
}

function approve(owner: string) {
  const id = owner.slice(owner.indexOf(':') + 1);
  const p = owner.startsWith('coll:') ? app.store.collection(id) : app.store.plugins.get(id);
  pluginHost.trust(owner, codeHash(p?.code ?? '', p?.css ?? ''));
}

const commands = () => [...pluginHost.commands.values()].map((c) => c.label);
const wrap = (body: string) => `class Plugin extends AppPlugin { onLoad() { ${body} } }`;

beforeEach(fresh);

describe('agent tools', () => {
  it('runs the create-tool skill example, respects its Settings form and removes the tool on disable', async () => {
    expect(await runTool(app.ws, 'get_plugin_sdk_docs', {})).toBe(PLUGIN_SDK_DOCS);
    const createToolSkill = await runTool(app.ws, 'get_plugin_sdk_docs', { topic: 'agent_tools' }) as string;
    const code = createToolSkill.split('```js\n')[1].split('\n```')[0];
    const p = install(code);
    const [limit] = p.info().settings;
    expect(limit).toMatchObject({ key: 'limit', scope: 'device', default: 5 });
    const tool = pluginHost.agentTools.get('briefing_recent_tasks')!;
    expect(await tool.run(app.ws, {}, {})).toEqual({ tasks: [], more: false });
    const page = app.ws.createPage({ collectionId, title: 'Project' });
    const lines = app.ws.insertMarkdown(page.id, '- [x] Done\n- [c] Closed\n- [ ] First\n- [ ] Second');
    const { setSettingValue } = await import('../src/plugins/settings');
    setSettingValue(p.owner, limit, 1);
    const result = await tool.run(app.ws, {}, {}) as { more: boolean; tasks: unknown[] };
    expect(result.more).toBe(true);
    expect(result.tasks).toHaveLength(1);
    expect(lines.slice(2).map(b => ({ pageId: page.id, blockId: b.id, text: b.text }))).toContainEqual(result.tasks[0]);
    await expect(tool.run(app.ws, { limit: 100 }, {})).rejects.toThrow('without arguments');
    app.ws.updatePlugin(p.id, { enabled: false });
    pluginHost.sync();
    expect(pluginHost.agentTools.size).toBe(0);
    await expect(tool.run(app.ws, {}, {})).rejects.toThrow(/disabled/);
  });

  it('reserves built-in names and keeps the first registration after name normalization', () => {
    const register = (name: string) => `this.agent.registerTool({ name: '${name}', description: 'Test', run: () => 1 });`;
    const a = install(wrap(register('first_tool')), { name: 'First' });
    const b = install(wrap(register('search') + register('first-tool')), { name: 'Second' });
    expect(pluginHost.allAgentTools().map(t => t.name)).toEqual(['first_tool']);
    expect(pluginHost.agentTools.get('first_tool')?.owner).toBe(a.owner);
    expect(b.info().log.map(l => l.message).join(' ')).toMatch(/built into Sage.*already provided by “First”/);
  });
});

describe('loading and unloading', () => {
  it('runs a plugin’s onLoad and keeps what it registers until the plugin goes', () => {
    const p = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Say hello', icon: 'rocket', onSelected: () => { globalThis.__said = (globalThis.__said ?? 0) + 1; } });`));
    expect(p.info().state).toBe('running');
    expect(commands()).toEqual(['Say hello']);
    const cmd = [...pluginHost.commands.values()][0];
    expect(cmd).toMatchObject({ icon: 'ti-rocket', group: 'Test', owner: p.owner });
    cmd.run();
    expect((globalThis as { __said?: number }).__said).toBe(1);
    app.ws.updatePlugin(p.id, { enabled: false });
    pluginHost.sync();
    expect(commands()).toEqual([]);
    expect(p.info()).toBeUndefined();
  });

  it('reloads when the code changes, leaving nothing of the old code behind', () => {
    const p = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Old', onSelected() {} }); this.ui.addStatusBarItem({ label: 'old' }); this.ui.registerMacro('m', () => {});`));
    expect(pluginHost.ui.get().statusItems.map((s) => s.label)).toEqual(['old']);
    app.ws.updatePlugin(p.id, { code: wrap(`this.ui.addCommandPaletteCommand({ label: 'New', onSelected() {} });`) });
    approve(p.owner);
    expect(commands()).toEqual(['New']);
    expect(pluginHost.ui.get().statusItems).toEqual([]);
    expect(pluginHost.macros.size).toBe(0);
  });

  it('leaves a plugin that hasn’t changed running when another does', () => {
    (globalThis as { __loads?: number }).__loads = 0;
    install(wrap(`globalThis.__loads++;`), { name: 'A' });
    const b = install(wrap(``), { name: 'B' });
    app.ws.updatePlugin(b.id, { code: wrap(`this.log('changed')`) });
    approve(b.owner);
    expect((globalThis as { __loads?: number }).__loads).toBe(1);
  });

  it('calls onUnload, and runs what the plugin asked to be cleaned up', () => {
    const p = install(`class Plugin extends AppPlugin {
      onLoad() { globalThis.__trace = []; this.register(() => globalThis.__trace.push('registered')); this.setInterval(() => globalThis.__trace.push('tick'), 5); }
      onUnload() { globalThis.__trace.push('onUnload'); }
    }`);
    app.ws.deletePlugin(p.id);
    pluginHost.sync();
    expect((globalThis as { __trace?: string[] }).__trace).toEqual(['onUnload', 'registered']);
  });

  it('takes straight back what a plugin registers after it has unloaded', async () => {
    const p = install(`class Plugin extends AppPlugin { async onLoad() {
      await new Promise((r) => setTimeout(r, 5));
      this.ui.addCommandPaletteCommand({ label: 'Late', onSelected() {} });
      this.ui.addStatusBarItem({ label: 'late' });
      globalThis.__late = 0; this.events.on('change', () => globalThis.__late++);
    } }`);
    app.ws.updatePlugin(p.id, { enabled: false });
    pluginHost.sync();
    await new Promise((r) => setTimeout(r, 15));
    expect(commands()).toEqual([]);
    expect(pluginHost.ui.get().statusItems).toEqual([]);
    app.ws.createPage({ collectionId, title: 'After' });
    expect((globalThis as { __late?: number }).__late).toBe(0);
  });

  it('gives a name two plugins both want to the older one, on every load', () => {
    const a = install(wrap(`this.ui.registerMacro('badge', (el) => { el.textContent = 'A'; }); this.slides.registerTheme({ id: 'dusk', name: 'Dusk A' }); this.slides.registerTheme({ id: 'ink', name: 'Mine' });`), { name: 'A' });
    const b = install(wrap(`this.ui.registerMacro('badge', (el) => { el.textContent = 'B'; }); this.slides.registerTheme({ id: 'dusk', name: 'Dusk B' });`), { name: 'B' });
    // (made in the same millisecond here; a moment apart, as any two plugins really are)
    (app.ws as unknown as { write(k: string, id: string, f: Record<string, unknown>): void }).write('plugin', b.id, { createdAt: app.store.plugins.get(a.id)!.createdAt + 1000 });
    expect(pluginHost.macros.get('badge')?.owner).toBe(a.owner);
    expect(pluginThemes.get().map((t) => t.name)).toEqual(['Dusk A']);
    expect(b.info().log.map((l) => l.message).join(' ')).toContain('already provided by “A”');
    // a built-in theme's id isn't a plugin's to take
    expect(a.info().log.length).toBe(0);
    pluginHost.start();
    expect(pluginHost.macros.get('badge')?.owner).toBe(a.owner);
    // and the name is free again when its owner goes
    app.ws.deletePlugin(a.id);
    app.ws.updatePlugin(b.id, { code: app.store.plugins.get(b.id)!.code + '\n' });
    approve(b.owner);
    expect(pluginHost.macros.get('badge')?.owner).toBe(b.owner);
    expect(pluginThemes.get().map((t) => t.name)).toEqual(['Dusk B']);
  });

  it('loads a collection’s code as a CollectionPlugin, with its formulas and views', () => {
    app.ws.updateCollection(collectionId, { code: `class Plugin extends CollectionPlugin { onLoad() {
      this.properties.formula('Double', ({ record }) => (record.number('N') ?? 0) * 2);
      this.views.register('Timeline', () => ({}));
    } }` });
    approve('coll:' + collectionId);
    const c = app.store.collection(collectionId)!;
    const page = app.ws.createPage({ collectionId, title: 'P', props: { N: 21 } });
    expect(pluginHost.formula(c, 'Double', undefined, page)).toBe(42);
    expect([...(pluginHost.views.get(collectionId)?.keys() ?? [])]).toEqual(['Timeline']);
    expect(pluginHost.contributions('coll:' + collectionId).map((x) => x.kind)).toEqual(['Formulas', 'Views']);
  });

  it('accepts Thymer’s `export class Plugin`, and says so when there’s no Plugin class', () => {
    expect(install(`export class Plugin extends AppPlugin { onLoad() { this.ui.addCommandPaletteCommand({ label: 'X', onSelected() {} }); } }`).info().state).toBe('running');
    const bad = install(`class Other {}`);
    expect(bad.info().state).toBe('error');
    expect(bad.info().error).toContain('class Plugin');
  });
});

describe('a plugin that throws', () => {
  it('is marked as not started when onLoad throws, and the others still load', () => {
    const bad = install(wrap(`throw new Error('boom');`), { name: 'Bad' });
    const good = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Fine', onSelected() {} });`), { name: 'Good' });
    expect(bad.info()).toMatchObject({ state: 'error', error: 'boom (in onLoad)' });
    expect(good.info().state).toBe('running');
    expect(commands()).toEqual(['Fine']);
  });

  it('keeps a throwing command from reaching the app, logs it, and says so once', async () => {
    const p = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Throws', onSelected: () => { throw new Error('nope'); } }); this.ui.addCommandPaletteCommand({ label: 'Rejects', onSelected: async () => { throw new Error('later'); } });`));
    const [throws, rejects] = [...pluginHost.commands.values()];
    expect(() => throws.run()).not.toThrow();
    expect(() => throws.run()).not.toThrow();
    rejects.run();
    await new Promise((r) => setTimeout(r, 0));
    expect(p.info().state).toBe('running');
    expect(p.info().log.map((l) => l.message)).toEqual(['nope', 'nope', 'later']);
    expect(p.info().log[0].what).toBe('the command “Throws”');
    // one toast for the three errors: the log has the rest
    expect(app.ui.get().toasts.filter((t) => t.kind === 'error').length).toBe(1);
  });

  it('catches what a plugin’s timers and listeners throw', async () => {
    const p = install(wrap(`this.setTimeout(() => { throw new Error('tick'); }, 1); this.listen(window, 'sage-test', () => { throw new Error('heard'); });`));
    window.dispatchEvent(new Event('sage-test'));
    await new Promise((r) => setTimeout(r, 10));
    expect(p.info().log.map((l) => l.message).sort()).toEqual(['heard', 'tick']);
  });

  it('keeps a throwing change listener from stopping the next one', () => {
    install(wrap(`this.events.on('change', () => { throw new Error('listener'); });`), { name: 'A' });
    install(wrap(`globalThis.__heard = 0; this.events.on('change', () => globalThis.__heard++);`), { name: 'B' });
    app.ws.createPage({ collectionId, title: 'Hello' });
    expect((globalThis as { __heard?: number }).__heard).toBeGreaterThan(0);
  });
});

describe('shortcuts', () => {
  it('binds a command’s shortcut and shows it as the platform writes it', () => {
    const p = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Go', shortcut: 'Mod+Shift+U', onSelected() {} });`));
    const cmd = [...pluginHost.commands.values()][0];
    expect(cmd.shortcut).toBeTruthy();
    expect(cmd.shortcut).not.toBe('Mod+Shift+U');
    expect(p.info().log).toEqual([]);
  });

  it('refuses one of Sage’s own shortcuts, and one another plugin has, and says why in the log', () => {
    const a = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Palette', shortcut: 'Mod+K', onSelected() {} }); this.ui.addCommandPaletteCommand({ label: 'Mine', shortcut: 'Mod+Shift+U', onSelected() {} });`), { name: 'A' });
    const b = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Theirs', shortcut: 'Mod+Shift+U', onSelected() {} }); this.ui.addCommandPaletteCommand({ label: 'Odd', shortcut: 'not a key', onSelected() {} });`), { name: 'B' });
    const by = Object.fromEntries([...pluginHost.commands.values()].map((c) => [c.label, c.shortcut]));
    expect(by.Palette).toBeUndefined();
    expect(by.Mine).toBeTruthy();
    expect(by.Theirs).toBeUndefined();
    expect(by.Odd).toBeUndefined();
    expect(a.info().log[0]).toMatchObject({ level: 'warn' });
    expect(a.info().log[0].message).toContain('Sage’s own');
    expect(b.info().log.map((l) => l.message).join(' ')).toContain('already used by “A”');
    // the commands are still there, without a key
    expect(commands().sort()).toEqual(['Mine', 'Odd', 'Palette', 'Theirs']);
  });

  it('frees a shortcut when its plugin unloads', () => {
    const a = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'A', shortcut: 'Mod+Shift+U', onSelected() {} });`), { name: 'A' });
    app.ws.deletePlugin(a.id);
    pluginHost.sync();
    install(wrap(`this.ui.addCommandPaletteCommand({ label: 'B', shortcut: 'Mod+Shift+U', onSelected() {} });`), { name: 'B' });
    expect([...pluginHost.commands.values()][0].shortcut).toBeTruthy();
  });
});

describe('menus', () => {
  it('offers a page menu entry where its `when` says, and runs it with the page', () => {
    install(wrap(`this.ui.addPageMenuItem({ label: 'Stamp', icon: 'ti-stamp', when: ({ record }) => record.getName() !== 'Skip me', onSelected: ({ record }) => record.appendMarkdown('- stamped') });`));
    const yes = app.ws.createPage({ collectionId, title: 'Yes' });
    const no = app.ws.createPage({ collectionId, title: 'Skip me' });
    expect(pluginHost.pageMenuItems(no)).toEqual([]);
    const items = pluginHost.pageMenuItems(yes);
    expect(items.map((i) => i.label)).toEqual(['Stamp']);
    items[0].run();
    expect(app.store.blocksOfPage(yes.id).map((b) => b.text)).toEqual(['stamped']);
  });

  it('gives a line menu entry the line and the selection, and survives a `when` that throws', () => {
    install(wrap(`this.ui.addLineMenuItem({ label: 'Shout', onSelected: ({ lines }) => lines.forEach((l) => l.setText(l.text.toUpperCase())) }); this.ui.addLineMenuItem({ label: 'Broken', when: () => { throw new Error('when'); }, onSelected() {} });`));
    const page = app.ws.createPage({ collectionId, title: 'P' });
    const [a, b] = app.ws.insertMarkdown(page.id, '- one\n- two');
    const items = pluginHost.lineMenuItems(a, [a, b]);
    expect(items.map((i) => i.label)).toEqual(['Shout']);
    items[0].run();
    expect(app.store.blocksOfPage(page.id).map((x) => x.text).sort()).toEqual(['ONE', 'TWO']);
  });
});

describe('events', () => {
  it('says what happened to pages and lines, with who and where', () => {
    install(wrap(`globalThis.__ev = []; for (const n of ['record.created', 'lineitem.created', 'lineitem.updated', 'lineitem.moved', 'lineitem.deleted']) this.events.on(n, (e) => globalThis.__ev.push([e.eventName, e.recordGuid, e.lineItemGuid, e.source.isLocal]));`));
    const ev = () => (globalThis as { __ev?: unknown[][] }).__ev!;
    const page = app.ws.createPage({ collectionId, title: 'P' });
    expect(ev()).toEqual([['record.created', page.id, null, true]]);
    ev().length = 0;
    const b = app.ws.createBlock({ pageId: page.id }, { text: 'a' });
    const c = app.ws.createBlock({ pageId: page.id }, { text: 'b' });
    app.ws.updateBlock(b.id, { text: 'a!' });
    app.ws.moveBlock(c.id, { pageId: page.id, parentId: b.id });
    app.ws.deleteBlock(c.id);
    expect(ev().map((e) => `${e[0]}:${e[2] === b.id ? 'b' : 'c'}`)).toEqual(['lineitem.created:b', 'lineitem.created:c', 'lineitem.updated:b', 'lineitem.moved:c', 'lineitem.deleted:c']);
  });

  it('marks a change someone else made as theirs', () => {
    install(wrap(`globalThis.__src = []; this.events.on('record.created', (e) => globalThis.__src.push(e.getRecord().getName()));`));
    as('u2', 'Grace').createPage({ collectionId, title: 'Hers' });
    expect((globalThis as { __src?: string[] }).__src).toEqual(['Hers']);
  });

  it('stops a listener by its id, by its remove(), and when the plugin unloads', () => {
    const p = install(wrap(`globalThis.__n = [0, 0, 0];
      const a = this.events.on('record.created', () => globalThis.__n[0]++);
      const b = this.events.on('record.created', () => globalThis.__n[1]++);
      this.events.on('record.created', () => globalThis.__n[2]++);
      this.events.off(a); b.remove();
      globalThis.__id = String(a);`));
    app.ws.createPage({ collectionId, title: 'One' });
    expect((globalThis as { __n?: number[] }).__n).toEqual([0, 0, 1]);
    expect(typeof (globalThis as { __id?: string }).__id).toBe('string');
    app.ws.deletePlugin(p.id);
    pluginHost.sync();
    app.ws.createPage({ collectionId, title: 'Two' });
    expect((globalThis as { __n?: number[] }).__n).toEqual([0, 0, 1]);
  });

  it('keeps a collection plugin’s events to its own collection unless it asks for all', () => {
    const other = app.ws.createCollection({ name: 'Other' });
    app.ws.updateCollection(collectionId, { code: `class Plugin extends CollectionPlugin { onLoad() { globalThis.__mine = []; globalThis.__all = [];
      this.events.on('record.created', (e) => globalThis.__mine.push(e.getRecord().getName()));
      this.events.on('record.created', (e) => globalThis.__all.push(e.getRecord().getName()), { collection: '*' }); } }` });
    approve('coll:' + collectionId);
    app.ws.createPage({ collectionId, title: 'Here' });
    app.ws.createPage({ collectionId: other.id, title: 'There' });
    expect((globalThis as { __mine?: string[] }).__mine).toEqual(['Here']);
    expect((globalThis as { __all?: string[] }).__all).toEqual(['Here', 'There']);
  });
});

describe('settings and storage', () => {
  it('reads defaults, keeps values by scope, and never syncs a secret', () => {
    const p = install(wrap(`this.settings.define([
      { key: 'q', type: 'text', label: 'Query', default: '@todo' },
      { key: 'mine', type: 'toggle', label: 'Mine', scope: 'user' },
      { key: 'token', type: 'secret', label: 'Token', scope: 'workspace' },
      { key: 'n', type: 'number', label: 'N', default: 3, min: 1, max: 5 },
    ]); globalThis.__plugin = this;`));
    const plugin = (globalThis as unknown as { __plugin: { settings: { get(k: string): unknown; set(k: string, v: unknown): boolean; all(): Record<string, unknown> } } }).__plugin;
    expect(p.info().settings.map((d) => `${d.key}:${d.scope}`)).toEqual(['q:workspace', 'mine:user', 'token:device', 'n:workspace']);
    expect(plugin.settings.all()).toEqual({ q: '@todo', mine: false, token: '', n: 3 });
    plugin.settings.set('q', '@overdue');
    plugin.settings.set('mine', true);
    plugin.settings.set('token', 's3cret');
    plugin.settings.set('n', 99);
    expect(plugin.settings.all()).toEqual({ q: '@overdue', mine: true, token: 's3cret', n: 5 });
    expect(plugin.settings.set('unknown', 1)).toBe(false);
    // where each went: the workspace's settings for everyone, a setting of this person's own, this device
    const synced = JSON.stringify([...app.store.settings.values()].map((s) => [s.id, s.value]));
    expect(synced).toContain('@overdue');
    expect(synced).toContain(`pluginstore:${p.owner}:local`);
    expect(synced).not.toContain('s3cret');
    expect(JSON.stringify({ ...localStorage })).toContain('s3cret');
  });

  it('tells the plugin when a value changes, here or on another device', () => {
    const p = install(wrap(`this.settings.define([{ key: 'q', type: 'text', label: 'Q', default: 'a' }]); globalThis.__seen = []; this.settings.onChange((v) => globalThis.__seen.push(v.q)); globalThis.__plugin = this;`));
    const plugin = (globalThis as unknown as { __plugin: { settings: { set(k: string, v: unknown): boolean } } }).__plugin;
    plugin.settings.set('q', 'b');
    plugin.settings.set('q', 'b');
    as('u2', 'Grace').setSetting('pluginstore:' + p.owner, { $settings: { q: 'c' } });
    expect((globalThis as { __seen?: string[] }).__seen).toEqual(['b', 'c']);
  });

  it('keeps storage in three places, apart from each other and from settings', () => {
    install(wrap(`this.storage.set('k', 1); this.storage.user.set('k', 2); this.storage.device.set('k', 3); this.storage.set('gone', 1); this.storage.remove('gone');
      globalThis.__st = [this.storage.get('k'), this.storage.user.get('k'), this.storage.device.get('k'), this.storage.keys()];`));
    expect((globalThis as { __st?: unknown[] }).__st).toEqual([1, 2, 3, ['k']]);
  });

  it('makes a schema safe to draw: other systems’ type names, no duplicate keys, bounded numbers', () => {
    const defs = normalizeSettings([{ key: 'a', type: 'boolean', title: 'A' }, { key: 'a', type: 'text' }, { key: 'b', type: 'enum', enumChoices: ['x', 'y'] }, { type: 'heading', label: 'More' }, null, { key: 'c', type: 'wat' }]);
    expect(defs.map((d) => `${d.key}:${d.type}`)).toEqual(['a:toggle', 'b:select', 'heading:2', 'c:text'].map((s) => (s === 'heading:2' ? 'heading:2:heading' : s)));
    expect(defs[0].label).toBe('A');
    expect(defs[1].options).toEqual([{ value: 'x', label: 'x' }, { value: 'y', label: 'y' }]);
    expect(coerceSetting(defs[1], 'z')).toBe('x');
    expect(coerceSetting({ key: 'n', type: 'number', label: 'N', scope: 'workspace', min: 0, max: 10 }, '25')).toBe(10);
    expect(coerceSetting({ key: 'n', type: 'number', label: 'N', scope: 'workspace', default: 4 }, 'abc')).toBe(4);
    expect(normalizeSettings('nope')).toEqual([]);
  });
});

describe('code someone else wrote waits to be read', () => {
  const code = wrap(`this.ui.addCommandPaletteCommand({ label: 'Theirs', onSelected() {} });`);

  it('doesn’t run a plugin another member saved until this person says so, on this device', () => {
    const p = as('u2', 'Grace').savePlugin({ name: 'From Grace', code, enabled: true });
    pluginHost.sync();
    const info = () => pluginHost.info.get()['plugin:' + p.id];
    expect(info().state).toBe('review');
    expect(commands()).toEqual([]);
    expect(app.ui.get().toasts.some((t) => t.title.includes('waiting for you to review'))).toBe(true);
    approve('plugin:' + p.id);
    expect(info().state).toBe('running');
    expect(commands()).toEqual(['Theirs']);
  });

  it('asks again when they change the code, but not when they change anything else', () => {
    const grace = as('u2', 'Grace');
    const p = grace.savePlugin({ name: 'From Grace', code, enabled: true });
    pluginHost.sync();
    approve('plugin:' + p.id);
    const state = () => pluginHost.info.get()['plugin:' + p.id]?.state;
    grace.updatePlugin(p.id, { description: 'Now with a description' });
    pluginHost.sync();
    expect(state()).toBe('running');
    grace.updatePlugin(p.id, { code: code.replace('Theirs', 'Changed') });
    pluginHost.sync();
    expect(state()).toBe('review');
    expect(commands()).toEqual([]);
  });

  it('requires approval even for a plugin attributed to this person', () => {
    const agent = as('agent:helper', 'Helper').savePlugin({ name: 'By an agent', code, enabled: true });
    const mine = app.ws.savePlugin({ name: 'Mine', code: code.replace('Theirs', 'Mine'), enabled: true });
    pluginHost.sync();
    expect(pluginHost.info.get()['plugin:' + agent.id].state).toBe('review');
    expect(pluginHost.info.get()['plugin:' + mine.id].state).toBe('review');
    pluginHost.trust('plugin:' + mine.id, codeHash(code));
    expect(commands()).toEqual([]);
    pluginHost.trust('plugin:' + mine.id, codeHash(mine.code));
    expect(commands()).toEqual(['Mine']);
  });

  it('keeps waiting when this person edits something else about it: the code is still someone else’s', () => {
    const grace = as('u2', 'Grace');
    const p = grace.savePlugin({ name: 'From Grace', code, enabled: true });
    pluginHost.sync();
    const state = () => pluginHost.info.get()['plugin:' + p.id]?.state;
    app.ws.updatePlugin(p.id, { description: 'I only touched the description' });
    pluginHost.sync();
    expect(state()).toBe('review');
    // the same for a collection: adding a property isn't reading its code
    grace.updateCollection(collectionId, { code: `class Plugin extends CollectionPlugin { onLoad() { this.views.register('Theirs', () => ({})); } }` });
    app.ws.addField(collectionId, { label: 'Status', type: 'text' });
    app.ws.updateCollection(collectionId, { name: 'Renamed' });
    pluginHost.sync();
    expect(pluginHost.info.get()['coll:' + collectionId].state).toBe('review');
    // Even a local save is separate from approval.
    app.ws.updatePlugin(p.id, { code });
    pluginHost.sync();
    expect(state()).toBe('review');
  });

  it('a plugin an agent saved switched off still waits when it’s switched on, until this person says run', () => {
    // how a plugin saved over MCP arrives: switched off, by the agent
    const p = as('agent:mcp', 'Claude').savePlugin({ name: 'Remote', code, enabled: false });
    pluginHost.sync();
    expect(pluginHost.info.get()['plugin:' + p.id]).toBeUndefined();
    app.ws.updatePlugin(p.id, { enabled: true });
    pluginHost.sync();
    expect(pluginHost.info.get()['plugin:' + p.id].state).toBe('review');
    // Approval is separate from enablement.
    approve('plugin:' + p.id);
    expect(pluginHost.info.get()['plugin:' + p.id].state).toBe('running');
  });

  it('requires approval when an old plugin lacks author metadata', () => {
    const p = as('u2', 'Grace').savePlugin({ name: 'Old', code, enabled: true });
    (app.ws as unknown as { write(k: string, id: string, f: Record<string, unknown>): void }).write('plugin', p.id, { codeBy: null, updatedBy: 'local' });
    pluginHost.sync();
    expect(pluginHost.info.get()['plugin:' + p.id].state).toBe('review');
  });

  it('holds a collection’s code that someone else changed', () => {
    as('u2', 'Grace').updateCollection(collectionId, { code: `class Plugin extends CollectionPlugin { onLoad() { this.views.register('Theirs', () => ({})); } }` });
    pluginHost.sync();
    expect(pluginHost.info.get()['coll:' + collectionId].state).toBe('review');
    expect(pluginHost.views.get(collectionId)?.size ?? 0).toBe(0);
    approve('coll:' + collectionId);
    expect([...pluginHost.views.get(collectionId)!.keys()]).toEqual(['Theirs']);
  });

  it('interprets field expressions without allowing JavaScript or record edits', () => {
    const c = app.store.collection(collectionId)!;
    const page = app.ws.createPage({ collectionId, title: 'Example', props: { Effort: 4 } });
    const formula = (expr: string) => pluginHost.formula(c, 'Score', expr, page);
    expect(formula('record.number("Effort") ? Math.round(100 / record.number("Effort")) : null')).toBe(25);
    expect(formula('(record.number("Missing") ?? 2) * 5')).toBe(10);
    expect(formula('record.setName("New")')).toBe('#ERR');
    expect(formula('Math["round"](2)')).toBe('#ERR');
    expect(formula('globalThis')).toBe('#ERR');
    expect(app.store.page(page.id)?.title).toBe('Example');
  });

  it('fingerprints code and CSS together', () => {
    expect(codeHash('a', 'b')).toBe(codeHash('a', 'b'));
    expect(codeHash('a', 'b')).not.toBe(codeHash('ab', ''));
    expect(codeHash('a')).not.toBe(codeHash('a '));
  });
});

describe('safe mode, and a plugin that hung', () => {
  it('loads nothing in safe mode, and everything again when it’s turned off', () => {
    const p = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'On', onSelected() {} });`));
    pluginHost.setSafeMode(true);
    expect(commands()).toEqual([]);
    expect(p.info().state).toBe('safe');
    pluginHost.setSafeMode(false);
    expect(commands()).toEqual(['On']);
  });

  it('leaves off a plugin that was still loading when the tab last went away, until asked to try again', () => {
    const p = install(wrap(`this.ui.addCommandPaletteCommand({ label: 'Hangs', onSelected() {} });`));
    const plugin = app.store.plugins.get(p.id)!;
    // what the host notes before running a plugin's code, left behind by a tab that never got through it
    localStorage.setItem('sage.plugins.loading', JSON.stringify({ ws: 'w1', id: p.owner, hash: codeHash(plugin.code, '') }));
    pluginHost.start();
    expect(p.info().state).toBe('skipped');
    expect(commands()).toEqual([]);
    // and the same after another start, until this person says to try
    pluginHost.start();
    expect(p.info().state).toBe('skipped');
    approve(p.owner);
    expect(p.info().state).toBe('running');
    // new code is a new chance
    localStorage.setItem('sage.plugins.loading', JSON.stringify({ ws: 'w1', id: p.owner, hash: 'stale' }));
    pluginHost.start();
    expect(p.info().state).toBe('running');
  });
});

describe('Thymer’s shapes', () => {
  it('answers lists at once and as promises', async () => {
    const page = app.ws.createPage({ collectionId, title: 'P' });
    app.ws.insertMarkdown(page.id, '- a\n  - b');
    install(wrap(`globalThis.__plugin = this;`));
    const plugin = (globalThis as unknown as { __plugin: { data: { getAllCollections(): unknown; getRecord(id: string): { getLineItems(): unknown } } } }).__plugin;
    const direct = plugin.data.getAllCollections() as { name: string }[];
    expect(direct.map((c) => c.name)).toEqual(['Notes']);
    const awaited = (await plugin.data.getAllCollections()) as { name: string }[];
    expect(awaited.map((c) => c.name)).toEqual(['Notes']);
    const lines = plugin.data.getRecord(page.id).getLineItems() as { text: string; depth: number }[];
    expect(lines.map((l) => `${l.depth}:${l.text}`)).toEqual(['0:a', '1:b']);
    expect(((await plugin.data.getRecord(page.id).getLineItems()) as unknown[]).length).toBe(2);
    expect(await (plugin.data.getAllCollections() as PromiseLike<unknown[]>).then((x) => x.length)).toBe(1);
  });

  it('writes Thymer’s segments as Sage’s inline text', () => {
    const page = app.ws.createPage({ collectionId, title: 'P' });
    const other = app.ws.createPage({ collectionId, title: 'Other page' });
    const [b] = app.ws.insertMarkdown(page.id, '- x');
    install(wrap(`globalThis.__plugin = this;`));
    const plugin = (globalThis as unknown as { __plugin: { data: { line(id: string): { setSegments(s: unknown[]): void; text: string } } } }).__plugin;
    plugin.data.line(b.id).setSegments([{ type: 'text', text: 'See ' }, { type: 'bold', text: 'this' }, { type: 'text', text: ' ' }, { type: 'ref', text: { guid: other.id } }, { type: 'text', text: ' ' }, { type: 'hashtag', text: 'now' }]);
    expect(plugin.data.line(b.id).text).toBe('See **this** [[Other page]] #now');
  });

  it('gives a plugin its configuration and lets it save one', () => {
    const p = app.ws.savePlugin({ name: 'Configured', code: wrap(`globalThis.__plugin = this;`), config: { custom: { apiBase: 'https://x.test' } } });
    approve('plugin:' + p.id);
    const plugin = (globalThis as unknown as { __plugin: { getGuid(): string; getName(): string; getConfiguration(): { custom: Record<string, unknown> }; data: { getPluginByGuid(id: string): { saveConfiguration(c: unknown): Promise<boolean> } } } }).__plugin;
    expect(plugin.getGuid()).toBe(p.id);
    expect(plugin.getName()).toBe('Configured');
    expect(plugin.getConfiguration().custom).toEqual({ apiBase: 'https://x.test' });
    void plugin.data.getPluginByGuid(p.id).saveConfiguration({ custom: { apiBase: 'https://y.test' } });
    expect(plugin.getConfiguration().custom).toEqual({ apiBase: 'https://y.test' });
  });
});

describe('presentations', () => {
  it('lets a plugin add a deck theme and a slide layout, and takes them back when it unloads', () => {
    const p = install(wrap(`this.slides.registerTheme({ id: 'sunset', name: 'Sunset', vars: { '--dk-bg': '#2b1b2f' } }); this.slides.registerLayout('poster', (el) => { el.textContent = 'poster'; });`));
    expect(pluginThemes.get().map((t) => t.id)).toEqual(['sunset']);
    expect([...pluginLayouts.get().map.keys()]).toEqual(['poster']);
    expect(pluginHost.contributions(p.owner).map((c) => c.kind)).toEqual(['Deck themes', 'Slide layouts']);
    app.ws.deletePlugin(p.id);
    pluginHost.sync();
    expect(pluginThemes.get()).toEqual([]);
    expect(pluginLayouts.get().map.size).toBe(0);
  });

  it('lets a plugin reshape a deck, and ignores a shaper that throws or returns nonsense', () => {
    const page = app.ws.createPage({ collectionId, title: 'Talk' });
    app.ws.insertMarkdown(page.id, '# One\n- a\n# Two\n- b');
    expect(deckFor(page.id, null).slides.map((s) => s.title)).toEqual(['Talk', 'One', 'Two']);
    install(wrap(`this.slides.shape((deck) => ({ ...deck, slides: deck.slides.slice().reverse() })); this.slides.shape(() => { throw new Error('bad shaper'); }); this.slides.shape(() => 42);`));
    expect(deckFor(page.id, null).slides.map((s) => s.title)).toEqual(['Two', 'One', 'Talk']);
  });

  it('hands a plugin a page’s deck without presenting it', () => {
    const page = app.ws.createPage({ collectionId, title: 'Talk' });
    app.ws.insertMarkdown(page.id, '# One\n- a');
    install(wrap(`globalThis.__plugin = this;`));
    const plugin = (globalThis as unknown as { __plugin: { slides: { getDeck(t: string, o?: unknown): { slides: { layout: string }[] }; isPresenting(): boolean; current(): unknown; rules: string } } }).__plugin;
    expect(plugin.slides.getDeck('Talk').slides.map((s) => s.layout)).toEqual(['title', 'bullets']);
    expect(plugin.slides.getDeck(page.id, { titleSlide: false }).slides.length).toBe(1);
    expect(plugin.slides.isPresenting()).toBe(false);
    expect(plugin.slides.current()).toBeNull();
    expect(plugin.slides.rules).toContain('heading');
  });
});

describe('what ships with the app', () => {
  it('loads every starter without an error, and each adds something', () => {
    for (const s of STARTERS) {
      fresh();
      const p = install(s.code, { name: s.name });
      expect(p.info().state, s.id).toBe('running');
      expect(p.info().log.filter((l) => l.level === 'error'), s.id).toEqual([]);
      expect(pluginHost.contributions(p.owner).length + p.info().settings.length, s.id).toBeGreaterThan(0);
    }
  });

  it('loads the sample plugin', () => {
    const p = install(HELLO_PLUGIN, { name: 'Daily review' });
    expect(p.info().state).toBe('running');
    expect(pluginHost.contributions(p.owner).map((c) => c.kind)).toEqual(['Commands', 'Macros', 'Agent tools', 'Status bar']);
  });

  it('the agenda starter adds its slide after the title', () => {
    install(STARTERS.find((s) => s.id === 'agenda')!.code);
    const page = app.ws.createPage({ collectionId, title: 'Talk' });
    app.ws.insertMarkdown(page.id, '# One\n- a\n# Two\n- b\n# Three\n- c');
    const deck = deckFor(page.id, null);
    expect(deck.slides.map((s) => s.title)).toEqual(['Talk', 'Agenda', 'One', 'Two', 'Three']);
    expect(deck.slides[1].lines.map((l) => `${l.number}. ${l.text}`)).toEqual(['1. One', '2. Two', '3. Three']);
  });
});

describe('the SDK reference', () => {
  it('names nothing that isn’t there', () => {
    const api = makeApi(pluginHost, 'plugin:doc', { cleanups: [] }, app.store.collection(collectionId));
    const Base = makeBaseClasses(api);
    const instance = new Base.CollectionPlugin() as unknown as Record<string, unknown>;
    const record = pluginHost.record(app.ws.createPage({ collectionId, title: 'P' }).id)!;
    const line = record.appendMarkdown('- x')[0];
    const targets: Record<string, unknown> = {
      'this.ui': api.ui,
      'this.data': api.data,
      'this.events': api.events,
      'this.settings': api.settings,
      'this.storage': api.storage,
      'this.slides': api.slides,
      'this.agent (the in-app agent)': api.agent,
      PluginPanel: api.ui.getActivePanel(),
      PluginRecord: record,
      PluginLineItem: line,
      PluginProperty: record.prop('X'),
    };
    const missing: string[] = [];
    let checked = 0;
    for (const [head, body] of PLUGIN_SDK_DOCS.split(/^## /m).slice(1).map((s) => [s.slice(0, s.indexOf('\n')).trim(), s.slice(s.indexOf('\n'))] as const)) {
      const target = targets[head] as Record<string, unknown> | undefined;
      if (!target) continue;
      // "- name(" at the start of a list item, and "name(" in the comma-separated lists of members
      const names = new Set<string>();
      for (const m of body.matchAll(/^- ([a-zA-Z$]\w*)\(/gm)) names.add(m[1]);
      for (const m of body.matchAll(/(?:^|[,;/]\s*|→ \{ |\{ )([a-zA-Z$]\w*)\(/gm)) if (head.startsWith('Plugin') || /^- /.test(body.slice(body.lastIndexOf('\n', m.index) + 1))) names.add(m[1]);
      for (const name of names) {
        if (['fn', 'render', 'onSelected', 'when', 'run', 'onClick', 'onClose', 'onPrimary', 'onSecondary', 'remove'].includes(name)) continue;
        checked++;
        const has = name in target || (head === 'this.ui' && ['remove', 'setLabel', 'setHtmlLabel', 'setIcon', 'setTooltip', 'hide', 'show', 'getElement', 'refresh', 'destroy', 'close', 'insertText', 'replaceText', 'insertMarkdown', 'navigate', 'setTitle'].includes(name));
        if (!has && !(head === 'this.data' && ['getName', 'getFields', 'getRecords', 'createRecord', 'getConfiguration', 'saveConfiguration', 'transact'].includes(name)) && !(head === 'this.events' && ['getRecord', 'getCollection', 'getLineItem', 'remove'].includes(name)) && !(head.startsWith('this.s') && name === 'remove')) missing.push(`${head}: ${name}`);
      }
    }
    expect(missing).toEqual([]);
    expect(checked).toBeGreaterThan(120);
    for (const name of ['getGuid', 'getName', 'getWorkspaceGuid', 'getConfiguration', 'log', 'warn', 'register', 'setInterval', 'setTimeout', 'listen', 'addCollectionNavigationButton', 'setSidebarWidget']) expect(typeof instance[name], name).toBe('function');
    for (const name of ['customSort', 'populateChoices', 'formula', 'render']) expect(typeof (api.properties as unknown as Record<string, unknown>)[name], name).toBe('function');
    for (const name of ['register', 'getAll', 'getByName', 'getAllRecordsInView', 'afterRenderBoardCard', 'afterRenderBoardColumn', 'afterRenderTableCell', 'afterRenderGalleryCard', 'afterRenderCalendarEvent']) expect(typeof (api.views as unknown as Record<string, unknown>)[name], name).toBe('function');
  });
});

describe('installing from an address', () => {
  it('turns what was pasted into the files to look for', () => {
    expect(manifestCandidates('https://github.com/ada/word-count')).toEqual(['https://raw.githubusercontent.com/ada/word-count/HEAD/thymer-plugin.json', 'https://raw.githubusercontent.com/ada/word-count/HEAD/plugin.json']);
    expect(manifestCandidates('https://github.com/ada/plugins/tree/main/word-count/')).toEqual(['https://raw.githubusercontent.com/ada/plugins/main/word-count/thymer-plugin.json', 'https://raw.githubusercontent.com/ada/plugins/main/word-count/plugin.json']);
    expect(manifestCandidates('https://github.com/ada/plugins/blob/main/wc/thymer-plugin.json')).toEqual(['https://raw.githubusercontent.com/ada/plugins/main/wc/thymer-plugin.json']);
    expect(manifestCandidates('https://example.com/p/plugin.json?x=1')).toEqual(['https://example.com/p/plugin.json']);
    expect(() => manifestCandidates('http://example.com/plugin.json')).toThrow();
    expect(() => manifestCandidates('javascript:alert(1)')).toThrow();
  });

  it('fetches a manifest’s files without the session, and never from Sage itself', async () => {
    vi.stubGlobal('location', new URL('https://notes.example.org/settings'));
    let js = 'main.js';
    let landed = '';
    const fetched = vi.fn(async (url: string, _init?: RequestInit) => {
      const r = new Response(url.endsWith('.json') ? JSON.stringify({ name: 'Counter', files: { js } }) : 'code');
      Object.defineProperty(r, 'url', { value: url.endsWith('.js') && landed ? landed : url });
      return r;
    });
    vi.stubGlobal('fetch', fetched);
    try {
      const from = 'https://plugins.example.com/thymer-plugin.json';
      expect((await findPlugin(from)).code).toBe('code');
      for (const [, init] of fetched.mock.calls) expect(init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer' });
      landed = 'https://notes.example.org/api/me';
      await expect(findPlugin(from)).rejects.toThrow('own address');
      landed = '';
      js = 'https://notes.example.org/api/me/footprint';
      fetched.mockClear();
      await expect(findPlugin(from)).rejects.toThrow('own address');
      expect(fetched.mock.calls.map(([url]) => url)).toEqual([from]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the workspace’s custom CSS', () => {
  const css = ':root { --accent: red; }';
  const state = () => pluginHost.info.get()[WORKSPACE_CSS]?.state;
  const drawn = () => pluginHost.mayStyle(workspaceCss());
  const review = (text = css) => pluginHost.trust(WORKSPACE_CSS, codeHash('', text));

  it('waits for this person to review each version, and says so once', () => {
    as('u2', 'Grace').setSetting('customCss', css);
    pluginHost.sync();
    pluginHost.sync();
    expect([state(), drawn()]).toEqual(['review', false]);
    expect(app.ui.get().toasts.map((t) => t.title)).toEqual(['“Custom CSS” is waiting for you to review it']);
    review();
    expect([state(), drawn()]).toEqual(['running', true]);
    // the app draws it, so the host adds no style of its own
    expect(document.head.querySelector(`[data-plugin="${WORKSPACE_CSS}"]`)).toBeNull();
    as('u2', 'Grace').setSetting('customCss', css + ' button { opacity: 0; }');
    expect(drawn()).toBe(false); // at once, not after the host next looks
    pluginHost.sync();
    expect(state()).toBe('review');
  });

  it('approves only what was shown, for this person and this workspace', () => {
    app.ws.setSetting('customCss', css);
    review(css + ' ');
    expect(drawn()).toBe(false);
    review();
    expect(drawn()).toBe(true);
    app.workspaceId = 'w2';
    expect(drawn()).toBe(false);
    app.workspaceId = 'w1';
    expect(drawn()).toBe(true);
    const session = app.session.get();
    app.session.set({ user: { id: 'u9', name: 'Bea', email: '', handle: 'bea' }, workspaces: [{ id: 'w1', name: 'W', role: 'member' }], current: 'w1' });
    expect(app.me.id).toBe('u9');
    expect(drawn()).toBe(false);
    app.session.set(session);
    expect(drawn()).toBe(true);
  });

  it('goes back to a version already approved here without asking again, which a plugin never does', () => {
    const versions = Array.from({ length: 12 }, (_, i) => `${css} .v${i} {}`);
    for (const v of versions) {
      app.ws.setSetting('customCss', v);
      review(v);
    }
    const at = (v: string) => (app.ws.setSetting('customCss', v), drawn());
    expect(versions.map(at)).toEqual(versions.map((_, i) => i >= 2)); // the last ten
    const p = install(wrap(''), { name: 'P' });
    app.ws.updatePlugin(p.id, { code: wrap('this.log("2")') });
    approve(p.owner);
    expect(p.info().state).toBe('running');
    app.ws.updatePlugin(p.id, { code: wrap('') });
    pluginHost.sync();
    expect(p.info().state).toBe('review');
  });

  it('isn’t called a plugin when both are waiting', () => {
    app.ws.savePlugin({ name: 'P', code: wrap(''), enabled: true });
    app.ws.setSetting('customCss', css);
    pluginHost.sync();
    expect(app.ui.get().toasts.map((t) => t.title)).toEqual(['2 things are waiting for you to review them']);
  });

  it('is off in safe mode, and gone when it’s cleared', () => {
    app.ws.setSetting('customCss', css);
    review();
    pluginHost.setSafeMode(true);
    expect([state(), drawn()]).toEqual(['safe', false]);
    pluginHost.setSafeMode(false);
    expect([state(), drawn()]).toEqual(['running', true]);
    app.ws.setSetting('customCss', '');
    pluginHost.sync();
    expect([state(), drawn()]).toEqual([undefined, false]);
  });

  it('is noticed when it changes while the app is open, and ignored when it isn’t text', async () => {
    as('u2', 'Grace').setSetting('customCss', css);
    await expect.poll(state).toBe('review');
    for (const value of [{ a: 1 }, ['x'], 5, null]) {
      app.ws.setSetting('customCss', value);
      expect([workspaceCss(), drawn()]).toEqual(['', false]);
    }
  });
});

it('reserves every built-in tool name before the agent loads', () => {
  expect(nativeToolNames).toEqual(new Set(toolByName.keys()));
});
