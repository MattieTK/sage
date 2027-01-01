import type { Doc } from '../pages';
import { answer, board, outline, page, pill, terminal } from '../figures';

export const uses: Record<string, Doc> = {
  'daily-notes': {
    title: 'Daily notes that turn into a plan',
    description: 'Write everything in today’s page. Link the lines that belong to a project and date the ones you need to do. Sage puts each where you’ll look for it.',
    heading: 'Start with today. <em>File nothing.</em>',
    lede: 'Open Sage and you’re on today’s page. Write down the call, the idea and the thing you promised. A link or a date is enough for each line to turn up again where it matters.',
    figure: page('Journal', 'Tuesday, 9 June', outline(`
Called the venue about the [[Workshop]]
  They have a screen but no adapter
  [ ] Buy an adapter @2026-06-11
Idea: ask everyone for one question beforehand #facilitation
Lunch with [[Jo]]. Back from Lisbon, looking for a new project`)),
    body: `
<h2>A day in one page</h2>
<ol>
<li><strong>Morning.</strong> Press <kbd>⌘J</kbd>. Today’s page shows what’s coming up. Schedule two or three tasks onto today and leave the rest where they are.</li>
<li><strong>During the day.</strong> Add a line whenever something happens. Don’t think about where it goes. Type <code>[[</code> when it’s about a person or a project.</li>
<li><strong>Evening.</strong> Tick off what’s done. Give anything still open a new date.</li>
</ol>
<h2>What you get back</h2>
<p>Next week, open the Workshop page. The line about the screen is there under its references, with the day you wrote it. Jo’s page has the lunch. You didn’t file either of them.</p>
<h2>Let an agent write the summary</h2>
<p>At the end of the week, ask for one:</p>
${answer('What did I get done this week, and what slipped?', 'Sage', '<ul><li>You booked the venue and sent the invitations.</li><li>Still open: buy an adapter (due Thursday).</li><li>You haven’t picked a discussion host since Monday.</li></ul>')}
<p>To have it ready every Friday, <a href="/guides/schedule-an-agent">give the job to a background agent</a>.</p>
<h2>On your phone</h2>
<p>Tap the <strong>+</strong> button to add a line to today without opening anything else. You can also send text to Sage from the share menu, an Apple Shortcut or the command line.</p>`,
    next: ['use-cases/meeting-notes', 'features/tasks', 'guides/getting-started'],
  },
  'meeting-notes': {
    title: 'Meeting notes and 1:1s with follow-ups',
    description: 'Take meeting notes in your journal under the people you met. Open a person’s page to see every conversation and what you still owe each other.',
    heading: 'Remember what <em>you said you’d do.</em>',
    lede: 'Write the meeting up in today’s journal and link the people in it. Before you next speak, open their page. The history and the open promises are already there.',
    figure: page('People', 'Maya', outline(`
# Open between us
  [ ] Send Maya the workshop budget @2026-06-12
  [|] Maya to confirm the caterer
# From the journal
  Mon 8 Jun · Weekly plans with [[Maya]]
    Twelve people confirmed
  Mon 1 Jun · Weekly plans with [[Maya]]
    Wants to run the next workshop`)),
    body: `
<h2>Set it up once</h2>
<ol>
<li>Make a collection called People, with a page for each person you meet regularly.</li>
<li>In your journal, start each meeting with a line that links them: <code>10:00 Weekly plans with [[Maya]]</code>.</li>
<li>Write the notes underneath. Make every promise a task, yours and theirs.</li>
</ol>
<p>The person’s page now lists each meeting under its references. To keep open tasks at the top, add a live query to the People template:</p>
${terminal('{{query @todo @linkto=$currentpage}}')}
<h2>Before the meeting</h2>
<p>Open the page and skim. You can also ask in chat: “What did Maya and I agree last time, and what’s still open?” The answer comes from your notes, so you can check it against the lines it used.</p>
<h2>After the meeting</h2>
<p>Paste in a transcript or rough notes and ask chat to pull out decisions and actions. Use Suggest mode if you’d like to approve each change before it lands.</p>
<h2>Private and shared notes</h2>
<p>Everyone in a workspace can read all of it. Keep 1:1 notes in a workspace of your own and use a separate one for the team.</p>`,
    faq: [
      ['Does Sage record or transcribe meetings?', 'No. Bring a transcript from the tool you already use, or connect it to a personal agent if it has an MCP server.'],
    ],
    next: ['use-cases/daily-notes', 'features/agents', 'use-cases/project-planning'],
  },
  'project-planning': {
    title: 'Project planning for small teams',
    description: 'Plan projects on a board where every card is a page of notes and tasks. Work on it together, offline too, and let an agent write the weekly update.',
    heading: 'The board and the notes <em>are the same thing.</em>',
    lede: 'Status boards go stale because the real work is written down somewhere else. In Sage each card is the page you’re planning on, so there’s nothing to keep in step.',
    figure: board([
      ['Planned', 'blue', [['Discussion host', 'Maya · 15 Jun'], ['Reading group', 'Ada · 20 Jun']]],
      ['In progress', 'amber', [['Workshop', '4 of 7 tasks done'], ['Welcome pack', 'Maya · 10 Jun']]],
      ['Done', 'green', [['Invitations', 'Ada · 6 Jun']]],
    ]),
    body: `
<h2>From a rough idea to a plan</h2>
<ol>
<li><strong>Write it down.</strong> Brainstorm in the journal or on a page. Don’t worry about structure yet.</li>
<li><strong>Pull out the projects.</strong> Choose <strong>Turn into page</strong> on a line and its nested notes go with it. Add it to a Projects collection.</li>
<li><strong>Give it a status and an owner.</strong> Now it’s a card on the board.</li>
<li><strong>List the tasks under a heading.</strong> The heading shows how many are left.</li>
</ol>
<h2>Working together</h2>
<p>Invite people as admins, members or readers. You’ll see who else is on a page, and comments sit beside the line they’re about. A comment can propose new wording that anyone who can edit accepts with a click.</p>
<h2>The weekly update</h2>
<p>Ask an agent to read the board and draft it, or schedule one to do it each Monday:</p>
${page('Agents', 'Project update', outline(`
Read every project that’s in progress.
For each, write one line on what changed since last Monday.
List tasks that are overdue, with who owns the project.
Put it on [[Project update]] under today’s date.`), pill('Mondays at 08:00', 'green'))}
<p>When it’s time to talk it through, open the update and press <kbd>⌘⌥P</kbd>. It’s already a set of slides, and charts in it count the live board.</p>
<h2>When you’ll want something else</h2>
<p>Sage doesn’t have dependencies between tasks, Gantt charts, time sheets or permissions on single pages. If you need those, use a dedicated project tracker and connect it to a personal agent.</p>`,
    next: ['features/collections', 'use-cases/meeting-notes', 'compare/notion'],
  },
  research: {
    title: 'Reading notes and research in one outline',
    description: 'Collect quotes, sources and your own thinking as linked lines. Reuse one in a draft and it still leads back to where it came from.',
    heading: 'Keep the quote. <em>And why it mattered.</em>',
    lede: 'A highlight on its own is hard to use six months later. Put your thought underneath and link both to the question you’re working on.',
    figure: page('Books', 'Middlemarch', outline(`
# Notes
  “…the growing good of the world is partly dependent on unhistoric acts”
    Quiet work counts. Use this for [[Essay on maintenance]] #theme/care
  Casaubon never finishes because he never shows anyone
    Compare with ==small groups make it easier to speak up==`), pill('Reading', 'blue')),
    body: `
<h2>One page per source</h2>
<p>Make a collection for books, papers or articles. Give it an author, a status and a link. A template puts the same headings on each new page, so you never face an empty one.</p>
<h2>One line per idea</h2>
<p>Put the quote on one line and your response beneath it. Because each is its own block, you can point at just that idea from anywhere with <code>((</code>.</p>
<h2>Build the argument out of references</h2>
<p>Open a page for the essay. Search as you type <code>((</code> and drop in the lines you need. Rearrange them until the order makes sense, then write around them. Click any reference to go back to the source.</p>
<h2>Find what you forgot you had</h2>
<ul>
<li><strong>Linked references</strong> collect every line that mentions the page you’re on.</li>
<li><strong>Unlinked references</strong> show where you wrote the words without making a link.</li>
<li><strong>Tags can nest.</strong> A search for <code>#theme/</code> finds <code>#theme/care</code> and the rest of the family.</li>
</ul>
<p>Or ask: “Which of my notes disagree with this paragraph?” An agent can read across the whole workspace and link to the lines it used.</p>`,
    faq: [
      ['Can I attach PDFs?', 'Yes. Drop a file on the page, up to 25 MB each. Sage finds files by name but doesn’t search or annotate what’s inside a PDF.'],
      ['Does it manage citations?', 'No. Keep using a reference manager for bibliographies, and link to its entries.'],
    ],
    next: ['features/outliner', 'compare/obsidian', 'guides/import-notes'],
  },
  'agent-memory': {
    title: 'Shared memory for Claude, Cursor and other AI agents',
    description: 'Give your AI agents one place to read and write notes over MCP. You can see what they remember, correct it and undo it.',
    heading: 'A memory for your agents <em>you can read too.</em>',
    lede: 'Most agents remember things in a file you never open. Point them at a Sage workspace and what they know becomes ordinary notes that you can check, correct and use yourself.',
    figure: page('Notes', 'Website decisions', outline(`
# Decided
  Dates are written as 8 June, never 06/08 ^Claude
  Forms save as you type. No save button
# Tried and dropped
  Infinite scroll on the archive. People lost their place ^Cursor
# Open
  [ ] Pick a search library @2026-06-12`)),
    body: `
<h2>Why use a notebook</h2>
<ul>
<li><strong>It’s shared.</strong> A decision Claude Code writes down on Monday is there for Cursor on Tuesday, and for you.</li>
<li><strong>It’s correctable.</strong> If an agent has the wrong idea, edit the line. The next one reads your version.</li>
<li><strong>It’s attributed.</strong> Each edit shows which agent made it, and you can revert them together.</li>
<li><strong>It has structure.</strong> Agents can search by tag, date, status or link and open only the lines they need.</li>
</ul>
<h2>Connect one</h2>
<p>Sage is a remote MCP server, so there’s nothing to install or keep running. In Claude Code:</p>
${terminal('claude mcp add --transport http sage https://sage.tk.gg/mcp')}
<p>Sign in when asked, pick a workspace and choose read-only or edit access. The <a href="/guides/connect-an-agent">connection guide</a> covers other clients and the CLI.</p>
<h2>Tell it what to remember</h2>
<p>Agents won’t write things down unless you ask. Add something like this to your project’s instructions:</p>
${page('Notes', 'How agents should use this workspace', outline(`
Before starting, search Sage for decisions about the area you’re changing.
When we settle something, add one line to the project’s decisions page.
Write what we decided and why. Leave out the discussion.
If a note is out of date, correct it instead of adding another.`))}
<h2>Keep it separate if you need to</h2>
<p>A connection reaches one workspace. Give agents their own and your private journal stays out of reach.</p>`,
    faq: [
      ['How is this different from an agent’s built-in memory?', 'Built-in memory usually belongs to one product. This is a workspace that any MCP client can use, and you edit it in the same app as the rest of your notes.'],
      ['Is it a vector database?', 'No. Agents search text, tags, properties and links, then read the lines they find. You can run the same search and see the same results.'],
      ['Should I put secrets in it?', 'No. Any agent you connect to the workspace can read all of it, and so can its AI provider. Keep passwords and keys in a password manager.'],
    ],
    next: ['guides/connect-an-agent', 'features/agents', 'guides/search'],
  },
};
