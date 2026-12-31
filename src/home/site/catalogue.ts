// Every public page beside the homepage. The header menus, the footer, the hub pages and the sitemap all
// read this list, so a page can't exist without being linked. Keep it light: the homepage bundle imports it.
// What the pages say is in ./content, which only the build reads.
export interface Entry {
  slug: string;
  /** as a link: short, in the header menu and the footer */
  name: string;
  /** one line under the name in the menu and on cards */
  blurb: string;
}
export interface Group {
  path: string;
  name: string;
  /** the hub page's heading and lede */
  title: string;
  intro: string;
  entries: Entry[];
}

export const groups = [
  {
    path: 'features', name: 'Features', title: 'What’s in Sage',
    intro: 'One outline for notes, tasks and projects, shared by you, your team and your agents.',
    entries: [
      { slug: 'outliner', name: 'Outliner', blurb: 'Every line is a block you can fold, move, link and reuse.' },
      { slug: 'tasks', name: 'Tasks', blurb: 'Turn any line into a task. Find it again by day, tag or project.' },
      { slug: 'collections', name: 'Collections', blurb: 'The same pages as a table, a board, a calendar or a gallery.' },
      { slug: 'agents', name: 'Agents', blurb: 'Give an agent a job, then check and undo what it did.' },
      { slug: 'offline', name: 'Offline and sync', blurb: 'Your notes are on your device first. They sync when they can.' },
      { slug: 'plugins', name: 'Plugins and artifacts', blurb: 'Small apps inside your notes, written by you or an agent.' },
    ],
  },
  {
    path: 'use-cases', name: 'Use cases', title: 'What people use Sage for',
    intro: 'Five ways to start. They all use the same outline, so you can mix them.',
    entries: [
      { slug: 'daily-notes', name: 'Daily notes', blurb: 'Write it down today. Find it where you need it later.' },
      { slug: 'meeting-notes', name: 'Meetings and 1:1s', blurb: 'Notes under each person, with the follow-ups still open.' },
      { slug: 'project-planning', name: 'Project planning', blurb: 'A board your team can read, built from the notes themselves.' },
      { slug: 'research', name: 'Reading and research', blurb: 'Keep the quote, where it came from and what you made of it.' },
      { slug: 'agent-memory', name: 'Shared memory for agents', blurb: 'One place Claude, Cursor and your scripts can all read.' },
    ],
  },
  {
    path: 'compare', name: 'Compare', title: 'How Sage compares',
    intro: 'Sage borrows from every app on this list. Here’s what it does differently, and when you’d be better off with the other one.',
    entries: [
      { slug: 'logseq', name: 'Sage and Logseq', blurb: 'Two outliners with a daily journal. One keeps plain files.' },
      { slug: 'roam-research', name: 'Sage and Roam Research', blurb: 'Linked blocks and daily notes, with boards and agents added.' },
      { slug: 'obsidian', name: 'Sage and Obsidian', blurb: 'A folder of Markdown files, or an outline that syncs.' },
      { slug: 'notion', name: 'Sage and Notion', blurb: 'Databases and docs, or an outliner that starts offline.' },
    ],
  },
  {
    path: 'guides', name: 'Guides', title: 'Learn Sage',
    intro: 'Short guides you can follow in one sitting.',
    entries: [
      { slug: 'getting-started', name: 'Your first ten minutes', blurb: 'From an empty page to a plan for the week.' },
      { slug: 'import-notes', name: 'Bring your notes', blurb: 'Import from Logseq, Obsidian or Thymer, and check the result.' },
      { slug: 'connect-an-agent', name: 'Connect an agent', blurb: 'Add Sage to Claude, Claude Code or any MCP client.' },
      { slug: 'schedule-an-agent', name: 'Schedule an agent', blurb: 'Write the job on a page and let it run overnight.' },
      { slug: 'search', name: 'Search and live queries', blurb: 'The search terms worth knowing, with examples to copy.' },
      { slug: 'self-host', name: 'Host your own', blurb: 'Run the same app in your own Cloudflare account.' },
    ],
  },
] as const satisfies readonly Group[];

export type Path = typeof groups[number]['path'];
export const repository = 'https://github.com/MattieTK/sage';
/** the hosted site is the original of these pages, wherever else a copy is served */
export const origin = 'https://sage.tk.gg';

/** `/features`, `/features/tasks`: what the build emits, and what the service worker must leave alone */
export const paths = groups.flatMap(g => ['/' + g.path, ...g.entries.map(e => '/' + g.path + '/' + e.slug)]);
