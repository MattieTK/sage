import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Block, Member, Op } from '../shared/types';
import { readZip } from '../shared/import/zip';
import { applyThymerImport, groupIssues, importThymer, parseThymerExport, planThymerImport, readThymerExport, type ExportEntry } from '../shared/import/thymer';
import { thymerExportEntries, thymerExportFiles, IDS, FIELDS, CHOICES } from './fixtures/thymer-export';

const members: Member[] = [
  { id: 'u1', name: 'Ada P.', handle: 'ada', role: 'owner' },
  { id: 'u2', name: 'Grace Lee', handle: 'grace', role: 'member' },
];

function mk(ms: Member[] = members) {
  const store = new Store();
  const ops: Op[] = [];
  let transactions = 0;
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada P.' }, (o) => (ops.push(...o), transactions++), () => ms);
  return { store, ws, ops, tx: () => transactions };
}

const uploads: string[] = [];
const uploadFile = async (f: { name: string; type: string; data: Uint8Array }) => {
  uploads.push(f.name);
  return `/files/ws/${f.name}`;
};

async function imported(ms?: Member[]) {
  const env = mk(ms);
  const report = await importThymer(env.ws, thymerExportEntries(), { uploadFile });
  const page = (title: string) => env.store.pageByTitle(title)!;
  const tree = (pageId: string, parent: string | null = null): Block[] => env.store.childrenOf(pageId, parent);
  const texts = (pageId: string, parent: string | null = null) => tree(pageId, parent).map((b) => b.text);
  return { ...env, report, page, tree, texts };
}

describe('Thymer export: reading', () => {
  it('finds collections, journal, pages and attachments', () => {
    const exp = parseThymerExport(thymerExportEntries());
    expect(exp.workspace).toBe('Acme Studio');
    expect(exp.collections.map((c) => c.dir).sort()).toEqual(['Journal', 'Notes', 'People', 'Projects']);
    expect(exp.collections.find((c) => c.dir === 'Journal')!.journal).toBe(true);
    expect(exp.collections.find((c) => c.dir === 'Projects')!.guid).toBe(IDS.projects);
    expect(exp.pages).toHaveLength(10);
    expect([...exp.files.keys()].sort()).toEqual(['files/banner.png', 'files/brief.pdf', 'files/diagram.png']);
    const grace = exp.pages.find((p) => p.base === '2026-10-21-Grace_Lee')!;
    expect(grace.journal).toEqual({ date: '2026-10-21', userGuid: IDS.grace, member: 'Grace Lee' });
  });

  it('reads a ZIP (deflated, data descriptors, UTF-8 names)', async () => {
    const zip = await makeZip([...thymerExportEntries(), { path: 'Acme Studio/Notes/Café – plans (v2).md', data: new TextEncoder().encode('---\nguid: 1CAFE000000000000000000000\n---\n\nCroissants') }]);
    const entries = await readZip(zip);
    expect(entries.find((e) => e.path.endsWith('Café – plans (v2).md'))).toBeTruthy();
    const exp = await readThymerExport(zip);
    expect(exp.pages).toHaveLength(11);
    expect(exp.files.get('files/diagram.png')).toEqual(thymerExportFiles()['Acme Studio/files/diagram.png']);
  });
});

