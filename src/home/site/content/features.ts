import type { Doc } from '../pages';
import { board, outline, page, pill, suggestion, table, terminal } from '../figures';

export const features: Record<string, Doc> = {
  outliner: {
    title: 'An outliner for linked notes and documents',
    description: 'In Sage every line is a block. Fold it, move it, link to it or show it in two places. Switch a page to document mode when you want prose.',
    heading: 'Write first. <em>Tidy up later.</em>',
    lede: 'Each line in Sage is a block with its own bullet. Press Tab to tuck it under the one above. When you move a line, everything beneath it comes along.',
    figure: page('Notes', 'Workshop notes', outline(`
# Before the session
  Check the guest list on [[Workshop]]
  [ ] Share the [[Welcome pack]]
# What worked last time
  Small groups made it easier to speak up. #facilitation
    ==Four people== was about right
  Keep the last ten minutes for questions`)),
    body: `
<h2>One line can live in several places</h2>
<p>Type <code>[[</code> to link to a page, or <code>((</code> to point at a single line. A reference shows the line’s current words, so when you correct the original, every copy is right too. Embed a whole page or a branch of an outline to read it in place.</p>
<p>At the bottom of each page you’ll find every line that links to it. Sage also lists mentions you haven’t linked yet.</p>
<h2>Keep long pages under control</h2>
<ul>
<li><strong>Zoom in.</strong> Click a bullet to see just that branch. <kbd>Alt+↑</kbd> takes you back out.</li>
<li><strong>Fold to a level.</strong> Collapse a page to its headings, then open the part you need.</li>
<li><strong>Jump by outline.</strong> <kbd>⌘⇧O</kbd> lists the headings and marks where you are.</li>
<li><strong>Split it up.</strong> Turn a line into its own page, or move it to another one. References to it keep working.</li>
</ul>
<h2>Bullets when you want them</h2>
<p>Any page can switch to document mode, which hides the bullets for longer writing. Underneath it’s still an outline, so you can switch back.</p>
<h2>More than text in a line</h2>
<p>Type <code>/</code> for headings, quotes, callouts, code, images, files, tables and charts. A line can also do sums. Name a number once and use it further down:</p>
${page('Notes', 'Venue costs', outline(`
Room hire \`hours = 6\` at \`rate = 80\`
Total \`hours * rate = 480\`
Lunch for twelve is extra`))}
<h2>Turn it into a talk</h2>
<p>Press <kbd>⌘⌥P</kbd> to present the page you’re on. Headings become slides and lines starting <code>Note:</code> stay in your speaker view. There’s no second document to keep up to date.</p>`,
    faq: [
      ['Can I undo a mistake?', 'Yes. Undo works across moves, folds and bulk edits. Page history lets you step back through earlier versions, see what each one changed and restore one.'],
      ['Does it use Markdown?', 'Each line is stored as Markdown text. The usual shortcuts work as you type, such as <code># </code> for a heading and <code>**bold**</code>. You can export the whole workspace as Markdown.'],
    ],
    next: ['features/tasks', 'use-cases/research', 'compare/logseq'],
  },
  tasks: {
    title: 'Tasks that live in your notes',
    description: 'Turn any line into a task, give it a date and find it again from the journal, a project page or a search. Tick it once and it’s done everywhere.',
    heading: 'Tasks belong <em>where you wrote them.</em>',
    lede: 'You think of something to do halfway through a note. Make that line a task and carry on. Sage collects it for you, and you can still see why it was there.',
    figure: page('Journal', 'Monday, 8 June', outline(`
Weekly plans with [[Maya]]
  [x] Send the invitations
  [!] Book 12 seats for the [[Workshop]] @2026-06-11
  [>] Pick a discussion host
  [|] Hear back from the venue @2026-06-10`)),
    body: `
