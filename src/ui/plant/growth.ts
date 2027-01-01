import { addDays, fromIso, iso } from '../../../shared/dates';
import type { Store, ChangeSet } from '../../../shared/store';

export const maturity = 70;
export const dailyLimit = 10;
const visitCredit = 4;
export const dryDays = 14;
export const fullEntry = 240;

// A plant keeps one day's identifiers to count a new page or line only
// once, even when a blank line is filled in later or an edit is redone.
export interface Plant {
  last: string;
  bank: number;
  days: number;
  // Dry days still to recover from, and the slower fading damage to older leaves.
  recovery: number;
  wear?: number;
  pages: string[];
  lines: string[];
}
export const seed: Plant = { last: '', bank: 0, days: 0, recovery: 0, pages: [], lines: [] };
export interface Activity {
  pages?: string[];
  lines?: string[];
  writing?: boolean;
}

export function earned(p: Plant) {
  return p.last ? Math.min(dailyLimit, visitCredit + p.pages.length * 2 + p.lines.length) : 0;
}

function gap(p: Plant, day: string) {
  // Calendar dates, including a 23 or 25 hour day at a daylight saving boundary.
  return p.last ? Math.max(0, (Date.parse(day) - Date.parse(p.last)) / 86400000) : 0;
}

function droughtAfter(p: Plant, elapsed: number) {
  const writing = Math.max(0, earned(p) - visitCredit) / (dailyLimit - visitCredit);
  return Math.min(dryDays - 2, p.recovery * (1 - writing * 0.35) + Math.max(0, elapsed - 1));
}

function sizeOf(p: Plant) {
  return Math.round((Math.min(maturity, p.bank + earned(p)) * 100) / maturity);
}

// Shallow roots lose water faster. The difference is largest in the first
// few days of a dry spell. All plants still have the same replant deadline.
function stressAfter(drought: number, growth: number) {
  const base = drought / (dryDays - 1);
  const shallow = 1 - growth / 100;
  return base + (1 - base) * shallow * 0.7 * (1 - Math.exp(-drought / 1.7));
}

export function tend(plant: Plant, day: string, activity: Activity): Plant {
  const elapsed = gap(plant, day);
  if (elapsed >= dryDays) return activity.writing ? tend(seed, day, activity) : plant;
  let p = plant;
  if (day > p.last) {
    // Once today's visit arrives only completed days away count against it.
    const drought = droughtAfter(p, elapsed - 1);
    const stress = stressAfter(drought, sizeOf(p));
    p = {
      last: day,
      bank: Math.min(maturity, p.bank + earned(p)),
      days: p.days + 1,
      // The stems lift first. Older leaves keep their colour and curl for
      // a few more visits, even if the new shoots are already healthy.
      recovery: Math.max(0, drought * 0.75 - 0.25),
      wear: Math.max(stress * 0.78, (p.wear ?? 0) * 0.62 - 0.06),
      pages: [],
      lines: [],
    };
  }
  if (earned(p) === dailyLimit || p.last !== day) return p;
  for (const kind of ['pages', 'lines'] as const) {
    for (const id of activity[kind] ?? []) {
      if (p[kind].length >= (kind === 'pages' ? 2 : 6) || p[kind].includes(id)) continue;
      p = { ...p, [kind]: [...p[kind], id] };
      if (earned(p) === dailyLimit) return p;
    }
  }
  return p;
}

// Local activity is counted throughout Sage. No credit for sync, seed
// content, automatic journal creation, empty lines or an agent's edits.
export function contributions(store: Store, change: ChangeSet, user: string, day: string): Activity | null {
  if (change.origin !== 'local') return null;
  const pages: string[] = [],
    lines: string[] = [];
  let writing = false;
  for (const id of change.ids) {
    const b = store.block(id);
    if (b && b.updatedBy === user && !b.seed && (b.text.trim() || b.url || b.html)) {
      const parent = store.page(b.pageId);
      if (!parent || (parent.journalDate && parent.journalUser !== user)) continue;
      writing = true;
      if (b.createdBy === user && iso(new Date(b.createdAt)) === day) lines.push(id);
    }
    const page = store.page(id);
    if (page && !page.journalDate && !page.seed && page.updatedBy === user && page.title.trim()) {
      writing = true;
      if (page.createdBy === user && iso(new Date(page.createdAt)) === day) pages.push(id);
    }
    if (pages.length >= 2 || lines.length >= 6) break;
  }
  return writing ? { pages, lines, writing } : null;
}

