// A little Salvia officinalis. The soil, branching points and leaf pairs
// stay put as each growing tip travels along its own curved stem.
import { at, circle, line, path } from '../illustrations/kit.ts';
import type { PlantView } from './growth';

const unit = (x: number) => Math.max(0, Math.min(1, x));
const round = (x: number) => Math.round(x * 100) / 100;
const ellipse = (fill: string, x: number, y: number, rx: number, ry: number, opacity = 1) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}" opacity="${opacity}"/>`;

// A smooth change at the edges of a growth or hydration interval.
function progress(value: number, from: number, to: number) {
  const t = unit((value - from) / (to - from));
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number) {
  const channel = (shift: number) => {
    const start = (a >> shift) & 255;
    return Math.round(start + (((b >> shift) & 255) - start) * t);
  };
  return '#' + ((channel(16) << 16) + (channel(8) << 8) + channel(0)).toString(16).padStart(6, '0');
}

// Two flat planes of colour either side of the midrib. As a leaf ages
// its blade takes on ochre and folds in on itself.
function leaf(dark: boolean, vigour: number, light: number) {
  const green = dark ? 0xa1daba : 0x94c59e;
  const shade = dark ? 0x286b64 : 0x23594c;
  const sun = mix(dark ? 0xd69863 : 0xc68b4a, green, vigour);
  const shadow = mix(dark ? 0x834c39 : 0x925236, shade, vigour);
  const vein = mix(0xffdfa4, dark ? 0xd1f3d2 : 0xdaedc0, vigour);
  // The tip curls down before the blade dries and falls off.
  const tip = round(10 * (1 - vigour) - 2);
  const mid = `M0 0C11 -1 17 -6 31 ${tip}`;
  const highlights = `M0 0Q4 -1 9 -6Q18 -12 26 -8Q31 -6 31 ${tip}C17 -6 11 -1 0 0Z`;
  return (
    path(shadow, highlights) +
    path(sun, highlights, round(light)) +
    path(shadow, mid + `C29 ${tip + 6} 21 8 14 6Q9 6 0 0Z`) +
    path(sun, mid + `C29 ${tip + 6} 21 8 14 6Q9 6 0 0Z`, round(light * light * 0.6)) +
    line(vein, `M0 0C10 -1 17 -6 29 ${tip}M9 -2L13 -6M15 -2L21 3M17 -3L21 -7`, 0.9, 0.72)
  );
}

// Tapered whorls of violet flowers along the exposed tips of older shoots.
function flowers(length: number, dark: boolean) {
  if (length < 0.1) return '';
  const violet = dark ? '#ab8ad8' : '#8063ac';
  const lilac = dark ? '#e7c5fa' : '#c999db';
  const stem = dark ? '#638978' : '#406d5b';
  let svg = line(stem, `M0 0L0 -${round(length)}`, 1.4);
  for (let i = 0; i < 5; i++) {
    const y = 5 + i * 5;
    const size = progress(length, y - 2, y + 4) * (1 - i * 0.12);
    if (size === 0) break;
    svg += at(
      0,
      -y,
      path(stem, 'M0 2Q-5 2 -6 -2L0 0L5 -3Q4 1 0 2') +
        path(violet, 'M0 1Q-10 -1 -8 -5Q-7 -7 -5 -6Q-4 -9 -2 -6L0 -3Q2 -8 5 -6Q9 -7 8 -3Q7 0 0 1Z') +
        path(lilac, 'M-1 -2Q-5 -1 -8 -5Q-7 -7 -5 -6Q-4 -9 -2 -6ZM1 0Q3 -4 8 -4Q7 0 1 0Z') +
        circle('#ffe4bb', -1, -3, 1.1),
      round(size),
      i % 2 ? -9 : 8,
    );
  }
  return svg + ellipse(lilac, 0, -round(length), 1.6, 2.6);
}

type Pair = [position: number, length: number, leftAngle: number, rightAngle: number];
interface Shoot {
  from: number;
  span: number;
  x: number;
  bend: number;
  rise: number;
  pairs: Pair[];
  flowers?: number;
  light: number;
}

