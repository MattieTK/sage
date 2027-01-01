// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import type { LexicalEditor } from 'lexical';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import type { Block } from '../shared/types';
import { Workspace } from '../shared/workspace';
import { app } from '../src/client/app';
import { buildOptions } from '../src/ui/outliner/BlockEditor';

let pageId: string;
beforeEach(() => {
  app.store = new Store();
  app.ws = new Workspace(app.store, new HLC('test'), { id: 'a', name: 'Ada' }, () => {}, () => []);
  const c = app.ws.createCollection({ name: 'Projects' });
  pageId = app.ws.createPage({ collectionId: c.id, title: 'Studio planning' }).id;
});

const line = (text: string, type: Block['type'] = 'text') => app.ws.createBlock({ pageId }, { text, type });
const keys = (kind: 'tag' | 'at', q: string, b: Block) => buildOptions(kind, q, b, 'test', {} as LexicalEditor).map((o) => o.key);

describe('the # menu', () => {
  // The first row is the one Enter takes: "#planning" became "#[[Studio planning]]".
  it('offers the tag as typed before pages that only contain it', () => {
    const page = 'p' + pageId;
    const typing = line('#planning');
    expect(keys('tag', 'planning', typing)).toEqual(['newtag', page]);
    // a tag to complete, or the page's whole title, still comes first
    expect(keys('tag', 'studio planning', line('x'))[0]).toBe(page);
    line('#planning-notes');
    expect(keys('tag', 'planning', typing)).toEqual(['tplanning-notes', page, 'newtag']);
  });
});

describe('the @ menu', () => {
  // With nothing found, Enter took the only row there was, and the rest of the sentence with it.
  it('offers no page or command for the rest of a sentence', () => {
    expect(keys('at', 'site at noon', line('Meet @site at noon'))).toEqual([]);
    expect(keys('at', 'site at noon', line('Meet @site at noon', 'task'))).toEqual([]);
  });

  it('still finds pages, makes one from a single word, and schedules a task', () => {
    expect(keys('at', 'studio plan', line('x'))).toEqual(['p' + pageId]);
    expect(keys('at', 'invoices', line('x'))).toEqual(['newp']);
    expect(keys('at', 'schedule for', line('x', 'task'))).toEqual(['sched']);
  });
});
