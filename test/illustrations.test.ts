import { describe, expect, it } from 'vitest';
import { resolveScene, scenes, searchScenes, suggestedScenes } from '../shared/illustrations';
import { artwork, drawings, paperGradient } from '../src/ui/illustrations/art';

describe('illustration library', () => {
  it('has a named drawing and a distinct wash for every scene in both themes', () => {
    expect(scenes).toHaveLength(100);
    expect(new Set(scenes.map((s) => s.name)).size).toBe(scenes.length);
    expect(Object.keys(drawings).sort()).toEqual(scenes.map((s) => s.id).sort());
    const gradients = new Set<string>();
    const images = new Set<string>();
    for (const { id, name } of scenes) {
      expect(resolveScene('auto', name).id).toBe(id);
      expect(searchScenes(name)[0].id).toBe(id);
      for (const dark of [false, true]) {
        const { svg } = artwork(id, dark);
        const gradient = paperGradient(id, dark);
        expect(svg).toMatch(/^<svg.*<\/svg>$/s);
        expect(svg + gradient).not.toMatch(/NaN|undefined|Infinity|<script|href=/);
        images.add(svg);
        gradients.add(gradient);
      }
    }
    expect(images.size).toBe(200);
    expect(gradients.size).toBe(200);
  });

  it.each(['Tidal pools', 'TIDAL POOL', 'Rock pools', 'Rock pooling', 'Tide-pools', 'Intertidal zone'])(
    'understands a rocky shoreline from %s',
    (heading) => {
      expect(resolveScene('auto', heading).id).toBe('arch');
      expect(
        suggestedScenes(heading)
          .slice(0, 3)
          .every((s) => ['Coast', 'Places'].includes(s.group)),
      ).toBe(true);
    },
  );

  it('uses the same related concepts in the picker and title suggestions', () => {
    expect(
      searchScenes('tidal pools')
        .slice(0, 3)
        .map((s) => s.id),
    ).toEqual(['arch', 'reef', 'surf']);
    expect(searchScenes('cafe')[0].id).toBe('cafe');
    expect(searchScenes('lightHo')[0].id).toBe('coast');
    expect(searchScenes('winter').map((s) => s.id)).toEqual(expect.arrayContaining(['festive', 'snow', 'skating', 'aurora']));
    expect(searchScenes('xyzxyz')).toEqual([]);
    expect(searchScenes('')).toHaveLength(100);
  });

  it.each([
    ['A weekend in Kyoto', 'pagoda'],
    ['Cherry blossom walk', 'blossom'],
    ['Reading list', 'books'],
    ['Winter holiday', 'festive'],
    ['Quarterly budget', 'bank'],
    ['Walk the headland', 'coast'],
    ['Project launch', 'rocket'],
    ['Software engineering', 'laptop'],
    ['Seashells', 'reef'],
    ['Team meetings', 'cafe'],
    ['Wildflower atlas', 'tulips'],
    ['Through the pines', 'valley'],
  ])('matches %s without requiring an exact title', (title, id) => {
    expect(resolveScene('auto', title).id).toBe(id);
  });

  it('respects a manual choice and safely handles missing or unfamiliar titles', () => {
    expect(resolveScene('redwood', 'Tidal pools').id).toBe('redwood');
    expect(resolveScene('auto', '').id).toBe('valley');
    expect(resolveScene('unknown-scene', 'Project launch').id).toBe('rocket');
  });
});

// Score the first suggestion, before resolveScene supplies its default.
// Include near misses so broadening coverage can't silently add unrelated art.
describe('title relevance', () => {
  it.each([
    ['First light on the estuary', 'coast'],
    ['Dawn at the coast', 'coast'],
    ['Dawn at the coast · Field notes', 'coast'],
    ['Field guide to estuaries', 'coast'],
    ['Ploughing the fields', 'farm'],
    ['Sunset on the pier', 'pier'],
    ['A meeting at dusk', 'cafe'],
    ['Evening in the forest', 'valley'],
    ['Just before sunrise', 'cactus'],
    ['At the estuary', 'coast'],
    ['First meeting with Jon', 'cafe'],
    ['First day at work', 'skyline'],
    ['First day on the job', 'skyline'],
    ['Weekly project update', 'workshop'],
    ['New project', 'workshop'],
    ['Open questions about the budget', 'bank'],
    ['Weekly meeting notes', 'cafe'],
    ['Product launch checklist', 'rocket'],
    ['New grocery list', 'market'],
    ['After lunch', 'kitchen'],
    ['First draft', 'desk'],
    ['End of year budget review', 'bank'],
    ['First snow of the season', 'snow'],
    ['New Year’s Eve', 'fireworks'],
    ['Next steps', 'sign'],
    ['Northern lights in Iceland', 'aurora'],
    ['Snowing again', 'snow'],
    ['January', 'snow'],
    ['May', 'tulips'],
    ['Winter', 'snow'],
    ['Autumn leaves', 'maple'],
    ['Spring flowers', 'tulips'],
    ['Summer picnic plans', 'picnic'],
    ['Walking along the coastline', 'coast'],
    ['The river mouth', 'coast'],
    ['Saltmarsh walk', 'coast'],
    ['Salt marshes', 'coast'],
    ['Estuaries and mudflats', 'coast'],
    ['Watching the deer', 'deer'],
    ['Wild flowers in bloom', 'tulips'],
    ['Sea shells', 'reef'],
    ['Swimming pools', 'kayak'],
  ])('finds the subject in “%s”', (title, id) => {
    expect(suggestedScenes(title)[0]?.id).toBe(id);
  });

  it.each([
    'First impressions', 'First light', 'Open questions', 'Hidden details', 'Day off', 'The end',
    'New starters', 'The next chapter', 'Low priority', 'Public access', 'Log in', 'Notes and updates',
    'White paper', 'Hot topics', 'Still thinking', 'Late again',
    'Blue hour', 'After that', 'At the', 'Something else',
  ])('leaves “%s” without suggestions', (title) => {
    expect(suggestedScenes(title)).toEqual([]);
  });

  it('keeps name fragments available to deliberate searches', () => {
    expect(searchScenes('first sn')[0].id).toBe('snow');
    expect(searchScenes('open')[0].id).toBe('road');
    expect(searchScenes('at the estuary')[0].id).toBe('coast');
    expect(suggestedScenes('First meeting with Jon').map((s) => s.id)).not.toContain('snow');
    expect(suggestedScenes('Dawn at the coast').map((s) => s.id)).not.toContain('cactus');
    expect(resolveScene('snow', 'First meeting with Jon').id).toBe('snow');
    expect(resolveScene('auto', 'First impressions').id).toBe('valley');
  });
});
