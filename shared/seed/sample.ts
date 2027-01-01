// Sample data: a small, lived-in work life to try features and test changes on. You lead product at Larkspur:
// a fortnight of meetings written as notes under people's names in the journal, People pages with a running
// note on each of them, a board of Projects, a People summarizer agent that keeps those notes (switched off),
// some notes and a plugin. Dates are relative to the day it's added, so it always looks current.
// Added from Settings → Data; seedWorkspace in ./index.ts marks it all as 'sample'.
import type { Workspace } from '../workspace';
import { addDays, iso, today } from '../dates';
import { uid } from '../hlc';
import { AGENT_FIELDS, AGENTS_COLLECTION } from '../agents';
import { addPins, NOTES_COLLECTION } from './basics';

const COLORS = { blue: '#dde8f8', green: '#dcf0e1', orange: '#fbe7cf', red: '#f8dcd8', purple: '#ebdff8', grey: '#e9e9e7', yellow: '#fbf1c7' };

export const HELLO_PLUGIN = `class Plugin extends AppPlugin {
  onLoad() {
    // A command in the palette (Cmd+P)
    this.ui.addCommandPaletteCommand({
      label: 'Daily review: open tasks due this week',
      icon: 'ti-list-check',
      onSelected: async () => {
        const r = await this.data.searchByQuery('@todo @due <= "this week"', 50);
        this.ui.addToaster({ title: r.lines.length + ' open tasks due this week', message: r.lines.slice(0, 3).map((l) => l.text).join(' · '), autoDestroyTime: 5000 });
      },
    });

    // A status bar item with a live count
    const item = this.ui.addStatusBarItem({ icon: 'ti-flame', label: '', tooltip: 'Overdue tasks', onClick: () => this.ui.openSearch('@overdue') });
    const refresh = async () => {
      const r = await this.data.searchByQuery('@overdue', 100);
      item.setLabel(r.lines.length ? r.lines.length + ' overdue' : '');
    };
    this.events.on('change', refresh);
    refresh();

    // A {{word-count}} macro you can drop into any block
    this.ui.registerMacro('word-count', (el, arg, ctx) => {
      const rec = ctx.record;
      const words = rec ? rec.getAsMarkdown().split(/\\s+/).filter(Boolean).length : 0;
      el.textContent = words + ' words on this page';
    });

    // A tool the in-app AI agent can call
    this.agent.registerTool({
      name: 'count_overdue',
      description: 'Count overdue tasks in the workspace',
      inputSchema: { type: 'object', properties: {} },
      run: async () => (await this.data.searchByQuery('@overdue', 500)).lines.length,
    });
  }
}`;

