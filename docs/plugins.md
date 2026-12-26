# Plugins

How Sage's plugin system works, what it took from Thymer and from other apps, and what's still open. The reference plugin authors and agents read is `shared/sdk-docs.ts` (Settings → Plugins → SDK reference, and the `get_plugin_sdk_docs` tool). Written 2026-12-08.

## What Thymer's SDK is

Read from `thymerapp/thymer-plugin-sdk` (`types.d.ts`, 4,905 lines, labelled beta) and Thymer's docs on 2026-12-08.

- A plugin is a global class named `Plugin` extending `AppPlugin` or `CollectionPlugin`, with `onLoad` and `onUnload`.
- It gets `this.ui` (palette commands, status bar, sidebar, toasters, custom panels, `injectCSS`), `this.data`, `this.events` (`record.*`, `lineitem.*`, `panel.*`, `reload`), and for collections `this.properties` and `this.views`.
- Plugins aren't sandboxed: "plugins run in your signed-in app with the same access you have". Only workspace admins install them.
- **What the SDK doesn't have**, and what 10 community plugins do instead:

  | Missing from the SDK | What plugins do | Of 10 sampled |
  | --- | --- | --- |
  | Keyboard shortcuts | their own `keydown` listeners on `window` | 8 |
  | Settings and per-user storage | `localStorage`, or rewriting their own `plugin.json` | 8 |
  | Dialogs and overlays | elements appended to `document.body` | 6 |
  | Editor and menu hooks | `querySelector` on Thymer's DOM, `MutationObserver` | 7 |

Other systems provide exactly these: Obsidian's commands carry a rebindable hotkey and it has `Modal`; Logseq and VS Code generate a settings form from a schema; Obsidian and VS Code remove registrations automatically; Logseq runs each plugin in its own frame.

## What Sage's host does

`src/plugins/`: `host.ts` (loading, review, safe mode, errors, registries), `api.ts` (what a plugin is handed), `records.ts` (pages, lines and properties as plugins hold them), `settings.ts`, `Surfaces.tsx` (dialogs, overlays, pick lists), `install.ts`, `starters.ts`. The manager is `src/ui/PluginsTab.tsx`.

- **Thymer's plugins load as they are**, more fully than before:
  - Panels have Thymer's methods (`getElement`, `setTitle`, `navigateTo`, `navigateToCustomType`, `getActiveRecord`). `createPanel()` returns a panel and can be awaited.
  - `events.on` returns an id that `events.off` takes, and emits real `record.*`, `lineitem.*`, `collection.*`, `panel.*` and `reload` events with Thymer's payload.
  - Lists Thymer returns as promises work used directly or awaited (`both()` in `records.ts`).
  - Custom views get the whole view context and all seven hooks, and `onRefresh` says which pages changed.
  - `export class Plugin`, `setSegments`, `getConfiguration().custom` and `saveConfiguration` work.
- **What Thymer leaves to plugins, the host does:**
  - *Shortcuts.* A command's `shortcut` is bound (TanStack Hotkeys). One that Sage or an older plugin already uses is refused and the plugin's log says why. A shortcut needs ⌘/Ctrl or Alt.
  - *Menus.* `addPageMenuItem` and `addLineMenuItem`, each with a `when`.
  - *Dialogs.* `openModal`, `openOverlay` and `pick`, framed, closed and focused by the host.
  - *Settings.* `this.settings.define([...])` and Sage draws the form. Each setting says where its value lives: the workspace, the person, or the device.
  - *Storage.* `this.storage`, `.user` and `.device`.
  - *Code blocks.* `registerCodeBlockRenderer('mermaid', …)` draws a language's blocks on the page and on slides.
  - *Not in answers and comments.* A model can write those, so a macro there shows as text, and a drawn block in a page they embed becomes a link to it. Drawing either would run the plugin with whatever the model wrote.
  - *Presentations.* `this.slides` ([presentations.md](presentations.md)).
  - *Lifecycle.* `this.register`, `this.setInterval`, `this.setTimeout`, `this.listen` are cleaned up on unload.