describe('Thymer import: structure', () => {
  it('maps collections, fields, choices with colours, and views', async () => {
    const { store } = await imported();
    const c = store.collections.get('tmrc_' + IDS.projects)!;
    expect(c.name).toBe('Projects');
    expect(c.icon).toBe('ti-rocket');
    expect(c.itemName).toBe('Project');
    expect(c.related).toBe('@task @linkto=$currentpage');
    // sidebar order follows the export (Projects, People, Notes; then the journal, which already sorts first)
    const order = (id: string) => store.collections.get(id)!.order;
    expect(order('tmrc_' + IDS.projects) < order('tmrc_' + IDS.people) && order('tmrc_' + IDS.people) < order('tmrc_' + IDS.notes)).toBe(true);
    const byLabel = Object.fromEntries(c.fields.map((f) => [f.label, f]));
    expect(Object.keys(byLabel)).toEqual(['Status', 'Owner', 'Due', 'Budget', 'Tags', 'Client', 'Website', 'Brief']);
    expect(byLabel.Status.type).toBe('choice');
    expect(byLabel.Status.choices!.map((ch) => [ch.id, ch.label])).toEqual([
      [CHOICES.idea, 'Idea'],
      [CHOICES.active, 'In progress'],
      [CHOICES.review, 'Reviewing'],
      [CHOICES.done, 'Done'],
    ]);
    expect(new Set(byLabel.Status.choices!.map((ch) => ch.color)).size).toBe(4);
    expect(byLabel.Tags).toMatchObject({ type: 'tag', many: true });
    expect(byLabel.Client).toMatchObject({ type: 'record', filterCollection: 'tmrc_' + IDS.people });
    expect(byLabel.Budget).toMatchObject({ type: 'number', numberFormat: 'currency' });
    expect(byLabel.Brief.type).toBe('file');
    const views = Object.fromEntries(c.views.map((v) => [v.label, v]));
    expect(Object.keys(views)).toEqual(['Board', 'Table', 'Gallery', 'Calendar']);
    expect(views.Board).toMatchObject({ type: 'board', groupFieldId: FIELDS.status, fieldIds: [FIELDS.owner, FIELDS.due], sortFieldId: 'modified' });
    expect(views.Table).toMatchObject({ type: 'table', fieldIds: [FIELDS.status, FIELDS.owner, FIELDS.budget], sortFieldId: 'title', sortDir: 'asc' });
    expect(views.Calendar).toMatchObject({ type: 'calendar', dateFieldId: FIELDS.due });
    expect(views.Gallery.showPreviews).toBe(false);
  });

  it('keeps nesting, heading sections and line types', async () => {
    const { page, tree, texts } = await imported();
    const p = page('Website Relaunch');
    const top = tree(p.id);
    expect(top.map((b) => b.type).slice(0, 4)).toEqual(['text', 'heading', 'heading', 'heading']);
    const goals = top[1];
    expect(goals).toMatchObject({ text: 'Goals', level: 2 });
    // the heading owns the lines under it; indented lines nest
    expect(texts(p.id, goals.id)).toEqual(['Faster pages', 'A clearer story for #design and #web']);
    expect(texts(p.id, tree(p.id, goals.id)[0].id)).toEqual(['Under one second on mobile']);
    const plan = top.find((b) => b.text === 'Plan')!;
    expect(tree(p.id, plan.id).map((b) => [b.type, b.text])).toEqual([
      ['numbered', 'Design'],
      ['numbered', 'Build'],
      ['numbered', 'Launch'],
      ['heading', 'Notes'],
      ['heading', ''],
    ]);
    // "### Notes" is a smaller heading, so it belongs to the "## Plan" section
    expect(top.some((b) => b.text === 'Notes')).toBe(false);
    const notesHeading = flat(tree, p.id).find((b) => b.text === 'Notes')!;
    expect(notesHeading).toMatchObject({ type: 'heading', level: 3, parentId: plan.id });
    const body = tree(p.id, notesHeading.id);
    const byType = (t: string) => body.filter((b) => b.type === t);
    expect(byType('code')[0]).toMatchObject({ lang: 'typescript', text: '// deploy script, mentions @Ada Park\nexport const target = "prod";' });
    expect(byType('divider')).toHaveLength(1);
    expect(body.some((b) => b.type === 'text' && b.text === '----')).toBe(true); // {#… type=text} keeps literal dashes
    const [note, warning] = byType('callout');
    expect(note).toMatchObject({ lang: 'note', text: 'Budget is approved up to **$15k**.' });
    expect(tree(p.id, note.id).map((b) => [b.type, b.status, b.text])).toEqual([['task', 'todo', 'Get sign-off from finance']]);
    expect(warning).toMatchObject({ lang: 'warning', text: 'Freeze on @2026-11-13' });
    const quote = byType('quote')[0];
    expect(quote.text).toBe('"Make it feel fast."');
    expect(texts(p.id, quote.id)).toEqual(['-- the client']);
    // columns are flattened in order
    const left = body.findIndex((b) => b.text === 'Left column');
    expect(body[left + 1].text).toBe('Right column [[Bo Chen]]');
    expect(byType('image')[0]).toMatchObject({ text: 'diagram.png', url: '/files/ws/diagram.png' });
    expect(byType('file')[0]).toMatchObject({ text: 'brief.pdf', url: '/files/ws/brief.pdf' });
    expect(body.some((b) => b.text === '(missing file: old-contract.pdf)')).toBe(true);
    expect(body.some((b) => b.text === '{{query @task @important or @alert}}')).toBe(true);
    expect(body.some((b) => b.text === '{{youtube https://www.youtube.com/watch?v=dQw4w9WgXcQ}}')).toBe(true);
    expect(body.some((b) => b.text === 'Projects')).toBe(true); // link button to a collection view
    expect(body.some((b) => b.text === '(reference not in export)')).toBe(true);
    // the ASCII banner and the empty heading (a {#… type=heading hsize=3} trailer) are headings
    const ship = flat(tree, p.id).find((b) => b.text === 'Ship it')!;
    expect(ship).toMatchObject({ type: 'heading', level: 1 });
    expect(flat(tree, p.id).some((b) => b.type === 'heading' && b.level === 3 && b.text === '')).toBe(true);
    // spacing lines are not imported as empty blocks
    expect(flat(tree, p.id).filter((b) => b.type === 'text' && b.text === '')).toHaveLength(0);
  });

  it('maps every task flag', async () => {
    const { page, tree } = await imported();
    const p = page('Website Relaunch');
    const tasks = tree(p.id, tree(p.id).find((b) => b.text === 'Tasks')!.id);
    expect(tasks.map((b) => b.status)).toEqual(['todo', 'billing', 'important', 'discuss', 'alert', 'starred', 'done', 'canceled', 'todo', 'todo']);
    const sitemap = tasks[0];
    expect(tree(p.id, sitemap.id).map((b) => b.status)).toEqual(['inprogress', 'waiting']);
    expect(tasks.every((b) => b.type === 'task')).toBe(true);
  });

  it('converts mentions, dates, ranges, code spans and plain @ text', async () => {
    const { page, tree, report } = await imported();
    const p = page('Website Relaunch');
    const all = flat(tree, p.id).map((b) => b.text);
    expect(all).toContain('Pick the agency @ada by @2026-10-12');
    expect(all).toContain('Review with @grace and \\@Sam Rivers on @2026-11-05T15:00');
    expect(all).toContain('Launch week @2026-11-09 – @2026-11-15');
    expect(all).toContain('Email us @ the studio, or ping \\@scope/pkg maintainers. Formula: `hours = 40`, `hours * 120 =`');
    expect(all).toContain('The brand voice is playful.');
    expect(all).toContain('Kickoff deck: [the deck](https://slides.example/kickoff)');
    const codes = groupIssues(report.issues).map((g) => g.code);
    expect(codes).toEqual(expect.arrayContaining(['mention-unmatched', 'date-range', 'underline', 'icon-inline']));
  });
});