<h2>Start with a pair of brackets</h2>
<p>Type <code>[] </code> at the start of a line, or press <kbd>⌘Enter</kbd> on one you’ve already written. Type <code>@friday</code> or <code>@next tuesday</code> and pick the date to set when it’s due.</p>
<p>The task stays in its outline, with its context above and any subtasks beneath. A heading over a list of tasks shows how many are finished.</p>
<h2>Look at the same task from different places</h2>
${table(['', 'What you see'], [
  ['Today’s journal', 'Upcoming tasks at the top, plus anything you’ve scheduled for today'],
  ['Tasks', 'Everything that’s open across the workspace, with a link back to each page'],
  ['A project page', 'The tasks on it, and tasks elsewhere that link to it'],
  ['A live query', 'Any list you can describe, such as overdue tasks tagged #planning'],
])}
<p>These are all the same line. Tick it in one and it’s ticked in the rest.</p>
<h2>Say what state it’s in</h2>
<p>A task can be important, in progress, waiting, up for discussion or starred. Type the mark inside the brackets, such as <code>[!]</code> for important, or choose it from the line’s menu. Each has its own search term.</p>
<h2>Lists that keep themselves up to date</h2>
<p>Put a query on any page and it stays current. This one collects open tasks for a weekly review:</p>
${terminal('{{query @todo (@overdue OR @due <= "this week") @sort=due}}')}
<p>See <a href="/guides/search">search and live queries</a> for more to copy.</p>`,
    faq: [
      ['What’s the difference between due and scheduled?', 'A date in the task is when it’s due. Scheduling (<kbd>⌘⇧J</kbd>) puts the task on a day in your journal, which is when you plan to do it. You can use either or both.'],
      ['Can I assign a task to someone?', 'Mention a member with <code>@</code> and they can find it by searching for tasks that mention them. Comments can be assigned too.'],
    ],
    next: ['use-cases/daily-notes', 'features/collections', 'guides/getting-started'],
  },
  collections: {
    title: 'Collections: tables, boards, calendars and galleries',
    description: 'Give pages a status, a date or an owner and see them as a table, board, list, calendar or gallery. Every card opens as a full page of notes.',
    heading: 'One set of pages, <em>five ways to look.</em>',
    lede: 'A collection is a group of pages that share properties, like projects with a status or books with an author. Pick the view that answers today’s question.',
    figure: board([
      ['Planned', 'blue', [['Discussion host', 'Maya · 15 Jun'], ['Reading group', 'Ada · 20 Jun']]],
      ['In progress', 'amber', [['Workshop', 'Ada · 11 Jun'], ['Welcome pack', 'Maya · 10 Jun']]],
      ['Done', 'green', [['Invitations', 'Ada · 6 Jun']]],
    ]),
    body: `
<h2>Change the view, keep the work</h2>
<ul>
<li><strong>Table</strong> to compare and sort, with properties you can edit in place.</li>
<li><strong>Board</strong> to see what’s moving. Drag a card and its status changes.</li>
<li><strong>Calendar</strong> to spot the week that’s too full.</li>
<li><strong>Gallery</strong> for anything with a cover image.</li>
<li><strong>List</strong> when you only need the names.</li>
</ul>
<p>A collection can have several views, each with its own filter, sorting and grouping.</p>
<h2>A card is a page</h2>
<p>Open one and you’re in a normal Sage outline, with notes, tasks, files and links. Properties sit at the top. The board is built from the pages you already write in, so there’s nothing to copy across.</p>
<h2>Properties</h2>
<p>Text, number, choice, date, person, link to a page, tag, web address, file, image, checkbox and formula. Give the collection a template and each new page starts with the properties and headings you want.</p>
<h2>Ask it questions</h2>
<p>The query language that finds lines finds pages too. Use a property’s name to filter:</p>
${terminal('@Projects.Status="In progress" @page @sort=due', '@Books.Rating >= 4 @page')}
<p>Save one as a view’s filter, or drop it into a page as a live list.</p>`,
    faq: [
      ['Can a page be in two collections?', 'A page belongs to one collection. To bring pages from several together, make a dynamic collection with a query across them, or link between them with a property.'],
      ['Do I have to set this up first?', 'No. New pages go into Notes, a collection with just tags. Add a property when you notice you need one.'],
    ],
    next: ['use-cases/project-planning', 'compare/notion', 'features/plugins'],
  },
  agents: {
    title: 'AI agents that work in your notes',
    description: 'Chat with your notes, schedule an agent overnight or connect Claude over MCP. Every edit is labelled with who made it, and you can undo it.',
    heading: 'Give an agent a job. <em>Check its work.</em>',
    lede: 'Agents read and write the same pages you do. Their edits carry their name, their suggestions wait for your answer, and you can undo everything one has done.',
    figure: page('Journal', 'Monday, 8 June', outline(`