- **A plugin that throws hurts only itself.** Every callback runs through `host.guard`. An error goes to that plugin's log, shows on its row, and toasts at most once a minute per plugin. A failing view, panel, macro or code renderer says so where it would have drawn.
- **Each plugin's row says what it adds** (commands with their keys, menu entries, macros, views, themes, agent tools), its state, its settings and its log.
- **Agent tools run in Edit chat on the approved device.** Built-in names are reserved. If two plugins register the same normalized name, the first keeps it. Disabling or replacing the plugin also blocks calls a chat turn prepared before that change. [The authoring skill](../skills/sage-create-tool/SKILL.md) includes a working tool and its Settings form. Use [personal connections](agent-tools.md) for scheduled integrations.
- **Load order is the same on every device** (oldest plugin first), and a name two plugins both want (a shortcut, a macro, a panel type, a code language, a deck theme or layout) belongs to the one that took it first. The other's log says so.
- **A plugin that has unloaded can't leave things behind.** If its `onLoad` was still waiting on something when it was switched off or reloaded, what it registers afterwards is taken straight back.

## Review before it runs

Plugin code is synced to every member and runs with each member's access, so one member (or an agent) can put code in front of another.

- **Approval is local.** Enable a plugin for the workspace, then review its saved JavaScript and CSS in Settings → Plugins and choose **Run on this device**. This also applies to collection plugins and plugins you wrote. A remote agent's saved plugin starts switched off.
- **Each version needs approval.** The browser remembers a SHA-256 digest of the pair of strings for this account, workspace and plugin. The review button checks that the saved code still matches what was displayed. Earlier approvals require a new review. Synced author fields cannot grant permission.
- **The workspace's custom CSS is reviewed the same way** (Settings → Appearance). CSS can hide or cover the review itself, so another member's isn't drawn until you've chosen **Use on this device** in Settings → Plugins. What you apply yourself is approved on the device you apply it from, unless you started from a version you hadn't approved. The last 10 approved versions stay approved, so undoing a change doesn't ask again. The review says when CSS loads more CSS with `@import`, since what's at that address can change afterwards. The host tracks it as `workspace:css`, and the app draws it (`Shell.tsx`), so it's there from the first paint and comes after every other style.
- **Approved code is trusted.** It runs with your browser's access to Sage, including other workspaces and browser storage. Review all code before approving it. Reload older tabs after upgrading.
- **Field formulas use a restricted expression interpreter.** Arithmetic, comparisons, conditionals, logical operators, `record.number/text/choice/date` and selected Math functions work. Other JavaScript expressions show `#ERR`. For custom logic, use a reviewed collection plugin.

## When a plugin misbehaves

- **Safe mode.** `?safe_mode=yes` (Thymer's spelling) or `?plugins=off`, or the button in Settings → Plugins, starts the tab without any plugin code or custom CSS. It lasts for the tab.
- **A plugin that hangs the tab.** The host notes which plugin it's loading and clears the note when loading returns. A note still there at the next start means the tab never came back: that plugin is left off on that device until *Try again*, or until its code changes.

## Installing

`install.ts` reads a GitHub repository or folder, a `thymer-plugin.json` manifest, or a `plugin.json` with `plugin.js` beside it, within Thymer's size limits. Nothing fetched is run: it's saved switched off. A plugin with a source can be checked for an update. Collection plugins are recognised and declined with where their code goes.

## Open decisions

These change what the product does, so they're the owner's.

1. **Should only admins change plugin code?** Thymer says yes. It would need the workspace's Durable Object to refuse writes to `plugin` entities and to a collection's `code`/`css` from members who aren't admins (`worker/workspace-do.ts`, where reader writes are refused today).
2. **Sandboxing.** Logseq's model (each plugin in a frame, talking by messages) would make plugins safe to install from strangers, at the cost of the direct DOM access Thymer plugins assume. A second, sandboxed plugin type could sit beside this one.
3. **A plugin directory.** Thymer lists 82. Sage installs from an address; a curated list would be a small page of manifests.

## Not in Sage

Accepted and ignored, so plugins that call them still load: `properties.customSort`, `properties.populateChoices`, the `afterRender…` hooks on built-in views, `customizeRecordTitle`, `customizeSidebarItems`, the desktop window API and `onProtocolAction`. `this.ws.broadcast` reaches this device's other windows only.
