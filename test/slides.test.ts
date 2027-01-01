import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { buildDeck, deckOptions, deckSettingId, deckSummary, slideOfBlock, type Deck, type DeckOptions } from '../shared/slides';
import { TOOLS } from '../shared/tools';

function mk(md: string, opts: { title?: string; docMode?: boolean } = {}) {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => [{ id: 'u1', name: 'Ada', handle: 'ada', role: 'owner' }]);
  const c = ws.createCollection({ name: 'Talks' });
  const p = ws.createPage({ collectionId: c.id, title: opts.title ?? 'Launch plan' });
  if (opts.docMode) ws.updatePage(p.id, { docMode: true });
  ws.insertMarkdown(p.id, md);
  return { store, ws, p, c };
}

/** a deck as text: one entry per slide, `layout: title | line; line` */
const draw = (d: Deck) =>
  deckSummary(d).slides.map((s) => `${s.layout}: ${s.title ?? '–'}${s.part ? ` (${s.part})` : ''}${s.lines.length ? ' | ' + s.lines.map((l) => l.replace(/^ +/, (m) => '>'.repeat(m.length / 2))).join('; ') : ''}`);

const deck = (md: string, options: Partial<DeckOptions> = {}, o: { title?: string; docMode?: boolean } = {}) => {
  const { store, p } = mk(md, o);
  return buildDeck(store, p.id, { options });
};

describe('a page as slides', () => {
  it('starts with the page title, under the collection it is in', () => {
    const d = deck('- one\n  - a');
    expect(d.slides[0]).toMatchObject({ id: 'title', layout: 'title', title: 'Launch plan', kicker: 'Talks', blockId: null });
    expect(d.title).toBe('Launch plan');
  });

  it('makes a slide of each heading, with what is nested under it', () => {
    expect(draw(deck('# Goals\n- ship\n- learn\n# Risks\n- time'))).toEqual(['title: Launch plan', 'bullets: Goals | ship; learn', 'bullets: Risks | time']);
  });

  it('gives a heading the lines that follow it as siblings, the way a line typed after a heading sits', () => {
    const { store, ws, p } = mk('');
    ws.createBlock({ pageId: p.id }, { text: 'Goals', type: 'heading', level: 1 });
    ws.createBlock({ pageId: p.id }, { text: 'ship' });
    ws.createBlock({ pageId: p.id }, { text: 'learn' });
    ws.createBlock({ pageId: p.id }, { text: 'Risks', type: 'heading', level: 1 });
    ws.createBlock({ pageId: p.id }, { text: 'time' });
    expect(store.childrenOf(p.id, null).length).toBe(5);
    expect(draw(buildDeck(store, p.id))).toEqual(['title: Launch plan', 'bullets: Goals | ship; learn', 'bullets: Risks | time']);
  });

  it('makes a section slide of a heading with only sub-headings, each of which is a slide under it', () => {
    const d = deck('# Part one\n## Why\n- because\n## How\n- like this');
    expect(draw(d)).toEqual(['title: Launch plan', 'section: Part one', 'bullets: Why | because', 'bullets: How | like this']);
    expect(d.slides[2].kicker).toBe('Part one');
    expect(d.slides[1].level).toBe(1);
    expect(d.slides[2].level).toBe(2);
  });

  it('makes a slide of each top-level line that has lines under it, when there are no headings', () => {
    expect(draw(deck('- Problem\n  - slow\n  - costly\n- Fix\n  - cache\n    - at the edge'))).toEqual(['title: Launch plan', 'bullets: Problem | slow; costly', 'bullets: Fix | cache; >at the edge']);
  });

  it('gathers top-level lines with nothing under them onto one slide', () => {
    expect(draw(deck('- milk\n- eggs\n- flour'))).toEqual(['title: Launch plan', 'bullets: – | milk; eggs; flour']);
  });

  it('sets one line alone as a statement', () => {
    expect(draw(deck('- We are late.\n- Why\n  - scope\n- Now what?'))).toEqual(['title: Launch plan', 'statement: We are late.', 'bullets: Why | scope', 'statement: Now what?']);
  });

  it('ends a slide at a divider', () => {
    expect(draw(deck('- a\n- b\n- ---\n- c\n- d'))).toEqual(['title: Launch plan', 'bullets: – | a; b', 'bullets: – | c; d']);
    // under a heading too: what follows the divider is no longer the heading's
    expect(draw(deck('# H\n- a\n- ---\n- b'))).toEqual(['title: Launch plan', 'bullets: H | a', 'statement: b']);
  });

  it('keeps a folded line’s children off the slide', () => {
    const { store, ws, p } = mk('# H\n- shown\n  - under it\n- folded\n  - kept back');
    const folded = store.blocksOfPage(p.id).find((b) => b.text === 'folded')!;
    ws.updateBlock(folded.id, { collapsed: true });
    expect(draw(buildDeck(store, p.id))).toEqual(['title: Launch plan', 'bullets: H | shown; >under it; folded']);
  });

  it('shows three levels and counts what is deeper', () => {
    const d = deck('# H\n- 1\n  - 2\n    - 3\n      - 4\n        - 5');
    expect(draw(d)[1]).toBe('bullets: H | 1; >2; >>3');
    expect(d.slides[1].hidden).toBe(2);
    expect(draw(deck('# H\n- 1\n  - 2\n    - 3', { depth: 1 }))[1]).toBe('bullets: H | 1');
  });

  it('leaves empty lines out', () => {
    const { store, ws, p } = mk('# H\n- a');
    ws.createBlock({ pageId: p.id }, { text: '' });
    ws.createBlock({ pageId: p.id }, { text: '   ' });
    expect(draw(buildDeck(store, p.id))).toEqual(['title: Launch plan', 'bullets: H | a']);
  });

  it('does not say the title twice when the page opens with it as a heading', () => {
    // with a body, that heading's slide is the first one
    expect(draw(deck('# Launch plan\n- intro\n# Next\n- x'))).toEqual(['bullets: Launch plan | intro', 'bullets: Next | x']);
    // alone, the title slide stands for it
    expect(draw(deck('# launch plan\n# Next\n- x'))).toEqual(['title: Launch plan', 'bullets: Next | x']);
  });

  it('can leave the title slide out', () => {
    expect(draw(deck('- a\n  - b', { titleSlide: false }))).toEqual(['bullets: a | b']);
    expect(deck('', { titleSlide: false }).slides).toEqual([]);
  });

  it('presents an empty page as its title', () => {
    expect(draw(deck(''))).toEqual(['title: Launch plan']);
  });
});

