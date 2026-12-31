import type { Doc } from '../pages';
import { outline, page, pill, table, terminal } from '../figures';

export const guides: Record<string, Doc> = {
  'getting-started': {
    title: 'Get started with Sage in ten minutes',
    description: 'A first session in Sage: write in the journal, make a task, link a page and put it on a board. No account needed to follow along.',
    heading: 'Your first <em>ten minutes.</em>',
    lede: 'Pick something real you’re planning this week. By the end you’ll have it in your journal, on a page of its own and on a board.',
    figure: page('Journal', 'Today', outline(`
Planning the [[Workshop]]
  [ ] Book a room @2026-06-12
  [ ] Ask [[Maya]] who’s coming`)),
    body: `
<p>Go to <a href="/">Sage</a> and sign in with GitHub, or choose <strong>Try without an account</strong> to keep everything in this browser. On Windows and Linux, use Ctrl wherever this says ⌘.</p>
<h2>1. Write down what’s on your mind</h2>
<ol>
<li>Press <kbd>⌘J</kbd> to open today’s journal.</li>
<li>Write a line: “Planning the workshop”. Press Enter.</li>
<li>Press Tab to indent the next line, and add a couple of details.</li>
</ol>
<h2>2. Make something to do</h2>
<ol>
<li>On a new line, type <code>[]</code> and a space. That’s a task.</li>
<li>Write “Book a room”, then type <code>@friday</code> and pick the date.</li>
<li>Open <strong>Tasks</strong> in the sidebar and choose <strong>Upcoming</strong>. It’s there too. Tick it in either place.</li>
</ol>
<h2>3. Give the project a page</h2>
<ol>
<li>Go back to the journal. Change “workshop” to <code>[[Workshop]]</code> and pick the option to create it.</li>
<li>Click the link. The page is empty apart from its references, which show the line you came from.</li>
<li>Write what you know so far. Headings start with <code># </code>.</li>
</ol>
<h2>4. See it on a board</h2>
<ol>
<li>Open <strong>Books</strong>, the practice collection. Switch between Board, Table and Gallery.</li>
<li>Drag a card to another column and open its page. Its status has changed.</li>
<li>To make one for your projects, press <strong>+</strong> beside Collections in the sidebar. Add a Status property and a board view.</li>
</ol>
<h2>5. Ask about it</h2>
<p>Press <kbd>⌘⇧A</kbd> and ask “What do I need to do for the workshop?” If you’d like to see what an agent does before it does anything, switch the chat to Suggest first.</p>
<h2>Where next</h2>
<p>Your workspace has a page called <strong>Start here</strong> with eight short lessons. When you’ve finished with them, <strong>Settings → Data</strong> removes the lessons and keeps what you wrote.</p>
${table(['Keys', 'What they do'], [
  ['<kbd>⌘J</kbd>', 'Open today’s journal'], ['<kbd>⌘K</kbd>', 'Jump to a page'], ['<kbd>⌘⇧F</kbd>', 'Search every line'],
  ['<kbd>⌘P</kbd>', 'Every command, by name'], ['<kbd>⌘Enter</kbd>', 'Make a task, or tick it'], ['<kbd>/</kbd>', 'Insert something other than text'],
])}`,
    next: ['guides/import-notes', 'guides/connect-an-agent', 'use-cases/daily-notes'],
  },
  'import-notes': {
    title: 'Import notes from Logseq, Obsidian or Thymer',
    description: 'Move a Logseq graph, an Obsidian vault or a Thymer export into Sage. Preview the import, check the result and run it again without duplicates.',
    heading: 'Bring your notes. <em>Keep the originals.</em>',
    lede: 'Sage reads your files, shows you what it’s going to make and waits. Nothing is written until you choose Import, and your original files aren’t changed.',
    body: `
<h2>Before you start</h2>
${table(['From', 'What to bring'], [
  ['Logseq', 'The graph’s folder, or a ZIP of it. This works with file graphs'],
  ['Obsidian', 'The vault’s folder, or a ZIP, with attachments'],
  ['Thymer', 'A Markdown Export ZIP, or a Markdown Mirror folder'],
  ['Anything else', 'Markdown files. Each one becomes a page'],
])}
<h2>Import</h2>
<ol>
<li>Open <strong>Settings → Data → Import from another app</strong>.</li>
<li>Choose the ZIP or folder. Sage works out which app it came from.</li>
<li>Read the preview. It lists the pages, tasks and files it found and anything that won’t carry over.</li>
<li>Choose <strong>Import</strong>.</li>
</ol>
<p>If you’re only trying Sage out, make a separate workspace for it. You can delete that later without touching anything else.</p>
<h2>What carries over</h2>
${table(['', 'Logseq', 'Obsidian'], [
  ['Daily notes', 'Journal days', 'Journal days'],
  ['Structure', 'One collection. Namespaces become sub-pages', 'Each top-level folder becomes a collection'],
  ['Properties', 'Page properties, with their types worked out', 'Frontmatter, with its types worked out'],
  ['Links', 'Pages, block references, embeds and aliases', 'Wikilinks, block and heading links, and embeds'],
  ['Tasks', 'Markers, deadlines, scheduled days and logged time', 'Checkboxes, plus dates from the Tasks plugin'],
  ['Queries', 'Simple ones are translated', 'Left as text'],
  ['Left behind', 'Org pages, whiteboards, drawings', 'Canvases, drawings, hidden comments'],
])}
<h2>Check it</h2>
<ul>
<li>Open a page you know well. Look at its links, tasks and attachments.</li>
<li>Search for <code>@todo</code> and see if the number of open tasks sounds right.</li>
<li>Read the report for anything that needs a hand.</li>
</ul>
<h2>Import again later</h2>
<p>If you keep using the old app for a while, import a fresh copy whenever you like. Sage updates the pages it made last time and leaves alone the lines you added.</p>`,
    faq: [
      ['Can I import from Roam or Notion?', 'There’s no dedicated importer for either. Export as Markdown and import the files. Pages, headings and bullets come through. Check links and references, and expect to rebuild any databases.'],
      ['How do I get my notes out again?', '<strong>Settings → Data → Export</strong> gives you Markdown and JSON. The CLI can mirror your pages to a folder. Save attachments separately.'],
    ],
    next: ['compare/logseq', 'compare/obsidian', 'guides/getting-started'],
  },
  'connect-an-agent': {
    title: 'Connect Claude or another AI agent to Sage',
    description: 'Add Sage to Claude, Claude Code or any MCP client, choose what it can touch and try a first request. Or use the Sage CLI in a script.',
    heading: 'Connect <em>an agent.</em>',
    lede: 'Sage has a remote MCP server, so there’s nothing to install. Start with read-only access and one question you already know the answer to.',
    body: `
<p>You’ll need a synced workspace. If you host Sage yourself, use your own address in place of <code>sage.tk.gg</code>.</p>
<h2>Claude on the web, desktop or phone</h2>
<ol>
<li>In Claude’s settings, open Connectors and add a custom one.</li>
<li>Name it <code>sage</code> and enter <code>https://sage.tk.gg/mcp</code>.</li>
<li>Sign in to Sage. Choose a workspace and read-only or edit access, then approve.</li>
</ol>
<h2>Claude Code</h2>
${terminal('claude mcp add --transport http sage https://sage.tk.gg/mcp')}
<p>Then type <code>/mcp</code> in a session to sign in.</p>
<h2>Any other MCP client</h2>
<p>Add a remote server with the same address. If the client can’t sign in through a browser, make a token under <strong>Settings → Agents &amp; API</strong> and send it as a bearer token.</p>
<h2>Try it</h2>
<ol>
<li><strong>Ask something you can check.</strong> “Which tasks in Sage are overdue?” Compare the answer with a search for <code>@todo @overdue</code>.</li>
<li><strong>Ask for something small.</strong> With edit access: “Add ‘Call the venue’ to today’s journal as a task for Friday.” It appears in Sage straight away with the agent’s name on it.</li>
<li><strong>Undo it.</strong> Open <strong>Settings → Agents &amp; API</strong>, find the agent and revert its changes.</li>
</ol>
<h2>From a terminal</h2>
<p>The CLI is handy for scripts and for agents that prefer a shell. Pair it with a workspace in your browser:</p>
${terminal('npm install --global @mattietk/sage@preview', 'sage connect', 'sage search "@todo @overdue"', 'sage capture "Call the venue"')}
<h2>What it can reach</h2>
<ul>
<li>One workspace per connection, all of it. There’s no access to single pages.</li>
<li>Never more than you can do. If you’re a reader, so is the agent.</li>
<li>It stays connected until you revoke it in <strong>Settings → Agents &amp; API</strong>.</li>
</ul>
<p>Notes can contain instructions written by other people. Give edit access to agents you’re watching, and read-only to the rest.</p>`,
    next: ['use-cases/agent-memory', 'guides/schedule-an-agent', 'features/agents'],
  },
  'schedule-an-agent': {
    title: 'Schedule a background agent',
    description: 'Write an agent’s job on a page, test it by hand and put it on a schedule. It runs on the server, so your laptop can be closed.',
    heading: 'Write the job once. <em>Read it with your coffee.</em>',
    lede: 'A background agent is a page. The text is its instructions and the properties say when to run. It works on the server, so your devices can be off.',
    figure: page('Agents', 'Monday summary', outline(`
Read last week’s journal.
List what we decided and who’s doing what.
Find tasks that were due and are still open.
Keep it under ten lines.`), pill('Mondays at 08:00', 'green')),
    body: `
<h2>1. Choose personal or workspace</h2>
${table(['', 'Personal', 'Workspace'], [
  ['Who can see it', 'Only you', 'Everyone in the workspace'],
  ['Can edit shared pages', 'No. You choose what to publish', 'Yes'],
  ['Can use GitHub, Linear, Notion or other services', 'Yes, ones you’ve connected', 'No'],
  ['Good for', 'A morning briefing for yourself', 'A summary the team reads'],
])}
<h2>2. Write the instructions</h2>
<p>Press <strong>+</strong> beside Agents in the sidebar. Write the job as if you were asking a colleague. Say what to read, what to produce, where to put it and how long it should be.</p>
<p>Name the pages. “Read <code>[[Website decisions]]</code>” is quicker and more reliable than “read our decisions”.</p>
<h2>3. Test it</h2>
<p>Choose <strong>Run now</strong> and read the answer. Open the run to see each step it took. If it missed something, change the instructions and run it again. It’s usually one line that needs to be more specific.</p>
<h2>4. Set the schedule</h2>
<p>Type it in words, check the time zone and turn on <strong>Enabled</strong>.</p>
${terminal('weekdays at 8:30', 'every monday and thursday at 8am', 'every 2 hours')}
<h2>What it costs</h2>
<p>Each time an agent calls a model it uses one of the workspace’s background requests. On sage.tk.gg a workspace gets ten a day, and one run can use several. If you host Sage you set the limits and pay the provider.</p>
<h2>If a run goes wrong</h2>
<ul>
<li><strong>It stopped halfway.</strong> It may have used up the day’s requests. Edits it had already made are still there.</li>
<li><strong>It changed the wrong thing.</strong> Revert its edits from the page or from <strong>Settings → Agents &amp; API</strong>.</li>
<li><strong>It didn’t see your latest note.</strong> The server only has what’s synced. Check the sync icon.</li>
</ul>`,
    next: ['features/agents', 'guides/connect-an-agent', 'use-cases/project-planning'],
  },
  search: {
    title: 'Search and live queries: a cheat sheet',
    description: 'Search terms for tasks, dates, tags, properties and links in Sage, with examples to copy. Use the same words in search, live lists and view filters.',
    heading: 'Search terms <em>worth knowing.</em>',
    lede: 'Press ⌘⇧F and type words to search every line. Add one of these to be more exact. They also work in live lists, view filters, the CLI and anything an agent asks.',
    body: `
<h2>Tasks</h2>
${table(['Type this', 'To find'], [
  ['<code>@todo</code>', 'Open tasks'],
  ['<code>@todo @overdue</code>', 'Open tasks past their date'],
  ['<code>@due <= "this week"</code>', 'Anything due by the end of this week'],
  ['<code>@important</code>', 'Tasks flagged important. Try <code>@inprogress</code>, <code>@waiting</code> or <code>@discuss</code> too'],
  ['<code>@todo @me</code>', 'Open tasks that mention you'],
])}
<h2>Words, tags and links</h2>
${table(['Type this', 'To find'], [
  ['<code>"small groups"</code>', 'That exact phrase'],
  ['<code>#planning</code>', 'Everything with the tag'],
  ['<code>#theme/</code>', 'Every tag that starts with theme/'],
  ['<code>@linkto="Workshop"</code>', 'Lines that link to a page'],
  ['<code>@modified_at=thisweek</code>', 'What changed this week'],
])}
<h2>Pages and their properties</h2>
<p>Add <code>@page</code> to get pages back instead of lines.</p>
${table(['Type this', 'To find'], [
  ['<code>@Projects @page</code>', 'Every page in Projects'],
  ['<code>@Projects.Status="In progress" @page</code>', 'Pages with that status'],
  ['<code>@Books.Rating >= 4 @page</code>', 'Pages where a number is at least 4'],
  ['<code>@Projects @archived @page</code>', 'Archived pages, which other searches leave out'],
])}
<h2>Combine them</h2>
<p>Terms next to each other must all match. Use <code>OR</code>, <code>NOT</code> and brackets for anything else, and <code>@sort=</code> to order the results.</p>
${terminal('@todo (#planning OR @linkto="Workshop") NOT @waiting @sort=due')}
<h2>Keep a search on a page</h2>
<p>Type <code>/</code>, choose <strong>Live query</strong> and write the search. The list updates itself, and you can tick off tasks inside it. In Markdown it’s just a line:</p>
${terminal('{{query @todo @overdue}}')}
<p>On a page or in a template, <code>$currentpage</code> means the page you’re on. This lists every open task that links to it:</p>
${terminal('{{query @todo @linkto=$currentpage}}')}`,
    next: ['features/tasks', 'features/collections', 'guides/connect-an-agent'],
  },
  'self-host': {
    title: 'Host Sage on your own Cloudflare account',
    description: 'Install Sage in your own Cloudflare account with the CLI. See what you need, what the installer creates and what you’re responsible for afterwards.',
    heading: 'Your own Sage, <em>on your own domain.</em>',
    lede: 'It’s the same app as sage.tk.gg, in your Cloudflare account. The guided installer limits sign-in to your email and asks before it creates anything.',
    body: `
<h2>What you need</h2>
<ul>
<li>A Cloudflare account with a domain on it</li>
<li>Node.js 24, which includes npm</li>
<li>Somewhere safe to keep a recovery key</li>
</ul>
<p>Cloudflare may charge for what you use. The plan lists possible charges before you agree to it.</p>
<h2>Install</h2>
${terminal('npm install --global @mattietk/sage@preview', 'sage setup --plan', 'sage setup')}
<ol>
<li><code>sage setup --plan</code> prints what would happen. It works offline and doesn’t contact Cloudflare.</li>
<li><code>sage setup</code> asks for the hostname and who can sign in, then shows the exact resources and waits for you to confirm.</li>
<li>It fetches the matching source from GitHub, creates the storage and keys, backs the keys up and asks again before it deploys.</li>
<li>If your account is new, it sets up private sign-in too. It may open one Cloudflare page in your browser and wait for it.</li>
<li>Sign in at your new address. Then connect the CLI with <code>sage connect</code> and your address.</li>
</ol>
<h2>What’s private</h2>
<p>Notes and attachments are encrypted in storage. Your server decrypts them to sync and to run agents, so anyone who administers it could read them. Workers AI is off unless you turn it on. If you use a model, its provider sees what’s sent to it.</p>
<h2>What becomes your job</h2>
<ul>
<li><strong>The keys.</strong> If you lose the recovery key and the original, the notes can’t be decrypted.</li>
<li><strong>Backups.</strong> Export your workspaces, and keep the installer’s folder somewhere other than your laptop.</li>
<li><strong>Upgrades.</strong> Install a newer release of the CLI and run <code>sage upgrade</code> from the same folder.</li>
</ul>
<p>The <a href="https://github.com/MattieTK/sage/blob/main/docs/setup.md">setup documentation</a> covers public sign-up, manual deployment and administration.</p>`,
    faq: [
      ['Can I just try it on my computer first?', 'Yes. Clone the repository and run it locally with a sample account. You don’t need Cloudflare for that. The steps are in the setup documentation.'],
      ['Can I move from sage.tk.gg later?', 'Yes. Export from one and import into the other. Accounts and data are separate, so nothing moves by itself. Save attachments separately.'],
    ],
    next: ['features/offline', 'guides/import-notes', 'guides/connect-an-agent'],
  },
};
