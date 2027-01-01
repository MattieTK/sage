# Presenting a page as slides

Any page presents as a deck: page menu → **Present**, ⌘⌥P, a line's menu → *Present from here*, or an address ending `#slide=N`. This note covers what other tools do, the rules Sage chose, how the presenter is built and what's left. Written 2026-12-08.

## What other tools do

Read from their docs and source on 2026-12-08.

- **Outliners.**
  - *Logseq* made every block its own slide, with children as "vertical" slides, in a 400px box. It had no notes and no way to keep children on their parent's slide, and was removed from Logseq in May 2025.
  - *Workflowy* presents the bullet you're zoomed into: its children are slides, their children the bullets. One level only, no notes.
  - *RoamJS* does the same and adds markers (`{hide}`, `{notes:true}`), a title slide for a childless block, and it honours folded bullets.
- **Notes apps.**
  - *Capacities* has the best no-markup rules: every heading starts a slide, a heading alone is a section slide, short slides get larger text, an image goes beside the text, and it remembers where you were.
  - *Notion* (2025) and *Craft* split only at dividers. Notion has "Present from here". Neither has speaker notes.
  - *Docmost* continues an overflowing slide on the next, and never advances on a click, so links keep working.
- **Markdown deck tools.**
  - *iA Presenter*: paragraphs are what you say, headings and lists are what's shown, and the layout follows the content.
  - *Deckset*: `---` splits, `^` starts a note, text scales to fit, lists can build.
  - *Marp, Slidev, reveal.js, Quarto*: a speaker view with current slide, next slide, notes and a timer; an overview; PDF export through print CSS.
- **What people complain about:** one bullet per slide, two-dimensional navigation, tiny text, required markup, content silently hidden, and a speaker view that only works somewhere else.

## The rules

They live in `shared/slides.ts` (`buildDeck`), are pure, and run wherever the store does: the app, print, plugins and the `get_slides` tool. `SLIDE_RULES` in that file is the same list as text, shown in the presenter's help and given to agents.

- **No markup is needed.** A page written as an outline or a document presents as it is.
- **The page's title is the first slide**, under its collection (or the page it's a sub-page of). A page that opens with its own title as a heading doesn't say it twice.
- **A heading starts a slide** and owns what follows it, nested under it or typed after it as siblings, up to the next heading. A heading with nothing under it is a section slide. A sub-heading's slide names its parent heading above its title.
- **Where no heading is open**, a top-level line with lines under it is a slide: its text is the title, its children the body. Lines with nothing under them share a slide; one alone is a statement, set large.
- **A divider ends a slide.**
- **Depth.** A slide shows three levels (a deck option). Deeper lines stay off the slide and the speaker view says how many. A folded line keeps its children off the slide: folding is the no-markup way to hide detail.
- **Speaker notes.** A line starting `Note:` (or tagged `#notes`), with everything under it, is the notes for its slide. A folded note is still read in full.
- **Skipping.** A line tagged `#skip` is left out with everything under it; on a heading, the whole slide.
- **Long slides are continued.** A slide is split between top-level lines into parts of about equal weight ("Risks 1/2"), numbered lists keep counting, the image goes with the first part and the notes with the last. Nothing is ever clipped.
- **Layout follows content:** `title`, `section`, `statement`, `fact` (a figure such as 42% as the title, with up to two lines), `bullets`, `quote` (a lone quote, its children the source), `code`, `image`, `gallery` (pictures or videos and no text) and `split` (text beside them).
- **Linear only.** No vertical slides.
- **Reveals are off by default.** A deck option shows top-level lines one at a time; a line's children arrive with it.