// Only the last seven personal journal days matter. Look up those seven
// pages directly, including folded lines, and never store journal text.
export function journalWeek(store: Store, user: string, day: string): number[] {
  const now = fromIso(day);
  return Array.from({ length: 7 }, (_, i) => {
    const page = store.journalPage(iso(addDays(now, i - 6)), user);
    // The tutorial can create today's page. Only its seeded lines are excluded.
    if (!page) return 0;
    let chars = 0;
    for (const b of store.blocksOfPage(page.id)) {
      if (b.seed || b.createdBy?.startsWith('agent:') || (b.createdBy && b.createdBy !== user)) continue;
      chars += b.text.trim().length;
      if (chars >= fullEntry) break;
    }
    return Math.min(fullEntry, chars);
  });
}

function stageName(growth: number, health: number, stress: number, recovering: boolean) {
  if (!health) return 'Gone to seed';
  if (recovering) {
    if (stress > 0.34) return 'Reviving';
    if (stress > 0.09) return 'Perking up';
    return 'Fresh tips';
  }
  if (health < 22) return 'Wilting';
  if (stress > 0.55) return 'Fading';
  if (stress > 0.32) return 'Drooping';
  if (stress > 0.16) return 'Thirsty';
  if (stress > 0) return 'Softening';
  if (growth < 15) return 'Sprouting';
  if (growth < 30) return 'Taking root';
  if (growth < 45) return 'New leaves';
  if (growth < 65) return 'Branching out';
  if (growth < 80) return 'Filling out';
  if (growth < 100) return 'Budding';
  return health >= 85 ? 'In bloom' : 'Full grown';
}

export function describePlant(p: Plant, day: string, week: number[]) {
  const elapsed = gap(p, day);
  const dead = elapsed >= dryDays;
  const growth = sizeOf(p);
  const journals = week.filter(Boolean).length;
  const fullness = week.reduce((sum, chars) => sum + Math.min(1, chars / fullEntry), 0);
  const vigour = 64 + (18 * (journals + fullness)) / 7;
  const stress = dead ? 1 : stressAfter(droughtAfter(p, elapsed), growth);
  const wear = Math.max(stress, p.wear ?? 0);
  const recovering = elapsed <= 1 && wear >= 0.025;
  const health = dead ? 0 : Math.max(1, Math.round(vigour * (1 - stress * 0.8 - wear * 0.2)));
  const stage = stageName(growth, health, stress, recovering);
  return { growth, health, stage, elapsed, dead, days: p.days, stress, wear, recovering };
}
export type PlantView = ReturnType<typeof describePlant>;

// Each number is a day's new journal lines. Zeros are days away.
// Every preview goes through the same accrual, drying and recovery as a real plant.
export const journeys = [
  { name: 'An early dry spell', focusDay: 5, lines: [6, 6, 0, 0, 0, 1, 3, 4, 6, 6, 6, 6] },
  { name: 'A weekend away', focusDay: 9, lines: [6, 6, 6, 6, 6, 6, 6, 0, 0, 2, 4, 6, 6, 6, 6, 6] },
  { name: 'On and off', focusDay: 11, lines: [1, 3, 5, 0, 0, 1, 4, 0, 0, 0, 0, 2, 1, 0, 5, 6, 4, 6] },
  { name: 'A late rescue', focusDay: 18, lines: [6, 6, 6, 6, 6, 6, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 3, 6, 6, 6, 6, 6] },
  { name: 'A fresh start', focusDay: 21, lines: [6, 6, 6, 6, 6, 6, 6, ...Array<number>(dryDays).fill(0), 6] },
];

export function previewDay(n: number, journey: (typeof journeys)[number]) {
  const start = fromIso('2026-01-01');
  let plant = seed;
  const week = Array<number>(7).fill(0);
  for (let i = 0; i < n; i++) {
    const count = journey.lines[i];
    if (count) plant = tend(plant, iso(addDays(start, i)), { lines: Array.from({ length: count }, (_, j) => String(j)), writing: true });
    week.shift();
    week.push((count * fullEntry) / 6);
  }
  return describePlant(plant, iso(addDays(start, n - 1)), week);
}