describe('speaker notes and skipped lines', () => {
  it('takes a note written under one of the slide’s lines, however deep, and keeps it off the slide', () => {
    const d = deck('# Goals\n- ship\n  - Note: say thanks\n  - quietly\n    - Notes: and mean it\n- learn');
    expect(draw(d)[1]).toBe('bullets: Goals | ship; >quietly; learn');
    expect(d.slides[1].notes.map((n) => n.text)).toEqual(['say thanks', 'and mean it']);
    const line = deck('- Pricing\n  - tiers\n    - Note: anchor high');
    expect(draw(line)[1]).toBe('bullets: Pricing | tiers');
    expect(line.slides[1].notes.map((n) => n.text)).toEqual(['anchor high']);
  });

  it('leaves code alone: what looks like a marker inside a code block is code', () => {
    const d = deck('# Styles\n- ```css\n  #notes { color: red }\n  ```\n- ```yaml\n  notes: release 4\n  ```\n- ```py\n  x = 1  #skip on windows\n  ```');
    expect(d.slides[1].lines.map((l) => l.text)).toEqual(['#notes { color: red }', 'notes: release 4', 'x = 1  #skip on windows']);
    expect(d.slides[1].notes).toEqual([]);
  });

  it('keeps notes written before a heading that repeats the page’s title', () => {
    const d = deck('- Note: welcome everyone\n# Launch plan\n- a\n- b');
    expect(draw(d)).toEqual(['bullets: Launch plan | a; b']);
    expect(d.slides[0].notes.map((n) => n.text)).toEqual(['welcome everyone']);
  });

  it('goes on counting a numbered list past a note in the middle of it', () => {
    const d = deck('# Steps\n1. a\n2. b\n- Note: pause here\n3. c');
    expect(d.slides[1].lines.map((l) => l.number)).toEqual([1, 2, 3]);
  });

  it('takes a line starting Note: and everything under it as the slide’s notes', () => {
    const d = deck('# Goals\n- ship\n- Note: say why this matters\n  - mention the pilot\n# Risks\n- time\n- Notes: keep it short');
    expect(draw(d)).toEqual(['title: Launch plan', 'bullets: Goals | ship', 'bullets: Risks | time']);
    expect(d.slides[1].notes).toEqual([
      { text: 'say why this matters', depth: 0 },
      { text: 'mention the pilot', depth: 1 },
    ]);
    expect(d.slides[2].notes).toEqual([{ text: 'keep it short', depth: 0 }]);
  });

  it('takes a line tagged #notes the same way, and drops the tag', () => {
    const d = deck('- Pricing\n  - three tiers\n  - anchor on the middle one #notes');
    expect(draw(d)).toEqual(['title: Launch plan', 'bullets: Pricing | three tiers']);
    expect(d.slides[1].notes).toEqual([{ text: 'anchor on the middle one', depth: 0 }]);
  });

  it('puts notes written before any slide on the first one', () => {
    const d = deck('- Note: welcome everyone\n# First\n- a');
    expect(d.slides[0].notes).toEqual([{ text: 'welcome everyone', depth: 0 }]);
    const noTitle = deck('- Note: hello\n- A\n  - b', { titleSlide: false });
    expect(noTitle.slides[0].notes).toEqual([{ text: 'hello', depth: 0 }]);
  });

  it('reads a folded note in full', () => {
    const { store, ws, p } = mk('# H\n- a\n- Note: the outline\n  - point one\n  - point two');
    const note = store.blocksOfPage(p.id).find((b) => b.text.startsWith('Note:'))!;
    ws.updateBlock(note.id, { collapsed: true });
    expect(buildDeck(store, p.id).slides[1].notes.map((n) => n.text)).toEqual(['the outline', 'point one', 'point two']);
  });

  it('leaves out a line tagged #skip with everything under it, and a whole slide when its heading is', () => {
    expect(draw(deck('# Keep\n- a\n- internal detail #skip\n  - never shown\n- b\n# Appendix #skip\n- raw numbers\n# End\n- thanks'))).toEqual(['title: Launch plan', 'bullets: Keep | a; b', 'bullets: End | thanks']);
  });

  it('only reads real tags: #skip in code or as part of a longer tag is text', () => {
    expect(draw(deck('# H\n- run `git rebase #skip`\n- see #skipped\n- gone #Skip'))).toEqual(['title: Launch plan', 'bullets: H | run git rebase #skip; see #skipped']);
  });

  it('can leave finished tasks out', () => {
    const md = '# Todo\n- [ ] write\n- [x] outline\n  - done detail\n- [c] dropped\n- [>] review';
    expect(draw(deck(md))[1]).toBe('bullets: Todo | [ ] write; [x] outline; >done detail; [ ] dropped; [ ] review');
    expect(draw(deck(md, { hideDone: true }))[1]).toBe('bullets: Todo | [ ] write; [ ] review');
  });
});

