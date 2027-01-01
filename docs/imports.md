# Importing from other apps

Settings → Data → **Import from another app** reads a Thymer export, a Logseq graph or an Obsidian vault, from a ZIP or a folder. The code is in `shared/import/`. Each importer's file explains its source's format at the top.

## How an import works

- **Read, plan, apply.** Each source parses its files and resolves them into an `ImportPlan`: Sage-shaped collections, pages and blocks, with nothing written yet. The UI previews the plan. `applyImport` (`common.ts`) writes any plan through the Workspace API in batched transactions.
- **The files decide the source.** Thymer, Logseq and Obsidian each leave files only they write (`_plugin.json`, `logseq/config.edn`, `.obsidian/`), so a graph picked under the wrong tab still imports as itself (`detectSource`). The tab only decides plain folders of Markdown.
- **Re-importing is idempotent.** Ids are deterministic:
  - Thymer: `tmr…` plus the Thymer guid.
  - Logseq: `lsq…` plus the block's `id::` uuid, or a hash of the graph, the page title and the block's position.
  - Obsidian: `obs…` plus a hash of the vault and the note path, and for blocks their `^anchor` or their position.

  Unchanged values aren't written again. Blocks that an earlier import created and that have since disappeared are removed. Blocks added in Sage stay.
- **Titles are unique.** Sage links pages by title, so an imported page whose title is already taken becomes `Title (Collection)`. Every link to it is rewritten, keeping the written name as the link's label.
- **What doesn't map is reported, never silently dropped.** Each case has an issue code, grouped in the preview and the report (`TITLES` in `common.ts`).

## Logseq

- **One collection per graph,** named after the graph's folder. Its properties are inferred from the page properties: numbers, yes/no, dates, links to imported pages (record), lists of tags or links (tag), or text.
- **Namespaces** (`a/b`) keep their full title, so `[[a/b]]` links still resolve. They become sub-pages of `a`, which is created if the graph has no file for it, as Logseq shows it anyway.
- **Aliases** (`alias::`): Sage has none, so links that use an alias are rewritten to `[[Real title|alias]]`.
- **Journal links** (`[[Oct 29th, 2026]]`, in the graph's `:journal/page-title-format`) become date chips (`@2026-10-29`), Sage's way of pointing at a day.
- **Tasks:** TODO and LATER become to-do, DOING and NOW in progress, WAITING waiting, DONE done, CANCELED canceled.
  - Priority A on an open task becomes Important. Other priorities are reported and left out.
  - DEADLINE becomes the due date (a date in the text).
  - SCHEDULED schedules the task on that journal day.
  - LOGBOOK `CLOCK:` lines become the task's `timeLog`, read in the importing device's time zone. A done task's last clock-out becomes its `closedAt`.
- **Block properties** Sage has no place for stay visible as `key:: value` lines in the block's text.
  - `id::`, `collapsed::`, `heading::` and `logseq.order-list-type::` are read rather than shown, wherever they sit in the block: Logseq sometimes writes `- id:: …` before the block's text.
  - Older graphs keep when a task's marker changed (`todo:: 1621908710666`). Those are dropped, and a `done::` time becomes `closedAt`.
  - Unbulleted headings and paragraphs carry properties too, on the lines right under them.
- **A bullet becomes blocks.** A code fence, a `#+BEGIN … #+END` block, or a line that is only an image or an attachment becomes a block of its own under the bullet's text, wherever it sits in the bullet. Sage has no inline images, so an image inside a sentence becomes a link. Empty bullets, the place Logseq leaves for typing, are dropped.
- **Text properties are plain.** A property written as a sentence with links ("[[All Platforms]] except [[Web]]") becomes a text property that keeps the words without the brackets. This is reported.
- **Simple queries** are translated into Sage's query language when every part has an equivalent: and/or/not, task markers, priority A, `[[page]]`, `#tag` and "text". A `[[page]]` in a Logseq query also matches blocks *on* that page, so it becomes `@backref=<page id>`, not `@linkto`. Anything else, and every advanced `#+BEGIN_QUERY`, is kept as code and reported.
- **Tables** stay Markdown tables, drawn as tables, with the links in their cells translated.
- **Not imported:** Org-mode pages (reported as a warning), whiteboards, Excalidraw drawings and `custom.css`.

## Obsidian

- **Collections:** each top-level folder becomes a collection, and the notes at the vault's root go into one named after the vault. Deeper folders become pages that hold their notes, so the sidebar's sub-page tree mirrors the file explorer. A folder note (`A/B/B.md`, or `A/B.md` next to `A/B/`) is that page; a folder without one gets an empty page with a folder icon.
- **Daily notes** come from the folder and Moment format in `.obsidian/daily-notes.json` (or the Periodic Notes plugin). Without that file, any note named `YYYY-MM-DD` is a day.
- **Notes are documents; Sage is an outliner.** `document.ts` turns a note into an outline:
  - headings own their section;
  - list items nest by indentation;
  - a paragraph is one block, with its line breaks kept;
  - quotes, callouts, fences, maths and tables are one block each;
  - a line that is only an image or an attachment is a block of its own.

  A leading `# Title` that repeats the note's name is dropped. Pages stay in outline mode, the product's default.
- **Links:**
  - `[[Note#^id]]` becomes a block reference.
  - `[[Note#Heading]]` becomes a reference to the heading block, unless it has a label (then it links the page).
  - Embeds of notes become `{{embed}}`.
  - Attachments are found by path or by name, as Obsidian resolves them.
- **Tasks:** the Tasks plugin's markers (`[/]` in progress, `[-]` canceled) and emoji are read. 📅 becomes the due date, ⏳ scheduling, ✅ or ❌ `closedAt`, and ⏫ or 🔺 Important.
- **Not imported:** canvases and Excalidraw drawings. `%% comments %%` are left out, and maths becomes a `latex` code block.

## Testing

- **Fixtures are synthetic** (`test/fixtures/logseq-graph.ts`, `obsidian-vault.ts`, `thymer-export.ts`). Never commit a real graph or vault.
- **Check changes against real graphs too.** Synthetic fixtures only cover the cases someone thought of. Two public graphs are good tests:
  - [logseq/docs](https://github.com/logseq/docs): about 300 pages, journals, aliases, namespaces, advanced queries and assets.
  - The `en` folder of [obsidianmd/obsidian-help](https://github.com/obsidianmd/obsidian-help): about 180 notes, callouts, embeds, tables and block links.

  Clone them into a scratch folder. Import them with a throwaway test that reads the folder from disk, and check invariants rather than reading pages:
  - every `((ref))` resolves;
  - no `import-file:` placeholder is left;
  - no raw source syntax remains outside code (`id::`, `#+BEGIN`, `![[`, `{:height`);
  - a second import changes nothing.

  Testing against both found bugs the fixtures had missed.
- **Browser limits:**
  - A folder pick can't be driven through the playwriter relay: `setInputFiles` with a directory hangs. Build the `FileList` in the page instead: `File` objects with `webkitRelativePath` defined on them, assigned to the input's `files`, then a `change` event.
  - `setInputFiles` won't send a file over 50 MB to a browser connected through the extension. Zip a smaller part of a large graph for UI checks.
