import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import { TOOLS, toolAnnotations } from '../shared/tools';
import { renameTagInText, renameTagInQuery, removeTagAt, tagSpans, tagNameProblem, closeGap } from '../shared/tags';

function mk() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => []);
  return { store, ws };
}

describe('renameTagInText', () => {
  it('renames the tag where the parser finds it, and nothing that only looks like it', () => {
    expect(renameTagInText('Ship #web today', 'web', 'site')).toBe('Ship #site today');
    expect(renameTagInText('#web at the start, **#web in bold** and #web', 'web', 'site')).toBe('#site at the start, **#site in bold** and #site');
    // inline code, an address's fragment, a longer tag, an escaped #, a tag mid-word
    expect(renameTagInText('`#web` and example.com/#web and #website and \\#web and a#web', 'web', 'site')).toBeNull();
    expect(renameTagInText('see https://example.com/#web', 'web', 'site')).toBeNull();
    expect(renameTagInText('[docs](https://x.dev/#web) #web', 'web', 'site')).toBe('[docs](https://x.dev/#web) #site');
  });

  it('ignores case, as the index does, and writes the new name as given', () => {
    expect(renameTagInText('#Web and #WEB', 'web', 'Site')).toBe('#Site and #Site');
    expect(renameTagInText('#web', 'web', 'Web')).toBe('#Web');
    expect(renameTagInText('#Web', 'web', 'Web')).toBeNull();
  });

  it('moves nested tags with their parent, and leaves siblings alone', () => {
    expect(renameTagInText('#customer #customer/brightline #customers', 'customer', 'client')).toBe('#client #client/brightline #customers');
    expect(renameTagInText('#customer/brightline #customer/northwind', 'customer/brightline', 'client/bl')).toBe('#client/bl #customer/northwind');
  });

  it('keeps the bracketed form, and rewrites {{query}} macros', () => {
    expect(renameTagInText('#[[web]] next', 'web', 'site')).toBe('#[[site]] next');
    expect(renameTagInText('{{query #web @todo}} and #web', 'web', 'site')).toBe('{{query #site @todo}} and #site');
    expect(renameTagInText('{{embed [[Web]]}}', 'web', 'site')).toBeNull();
  });
});

describe('renameTagInQuery', () => {
  it('renames tag terms the way the query language reads them', () => {
    expect(renameTagInQuery('#web @todo', 'web', 'site')).toBe('#site @todo');
    expect(renameTagInQuery('(#web || #design) !#web', 'web', 'site')).toBe('(#site || #design) !#site');
    expect(renameTagInQuery('#customer/ #customer/x', 'customer', 'client')).toBe('#client/ #client/x');
    expect(renameTagInQuery('"#web" #website', 'web', 'site')).toBeNull();
  });
});

describe('removing a tag from a line', () => {
  it('takes the tag and the space it leaves', () => {
    const at = (text: string, i = 0) => removeTagAt(text, tagSpans(text)[i]);
    expect(at('Ship it #web today')).toBe('Ship it today');
    expect(at('#web Ship it')).toBe('Ship it');
    expect(at('Ship it #web')).toBe('Ship it');
    expect(at('Ship #web, then rest')).toBe('Ship, then rest');
    expect(at('#a #web #b', 1)).toBe('#a #b');
    expect(at('**#web** x')).toBe('**** x');
    expect(closeGap('a', 'b')).toEqual(['a', 'b']);
  });

  it('does nothing when the text has moved on', () => {
    expect(removeTagAt('Ship #site', { v: 'web', o: 5, n: 4 })).toBeNull();
  });
});