describe('layouts follow what is on the slide', () => {
  it('sets a figure with a line under it as a fact', () => {
    expect(deck('- 42%\n  - of trials convert').slides[1]).toMatchObject({ layout: 'fact', title: '42%' });
    expect(deck('- $1.2M\n  - ARR\n  - up from 0.8').slides[1].layout).toBe('fact');
    expect(deck('- 2026 plans\n  - a').slides[1].layout).toBe('bullets');
    expect(deck('- 3×\n  - a\n  - b\n  - c').slides[1].layout).toBe('bullets');
  });

  it('sets a lone quote as a quote, with what is under it as its source', () => {
    const d = deck('- > Make it work, then make it fast.\n  - Kent Beck');
    expect(d.slides[1]).toMatchObject({ layout: 'quote', title: null });
    expect(d.slides[1].lines[0]).toMatchObject({ type: 'quote', text: 'Make it work, then make it fast.' });
    expect(d.slides[1].lines[0].children[0].text).toBe('Kent Beck');
  });

  it('puts one image beside the text, shows a lone image whole and several as a grid', () => {
    const split = deck('# Design\n- calm\n- ![mock](https://x.test/a.png)');
    expect(split.slides[1]).toMatchObject({ layout: 'split' });
    expect(split.slides[1].images.map((i) => i.url)).toEqual(['https://x.test/a.png']);
    expect(split.slides[1].lines.map((l) => l.text)).toEqual(['calm']);
    expect(deck('- ![one](https://x.test/a.png)').slides[1]).toMatchObject({ layout: 'image', title: null });
    expect(deck('- ![one](https://x.test/a.png)\n- ![two](https://x.test/b.png)').slides[1].layout).toBe('gallery');
    // under a title and nothing else, the images are still the slide
    expect(deck('- Variants\n  - ![one](https://x.test/a.png)\n  - ![two](https://x.test/b.png)').slides[1]).toMatchObject({ layout: 'gallery', title: 'Variants' });
    expect(deck('# Mockup\n- ![one](https://x.test/a.png)').slides[1]).toMatchObject({ layout: 'image', title: 'Mockup' });
  });

  it('starts a new slide for text after a loose image, so an image closes what it illustrates', () => {
    expect(draw(deck('- before\n- ![a](https://x.test/a.png)\n- after\n- more')).slice(1)).toEqual(['split: – | before', 'bullets: – | after; more']);
  });

  it('gives code its own layout', () => {
    const d = deck('# Example\n- call it like this\n- ```js\n  f(1)\n  f(2)\n  ```');
    expect(d.slides[1].layout).toBe('code');
    expect(d.slides[1].lines[1]).toMatchObject({ type: 'code', lang: 'js', text: 'f(1)\nf(2)' });
  });

  it('keeps a long paragraph a paragraph, not a statement', () => {
    const long = 'word '.repeat(80).trim();
    expect(deck(`- ${long}`).slides[1].layout).toBe('bullets');
    expect(deck('- short and sharp').slides[1].layout).toBe('statement');
  });

  it('knows a page is a document, so its lines read as paragraphs', () => {
    expect(deck('first\n\nsecond', {}, { docMode: true }).doc).toBe(true);
    expect(deck('- a').doc).toBe(false);
  });
});

