import { describe, it, expect } from 'vitest';
import { Store } from '../shared/store';
import { HLC } from '../shared/hlc';
import { Workspace } from '../shared/workspace';
import type { Member } from '../shared/types';
import { pageParts } from '../shared/pagesearch';
import { excerpt, matchesAll, textTerms, unseenMatches } from '../shared/collectionSearch';

const members: Member[] = [{ id: 'u1', name: 'Ada Lovelace', handle: 'ada', role: 'owner' }];

function setup() {
  const store = new Store();
  const ws = new Workspace(store, new HLC('n1'), { id: 'u1', name: 'Ada' }, () => {}, () => members);
  const people = ws.createCollection({ name: 'People' });
  const marcus = ws.createPage({ collectionId: people.id, title: 'Marcus Chen' });
  const c = ws.createCollection({ name: 'Tickets' });
  const status = ws.addField(c.id, { label: 'Status', type: 'choice', choices: [{ id: 'rev', label: 'In review', color: 'blue' }] } as never);
  const assignee = ws.addField(c.id, { label: 'Assignee', type: 'record' });
  const customer = ws.addField(c.id, { label: 'Customer', type: 'text' });
  const labels = ws.addField(c.id, { label: 'Labels', type: 'tag', many: true });
  const owner = ws.addField(c.id, { label: 'Owner', type: 'user' });
  const done = ws.addField(c.id, { label: 'Escalated', type: 'checkbox' });
  const t = ws.createPage({ collectionId: c.id, title: 'TK-1 Changelog returns a 500' });
  ws.setProp(t.id, status.id, 'rev');
  ws.setProp(t.id, assignee.id, marcus.id);
  ws.setProp(t.id, customer.id, 'Halcyon Health');
  ws.setProp(t.id, labels.id, ['security', 'oncall']);
  ws.setProp(t.id, owner.id, 'u1');
  ws.setProp(t.id, done.id, true);
  ws.createBlock({ pageId: t.id }, { text: 'Reported by [[Farid]]: the changelog double-charges on retry.' });
  ws.createBlock({ pageId: t.id }, { text: 'Interview users about it' });
  // the page as it is now, with its properties
  return { store, ws, c, t: store.page(t.id)!, marcus, fields: { status, assignee, customer, labels, owner } };
}

describe('collection search', () => {
  it('splits words and "quoted phrases", typographic quotes and an unfinished phrase too', () => {
    expect(textTerms('Halcyon  P0')).toEqual(['halcyon', 'p0']);
    expect(textTerms('"double charges" retry')).toEqual(['double charges', 'retry']);
    expect(textTerms('“In review”')).toEqual(['in review']);
    expect(textTerms('"on ret')).toEqual(['on ret']);
    expect(textTerms('café')).toEqual(['cafe']);
    expect(textTerms('  ')).toEqual([]);
  });

  it('matches the title, values as displayed and the page’s lines, every word somewhere, in any order', () => {
    const { store, t } = setup();
    const parts = pageParts(store, members)(t);
    const m = (q: string) => matchesAll(parts, textTerms(q));
    expect(m('halcyon')).toBe(true); // text
    expect(m('marcus')).toBe(true); // linked page's title
    expect(m('review')).toBe(true); // choice label, not its id
    expect(m('rev')).toBe(true);
    expect(m('#security')).toBe(true); // tag
    expect(m('ada')).toBe(true); // person's name
    expect(m('interview')).toBe(true); // a line
    expect(m('500 halcyon interview')).toBe(true);
    expect(m('halcyon zebra')).toBe(false);
    expect(m('"double-charges on retry"')).toBe(true);
    expect(m('"retry double-charges"')).toBe(false);
    // a phrase doesn't run across two values
    expect(m('"health in review"')).toBe(false);
    // a checkbox reads as nothing
    expect(m('true')).toBe(false);
  });

  it('builds a page’s parts once and rebuilds them when the store changes', () => {
    const { store, ws, t, marcus } = setup();
    const a = pageParts(store, members)(t);
    expect(pageParts(store, members)(t)).toBe(a);
    // renaming a linked page changes what the ticket says
    ws.updatePage(marcus.id, { title: 'Marcus Okafor' });
    const b = pageParts(store, members)(store.page(t.id)!);
    expect(b).not.toBe(a);
    expect(matchesAll(b, ['okafor'])).toBe(true);
  });

  it('explains a match that isn’t on show, and stays quiet when it is', () => {
    const { store, t, fields } = setup();
    const parts = pageParts(store, members)(t);
    const why = (q: string, shown: { fields: typeof fields.status[]; lines: number }) => unseenMatches(parts, textTerms(q), shown).map((p) => excerpt(p, textTerms(q)));
    expect(why('halcyon', { fields: [], lines: 0 })).toEqual(['Customer: Halcyon Health']);
    expect(why('halcyon', { fields: [fields.customer], lines: 0 })).toEqual([]);
    expect(why('changelog', { fields: [], lines: 0 })).toEqual([]); // the title says it
    expect(why('interview', { fields: [], lines: 0 })).toEqual(['Interview users about it']);
    expect(why('interview', { fields: [], lines: 3 })).toEqual([]); // in the preview
    expect(why('halcyon interview', { fields: [], lines: 0 })).toEqual(['Customer: Halcyon Health', 'Interview users about it']);
  });

  it('starts a long line’s excerpt near its match, at a word', () => {
    const part = { kind: 'line' as const, index: 0, text: 'One two three four five six seven eight nine ten eleven twelve: the needle is here', norm: '' };
    part.norm = part.text.toLowerCase();
    const e = excerpt(part, ['needle']);
    expect(e.startsWith('…')).toBe(true);
    expect(e).toContain('the needle is here');
    expect(e.length).toBeLessThan(part.text.length);
  });
});