Weekly plans with [[Maya]]
  [ ] Book ==8 seats== for the [[Workshop]]
  [ ] Pick a discussion host`)) + suggestion('Planning agent', 'Twelve people confirmed on the Workshop page. Shall we book four more?', '8 seats', '12 seats'),
    body: `
<h2>Three ways to work with one</h2>
${table(['', 'Good for', 'Runs'], [
  ['Chat in Sage', 'Asking about your notes, or changing a page together', 'While the app is open'],
  ['Background agents', 'A regular job, such as a Monday summary', 'On a schedule, even when your laptop is shut'],
  ['Your own agent', 'Claude, Cursor or a script that needs your notes', 'Wherever you run it, over MCP or the CLI'],
])}
<h2>You choose how much it can do</h2>
<p>Chat has three modes. <strong>Read only</strong> answers questions. <strong>Suggest</strong> can leave comments with proposed edits. <strong>Edit</strong> can change pages. When you connect an outside agent you pick one workspace and whether it can write.</p>
<h2>Its instructions are a page</h2>
<p>A background agent is a page in the Agents collection. What you write there is the job. Set a schedule in words, such as “weekdays at 8:30”, then read each run’s answer and the steps behind it on the same page.</p>
${page('Agents', 'Monday summary', outline(`
Read last week’s journal and list what we decided.
Find tasks that were due and are still open.
Write it up under “Last week” on today’s journal.`), pill('Mondays at 08:00', 'green'))}
<h2>Personal or shared</h2>
<p>A personal agent is private to you. It can use services you’ve connected, such as GitHub, Linear or Notion, and it can’t edit the workspace. A workspace agent can edit shared pages, and members can read its instructions and history. It can’t reach outside services.</p>
<h2>When it gets something wrong</h2>
<p>Every change is attributed. Review what an agent did to a page and revert it in one step. Page history shows each version, whoever made it.</p>`,
    faq: [
      ['Which models does it use?', 'Cloudflare Workers AI by default. For chat you can add your own OpenAI or Anthropic API key. On sage.tk.gg each person gets ten included chat requests a day, and each workspace gets ten for its background agents. A request made to handle a tool’s result counts too.'],
      ['Do I have to use AI?', 'No. Nothing runs until you ask a question or turn an agent on.'],
      ['Who sees my notes when an agent runs?', 'The AI provider receives the parts the agent reads. Sage’s server also decrypts them to do the work. If you host Sage yourself, that server is yours.'],
    ],
    next: ['guides/connect-an-agent', 'guides/schedule-an-agent', 'use-cases/agent-memory'],
  },
  offline: {
    title: 'Local-first notes that work offline',
    description: 'Sage opens from the copy on your device, takes edits without a connection and syncs them when you’re back. See how it works and what it can’t do.',
    heading: 'No signal? <em>Keep writing.</em>',
    lede: 'Your workspace is stored on your device and opens from there. Edits save straight away and sync when there’s a connection.',
    figure: `<div class="fg-note" style="width:auto;margin:0"><div class="fg-by"><i></i>Offline<small>3 edits waiting</small></div><p>Saved on this device. They’ll sync when you reconnect.</p></div>` + page('Journal', 'Thursday, 11 June', outline(`