describe('long slides are continued', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `- point ${i + 1}`).join('\n');

  it('gives one very long line a slide to itself, and shares the rest out as usual', () => {
    const d = deck('# Why\n- ' + 'word '.repeat(204).trim() + '\n- one\n- two\n- three');
    expect(d.slides.slice(1).map((s) => s.lines.length)).toEqual([1, 3]);
    const more = deck('# Why\n- ' + 'word '.repeat(400).trim() + '\n' + many(6));
    expect(more.slides.slice(1).map((s) => s.lines.length)).toEqual([1, 6]);
  });

  it('splits between top-level lines, evenly, and says which part each is', () => {
    const d = deck('# Everything\n' + many(24));
    const parts = d.slides.slice(1);
    expect(parts.length).toBe(3);
    expect(parts.map((s) => s.part)).toEqual([[1, 3], [2, 3], [3, 3]]);
    expect(parts.map((s) => s.lines.length)).toEqual([8, 8, 8]);
    expect(parts.map((s) => s.title)).toEqual(['Everything', 'Everything', 'Everything']);
    expect(new Set(parts.map((s) => s.id)).size).toBe(3);
    expect(parts[0].id).toBe(parts[0].blockId);
    expect(parts.every((s) => s.blockId === parts[0].blockId)).toBe(true);
  });

  it('leaves a slide alone when it is only a little over', () => {
    expect(deck('# Ok\n' + many(11)).slides.length).toBe(2);
  });

  it('keeps a line with the lines under it', () => {
    const md = '# Tree\n' + Array.from({ length: 6 }, (_, i) => `- group ${i + 1}\n  - a\n  - b\n  - c`).join('\n');
    const parts = deck(md).slides.slice(1);
    expect(parts.length).toBeGreaterThan(1);
    for (const s of parts) for (const l of s.lines) expect(l.children.length).toBe(3);
    expect(parts.flatMap((s) => s.lines.map((l) => l.text))).toEqual(['group 1', 'group 2', 'group 3', 'group 4', 'group 5', 'group 6']);
  });

  it('keeps a numbered list counting across the parts', () => {
    const md = '# Steps\n' + Array.from({ length: 20 }, (_, i) => `1. step ${i + 1}`).join('\n');
    const parts = deck(md).slides.slice(1);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.flatMap((s) => s.lines.map((l) => l.number))).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  });

  it('puts the image on the first part and the notes on the last', () => {
    const d = deck('# Long\n- ![a](https://x.test/a.png)\n' + many(30) + '\n- Note: wrap up');
    const parts = d.slides.slice(1);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.map((s) => s.images.length)).toEqual([1, ...parts.slice(1).map(() => 0)]);
    expect(parts.map((s) => s.notes.length)).toEqual([...parts.slice(1).map(() => 0), 1]);
    expect(parts[0].layout).toBe('split');
    expect(parts[1].layout).toBe('bullets');
  });

  it('never loses or repeats a line, whatever the lengths', () => {
    for (const n of [2, 5, 13, 14, 15, 29, 60]) {
      const md = '# Mixed\n' + Array.from({ length: n }, (_, i) => `- ${'x'.repeat(10 + ((i * 37) % 200))} ${i}`).join('\n');
      const parts = deck(md).slides.slice(1);
      expect(parts.every((s) => s.lines.length > 0)).toBe(true);
      expect(parts.flatMap((s) => s.lines.map((l) => l.text.split(' ')[1]))).toEqual(Array.from({ length: n }, (_, i) => String(i)));
    }
  });
});