describe('Thymer import: properties and links', () => {
  it('sets property values by field type', async () => {
    const { page, store } = await imported();
    const p = page('Website Relaunch');
    expect(p.icon).toBe('ti-rocket');
    expect(p.banner).toBe('/files/ws/banner.png');
    expect(p.props).toEqual({
      [FIELDS.status]: CHOICES.active,
      [FIELDS.owner]: 'u1', // the exporting user (whose journal has no name suffix) is you
      [FIELDS.due]: '2026-11-15',
      [FIELDS.budget]: 12500,
      [FIELDS.tags]: ['web', 'launch'],
      [FIELDS.client]: 'tmrp_' + IDS.bo,
      [FIELDS.site]: 'https://acme.example/relaunch',
      [FIELDS.brief]: '/files/ws/brief.pdf',
      Rating: '4', // unsupported property type: carried over
      Mood: 'upbeat', // not a property of the collection: carried over
    });
    expect(page('Q3: Planning / Review').props[FIELDS.due]).toBe('2026-09-30T17:00');
    expect(page('Ada Park').props).toEqual({ [FIELDS.role]: [CHOICES.design, CHOICES.eng], [FIELDS.email]: 'mailto:ada@acme.example' });
    expect(page('Launch Checklist').parentId).toBe('tmrp_' + IDS.website);
    expect(p.createdAt).toBe(Date.parse('2026-09-01T09:00:00.000Z'));
    expect(p.updatedAt).toBe(Date.parse('2026-10-20T16:30:00.000Z'));
    expect(store.pages.get('tmrp_' + IDS.website)).toBe(p);
  });

  it('resolves links by identity, recovers sanitised titles and disambiguates duplicates', async () => {
    const { page, tree, store, ws } = await imported();
    const p = page('Website Relaunch');
    expect(tree(p.id)[0].text).toBe('The relaunch of the Acme marketing site. Kickoff notes are in [[Kickoff]], planning in [[Q3: Planning / Review]].');
    // two Thymer pages are titled "Kickoff"; the later one gets a distinct title
    expect(store.pages.get('tmrp_' + IDS.kickoff)!.title).toBe('Kickoff');
    expect(store.pages.get('tmrp_' + IDS.kickoff2)!.title).toBe('Kickoff (Notes)');
    expect(page('Q3: Planning / Review').id).toBe('tmrp_' + IDS.q3);
    const see = flat(tree, p.id).find((b) => b.text.startsWith('See also'))!;
    expect(see.text).toBe('See also [[Launch Checklist]] and [[Ada Park|Ada]].');
    // backlinks work through Sage's title links
    expect(ws.backlinks('tmrp_' + IDS.website).map((b) => store.page(b.pageId)!.title).sort()).toEqual(['2026-10-20', 'Ada Park', 'Kickoff']);
  });

  it('resolves line references and transclusions to block ids', async () => {
    const { page, tree, store } = await imported();
    const c = page('Launch Checklist');
    const [venue, ref, embed] = tree(c.id);
    expect(venue.id).toBe('tmrb_' + IDS.venueLine);
    expect(venue).toMatchObject({ type: 'task', text: 'Book the venue' });
    expect(ref.text).toBe(`((tmrb_${IDS.venueLine}))`);
    expect(embed.text).toBe(`{{embed ((tmrb_${IDS.venueLine}))}}`);
    expect(store.linkingBlocks({ blockId: venue.id }).map((b) => b.id).sort()).toEqual([ref.id, embed.id].sort());
  });

  it('renames an imported page whose title is already taken in Sage, and links follow', async () => {
    const env = mk();
    const c = env.ws.createCollection({ name: 'Notes' });
    env.ws.createPage({ collectionId: c.id, title: 'Kickoff' });
    await importThymer(env.ws, thymerExportEntries(), { uploadFile });
    expect(env.store.pages.get('tmrp_' + IDS.kickoff)!.title).toBe('Kickoff (Notes)');
    expect(env.store.pages.get('tmrp_' + IDS.kickoff2)!.title).toBe('Kickoff (Notes 2)');
    const p = env.store.pages.get('tmrp_' + IDS.website)!;
    expect(env.store.childrenOf(p.id, null)[0].text).toContain('[[Kickoff (Notes)]]');
  });
});

