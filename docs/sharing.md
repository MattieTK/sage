# Sharing pages with other people (design investigation)

Status: **investigation only, nothing built.** Written 2026-10-28, while accounts were moving from Cloudflare Access to Better Auth (GitHub login, a workspace per user). The design uses concepts (workspace, member, replica, op), not line numbers. Check the code before relying on any detail.

The owner's request: *"Thymer has a way to share pages with other users… multi-user editing with explicit permissions to only access and modify shared pages. Not needed today but may be needed in the future."*

## TL;DR

- **Thymer can't share individual pages.** Nothing in its public docs, site, whitepaper or SDK shows a way to, and nothing announces one. Its only boundary is the workspace, and it tells you to make a workspace per collaboration. Per-page sharing would therefore be Sage going *beyond* Thymer.
- **Recommendation:** shared pages stay in the owner's WorkspaceDO, and each guest gets a **scoped replica**. The scope is the union of that guest's grants in the workspace, and each grant covers a page and its sub-pages. One isomorphic module in `shared/` decides three things: what is in scope, which fields of an entity a guest sees, and whether an op is allowed. Sync, the guest's agents and the guest's UI all use that module. **Publish to web** (read-only, by link) comes first, because it is cheap and exercises the same scope function.
- **Do now:** a handful of small changes that keep that door open. One write-authorisation hook instead of a `readOnly` boolean. One read-visibility hook on every server output. Op-level rejections that send the authoritative state back. A cap on client clocks. Transaction ids on ops. The page recorded in the op log. Per-property clocks for page props. Per-user state kept out of shared entities. Details are under [Do now vs later](#do-now-vs-later).

---

## How Thymer does it

Researched 2026-10-28 from the public docs (`https://thymer.com/docs/all.md`, which is byte-identical to the copy in `/tmp/thymer-docs/all.md`), the home page, `/desktop`, `/blog`, the whitepaper, the plugin SDK and Hacker News. I didn't log into any Thymer account.

| Capability | In Thymer? | Evidence |
| --- | --- | --- |
| Share one page with specific people | **No** | [Roles and access](https://thymer.com/docs/teams/roles-and-access): "Everyone in a workspace can read and edit all of it, and workspace membership is the only thing that decides access. Views, filters, hidden properties and sidebar settings only change what is shown." |
| Guests / outside collaborators | **No guest role.** Outsiders become full members of a separate workspace | [Inviting people](https://thymer.com/docs/teams/inviting-people): "Contractors and clients join the same way. Since everyone in a workspace sees everything in it, give an outside collaborator a workspace made for that collaboration." |
| Share links | **Members only** | [Links and backlinks](https://thymer.com/docs/writing/links-and-backlinks), "Share a link": "Copy Page Link copies a URL you can send to a teammate. Only members of the workspace can open it." |
| Publish to the web | **No** | "Publish" in the docs only means putting themes and plugins on GitHub. The docs site says "Published using Thymer", but that is Thymer's own site, not a feature. |
| Roles per page (view, comment, edit) | **No.** Roles are member, admin and account owner, and all of them are workspace-wide. There is no read-only role | Roles table on the same page. The SDK's `PluginUser` only has `isAdmin()`. |
| Real-time co-editing | Yes, within a workspace: live cursors, with "changes reaching everyone within a moment" | [Working together](https://thymer.com/docs/teams/working-together) |
| Offline merge | **Line by line** | Working together: "When they reconnect, their changes merge with what happened in the meantime, line by line." Markdown Mirror: "Only when the exact same line changed on both sides does Thymer's version win." Whether characters typed at the same time *within* one line merge is **unverified**. |
| Revocation | Removing someone takes effect the next time they connect, and can't take back what they already had | Roles and access, and the whitepaper |

**E2E keys** ([whitepaper](https://thymer.com/whitepaper), v1.0, 31 Aug 2026):

- "Every workspace has a random 256-bit workspace key… A separate copy of the workspace key is encrypted to each approved member's public key." It is the admin's device that encrypts that copy, not the server.
- "Thymer uses one symmetric key per workspace rather than per-item keys." So per-page sharing can't exist in Thymer's current cryptography. Anyone you share with holds the key to the whole workspace.
- "Selected personal values receive a separate per-user encryption layer. Roles and permissions are enforced by the service."
- Removal is "an administrative access boundary rather than retroactive cryptographic revocation". The key isn't rotated, and replacing it means moving the content into a new workspace.

**Where the owner's impression may come from (unverified guess):** Papyrs, the founders' other product, does advertise "share sections with external people… a secure client/community portal". The 2009-era Thymer only said "share documents with your team".

**Couldn't check:** Thymer's Discord and the founders' X posts both need a login, and I didn't look inside the app. A feature that is unreleased or unannounced can't be ruled out.

**What Sage already has:** Thymer's whole model. Sage has workspaces with members plus access rules, and it adds a **reader** role, which Thymer lacks. "Make a workspace for the collaboration" works in Sage today.

---

## What it means for Sage

Today a WorkspaceDO holds every entity (collections, pages, blocks, plugins, settings), with a per-field HLC and last-writer-wins merges. `hello(since)` streams every entity whose `seq > since` to every socket, and `ops` are broadcast to everyone. Each device's IndexedDB holds the whole workspace. The only permission is per connection: readers' pushes are refused, and `Workspace.readOnly` is the client-side guard. Per-page permissions affect almost every layer.

### Scope: what a guest may see

- **Unit of sharing:** a page, inheriting down `Page.parentId`, so sub-pages are included. A block is in scope if its `pageId` is. Checking means walking up the page's parent chain to a grant root, which is O(depth). The scope needs no stored set, so moving pages and blocks around can't leave it stale.
- **Collections:** `Store.livePages()` and `pagesByTitle()` drop pages whose collection isn't present, so a guest needs at least a *projection* of the page's collection: name, icon, item name and fields. It must not include `code`, `css`, `views`, `related` or `sidebar`. Per-field clocks make field projection natural, because a state is just a subset of fields with their clocks.
- **Whole fields only.** A page property has an independent clock. A guest projection must filter both its `prop:<fieldId>` field and the complete `props` map kept for compatibility. A restricted writer must never submit a whole-map replacement.
- **Never sent to guests:** plugins, settings (pins, `customCss`, `defaultCollection`, plugin storage), the Agents collection and journal pages, unless a journal page is itself shared.

### Partial replication

- **One replica per guest per host workspace,** with scope = the union of grants. A replica per *grant* would duplicate overlapping trees. On the client this is a second `sage-<workspaceId>` database marked *scoped*.
- **Scope can grow,** through a new grant or a block or page moved into a shared tree. The existing `seq` cursor doesn't cover this, because the newly visible entities may have old `seq`s. This is easy to fix:
  - guests receive **entity states, not raw ops**;
  - `commit` already re-stamps the `seq` of every touched entity, including the descendants a cross-page `moveBlock` rewrites;
  - a new grant triggers a scoped snapshot.
- **Scope can shrink,** through revocation or something moved out of a shared tree. This needs a new server message, `drop {ids}`, which removes entities from the replica without it being a delete op.
- **Revocation:**
  - a connected guest gets `drop` (partial) or close code `4003` (all), which exists today for "removed";
  - an offline device purges the next time it connects, with `deleteLocalDB` for the scoped replica;
  - unsynced outbox ops from a revoked guest are discarded, so warn the guest first;
  - as in Thymer, nothing can take back what the guest has already seen. Say so in the UI.

### Enforcement of writes, at the op level

Today `push` only validates an op's *shape* (`validOp`) and then applies any field to any entity. `importStates` merges arbitrary states. At the time of writing, the `/import`, `/revert` and file-upload routes don't check for the reader role. So enforcement is scattered, and some of it is missing. A guest needs one authoriser, called for every op **before** it is applied:

| Op | Rule for a guest with edit access |
| --- | --- |
| block, existing | The stored `pageId` must be writable. If the op changes `pageId` (a move), the new page must be writable too. |
| block, new | The op must carry `pageId`, and that page must be writable. |
| page, existing | In scope and writable. Changing `parentId` needs both the old and the new parent to be writable. **Grant roots** can't be re-parented, trashed or moved to another collection by a guest. `collectionId` changes are refused. |
| page, new | `parentId` must be in scope, and `collectionId` must equal the parent's collection or the root's. So `[[New title]]` → create (`actions.ts`) has to create a sub-page of the shared root, or not be offered at all. |
| collection, plugin, setting | Refused. Per-user settings are the exception; see Do now. |
| any | No `createdBy`/`updatedBy` spoofing (the server already rewrites `a`). No clock far in the future: today a client picks `t` and could pin a field forever. |

- **Moves need atomicity.** A cross-page `moveBlock` is one op for the block plus one op per descendant. Accepting some of them and rejecting others would leave children whose `parentId` and `pageId` disagree. Ops therefore need a **transaction id**, so the authoriser accepts or refuses a transaction as a whole.
- **Rejected ops need to converge.** Today a refused push is still `ack`ed, and the client keeps its optimistic local state forever. A rejection has to send the **authoritative state** of the affected entities back (`states`), so the replica reverts.
- **Derived writes cross the scope.** `renamePage` rewrites `[[Old]]` links on every linking block, and links are **by title**. A guest's replica can only rewrite the blocks it holds, so links on the owner's private pages would break. Two ways out:
  - the DO runs derived effects (link rewriting) with system authority after accepting the rename;
  - links store ids (see Open questions).

### Leakage surfaces

Most of these are solved by the guest's Store simply not containing out-of-scope entities. Every local feature (backlinks, search, live queries, views, Related, Upcoming, the in-app agent) then runs over the projection without knowing it. The ones that need explicit work:

| Surface | Behaviour for a guest |
| --- | --- |
| Block refs and embeds `((id))`, `{{embed …}}` to out-of-scope blocks | The id isn't in the replica, so render "Restricted". The server never expands embeds for a guest. When sharing, warn the owner: "this page embeds N blocks from pages not shared". |
| `[[Title]]` links to unshared pages | The title is in the shared text, which is inherent. Render it as an unresolved link that offers no "create". |
| Backlinks, unlinked refs, "linked from properties" | Computed locally over the projection, so only in-scope sources appear. Server tools (`get_backlinks`, `search`) must run on the scoped Store too (see Agents). |
| Live queries `{{query}}`, views, Related, Upcoming | Results differ by viewer, which is acceptable and already true of `@me`. Document it: "a query in a shared page shows each person only what they can see". |
| `record` (page-link) property values to unshared pages | A raw page id with no page. Render it as a "Restricted page" chip. Never send the target's title. |
| `user` properties and `@handle` mentions | Resolved against the members list. The guest gets a **people projection**: the owner, co-guests on the same pages, and people referenced in scope. It carries name, handle and colour, and **no emails**. Today `welcome` and `members` send every member, emails included, to every socket. |
| Collection schema | Fields only, for the pages' own collection. Never `code`, `css`, `views`, `related`, or other collections. |
| Presence | Peers on in-scope pages only. The guest's presence goes only to sockets that can see that page. Agent peers are filtered the same way. |
| History, revert, op log | `pageHistory` picks rows by the block's **current** page, so a block moved *into* a shared page brings its private history. The op log needs the page *at write time* (Do now). Guests get history only for ops while the entity was in scope. `/revert` and `/activity` are owner/admin only. |
| Files | `/files/:ws/:key` checks workspace membership. Guests need per-page authorisation, which means knowing which page a file belongs to (Do now). |
| Search on the server | The same as tools: run it on the scoped Store. |
| Export | Owner/admin only. A guest may export their own projection. |

### Agents

- **Agents of a guest are limited to the guest's grants.** The rule already exists: "an agent can never do more than the person who authorised it", enforced through `Workspace.principal` and the reader check in `runTool`. Extend it: a guest's MCP/OAuth token is bound to *(user, host workspace, grants)*, not to a role.
- **Server-side tools run on a scoped Store.** Today `WorkspaceDO.runTool` runs tools on the full in-memory Store. For a guest, the DO builds (and caches) a Store from the same projection the guest's replica gets. The tool's `Workspace` sink submits ops through the same authoriser as `push`. A guest's agent is then exactly "another guest replica, on the server". `get_workspace_overview`, `list_collections` and `search` then naturally list only what's in scope.
- **The in-app agent** already runs its tools on the local replica, so it is scoped for free.
- **Background agents** belong to the workspace they're in and act as its owner, who pays for them. Guests can't create them in a host workspace. A guest's *own* background agent (in their own workspace) that reads shared pages needs multi-workspace tool access, which comes later.

### Plugins and custom CSS

- **A scoped replica never runs host code.** Plugins run in the browser with the user's session and full access to the local store. Running the host workspace's plugins, collection `code` or `customCss` in a guest's app would be cross-account code execution, and CSS can exfiltrate data. So a scoped replica never loads them. The projection omits them anyway, but the plugin host should also refuse code for scoped replicas.
- **The guest's own plugins** run with the guest's access, which is fine. They can read the shared pages the guest can read. That is no more than the guest copying them.

### Concurrent editing of the same block

- **Block text is one LWW field.** Two people typing in the same block at the same moment, or an offline edit to a block someone else also changed, lose one side's edit. This is **roughly Thymer parity**: its docs promise line-by-line merge, and on a same-line conflict one side wins.
- **Fine for now,** for explicit grants with small groups: block-level presence already exists (`blockId`) and can show who is editing the block.
- **Cheap improvement (later):** when a remote op arrives for a block the local editor has changed since its base, do a client-side 3-way merge (base, local, remote) and write the result as a new op. LWW then converges on the merged text. Most "lost edit" cases disappear without a CRDT.
- **Text CRDT (only if needed):**
  - Y.Text or Loro text per block, stored as a CRDT-merged field instead of an LWW one. Sage has a Lexical editor per block, so a per-block document fits.
  - The cost: storage, history and revert all become CRDT-aware, agents and markdown export need the plain text materialised, and the op shape needs a "merge" kind.
  - Don't do it until real shared editing shows the 3-way merge isn't enough.

### Other places that conflict with multiple users

- **Folding is a shared write:** `Block.collapsed` syncs to everyone. A viewer couldn't fold, and a guest's folding would fold the owner's outline. Thymer keeps folding per panel.
- **Pins are workspace-wide:** they are the `pins` setting. That matches Thymer, but a guest shouldn't change them.
- **Plugin storage is workspace-wide:** it lives in a setting.

---

## Options

### (a) Scoped replica from the owner's WorkspaceDO (recommended)

The DO keeps one Store. Each guest socket has a scope, and snapshots, broadcasts, presence, members and tool runs are filtered through it. Pushes go through the authoriser.

- **For:**
  - One source of truth. Backlinks, queries and views keep working for the owner, guest edits show up in them instantly, and cross-page moves stay ordinary ops.
  - No copying, no migration, and nothing changes for full members.
  - Nested and overlapping grants work, because scope is computed rather than stored.
  - The projection doubles as the read path for guest agents and for publishing.
- **Against:**
  - Every broadcast is filtered per socket. That's cheap at Sage's scale, and states for guests are computed once per op batch.
  - A filtering bug leaks data, because the boundary is code, not separate storage. Mitigate with one tested module and property tests: "no state outside scope is ever serialised to a guest socket".
  - The owner's DO carries guest load. It isn't compatible with E2E, but the server already reads data by choice.

### (b) A per-share Durable Object ("shared space") the page moves into

Sharing moves the subtree into a `SpaceDO` with its own members. The owner's client syncs that replica alongside its workspace.

- **For:**
  - A hard isolation boundary, so a leak needs a bug in auth, not in filtering.
  - The existing whole-replica sync works unchanged inside a space.
  - It is the **only design compatible with optional E2E workspaces**, through a key per space. It is Thymer's own advice ("a workspace per collaboration"), made lightweight.
- **Against:**
  - The page leaves the owner's Store. Backlinks, queries, views, collection membership and block refs across the boundary all need the client to union several replicas.
  - Moving blocks in or out is a cross-DO copy and delete, not atomic.
  - The collection schema has to be duplicated.
  - Overlapping grants (A shared with Bob, A/B with Carol) don't fit: a page can only live in one space.
  - Sharing and unsharing are migrations, history included.

### (c) A projection DO per grant (or per guest)

A `ShareDO` subscribes to the owner's DO, keeps the guest's projection materialised, serves the guest's sockets, and forwards the guest's pushes after checking them.

- **For:** guest traffic never touches the owner's DO, and guest connections are isolated by DO.
- **Against:**
  - It is (a) plus a cache: the same projection and authoriser logic, with two copies to keep consistent and more moving parts.
  - It is a later scaling step for (a), not an alternative. (a) can grow into it if a host DO ever struggles.

### (d) Publish read-only snapshots or live pages

A Worker route such as `/p/<slug>` renders a page subtree from the DO's projection to HTML or Markdown, with an edge cache. No account or sync is involved.

- **For:**
  - The cheapest useful sharing ("send a client this page").
  - Revoking means deleting the slug.
  - It exercises the scope and projection code with no write path.
  - Embeds and refs resolve only within the published set.
- **Against:**
  - No editing and no offline use.
  - Anyone with the link can read the page, so it needs an unguessable slug, optional expiry, and `noindex` unless the owner chooses otherwise.

### Roles

- **View:** a scoped replica with no pushes, except the guest's own per-user state.
- **Edit:** block and page writes inside the scope, as in the table above.
- **Comment:** needs a comment model, which Sage doesn't have yet. Model comments as their own entity kind, anchored to a block. The authoriser rule is "may create comment entities on in-scope blocks". It comes later.
- **No admin on a share.** A guest can't re-share in v1. Owners and admins of the host workspace manage grants.

### Link sharing versus explicit people

- **Read-only by link:** that's (d), and it needs no account.
- **Editing by link:** the link is an *invitation*. Opening it requires signing in (Better Auth), and that turns it into an explicit grant for that person. Edits are always attributed, which fits the agent-first "every edit has an author" model, and revocation is per person.
- **No anonymous editing.**

---

## Recommendation

**Build (a): scoped replicas from the owner's WorkspaceDO,** with publish (d) as its first, read-only phase. Keep (b) in reserve for encrypted workspaces, and (c) as a scaling step.

At the core is one isomorphic module, `shared/access.ts` (the name is a suggestion):

```ts
type Grant = { id: string; root: { kind: 'page'; id: string }; role: 'view' | 'comment' | 'edit'; subject: string };
interface Scope { pageVisible(id): boolean; role(pageId): Role | null }
scopeFor(store, grants): Scope                         // walks Page.parentId up to a grant root
project(store, scope, state: EntityState): EntityState | null   // whole fields only
authorize(store, scope, tx: Op[]): { ok: true } | { ok: false; entities: Key[] }
```

It is used in three places, so there's one definition of "who can see and do what":

1. **WorkspaceDO sync:** the snapshot, `states` for guests, `drop`, presence, the people projection, and push authorisation with corrective states.
2. **WorkspaceDO tool runs** for guest MCP tokens, over a scoped Store.
3. **The client:** a scoped replica gives a `Policy` to `Workspace`, which replaces `readOnly`. The UI greys out what the authoriser would refuse, so a guest never sees a rejection in normal use.

**Grants:**

- Grants live with access data (the Directory/D1, next to memberships). The WorkspaceDO gets a copy pushed to it, as `setMembers` does today, because scope checks must be synchronous.
- A grant is *(workspace, root page, subject user, role, created by, created at)*. A pending invite is a grant whose subject is an email or a link token until someone claims it.

**Client:** a "Shared with me" section lists host workspaces with scoped replicas. A scoped replica opens like a workspace, but shows no collections sidebar beyond the shared roots, and runs no host plugins and no host CSS. The guest's own Upcoming and `@me` across replicas come later.

### Phases

1. **Now:** the hooks below, behaviour unchanged.
2. **Publish to web:**
   - a slug on a page; a Worker route; server-rendered from the projection;
   - "Restricted" placeholders for refs that leave the published set;
   - unpublish, an optional expiry, and `noindex`.
3. **Invite people to a page:**
   - view and edit roles;
   - grants, scoped replicas, `drop` and revocation purge;
   - the people projection and filtered presence;
   - guest MCP tokens bound to grants, with tools on a scoped Store;
   - warnings when sharing a page that embeds or links to unshared content, and when moving a page into or out of a shared tree.
4. **Later, on demand:**
   - the comment role;
   - sharing a whole collection (the root becomes a collection; scope = its pages; the projection includes its views);
   - editing by link, through sign-in;
   - cross-replica Upcoming and `@me` for guests;
   - 3-way text merge, then a text CRDT only if needed;
   - guests' own background agents reading shared pages;
   - a per-guest projection DO (c) if load demands it.

---

## Do now vs later

### Do now

These are cheap, and most fix or harden something that matters for multiple members today.

1. **One write-authorisation hook.**
   - Replace `Workspace.readOnly: boolean` with a `policy` that `Workspace.write` consults. Today's reader is the deny-all policy.
   - On the server, run every incoming op through one function before `applyOps`: from `push`, `importStates`, `revert` and tool runs.
   - This closes today's gaps (`/import`, `/revert` and file upload don't check the reader role) and gives per-page rules a single place to land later.
2. **One read-visibility hook.**
   - Route every server→client output through one function on the WorkspaceDO: `hello` snapshots, `ops` broadcasts, `welcome`/`members`, presence, tool results, history and changes, export.
   - Today it returns everything. Later it filters by scope.
   - While doing it, stop sending member emails to everyone unless something needs them.
3. **Rejections converge.** When the server refuses ops, it sends back the authoritative `states` of those entities instead of a bare `ack`, so a replica never keeps writes the server refused. This is needed already for readers whose outbox was written before they lost write access.
4. **Cap client clocks.** Refuse or re-stamp ops whose HLC is more than about a minute ahead of the server. Today any client can win a field forever.
5. **Transaction ids on ops.** Ops from one `Workspace.transact` share an id (`x`), so the server can accept or refuse a cross-page move together with its descendants as a whole.
6. **Record the page in the op log** (a `page_id` column, filled in at commit). History, revert and recent changes can then be filtered by scope, and a block moved into a page no longer drags its earlier history along.
7. **Per-property clocks for page props are implemented.** Each edit sets `prop:<fieldId>`, with null for a removal. The most recent write to that key wins. Collections still merge each of their `fields` and `views` arrays as a unit.
   - Existing pages need no migration. The last whole-map write supplies the initial values and the clock for missing keys (`propsBase`). Older clients still read the full `props` map. Their own whole-map writes can replace concurrent edits, so update all writers to get independent merging.
   - Property identifiers can contain user-supplied labels. SQLite stores their clocks inside the encrypted entity data when encryption is enabled.
8. **Per-user state out of shared entities.**
   - Folding (`Block.collapsed`), plugin storage and any future per-user preferences go into user-namespaced settings (`user:<id>:…`) or device-local state.
   - Viewers can then fold, a guest's folding doesn't change the owner's outline, and projections simply exclude other users' state.
   - Pins can stay workspace-wide, as in Thymer.
9. **Files know their page.** Store the uploading page id with each file (R2 custom metadata, or a column in the DO `files` table), so attachments can be authorised per page later.
10. **In the auth rework, keep "may this user open workspace W, and as what" a single function.** Today that is `dir.role`. Later it can return `{ kind: 'guest', grants }` without touching every route. Tokens should keep pointing at *(user, workspace)* plus a scope, so a grant list can be added to them.

### Later (don't build yet)

- Grants, invites, the "Shared with me" UI, and scoped client replicas (`drop`, purge).
- The projection and authoriser rules themselves, guest MCP tokens, and tools on a scoped Store.
- Publish routes and slugs.
- Comments, collection sharing, link-to-join.
- Server-side derived effects for renames from partial replicas, or id-based links.
- 3-way merge and a text CRDT.
- E2E workspaces with a key per space (b).

---

## Open questions

These are best raised with the owner when there's a prototype to react to, per the way of working.

1. **Sub-pages:** recommended to inherit (Notion-style), so that moving a page under a shared page shares it, after a warning. Is that the expected behaviour, or should every sub-page be shared explicitly?
2. **Publish first?** Is read-only publishing to the web the most useful first step, or is inviting a person to edit the actual need?
3. **What a guest sees of the collection:** the properties of the page's own collection only (recommended), or also the collection's views?
4. **Links by title.** `[[Title]]` resolves by title over the whole store, and renames rewrite links in every page. With partial replicas, a guest's rename has to be completed by the server. An alternative is links that carry the page id (for example `[[Title]]` plus a hidden id, kept readable for agents and exports). Is a change to the text format acceptable, or should the server do the rewriting?
5. **Folding:** per user (recommended, needed for viewers) or shared, as today? Thymer keeps it per panel.
6. **Guests' tasks:** should tasks assigned to a guest in a shared page show in the guest's *own* Journal and Upcoming? That needs cross-replica queries, so it's a phase 4 item.
7. **E2E:** if encrypted workspaces ever happen, sharing within them needs design (b). Does that change the priority?
8. **Thymer's sharing:** if the owner has seen page sharing in Thymer (on Discord or in an unreleased build), a pointer would let us match it. The public sources show none.