describe('revealing lines one at a time', () => {
  it('gives each top-level line a step, and brings its children with it', () => {
    const d = deck('# H\n- a\n  - a1\n- b\n- c', { steps: true });
    expect(d.slides[1].steps).toBe(3);
    expect(d.slides[1].lines.map((l) => l.step)).toEqual([1, 2, 3]);
    expect(d.slides[1].lines[0].children[0].step).toBe(0);
  });

  it('has no steps on a slide with one line, a statement or a section', () => {
    const d = deck('# One\n- only\n# Section\n- ---\n- big idea', { steps: true, titleSlide: false });
    expect(d.slides.map((s) => s.layout)).toEqual(['bullets', 'section', 'statement']);
    expect(d.slides.map((s) => s.steps)).toEqual([0, 0, 0]);
  });

  it('is off unless asked for', () => {
    expect(deck('# H\n- a\n- b').slides[1].steps).toBe(0);
  });
});

describe('presenting one line', () => {
  it('presents a zoomed line and what is under it, titled by the line, under the page', () => {
    const { store, p } = mk('- Intro\n  - hello\n- Deep dive\n  - Part A\n    - a1\n    - a2\n  - Part B\n    - b1');
    const root = store.blocksOfPage(p.id).find((b) => b.text === 'Deep dive')!;
    const d = buildDeck(store, p.id, { rootId: root.id });
    expect(draw(d)).toEqual(['title: Deep dive', 'bullets: Part A | a1; a2', 'bullets: Part B | b1']);
    expect(d.slides[0]).toMatchObject({ kicker: 'Launch plan', blockId: root.id });
    expect(d.rootId).toBe(root.id);
  });

  it('ignores a line from another page', () => {
    const a = mk('- A\n  - a');
    const other = a.ws.createPage({ collectionId: a.c.id, title: 'Other' });
    a.ws.insertMarkdown(other.id, '- elsewhere');
    const stray = a.store.blocksOfPage(other.id)[0];
    expect(buildDeck(a.store, a.p.id, { rootId: stray.id }).rootId).toBeNull();
  });
});

