# Comments: notes beside the content (investigation and prototype)

Status: **Comments, suggestions and manual assignment are built** for people who can write and for agents. Written 2026-11-16. It started as a prototype the owner tried and decided the open points on ([The owner's decisions](#the-owners-decisions)); [The plan](#the-plan) lists what's built and what's next.

The owner's request: an annotation and collaboration interface, particularly for agents, so they can leave notes on content without interfering with the content itself. A comments UI like Google Docs, threaded, on particular words or particular lines.

## What's built

- **A thread is on a line, on some words of a line, or on a page.** Replies stack under it. A thread can be resolved and reopened (a reply reopens it). Its author can edit or delete each comment.
- **The margin.** Threads sit in the page's right margin beside their lines. The thread in focus is level with its line and opens in full; the others stay brief (first comment, then one line saying "2 replies · Ada 3m ago"). When more threads sit above the one in focus than fit, they overlap like a deck rather than push it off its line.
- **Open or collapsed, per panel.** Collapsed, the margin is the strip of markers each line draws in the page's own padding: the avatar of whoever started the first open thread (an agent's ✦ or a person's initial), with a count when there are several. Pressing a marker, or the button above the strip, opens the margin.
- **In the journal stream**, the day at the top has a margin. Earlier days use a popover for line comments and selected words, or a sheet on phones. Opening a past day by itself gives it the usual page margin.
- **How much room there is decides how it opens** (`roomFor` in `src/ui/comments/state.ts`):
  - *roomy* (the panel fits the page and the margin): the page and its threads are centred together;
  - *narrow*: the page narrows to make room;
  - *slim* (two pages side by side on a laptop): the margin is narrower too, and the page goes down to about a phone's width;
  - *tight* (a phone, three panels): no margin; a line's threads open over the page in a popover, or a sheet on a phone.
- **The page only moves when you move it.** The margin starts as the device last left it for that much room (open where there's plenty, collapsed where the page would have to shrink), on a page that has threads. After that only the reader opens or closes it: a thread arriving from someone else shows as a marker, which takes no room.
- **The words a thread is about are tinted,** in a line being read and in the line being edited alike. Clicking tinted words brings their thread forward, and the line still opens for editing as usual.
- **Starting one:** ⌘⌥M on highlighted words or on the line being edited (Google Docs' shortcut), the marker that appears in the margin when a line is hovered, *Comment* in a line's menu (which is how a phone reaches it), or page menu → *Comment on page*. From the keyboard, the reply box takes focus and Esc returns to the line.
- **In a table there's no button beside the line**: see [In a table](#in-a-table).
- **Written in the line editor** (`Composer.tsx`): `[[`, `((`, `#` and `@` complete as they do in a line. Enter sends, ⇧Enter starts a new line.
- **Suggestions.** The open card compares the current Markdown with the suggested replacement, highlighting changed words. *Accept* checks the live line again, applies an undoable edit by whoever accepted it and resolves the thread. A quote must still match uniquely and leave the surrounding formatting intact. A whole-line suggestion keeps only the block’s text field clock (`suggestTextClock`). If that clock has changed or an older comment has no clock, the card offers *Copy suggestion* for manual editing. Empty replacements describe the deletion instead.
- **Agents use the same threads** through three tools, on MCP, the REST API and the in-app agent alike: `list_comments`, `add_comment` (a new thread on a block with an optional `quote` and `suggestion`, on a page, or a reply with `thread`) and `resolve_comment`. `get_page` carries a page's open threads next to its markdown, `get_recent_changes` counts comments per page, and the server's instructions tell a connecting agent to comment rather than edit when asked for feedback.

Tried in a real browser (the owner's Chrome through playwriter, dev server), at 1440px, 1200px, two pages side by side, and 390px: an agent commenting over `/mcp` with threads appearing live, a person replying with `@` and `[[` from the menus, ⌘⌥M on a selection crossing bold text and a date, quotes across a link, a page link and a tag in both reading and editing, accepting a suggestion and undoing it, quoted words edited away, editing a comment, collapsing and opening the margin, an agent's thread arriving while collapsed (nothing moved), and the dark theme. Not tried: a real phone or touch input, Safari and Firefox, a screen reader, two people at once, a reader account, very long pages. Both comment buttons in earlier journal entries were subsequently checked in Chrome at desktop and phone widths.

## In a table

The owner found the button at the end of a line in the way beside a table, so tables have none (2026-12-30). A comment is on **one cell** or on **the whole table**, and is started by right-clicking (or ⌘⌥M on the selected cell, or *More* on a phone's touch bar).

- **A cell with a comment has a yellow corner**, as in a spreadsheet. A comment on the whole table shows who left it under the first column. Neither takes room, and a table without comments shows nothing.
- **They open beside the cell**, not in the margin, because opening the margin narrows the page and squeezes the table. A margin that's open already shows them, level with their row.
- **A cell has no id** while a table is one text, so the comment keeps its row's words, its column's name and where it was (`Comment.cell`, `shared/cell-anchor.ts`), and finds the cell by them. More than half of the row's words must match (the first cell counts twice), or the table must still have as many rows.
- **The device making a change knows where each cell went**, so it writes the words down again when they'd now lead to another cell (`keepCells`). That's part of the edit's undo step, unlike what a comment says.
- **When its row or column is deleted** the comment stays on the table as a whole and names the cell struck through. Undoing the deletion puts it back.
- **Agents** name a cell with `row` and `column`, or quote words only one cell has. A suggestion for a cell changes that cell and nothing else in the table.

## Decisions, and why

### A comment is its own kind of entity

`comment` is a sixth entity kind next to collection, page, block, plugin and setting (`shared/types.ts`). **One entity per comment**, so two replies written at the same moment on two devices both survive the merge; resolving is a field on the comment that starts the thread.

This is what makes "doesn't interfere" true by construction, rather than by filtering. A line's text, its markdown, `updatedAt`, the page's history, backlinks, search and every query are unchanged by a comment, because none of them ever read comments. `test/comments.test.ts` checks it.

Everything else came for free from the existing engine: per-field clocks, the outbox, offline use, the op log, attribution to people and agents, the Durable Object's SQLite and the device's IndexedDB (both store entities by `kind:id`, so neither needed a schema change).

The alternatives, and why not:

| Alternative | Why not |
| --- | --- |
| Marks in the line's text (`{>>…<<}`, CriticMarkup, or how Lexical's own comment plugin wraps text in `MarkNode`s) | It is the interference the owner asked to avoid: agents and exports read the marks, every edit of the line has to preserve them, and a reader could not comment without write access to content. |
| Comments as blocks on a hidden page | Reuses the editor, but they would show up in search, queries, backlinks, Tasks and history unless every one of those learned to skip them, as archiving had to. |
| A block property (`comments::`) or one setting per page holding a list | One last-writer-wins field: two replies at once and one is lost. |

[sharing.md](sharing.md) already expected this shape for a future *comment* role: "model comments as their own entity kind, anchored to a block".

### Anchored by line id, then by quoted words

A thread stores its `blockId`, and optionally `quote` (the words) and `at` (where they began in the stored text, to tell two occurrences apart).

- **The line id does most of the work.** Outliner lines are small and have stable ids, so a line-level thread survives any edit, follows its line when it moves to another page, leaves with it when it's deleted and comes back if that's undone. None of that writes anything to the comment.
- **The quote is kept as the line reads** (`readMap` in `shared/comments.ts`): without formatting marks, a link as its label, a page link as its title. That is what a person selects and what an agent quotes, and it doesn't change when someone makes a word bold. Tokens that aren't prose (a tag, a date, a mention, a block reference) read as they're written, because how they're shown depends on the day and on who's looking ("Tue, Dec 1" on screen is `@2026-12-01`). An agent that quotes with the markdown it copied (`**all** sign-ups`) has it taken off (`quoteFor`).
- **One map goes from that to the stored text and back.** Every inline token carries where its markdown sits (`o`, `n` in `shared/inline.ts`), so a place in the line as it reads is a place in its text: that's where a suggestion is applied, and it works with no screen (on the server, for agents).
- **The quote is found again each time it's drawn** (`anchorOf`), nearest to where it was. Nothing is rewritten when the line changes, so there is nothing to keep in step, no write attributed to whoever happened to edit the line, and every replica computes the same answer.
- **When the words are gone the thread is `detached`:** it stays on its line and shows the words it was written about, struck through. It is never silently dropped or moved to other words.
- **On screen, a line is matched to its text** (`lineMap` in `src/ui/comments/anchors.ts`): text is text, and every token is one element of a known class, taken whole. The same matcher serves the reading view and the editor, turns a selection into a quote and a quote into a range to tint, and gives up (tinting nothing for a frame) when what's drawn isn't the stored text.

This is the W3C Web Annotation model (a text quote plus a position hint) that Hypothesis uses, on top of block ids. It is also what suits agents: a model can copy words out of a line reliably, and can't count character offsets. Position-based anchors that edits transform (Google Docs) or CRDT relative positions (Yjs) need the text itself to be a sequence CRDT; Sage's line text is one last-writer-wins string (see "Concurrent editing" in [sharing.md](sharing.md)), so they aren't available without that much larger change.

### Drawn with the CSS Custom Highlight API

The tint is a set of DOM ranges registered with `CSS.highlights` and styled with `::highlight()` (`src/ui/comments/highlights.ts`). No element is added and no text node is split, so:

- it works the same in the React view of a line and inside the Lexical editor, with no change to either (no new Lexical node, nothing for the markdown bridge to round-trip);
- copy, paste, selection, the caret and chips behave exactly as before;
- a line doesn't change when you click into it.

It is in Chrome, Safari and Firefox (Firefox since 140, June 2025). Highlight ranges aren't elements, so they take no events: the page hit-tests the pointer against its ranges instead.

### Comments are not undo steps

Comment writes go through `ws.untracked`: ⌘Z in a line shouldn't take back a note left beside it a minute ago. Accepting a suggestion is the exception by design, since it changes content: the edit is undoable, the resolve isn't.

## What the code review found

- **An old build broke on a kind it didn't know.** `Store.map` threw `bad kind` inside the sync client's message handler, and the server dropped such ops while still acknowledging them. Fixed ahead of comments, on its own: a build keeps, stores and passes on kinds it doesn't know, and the server never sends one to an app that hasn't said it can hold it. With that merged, comments can ship in a single release.
- **Permissions are all or nothing.** `Workspace.readOnly` and the server's `a.role === 'reader'` check refuse every write. A level between read and write needs the one write-authorisation hook that [sharing.md](sharing.md) lists under "Do now" (items 1 and 3).
- **`revert` (undo an agent's edits) is by actor and kind-agnostic,** so reverting an agent's work also deletes the comments it left. The owner is fine with that.
- **Comment text isn't indexed.** A `[[link]]` or `@mention` in a comment renders as a chip but creates no backlink and isn't found by search, because the reference index only reads blocks. The owner is fine with that too.
- **Per-row cost follows the existing rule.** A row's open-thread count comes from the outline's one pass over the store (`flat` in `Outliner.tsx`), like its reference count, so rows gained no subscriptions and `test/outline-renders.test.ts` still passes. The page's threads are read by one selector that returns stored entities, so typing doesn't re-render them.
- **The inline renderer already carries source offsets** (`data-o` on text spans, `o`/`n` on tags, links and macros), which is most of what exact anchoring needs.

## The owner's decisions

Given 2026-11-16, after trying the prototype.

1. **Ship the build-agnostic change first.** Done.
2. **Three levels of access: read, comment, write.**
   - *Read*: all content, and the comments on it.
   - *Comment*: the same, plus starting threads and replying.
   - *Write*: everything.
3. **Reverting an agent's edits may delete its comments too.** No change.
4. **Links and mentions in comments needn't be indexed.** No backlinks, not in search.
5. **Comments can be to-dos.** When an agent leaves something for a person to review, it can mark it as a to-do for that person, and it shows up in the Tasks interface. Mentions tie into this.
6. **The margin is the main form.** With two pages side by side there's less room, so the margin also has a collapsed form: just icons beside the lines, and interacting with one shows the full thread. Pages shrink further to make room for an open margin.
7. **Suggestions are in the first version.**
8. **Agents can be mentioned,** and a mentioned agent then runs on that comment: replying in the thread, acting on the content, or both.

## The plan

Five pieces, each shippable and each shown in a browser before the next. The sections below describe the plan. The current scope of assignments is recorded under piece 3.

### 0. Builds keep what they don't know (done)

Nothing below could ship before it.

### 1. Comments and suggestions, for people who can write (built)

Described under [What's built](#whats-built). Left for later pieces or follow-ups:

- A screen reader can reach every thread and marker by name, but tinted words have no name of their own (highlight ranges aren't elements).
- Comment times don't tick while a card is on screen.
- Not yet checked in Safari, Firefox or on a real phone.

### 2. The comment level of access

- **Members:** a `commenter` role between reader and member (Settings → Members & access, and access rules).
- **Agents:** *Read only*, *Read & comment*, *Read & write* on the OAuth consent page, on API tokens, and as `access=comment` on the Access connector URL. An agent never has more than the person it acts for.
- **What each may do:**

  | | Read | Comment | Write |
  | --- | --- | --- | --- |
  | Read content and comments | ✓ | ✓ | ✓ |
  | Start a thread, reply, suggest | | ✓ | ✓ |
  | Resolve and reopen a thread | | ✓ | ✓ |
  | Edit or delete a comment | | their own | their own |
  | Accept a suggestion (it edits content) | | | ✓ |
  | Change content | | | ✓ |

- **One rule, checked in two places.** `Workspace.readOnly` becomes a policy the client asks before any write, and the server runs every pushed op through the same function: a commenter's ops must be of kind `comment`, and may change another person's comment only to resolve it. A refused op is answered with the entity's real state, so a device never keeps a write the server turned down. This is items 1 and 3 of "Do now" in [sharing.md](sharing.md), built once for both.
- **Tools follow the level:** a comment-level connection lists the reading tools and the three comment tools, nothing that writes content.

### 3. Comments as to-dos, and mentioning people

**Built in Tasks and the comment margin.** Open a thread to assign, reassign or clear it. A mention in a new comment or reply offers an optional assignment. The picker stores a member id. Two people can connect the same client with the same handle, so ambiguous handles get no shortcut and the picker identifies each agent by the person it acts for. An agent membership records a previous connection. It says nothing about current availability or token scope.

Tasks shows open assignments on Today and All open. Yours expand first, with others folded under Anyone. The row shows the latest message, who wrote it and its source. Who and collection filter assignments, Refine checks the source and discussion words, and flag, Upcoming and Done exclude these undated open threads. Resolving leaves the assignment in place for a reopen. Journal and sidebar counts remain future work.

For an agent, `add_comment(assign="me")` hands work to the human principal, including when replying. `list_comments(for="me")` checks the calling actor’s own assignments. Both accept unique handles. `@me` is a literal handle. Assignment and mentions send no notifications and start no runs.

**Original plan**

- **A thread can be assigned to a person** (`assignee` on the comment that starts it). An open thread assigned to you is a to-do; resolving it is ticking it off.
- **How it gets assigned:**
  - mentioning a person in a comment offers *Assign to Ada*, as Google Docs does;
  - `add_comment` takes `assign` (a handle, or `me` for the person the agent works for), so an agent leaving something for review marks it as that person's to-do.
- **Where it shows:** in the Tasks overview under *Me*, in *Upcoming* on today's journal, and in the sidebar's count, each as the comment with its line, opening the page with that thread in focus. Ticking it there resolves the thread.
- **It is not a line.** No task is written into anyone's page or journal: the to-do is the thread itself, read by the Tasks view alongside task lines. That keeps the promise that a comment changes no content. The cost is that a `{{query @todo}}` or a board, which read lines, won't list it; a `@comment` filter can add that later if it's missed.

### 4. Mentioning agents

The comment menu offers agents already known as workspace members. Only explicit assignments appear in the tool filter. Automatic runs and chat actions below are unbuilt.

- **The `@` menu in a comment lists people and the workspace's agents** (the pages in the Agents collection).
- **Mentioning a background agent runs it on that thread.** It is handed the thread, the line and the page as its task, on top of its own instructions (its "personality"), and can reply in the thread, suggest, edit the content if it has write access, and resolve. The run shows in the agent page's Activity like any other, and while it runs the thread says the agent is working.
- **Agents that connect from outside** (Claude or ChatGPT over MCP) can't be woken by Sage. A mention marks the thread as waiting on them: `list_comments` takes `for: "me"`, and the server's instructions tell a connecting agent to look for threads addressed to it.
- **The in-app agent** gets *Ask the agent* on a thread, which opens the chat with that thread as context.
- **No chains.** A run started by a mention can't start another by mentioning an agent in its reply, so two agents can't keep each other running.

### 5. Finding comments without opening every page

- A **Comments** view in the sidebar: open threads across the workspace, the ones waiting on you first, then by page.
- **Unread** per person (`comments-seen:<user id>`, as saved searches are kept), with a count on the sidebar row.
- Housekeeping decisions, each small: whether exports include comments, whether page history shows them, and what happens to threads on lines that stay deleted.

## Still open

One thing is my reading of the request rather than a decision, and is easiest to settle on the built version of piece 3:

- **Is a comment to-do the thread itself (planned above), or a real task line written to the person's journal?** A real line would work with every query, board and schedule for free, but it puts content on someone's page that they didn't write, and leaves two things to keep in step.
