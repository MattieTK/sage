import { describe, it, expect } from 'vitest';
import { detectTrigger, rankTitles, rankTags, placeMenu, MENU_MIN } from '../src/ui/outliner/typeahead';

describe('detectTrigger', () => {
  it('opens each menu on its trigger', () => {
    expect(detectTrigger('see [[Web')).toMatchObject({ kind: 'page', matchingString: 'Web', replaceableString: '[[Web', leadOffset: 4 });
    expect(detectTrigger('see ((pri')).toMatchObject({ kind: 'block', matchingString: 'pri' });
    expect(detectTrigger('ship it #we')).toMatchObject({ kind: 'tag', matchingString: 'we', replaceableString: '#we', leadOffset: 8 });
    expect(detectTrigger('ask @next fri 3pm')).toMatchObject({ kind: 'at', matchingString: 'next fri 3pm', leadOffset: 4 });
    expect(detectTrigger('@')).toMatchObject({ kind: 'at', matchingString: '' });
    expect(detectTrigger('/he')).toMatchObject({ kind: 'slash', matchingString: 'he' });
  });

  it('needs a word start for # @ and /', () => {
    expect(detectTrigger('mail me at ada@example')).toBeNull();
    expect(detectTrigger('issue#12')).toBeNull();
    expect(detectTrigger('and/or')).toBeNull();
  });

  it('stays closed inside a live query', () => {
    expect(detectTrigger('{{query @todo #we')).toBeNull();
    expect(detectTrigger('{{query @todo}} then @fr')).toMatchObject({ kind: 'at', matchingString: 'fr' });
  });

  // The tutorial has lines that end with the inline code `@waiting`. With the caret at the end of that code the
  // @ menu opened for "waiting", and Enter replaced the code with the page link [[waiting]].
  it('stays closed when the caret is in code', () => {
    for (const text of ['@waiting', '@', '#tag', '[[Page', '((ref', '/task', 'npm i @scope/pkg', 'a #b']) {
      expect(detectTrigger(text), text).not.toBeNull();
      expect(detectTrigger(text, true), text).toBeNull();
    }
  });

  it('stays closed in inline code that is still being typed', () => {
    expect(detectTrigger('run `npm i @scope')).toBeNull();
    expect(detectTrigger('use `[[wiki')).toBeNull();
    expect(detectTrigger('type ` #tag')).toBeNull();
    expect(detectTrigger('press ` /')).toBeNull();
    // closed code is behind the caret: menus work again
    expect(detectTrigger('run `npm i` then @fr')).toMatchObject({ kind: 'at', matchingString: 'fr' });
    // an escaped backtick opens nothing
    expect(detectTrigger('a \\` then #we')).toMatchObject({ kind: 'tag', matchingString: 'we' });
  });
});

describe('rankTitles', () => {
  const titles = ['Summary of March', 'Uma Martin', 'Marina Petrov', 'Marcus Chen', 'Mar', 'Depot map is slow for large accounts', 'Self-serve onboarding', 'Friday review', 'Invite flow rejects valid input', 'Africa rollout'];
  const rank = (q: string, opts?: { loose?: boolean }, limit = 5) => rankTitles(q, titles, (t) => t, limit, opts).map((r) => r.item);

  it('puts the whole title, then starts, then word starts, then matches inside a word', () => {
    expect(rank('mar', undefined, 10)).toEqual(['Mar', 'Marcus Chen', 'Marina Petrov', 'Uma Martin', 'Summary of March']);
  });

  it('leaves scattered-letter matches out when something matches properly', () => {
    // "Depot map is slow for large accounts" has m, a, r, c, u, s in order
    expect(rank('marcus')).toEqual(['Marcus Chen']);
  });

  it('falls back to runs of letters from word starts when nothing else matches', () => {
    expect(rank('mache')).toEqual(['Marcus Chen']);
    expect(rank('mache', { loose: false })).toEqual([]);
  });

  it('shows only titles that contain a date-like word when asked', () => {
    // "fri" is a date; before, "Self-serve onboarding" and "Invite flow rejects…" were offered for it
    expect(rank('fri', { loose: false })).toEqual(['Friday review', 'Africa rollout']);
  });

  it('gives nothing for nothing typed, keeps to the limit, and orders ties the same every time', () => {
    expect(rank('')).toEqual([]);
    expect(rank('  ')).toEqual([]);
    expect(rank('a', undefined, 2)).toHaveLength(2);
    const people = ['Otto Kowalski', 'Otto Dubois', 'Otto Ivanova'];
    expect(rankTitles('ot', people, (t) => t, 5).map((r) => r.item)).toEqual(['Otto Dubois', 'Otto Ivanova', 'Otto Kowalski']);
    expect(rankTitles('ot', [...people].reverse(), (t) => t, 5).map((r) => r.item)).toEqual(['Otto Dubois', 'Otto Ivanova', 'Otto Kowalski']);
  });
});