describe('Thymer import: journal', () => {
  it('imports journal days as Sage journal pages, with the journal’s properties', async () => {
    const { store, tree } = await imported();
    const day = store.journalPage('2026-10-20', 'u1')!;
    expect(day).toBeTruthy();
    const jc = store.journalCollection()!;
    expect(day.collectionId).toBe(jc.id);
    expect(jc.fields.map((f) => f.label)).toEqual(['Focus', 'Reflections']);
    expect(day.props).toEqual({ [FIELDS.focus]: 'Sitemap' });
    expect(store.journalPage('2026-10-21', 'u1')!.props).toEqual({ [FIELDS.reflect]: 'Good day: shipped' });
    const [standup, afternoon] = tree(day.id);
    expect(standup.text).toBe('Standup');
    expect(tree(day.id, standup.id).map((b) => [b.status, b.text])).toEqual([
      ['done', 'Sent the sitemap draft to [[Bo Chen]]'],
      ['todo', 'Follow up on [[Website Relaunch]] #web'],
    ]);
    expect(afternoon).toMatchObject({ type: 'heading', level: 1, text: 'Afternoon' });
    expect(tree(day.id, afternoon.id).map((b) => b.text)).toEqual(['Pairing with @grace']);
    // a teammate's journal goes to that member's journal
    expect(tree(store.journalPage('2026-10-21', 'u2')!.id).map((b) => b.text)).toEqual(['Review the header PR']);
  });

  it('keeps journals of people who are not members as pages of their own', async () => {
    const { store, report } = await imported([members[0]]);
    const page = store.pageByTitle('2026-10-21 (Grace Lee)')!;
    expect(store.collection(page.collectionId)!.name).toBe('Journals (other members)');
    expect(groupIssues(report.issues).find((g) => g.code === 'journal-other')!.count).toBe(1);
  });
});