describe('finding a line’s slide', () => {
  it('finds the slide a line titles, is on, or sits under', () => {
    const { store, p } = mk('# One\n- a\n  - a1\n    - a2\n      - too deep\n# Two\n- b\n- Note: n');
    const d = buildDeck(store, p.id);
    const id = (t: string) => store.blocksOfPage(p.id).find((b) => b.text === t)!.id;
    expect(slideOfBlock(d, store, id('One'))).toBe(1);
    expect(slideOfBlock(d, store, id('a1'))).toBe(1);
    expect(slideOfBlock(d, store, id('b'))).toBe(2);
    // not on any slide: the nearest line before it that is
    expect(slideOfBlock(d, store, id('too deep'))).toBe(1);
    expect(slideOfBlock(d, store, id('Note: n'))).toBe(2);
    expect(slideOfBlock(d, store, 'nope')).toBe(-1);
  });

  it('sends a skipped line, and what is under it, to the slide before it', () => {
    const { store, p } = mk('# A\n- x\n# B\n- y\n- hidden #skip\n  - its child\n# C\n- z');
    const d = buildDeck(store, p.id);
    const id = (t: string) => store.blocksOfPage(p.id).find((b) => b.text === t)!.id;
    expect(slideOfBlock(d, store, id('hidden #skip'))).toBe(2);
    expect(slideOfBlock(d, store, id('its child'))).toBe(2);
    expect(slideOfBlock(d, store, id('z'))).toBe(3);
  });
});

describe('deck options', () => {
  it('are saved per page as a workspace setting, over the defaults', () => {
    const { store, ws, p } = mk('# H\n- a\n- b');
    expect(deckOptions(store, p.id)).toEqual({ steps: false, hideDone: false, depth: 3, titleSlide: true, theme: 'auto' });
    ws.setSetting(deckSettingId(p.id), { steps: true, theme: 'ink' });
    expect(deckOptions(store, p.id)).toMatchObject({ steps: true, theme: 'ink', depth: 3 });
    expect(buildDeck(store, p.id).slides[1].steps).toBe(2);
    expect(buildDeck(store, p.id, { options: { steps: false } }).slides[1].steps).toBe(0);
  });

  it('survive a setting that isn’t what they should be', () => {
    const { store, ws, p } = mk('- a');
    ws.setSetting(deckSettingId(p.id), { depth: 'lots', theme: 7, steps: 'yes' });
    expect(deckOptions(store, p.id)).toEqual({ steps: false, hideDone: false, depth: 3, titleSlide: true, theme: 'auto' });
    ws.setSetting(deckSettingId(p.id), 'nonsense');
    expect(deckOptions(store, p.id).depth).toBe(3);
    ws.setSetting(deckSettingId(p.id), { depth: 99 });
    expect(deckOptions(store, p.id).depth).toBe(6);
  });
});

describe('get_slides, for agents', () => {
  const tool = TOOLS.find((t) => t.name === 'get_slides')!;

  it('says what is on each slide of a page, by title or id', async () => {
    const { ws, p } = mk('# Goals\n- ship **now**\n- [x] learn\n- Note: open with the pilot\n# Risks\n- time');
    const out = (await tool.run(ws, { page: 'Launch plan' }, {} as never)) as { count: number; slides: { n: number; layout: string; title: string | null; lines: string[]; notes?: string[]; block: string | null }[]; rules: string };
    expect(out.count).toBe(3);
    expect(out.slides[1]).toMatchObject({ n: 2, layout: 'bullets', title: 'Goals', lines: ['ship now', '[x] learn'], notes: ['open with the pilot'] });
    expect(out.slides[1].block).toBeTruthy();
    expect(out.rules).toContain('heading');
    expect(tool.readOnly).toBe(true);
    await expect(async () => tool.run(ws, { page: 'No such page' }, {} as never)).rejects.toThrow();
    expect(((await tool.run(ws, { page: p.id }, {} as never)) as { count: number }).count).toBe(3);
  });
});
