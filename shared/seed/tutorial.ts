// The tutorial: what a new workspace starts with. A short course of lessons in a Tutorial collection, each
// ending in tasks to try, plus a small Books collection to practise collections and views on. When it's done,
// Settings → Data removes it (./index.ts) and leaves whatever the person wrote.
import type { Workspace } from '../workspace';
import { addDays, iso, today, todayIso } from '../dates';
import { addPins } from './basics';

const COLORS = { grey: '#e9e9e7', blue: '#dde8f8', green: '#dcf0e1' };

export function tutorial(ws: Workspace) {
  const me = ws.actor.id;
  const d = (n: number) => iso(addDays(today(), n));

  // collections (newest goes to the top of the sidebar, so the lessons come last)
  const books = ws.createCollection({
    name: 'Books',
    icon: 'ti-books',
    itemName: 'Book',
    description: 'Practice for the Collections and views lesson.',
    fields: [
      { id: 'author', label: 'Author', type: 'text', icon: 'ti-user' },
      {
        id: 'status',
        label: 'Status',
        type: 'choice',
        icon: 'ti-progress',
        choices: [
          { id: 'next', label: 'To read', color: COLORS.grey },
          { id: 'reading', label: 'Reading', color: COLORS.blue },
          { id: 'finished', label: 'Finished', color: COLORS.green },
        ],
      },
      { id: 'rating', label: 'Rating', type: 'number', icon: 'ti-star' },
    ],
    views: [
      { id: 'v_board', label: 'Board', type: 'board', groupFieldId: 'status', fieldIds: ['author'], sortFieldId: 'custom' },
      { id: 'v_table', label: 'Table', type: 'table', fieldIds: ['author', 'status', 'rating'], sortFieldId: 'title', sortDir: 'asc' },
      { id: 'v_gallery', label: 'Gallery', type: 'gallery', fieldIds: ['author'], showPreviews: true },
    ],
    sidebar: { display: 'list', sortFieldId: 'title', sortDir: 'asc' },
  });
  const lessons = ws.createCollection({
    name: 'Tutorial',
    icon: 'ti-school',
    itemName: 'Lesson',
    description: 'A short tour of Sage. Remove it from Settings → Data when you’re done.',
    fields: [{ id: 'step', label: 'Step', type: 'number', icon: 'ti-list-numbers' }],
    views: [{ id: 'v_list', label: 'Lessons', type: 'list', sortFieldId: 'step', sortDir: 'asc', showPreviews: true }],
    sidebar: { display: 'list', sortFieldId: 'step', sortDir: 'asc' },
  });

  ws.createPage({ collectionId: books.id, title: 'Middlemarch', props: { author: 'George Eliot', status: 'finished', rating: 5 }, markdown: '- A study of provincial life. Every character gets a fair hearing.' });
  ws.createPage({ collectionId: books.id, title: 'The Left Hand of Darkness', props: { author: 'Ursula K. Le Guin', status: 'reading' }, markdown: '- [ ] Finish part two' });
  ws.createPage({ collectionId: books.id, title: 'Moby-Dick', props: { author: 'Herman Melville', status: 'next' }, markdown: '- Recommended by a friend. #ideas' });

  let step = 1;
  const lesson = (title: string, icon: string, markdown: string) => ws.createPage({ collectionId: lessons.id, title, icon, props: { step: step++ }, markdown });

  const start = lesson(
    'Start here',
    'ti-flag',
    `- Welcome to Sage. This short tutorial shows you around, one lesson at a time. Each lesson takes a couple of minutes and ends with things to try.
- Tick each task as you finish it: click its box, or put the cursor on the line and press **Cmd+Enter**. On Windows and Linux, use Ctrl wherever it says Cmd.
- # Lessons
  - [[Outlining basics]]: blocks, indenting, folding and zooming
  - [[Working with tasks]]: checkboxes, flags, dates and scheduling
  - [[Links and references]]: connect pages, lines and tags
  - [[The journal]]: a page for every day
  - [[Collections and views]]: properties, boards, tables and galleries
  - [[Search and live queries]]: find anything, and keep lists that update themselves
  - [[Working with agents]]: AI that reads and writes your notes with you
  - [[Make it yours]]: panels, themes, plugins, and finishing up
- # Try it
  - [ ] Tick this task
  - [ ] Click [[Outlining basics]] to start the first lesson
- # What's left
  - Every unticked task in the tutorial. Tick one here and it's done in its lesson too.
  - {{query @todo @collection=Tutorial}}`,
  );

  lesson(
    'Outlining basics',
    'ti-list-tree',
    `- Everything you write is made of blocks: one line with a bullet. A block can hold other blocks, and they move with it.
- # Try it
  - [ ] Click at the end of this line and press **Enter** to make a new block
  - [ ] In your new block, press **Tab** to indent it, then **Shift+Tab** to move it back out
  - [ ] Move a block up or down with **Alt+Shift+↑** and **Alt+Shift+↓**
  - [ ] Fold the block below with **Cmd+.**, then unfold it
    - This block belongs to the one above. It hides when its parent folds.
      - Blocks can go as deep as you like.
  - [ ] Click a bullet to zoom into that block, then press **Alt+↑** to zoom back out
  - [ ] Press **Esc** to select the block you're in. Use **↑** and **↓** to move the selection and **Shift+↑/↓** to select more.
- # Formatting
  - **Cmd+B** for **bold**, **Cmd+I** for *italic*, **Cmd+E** for \`code\`, **Cmd+Shift+H** to highlight.
  - Start a line with \`# \` for a heading, \`> \` for a quote or \`1. \` for a numbered list.
  - Type \`/\` in any block for the command menu: headings, callouts, dates, embeds and more.
  - [ ] Type \`/\` in a new block and pick **Callout: note**
- # Calculations
  - Inline code that looks like maths is calculated: \`hours = 6\` × \`rate = 80\` → \`hours * rate =\`
  - [ ] Change the 6 in \`hours = 6\` and watch the total change
- Next: [[Working with tasks]]`,
  );

  const tasks = lesson(
    'Working with tasks',
    'ti-checkbox',
    `- A task is a block with a checkbox. Start a line with \`[] \` or \`* \`, or press **Cmd+Enter** on any block.
- **Cmd+Enter** turns a block into a task, ticks it, and turns it back into text. **Cmd+L** marks a task done.
- # Try it
  - [ ] Make a new block, type \`[] \` and write a task
  - [ ] Add a date to this task: at the end of the line, type \`@\` then \`friday\`, and pick the date
  - [ ] Put the cursor on this line and press **Cmd+Shift+J**. It now also shows on today's journal.
  - [ ] This one was due yesterday, so it counts as overdue @${d(-1)}
  - A date on a task makes it due then. Search \`@overdue\` or \`@due\` to find them.
- # Flags
  - Start a task with a marker to flag it. Each flag has its own search term. Tick these when you've seen them.
  - [!] Important: \`[!]\`, found with \`@important\`
  - [>] In progress: \`[>]\`, found with \`@inprogress\`
  - [?] To discuss: \`[?]\`, found with \`@discuss\`
  - [|] Blocked or waiting: \`[|]\`, found with \`@waiting\`
  - [*] Starred: \`[*]\`, found with \`@starred\`
- Next: [[Links and references]]`,
  );
  const taskLine = ws.store.childrenOf(tasks.id, null)[0];

  lesson(
    'Links and references',
    'ti-link',
    `- Links connect your notes. Type \`[[\` and the start of a page's name to link to it. If no page has that name, clicking the link creates one.
  - This lesson links back to [[Start here]], so [[Start here]] lists this line at the bottom of its page.
- Type \`((\` to refer to a single line instead of a whole page. A reference shows that line's current text, so it's never out of date:
  - ((${taskLine.id}))
- To show a whole page or line in place, embed it: type \`/\` and pick **Embed page** or **Embed block**.
  - {{embed ((${taskLine.id}))}}
- Tags such as #ideas link too: click one to see everything tagged with it.
- # Try it
  - [ ] Type \`[[\` in a new block and link to [[The journal]]
  - [ ] Open [[Start here]] and scroll to the bottom to find this lesson in its references
  - [ ] Click #ideas to see what else has that tag
- Next: [[The journal]]`,
  );

  lesson(
    'The journal',
    'ti-calendar-event',
    `- The journal has a page for every day. Today is at the top; scroll down for earlier days.
- It's the place for things that don't need a page of their own yet: meeting notes, ideas, what you did. Link to pages from it and they'll show up there too.
- # Try it
  - [ ] Press **Cmd+J** to open today's journal and write one line about your day
  - [ ] Find the task you scheduled in [[Working with tasks]] on today's page
  - [ ] Type \`@\` then \`tomorrow\` and pick the date. Click it to open tomorrow's page.
- Next: [[Collections and views]]`,
  );

  lesson(
    'Collections and views',
    'ti-layout-board',
    `- Pages live in collections. A collection gives its pages properties, and shows them as a list, table, board, gallery or calendar.
- These lessons are a collection, and so is **Books** in the sidebar. Your own pages go in **Notes** unless you choose another collection.
- # Try it
  - [ ] Open **Books** in the sidebar and switch between its Board, Table and Gallery views
  - [ ] On the board, drag a book to another column. Its Status changes to match.
  - [ ] Add a book with the **+** button and fill in its Author
  - [ ] On a book's page, click **Add property…** and add a **Date & Time** property called "Finished on"
- # Pages
  - Every page has a ··· menu at the top right. From there you can pin it to the sidebar, add a sub-page, or switch to document mode, which hides the bullets for long writing.
  - [ ] Pin this page to the sidebar from its ··· menu
- Next: [[Search and live queries]]`,
  );

  lesson(
    'Search and live queries',
    'ti-search',
    `- **Cmd+K** jumps to any page, date or collection. **Cmd+Shift+F** searches every line.
- Search understands more than words: "exact phrases", #tags, \`@todo\`, \`@overdue\`, \`@due <= "this week"\`, \`@important\`, and properties such as \`@Books.Status=Reading\`. Combine them with AND, OR, NOT and parentheses.
- A live query keeps its results up to date wherever you put it. This one lists overdue tasks, and you can tick them right here:
  - {{query @todo @overdue}}
- # Try it
  - [ ] Press **Cmd+K**, type "books" and press Enter
  - [ ] Press **Cmd+Shift+F** and search for \`@important\`
  - [ ] Make your own live query: type \`/\`, pick **Live query**, and search for \`#ideas\`
- Next: [[Working with agents]]`,
  );

  lesson(
    'Working with agents',
    'ti-robot',
    `- Agents work in your workspace with you. They read and write the same pages you do, every change they make is marked as theirs, and you can undo all of an agent's changes from **Settings → Agents & API**.
- # The built-in agent
  - Press **Cmd+Shift+A** to ask it anything about your notes, or to do something with them.
  - [ ] Press **Cmd+Shift+A** and ask: "What's left to do in the tutorial?"
- # Your own agent
  - Connect Claude or any other MCP client to this workspace from **Settings → Agents & API**.
- # Background agents
  - A background agent works on its own, on a schedule, such as planning your day every weekday morning. Each one is a page in **Agents**: its text says what to do.
  - To make one, press **+** next to **Agents** in the sidebar. It stays off until you turn it on.
- Next: [[Make it yours]]`,
  );

  lesson(
    'Make it yours',
    'ti-palette',
    `- # Work your way
  - **Cmd+click** a link to open it in a panel beside this one. **Cmd+Shift+\\\\** splits the view.
  - **Cmd+Shift+Enter** turns on focus mode. **Cmd+\\\\** folds the sidebar into a strip of icons.
  - **Cmd+P** lists every command.
  - Change the theme in **Settings → Appearance**.
  - Any page is a presentation: open its **⋯** menu and choose **Present**. Headings become slides, and a line starting "Note:" is for your eyes only.
  - Plugins add commands, menu entries, deck themes and more: see **Settings → Plugins**.
  - Bring your notes from Markdown, Logseq, Obsidian or Thymer in **Settings → Data**.
- # Finish
  - [ ] Remove the tutorial: open [Settings → Data](/settings/data) and, at the bottom, choose **Remove tutorial**. The lessons go to the trash; pages you made and lines you wrote in your journal stay.`,
  );

  // The first thing a new person sees is today's journal, so it teaches by doing: write a line, date it, find
  // it again. These lines are siblings, not a list under a heading, so that Enter after any of them makes a line
  // that stays when the tutorial is removed.
  const j = ws.journal(todayIso(), me);
  ws.insertMarkdown(j.id, `- Welcome to Sage. This is your journal. It has a page for every day, and you can write anything here.
- [ ] Add something you need to do: press **Enter** at the end of this line and write it down
- [ ] Give it a day: at the end of your line, type \`@\` then \`today\`, and pick the date
- [ ] Open **Tasks** in the sidebar. It's there too, and you can tick it in either place.
- After that, take the short tour in [[Start here]], [import your notes](/settings/data) or [connect an agent](/settings/agents).`);

  addPins(ws, [start.id]);
}