Deliberately not done: paragraphs as speaker notes (iA's rule would hide content in an outliner), fragment markers, per-slide layout syntax (a plugin can set layouts), and transitions.

## Rich lines: media, charts, tables and embeds

What a line can be besides text is read in `shared/rich.ts` (pure, shared by the page, slides, print and `get_slides`) and drawn by `src/ui/rich/` and the slide's `Picture`. Each is written the way Sage or markdown already writes it.

| On the page | On a slide |
| --- | --- |
| An image line | Beside the text, alone full-slide, or several as a grid |
| An uploaded video (`.mp4`, `.webm`, `.mov`…) | A player, placed like an image |
| An uploaded sound (`.mp3`, `.m4a`, `.wav`…) | A player in the line it's on |
| `{{youtube url}}`, `{{video url}}` (YouTube, Vimeo, Loom, or a video file's address) | The player, placed like an image |
| `{{iframe https://…}}` | The page, framed (sandboxed; never one of the app's own pages) |
| A ```` ```chart ```` block | A chart |
| A ```` ```csv ````, ```` ```tsv ```` or ```` ```table ```` block | A table |
| A Markdown table, as one line's text | A table, its columns aligned as its rule row says |
| Lines typed as `\| cells \|`, one after another | One table (a `\|---\|` row under the first makes it the header) |
| `{{query …}}` | What it finds, now: lines as lines (tasks with their boxes), pages as a table of the properties their collection shows in a list. Ten at most, then "and N more" |
| `{{embed [[Page]]}}`, `{{embed ((line))}}` | What it embeds, as if written there (two embeds deep at most) |
| Any other `{{macro}}` alone on a line | Whatever draws it (a plugin), without a bullet |

- **A chart block** names its kind on the first line (`bar`, `column`, `line`; bars by default), then its data: `label: value` rows, or CSV under a row of series names (four series at most). `title:` adds a title. `query:` with `by:` (and optionally `sum:`) counts the pages a query finds by a property, live: `query: @Projects @page` / `by: Status`.
- **Charts and tables are drawn on the page too**, by the same components, because they're code blocks the app draws (`builtinCode` in `src/ui/outliner/CodeBlock.tsx`). Clicking a chart opens its text. In a table, you can edit cells directly and [comment on a cell or the whole table](comments.md#in-a-table). A plugin that registers a renderer for the same language takes over. The slash menu has *Chart*, *Table* (a Markdown table, its first cell ready), *Video* and *Web page embed*.
- **How charts are drawn** (`src/ui/rich/Chart.tsx`): one series wears the theme's accent; several take a fixed palette in a fixed order, each mode's own steps, with a legend. The palette was run through a colour-blindness check on the app's and every deck theme's surface: it keeps its separation on all of them, and where a step is under 3:1 against the surface (two on light, two on *Signal*) the legend and the printed values carry it. Text is ink, never the series colour. Bars are thin with a rounded data end, values sit at their tips, a line's value sits at its end, gridlines are hairlines. Columns carry their values only where each fits over its own column, and otherwise are read off the axis. Hovering says the values. The chart measures its box and its font, so on a slide it scales with the slide's fitted text.
- **A player loads and plays only on the stage.** Thumbnails, the speaker's preview and print show a still (a video's first frame, YouTube's poster, a page's address).
- **Next plays first.** On a slide with a video or sound that hasn't been played, the first press of Next plays it and the second moves on, which is what a clicker needs. ⇧→ skips it. YouTube and Vimeo are sent their own play message; a framed page that isn't a player is passed over.
- **A live query is run when the deck is built** (`DeckSources.query` in `buildDeck`), so a slide is what the workspace holds now, and `get_slides` shows agents the same thing.

## Deck options

Theme, reveals, hiding finished tasks, the title slide and depth are saved per page in the setting `deck:<pageId>`, so a deck looks the same for everyone who presents it. Changing them isn't an undo step. Someone who can only read keeps their changes for that presentation.

## The presenter

`src/ui/present/`: `state.ts` (what's up, moving, options, the address), `Slide.tsx` (one slide), `Presenter.tsx` (the overlay; loaded the first time something is presented), `Host.tsx` (shortcut, menu entries, commands), `themes.ts` (built-in themes and what plugins add), `present.css`.

- **A slide is laid out at a fixed size and scaled.** 1280 × 720, in its own pixels, transformed to wherever it's shown: the stage, a thumbnail, the speaker's preview, a printed page. It looks the same in all of them. On a phone held upright the slide takes the screen's shape instead (720 wide, up to 9:16) and side-by-side layouts stack.
- **Text is fitted once per slide.** `--fit` is the largest size at which nothing runs off the slide (a binary search over real layout, 0.5 to the layout's maximum), remembered per slide, shape, theme and font load. Titles never grow past their designed size, so they sit alike from slide to slide. A slide that can't fit at the smallest size scrolls.
- **A deck theme is a few custom properties** (`--dk-bg`, `--dk-fg`, `--dk-dim`, `--dk-accent`, `--dk-line`, `--dk-code-bg`, fonts). The default, *Sage*, reads the app's own theme. Inside a slide the app's tokens are remapped to the deck's, so links, tags, dates and inline code drawn by the app's own components take the deck's colours.
- **The place in the deck is a slide's id**, which is a line of the page. Edits made on another device, or by an agent, show on the slide that's up, and lines added above don't move the audience.
- **Keys** are the ones every slide tool and clicker uses: → ↓ Space PgDn N (next), ← ↑ ⇧Space PgUp P (previous), ⇧+arrow (skip reveals), Home/End, digits then Enter, O (all slides), S (speaker view), F, B or `.` (black), W or `,` (white), L (laser), E (stop and edit this slide's line), ⌘P (print), Esc. F5 is swallowed, since a clicker's start button sends it and it would reload the page. Nothing typed while presenting reaches the app underneath.
- **Leaving** scrolls the page to the line the last slide was made from and flashes it. ⌘⌥P starts from the line the caret is in, so stopping to fix a slide and going back is two keys.
- **The speaker view is a second window drawn by the same React tree** (`window.open` + a portal), not a second copy of the app. There's nothing to keep in step, it opens at once and works offline. Its styles are copies of the main window's, kept current by a `MutationObserver`. It shows the slide, what the next press brings (the next line or the next slide), notes with adjustable size, a timer and the time. If the pop-up is blocked, or on a phone, the same view opens in the presenting window (⇧S).
- **Print and PDF.** Every slide is laid out off screen at full size (so each is fitted), an `@page` rule of exactly 1280 × 720px is added for the job only, and the browser prints. Verified in Chrome: 16:9 pages, backgrounds included, no trailing blank page. Notes can be printed after each slide.
- **The address** carries `#slide=N`. Starting adds a history entry, so Back (and a phone's back gesture) ends the presentation and leaves the page where it was.
- **While presenting** the app underneath is `inert`, the screen is kept awake, and the controls rest when the pointer does.

## For agents and plugins

- **`get_slides`** (read-only tool, `shared/tools.ts`) returns each slide's layout, title, lines and notes, with the rules. To make or improve a deck an agent writes the page and checks it here; there is no separate deck to edit.
- **`this.slides`** in the plugin SDK: `present`, `stop`, `next`, `prev`, `goTo`, `current`, `getDeck`, `registerTheme`, `registerLayout`, `shape` (reshape a deck before it's shown), and the events `present.start`, `present.slide`, `present.end` ([plugins.md](plugins.md)).

## Not done yet

- **Following a presenter.** Members of a workspace could follow the presenter's slide through the sync connection, which already carries presence. That needs a "presenting" presence field and a viewer mode.
- **A phone as a remote.** The same mechanism: a second device of the same person driving the first.
- **Comments as notes.** A line's comment threads could show in the speaker view.
- **PPTX export**, drawing on slides, and a time budget with pacing.
- **Uploaded video and sound on the page** are still a file link there (they play on slides). Showing a player in the outline is a change to the page, not to presenting.
- **A collection's own views on a slide** (a board, a calendar). A live query gives its pages as a table; the other views would each need a slide layout.
- **Charts:** stacked bars, a share-of-whole bar, and more than four series aren't drawn.
- **Print outside Chrome** hasn't been checked. Safari before 18.2 ignores `@page size`.
