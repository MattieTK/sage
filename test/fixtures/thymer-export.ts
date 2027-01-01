// A synthetic Thymer "Markdown Export" (Settings → Export → Markdown Export → Download ZIP).
// Same layout, file names, frontmatter keys, _plugin.json shape and Thymer-flavoured Markdown as a
// real export (4-space indents, `- [x]` flags, @[label]{user=…}/{date=…} chips, relative .md links,
// [](^GUID) refs, ::: blocks); every name and line of content is invented.

const G = (tag: string) => ('1' + tag).padEnd(26, '0'); // Thymer guids: 26 chars of [0-9A-Z]

export const IDS = {
  projects: G('PRJCOLL'),
  people: G('PPLCOLL'),
  notes: G('NTSCOLL'),
  journal: G('JRNCOLL'),
  website: G('PRJWEBSITE'),
  checklist: G('PRJCHECKLIST'),
  q3: G('PRJQ3'),
  ada: G('PPLADA'),
  bo: G('PPLBO'),
  kickoff: G('NTSKICKOFF'),
  kickoff2: G('NTSKICKOFFB'),
  meeting: G('NTSMEETING'),
  venueLine: G('LINEVENUE'),
  venueRef: G('LINEVENUEREF'),
  venueEmbed: G('LINEVENUEEMB'),
  me: 'P000000000',
  grace: 'P000000002',
  stranger: 'P000000009',
};

const FIELD = { status: 'FSTATUS0000001', owner: 'FOWNER00000001', due: 'FDUE0000000001', budget: 'FBUDGET0000001', tags: 'FTAGS000000001', client: 'FCLIENT0000001', site: 'FSITE000000001', brief: 'FBRIEF00000001', score: 'FSCORE00000001', rating: 'FRATING0000001', legacy: 'FLEGACY0000001', role: 'FROLE000000001', email: 'FEMAIL00000001', focus: 'FFOCUS00000001', reflect: 'FREFLECT000001' };
export const FIELDS = FIELD;
export const CHOICES = { idea: '0CIDEA00000001', active: '0CACTIVE000001', review: '0CREVIEW000001', done: '0CDONE00000001', design: '0CDESIGN000001', eng: '0CENG000000001' };

const builtins = (titleReadOnly = false) => [
  { icon: 'ti-abc', id: 'title', label: 'Title', many: false, read_only: titleReadOnly, active: true, type: 'text' },
  { icon: 'ti-clock-edit', id: 'updated_at', label: 'Modified', many: false, read_only: true, active: true, type: 'datetime' },
  { icon: 'ti-clock-plus', id: 'created_at', label: 'Created', many: false, read_only: true, active: true, type: 'datetime' },
  { icon: 'ti-photo', id: 'banner', label: 'Banner', many: false, read_only: false, active: true, type: 'banner' },
];
const iconField = { icon: 'ti-align-left', id: 'icon', label: 'Icon', many: false, read_only: false, active: true, type: 'text' };

const config = (o: Record<string, unknown>) =>
  JSON.stringify(
    {
      ver: 1,
      color: null,
      home: false,
      page_field_ids: [],
      show_sidebar_items: true,
      show_cmdpal_items: true,
      property_sets: [],
      property_set_default: 'filled',
      property_pinned: [],
      sidebar_record_sort_dir: 'desc',
      sidebar_record_sort_field_id: 'updated_at',
      managed: { fields: false, views: false, sidebar: false },
      custom: {},
      views: [],
      ...o,
    },
    null,
    '\t',
  );

const DEFAULT_CODE = 'class Plugin extends CollectionPlugin {\n  onLoad() {\n    // Put your custom code here...\n  }\n}';

const W = 'Acme Studio';

// a valid 1×1 PNG
export const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
export const PDF = new TextEncoder().encode('%PDF-1.4\n% synthetic brief\n');