export function sample(ws: Workspace) {
  const me = ws.actor.id;
  const d = (n: number) => iso(addDays(today(), n));
  /** n working days from today (back when negative), so meetings and due dates fall on weekdays */
  const wd = (n: number) => {
    let day = today();
    for (let left = Math.abs(n); left; ) {
      day = addDays(day, Math.sign(n));
      if (day.getDay() % 6) left--;
    }
    return iso(day);
  };

  // collections (created in reverse sidebar order: newest goes to top; Notes comes from the basics)
  const people = ws.createCollection({
    name: 'People',
    icon: 'ti-users',
    itemName: 'Person',
    description: 'Everyone I work with. Each page is a running note on them: their goals, what they expect from me, and what’s still open between us. The People summarizer keeps it up to date from my meeting notes in the journal.',
    fields: [
      { id: 'role', label: 'Role', type: 'text', icon: 'ti-id-badge' },
      { id: 'company', label: 'Company', type: 'text', icon: 'ti-building' },
      {
        id: 'relationship',
        label: 'Relationship',
        type: 'choice',
        icon: 'ti-affiliate',
        choices: [
          { id: 'manager', label: 'Manager', color: COLORS.purple },
          { id: 'report', label: 'Direct report', color: COLORS.blue },
          { id: 'peer', label: 'Peer', color: COLORS.green },
          { id: 'customer', label: 'Customer', color: COLORS.orange },
        ],
      },
      { id: 'met', label: 'Last contact', type: 'datetime', icon: 'ti-calendar' },
    ],
    views: [
      { id: 'v_table', label: 'Table', type: 'table', fieldIds: ['role', 'company', 'relationship', 'met'], sortFieldId: 'title', sortDir: 'asc' },
      { id: 'v_board', label: 'By relationship', type: 'board', groupFieldId: 'relationship', fieldIds: ['role', 'met'], sortFieldId: 'title', sortDir: 'asc' },
      { id: 'v_gallery', label: 'Gallery', type: 'gallery', showPreviews: true },
    ],
    sidebar: { display: 'list', sortFieldId: 'title', sortDir: 'asc' },
  });
  const projects = ws.createCollection({
    name: 'Projects',
    icon: 'ti-rocket',
    itemName: 'Project',
    fields: [
      {
        id: 'status',
        label: 'Status',
        type: 'choice',
        icon: 'ti-progress',
        choices: [
          { id: 'idea', label: 'Idea', color: COLORS.grey },
          { id: 'planned', label: 'Planned', color: COLORS.blue },
          { id: 'active', label: 'In progress', color: COLORS.orange },
          { id: 'blocked', label: 'Blocked', color: COLORS.red },
          { id: 'done', label: 'Done', color: COLORS.green },
        ],
      },
      { id: 'owner', label: 'Owner', type: 'user', icon: 'ti-user' },
      { id: 'due', label: 'Due date', type: 'datetime', icon: 'ti-calendar-due' },
      { id: 'effort', label: 'Effort', type: 'number', icon: 'ti-chart-bar' },
      {
        id: 'quarter',
        label: 'Quarter',
        type: 'choice',
        icon: 'ti-calendar-stats',
        choices: [
          { id: 'q4', label: 'Q4 2026', color: COLORS.purple },
          { id: 'q1', label: 'Q1 2027', color: COLORS.yellow },
        ],
      },
      { id: 'people', label: 'People', type: 'record', many: true, filterCollection: people.id, icon: 'ti-users' },
      { id: 'score', label: 'Score', type: 'formula', formula: 'record.number("Effort") ? Math.round(100 / record.number("Effort")) : null', icon: 'ti-math-function' },
    ],
    views: [
      { id: 'v_board', label: 'Board', type: 'board', groupFieldId: 'status', fieldIds: ['people', 'due'], sortFieldId: 'custom' },
      { id: 'v_table', label: 'Table', type: 'table', fieldIds: ['status', 'owner', 'due', 'effort', 'quarter', 'score'], sortFieldId: 'due', sortDir: 'asc' },
      { id: 'v_cal', label: 'Calendar', type: 'calendar', dateFieldId: 'due' },
      { id: 'v_roadmap', label: 'By quarter', type: 'board', groupFieldId: 'quarter', fieldIds: ['status'] },
    ],
    sidebar: { display: 'list', sortFieldId: 'modified', sortDir: 'desc' },
    related: '@task @linkto=$currentpage',
  });

  // people: their pages are filled in at the end, once the meetings they point at exist
  const person = (title: string, props: Record<string, unknown>) => ws.createPage({ collectionId: people.id, title, props });
  const priya = person('Priya Raman', { role: 'VP Product', company: 'Larkspur', relationship: 'manager', met: wd(-2) });
  const amara = person('Amara Okafor', { role: 'Product Manager', company: 'Larkspur', relationship: 'report', met: wd(-2) });
  const sofia = person('Sofia Alvarez', { role: 'Product Designer', company: 'Larkspur', relationship: 'report', met: wd(-1) });
  const marcus = person('Marcus Chen', { role: 'Engineering Manager', company: 'Larkspur', relationship: 'peer', met: wd(-1) });
  const jonas = person('Jonas Weber', { role: 'Head of Operations', company: 'Brightline Logistics', relationship: 'customer', met: wd(-3) });
  const lena = person('Lena Fischer', { role: 'IT & Security Lead', company: 'Brightline Logistics', relationship: 'customer', met: wd(-8) });

  // projects, in board order
  const project = (title: string, icon: string, props: Record<string, unknown>, markdown: string) => ws.createPage({ collectionId: projects.id, title, icon, props, markdown });
  const launch = project('Website launch', 'ti-world', { status: 'active', owner: me, due: wd(7), effort: 8, quarter: 'q4', people: [sofia.id, marcus.id] }, `- # Brief
  - Ship the new marketing site with docs and pricing.
  - Success = signups up 20% in the first month.
- # Steps
  - [x] Write copy for the landing page
  - [x] Design review with [[Sofia Alvarez]]
  - [>] Fix pricing table on mobile, [[Marcus Chen]] @${wd(-1)}
  - [ ] Set up analytics #web
  - [ ] Go/no-go @${wd(6)}
  - [ ] Publish launch post @${wd(7)}
- # Notes
  - Budget: \`hours = 40\` × \`rate = 120\` → \`hours * rate =\`
  - {{embed [[Launch checklist]]}}`);
  project('Self-serve onboarding', 'ti-route', { status: 'active', owner: me, due: wd(17), effort: 5, quarter: 'q4', people: [amara.id, marcus.id] }, `- # Brief
  - New workspaces get a checklist that leads them to their first shared page.
  - Activation = a page shared within 3 days of sign-up. Baseline 31%.
- # Steps
  - [x] Agree the activation event
  - [x] Checklist to 10% of new workspaces
  - [ ] Read the first two weeks of numbers
  - [ ] Roll out to everyone`);
  project('Brightline pilot', 'ti-truck', { status: 'active', owner: me, due: wd(10), effort: 8, quarter: 'q4', people: [jonas.id, lena.id, marcus.id] }, `- # Brief
  - Shift handover notes for the dispatchers at Brightline Logistics’ Hamburg depot.
  - Goal: halve missed handovers before peak season, then expand to three more depots.
- # Steps
  - [x] Day shift onboarded
  - [x] Night shift onboarded
  - [ ] Security sign-off from [[Lena Fischer]]
  - [ ] Expansion proposal for three more depots
- # Risks
  - Expanding needs [[SSO and audit log]] in the contract.`);
  project('SSO and audit log', 'ti-shield-lock', { status: 'blocked', owner: me, due: wd(30), effort: 13, quarter: 'q1', people: [marcus.id, lena.id] }, `- # Brief
  - SAML single sign-on, and an audit log of who changed what. Brightline needs both before expanding.
- # Blocked on
  - Which SSO library to use ([[Marcus Chen]]).
  - The security questionnaire for [[Lena Fischer]].
- # Steps
  - [ ] Pick the SSO library
  - [ ] Design the audit log`);
  project('Pricing v2', 'ti-receipt', { status: 'planned', owner: me, due: wd(45), effort: 5, quarter: 'q1', people: [priya.id] }, '- A tier for operations teams, priced per depot. Moved to Q1 by [[Priya Raman]].\n- [?] Per seat or per depot?');
  project('Mobile app', 'ti-device-mobile', { status: 'planned', owner: me, due: d(60), effort: 13, quarter: 'q1' }, '- Offline-first, same sync engine as the web app.\n- [ ] Pick a navigation pattern\n- [?] Do we need push notifications in v1?');
  project('Customer interviews', 'ti-microphone', { status: 'idea', effort: 3, quarter: 'q4', people: [amara.id] }, '- Talk to 10 people who run shift handovers.\n- [ ] Draft interview script');
  project('Q3 retrospective', 'ti-history', { status: 'done', owner: me, due: d(-20), effort: 2, quarter: 'q4' }, '- What went well: shipping cadence.\n- What to change: fewer meetings.');

  // meetings are notes nested under the people's names on that day's journal
  const day = (date: string, markdown: string) => {
    const j = ws.journal(date, me);
    ws.insertMarkdown(j.id, markdown);
    return j.id;
  };
  /** a reference to the task on that page that contains `text` */
  const ref = (pageId: string, text: string) => {
    const b = ws.store.blocksOfPage(pageId).find((x) => !x.deleted && x.type === 'task' && x.text.includes(text));
    if (!b) throw new Error(`No task with “${text}”`);
    return `((${b.id}))`;
  };

  day(wd(-10), `- [[Priya Raman]]
  - Q4 priorities: [[Website launch]] first, then [[Brightline pilot]]. [[Pricing v2]] waits.
  - She wants fewer surprises: a written update every Friday instead of status in our 1:1s.
  - I asked about a second designer. She’s open to it if the launch lands on time.
  - [x] Start a Friday written update for [[Priya Raman]]`);
  const d8 = day(wd(-8), `- [[Lena Fischer]], [[Jonas Weber]] and [[Marcus Chen]]: Brightline security review
  - Lena needs SSO (SAML) and an audit log before rolling out beyond one depot. See [[SSO and audit log]].
  - She sent a 60-question security questionnaire. Most answers exist from our SOC 2 work.
  - EU hosting is a must.
  - [ ] Send [[Lena Fischer]] the security questionnaire answers @${wd(-1)}
  - [x] Confirm EU hosting for Brightline with [[Marcus Chen]]`);
  const d5 = day(wd(-5), `- [[Priya Raman]]
  - The Friday updates are working; she forwarded the last one to the CEO.
  - Board meeting in three weeks. She wants one slide on activation from [[Self-serve onboarding]].
  - Promotion: she’ll put me forward next cycle if I take a customer from pilot to expansion. [[Brightline pilot]] is the obvious one.
  - [ ] Draft the activation slide for [[Priya Raman]]’s board deck @${wd(1)}
- [[Amara Okafor]]
  - [[Self-serve onboarding]]: first cut of the checklist is in staging; we still haven’t agreed what counts as activated.
  - Her goal this half: lead a launch end to end. She wants more time with customers.
  - Feedback for me: onboarding scope decisions come too late. She’d like them by Wednesday each week.
  - [ ] Bring [[Amara Okafor]] into the [[Brightline pilot]] calls`);
  day(wd(-3), `- [[Jonas Weber]]
  - [[Brightline pilot]]: dispatchers use it every day; the night shift hasn’t started yet.
  - His goal: halve missed handovers between shifts before peak season. That’s the number he reports to his COO.
  - He wants a proposal for three more depots, with pricing, before their budget review.
  - Nothing expands until [[Lena Fischer]] signs off on security.
  - [!] Send [[Jonas Weber]] the expansion proposal for three depots @${wd(5)}`);
  day(wd(-2), `- Product weekly with [[Priya Raman]], [[Marcus Chen]], [[Amara Okafor]] and [[Sofia Alvarez]]
  - [[Website launch]]: on track; the pricing table on mobile is the one open bug.
  - [[Self-serve onboarding]]: activated = shared a page within 3 days of signing up.
  - [[SSO and audit log]]: blocked on the library choice and the Brightline questionnaire.
  - [[Pricing v2]] moves to Q1.`);
  const d1 = day(wd(-1), `- [[Sofia Alvarez]]
  - [[Website launch]] designs are final apart from the pricing table on mobile.
  - She’d like to present the design system to the whole company. It’s her growth goal this half.
  - She’s worried about carrying the launch and onboarding alone. I told her a second designer depends on the launch.
  - [x] Review the launch page copy with [[Sofia Alvarez]]
  - [ ] Get [[Sofia Alvarez]] a slot at the next all-hands @${wd(5)}
- [[Marcus Chen]]
  - [[SSO and audit log]] is blocked: no SSO library picked yet, and Brightline’s questionnaire is still open.
  - He wants the roadmap locked two sprints ahead. Each late scope change from me costs his team about a week.
  - His goal: get the team out of on-call firefighting (two incidents last month).
  - [[Website launch]]: engineering is on track; the pricing table fix is his.
  - [ ] Send [[Marcus Chen]] the Q1 roadmap draft @${wd(2)}
  - [|] [[Marcus Chen]] to pick the SSO library @${wd(3)}`);

  // today: meetings the People summarizer hasn't read yet
  day(wd(0), `- [[Priya Raman]]
  - [[Website launch]]: told her the pricing table fix slipped a day. Fine, as long as the launch date holds.
  - [[Brightline pilot]]: she wants the expansion proposal with Jonas before his COO review next week.
  - Second designer approved for Q1 if the launch ships on time.
  - She’s stretched with board prep and asked me to run Product weekly next week.
  - Activation slide is still due tomorrow: ${ref(d5, 'activation slide')}
  - [ ] Send the agenda for next week’s Product weekly @${wd(2)}
  - [|] [[Priya Raman]] to intro me to finance to open the design req
- [[Jonas Weber]], [[Lena Fischer]] and [[Marcus Chen]] on [[Brightline pilot]]
  - The night shift is on now; missed handovers are down 35% in four weeks.
  - Jonas presents the results to his COO next week and wants the expansion proposal before then.
  - Lena still hasn’t had the questionnaire and can’t start her review without it. I apologised; it’s late.
  - Lena is fine with SSO in Q1 as long as the date is in the contract.
  - [ ] Put an SSO date in the expansion contract for [[Lena Fischer]] @${wd(5)}
  - [|] [[Jonas Weber]] to share missed handovers by shift @${wd(2)}
- [[Amara Okafor]]
  - [[Self-serve onboarding]]: the checklist is live for 10% of new workspaces; activation went from 31% to 38% in its first week.
  - She wants to run the [[Customer interviews]] herself, starting with Brightline’s dispatchers.
  - She’s going for senior PM next cycle and asked what senior means here. I’ll write it down.
  - On-call is eating her Mondays.
  - [ ] Write up what senior PM means here for [[Amara Okafor]] @${wd(5)}
  - [ ] Ask [[Jonas Weber]] if Amara can interview two of his dispatchers @${wd(2)}
  - [?] Take Amara off Monday on-call? Talk to [[Marcus Chen]]
- [[Sofia Alvarez]] and [[Marcus Chen]] on [[Website launch]]
  - The pricing table fix is in review.
  - The launch post is drafted; Sofia wants a last pass on the hero images.
  - [ ] Book the go/no-go with [[Sofia Alvarez]] and [[Marcus Chen]] @${wd(5)}
  - [|] [[Sofia Alvarez]] to finish the hero images @${wd(2)}
- [ ] Block two hours for the Brightline proposal #focus`);

  // people's running notes, as the People summarizer left them after yesterday's run
  const notes = (p: { id: string }, markdown: string) => ws.insertMarkdown(p.id, markdown);
  notes(priya, `- # Summary
  - My manager. Trusts me with the launch; wants no surprises and written updates over status talk.
- # Their goals
  - A clean board meeting in three weeks, with activation numbers to show.
  - [[Website launch]] on its date, then [[Brightline pilot]] turned into revenue.
- # What they expect from me
  - A written update every Friday.
  - The activation slide for the board deck.
  - Bad news early.
- # My goals with them
  - Promotion next cycle, by taking a customer from pilot to expansion.
  - A second designer in Q1.
- # Open loops
  - ${ref(d5, 'activation slide')}
- # Timeline
  - @${wd(-2)} Product weekly: moved [[Pricing v2]] to Q1.
  - @${wd(-5)} 1:1: promotion hinges on the Brightline expansion; wants an activation slide for the board.
  - @${wd(-10)} 1:1: set Q4 priorities; asked for a written update every Friday.`);
  notes(amara, `- # Summary
  - Reports to me. Owns [[Self-serve onboarding]] and is ready for more.
- # Their goals
  - Lead a launch end to end this half.
  - More time with customers.
- # What they expect from me
  - Onboarding scope decisions by Wednesday each week.
- # My goals with them
  - Get her ready for a senior PM role.
- # Open loops
  - ${ref(d5, 'Bring [[Amara Okafor]]')}
- # Timeline
  - @${wd(-2)} Product weekly: agreed activation = a page shared within 3 days.
  - @${wd(-5)} 1:1: wants to lead a launch; asked for earlier scope decisions.`);
  notes(sofia, `- # Summary
  - Reports to me. Designing the [[Website launch]]; stretched across the launch and onboarding.
- # Their goals
  - Present the design system to the whole company.
  - Not be the only designer.
- # What they expect from me
  - A second designer, or fewer projects at once.
- # My goals with them
  - Launch on time without burning her out.
- # Open loops
  - ${ref(d1, 'all-hands')}
- # Timeline
  - @${wd(-1)} 1:1: designs final apart from the mobile pricing table; wants to present the design system.
  - @${wd(-2)} Product weekly: launch on track.`);
  notes(marcus, `- # Summary
  - Runs engineering for product. A good partner who protects his team’s focus.
- # Their goals
  - Get the team out of on-call firefighting.
  - A roadmap locked two sprints ahead.
- # What they expect from me
  - No late scope changes.
  - The Q1 roadmap draft.
- # My goals with them
  - [[SSO and audit log]] ready in time for the Brightline expansion.
- # Open loops
  - ${ref(d1, 'Q1 roadmap')}
  - ${ref(d1, 'SSO library')}
- # Timeline
  - @${wd(-1)} 1:1: SSO blocked on the library choice; wants scope locked earlier.
  - @${wd(-2)} Product weekly: SSO blocked.
  - @${wd(-8)} Brightline security review: confirmed EU hosting.`);
  notes(jonas, `- # Summary
  - Sponsors the [[Brightline pilot]]. Judges us on missed shift handovers.
- # Their goals
  - Halve missed handovers before peak season; it’s the number he reports to his COO.
- # What they expect from me
  - A proposal for three more depots, with pricing, before their budget review.
- # My goals with them
  - Turn the pilot into a three-depot expansion (my promotion case with [[Priya Raman]]).
- # Open loops
  - ${ref(ws.journal(wd(-3), me).id, 'expansion proposal')}
- # Timeline
  - @${wd(-3)} Call: night shift not on it yet; wants a proposal before the budget review.
  - @${wd(-8)} Security review: expansion waits on [[Lena Fischer]]’s sign-off.`);
  notes(lena, `- # Summary
  - Brightline’s security lead. Nothing expands without her sign-off.
- # Their goals
  - SSO (SAML) and an audit log before any rollout beyond one depot.
  - EU hosting.
- # What they expect from me
  - Answers to her security questionnaire.
- # My goals with them
  - Her sign-off in time for the expansion.
- # Open loops
  - ${ref(d8, 'questionnaire answers')}
- # Timeline
  - @${wd(-8)} Security review: needs SSO, an audit log and EU hosting; sent a 60-question questionnaire.`);

  // the agent that keeps those notes: switched off, so it only runs when someone presses Run now
  const summarizer = ws.createPage({
    collectionId: AGENTS_COLLECTION,
    title: 'People summarizer',
    icon: 'ti-address-book',
    props: { [AGENT_FIELDS.enabled]: false, [AGENT_FIELDS.schedule]: 'weekdays at 18:00' },
    markdown: PEOPLE_SUMMARIZER,
  });

  // notes
  const welcome = ws.createPage({
    collectionId: NOTES_COLLECTION,
    title: 'Welcome to Sage',
    icon: 'ti-plant-2',
    markdown: `- Sage is an **outliner first** workspace for notes, tasks and planning. Every line is a block you can fold, zoom into, move, link to and embed.
  - Press **Enter** for a new block, **Tab** / **Shift+Tab** to indent (children come along), **Alt+↑/↓** or **Cmd+Shift+↑/↓** to move a block.
  - Click a bullet to zoom in. **Cmd+.** folds. **Esc** selects blocks; then use arrows, Tab, Delete, or Cmd+C.
  - Prefer long-form writing? Switch a page to **document mode** from its ··· menu to hide bullets.
- # This sample workspace
  - You lead product at Larkspur. Today’s journal has four meetings, each written as notes under the people’s names, and the days before have more with the same people.
  - **People** has a running note on each of them. Open [[People summarizer]] and press **Run now**: it reads the meetings it hasn’t seen and updates everyone’s goals, what they expect from you and what’s still open.
  - **Projects** is a board of what the team is working on.
- # Linking
  - Type \`[[\` to link a page — like [[Website launch]] — or create one on the fly. Links survive renames.
  - Type \`((\` to reference a single block, and \`{{embed ((id))}}\` to transclude it. Every page shows **linked** and **unlinked references** at the bottom.
  - Type \`@\` for dates (\`@next friday\`), people and pages. Tags work too: #ideas
- # Tasks
  - [ ] Type \`[] \` or \`* \` at the start of a line to make a task, **Cmd+Enter** to toggle it
  - Flags: start a task with \`[!]\` important, \`[>]\` in progress, \`[?]\` discuss, \`[|]\` blocked, \`[$]\` money or \`[*]\` starred
  - [ ] Press **Cmd+Shift+J** on a task to schedule it on today's journal
- # Collections
  - Pages live in **collections** with properties and views: see Projects as a board, table or calendar.
  - Use \`/\` for the command menu inside a block, **Cmd+K** to jump anywhere, **Cmd+P** for commands.
- # Agents
  - Connect Claude (or any MCP client) to this workspace: **Settings → Agents & API**. Agents read and write the same outline you do, show up in presence, and every agent edit can be reviewed and reverted.
  - Press **Cmd+Shift+A** to ask the built-in agent, which uses the same tools and works on your local copy.
  - **Background agents** work by themselves, on a schedule: press **+** on the **Agents** collection, write what the agent should do, then turn it on.
- # Live queries
  - {{query @todo @overdue}}`,
  });
  ws.createPage({
    collectionId: NOTES_COLLECTION,
    title: 'Launch checklist',
    parentId: welcome.id,
    icon: 'ti-checklist',
    markdown: '- [ ] Docs are up to date\n- [ ] Changelog written\n- [ ] Status page ready\n- [ ] Announce in #general',
  });
  ws.createPage({
    collectionId: NOTES_COLLECTION,
    title: 'Overdue',
    icon: 'ti-alarm',
    markdown: '- A dashboard built from live queries. Tick a task here and it is done where it lives.\n- # Overdue\n  - {{query @todo @overdue}}\n- # Due this week\n  - {{query @todo @due <= "this week" not @overdue}}\n- # Waiting on others\n  - {{query @waiting}}',
  });
  ws.createPage({
    collectionId: NOTES_COLLECTION,
    title: 'Writing in document mode',
    icon: 'ti-file-text',
    docMode: true,
    markdown: `# Document mode\nSome pages are essays, not outlines. In document mode bullets are hidden and the page reads like a document — but it's still blocks underneath, so folding, linking and moving all still work.\n\n## Why both?\nLogseq treats everything as an outline; Thymer treats everything as a document. Sage lets each page choose, and defaults to the outline.`,
    props: { tags: ['writing'] },
  });

  ws.savePlugin({ id: 'hello_' + uid(6), name: 'Daily review', icon: 'ti-sparkles', description: 'Example plugin: palette command, status bar, {{word-count}} macro and an agent tool.', code: HELLO_PLUGIN, enabled: true });
  addPins(ws, [welcome.id, summarizer.id, launch.id]);
}