describe('Thymer import: idempotency and report', () => {
  it('re-importing the same export writes nothing and duplicates nothing', async () => {
    const { ws, store, ops, report } = await imported();
    const counts = () => [store.liveCollections().length, store.livePages().length, [...store.blocks.values()].filter((b) => !b.deleted).length];
    const before = counts();
    expect(report.pages.created).toBe(10);
    expect(report.blocks.created).toBeGreaterThan(60);
    ops.length = 0;
    uploads.length = 0;
    const again = await importThymer(ws, thymerExportEntries(), { uploadFile });
    expect(ops).toHaveLength(0);
    expect(uploads).toHaveLength(0); // attachments are reused, not uploaded again
    expect(counts()).toEqual(before);
    expect(again.pages).toEqual({ created: 0, updated: 0, unchanged: 10 });
    expect(again.files).toEqual({ uploaded: 0, reused: 3, notUploaded: 0 });
  });

  it('a newer export updates in place, removes deleted lines and keeps what you added in Sage', async () => {
    const { ws, store } = await imported();
    const kickoff = store.pages.get('tmrp_' + IDS.kickoff)!;
    const mine = ws.createBlock({ pageId: kickoff.id }, { text: 'my own note' });
    const files = thymerExportFiles();
    files['Acme Studio/Notes/Kickoff.md'] = (files['Acme Studio/Notes/Kickoff.md'] as string).replace('    - Agreed on scope\n', '').replace('Kickoff for', 'Kickoff call for');
    const r = await importThymer(ws, toEntries(files), { uploadFile });
    expect(r.pages.updated).toBe(1);
    expect(r.blocks.removed).toBe(1);
    expect(store.childrenOf(kickoff.id, null).map((b) => b.text)).toEqual(['Kickoff call for [[Website Relaunch]] with [[Bo Chen]]', 'my own note']);
    expect(store.block(mine.id)).toBeTruthy();
  });

  it('reports what could not be mapped', async () => {
    const { report } = await imported();
    const groups = Object.fromEntries(groupIssues(report.issues).map((g) => [g.code, g]));
    expect(groups['plugin-code'].count).toBe(1); // Projects has real code; the default boilerplate is not reported
    expect(groups['plugin-code'].examples[0].message).toContain('Projects/_plugin.js');
    expect(groups['plugin-css'].count).toBe(1);
    expect(groups['plugin-config'].count).toBe(1);
    expect(groups['field-computed'].examples[0].message).toContain('Score');
    expect(groups['field-type'].examples[0].message).toContain('Rating');
    expect(groups['field-archived'].count).toBe(1);
    expect(groups['view-type'].examples[0].message).toContain('Pinned brief');
    expect(groups['view-hidden'].count).toBe(1);
    expect(groups['ref-missing'].count).toBe(1);
    expect(groups['file-missing'].count).toBe(2); // ../files/old-contract.pdf and the empty [file](file:)
    expect(groups['columns'].count).toBeGreaterThan(0);
    expect(groups['carried-over'].examples[0].message).toContain('Mood');
    expect(report.summary).toMatchObject({ collections: 4, pages: 7, journalPages: 3, files: 3 });
    expect(report.summary.tasks).toBeGreaterThanOrEqual(19);
  });

  it('previews without writing', () => {
    const { ws, ops } = mk();
    const plan = planThymerImport(ws, parseThymerExport(thymerExportEntries()));
    expect(ops).toHaveLength(0);
    expect(plan.summary.pages).toBe(7);
    expect(plan.pages.find((p) => p.key === IDS.website)!.blocks.map((b) => b.text)).toEqual([expect.stringContaining("The relaunch"), "Goals", "Tasks", "Plan"]);
  });

  it('handles a large workspace in batches, linearly', async () => {
    const files: ExportEntry[] = [{ path: 'Big/Docs/_plugin.json', data: JSON.stringify({ name: 'Docs', fields: [], views: [] }) }];
    const N = 1500;
    for (let i = 0; i < N; i++) {
      const lines = Array.from({ length: 20 }, (_, j) => (j % 4 === 0 ? `- [ ] task ${j} links [Doc ${(i + 1) % N}](Doc ${(i + 1) % N}.md)` : `    - line ${j}`)).join('\n');
      files.push({ path: `Big/Docs/Doc ${i}.md`, data: `---\nguid: 1BIG${String(i).padStart(22, '0')}\ncollection_guid: 1BIGCOLL0000000000000000000\n---\n\n${lines}\n` });
    }
    const { ws, store, tx } = mk();
    const t0 = performance.now();
    const r = await applyThymerImport(ws, planThymerImport(ws, parseThymerExport(files)));
    const ms = performance.now() - t0;
    expect(r.pages.created).toBe(N);
    expect(r.blocks.created).toBe(N * 20);
    expect(store.livePages()).toHaveLength(N);
    expect(tx()).toBeLessThan(40); // one transaction per ~2000 blocks, not one per write
    expect(ms).toBeLessThan(15000);
  }, 20_000); // ~4 s alone; the default 5 s fails whenever the machine is busy
});