On the train to the [[Workshop]]
  [x] Read the feedback from last time
  [ ] Ask the venue about the screen
  Start with a question instead of slides`)),
    body: `
<h2>What works offline</h2>
<p>Reading, writing, searching, ticking off tasks and changing views. Open a workspace online once so your device has a copy. Files come down as you view them, or all at once from the sync menu before a journey.</p>
<h2>What happens when you reconnect</h2>
<p>Your device sends its edits and collects everyone else’s. Changes to different lines both stay. If two people change the same line’s text while apart, the later edit wins.</p>
<h2>No account needed to start</h2>
<p>You can keep a workspace in one browser without signing in. There’s no sync and no background agents, and clearing the browser’s data deletes it, so export a copy of anything important. If you sign in later you can upload it.</p>
<h2>Who can read synced notes</h2>
<p>Notes and attachments are encrypted in storage. The server can decrypt them for you, your members and the agents you’ve allowed, which is how an agent can work while your devices are off. That means Sage isn’t end-to-end encrypted. If you need notes that no server can ever read, choose an app that offers that, or keep a device-only workspace.</p>
<p>You can also <a href="/guides/self-host">host Sage yourself</a>, so the server that decrypts them is your own.</p>`,
    faq: [
      ['Does it work on my phone?', 'Yes, in the browser. Add Sage to your home screen and it opens like an app, with a quick capture button and a place in the share menu on phones that support it.'],
      ['Can agents see my offline edits?', 'Agents on the server see edits once they’ve synced. Chat in the app works from your device’s copy but needs a connection to reach the model.'],
    ],
    next: ['guides/self-host', 'compare/obsidian', 'guides/getting-started'],
  },
  plugins: {
    title: 'Plugins and interactive artifacts',
    description: 'Add commands, views and agent tools with JavaScript plugins, or put a small interactive app inside a note. Review the code before it runs.',
    heading: 'Small apps, <em>inside your notes.</em>',
    lede: 'Need a poll, a calculator or a chart nobody else would want? Ask an agent to build it and it appears as a block on the page.',
    figure: page('Projects', 'Discussion host', outline(`
Choose a host for the next discussion.`) + `<div class="fg-split" style="grid-template-columns:repeat(3,1fr);margin-top:14px"><div class="fg-card"><b>Maya</b><span>2 votes</span></div><div class="fg-card"><b>Sam</b><span>1 vote</span></div><div class="fg-card"><b>Jo</b><span>1 vote</span></div></div>`),
    body: `
<h2>Artifacts</h2>
<p>An artifact is a self-contained piece of HTML that runs in a block. It picks up your theme, works in presentations and can be opened full screen. Each one runs in a sandbox, so it can’t read your notes or your account.</p>
<p>Type <code>/artifact</code> to write one, or ask an agent. You can always see and edit the code.</p>
<h2>Plugins</h2>
<p>Plugins change the app itself. One can add:</p>
<ul>
<li>commands with keyboard shortcuts, and entries in page and line menus</li>
<li>slash commands and <code>{{macros}}</code></li>
<li>collection views, code block renderers and presentation themes</li>
<li>tools that the chat agent can use</li>
</ul>
<p>They’re written in JavaScript and compatible with Thymer’s plugin format. Settings has an SDK reference and starter plugins, and an agent can write one for you.</p>
<h2>Approve the code first</h2>
<p>A plugin runs with the same access you have, so each version waits for approval on your device, even when an agent wrote it. If one breaks it only takes itself down. You can also start Sage with every plugin off.</p>`,
    faq: [
      ['Can a background agent use my plugins?', 'No. Plugins run in the browser, so only chat in Edit mode can use their tools. Background agents run on the server with Sage’s own tools and any services you’ve connected.'],
    ],
    next: ['features/agents', 'features/collections', 'use-cases/project-planning'],
  },
};

