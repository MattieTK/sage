import { describe, expect, it } from 'vitest';
import { addDays, fromIso, iso, todayIso } from '../shared/dates';
import { HLC } from '../shared/hlc';
import { Store } from '../shared/store';
import { Workspace } from '../shared/workspace';
import { contributions, describePlant, earned, fullEntry, journalWeek, journeys, previewDay, seed, tend } from '../src/ui/plant/growth';
import { sageArt } from '../src/ui/plant/sageArt';

const start = '2026-12-30';
const day = (n: number) => iso(addDays(fromIso(start), n));
const week = Array(7).fill(0);
const busy = { lines: Array.from({ length: 200 }, (_, i) => String(i)), writing: true };

describe('journal sage', () => {
  it('counts a visit once, gives credit for pages and lines, and never rewards the same ID twice', () => {
    const visit = tend(seed, start, {});
    expect(earned(visit)).toBe(4);
    expect(tend(visit, start, {})).toBe(visit);
    const written = tend(visit, start, { pages: ['p', 'p'], lines: ['a', 'b', 'a'] });
    expect(earned(written)).toBe(8);
    expect(tend(written, start, { lines: ['a'] })).toBe(written);
    const tomorrow = tend(written, day(1), {});
    expect(tomorrow).toMatchObject({ bank: 8, days: 2, pages: [], lines: [] });
    expect(tend(tomorrow, start, busy)).toBe(tomorrow);
  });

  it('needs at least seven active days and limits the number of saved identifiers', () => {
    let plant = seed;
    for (let i = 0; i < 7; i++) {
      plant = tend(plant, day(i), busy);
      expect(plant.lines).toHaveLength(6);
      expect(describePlant(plant, day(i), week).growth).toBe(Math.round(((i + 1) * 100) / 7));
    }
    expect(describePlant(plant, day(6), week).stage).toBe('Full grown');
    expect(
      describePlant(
        plant,
        day(6),
        week.map(() => fullEntry),
      ),
    ).toMatchObject({ stage: 'In bloom', health: 100 });
  });

  it('rewards both consistency and fullness independently of growth', () => {
    const plant = tend(seed, start, busy);
    const forWeek = (w: number[]) => describePlant(plant, start, w);
    const short = forWeek(week.map(() => 10));
    const one = forWeek([...week.slice(1), 70]);
    const full = forWeek(week.map(() => 400));
    expect(short.health).toBeGreaterThan(one.health);
    expect(short.health).toBeLessThan(full.health);
    expect(full.growth).toBe(one.growth);
  });

  it('allows a rest day, recovers from drought and resets cleanly on writing after a fortnight', () => {
    const plant = tend(seed, start, busy);
    const view = (i: number) => describePlant(plant, day(i), week);
    expect(view(1).health).toBe(view(0).health);
    expect(view(2).health).toBeLessThan(view(1).health);
    expect(view(13)).toMatchObject({ dead: false, stage: 'Wilting' });
    const back = tend(plant, day(13), {});
    expect(describePlant(back, day(13), week).health).toBeGreaterThan(view(13).health);
    let healing = back;
    let last = describePlant(back, day(13), week).health;
    for (let n = 14; n <= 25; n++) {
      healing = tend(healing, day(n), {});
      const { health } = describePlant(healing, day(n), week);
      expect(health).toBeGreaterThanOrEqual(last);
      if (n === 15) expect(health).toBeLessThan(view(0).health);
      last = health;
    }
    expect(last).toBe(view(0).health);
    expect(view(14)).toMatchObject({ dead: true, health: 0 });
    expect(tend(plant, day(14), {})).toBe(plant);
    expect(tend(plant, day(80), busy)).toEqual(tend(seed, day(80), busy));
  });

  it('uses the live rules in a repeatable sandbox timeline', () => {
    const restart = journeys.find((j) => j.name === 'A fresh start')!;
    expect(previewDay(7, restart)).toMatchObject({ growth: 100, health: 100 });
    expect(previewDay(21, restart).dead).toBe(true);
    expect(previewDay(22, restart)).toEqual(previewDay(1, restart));
    expect(seed.days).toBe(0);
  });

  it('shows a short lapse earlier on a seedling without losing its growth', () => {
    const [young, mature] = journeys;
    const rooted = previewDay(2, young);
    const soft = previewDay(4, young);
    const drooping = previewDay(5, young);
    const weekend = previewDay(9, mature);
    expect(soft.growth).toBe(rooted.growth);
    expect(drooping.growth).toBe(rooted.growth);
    expect(rooted.health).toBeGreaterThan(soft.health);
    expect(soft.health).toBeGreaterThan(drooping.health);
    expect(soft.stress).toBeGreaterThan(weekend.stress);
    expect(weekend.health).toBeGreaterThan(80);
    expect(previewDay(10, mature).health).toBeGreaterThan(weekend.health);
    const revived = previewDay(6, young);
    expect(revived.recovering).toBe(true);
    expect(revived.health).toBeGreaterThan(drooping.health);
    expect(revived.health).toBeLessThan(rooted.health);
    expect(revived.wear).toBeGreaterThan(revived.stress);
    expect(previewDay(8, young).stage).toBe('Fresh tips');
    expect(previewDay(12, young).stage).toBe('In bloom');
  });

  it('lifts stems as new lines are added, while older leaves take several visits to recover', () => {
    let p = seed;
    for (let i = 0; i < 7; i++) p = tend(p, day(i), busy);
    const visit = tend(p, day(17), {});
    const first = tend(visit, day(17), { lines: ['one'], writing: true });
    const full = tend(first, day(17), busy);
    const [a, b, c] = [visit, first, full].map((p) => describePlant(p, day(17), week));
    expect(a.stress).toBeGreaterThan(b.stress);
    expect(b.stress).toBeGreaterThan(c.stress);
    expect(c.wear).toBe(a.wear);
    expect(c.recovering).toBe(true);
    expect(c.health).toBeLessThan(64);
    for (const dark of [true, false]) {
      const buds = sageArt(c.growth, c.health, dark, c);
      const dry = sageArt(c.growth, c.health, dark, { ...c, recovering: false });
      expect(buds).not.toBe(dry);
    }
  });

  it('keeps every preview on the same rules as the live plant, including repeated interruptions', () => {
    for (const journey of journeys) {
      const views = journey.lines.map((_, i) => previewDay(i + 1, journey));
      expect(views[journey.focusDay - 1].elapsed).toBeGreaterThan(1);
      for (const v of views) {
        expect(v.stress).toBeLessThanOrEqual(v.wear);
        expect(v.wear).toBeLessThanOrEqual(1);
        expect(v.health).toBeGreaterThanOrEqual(0);
        expect(v.health).toBeLessThanOrEqual(100);
        for (const dark of [false, true]) expect(sageArt(v.growth, v.health, dark, v)).not.toMatch(/NaN|Infinity|undefined/);
      }
    }
    const uneven = journeys.find((j) => j.name === 'On and off')!;
    expect(previewDay(6, uneven).recovering).toBe(true);
    expect(previewDay(11, uneven).recovering).toBe(false);
    expect(previewDay(12, uneven).recovering).toBe(true);
  });

  it('counts personal writing inside a tutorial journal, excluding seed lines, blanks, agents, other users and sync', () => {
    const store = new Store();
    const ws = new Workspace(store, new HLC('test'), { id: 'u', name: 'Ada' }, () => {});
    const date = todayIso();
    let plant = seed;
    store.subscribe((change) => {
      const activity = contributions(store, change, 'u', date);
      expect(contributions(store, { ...change, origin: 'remote' }, 'u', date)).toBeNull();
      if (activity) plant = tend(plant, date, activity);
    });
    ws.seed = 'tutorial';
    const pageId = ws.journal(date).id;
    ws.createBlock({ pageId }, { text: 'Welcome' });
    ws.seed = null;
    const line = ws.createBlock({ pageId }, { text: '   ' });
    ws.createBlock({ pageId: ws.journal(date, 'other').id }, { text: 'Other journal' });
    ws.actor = { id: 'agent:u:bot', name: 'Agent' };
    ws.createBlock({ pageId }, { text: 'Agent output' });
    ws.actor = { id: 'u', name: 'Ada' };
    expect(plant).toBe(seed);
    expect(journalWeek(store, 'u', date)).toEqual(week);
    ws.updateBlock(line.id, { text: 'Flowers' });
    ws.updateBlock(line.id, { text: 'Flowers!' });
    const child = ws.createBlock({ pageId, parentId: line.id }, { text: 'Sage' });
    expect(plant.lines).toEqual([line.id, child.id]);
    expect(journalWeek(store, 'u', date)[6]).toBe(12);
    ws.updateBlock(child.id, { text: 'a'.repeat(500) });
    expect(journalWeek(store, 'u', date)[6]).toBe(fullEntry);
    expect(journalWeek(store, 'u', iso(addDays(fromIso(date), 7)))).toEqual(week);
    const page = ws.createPage({ title: 'Wild herbs', collectionId: ws.createCollection({ name: 'Notes' }).id });
    expect(plant.pages).toEqual([page.id]);
    expect(JSON.stringify(plant)).not.toMatch(/Flowers|Wild herbs|Sage/);
  });

  it('draws distinct dry and returning plants at every age, including single-day sprouts', () => {
    let p = seed;
    const images = new Set<string>();
    for (let age = 1; age <= 7; age++) {
      p = tend(p, day(age), busy);
      for (let missed = 2; missed <= 12; missed++) {
        const away = describePlant(p, day(age + missed), week);
        const back = tend(p, day(age + missed + 1), { lines: ['a'], writing: true });
        const returning = describePlant(back, day(age + missed + 1), week);
        expect(away.growth).toBe(Math.round(age * 100 / 7));
        for (const v of [away, returning]) images.add(sageArt(v.growth, v.health, false, v));
      }
    }
    expect(images.size).toBe(7 * 11 * 2);
  });

  it('draws distinct growth, dehydration and theme variants', () => {
    const sprites = new Set<string>();
    for (const dark of [false, true]) {
      for (let i = 0; i <= 100; i++) {
        const art = sageArt(i, 85, dark);
        expect(art).not.toMatch(/NaN|undefined|Infinity|<script|href=/);
        sprites.add(art);
      }
      expect(sageArt(100, 0, dark)).not.toBe(sageArt(100, 30, dark));
    }
    expect(sprites.size).toBe(202);
  });
});
