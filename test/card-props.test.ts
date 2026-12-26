import { describe, it, expect } from 'vitest';
import type { Field, FieldType } from '../shared/types';
import { cardMenuFields, cardPropClick, isEmpty, menuValue } from '../src/ui/views/cardPropRules';

const field = (id: string, type: FieldType, more: Partial<Field> = {}): Field => ({ id, label: id, type, ...more });
const all: Field[] = (['text', 'number', 'choice', 'datetime', 'user', 'record', 'tag', 'url', 'file', 'image', 'checkbox', 'formula'] as FieldType[]).map((t) => field(t, t));

describe('what a click on a card property does', () => {
  it('opens the editor for values that are picked or typed', () => {
    for (const t of ['text', 'number', 'choice', 'datetime', 'user', 'tag', 'image'] as FieldType[]) expect(cardPropClick(field(t, t), all), t).toBe('edit');
  });
  it('flips a checkbox', () => {
    expect(cardPropClick(field('checkbox', 'checkbox'), all)).toBe('toggle');
  });
  it('leaves links as links: linked pages, URLs and files', () => {
    for (const t of ['record', 'url', 'file'] as FieldType[]) expect(cardPropClick(field(t, t), all), t).toBe('link');
  });
  it('does nothing for a formula', () => {
    expect(cardPropClick(field('formula', 'formula'), all)).toBeNull();
  });
  it('does nothing for a property the page’s own collection lacks (a dynamic collection)', () => {
    expect(cardPropClick(field('status', 'choice'), [field('stage', 'choice')])).toBeNull();
    expect(cardPropClick(field('status', 'choice'), [])).toBeNull();
  });
  it('does nothing when the page’s collection is gone, or for a read-only member (no fields passed)', () => {
    expect(cardPropClick(field('status', 'choice'), undefined)).toBeNull();
    expect(cardPropClick(field('done', 'checkbox'), undefined)).toBeNull();
  });
  it('goes by the property’s id, whatever the page’s collection calls it', () => {
    expect(cardPropClick(field('status', 'choice', { label: 'Status' }), [field('status', 'choice', { label: 'Stage' })])).toBe('edit');
  });
});

describe('the properties a card’s “…” menu lists', () => {
  it('lists everything that can be set, links included, in the order given', () => {
    expect(cardMenuFields(all, all).map((f) => f.id)).toEqual(['text', 'number', 'choice', 'datetime', 'user', 'record', 'tag', 'url', 'file', 'image', 'checkbox']);
  });
  it('lists a property once when the view shows the one it is grouped by', () => {
    const status = field('status', 'choice');
    const due = field('due', 'datetime');
    expect(cardMenuFields([status, status, due], [status, due]).map((f) => f.id)).toEqual(['status', 'due']);
  });
  it('leaves out what the page’s own collection lacks', () => {
    expect(cardMenuFields([field('status', 'choice'), field('due', 'datetime')], [field('due', 'datetime')]).map((f) => f.id)).toEqual(['due']);
    expect(cardMenuFields(all, undefined)).toEqual([]);
  });
});

describe('an empty value', () => {
  it('is nothing, an empty string or an empty list', () => {
    for (const v of [undefined, null, '', []]) expect(isEmpty(v)).toBe(true);
  });
  it('is not zero, false or a list with something in it', () => {
    for (const v of [0, false, 'a', ['a'], [0]]) expect(isEmpty(v)).toBe(false);
  });
});

describe('a value in a menu row', () => {
  it('joins several values with commas, and tags with spaces', () => {
    expect(menuValue(field('people', 'record'), ['Marcus Chen', 'Priya Raman'])).toBe('Marcus Chen, Priya Raman');
    expect(menuValue(field('labels', 'tag'), ['#web', '#q4'])).toBe('#web #q4');
  });
  it('is empty when there is nothing to read', () => {
    expect(menuValue(field('due', 'datetime'), [])).toBe('');
  });
  it('is cut to a line’s worth, ending in an ellipsis', () => {
    const long = menuValue(field('people', 'record'), ['Yara Eze', 'Rosa Lindqvist', 'Luca Nakamura', 'Chidi Lindqvist']);
    expect(long).toBe('Yara Eze, Rosa Lindqvist, Luca…');
    expect(long.length).toBeLessThanOrEqual(32);
    expect(menuValue(field('note', 'text'), ['x'.repeat(32)])).toBe('x'.repeat(32));
    expect(menuValue(field('note', 'text'), ['x'.repeat(33)])).toBe('x'.repeat(31) + '…');
  });
});