// Coordinates relative to the centre of the pot. Different start times
// let the plant establish height before the lower branches fill out.
const shoots: Shoot[] = [
  {
    from: 19,
    span: 62,
    x: -34,
    bend: -31,
    rise: 61,
    flowers: 23,
    light: 0.79,
    pairs: [
      [0.3, 31, -31, -83],
      [0.63, 32, -18, -63],
      [0.92, 26, -64, -77],
    ],
  },
  {
    from: 12,
    span: 60,
    x: 31,
    bend: 37,
    rise: 70,
    flowers: 25,
    light: 0.82,
    pairs: [
      [0.28, 32, -69, -19],
      [0.54, 33, -73, -24],
      [0.91, 24, -74, -50],
    ],
  },
  {
    from: -10,
    span: 87,
    x: 2,
    bend: -8,
    rise: 88,
    flowers: 31,
    light: 0.98,
    pairs: [
      [0.08, 31, -29, -39],
      [0.34, 31, -38, -21],
      [0.57, 27, -32, -54],
      [0.86, 22, -52, -45],
    ],
  },
  {
    from: 42,
    span: 54,
    x: 45,
    bend: 16,
    rise: 34,
    light: 0.92,
    pairs: [
      [0.37, 24, -80, 10],
      [0.86, 28, -105, -21],
    ],
  },
  {
    from: 32,
    span: 59,
    x: -42,
    bend: -14,
    rise: 28,
    light: 0.96,
    pairs: [
      [0.39, 32, 7, -67],
      [0.85, 28, -12, -72],
    ],
  },
];

type Condition = Pick<PlantView, 'stress' | 'wear' | 'recovering'>;

function shoot(s: Shoot, growth: number, health: number, dark: boolean, condition: Condition) {
  const t = unit((growth - s.from) / s.span);
  if (!t) return '';
  const { stress, wear, recovering } = condition;
  // Outer stems lose their lift first. Young shoots bend over much
  // nearer the soil, before the plant has a tall central stem.
  const dry = unit(stress * (s.rise > 80 ? 0.9 : s.x < 0 ? 1.22 : 1.06));
  const tender = 1 - progress(growth, 5, 48);
  const lush = progress(health, 49, 100);
  const colour = mix(dark ? 0xbe7d4e : 0x895037, dark ? 0x689e85 : 0x43694d, 1 - wear);
  const stroke = 1.6 + t * 1.8;
  // A bend at the top increases as the soil dries. The whole shoot
  // traces part of a single quadratic, so no leaf drifts off its stem.
  const x = s.x + Math.sign(s.x) * dry * (s.rise > 80 ? 7 : 8);
  const y = -s.rise * (1 - dry * (s.rise < 40 ? 0.81 : 0.64));
  const cx = s.bend + Math.sign(s.x) * dry * (5 + tender * 40);
  const cy = -s.rise * (0.52 + dry * (0.17 - 0.49 * tender));
  const point = (p: number) => ({
    x: round(p * (2 * (1 - p) * cx + p * x)),
    y: round(p * (2 * (1 - p) * cy + p * y)),
  });
  const end = point(t);
  let svg = line(colour, `M0 0Q${round(t * cx)} ${round(t * cy)} ${end.x} ${end.y}`, round(stroke));
  if (health < 28) {
    const tip = round(progress(health, 28, 0) * t);
    svg += at(end.x, end.y, path(colour, 'M0 -1Q8 0 9 10Q6 5 -1 1ZM0 0L1 5L-3 0Z'), tip, s.x < 0 ? 63 : 0);
  }
  if (s.flowers) {
    const bloom = progress(growth, 67 + (31 - s.flowers), 100) * progress(health, 50, 100) * (1 - wear * (s.x < 0 ? 1 : 0.42));
    svg += at(end.x, end.y, flowers(s.flowers * bloom, dark), 1, round(s.x * 0.45 + Math.sign(s.x) * dry * 70));
  }

  for (const [pos, length, left, right] of s.pairs) {
    const size = progress(t, pos - 0.091, pos + 0.229);
    if (!size) break;
    const node = point(Math.min(pos, t));
    // The lowest leaves drop first during a prolonged absence.
    for (const side of [-1, 1]) {
      // A thirsty plant loses the lower, sun-facing leaves in stages.
      // Their replacements unfurl later than the leaves near each tip.
      const exposed = side === Math.sign(s.x) ? 1 : 0;
      const damage = unit(wear * (1.44 - pos * 0.74 + exposed * 0.16));
      const dropAt = 0.72 + pos * 0.27 - exposed * 0.09;
      const remaining = 1 - progress(wear, dropAt - 0.23, dropAt);
      if (!remaining) continue;
      const curl = unit(dry * (0.87 + 0.25 * exposed) + damage * 0.24);
      const width = round((0.66 + 0.2 * size + 0.16 * lush) * (1 - curl * 0.48));
      const angle = (side === 1 ? right : left) - 23 * (1 - size) + curl * (90 + pos * 18) - 5 * lush;
      const scale = round(((size * remaining * length) / 31) * (1 + 0.09 * lush));
      const light = s.light * (0.78 + 0.16 * pos + 0.08 * lush);
      const blade = leaf(dark, 1 - damage, side === -1 ? light : light * 0.84);
      svg += at(node.x, node.y, `<g transform="scale(${side} ${width})">${blade}</g>`, scale, round(angle * side));
    }
  }

  // A new pair of leaves starts out folded around the bud.
  const tip = round(
    progress(t, 0, 0.1) * (0.46 + 0.24 * t) * (1 - dry) * (s.flowers ? 1 - progress(growth, 70, 91) * progress(health, 50, 75) : 0.7),
  );
  if (tip > 0)
    svg += at(
      end.x,
      end.y,
      path(recovering ? '#bbd876' : '#88b177', 'M0 1Q-8 -3 -6 -14Q1 -13 0 -3Q3 -13 9 -12Q8 -1 0 1Z'),
      tip,
      round(dry * 104 * Math.sign(s.x)),
    );
  if (recovering) {
    const bud = point(t * 0.65);
    const size = round(progress(wear, 0, 0.18) * progress(t, 0, 0.35) * (1 - dry * 0.7));
    const fresh =
      path(dark ? '#c3e58c' : '#a7c963', 'M0 0Q-13 1 -17 -12Q-4 -14 0 0Z') +
      path(dark ? '#94d586' : '#72a664', 'M0 0Q-3 -15 9 -19Q12 -6 0 0Z') +
      line('#e8efb6', 'M-13 -10L0 0L7 -16', 1);
    svg += at(bud.x, bud.y, fresh, size, s.x < 0 ? -20 : 20);
  }
  return at(round(0.11 * s.x * t), 0, svg);
}