// ---------------------------------------------------------------- helpers

function flat(tree: (pageId: string, parent?: string | null) => Block[], pageId: string, parent: string | null = null): Block[] {
  return tree(pageId, parent).flatMap((b) => [b, ...flat(tree, pageId, b.id)]);
}

function toEntries(files: Record<string, string | Uint8Array>): ExportEntry[] {
  return Object.entries(files).map(([path, data]) => ({ path, data }));
}

/** a ZIP like Thymer's: deflated entries, data descriptors, UTF-8 names without the UTF-8 flag */
async function makeZip(entries: { path: string; data: Uint8Array | string }[]): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    const name = enc.encode(e.path);
    const raw = typeof e.data === 'string' ? enc.encode(e.data) : e.data;
    const comp = new Uint8Array(await new Response(new Blob([raw as BlobPart]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer());
    const crc = crc32(raw);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, 0x8, true);
    local.setUint16(8, 8, true);
    local.setUint16(26, name.length, true);
    const desc = new DataView(new ArrayBuffer(16));
    desc.setUint32(0, 0x08074b50, true);
    desc.setUint32(4, crc, true);
    desc.setUint32(8, comp.length, true);
    desc.setUint32(12, raw.length, true);
    const cd = new DataView(new ArrayBuffer(46));
    cd.setUint32(0, 0x02014b50, true);
    cd.setUint16(4, 20, true);
    cd.setUint16(6, 20, true);
    cd.setUint16(8, 0x8, true);
    cd.setUint16(10, 8, true);
    cd.setUint32(16, crc, true);
    cd.setUint32(20, comp.length, true);
    cd.setUint32(24, raw.length, true);
    cd.setUint16(28, name.length, true);
    cd.setUint32(42, offset, true);
    for (const c of [new Uint8Array(local.buffer), name, comp, new Uint8Array(desc.buffer)]) {
      chunks.push(c);
      offset += c.length;
    }
    central.push(new Uint8Array(cd.buffer), name);
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, cdSize, true);
  end.setUint32(16, offset, true);
  const all = [...chunks, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, c) => n + c.length, 0));
  let p = 0;
  for (const c of all) {
    out.set(c, p);
    p += c.length;
  }
  return out;
}

function crc32(data: Uint8Array): number {
  let c = ~0;
  for (let i = 0; i < data.length; i++) {
    c ^= data[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
