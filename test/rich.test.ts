import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { compactNumber, fileKind, macroMedia, niceTicks, parseChart, parseTable, pipeTable, readNumber } from '../shared/rich';
import { buildDeck, deckSummary, type Deck } from '../shared/slides';
import { TOOLS } from '../shared/tools';

describe('media', () => {
  it('knows a file by its name', () => {
    expect(fileKind('/files/w/1/demo.MP4')).toBe('video');
    expect(fileKind('https://x.test/talk.webm?download=1')).toBe('video');
    expect(fileKind('voice memo.m4a')).toBe('audio');
    expect(fileKind('shot.png')).toBe('image');
    expect(fileKind('notes.pdf')).toBeNull();
    expect(fileKind(null)).toBeNull();
  });

  it('reads a player out of {{youtube}} and {{video}}', () => {
    expect(macroMedia('youtube', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42')).toMatchObject({ kind: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?enablejsapi=1&rel=0&start=42', poster: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' });
    expect(macroMedia('video', 'https://youtu.be/dQw4w9WgXcQ')?.kind).toBe('youtube');
    expect(macroMedia('youtube', 'dQw4w9WgXcQ')?.kind).toBe('youtube');
    expect(macroMedia('video', 'https://vimeo.com/76979871')).toMatchObject({ kind: 'vimeo', src: 'https://player.vimeo.com/video/76979871?api=1' });
    expect(macroMedia('video', 'https://www.loom.com/share/0123456789abcdef0123456789abcdef')).toMatchObject({ kind: 'frame', label: 'Loom' });
    expect(macroMedia('video', 'https://x.test/demo.mp4')).toEqual({ kind: 'video', src: 'https://x.test/demo.mp4' });
    expect(macroMedia('video', '/files/w1/abc/clip.mov')?.kind).toBe('video');
  });

  it('frames a page only over https, and makes nothing of an address it can’t show', () => {
    expect(macroMedia('iframe', 'https://www.figma.com/embed?x=1')).toEqual({ kind: 'frame', src: 'https://www.figma.com/embed?x=1', label: 'figma.com' });
    expect(macroMedia('iframe', 'http://plain.test/')).toBeNull();
    expect(macroMedia('iframe', 'javascript:alert(1)')).toBeNull();
    expect(macroMedia('video', 'javascript:alert(1)//x.mp4')).toBeNull();
    expect(macroMedia('video', 'just some words')).toBeNull();
    expect(macroMedia('video', '')).toBeNull();
    expect(macroMedia('query', 'https://youtu.be/dQw4w9WgXcQ')).toBeNull();
  });
});

describe('tables', () => {
  it('reads CSV, with quotes around commas, under a header row', () => {
    const t = parseTable('Name, Owner, Hours\n"Launch, phase 1", Ada, 12\nDocs, "Grace ""G"" Hopper", 4.5', 'csv')!;
    expect(t.head).toEqual(['Name', 'Owner', 'Hours']);
    expect(t.rows).toEqual([['Launch, phase 1', 'Ada', '12'], ['Docs', 'Grace "G" Hopper', '4.5']]);
    expect(t.numeric).toEqual([false, false, true]);
  });

  it('reads tabs, and a table block as whichever it looks like', () => {
    expect(parseTable('a\tb\n1\t2', 'tsv')!.rows).toEqual([['1', '2']]);
    expect(parseTable('a\tb\n1\t2', 'table')!.head).toEqual(['a', 'b']);
    expect(parseTable('a,b\n1,2', 'table')!.rows).toEqual([['1', '2']]);
    const piped = parseTable('| Tier | Price |\n|---|--:|\n| Solo | $8 |\n| Team | $20 |', 'table')!;
    expect(piped).toMatchObject({ head: ['Tier', 'Price'], rows: [['Solo', '$8'], ['Team', '$20']], numeric: [false, true] });
    // a block's first row is its header even without a rule under it
    expect(parseTable('| a | b |\n| 1 | 2 |', 'table')!.head).toEqual(['a', 'b']);
  });

  it('pads short rows, and makes nothing of nothing', () => {
    expect(parseTable('a,b,c\n1', 'csv')!.rows).toEqual([['1', '', '']]);
    expect(parseTable('', 'csv')).toBeNull();
    expect(parseTable('   \n ', 'table')).toBeNull();
  });

  it('reads lines typed as rows of cells: a rule under the first row makes it the header', () => {
    expect(pipeTable(['| Tier | Price |', '| --- | --- |', '| Solo | 8 |'])).toMatchObject({ head: ['Tier', 'Price'], rows: [['Solo', '8']] });
    expect(pipeTable(['| a | b |', '| c | d |'])).toMatchObject({ head: null, rows: [['a', 'b'], ['c', 'd']] });
    expect(pipeTable(['| a \\| b | c |'])!.rows).toEqual([['a | b', 'c']]);
  });
});

describe('charts', () => {
  it('reads label: value rows as one series of bars', () => {
    const c = parseChart('Mon: 3\nTue: 7\nWed: 1,200\nThu: 45%');
    expect(c).toMatchObject({ kind: 'bar', labels: ['Mon', 'Tue', 'Wed', 'Thu'], error: null, live: null });
    expect(c.series).toEqual([{ name: null, values: [3, 7, 1200, 45] }]);
  });

  it('takes the kind from the first line, and a title', () => {
    const c = parseChart('line\ntitle: Visits\nJan: 10\nFeb: 12');
    expect(c).toMatchObject({ kind: 'line', title: 'Visits', labels: ['Jan', 'Feb'] });
    expect(parseChart('columns\nA: 1').kind).toBe('column');
  });

  it('reads CSV under a row of names as several series, four at most', () => {
    const c = parseChart('Month, Visits, Signups\nJan, 100, 8\nFeb, 140, 11');
    expect(c.labels).toEqual(['Jan', 'Feb']);
    expect(c.series).toEqual([{ name: 'Visits', values: [100, 140] }, { name: 'Signups', values: [8, 11] }]);
    expect(parseChart('x,a,b,c,d,e,f\n1,1,2,3,4,5,6').series.length).toBe(4);
    // without names, the columns are still series
    expect(parseChart('Jan, 1, 2\nFeb, 3, 4').series.map((s) => s.name)).toEqual([null, null]);
    expect(parseChart('Jan, 1, 2\nFeb, 3, 4').labels).toEqual(['Jan', 'Feb']);
  });

  it('draws a long run of several series as lines unless told otherwise', () => {
    const rows = ['M, A, B', ...Array.from({ length: 8 }, (_, i) => `w${i}, ${i}, ${i * 2}`)].join('\n');
    expect(parseChart(rows).kind).toBe('line');
    expect(parseChart('bar\n' + rows).kind).toBe('bar');
  });

  it('reads a live chart: a query, and what to count its pages by', () => {
    expect(parseChart('column\nquery: @Projects @page\nby: Status').live).toEqual({ query: '@Projects @page', by: 'Status', sum: null });
    expect(parseChart('query: @Tickets @page\nby: Owner\nsum: Hours').live).toEqual({ query: '@Tickets @page', by: 'Owner', sum: 'Hours' });
    // a row whose label is a setting's name is still a row
    expect(parseChart('by: 3\nsum: 4').series[0].values).toEqual([3, 4]);
  });

  it('says what is wrong instead of drawing nothing', () => {
    expect(parseChart('').error).toContain('label: value');
    expect(parseChart('just words').error).toBeTruthy();
    expect(parseChart('query:').error).toContain('query');
    expect(parseChart('a, x\nb, y').error).toBeTruthy();
  });

  it('reads numbers as people write them', () => {
    expect([readNumber('1,284'), readNumber('$4.2M'), readNumber('12%'), readNumber('−3.5'), readNumber('10k'), readNumber('2bn')]).toEqual([1284, 4200000, 12, -3.5, 10000, 2e9]);
    expect([readNumber('n/a'), readNumber(''), readNumber('12 apples')]).toEqual([null, null, null]);
  });

  it('prints values compactly, and steps an axis in round numbers', () => {
    expect([0, 7, 1284, 9999, 12900, 4200000, 1.5, 0.25, 2e9].map(compactNumber)).toEqual(['0', '7', '1,284', '9,999', '12.9K', '4.2M', '1.5', '0.25', '2B']);
    expect(niceTicks(31)).toEqual([0, 10, 20, 30, 40]);
    expect(niceTicks(1200)).toEqual([0, 500, 1000, 1500]);
    expect(niceTicks(0.8)).toEqual([0, 0.2, 0.4, 0.6, 0.8]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });
});

// ---------------- on slides ----------------

function mk() {
  const store = new Store();
  const members = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' as const }];
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  const c = ws.createCollection({ name: 'Talks' });
  const page = (title: string, md: string) => {
    const p = ws.createPage({ collectionId: c.id, title });
    ws.insertMarkdown(p.id, md);
    return p;
  };
  const deck = (p: { id: string }) => buildDeck(store, p.id, { query: (q) => ws.query(q, { limit: 50, vars: { currentpage: p.id } }), members });
  return { store, ws, c, page, deck };
}
const draw = (d: Deck) => deckSummary(d).slides.map((s) => `${s.layout}: ${s.title ?? '–'}${s.images ? ` [${s.images}]` : ''}${s.lines.length ? ' | ' + s.lines.join('; ') : ''}`);

describe('rich lines on slides', () => {
  it('stands a video beside the text like an image, and plays a lone one full-slide', () => {
    const { ws, page, deck } = mk();
    const p = page('Demo', '# Watch\n- the new flow\n- {{youtube https://youtu.be/dQw4w9WgXcQ}}\n# Clip');
    const clip = ws.store.blocksOfPage(p.id).find((b) => b.text === 'Clip')!;
    ws.createBlock({ pageId: p.id, parentId: clip.id }, { type: 'file', text: 'walkthrough.mp4', url: '/files/w/1/walkthrough.mp4' });
    const d = deck(p);
    expect(draw(d)).toEqual(['title: Demo', 'split: Watch [1] | the new flow', 'image: Clip [1]']);
    expect(d.slides[1].images[0].media).toMatchObject({ kind: 'youtube' });
    expect(d.slides[2].images[0].media).toEqual({ kind: 'video', src: '/files/w/1/walkthrough.mp4', label: 'walkthrough.mp4' });
  });

  it('keeps a sound in the line it’s on, and a file that isn’t media a file', () => {
    const { ws, page, deck } = mk();
    const p = page('Audio', '# Listen\n- the interview');
    const h = ws.store.blocksOfPage(p.id).find((b) => b.text === 'Listen')!;
    ws.createBlock({ pageId: p.id, parentId: h.id }, { type: 'file', text: 'interview.mp3', url: '/files/w/1/interview.mp3' });
    ws.createBlock({ pageId: p.id, parentId: h.id }, { type: 'file', text: 'brief.pdf', url: '/files/w/1/brief.pdf' });
    const d = deck(p);
    expect(d.slides[1].layout).toBe('bullets');
    expect(d.slides[1].lines.map((l) => l.media?.kind ?? l.type)).toEqual(['text', 'audio', 'file']);
  });

  it('frames a web page, and leaves a macro it can’t show to whoever draws it', () => {
    const { page, deck } = mk();
    const d = deck(page('Embeds', '- {{iframe https://www.figma.com/embed?x=1}}\n- ---\n- {{word-count}}\n- {{video not an address}}'));
    expect(d.slides[1]).toMatchObject({ layout: 'image' });
    expect(d.slides[1].images[0].media?.kind).toBe('frame');
    // drawn by a plugin (or shown as written): lines without bullets, never a big statement
    expect(d.slides[2].layout).toBe('bullets');
    expect(d.slides[2].lines.map((l) => [l.text, l.widget])).toEqual([['{{word-count}}', true], ['{{video not an address}}', true]]);
  });

  it('gathers lines typed as rows of cells into a table', () => {
    const { page, deck } = mk();
    const d = deck(page('Pricing', '# Tiers\n- | Tier | Price |\n- | --- | --- |\n- | Solo | $8 |\n- | Team | $20 |\n- after the table\n- | one row alone | is text |'));
    const lines = d.slides[1].lines;
    expect(lines.length).toBe(3);
    expect(lines[0].table).toMatchObject({ head: ['Tier', 'Price'], rows: [['Solo', '$8'], ['Team', '$20']], numeric: [false, true] });
    expect(lines[1].text).toBe('after the table');
    expect(lines[2].table).toBeUndefined();
    expect(draw(d)[1]).toContain('(table) Tier | Price · 2 rows');
  });

  it('shows what a live query finds: lines as lines', () => {
    const { page, deck } = mk();
    page('Work', '- [ ] ship the thing #launch\n- [x] write the post #launch\n- [ ] unrelated');
    const d = deck(page('Status', '# Launch tasks\n- {{query #launch @task}}\n# Nothing\n- {{query #nosuchtag}}'));
    expect(d.slides[1].lines.map((l) => `${l.type}:${l.status}:${l.text}`).sort()).toEqual(['task:done:write the post #launch', 'task:todo:ship the thing #launch']);
    expect(d.slides[2].lines).toMatchObject([{ quiet: true, text: 'Nothing matches this query' }]);
  });

  it('shows the pages a query finds as a table of what their collection shows about them', () => {
    const { ws, page, deck } = mk();
    const projects = ws.createCollection({ name: 'Projects', itemName: 'project' });
    const status = ws.addField(projects.id, { label: 'Status', type: 'choice', choices: [{ id: 'a', label: 'Active' }, { id: 'd', label: 'Done' }] });
    const owner = ws.addField(projects.id, { label: 'Owner', type: 'user' });
    const hours = ws.addField(projects.id, { label: 'Hours', type: 'number' });
    ws.createPage({ collectionId: projects.id, title: 'Website', props: { [status.id]: 'a', [owner.id]: 'u1', [hours.id]: 40 } });
    ws.createPage({ collectionId: projects.id, title: 'Docs', props: { [status.id]: 'd', [hours.id]: 12 } });
    const d = deck(page('Review', '# Projects\n- {{query @Projects @page @sort=title}}'));
    const t = d.slides[1].lines[0].table!;
    expect(t.head).toEqual(['Project', 'Status', 'Owner', 'Hours']);
    expect(t.rows).toEqual([['Docs', 'Done', '', '12'], ['Website', 'Active', 'Ada Lovelace', '40']]);
    expect(t.numeric).toEqual([false, false, false, true]);
    expect(t.note).toBeUndefined();
  });

  it('caps a long result and says how many more there are', () => {
    const { ws, page, deck } = mk();
    const c = ws.createCollection({ name: 'Tickets' });
    for (let i = 0; i < 14; i++) ws.createPage({ collectionId: c.id, title: `T${String(i).padStart(2, '0')}` });
    const d = deck(page('All', '- Tickets\n  - {{query @Tickets @page}}'));
    const t = d.slides[1].lines[0].table!;
    expect(t.rows.length).toBe(10);
    expect(t.note).toBe('and 4 more');
    // nothing is written in any property: the table is just the pages
    expect(t.head).toEqual(['Page']);
  });

  it('shows what an embed embeds, in place: a page’s lines, or one line and what’s under it', () => {
    const { ws, page, deck } = mk();
    const src = page('Principles', '- Be kind\n  - to users\n- Be quick');
    const kind = ws.store.blocksOfPage(src.id).find((b) => b.text === 'Be kind')!;
    const d = deck(page('Talk', `# Whole page\n- {{embed [[Principles]]}}\n# One line\n- {{embed ((${kind.id}))}}\n# Missing\n- {{embed [[No such page]]}}`));
    expect(draw(d).slice(1)).toEqual(['bullets: Whole page | Be kind; >to users; Be quick'.replace('>', '  '), 'bullets: One line | Be kind;   to users', 'bullets: Missing | What this embeds isn’t there']);
  });

  it('stops at a page that embeds itself', () => {
    const { page, deck } = mk();
    const d = deck(page('Loop', '- start\n- {{embed [[Loop]]}}'));
    expect(d.slides.length).toBeGreaterThan(0);
    expect(JSON.stringify(d).length).toBeLessThan(20000);
  });

  it('gives a chart and a table block room of their own when a slide is long', () => {
    const { page, deck } = mk();
    const bullets = Array.from({ length: 6 }, (_, i) => `- point ${i + 1}`).join('\n');
    const d = deck(page('Numbers', `# Results\n${bullets}\n- \`\`\`chart\n  Q1: 3\n  Q2: 5\n  \`\`\``));
    // six lines and a chart don't fit one slide: the chart, written as two rows, still counts for its drawn height
    expect(d.slides.length).toBe(3);
    expect(d.slides[2].lines.at(-1)).toMatchObject({ type: 'code', lang: 'chart' });
    expect(draw(d)[2]).toContain('(chart)');
  });

  it('tells an agent what kind of thing each rich line is', async () => {
    const { ws, page } = mk();
    const p = page('Deck', '# Data\n- ```csv\n  a,b\n  1,2\n  ```\n- {{youtube https://youtu.be/dQw4w9WgXcQ}}\n- {{query #none}}');
    const tool = TOOLS.find((t) => t.name === 'get_slides')!;
    const out = (await tool.run(ws, { page: p.id }, {} as never)) as { slides: { layout: string; lines: string[]; images?: number }[]; rules: string };
    expect(out.slides[1]).toMatchObject({ layout: 'split', images: 1 });
    expect(out.slides[1].lines).toEqual(['(table) a,b', 'Nothing matches this query']);
    expect(out.rules).toContain('chart');
  });
});