describe('rankTags', () => {
  // as the store gives them: most used first
  const tags = [
    { tag: 'followup', count: 187 },
    { tag: 'customer/brightline', count: 45 },
    { tag: 'focus', count: 40 },
    { tag: 'customer/northwind', count: 37 },
    { tag: 'security', count: 30 },
    { tag: 'web', count: 30 },
    { tag: 'cu', count: 2 },
  ];
  const names = (q: string, limit = 8) => rankTags(q, tags, limit).map((x) => x.item.tag);

  it('lists the most used when nothing is typed', () => {
    expect(names('', 3)).toEqual(['followup', 'customer/brightline', 'focus']);
  });

  it('puts the tag itself first, then tags that start with what is typed, then tags that contain it', () => {
    expect(names('cu')).toEqual(['cu', 'customer/brightline', 'customer/northwind', 'focus', 'security']);
  });

  it('finds the parts of a nested tag', () => {
    expect(names('bri')).toEqual(['customer/brightline']);
    expect(names('north')).toEqual(['customer/northwind']);
  });

  it('ignores case and never matches scattered letters', () => {
    expect(names('WEB')).toEqual(['web']);
    expect(names('fwp')).toEqual([]);
  });
});

describe('placeMenu', () => {
  it('opens below whenever it fits', () => {
    expect(placeMenu({ want: 260, below: 300, above: 600, was: null })).toEqual({ side: 'below', max: 300 });
  });

  it('opens above when it does not fit below and there is more room there', () => {
    expect(placeMenu({ want: 260, below: 70, above: 600, was: null })).toEqual({ side: 'above', max: 600 });
    // nowhere fits: the roomier side, as tall as that allows
    expect(placeMenu({ want: 360, below: 200, above: 120, was: null })).toEqual({ side: 'below', max: 200 });
  });

  it('keeps its side while its rows change', () => {
    // opened above; a shorter list would now fit below, but it stays
    expect(placeMenu({ want: 60, below: 70, above: 600, was: 'above' }).side).toBe('above');
    // opened below; a longer list scrolls in the room there rather than jump above
    expect(placeMenu({ want: 360, below: 240, above: 600, was: 'below' })).toEqual({ side: 'below', max: 240 });
  });

  it('changes side only when the room left is too small to use', () => {
    expect(placeMenu({ want: 360, below: MENU_MIN - 1, above: 600, was: 'below' }).side).toBe('above');
    // a short menu that still fits is fine in little room
    expect(placeMenu({ want: 40, below: 60, above: 600, was: 'below' }).side).toBe('below');
  });
});

describe('what an at sign or a tag opens', () => {
  // Enter at the end of `{{query @todo}}` took "todo}}" for a name and swapped the query's end for a new page's link.
  it('stays closed straight after a macro, whose @ and # belong to it', () => {
    for (const text of ['{{query @todo}}', '{{query #web}}', '{{query @todo}} and more', '{{embed [[Page]]}}', '{{query [[Page}}'])
      expect(detectTrigger(text), text).toBeNull();
    expect(detectTrigger('{{query @todo}} #we')).toMatchObject({ kind: 'tag', matchingString: 'we' });
  });

  // "Meet Bob @ the site" + Enter made a page called "the site" and linked it.
  it('stays closed for an at sign on its own in a sentence', () => {
    expect(detectTrigger('Meet Bob @ the site')).toBeNull();
    expect(detectTrigger('Meet Bob @ ')).toBeNull();
    expect(detectTrigger('Meet Bob @')).toMatchObject({ kind: 'at', matchingString: '' });
    expect(detectTrigger('Meet Bob @the')).toMatchObject({ kind: 'at', matchingString: 'the' });
  });
});
