# Sage

Sage is a local-first outliner for notes, tasks and a daily journal. People and agents work in the same workspace, synced through Cloudflare Durable Objects.

[Sign up with GitHub](https://sage.tk.gg) · [Run on your Cloudflare account](docs/setup.md#deploy-your-own) · [Try locally](docs/setup.md#run-it-locally)

Use the same code for open GitHub registration or private Cloudflare Access sign-in. The [setup wizard](docs/setup.md) can create D1 and KV after confirmation. Administrators can adjust storage, upload, workspace and AI limits in **Settings → Instance** and see which services are configured.

[Workspace encryption and recovery](docs/encryption.md) · [Contribute](CONTRIBUTING.md) · [Report a security issue](SECURITY.md) · [MIT licence](LICENSE)

## Get started

**Use an existing site.** Open [hosted Sage](https://sage.tk.gg) or your own site in a browser. To connect a terminal to hosted Sage, run `npx @mattietk/sage@preview connect`. See the [CLI guide](docs/cli.md#connect) to choose a different server.

**Host your own site.** You need Node.js 24, npm and a domain on Cloudflare. The first command prints an offline plan. The second starts guided setup.

```sh
npx @mattietk/sage@preview setup --plan
npx @mattietk/sage@preview setup
```

The [installer](docs/setup.md#deploy-your-own) asks before creating Cloudflare resources or deploying. Save the recovery key and operator directory securely. Each site has separate accounts and data. The Worker can decrypt synced content for authorised users and agents.

**Try Sage locally.** You can [run a sample workspace](docs/setup.md#run-it-locally) without a Cloudflare account. Use synthetic data on a trusted network. Sample sign-in grants access to anyone who can reach the dev server.

The [interactive demo](https://sage.tk.gg/#product), [guides](https://sage.tk.gg/guides) and [hosting options](https://sage.tk.gg/#hosting) are part of the public homepage. Returning users go straight to their workspace at `/`. To preview the homepage locally, run `SAGE_DEV_HOME=on npm run dev` and open `/#guides` or use a fresh browser profile.

## Working in Sage

- **Outliner by default (like Logseq), documents when you want.** Every line is a block with a bullet. Tab and Shift+Tab move a block *with its children*, a click on a bullet zooms in, Esc enters block selection (typing or pasting then replaces the selected blocks, starting at the depth of the first), and blocks can be dragged (hold ⇧ to transclude). Any page can switch to *document mode* to hide bullets for long-form writing.
- **Block references and embeds as text:** `((id))`, `{{embed [[Page]]}}`, `{{embed ((id))}}`, and live queries with `{{query @todo @overdue}}`.
- **Logseq-style journal:** today on top, earlier days below in one scroll, with Thymer's *Upcoming* tasks at the top.
- **Linked and unlinked references** on every page, plus "linked from properties".
- **Agents are first-class collaborators.** They connect over a remote MCP server (OAuth or API token), show up in presence, and every edit is attributed to them. You can review an agent's edits per page and revert them in one click.
- **Accounts with social login, private by default.** Sign in with GitHub (Better Auth; more providers are a matter of credentials). Everyone's workspaces are their own until they invite someone. Cloudflare Access can sit on top and replace accounts for an organisation.

## Features

- Collections with properties (text, number, choice, date, user, page link, tag, URL, file, image, checkbox, formula), plus dynamic collections across several sources. A collection can have a template: the properties and text every new page in it starts with, however it's created.
- Views: table (TanStack Table), board (drag between columns), list, gallery, calendar, and plugin-defined custom views.
- The Thymer query language: `@todo @overdue`, `@Projects.Status="In progress" @page`, `@due <= today`, `#tag/`, AND/OR/NOT, and `@sort=due` (or `modified`, `title`, a property, `:desc`) to order the results. It powers search, live queries, view filters, Related, Upcoming, MCP and the CLI.
- **Archive** finished pages (page menu, a table, list or board row, the palette, or `archive_page` for agents), with an Undo toast. An archived page leaves the sidebar, jump-to and `[[` (unless nothing else matches, then it shows under *Archived*), collection views (View options → *Show archived pages*), Tasks, Upcoming, Related and every query, which gain `@archived`. Links, property chips and backlinks still reach it, quietly styled, and its page says it's archived with an *Unarchive* button. Search (⌘⇧F) has *Include archived*. Sub-pages go and come back with their page; journal days can't be archived.
- Tasks with flags (`[!] [>] [?] [|] [$] [^] [*] [x] [c]`), due dates (`@next friday`), mentions, and scheduling onto the journal (⌘⇧J).
- Inline calculations: `` `hours = 40` `` and `` `hours * rate =` ``.
- WYSIWYG block editing with **Lexical**: `[[`, `((`, `#`, `@` and `/` menus, markdown shortcuts (`# `, `[] `, `> `, `1. `, ```` ``` ````, `---`), and paste of whole outlines. Links, page links, tags, dates and references work the same in the line being edited as in the rest of the page, right-clicking a link opens, edits (text and address), copies or removes it, and every chip opens in a side panel with ⌘-click or a middle-click and has a right-click menu of its own.
- Panels side by side (the mouse's back and forward buttons step the panel under the pointer), focus mode, command palette (⌘P), jump-to (⌘K), search (⌘⇧F), and a tasks overview. Jump-to ranks names by how they match (whole name, start, a word's start, every word in any order, initials last), offers today's journal from the first letters of "today", and learns what you pick for what you type, on the device (`shared/jump.ts`). The `[[` `((` `#` `@` menus and the page pickers match with the same rules and mark the parts of each row that matched; with no page to jump to, Enter searches rather than making a page.
- **Long pages and their structure.** *Outline* (⌘⇧O, or the page menu) lists a page's headings (or its top-level lines), filterable, marks the section you're reading, and a pick unfolds, scrolls to and flashes that line. *Collapse all*, *Expand all* and *Fold to level 1–3* (page menu → *Fold…*, or the palette) are one undo step each. A line or a block selection can **move to another page** (*Move to page…* in the line's menu, also under the phone editing bar's *More*), keeping its ids so `((references))` to it still work, or **turn into a page**: its text becomes a sub-page's title, its children the body, and `[[Title]]` takes its place. Zooming in and out (Alt+↓ / Alt+↑, a bullet, the breadcrumbs) keeps the line you're editing and your place on screen. Pages can move under another page (never under one of their own sub-pages), back to the top level, or be duplicated with or without their sub-pages.
- **Tables edited in place** (`/table`, or paste one from a spreadsheet, a web page or Markdown): click a cell to select it and type, or click again to edit it. Arrows, Tab, ⇧-selection, copy and paste of cells, and menus for rows and columns work as in a spreadsheet. **Sort** by a column, or **filter** by its values, words, numbers or dates (the arrow beside its name): a filter only hides rows. Right-click to **comment** on a cell or the whole table. Cells hold links, tags, dates and formatting. *Copy table as* gives Markdown, CSV or cells.
- **Present any page as slides** (page menu → *Present*, ⌘⌥P, or *Present from here* on a line; [docs/presentations.md](docs/presentations.md)). There's nothing to mark up: headings start slides, or top-level lines do on a page without headings; a line alone is a statement; a divider ends a slide; a folded line keeps its children off; a line starting `Note:` is the speaker's notes, and `#skip` leaves a line out. Layouts follow what's on the slide (an image or video beside text, a figure like 42%, a quote, code), text is fitted to each slide, and a long slide is continued on the next. Slides carry what the page does: uploaded video and sound, `{{youtube}}` / `{{video}}` / `{{iframe}}` embeds, charts (a ```` ```chart ```` block of `label: value` rows or CSV, or `query:` and `by:` to count pages live), tables (a ```` ```csv ```` block, or lines typed as `| cells |`), `{{query}}` results (pages as a table of their properties) and `{{embed}}`s. Charts and tables are drawn on the page too. A video plays on the first press of Next. The speaker view opens in a second window (notes, the next slide, a timer), there's an overview of all slides, step-by-step reveals, four themes, a laser pointer, clicker keys, and Print saves a 16:9 PDF. Edits by others and by agents show live on the slide that's up. Agents check a deck with `get_slides`.
- **Plugins** in JavaScript, compatible with Thymer's `AppPlugin` / `CollectionPlugin` ([docs/plugins.md](docs/plugins.md)). Beyond Thymer's SDK they can add commands with shortcuts, page and line menu entries, slash commands, `{{macros}}`, renderers for code blocks (a ```` ```mermaid ```` block as a diagram, on the page and on slides), dialogs and pick lists, deck themes and slide layouts, settings (declared by the plugin, drawn by Sage, kept per workspace, person or device) and **tools for the AI agent**. A plugin that throws hurts only itself and has a log. Each version requires local approval in Settings → Plugins, including code written by agents. Use `?safe_mode=yes` to start without plugins.
- The **in-app agent** (⌘⇧A) has three modes. **Read only** answers in chat. **Suggest** can also leave new comments with proposed edits for you to accept. **Edit** (the default) can change your workspace and use enabled plugin tools. This browser remembers the choice across conversations. Stop a reply to change modes. Retrying can narrow access but never widen it. Every mode can read across your workspace. These controls apply only to chat tools. Background agents and MCP keep their own access. The model loop runs in the Worker (TanStack AI over AG-UI; Workers AI by default, OpenAI or Claude with your own key), and the tools run in the browser on your device's copy, so the agent's edits are local-first, attributed and undoable. In chat and background activity, each tool call adds a cell to the progress bar. Cells fill as results arrive. Failed calls turn red and the bar shows the failure count. Expand the bar to inspect individual calls, arguments and results. The answer stays visible when the bar is collapsed.
- **Comments** beside the content, for people and agents ([docs/comments.md](docs/comments.md)). A thread is about a line, some words of a line, or a page, and never changes it: the line's text, markdown, history and every query read the same with or without comments. Select words and press ⌘⌥M, hover a line for the marker in the page's margin, or use *Comment* in a line's menu. Threads sit in the margin beside their lines, the one in focus level with its line; the margin collapses to a strip of markers (who commented, on which line), and a marker opens it again. With two pages side by side the page narrows to make room; on a phone a line's threads open in a sheet. The margin never opens by itself, so the page only moves when you move it. The words a thread is about stay tinted while the line is edited, and are found again after edits around them; if they're edited away the thread stays on its line and shows what it was written about. A comment can carry a **suggestion**: a replacement for the quoted words or the whole line, which *Accept* applies as an ordinary undoable edit. Comments are written in the line editor (`[[`, `((`, `#` and `@` complete), can be edited or deleted by their author, and are resolved rather than removed. Agents use the same threads (`list_comments`, `add_comment`, `resolve_comment`), and `get_page` carries a page's open threads.
- **HTML Artifacts** (`/artifact`, `create_artifact` / `update_artifact` agent tools, `record.createArtifact` / `line.updateArtifact` in plugins, `@artifact` queries): interactive self-contained HTML widgets rendered in sandboxed iframes (`sandbox="allow-scripts"`, isolated from the app origin) that inherit Sage's theme variables, with an inline Code/Preview editor, fullscreen view, Markdown round-trip (```` ```artifact Title ````), and live slide rendering (`src/ui/rich/ArtifactView.tsx`).
- **Quick Capture & iOS Shortcuts:** on mobile, a floating **+** button taps to append a timestamped note to your default capture destination (Today's Journal by default) and long-presses to pick Today, Tomorrow, Next Monday, New Page, pinned or recent pages (`src/ui/QuickCapture.tsx`, `shared/capture.ts`). Installed as a PWA, Sage registers as a Web Share Target (`/capture`); Siri, Apple Shortcuts, Raycast and `sage capture` post straight to `POST /api/v1/capture` even when the app is closed.
- **Android app** ([docs/android.md](docs/android.md)): one app for hosted Sage and your own server, with accounts or Cloudflare Access. It signs in through the phone's browser, opens without a connection after the first time, and takes text shared from other apps. Build it from `android/`.
- **Workspace Rewind, Pause Syncing & Diagnostics (`/diag`):** admins and owners can preview and roll a workspace back N minutes from the op log and undo the last rewind with Merge or Discard (`shared/rewind.ts`, Settings → Data, `/diag`). The sync popover adds *Pause / Resume syncing* (airplane mode) and *Download attachments* for offline prefetching (`src/ui/SyncDetails.tsx`). A standalone `/diag` (`/diag.html`) page provides Safe Mode, Service Worker reset, local IndexedDB inspection/wipe, and Rewind even if the main bundle fails (`worker/diag.ts`).
- **Page history** (page menu → *History…*): a strip of versions above the page, each mark as tall as the change it made, with a gap at each new day. Hover, click, drag or use the arrow keys to read the page as it was, with what that version added, edited and deleted marked. *Restore this version* puts it back in one undoable step.
- **Files** (sidebar, beside Trash, or the palette): everything uploaded to the workspace, with its size, when and by whom, the total space, and where each file is used. *Used in N* lists the pages and lines and goes to one; *Unused* finds what nothing uses any more (a page in the trash still counts), and only that can be deleted, one at a time or several at once, after one confirmation that names how many files and how much space. Images, documents and unused files can be shown on their own, searched by name and sorted by name, type, size, date or use. Right-clicking an image or file line offers *Open*, *Download*, *Copy link* and *Show in Files*, and search finds a file line by its file's name. Where a file is used is worked out on the device from its copy of the workspace (`shared/fileUsage.ts`); the server checks the same before it deletes (`worker/files.ts`).
- **Files and images** (paste, drop, `/image`, file and image properties, page banners) appear where they'll land at once, with the upload's progress, Retry and Remove if it fails, and a calm "uploading from another device" for other members. A file attached offline waits on the device, through a reload, and goes when the network is back. Files over 25 MB are refused before anything is sent. A file dropped anywhere on a page goes at its end, and a drop elsewhere can't navigate away from Sage. Images keep their box while they load, and load as they scroll into view (`src/client/uploads.ts`).
- **The trash** (sidebar → *Trash*): everything trashed, newest first and grouped by day, found by title or collection and narrowed to a collection or to who trashed it. Tick rows (Shift extends, *Select all* respects the filter) and restore them at once; ↑/↓, Space and Enter work too. Each trash action says so with *Undo*. A page with sub-pages asks once whether they go too, and restoring it offers them back. A link or property chip to a trashed page keeps its title, looks quieter, and opens the page with its Restore banner rather than making a new page. Restoring says when a live page has taken the title. Nothing is deleted for good. Pages and collections record `trashedAt` and `trashedBy` in the same write as `deleted`.
- Themes (light, dark, paper, phosphor) and custom CSS.
- **Usage analytics without personal data** in Workers Analytics Engine. It counts which features, tools and agent apps get used, plus a short `intent` each MCP tool call gives ("weekly review"). It records no names, emails, ids, content or IP addresses, and people are counted under a salt that changes daily and is then deleted. Anyone can switch it off for themselves and their agents (Settings → Account), and Global Privacy Control and Do Not Track are honoured ([docs/analytics.md](docs/analytics.md)).
- **Import from Thymer, Logseq and Obsidian** (Settings → Data), from a ZIP or a folder; the files say which app they came from. Each shows a preview first, importing again later updates in place without duplicating anything, and a report lists what didn't map ([docs/imports.md](docs/imports.md)).
  - **Thymer:** a Markdown Export ZIP or a Markdown Mirror folder becomes collections (properties, choices, views), pages with their properties, outlines with task flags, links, journal days and attachments.
  - **Logseq:** a graph becomes one collection whose properties are inferred from the pages. Journals become journal days, and links to a day become dates. Markers and priority A become task flags; SCHEDULED, DEADLINE and LOGBOOK clocks become scheduling, due dates and time in progress. Block references, embeds, namespaces (as sub-pages), aliases and simple queries come across too.
  - **Obsidian:** each top-level folder of a vault becomes a collection, with deeper folders as pages that hold their notes. Frontmatter becomes typed properties and daily notes become journal days. Notes are outlined under their headings, with wikilinks, `^block` references, embeds, callouts, tags, tasks (including the Tasks plugin's dates) and attachments.
- **A tutorial to start with.** A new workspace opens on today’s journal, with three things to try and a link to *Start here*: eight short lessons in a *Tutorial* collection, each ending in tasks to try, with a *Books* collection to practise on. **Settings → Data** removes it again, and adds or removes the **sample data** used to try features, test changes and demo the agents: a fortnight of meetings written as notes under people's names in the journal (four of them today), a *People* collection with a running note on each person (their goals, what they expect from you, open loops as references to the tasks in those meetings, a timeline), a *Projects* board, a *People summarizer* background agent that keeps those notes up to date (off; press *Run now*), notes and a plugin. Its dates are relative to the day it's added. Everything a set creates is marked (`seed` on the entity), so removing it keeps what people wrote: its pages go to the trash, its journal lines are deleted, and people's own pages and lines stay. **Start over** in the same place moves every page to the trash and clears the journal (`shared/seed/`).
- **Background agents** (Settings → Agents & API → *New background agent*, **+** on the *Agents* collection, or the palette): pages in the *Agents* collection whose text is the job, with a schedule ("weekdays at 8:30", "every 2 hours") in their own time zone. Each runs in its own Durable Object on pi-durable (Agents SDK `PiHarness`) and Workers AI or server-funded OpenAI, survives deploys and evictions mid-run, remembers earlier runs, and can be run or messaged from its page. A personal agent keeps its instructions, permissions and results private. Choose **Run in background** in chat to send a draft to one. Every writer can configure, edit and run a traditional workspace agent page. It acts as the workspace's owner, so “my journal” means the owner's, and the workspace's agents share a daily AI allowance of their own. The page's *Activity* shows each run's answer, opens to its steps (the model's thinking, tool calls, answers), each of which opens to the whole thought or the call's arguments and result, and a run's *Full log* adds the prompt and every model request (time, tokens, why it stopped) and can be copied as text for debugging.

- **Shared agents.** Choose **Share** on a saved personal agent and publish reviewed instructions. Grant View, Run or Edit to members or the whole workspace. Editors can suggest updates for owner approval. **Run for me** uses your own tools and private history. **Run for workspace** needs separate admin approval and shows results to everyone. Existing jobs keep their reviewed version until updated.
- **Saved recipes.** Choose **Tools → Add recipe** on a personal agent to check open GitHub pull requests or releases across selected repositories. Review the connection, fields and limits before saving. The same recipe format works with chat's own permissions under **Settings → Connections**.

See [durable execution](docs/agent-execution.md), [sharing and copying](docs/agent-sharing.md), [tool coverage and search](docs/agent-tools.md) and the [create-tool skill](skills/sage-create-tool/SKILL.md).

## Architecture

```
browser (React + Lexical + TanStack)                 Cloudflare
┌───────────────────────────────┐        WS         ┌──────────────────────────────────┐
│ Store (in-memory, indexes)    │ ◀───────────────▶ │ WorkspaceDO (one per workspace)  │
│ IndexedDB replica + outbox    │  ops / states     │  SQLite: entities + clocks,      │
│ Workspace API ─ undo/redo     │                   │  op log (history, revert)        │
│ plugin host · agent           │                   │  same Store + Workspace + tools  │
└───────────────────────────────┘                   ├──────────────────────────────────┤
     agents ── MCP (OAuth/token) ── Worker ────────▶│ DirectoryDO: people, workspaces, │
     CLI    ── REST (/api/v1)  ──────────┘          │  memberships, access rules, tokens│
                                                    └──────────────────────────────────┘
```

- **One data engine, two runtimes.** `shared/` is isomorphic. `Store` holds entities (collections, pages, blocks, plugins, settings) with a **hybrid logical clock per field**, and merges are last-writer-wins per field. That makes sync commutative and idempotent: devices can be offline for any length of time and still converge. Moves that only clash once they meet, such as A under B on one device and B under A on another, would hide both lines, so the workspace DO takes the later one back.
- **Local-first.** The app boots from IndexedDB and works with no network. Edits go into a durable outbox, and a service worker caches the app shell. A tab left open across a deploy offers to reload when a new version is live (`src/client/version.ts`). You can even use it with no account at all (a "this device" workspace) and upload it to the cloud later.
- **Sync.** The client sends `hello(since=seq)`, the DO streams back changed entity states, and both sides exchange ops. Hibernatable WebSockets carry presence too, including agents.
- **Agent tools** (`shared/tools.ts`) are defined once and run everywhere: the MCP server and background agents (through the workspace DO), the REST API and CLI, and the in-app agent in the browser.
- **Two agent harnesses.** The in-app chat is TanStack AI (AG-UI; tools run on the local replica). Background agents run in a separate pi-durable `BackgroundAgentDO` per installation. The Agents SDK `Scheduler` wakes it. A workspace page supplies live instructions. A published job loads its approved version and verifies access before inference and tools.
- **Text storage** is plain markdown per block (`[[Page]]`, `((id))`, `#tag`, `@2026-10-27`, `@handle`), so agents and exports read it naturally. Page markdown includes ` ^blockId` suffixes so agents can edit precise lines and push whole files back.

## Accounts and workspaces

People sign in with an account: [Better Auth](https://better-auth.com) on D1 (`worker/auth.ts`), with GitHub as the login method. Better Auth owns the user, session and linked-account tables (`migrations/`); Sage's own idea of a person (handle, workspaces, roles, API tokens) lives in the DirectoryDO, linked to the Better Auth user.

- **Login methods** switch on when their credentials are set: `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET`, and likewise `GOOGLE_…`, `GITLAB_…`, `DISCORD_…`, `MICROSOFT_…` (`worker/auth.ts`). Each needs an OAuth app whose callback is `https://<host>/api/auth/callback/<provider>`.
- **Isolated by default.** A person's first sign-in creates a personal workspace that only they can open. Others join only by invitation (Settings → Members & access). An email invitation matches only a *verified* email and waits for that person to accept or decline it in Settings → Account. Until they accept, the inviter can’t tell whether the address has an account. Sage doesn’t send an email about it. An existing person is linked to a new login only through a verified email.
- **Several ways to sign in, one person.** A person can have more than one sign-in: a GitHub account and a Cloudflare Access identity, say, each with its own email (Settings → Account → Ways to sign in; `logins` in the DirectoryDO). A sign-in is found by its own id, and invitations match any of the person's verified emails. Linking is explicit. When a browser carries two sign-ins at once (an account session behind Access), the one that already belongs to someone leads, and Settings offers to link the other. If the other already made its own account (an agent that signed in through Access first), linking can merge that account's workspaces and tokens in. A sign-in can be removed, but not the last one or the one in use.
- **Roles:** admin, member or reader. Readers are read-only: the shared Workspace API refuses writes in the browser, and the server rejects them.
- **When someone is removed from a workspace**, the copy on their device is deleted the next time Sage checks their account there, with any edits that hadn’t synced. A device that stays offline keeps its copy until it reconnects. Removal can’t take back anything they exported or copied.
- **When a session ends**, the local copy keeps working and the app asks you to sign in again to sync. "Use without an account" keeps a workspace on the device only; it can be uploaded after signing in.
- **Agents** connect over OAuth (the consent screen signs you in to your account) or API tokens. An agent can never do more than the person who authorised it (reader ⇒ read-only).
- **Delete a workspace** (Settings → Members & access, owner only; a workspace kept only on this device too), behind two confirmations: what goes, then typing its name (the server checks it too, however a phone curled its quotes). It goes for everyone in it: its data, files and background agents are wiped, and its API tokens and agent connections end. Devices that had it open move to another workspace; someone left with none gets a fresh one with the tutorial.
- **Reset or delete the account** (Settings → Account), each behind two confirmations: a summary of what goes, then typing your handle (the server checks it too). Both delete the workspaces you own, for everyone in them (their Durable Objects, files and background agents are wiped), remove you from the others, and end your API tokens and agent connections. *Reset* keeps your login, so the next request makes a fresh account with a new workspace and the tutorial. *Delete* also removes its logins (each Better Auth user, with its sessions and linked accounts); signing in again later starts a new, empty account. Behind Cloudflare Access only reset is offered, since Access decides who has an account.

**Schema changes:** after changing `worker/auth-schema.ts` (plugins, extra fields), run `npm run auth:migration` to generate the next migration, then `npm run db:migrate` (and `npm run db:migrate:local` for dev).

### Cloudflare Access (optional)

The private deployment requires a hostname-based Cloudflare Access application covering the app and its WebSockets. The Worker checks the signed assertion against the team domain and the audience for that hostname. Access signs people in directly. Only Access users can admit a whole email domain, an Access group, or everyone the policy admits; people who match join without being asked. On the public deployment, people sign in with GitHub and invite individuals by email.

Turning Access on in front of existing accounts: open the app in a browser that's still signed in to your account, pass Access, then link the Access sign-in in Settings → Account. Otherwise an Access identity whose email differs from the account's becomes a new, empty person, which is also what an agent signing in through Access would reach.

Agents behind Access connect one of two ways:

- **Sage's own OAuth (the default).** Bypass `/mcp`, `/oauth/*`, `/.well-known/*` and `/api/v1/*` in Access so MCP clients do OAuth with Sage. The consent screen at `/authorize` stays behind Access, so the person signs in with Access, then picks a workspace and access level there.
- **Access as the OAuth server (Managed OAuth).** Turn on *Managed OAuth* in the Access application's advanced settings, and take `/mcp` and `/.well-known/*` out of the Bypass policy (keep `/api/v1/*`). Access then answers the client's discovery, signs the person in with the organisation's identity provider, and checks its policies on every request. Sage requires a separate grant for the verified client ID. See [Managed OAuth setup](docs/mcp.md#behind-cloudflare-access-access-as-the-oauth-server). Use API tokens with `/api/v1`.

## Develop

To run Sage locally or deploy your own copy, start with [docs/setup.md](docs/setup.md).

Local secrets go in `.dev.vars` (gitignored): `BETTER_AUTH_SECRET` (any random string, e.g. `openssl rand -base64 32`) and a GitHub OAuth app for development (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`; callback `http://localhost:5173/api/auth/callback/github`).

```sh
npm ci
npm run db:migrate:local   # accounts tables in the local D1 (the dev server's state, .cloudflare/state)
npm run dev        # cf dev (Vite + workerd, Durable Objects locally)
npm test           # vitest: sync convergence, outliner ops, query language, markdown
npm run typecheck
# After following the setup guide for your own installation
npm run instance:check
npm run deploy -- --dry-run
```

The in-app and background agents default to [DeepSeek V4.1 Flash](https://developers.cloudflare.com/workers-ai/models/deepseek-v4.1-flash-1214/). Pick another model in Settings → AI or on an agent’s page. A retired choice uses the current default.

For **OpenAI** chat, sign in and choose [GPT-6 Luna](https://developers.openai.com/api/docs/models/gpt-6-luna) or [GPT-6.1 Terra](https://developers.openai.com/api/docs/models/gpt-6.1-terra) in Settings → AI. Luna has the [lower token price](https://developers.openai.com/api/docs/pricing). Reasoning effort defaults to Low. Choose None, Low, Medium, High, Extra high or Max in chat settings or on each OpenAI agent’s page. Higher effort can take longer and use more tokens.

For personal chat billing, open **Settings → AI**. Check [ChatGPT credit eligibility](https://help.openai.com/en/articles/20001626-api-credits-benefit-for-eligible-chatgpt-subscriptions) or [Claude credit eligibility](https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans) with the provider. Claim any credits there, then create an [OpenAI](https://platform.openai.com/api-keys) or [Anthropic](https://platform.claude.com/keys/api-keys) API key in the appropriate organization. Usage beyond credits can incur charges.

Confirm how Sage sends the key and save. Each chat request sends the matching key through the Sage Worker to the provider, including tool follow-ups. The Worker uses it for that request only. A rejected personal key never triggers an automatic retry with a server key. Sage stores the key in this browser’s local storage for this account. Use a trusted browser and trusted plugins, since code running on the same origin can read it. Choose **Remove** or sign out to forget it here. Revoke keys at the provider to disable them everywhere. Older Claude keys without an account must be entered again or removed.

**Background agents** can use OpenAI only with the deployment’s `OPENAI_API_KEY` Worker secret. They run while every browser is closed. Their synced model choice carries no credential. Without the secret, choose Workers AI on the agent page. Both runtimes send the conversation, instructions and tool data to the selected provider. OpenAI requests set `store: false`. See [OpenAI’s data controls](https://developers.openai.com/api/docs/guides/your-data) for retention details.

The following are defaults. Instance administrators can [change the limits](docs/setup.md#5-manage-this-instance) without redeploying.

Public accounts get **10 included model requests per day** for chat, across all workspaces. Settings → AI shows how many remain. **Each workspace has another 10 per day** for its background agents, whoever set them up, shown on each agent's page. Deleting a workspace and making a new one doesn’t add more that day, and neither does resetting or deleting the account: the day’s counts, and nothing else, are kept until midnight UTC under salted hashes of its sign-ins and verified emails. Allowances reset at midnight UTC. Each attempt counts, including retries and requests that send tool results back to the model. A run can stop partway through, keeping any edits already made. Local tool execution, MCP and REST tools use no allowance themselves. Private deployments default to unlimited requests. Personal OpenAI and Anthropic keys are exempt from server allowances. Server-funded OpenAI and Claude calls count.

An account on the public deployment can own **3 workspaces**. Workspaces shared by other people and ones kept only on a device don’t count. Deleting one makes room. An account that already owns more keeps them but can’t add another.

**File storage** defaults to 100 MB per workspace owner across all their workspaces on both deployments. The Files view shows owners the total. Collaborators’ uploads count toward it. The 25 MB single-file limit still applies. Existing files count and remain readable even above the cap. Deleting unused files frees space.

Set the build environment variable `SAGE_FILE_QUOTA_MB_OVERRIDES` to a JSON map of Sage person IDs to whole MB, for example `{"u_example":500,"u_another":0}`. Zero disables new uploads. Get the ID from **Settings → Account**. An absent or invalid override keeps the instance limit. Each MB is 1,048,576 bytes.

Production uses [encrypted SQLite](docs/encryption.md). The optional R2 backend uses the same allowance. Keep any R2 bucket private so that downloads go through Sage’s membership and origin checks. A file URL works in Sage or as a direct authenticated visit. Other sites cannot embed it.

The agent uses the `AI` (Workers AI) binding; local dev calls the real service (`SAGE_DEV_AI=off npm run dev` starts without it). Optional Worker secrets `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` fund chat for people without personal keys. Only enable these on a deployment where you intend to cover that cost.

To try the optional Cloudflare Access mode locally, emulate it; every request is then signed in as this identity:

```sh
SAGE_DEV_ACCESS=on SAGE_DEV_EMAIL=grace@example.com SAGE_DEV_NAME="Grace Hopper" SAGE_DEV_GROUPS=eng,design npm run dev
```

The emulated identity is a browser sign-in. To test local MCP, create an API token under Settings → Agents & API and provide it as a bearer token.

## Connect an agent

Use `sage` as the connector name for voice commands. You can rename an existing connection in clients that support it. Keep the same URL, workspace and access level.

- **claude.ai / Claude Desktop:** add a custom connector with URL `https://<host>/mcp`, then sign in to your Sage account and pick a workspace and access level.
- **Claude Code:** `claude mcp add --transport http sage https://<host>/mcp`
- **Behind Cloudflare Access with Managed OAuth** use the URL in Settings → Agents & API. On first connection, compare the five words in your MCP client with the pending request under Settings → AI in that workspace. Only if you started the connection and all five words match, choose an access level, click **Verify** and reconnect. Requests expire after 24 hours. Revoke access under Settings → Agents & API.
- **Token:** Settings → Agents & API → Create token, then send `Authorization: Bearer sage_…`
- **Skill:** point an agent at `https://<host>/api/v1/skills.md`. It installs the `sage` skill (`skills/sage/SKILL.md`), which tells the agent to reach Sage only through the MCP server. Both files are public, even behind Access.

## Connect a service to Sage

Use **Settings → Connections** in a synced workspace. Connect GitHub with a fine-grained read-only token or, if configured, sign in with the dedicated GitHub App. Linear and Notion offer browser sign-in. On deployed Workers you can also supply a trusted Streamable HTTP MCP server URL and an optional bearer token.

In **Agents → New Agent**, choose **Personal** or **Workspace** before writing the page. You can also create either kind under **Settings → Agents & API**. Both start with scheduling off.

- **Personal** pages are visible only to their owner. Write instructions in the page body. Choose the model, schedule, time zone and tools in its properties. For GitHub, enter one to ten repositories as `owner/repo` and choose tools such as `list_pull_requests` and `pull_request_read`. Choose **Save agent**, then **Run now**. Turn on **Enabled** and save to schedule it.
- **Workspace** agents can edit the workspace. Members can read their instructions and history. They cannot call external MCP tools or fetch websites. A shared MCP event is a separate trigger for a local listener, which uses its own permissions.

Personal results appear on the page and under **Settings → Agents & API → My agent inbox**. Choose **Publish to…** to review and share a result. Workspace journals can be read by other members. Chat has its own tool selection in Connections. [Agent permissions](docs/agent-permissions.md) covers storage, history and revocation.

## Let an agent read public websites

In a synced workspace, the owner opens **Settings → Agents & API → Web access**. Select **Personal agents** to allow sites that each person can then select in their agent’s **Tools** property. The other choices cover in-app chat for all members or all MCP and API clients (including read-only clients and MCP event listeners). Each starts with web access off. Choose **Add GitHub** or enter exact hostnames, then **Save sites**. Reconnect clients that cache their tool list. **Turn off** blocks new requests immediately.

Try “Use web_fetch to list the five latest open pull requests for octocat/Hello-World. Include titles and links.” For an API-only briefing, allow just `api.github.com`. The GitHub preset also includes `github.com` and `raw.githubusercontent.com`.

```sh
node cli/sage.mjs call web_fetch '{"url":"https://api.github.com/repos/octocat/Hello-World/pulls?state=open&per_page=5","fields":["number","title","html_url"]}'
```

Sage sends an anonymous HTTPS GET. The destination sees the URL, so keep credentials and private notes out of it. People with write access can edit a scheduled agent’s instructions. Use a GitHub connection or a separately authorized local client for private repositories. See [web access limits](docs/mcp.md#web-access).

## Run an agent on your own machine

1. Open **Settings → Agents & API → New MCP event agent**, or change **Run via** on an existing agent to **MCP event**. The example starts with a daily 9 am briefing, switched off. Edit the schedule, time zone and outline.
2. Choose **Copy subscription request** and paste it into a connected client that supports MCP Events polling. Alternatively start the CLI listener below. Connect before testing, since a new subscription starts with the next event.
3. Choose **Trigger now**. Check **Published events** in Sage and the result on the listening device. Turn on **Enabled** for scheduled events. Turning it off leaves manual triggers available.

The outline holds the standing instructions. **Memory** travels with every event. **Next event** clears when published, even if the device is asleep. Check **Only include this in the next scheduled event** to keep a manual test from using it. Or use **Ask Sage** on the agent page, for example “Tomorrow also check the release PR” or “Always include outstanding reviews.” Chat uses your configured model. Publishing an event uses no Sage model requests.

With the CLI environment below, use the page id shown under **Connect a local agent**. The first command prints one JSON object per event. The second runs a program you choose, once per event, and sends the same JSON to its standard input.

```sh
node cli/sage.mjs listen <agent-id>
node cli/sage.mjs listen <agent-id> -- /path/to/my-briefing-handler
```

Keep the listener running. Ctrl+C stops it. Repeating the same command with the same token resumes from the saved cursor, up to the last 100 events. A failed handler stops the listener and leaves the event for retry. Use the event ID to avoid repeating side effects after an interruption.

**Anyone with write access to the workspace can change these instructions.** Use a read-only Sage token for listening. Give the handler its own limited access to Sage and GitHub. The CLI does not pass the Sage token to the child. Treat the JSON as shared content and keep permissions and the command itself local. See [MCP event delivery](docs/mcp.md#event-agents) for the payload and limits.

## CLI

Install the CLI from [npm](https://www.npmjs.com/package/@mattietk/sage) with `npm install --global @mattietk/sage@preview`, or use `npx` for a single command. Run `npx @mattietk/sage@preview connect` for hosted Sage or append your site URL. If your site doesn't support browser pairing yet, add `--token-prompt` and enter a workspace token at the hidden prompt.

[Use the Sage CLI](docs/cli.md) to approve a workspace in the browser, save profiles in your OS credential store or set up your own Cloudflare installation. To try the offline setup plan from a checkout, run `node cli/sage.mjs setup --plan`. Existing hosted installations stay on Workers Builds.

Point existing scripts at `cli/sage.mjs` and switch the URL and token variables together. You can keep an existing token. To select an existing pair such as `NOTES_URL` and `NOTES_TOKEN`, set `SAGE_CLI_NAMESPACE=NOTES`.

```sh
export SAGE_URL=https://sage.tk.gg SAGE_TOKEN=sage_…
node cli/sage.mjs search "@todo @overdue"
echo "- [ ] call the venue" | node cli/sage.mjs journal add
node cli/sage.mjs mirror ./notes       # every page as Markdown with ^block ids
node cli/sage.mjs capture "Call the venue"
node cli/sage.mjs push ./notes/Projects/Website\ launch.md
```

## Code map

| Path | What |
| --- | --- |
| `shared/store.ts`, `hlc.ts`, `order.ts` | Replica store, clocks, fractional ordering |
| `shared/workspace.ts` | All mutations: outliner ops, pages, collections, markdown, undo |
| `shared/query.ts`, `dates.ts`, `inline.ts`, `calc.ts` | Query language, natural dates, inline syntax, calculations |
| `shared/archive.ts`, `src/ui/archive.tsx` | Archiving: what it hides and keeps, the selectors, `@archived`, the writes; the menus, toast, banner and view option |
| `shared/tools.ts`, `sdk-docs.ts` | Agent and MCP tools, the plugin SDK reference |
| `shared/analytics.ts`, `worker/analytics.ts`, `src/client/analytics.ts` | Usage analytics: the app's event allowlist, intent scrubbing, the Analytics Engine writer, the app's sender |
| `shared/files.ts`, `shared/fileUsage.ts`, `worker/files.ts`, `worker/file-quota.ts` | Uploaded files: how a type is served, where each file is used, listing and deleting them (R2 or the workspace's Durable Object) |
| `shared/comments.ts`, `src/ui/comments/` | Comments: threads, how a quote is found again in a line as it reads, suggestions; the margin and its cards (`Comments.tsx`), the composer (`Composer.tsx`), matching a line on screen to its text (`anchors.ts`), tinting (`highlights.ts`) |
| `shared/history.ts` | Page history: versions from the op log, replaying them, what each changed, restoring one |
| `shared/structure.ts`, `src/ui/structure.ts` | Page structure: fold to a level, move lines to a page, turn a line into a page, move and duplicate pages; their menu entries and commands |
| `shared/seed/` | Starter content (the tutorial, the sample data), removing it, and starting over |
| `shared/import/` | Importers: Thymer, Logseq, Obsidian, each a plan applied by one shared writer (`common.ts`) |
| `worker/` | Worker routes, accounts (Better Auth) and optional Access identity, OAuth provider, MCP endpoint, WorkspaceDO, DirectoryDO, BackgroundAgentDO, in-app agent loop |
| `migrations/`, `scripts/auth-migration.ts` | D1 schema for accounts, generated from Better Auth's options |
| `src/client/` | App controller, IndexedDB, sync client, URL sync (TanStack Router), uploads (`uploads.ts`, the queue in `uploadQueue.ts`), motion between places (`motion.ts`) |
| `src/ui/TrashView.tsx`, `src/ui/trash.ts` | The Trash view; trashing and restoring from every menu (sub-pages, Undo toasts, title clashes) |
| `src/ui/outliner/` | Outliner, Lexical block editor, inline renderer, embeds and queries |
| `src/ui/views/` | Collection views (TanStack Table, board, list, gallery, calendar, custom) |
| `src/plugins/`, `src/ui/PluginsTab.tsx` | Plugins: loading, review before code runs, safe mode and errors (`host.ts`), what a plugin is handed (`api.ts`, `records.ts`), settings, dialogs, installing from an address, starter plugins; the manager in Settings |
| `shared/slides.ts`, `src/ui/present/` | Presenting: the rules that turn a page into slides; the presenter, the speaker's window, print, themes |
| `shared/table-view.ts`, `shared/cell-anchor.ts`, `src/ui/outliner/TableFilter.tsx`, `TableNotes.tsx` | Sorting and filtering a table, finding the cell a comment is on again, and how both are drawn |
| `shared/grid.ts`, `src/ui/outliner/TableLine.tsx`, `CellEditor.tsx`, `tableControl.ts` | Tables edited in their cells: the cells read from a line's text and written back, the grid, a cell's editor, and what a key, a click or a menu does to it |
| `shared/rich.ts`, `src/ui/rich/` | What a line can be besides text: reading media, tables and charts out of what's written; the table and the chart, drawn on the page and on slides |
| `src/ai/agent.ts` | In-app agent (TanStack AI client and local tools) |
| `src/ai/state.ts` | The agent's state and chat mode, for UI that loads before the agent |
| `cli/sage.mjs` | CLI and Markdown mirror |

## License

Production builds include Sage’s licence and notices for bundled JavaScript, fonts and icons at `/licenses.txt`. Third-party components retain their respective licences.

Sage is available under the [MIT License](LICENSE). See [third-party notices](THIRD_PARTY_NOTICES.md) for dependencies, fonts and icons. The hosted [Terms of Service](src/home/legal/terms.html) and [Privacy Policy](src/home/legal/privacy.html) cover the service operated at sage.tk.gg. Self-hosted operators set their own policies.