describe('tagNameProblem', () => {
  it('says what a tag may be called', () => {
    expect(tagNameProblem('follow-up')).toBeNull();
    expect(tagNameProblem('client/brightline')).toBeNull();
    expect(tagNameProblem('q3_2026')).toBeNull();
    expect(tagNameProblem('')).toMatch(/name/);
    expect(tagNameProblem('two words')).toMatch(/spaces/);
    expect(tagNameProblem('#web')).toMatch(/#/);
    expect(tagNameProblem('a//b')).toMatch(/letters/);
    expect(tagNameProblem('trailing/')).toMatch(/letters/);
    expect(tagNameProblem('-x')).toMatch(/letters/);
    expect(tagNameProblem('2026')).toMatch(/numbers/);
  });
});

describe('ws.renameTag', () => {
  function workspace() {
    const { store, ws } = mk();
    const c = ws.createCollection({ name: 'Projects', fields: [{ id: 'labels', label: 'Labels', type: 'tag' }], views: [{ id: 'v1', label: 'Web', type: 'table', query: '#web @todo' }] });
    const a = ws.createPage({ collectionId: c.id, title: 'Website launch', props: { labels: ['web', 'launch'] } });
    const b = ws.createPage({ collectionId: c.id, title: 'Other', props: { labels: ['website'] } });
    const l1 = ws.createBlock({ pageId: a.id }, { text: 'Ship #web' });
    const l2 = ws.createBlock({ pageId: a.id }, { text: 'Copy for #Web and `#web`' });
    const l3 = ws.createBlock({ pageId: b.id }, { text: 'Not this: example.com/#web #website' });
    const code = ws.createBlock({ pageId: b.id }, { text: 'const tag = "#web"', type: 'code' });
    const q = ws.createBlock({ pageId: b.id }, { text: '{{query #web}}' });
    return { store, ws, c, a, b, l1, l2, l3, code, q };
  }

  it('renames lines, query macros, view filters and tag values in one undo step', () => {
    const { store, ws, c, a, b, l1, l2, l3, code, q } = workspace();
    expect(ws.tagUsage('web')).toEqual({ lines: 3, properties: 1, pages: 2, nested: 0 });
    const n = ws.renameTag('web', 'site');
    expect(n).toEqual({ lines: 3, properties: 1, pages: 2 });
    expect(store.block(l1.id)!.text).toBe('Ship #site');
    expect(store.block(l2.id)!.text).toBe('Copy for #site and `#web`');
    expect(store.block(l3.id)!.text).toBe('Not this: example.com/#web #website');
    expect(store.block(code.id)!.text).toBe('const tag = "#web"');
    expect(store.block(q.id)!.text).toBe('{{query #site}}');
    expect(store.page(a.id)!.props!.labels).toEqual(['site', 'launch']);
    expect(store.page(b.id)!.props!.labels).toEqual(['website']);
    expect(store.collection(c.id)!.views[0].query).toBe('#site @todo');
    expect(store.allTags().map((t) => t.tag)).not.toContain('web');
    expect(store.linkingBlocks({ tag: 'site' }).length).toBe(2);

    ws.undo();
    expect(store.block(l1.id)!.text).toBe('Ship #web');
    expect(store.block(l2.id)!.text).toBe('Copy for #Web and `#web`');
    expect(store.block(q.id)!.text).toBe('{{query #web}}');
    expect(store.page(a.id)!.props!.labels).toEqual(['web', 'launch']);
    expect(store.collection(c.id)!.views[0].query).toBe('#web @todo');
    expect(ws.canUndo()).toBe(true); // only the set-up's steps are left
  });

  it('merges into a tag that exists, once per page', () => {
    const { store, ws, a, l1 } = workspace();
    ws.setProp(a.id, 'labels', ['web', 'website']);
    ws.renameTag('web', 'website');
    expect(store.block(l1.id)!.text).toBe('Ship #website');
    expect(store.page(a.id)!.props!.labels).toEqual(['website']);
    expect(store.allTags().find((t) => t.tag === 'website')!.count).toBe(3);
  });

  it('takes nested tags along, and a nested rename leaves its siblings', () => {
    const { store, ws } = mk();
    const p = ws.createPage({ collectionId: ws.createCollection({ name: 'Notes' }).id, title: 'Notes' });
    const l = ws.createBlock({ pageId: p.id }, { text: '#customer #customer/brightline #customer/northwind' });
    expect(ws.tagUsage('customer')).toMatchObject({ lines: 1, nested: 2 });
    ws.renameTag('customer/brightline', 'customer/bright');
    expect(store.block(l.id)!.text).toBe('#customer #customer/bright #customer/northwind');
    ws.renameTag('customer', 'client');
    expect(store.block(l.id)!.text).toBe('#client #client/bright #client/northwind');
    expect(store.allTags().map((t) => t.tag).sort()).toEqual(['client', 'client/bright', 'client/northwind']);
  });

  it('refuses a name a tag can\'t have, and writes nothing for the same name', () => {
    const { ws } = workspace();
    expect(() => ws.renameTag('web', 'two words')).toThrow(/spaces/);
    expect(ws.renameTag('web', 'web')).toEqual({ lines: 0, properties: 0, pages: 0 });
  });

  it('is refused for read-only members', () => {
    const { ws } = workspace();
    ws.readOnly = true;
    expect(() => ws.renameTag('web', 'site')).toThrow(/read-only/);
  });
});

describe('the rename_tag tool', () => {
  it('renames a tag for an agent, # or not', async () => {
    const { store, ws } = mk();
    const p = ws.createPage({ collectionId: ws.createCollection({ name: 'Notes' }).id, title: 'Notes' });
    const l = ws.createBlock({ pageId: p.id }, { text: 'Call back #followup' });
    const tool = TOOLS.find((t) => t.name === 'rename_tag')!;
    expect(toolAnnotations(tool)).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    const r = await tool.run(ws, { from: '#followup', to: 'follow-up' }, {} as never);
    expect(r).toEqual({ from: 'followup', to: 'follow-up', changed: { lines: 1, properties: 0, pages: 1 } });
    expect(store.block(l.id)!.text).toBe('Call back #follow-up');
  });
});

describe('the tag index', () => {
  it('leaves code blocks out: their text is code, not tags', () => {
    const { store, ws } = mk();
    const p = ws.createPage({ collectionId: ws.createCollection({ name: 'Notes' }).id, title: 'Notes' });
    const b = ws.createBlock({ pageId: p.id }, { text: '#web', type: 'code' });
    expect(store.linkingBlocks({ tag: 'web' })).toEqual([]);
    ws.updateBlock(b.id, { type: 'text' });
    expect(store.linkingBlocks({ tag: 'web' }).map((x) => x.id)).toEqual([b.id]);
  });
});

describe('a tag written as text', () => {
  it('is #name only when the parser reads all of it back as that tag', async () => {
    const { tagMarkdown, parseInline } = await import('../shared/inline');
    for (const name of ['project', 'area/home', 'v1-2', 'v1.2', '123', 'two words', 'a+b', 'naïve', 'x:y']) {
      const md = tagMarkdown(name);
      const back = parseInline(md);
      expect(back).toHaveLength(1);
      expect(back[0]).toMatchObject({ t: 'tag', v: name });
    }
    expect(tagMarkdown('project')).toBe('#project');
    expect(tagMarkdown('v1.2')).toBe('#[[v1.2]]');
    expect(tagMarkdown('123')).toBe('#[[123]]');
    expect(tagMarkdown('project', true)).toBe('#[[project]]');
  });
});