function planter(dark: boolean) {
  const shade = dark ? '#843f42' : '#99493a';
  const clay = dark ? '#bb634f' : '#cf6947';
  const light = dark ? '#df926a' : '#ea9062';
  const lip = dark ? '#fac493' : '#ffbc8d';
  return (
    ellipse(dark ? '#000' : '#753e2c', 80, 168, 47, 5, dark ? 0.36 : 0.12) +
    path(shade, 'M46 133H114L107 163Q106 169 80 169Q54 169 53 163Z') +
    path(clay, 'M46 133H99L95 165Q74 171 53 163Z') +
    path(light, 'M46 133H68L71 166Q56 165 53 162Z') +
    path(shade, 'M48 142Q79 150 112 141L114 134H46Z', 0.56) +
    path(shade, 'M42 126H118V136Q118 142 80 142Q42 142 42 136Z') +
    path(clay, 'M42 126H101L100 139Q68 143 42 136Z') +
    path(light, 'M42 126H63L64 139Q46 138 42 136Z') +
    path('#ffdfac', 'M80 161Q79 151 88 149Q89 157 80 161ZM78 158Q71 156 72 149Q78 151 78 158Z') +
    line(lip, 'M48 132L56 133M54 145L56 156', 1.5, 0.7) +
    ellipse(lip, 80, 126, 38, 6.5) +
    ellipse(shade, 80, 126, 34, 4.8) +
    ellipse('#563834', 80, 127, 32, 3.8) +
    path('#8e6151', 'M49 127Q54 123 60 126Q72 124 78 128Q61 130 49 127Z') +
    circle('#c98b64', 59, 127, 1.3) +
    circle('#c98b64', 65, 128, 1) +
    circle('#97644e', 101, 127, 1.6)
  );
}

/** Growth and health are independent percentages. The pot and soil are
 * anchored even at the earliest stages so the watering can has one target. */
export function sageArt(growth: number, health: number, dark: boolean, condition?: Condition): string {
  growth = Number.isFinite(growth) ? unit(growth / 100) * 100 : 0;
  health = Number.isFinite(health) ? unit(health / 100) * 100 : 0;
  const dry = 1 - progress(health, 0, 62);
  const state = condition ?? { stress: dry, wear: dry, recovering: false };
  const wilt = round(progress(state.wear, 0.49, 0.9) * progress(growth, 0, 36));
  const fallen = wilt
    ? at(107, 166, path('#a96536', 'M0 0Q18 -9 24 -1Q20 5 0 0Z') + line('#e39d59', 'M1 0Q11 -2 21 -1', 1.3), wilt) +
      at(50, 166, path('#cb924f', 'M0 -1Q-14 -10 -22 -5Q-19 0 0 -1Z'), wilt)
    : '';
  const plant = shoots.map((s) => shoot(s, growth, health, dark, state)).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="176" viewBox="0 0 160 176">${planter(dark)}${at(80, 127, plant)}${fallen}</svg>`;
}
