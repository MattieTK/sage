// The plugin SDK reference, as plugin authors and agents read it (Settings → Plugins → SDK reference, and the
// get_plugin_sdk_docs tool). test/plugins.test.ts checks every method named under a "## this.x" heading exists.
import { SLIDE_RULES } from './slides';

export const PLUGIN_SDK_DOCS = `# Sage plugin SDK

A plugin is one JavaScript class named Plugin. It runs inside the app, in every member's open windows, with
the access of whoever has the app open. Workspace plugins extend AppPlugin; a collection's plugin
(Collection settings → Code) extends CollectionPlugin. Plugins written for Thymer load as they are.

\`\`\`js
class Plugin extends AppPlugin {
  onLoad() {
    this.ui.addCommandPaletteCommand({
      label: 'Say hello', icon: 'ti-mood-smile', shortcut: 'Mod+Shift+H',
      onSelected: () => this.ui.addToaster({ title: 'Hello', message: 'It works' }),
    });
  }
  onUnload() { /* everything registered through this.* is removed for you */ }
}
\`\`\`

Rules of the road
- Register in onLoad (it may be async). No imports: bundle first if you need a library.
- Everything you register is removed when the plugin unloads or its code changes.
- A callback that throws is caught: it's written to the plugin's log (Settings → Plugins) and the app carries on.
- A name two plugins both register (a shortcut, a macro, a panel type, a code language, a deck theme or layout)
  belongs to the older plugin; the other's log says so.
- Every version needs approval in Settings → Plugins before it runs on this device.
  A plugin saved over MCP is always saved switched off.
- Everything in a workspace is readable by its members. Keep keys and tokens in a "secret" setting (device only).
- Write through this.data / records / this.ws so edits are attributed, synced and undoable. Don't touch the app's DOM
  outside the elements you're given: it changes without notice.
- ?safe_mode=yes in the address starts the app without plugins.

## this.ui

Commands, shortcuts, menus
- addCommandPaletteCommand({ label, icon?, shortcut?, onSelected }) → { remove(), setLabel(s) }. shortcut is written
  'Mod+Shift+H' (Mod is ⌘ on a Mac, Ctrl elsewhere); one that Sage or another plugin uses is refused and logged.
- registerShortcut(keys, fn) → { ok, remove() }. A shortcut without a palette entry.
- addSlashCommand({ label, icon?, description?, onSelected(ctx) }) → { remove() }. In the editor's "/" menu.
  ctx: { block: PluginLineItem, pageId, insertText(t), replaceText(t), insertMarkdown(md) }
- addPageMenuItem({ label, icon?, when?({ record }), onSelected({ record }) }) → { remove() }. In every page's ⋯ menu.
- addLineMenuItem({ label, icon?, when?(t), onSelected({ line, lines, record }) }) → { remove() }. In a line's menu;
  lines is the selection when the line is part of one.

The app's chrome
- addStatusBarItem({ label?, htmlLabel?, icon?, tooltip?, onClick? }) → { setLabel(s), setHtmlLabel(s), setIcon(i), setTooltip(s), hide(), show(), getElement(), remove() }
- addSidebarItem({ label, icon?, tooltip?, onClick }) → { setLabel(s), setIcon(i), setTooltip(s), remove() }
- addSidebarWidget({ title?, icon?, render(el, { refresh }) }) → { refresh(), remove() }. render may return a cleanup.
  Thymer's form, addSidebarWidget(render), works too.
- addToaster({ title, message?, autoDestroyTime?, primaryLabel?, onPrimary?, secondaryLabel?, onSecondary? }) → { destroy() }
- injectCSS(css) → { remove() }
- getThemes() / getCurrentTheme() / setTheme(id)

Drawing inside the app
- registerMacro(name, (el, arg, { record }) => cleanup?) → { remove() }. Draws {{name arg}} in any line of a page or slide.
  Comments and the agent's answers show it as text instead, also in a page or query they embed.
- registerCodeBlockRenderer(lang, (el, source, { lang, blockId, record }) => cleanup?) → { remove() }. Draws code
  blocks of that language (a diagram, a chart) in place of their text, on the page and on slides (in a page that a
  comment or answer embeds, there's a link to it instead). lang may be a list.
  Sage itself draws chart, csv, tsv and table blocks; registering one of those takes it over.
- registerCustomPanelType(type, (panel, state, api) => cleanup?) → { remove() }. panel is the panel's own element
  with the panel's methods on it, so both panel.getElement().innerHTML = … (Thymer) and el.textContent = … work.
  api: { navigate(pageId), close(), setTitle(t) }
- openPanel(type, state?, { aside? }). Shows a custom panel.
- createPanel() → PluginPanel (awaitable). A new panel beside the active one.
- getActivePanel() / getPanels() → PluginPanel; setActivePanel(panel); closePanel(panel)

Asking and showing
- openModal({ title?, width?, render(el, { close }), onClose? }) → { close() }. A dialog you draw into; Sage frames
  it, closes it on Escape or a click outside, and returns focus.
- openOverlay({ label?, render(el, { close }), onClose? }) → { close() }. A layer over the whole window.
- pick({ placeholder?, items: [{ label, value?, icon?, description? }] }) → Promise<value | null>. A filtered list.
- prompt({ title, label?, placeholder?, value?, multiline? }) → Promise<string | null>
- confirm(message | { title, message?, confirmLabel?, danger? }) → Promise<boolean>
- createDropdown({ attachedTo, options: [{ label, icon?, onSelected }] }) → { destroy() }
- navigate(pageIdOrTitle, { aside? }) → boolean; openSearch(query, { aside? })

Small things
- icon(name) / createIcon(name) → element (Tabler icons, "ti-rocket" or "rocket"); createButton({ label?, icon?, onClick })
- $html(markup) → element; htmlEscape(text) → string; getSpinnerHtml() → string; bounce(el)

## PluginPanel
getId(), getType() ('edit_panel' | 'overview' | 'custom' | …), isActive(), getNavigation(), getElement(), setTitle(t),
getActiveRecord(), getActiveCollection(), navigateTo({ type?, rootId?, subId?, itemGuid?, highlight? }),
navigateToCustomType(type, state?), navigateToJournal(user?, date?). Also .pageId and .record.

## this.data
- getAllCollections() → [{ guid, name, getName(), getFields(), getRecords(), getAllRecords(), createRecord(title, props?) }]
- getCollection(nameOrId) → the same, or null
- getAllRecords() / getRecord(guid) / findRecord(title) → PluginRecord
- createRecord({ collection?, title, properties?, markdown? }) → PluginRecord; createNewRecord(title) → guid
- getLineItem(guid) → Promise<PluginLineItem | null>; line(guid) → PluginLineItem | null
- searchByQuery(query, max = 100) → Promise<{ records, lines, error? }>
- getJournal(date = 'today') → PluginRecord (made if it doesn't exist)
- getActiveUsers() → members
- getPluginByGuid(guid) → { getName(), getConfiguration(), saveConfiguration(conf) }
- ws → the Workspace API (transact, createBlock, moveBlock, insertMarkdown, setProp, …)
Lists that Thymer returns as promises (getAllCollections, getAllRecords, getLineItems) work both ways here:
use them directly or await them.

## PluginRecord
guid, getName(), getIcon(), getCollection(), getCreatedAt(), getUpdatedAt(), getJournalDetails(), getSubPageOf(), setSubPageOf(guid),
prop(label) → PluginProperty, text(label), number(label), date(label), choice(label) (the option's label), texts(label),
numbers(label), users(label), linkedRecord(label), linkedRecords(label), getProperties(), getAllProperties(),
getLineItems() (depth-first), getBackReferenceRecords(), getAsMarkdown() (a string), appendMarkdown(md),
insertFromMarkdown(md, parent?, after?), createArtifact(parent?, after?, { title, html }) → Promise<PluginLineItem | null>,
setProperty(label, value), setTitle(title), trash()

## PluginLineItem
guid, text, type, status, level, lang, url, html, collapsed, depth, parentGuid, children, getRecord(), getChildren(), getParent(),
getTaskStatus(), isTaskCompleted(), setText(t), setSegments(segments), setTaskStatus(s), toggleTask(), setCollapsed(v),
updateArtifact({ html, title? }) → Promise<boolean>, remove(), appendChildMarkdown(md)

## PluginProperty
name, guid, text(), texts(), number(), numbers(), date(), choice(), choiceLabel(), selectedChoices(), selectedChoiceLabels(),
choices(), linkedRecord(), linkedRecords(), values(), count(), isMultiValue(), set(value), setChoice(label)

## this.events
- on(name, fn, { collection?, record? }?) → a handler id, which also has remove()
- off(id)
Names
- 'change': any change to the data, here or on another device. fn({ kinds, ids, pages, origin })
- 'record.created' | 'record.updated' | 'record.moved'; 'lineitem.created' | 'lineitem.updated' | 'lineitem.moved' |
  'lineitem.deleted' | 'lineitem.undeleted'; 'collection.created' | 'collection.updated'; 'reload'.
  fn(e): e.eventName, e.source { isLocal, userId }, e.collectionGuid, e.recordGuid, e.lineItemGuid, e.type, e.status,
  e.trashed, e.getRecord(), e.getCollection(), e.getLineItem(). In a collection's plugin they're about that collection
  unless { collection: '*' }.
- 'panel.navigated' | 'panel.focused' | 'panel.closed': fn({ panel })
- 'page.open': fn({ pageId })
- 'present.start' | 'present.slide' | 'present.end': fn({ pageId, index, number, count, step, slide })
A handler that changes data in response to a change can call itself: check before writing.

## this.settings
Say what settings you have and Sage draws the form in Settings → Plugins and keeps the values.
- define([{ key, type, label, description?, default?, scope?, options?, placeholder?, min?, max?, step? }]) → this.settings
  type: 'text' | 'longtext' | 'number' | 'toggle' | 'select' (with options: [{ value, label }]) | 'color' | 'page' |
  'collection' | 'secret' | 'heading'
  scope: 'workspace' (default: one value for everyone) | 'user' (one per person, on all their devices) |
  'device' (this device only, never synced; removed when the person signs out, unless the workspace is
  kept only on this device). A 'secret' is always 'device'.
- get(key) → the value, or its default
- set(key, value) → boolean
- all() → { key: value }
- onChange(fn(values)) → { remove() }. When a value changes, on this device or another.

## this.storage
The plugin's own key-value store, kept with the workspace (synced, the same for everyone).
- get(key), set(key, value), remove(key), keys(), all()
- this.storage.user: the same, one per person. this.storage.device: the same, on this device only.

## this.slides
Any page presents as slides (page menu → Present). Plugins can start a presentation, follow it, dress it and reshape it.
- present(pageOrTitle?, { at?, slide?, rootId? }) → boolean; stop(); next(); prev(); goTo(number); isPresenting()
- current() → { deck, slide, index, number, count, step } | null
- getDeck(pageOrTitle?, options?) → Deck: { pageId, title, doc, options, slides: [Slide] }
  Slide: { id, blockId, layout, title, level, kicker, lines, images, notes, steps, part, hidden }
  layout: 'title' | 'section' | 'statement' | 'fact' | 'bullets' | 'quote' | 'code' | 'image' | 'gallery' | 'split', or one of yours
  a line: { id, type, text, status?, level?, lang?, url?, number?, step, children, media?, table?, widget?, quiet? }
  media: { kind: 'image' | 'video' | 'audio' | 'youtube' | 'vimeo' | 'frame', src, poster?, label? }; table: { head, rows, numeric, note? }
  images holds a slide's top-level pictures and videos (they stand beside or instead of its lines)
- getThemes() → [{ id, name, appearance }]
- registerTheme({ id, name, appearance?, vars?, css? }) → { remove() }. vars are custom properties set on the deck:
  --dk-bg, --dk-fg, --dk-dim, --dk-accent, --dk-line, --dk-code-bg, --dk-font, --dk-title-font, --dk-title-weight.
  css is for anything else, scoped with .deck[data-deck-theme="id"].
- registerLayout(name, (el, { slide, deck, index, step, live }) => cleanup?) → { remove() }. Draws slides whose layout
  is name. The element is 1280 × 720 less the slide's margins, scaled to wherever the slide is shown.
- shape((deck) => deck | void) → { remove() }. Called whenever the page changes; return a new deck to reorder, add or
  re-lay-out slides (set slide.layout to a layout you registered). Keep it fast and pure.
- rules → how a page becomes slides, as text

${SLIDE_RULES}

## this.agent (the in-app agent)
- registerTool({ name, description, inputSchema, run: async (args) => result }) → { remove() }. Available in Edit chat
  on an approved device. Use a unique name like my_plugin_summary. Sage reserves built-in names and keeps the first
  plugin to register a name. Background agents and remote MCP clients cannot run browser plugin tools.

## The plugin itself
- this.getGuid(), this.getName(), this.getWorkspaceGuid(), this.getConfiguration() ({ name, icon, description, custom })
- this.log(...), this.warn(...): written to the plugin's log in Settings → Plugins
- this.register(fn): run fn when the plugin unloads
- this.setInterval(fn, ms), this.setTimeout(fn, ms), this.listen(target, type, fn): cleared and removed on unload
- this.ws: the Workspace API; this.ws.broadcast(msg) / send(msg) / onMessage(fn) reach this device's other windows

## CollectionPlugin extras
- this.collection → { guid, name, getName(), getFields(), getRecords(), getAllRecords(), createRecord(title, props?) }
- this.properties.formula(label, ({ record }) => value): the value of a Formula property with that name
- this.properties.render(label, ({ record, value, el }) => void): draws a property's cell
- this.views.register(name, (ctx) => ({ onLoad(), onRefresh({ records, invalidatedGuids }), onDestroy(),
  onPanelResize(), onFocus(), onBlur(), onKeyboardNavigation({ e }) })): a view type; add it from a collection's + view menu.
  ctx: { element, getElement(), collection, getRecords(), getAllRecords(), getRecord(guid), openRecord(guid, { aside? }),
  openRecordInThisPanel(guid), openRecordInOtherPanel(guid), createRecord(title?), supportsCreateRecord(),
  getRecordTypeName(), getVisiblePropertyIds(), makeWideLayout(), makeNormalLayout(), setSortColumn(field, dir), isDestroyed() }
  invalidatedGuids is null on the first call (draw everything), then the pages that changed.
- this.views.getAll() / getByName(name) / getAllRecordsInView()
- this.addCollectionNavigationButton({ label, icon?, onClick }); this.setSidebarWidget(render)

## Not in Sage (accepted, and do nothing)
properties.customSort, properties.populateChoices, views.afterRenderBoardCard / BoardColumn / TableCell / GalleryCard /
CalendarEvent, customizeRecordTitle, customizeSidebarItems, this.window's desktop methods, onProtocolAction.

## Icons
Tabler icon names, with or without the ti- prefix: ti-rocket, checkbox, calendar (https://tabler.io/icons).
`;