export function thymerExportFiles(): Record<string, string | Uint8Array> {
  return {
    // ------------------------------------------------------------ Projects
    [`${W}/Projects/_plugin.json`]: config({
      name: 'Projects',
      icon: 'ti-rocket',
      item_name: 'Project',
      description: 'Client work',
      related_query: '@task @linkto=$currentpage',
      custom: { apiKey: 'xyz' },
      fields: [
        ...builtins(),
        {
          id: FIELD.status,
          active: true,
          icon: 'ti-progress',
          label: 'Status',
          many: false,
          type: 'choice',
          read_only: false,
          choices: [
            { active: true, icon: 'ti-bulb', id: CHOICES.idea, label: 'Idea', color: 1 },
            { active: true, icon: 'ti-player-play', id: CHOICES.active, label: 'In progress', color: 4 },
            { active: true, icon: 'ti-eye', id: CHOICES.review, label: 'Reviewing', color: 11 },
            { active: true, icon: 'ti-check', id: CHOICES.done, label: 'Done', color: 2 },
          ],
        },
        { id: FIELD.owner, active: true, icon: 'ti-user', label: 'Owner', many: false, type: 'user', read_only: false },
        { id: FIELD.due, active: true, icon: 'ti-calendar', label: 'Due', many: false, type: 'datetime', read_only: false },
        { id: FIELD.budget, active: true, icon: 'ti-coin', label: 'Budget', many: false, type: 'number', read_only: false, number_format: 'USD' },
        { id: FIELD.tags, active: true, icon: 'ti-hash', label: 'Tags', many: true, type: 'hashtag', read_only: false },
        { id: FIELD.client, active: true, icon: 'ti-building', label: 'Client', many: false, type: 'record', read_only: false, filter_colguid: IDS.people },
        { id: FIELD.site, active: true, icon: 'ti-link', label: 'Website', many: false, type: 'url', read_only: false },
        { id: FIELD.brief, active: true, icon: 'ti-file', label: 'Brief', many: false, type: 'file', read_only: false },
        { id: FIELD.score, active: true, icon: 'ti-math-function', label: 'Score', many: false, type: 'dynamic', read_only: true },
        { id: FIELD.rating, active: true, icon: 'ti-star', label: 'Rating', many: false, type: 'stars', read_only: false },
        { id: FIELD.legacy, active: false, icon: 'ti-archive', label: 'Legacy code', many: false, type: 'text', read_only: false },
        iconField,
        { icon: 'ti-list-tree', id: 'parent_page', label: 'Sub-page of', many: false, read_only: false, active: true, type: 'record' },
      ],
      views: [
        { id: 'VBOARD00000001', shown: true, icon: 'ti-layout-kanban', label: 'Board', description: '', field_ids: ['title', FIELD.owner, FIELD.due], type: 'board', read_only: false, group_by_field_id: FIELD.status, sort_dir: 'desc', sort_field_id: 'updated_at', opts: {} },
        { id: 'table', type: 'table', icon: 'ti-table', label: 'Table', description: '', read_only: false, shown: true, field_ids: ['title', FIELD.status, FIELD.owner, FIELD.budget, 'updated_at'], sort_dir: 'asc', sort_field_id: 'title', group_by_field_id: null },
        { id: 'VGALLERY000001', shown: true, icon: 'ti-layout-grid', label: 'Gallery', description: '', field_ids: ['title'], type: 'gallery', read_only: false, group_by_field_id: null, sort_dir: 'desc', sort_field_id: null, opts: { gallery_style: 'cover' } },
        { id: 'VCAL0000000001', shown: true, icon: 'ti-calendar', label: 'Calendar', description: '', field_ids: ['title'], type: 'calendar', read_only: false, group_by_field_id: null, sort_dir: 'asc', sort_field_id: FIELD.due },
        { id: 'VRECORD000001', shown: true, icon: 'ti-file', label: 'Pinned brief', description: '', field_ids: [], type: 'record', read_only: false, group_by_field_id: null, sort_dir: 'asc', sort_field_id: null, single_record_guid: IDS.website },
        { id: 'VHIDDEN000001', shown: false, icon: 'ti-table', label: 'Old table', description: '', field_ids: ['title'], type: 'table', read_only: false, group_by_field_id: null, sort_dir: 'asc', sort_field_id: null },
      ],
    }),
    [`${W}/Projects/_plugin.js`]: `class Plugin extends CollectionPlugin {
  onLoad() {
    this.properties.formula("Score", ({ record }) => (record.number("Budget") || 0) / 1000);
  }
}`,
    [`${W}/Projects/_plugin.css`]: `.board-card { border-radius: 8px; }`,

    [`${W}/Projects/Website Relaunch.md`]: `---
guid: ${IDS.website}
collection_guid: ${IDS.projects}
created: 2026-09-01T09:00:00.000Z
modified: 2026-10-20T16:30:00.000Z
Banner: ../files/banner.png
Status: In progress
Owner: Ada Park
Due: 2026-11-15
Budget: 12500
Tags: ["#web", "#launch"]
Client: "[Bo Chen](../People/Bo Chen.md)"
Website: "https://acme.example/relaunch"
Brief: ../files/brief.pdf
Rating: 4
Icon: ti-rocket
Collection: Projects
Mood: upbeat
---

The relaunch of the Acme marketing site. Kickoff notes are in [Kickoff](../Notes/Kickoff.md), planning in [Q3: Planning / Review](Q3 Planning Review.md).

## Goals
- Faster pages
    - Under one second on mobile
- A clearer story for #design and #web

## Tasks
- [ ] Draft the sitemap
    - [>] Collect the old URLs
    - [|] Wait for analytics access
- [$] Approve the hosting budget
- [!] Fix the broken signup form
- [?] Do we keep the blog?
- [^] Certificate expires soon
- [*] Nice-to-have: dark mode
- [x] Pick the agency @[Ada Park]{user=${IDS.me}} by @[Mon Oct 12 2026]{date=2026-10-12}
- [c] Print brochure
- [ ] Review with @[Grace Lee]{user=${IDS.grace}} and @[Sam Rivers]{user=${IDS.stranger}} on @[Thu Nov 5 2026 3:00 PM]{date=2026-11-05T15:00}
- [ ] Launch week @[Week 46]{date=2026-11-09..2026-11-15}

## Plan
1. Design
2. Build
3. Launch

### Notes
Email us @ the studio, or ping @scope/pkg maintainers. Formula: \`hours = 40\`, \`hours * 120 =\`
See also [Launch Checklist](Launch Checklist.md) and [Ada](../People/Ada Park.md).
The __brand__ voice is <icon:ti-sparkles> playful.
Kickoff deck: [the deck](https://slides.example/kickoff)
---- {#${G('LINEDASHES')} type=text}
---
\`\`\`typescript
// deploy script, mentions @[Ada Park]{user=${IDS.me}}
export const target = "prod";
\`\`\`
::: note
    Budget is approved up to **$15k**.
    - [ ] Get sign-off from finance
:::
::: warning
    Freeze on @[Fri Nov 13 2026]{date=2026-11-13}
:::
::: quote
    "Make it feel fast."
    -- the client
:::
::: row
    :::
        Left column
    :::
    :::
        Right column [Bo Chen](../People/Bo Chen.md)
    :::
:::
![diagram.png](../files/diagram.png)
[brief.pdf](../files/brief.pdf)
[old-contract.pdf](../files/old-contract.pdf)
[file](file:)
{{query:@task @important or @alert}}
{{media:https://www.youtube.com/watch?v=dQw4w9WgXcQ}}
[Projects](buttonref:${IDS.projects}#view=VBOARD00000001)
[](^${G('LINEGONE')})
==== Ship it ====
{#${G('LINEEMPTYH')} type=heading hsize=3}
`,

    // a page exported with "Include metadata" on: line identities as {#GUID} trailers
    [`${W}/Projects/Launch Checklist.md`]: `---
guid: ${IDS.checklist}
collection_guid: ${IDS.projects}
created: 2026-09-05T10:00:00.000Z
modified: 2026-10-18T11:00:00.000Z
Status: Idea
Collection: Projects
Sub-page of: "[Website Relaunch](Website Relaunch.md)"
---

- [ ] Book the venue {#${IDS.venueLine}}
    - [ ] Confirm catering {#${G('LINECATER')}}
[](^${IDS.venueLine}) {#${IDS.venueRef} type=ref ref=${IDS.venueLine}}
![](^${IDS.venueLine}) {#${IDS.venueEmbed} type=transclusion ref=${IDS.venueLine}}
`,

    // the real title is "Q3: Planning / Review"; the file name is sanitised
    [`${W}/Projects/Q3 Planning Review.md`]: `---
guid: ${IDS.q3}
collection_guid: ${IDS.projects}
created: 2026-07-01T08:00:00.000Z
modified: 2026-07-02T08:00:00.000Z
Status: Done
Due: "2026-09-30T17:00"
Collection: Projects
---

- Revenue up, scope down
`,

    // ------------------------------------------------------------ People
    [`${W}/People/_plugin.json`]: config({
      name: 'People',
      icon: 'ti-users',
      item_name: 'Person',
      description: 'People',
      sidebar_record_sort_field_id: 'title',
      sidebar_record_sort_dir: 'asc',
      fields: [
        ...builtins(),
        iconField,
        {
          id: FIELD.role,
          active: true,
          icon: 'ti-briefcase',
          label: 'Role',
          many: true,
          type: 'choice',
          read_only: false,
          choices: [
            { active: true, icon: 'ti-palette', id: CHOICES.design, label: 'Design', color: 5 },
            { active: true, icon: 'ti-code', id: CHOICES.eng, label: 'Engineering', color: '3' },
          ],
        },
        { id: FIELD.email, active: true, icon: 'ti-mail', label: 'Email', many: false, type: 'url', read_only: false },
      ],
      views: [{ id: 'table', type: 'table', icon: '', label: 'Table', description: '', read_only: false, shown: true, field_ids: ['title', FIELD.role], sort_dir: 'asc', sort_field_id: 'title', group_by_field_id: null }],
    }),
    [`${W}/People/_plugin.js`]: DEFAULT_CODE,
    [`${W}/People/_plugin.css`]: '',
    [`${W}/People/Ada Park.md`]: `---
guid: ${IDS.ada}
collection_guid: ${IDS.people}
created: 2026-08-01T08:00:00.000Z
modified: 2026-08-02T08:00:00.000Z
Icon: ti-user
Role: [Design, Engineering]
Email: "mailto:ada@acme.example"
Collection: People
---

Leads design on [Website Relaunch](../Projects/Website Relaunch.md).
`,
    [`${W}/People/Bo Chen.md`]: `---
guid: ${IDS.bo}
collection_guid: ${IDS.people}
created: 2026-08-03T08:00:00.000Z
modified: 2026-08-03T08:00:00.000Z
Role: Engineering
Collection: People
---

Client contact at Northwind.
`,

    // ------------------------------------------------------------ Notes (two pages titled "Kickoff")
    [`${W}/Notes/_plugin.json`]: config({
      name: 'Notes',
      icon: 'ti-notes',
      item_name: 'Note',
      description: 'Notes',
      fields: [...builtins(), iconField],
      views: [{ id: 'table', type: 'table', icon: 'ti-table', label: 'Notes List', description: '', read_only: false, shown: true, field_ids: ['title', 'updated_at'], sort_dir: 'desc', sort_field_id: 'updated_at', group_by_field_id: null }],
    }),
    [`${W}/Notes/_plugin.js`]: DEFAULT_CODE,
    [`${W}/Notes/_plugin.css`]: '',
    [`${W}/Notes/Kickoff.md`]: `---
guid: ${IDS.kickoff}
collection_guid: ${IDS.notes}
created: 2026-09-02T09:00:00.000Z
modified: 2026-09-02T10:00:00.000Z
Collection: Notes
---

Kickoff for [Website Relaunch](../Projects/Website Relaunch.md) with [Bo Chen](../People/Bo Chen.md)
    - Agreed on scope
`,
    [`${W}/Notes/Kickoff-2.md`]: `---
guid: ${IDS.kickoff2}
collection_guid: ${IDS.notes}
created: 2026-09-20T09:00:00.000Z
modified: 2026-09-20T10:00:00.000Z
Collection: Notes
---

A second kickoff, for the mobile app.
`,

    // ------------------------------------------------------------ Journal
    [`${W}/Journal/_plugin.json`]: config({
      name: 'Journal',
      icon: 'ti-notebook',
      item_name: 'Note',
      description: 'Notes',
      page_field_ids: [FIELD.focus, FIELD.reflect],
      fields: [
        ...builtins(true),
        { id: FIELD.focus, active: true, icon: 'ti-analyze', label: 'Focus', many: false, type: 'text', read_only: false },
        { id: FIELD.reflect, active: true, icon: 'ti-microscope', label: 'Reflections', many: false, type: 'text', read_only: false },
        { icon: 'ti-folders', id: 'collection', label: 'Collection', many: false, read_only: false, active: true, type: 'choice', choices: [] },
      ],
      views: [],
    }),
    [`${W}/Journal/_plugin.js`]: 'class Plugin extends JournalCorePlugin {}',
    [`${W}/Journal/_plugin.css`]: '',
    [`${W}/Journal/2026-10-20.md`]: `---
guid: S-${IDS.journal}-${IDS.me}-0-20261020
collection_guid: ${IDS.journal}
created: 2026-10-20T08:00:00.000Z
modified: 2026-10-20T18:00:00.000Z
Focus: Sitemap
Collection: Journal
---

Standup
    - [x] Sent the sitemap draft to [Bo Chen](../People/Bo Chen.md)
    - [ ] Follow up on [Website Relaunch](../Projects/Website Relaunch.md) #web

# Afternoon
Pairing with @[Grace Lee]{user=${IDS.grace}}
`,
    [`${W}/Journal/2026-10-21.md`]: `---
guid: S-${IDS.journal}-${IDS.me}-0-20261021
collection_guid: ${IDS.journal}
created: 2026-10-21T08:00:00.000Z
modified: 2026-10-21T09:00:00.000Z
Reflections: "Good day: shipped"
Collection: Journal
---

- [>] Building the header
`,
    [`${W}/Journal/2026-10-21-Grace_Lee.md`]: `---
guid: S-${IDS.journal}-${IDS.grace}-0-20261021
collection_guid: ${IDS.journal}
created: 2026-10-21T08:30:00.000Z
modified: 2026-10-21T08:45:00.000Z
Collection: Journal
---

- [ ] Review the header PR
`,

    // ------------------------------------------------------------ attachments
    [`${W}/files/diagram.png`]: PNG,
    [`${W}/files/banner.png`]: PNG,
    [`${W}/files/brief.pdf`]: PDF,
  };
}

export function thymerExportEntries() {
  return Object.entries(thymerExportFiles()).map(([path, data]) => ({ path, data: typeof data === 'string' ? new TextEncoder().encode(data) : data }));
}