/** what the sample's People summarizer does: its page's text, which is the agent's whole job */
export const PEOPLE_SUMMARIZER = `- Keep a running note on each person I work with, from my meeting notes.
- # Find the meetings
  - My meetings are in the journal: a line with someone’s name on it (a link to their page in People), with my notes nested under it. A line can name several people for a group meeting.
  - Read today’s journal with get_journal, and the days before it back to your last run (at most a week if you don’t remember one).
  - Skip a meeting that’s already in that person’s Timeline.
- # Update each person’s page
  - Read their page with get_page first. Keep its sections in this order: Summary, Their goals, What they expect from me, My goals with them, Open loops, Timeline.
  - Merge rather than append: rewrite a line when something changed, remove what’s done or no longer true, and keep every section to five lines at most. Edit lines in place (update_block, insert_markdown, delete_block) so the page’s history shows what changed.
  - Summary is one or two lines on who they are to me and where things stand now.
  - Open loops are block references to the task lines in my notes, never copies, so ticking one off anywhere ticks it everywhere. An open task is something I owe them; a task flagged as blocked is something I’m waiting on from them. Drop loops that are done.
  - Timeline: one line per meeting, newest first, starting with its date (@YYYY-MM-DD) and saying the one thing worth remembering.
  - Set their Last contact to the date of the meeting.
  - If someone has no page in People yet, create one with these sections and fill in Role and Company if the notes say.
- # When you’re done
  - Add one line to today’s journal naming who you updated, and anything that needs me: a promise that’s overdue, a goal that changed. If there were no new meetings, write nothing.`;
