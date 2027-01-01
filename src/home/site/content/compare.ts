// Facts about other apps come from their own documentation, linked from each page. When you change one,
// check it at the source and update `checked`. Say plainly when the other app is the better choice.
import type { Doc } from '../pages';
import { outline, page, pill, suggestion, table } from '../figures';

const checked = '31 December 2026';
const link = (name: string, href: string) => `<a href="${href}">${name}</a>`;

export const comparisons: Record<string, Doc> = {
  logseq: {
    title: 'Sage and Logseq compared',
    description: 'Sage and Logseq are both open-source outliners with a daily journal. Compare how they store notes, sync, handle databases and work with agents.',
    heading: 'Sage and Logseq',
    lede: 'If you like Logseq you’ll feel at home in Sage. It has the same bullets, journal and block references. The biggest differences are where your notes are stored and how agents take part.',
    figure: page('Journal', 'Monday, 8 June', outline(`
Weekly plans with [[Maya]] #planning
  [ ] Book ==8 seats== for the [[Workshop]]
  Small groups worked well last time`)) + suggestion('Planning agent', 'Twelve people confirmed.', '8 seats', '12 seats'),
    checked,
    body: `
<h2>The short version</h2>
<ul>
<li><strong>Choose Logseq</strong> if you want your notes as plain Markdown or Org files on your disk, or you use whiteboards, flashcards or PDF highlights.</li>
<li><strong>Choose Sage</strong> if you want sync, a shared workspace and boards without any setup, or agents that keep working when your computer is off.</li>
</ul>
<h2>Side by side</h2>
${table(['', 'Sage', 'Logseq'], [
  ['Writing', 'Outline by default, with document mode per page', 'Outline, with a document mode'],
  ['Storage', 'A copy in your browser that syncs to a server. Export or mirror as Markdown', 'Markdown or Org files in file graphs. SQLite in the newer database version, which is in beta'],
  ['Sync', 'Included with an account', 'For backers on Open Collective, from $5 a month. You can also host it yourself'],
  ['Working together', 'Live editing with admins, members and readers', 'Real-time collaboration in the database version, in alpha'],
  ['Structured pages', 'Collections as tables, boards, lists, calendars and galleries', 'Properties, tags and queries, with tables and other views in the database version'],
  ['Agents', 'Chat, scheduled agents on the server, remote MCP and a CLI', 'An optional MCP server you run from the desktop app or CLI'],
  ['Licence', 'MIT', 'AGPL-3.0'],
])}
<h2>What feels the same</h2>
<p>Tab indents a block with everything under it. <code>[[</code> links a page and <code>((</code> references a block. The journal opens on today with earlier days below. Click a bullet to zoom in. When Sage had to pick between ways an outliner could behave, it usually picked Logseq’s.</p>
<h2>What’s different</h2>
<h3>Your files</h3>
<p>Logseq’s file graphs are folders you can open in any editor. Sage keeps your notes in its own database and gives you Markdown when you ask: export the workspace, or use the CLI to mirror every page to a folder and push edits back.</p>
<h3>Agents</h3>
<p>Logseq’s MCP server gives an AI app access to a graph while you run it. Sage’s is hosted with your workspace, so a connected agent works from anywhere. Sage also runs agents itself, on a schedule, and marks each edit with who made it so that you can undo them together.</p>
<h2>Moving from Logseq</h2>
<p>Zip a file graph and import it in <strong>Settings → Data</strong>. You’ll see a preview first. Journals, block references, embeds, tasks, scheduled dates, properties, namespaces, aliases and simple queries all come across. Org pages, whiteboards and advanced queries don’t, and the report lists what was left behind. Your original files aren’t touched.</p>
<p>You can run the import again later. Pages that haven’t changed aren’t duplicated, so there’s no rush to pick one app.</p>
<p>Sources: ${link('Logseq’s repository', 'https://github.com/logseq/logseq')}, ${link('database version docs', 'https://github.com/logseq/docs/blob/master/db-version.md')} and ${link('Open Collective tiers', 'https://opencollective.com/logseq')}.</p>`,
    faq: [
      ['Can I keep using both?', 'Yes. Import your graph into Sage to try it and carry on in Logseq. Edits don’t flow back into Logseq automatically.'],
      ['Can Sage import a Logseq database graph?', 'The importer reads file graphs. From a database graph, export Markdown first and check the result, since that export leaves some data out.'],
    ],
    next: ['guides/import-notes', 'features/outliner', 'compare/roam-research'],
  },
  'roam-research': {
    title: 'Sage and Roam Research compared',
    description: 'Sage and Roam Research both build on daily notes and linked blocks. Compare writing, structure, agents, storage and how to move your notes.',
    heading: 'Sage and Roam Research',
    lede: 'Roam showed how far you can get with daily notes and blocks that link to each other. Sage starts from the same idea, then adds boards, offline sync you can host yourself and agents with their own schedule.',
    figure: page('Notes', 'Essay on maintenance', outline(`
Quiet work counts for more than we notice
  “…partly dependent on unhistoric acts” from [[Middlemarch]]
Who gets thanked, and who doesn’t? #theme/care
  See [[Weekly plans]] from March`)),
    checked,
    body: `
<h2>The short version</h2>
<ul>
<li><strong>Choose Roam</strong> if you have years of notes in it, rely on its extensions or like working with several blocks open in the sidebar.</li>
<li><strong>Choose Sage</strong> if you’d like pages with a status and a due date, open source code you can host, or agents that work without your desktop app open.</li>
</ul>
<h2>Side by side</h2>
${table(['', 'Sage', 'Roam Research'], [
  ['Writing', 'Outline by default, with document mode per page', 'Outline'],
  ['Daily page', 'Journal with upcoming tasks', 'Daily Notes'],
  ['Structured pages', 'Collections as tables, boards, lists, calendars and galleries', 'Attributes, queries and Kanban boards made from nested blocks'],
  ['Where notes live', 'On your device, synced to sage.tk.gg or your own server', 'Hosted graphs, or graphs kept on your computer'],
  ['Agents', 'Chat, scheduled agents, remote MCP and a CLI', 'An official MCP server and CLI, in alpha. They need the desktop app to be open'],
  ['Licence', 'Open source, MIT', 'Commercial, paid by subscription'],
])}
<h2>What feels the same</h2>
<p>You open the app to today and start typing. <code>[[</code> makes a page exist by mentioning it. <code>((</code> reuses a block. Every page collects its linked and unlinked references. You can put two pages next to each other and work across them.</p>
<h2>What’s different</h2>
<h3>Structure when you need it</h3>
<p>In Sage a page can belong to a collection with typed properties, such as a status with fixed choices or a real date. That means the same projects can be a board on Monday and a calendar on Friday, and a query can ask for exactly the ones you mean.</p>
<h3>Agents that don’t need your computer</h3>
<p>Roam’s official tools talk to the desktop app on your machine. Sage’s MCP server runs with your synced workspace, so Claude on your phone can reach it, and a scheduled agent can finish before you wake up.</p>
<h2>Moving from Roam</h2>
<p>There’s no dedicated Roam importer yet. Export your graph as Markdown and import the files in <strong>Settings → Data</strong>. Each file becomes a page and its bullets become an outline. Try a few pages first and check your block references, since those depend on what Roam’s export contains.</p>
<p>Sources: ${link('Roam’s MCP and CLI tools', 'https://github.com/Roam-Research/roam-tools')} and ${link('roamresearch.com', 'https://roamresearch.com/')}.</p>`,
    faq: [
      ['Does Sage have a graph view?', 'Yes. Choose <strong>Graph</strong> in the sidebar to see how your pages link to each other.'],
      ['Can I share a single page?', 'Not yet. You invite people to a workspace and they can read all of it.'],
    ],
    next: ['features/outliner', 'use-cases/research', 'compare/logseq'],
  },
  obsidian: {
    title: 'Sage and Obsidian compared',
    description: 'Obsidian keeps notes as Markdown files on your disk. Sage is an outliner that syncs and works with agents. Compare storage, teamwork, privacy and AI.',
    heading: 'Sage and Obsidian',
    lede: 'Obsidian is a very good editor for a folder of Markdown files. Sage is an outliner, where each line can be moved, linked and assigned. The right one depends on whether you think in documents or in lines.',
    figure: page('Notes', 'Workshop notes', outline(`
# What worked last time
  Small groups made it easier to speak up
    Four people was about right ^Maya
  [ ] Keep ten minutes for questions @2026-06-11`)),
    checked,
    body: `
<h2>The short version</h2>
<ul>
<li><strong>Choose Obsidian</strong> if your files matter most: plain Markdown on your disk, end-to-end encrypted sync and a huge range of community plugins.</li>
<li><strong>Choose Sage</strong> if you write in bullets, work with other people on the same page, or want agents to work in your notes with their edits tracked.</li>
</ul>
<h2>Side by side</h2>
${table(['', 'Sage', 'Obsidian'], [
  ['Writing', 'Outline by default, with document mode per page', 'Markdown documents'],
  ['Storage', 'A copy in your browser that syncs. Export or mirror as Markdown', 'Markdown files in a folder on your device'],
  ['Sync', 'Included with an account', 'Obsidian Sync, from $4 a month billed yearly, or a file sync service of your own'],
  ['Encryption', 'Encrypted in storage. The server can decrypt it to sync and run agents', 'End-to-end encryption with Obsidian Sync'],
  ['Working together', 'Live editing on the same page, with admins, members and readers', 'Shared vaults for up to 20 people. No live editing in the same file, and everyone has the owner’s permissions'],
  ['Structured pages', 'Tables, boards, lists, calendars and galleries', 'Bases: tables, lists, cards, Kanban and maps'],
  ['Agents', 'Chat, scheduled agents, remote MCP and a CLI', 'A CLI that controls the running app, and headless sync in open beta. Agents can also edit the files directly'],
  ['Licence', 'Open source, MIT', 'Proprietary. Free to use, including at work'],
])}
<h2>What’s different</h2>
<h3>Lines or documents</h3>
<p>In Obsidian the file is the unit. You can link to a paragraph by giving it an ID. In Sage every line already has one, so moving a task to another page, commenting on one bullet or showing it in two places takes a keystroke.</p>
<h3>Privacy</h3>
<p>Obsidian Sync is end-to-end encrypted, so Obsidian can’t read your notes. Sage’s server can, because it needs to in order to run agents while you’re away. If that’s a problem, you can host Sage yourself or keep a workspace on one device. If nobody’s server should ever hold readable notes, Obsidian is the better choice.</p>
<h3>Agents</h3>
<p>Because a vault is just files, a coding agent can already work in it. What Sage adds is a record. You can see which lines an agent wrote, accept or reject its suggestions, and undo its work without undoing yours.</p>
<h2>Moving from Obsidian</h2>
<p>Zip your vault, with its attachments, and import it in <strong>Settings → Data</strong>. Folders become collections, frontmatter becomes properties and daily notes become journal days. Links, embeds, callouts, tags and tasks come across too. Canvases and Excalidraw drawings don’t. The preview lists everything before anything is written.</p>
<p>Sources: Obsidian’s pages on ${link('pricing', 'https://obsidian.md/pricing')}, ${link('Sync', 'https://obsidian.md/sync')}, ${link('shared vaults', 'https://obsidian.md/help/sync/collaborate')}, ${link('Bases', 'https://obsidian.md/help/bases')}, ${link('the CLI', 'https://obsidian.md/help/cli')} and ${link('headless sync', 'https://obsidian.md/help/sync/headless')}.</p>`,
    faq: [
      ['Can I keep a Markdown copy?', 'Yes. <code>sage mirror ./notes</code> writes every page to a folder, and <code>sage push</code> sends an edited file back.'],
      ['Do Obsidian plugins work in Sage?', 'No. Sage has its own plugin system, compatible with Thymer’s format. An agent can write a plugin for you to review.'],
    ],
    next: ['guides/import-notes', 'features/offline', 'compare/logseq'],
  },
  notion: {
    title: 'Sage and Notion compared',
    description: 'Notion is a full workspace for docs and databases. Sage is an outliner with boards that opens offline. Compare writing, teams, agents and hosting.',
    heading: 'Sage and Notion',
    lede: 'Notion can run a whole company’s wiki. Sage is smaller and starts with writing. It’s for people who want an outline first, and a board when the outline has earned one.',
    figure: page('Projects', 'Workshop', outline(`
# Before the day
  [x] Send the invitations
  [ ] Book 12 seats @2026-06-11
# Notes
  Small groups worked well last time`), pill('In progress', 'amber')),
    checked,
    body: `
<h2>The short version</h2>
<ul>
<li><strong>Choose Notion</strong> if you need public pages, forms, page-level permissions, linked databases with relations and rollups, or a tool the whole company can share.</li>
<li><strong>Choose Sage</strong> if you mostly write notes and tasks, want everything to open without a connection, or want to run the software yourself.</li>
</ul>
<h2>Side by side</h2>
${table(['', 'Sage', 'Notion'], [
  ['Writing', 'Outline by default, with document mode per page', 'Documents made of blocks'],
  ['Daily page', 'A journal, open when you arrive', 'Make your own with a database or template'],
  ['Offline', 'The whole workspace is on your device', 'Pages you download. Business and Enterprise plans also download recent and favourite pages. Databases start with the first 50 rows'],
  ['Databases', 'Collections with properties, formulas and five views', 'Databases with relations, rollups, automations and more views'],
  ['Permissions', 'By workspace: admin, member or reader', 'By workspace, team space and page'],
  ['Agents', 'Chat, scheduled agents, remote MCP and a CLI', 'Notion’s own agent and MCP. Custom Agents on Business and Enterprise plans, using credits'],
  ['Hosting', 'sage.tk.gg, or your own Cloudflare account', 'Hosted by Notion'],
])}
<h2>What’s different</h2>
<h3>Where a note starts</h3>
<p>In Notion you often decide on a page or a database before you write. In Sage you write in today’s journal and link out. A line can grow into a page, and a page can join a board, once you know that’s what it is.</p>
<h3>Every line is easy to move</h3>
<p>Both apps are built from blocks. Sage’s are always in an outline, so Tab, fold and zoom work everywhere, and a task keeps its subtasks and notes with it when it moves.</p>
<h3>Whose agent it is</h3>
<p>Sage lets you use the agent you already pay for. Connect Claude or another MCP client with access to one workspace. Its edits are labelled and can be undone together.</p>
<h2>Moving from Notion</h2>
<p>There’s no dedicated Notion importer yet. Export as Markdown and CSV, then import the Markdown files in <strong>Settings → Data</strong>. Headings and bullets become an outline. Databases come out of Notion as CSV files, which Sage doesn’t turn into collections, so you’d set those up again. You can also leave Notion where it is and <a href="/features/agents">connect it to a personal agent</a>.</p>
<p>Sources: Notion’s pages on ${link('pricing', 'https://www.notion.com/pricing')}, ${link('working offline', 'https://www.notion.com/help/guides/working-offline-in-notion-everything-you-need-to-know')}, ${link('Custom Agents', 'https://www.notion.com/help/custom-agents')} and ${link('exporting', 'https://www.notion.com/help/export-your-content')}.</p>`,
    next: ['features/collections', 'use-cases/project-planning', 'compare/obsidian'],
  },
};
