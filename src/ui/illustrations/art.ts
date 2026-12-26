import type { SceneId } from '../../../shared/illustrations.ts';
import { at, circle, path, rect, repeat, type Drawing, type Palette, type Paint } from './kit.ts';
import { wild } from './wild.ts';
import { city } from './city.ts';
import { land } from './land.ts';
import { sky } from './sky.ts';

export const drawings: Record<SceneId, Drawing> = { ...wild, ...land, ...city, ...sky };

// Each entry pairs daylight and night. Layers get darker towards the viewer.
// Sky, horizon, distant hills, middle ground, foreground, silhouettes, water.
const palettes: Record<Palette, [string, string]> = {
  pine: ['c3d9d2 fff1cc afbb9f 819e88 446e61 244f45 75a7a3', '172641 857297 595a7a 344765 213852 112632 415b76'],
  ocean: ['83c2d8 ffe8bd 8fada7 598b91 34626b 184655 65a5b4', '152443 917c9e 555479 394e73 273555 111f38 405d87'],
  gold: ['f9bc7f fff1b9 e6b065 b88143 87503b 4d3841 77a6a1', '312c55 b37573 9c6574 684c6a 443451 221d38 54567b'],
  rose: ['e69583 ffedb1 cf8b78 965c63 724659 523e53 9288a0', '212846 966789 725779 4e4366 35334e 161e37 515789'],
  ice: ['8ec5e8 f5fbfa aec9db 7098b2 416680 223e5c 6eb5c5', '0c2241 6293ad 587d9d 375276 223958 101e39 346188'],
  plum: ['ada1d9 ffd7bc b392b5 846691 634d7b 39365d 878cc8', '181939 8057a7 735796 534476 34285a 161932 49477a'],
  clay: ['f1a474 fff0b6 e4a267 c27551 963f36 572f3f 539c9a', '2e244e b76876 9b5974 6e455f 44294a 201831 524d75'],
  mint: ['8dcfca f8f3b7 a7c790 70a178 397e6b 185354 5aa7ab', '0f3247 5ba095 548287 345c6e 23435a 102436 2f6272'],
};

function colours(id: SceneId, dark: boolean) {
  const [zenith, horizon, far, mid, near, ink, water] = palettes[drawings[id].palette][+dark].split(' ').map((hex) => '#' + hex);
  const paint: Paint = {
    dark,
    far,
    mid,
    near,
    ink,
    water,
    paper: dark ? '#c2cde0' : '#fff2dc',
    accent: dark ? '#de7062' : '#c94e3b',
    gold: dark ? '#eead60' : '#f6b441',
    light: dark ? '#ffdf97' : '#fff6cc',
  };
  return { zenith, horizon, paint };
}

export function artwork(id: SceneId, dark: boolean) {
  const { zenith, horizon, paint } = colours(id, dark);
  const scene = drawings[id];
  const stars =
    dark && id !== 'reef'
      ? repeat(47, (i) => circle('#fff6dc', 118 + ((i * 43) % 281), 4 + ((i * i * 13 + i * 17) % 62), i % 6 === 0 ? 1 : 0.6, 0.85))
      : '';
  // Give skylines more air and let the moon change phase. Seascapes
  // keep the sun over the line of reflected light on the water.
  const high = ['clock', 'cafe', 'books', 'market', 'museum', 'laptop', 'canal', 'viaduct', 'kites', 'desk', 'workshop'].includes(id);
  const round = [
    'valley',
    'fjord',
    'canyon',
    'cabin',
    'camp',
    'pagoda',
    'bamboo',
    'snow',
    'blossom',
    'sail',
    'pier',
    'skating',
    'palm',
  ].includes(id);
  const sun =
    scene.sky === false
      ? ''
      : at(
          id === 'kites' ? 245 : 273,
          high ? 17 : 28,
          dark && !round
            ? path('#fff4cf', 'M1 -13a13 13 0 1 1-13 19 12 12 0 0 0 13-19Z')
            : circle(dark ? '#fff9d9' : '#fff6cc', 0, 0, round ? 16 : 14),
          high ? 0.72 : 1,
        );
  // SVG used as an image. IDs are private to each image and no workspace
  // text, markup or URLs enter the drawing.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 100" width="400" height="100">
    <defs><linearGradient id="sky" x2="0" y2="1"><stop stop-color="${zenith}"/><stop offset="1" stop-color="${horizon}"/></linearGradient></defs>
    ${rect('url(#sky)', 0, 0, 400, 100)}${stars}${sun}${scene.draw(paint)}</svg>`;
  return { svg, zenith };
}

const cache = new Map<string, { src: string; zenith: string }>();
export function imageFor(id: SceneId, dark: boolean) {
  const key = id + dark;
  let picture = cache.get(key);
  if (!picture) {
    const { svg, zenith } = artwork(id, dark);
    picture = { src: 'data:image/svg+xml,' + encodeURIComponent(svg), zenith };
    cache.set(key, picture);
  }
  return picture;
}

// The distinctive colour in each subject (foliage, masonry, lamplight…).
// Sharing a sky doesn't mean two pictures should tint the paper alike.
const pigments: Record<SceneId, string> = {
  valley: '#76ae91',
  birches: '#e9ad49',
  cabin: '#789e74',
  camp: '#ee8a52',
  waterfall: '#49b29f',
  bridge: '#d57657',
  redwood: '#c95030',
  deer: '#bf7e36',
  fungi: '#c56c49',
  fireflies: '#88ac50',
  coast: '#5aaac5',
  sail: '#54adbf',
  pier: '#da9373',
  surf: '#3caca6',
  palm: '#48aea0',
  whale: '#4898bb',
  harbour: '#d58266',
  cliff: '#71b5b9',
  kayak: '#45ada4',
  arch: '#d27e44',
  summit: '#6996bd',
  glacier: '#69bfd5',
  tent: '#df8938',
  gondola: '#82acd2',
  volcano: '#d24d25',
  fjord: '#579a8f',
  pass: '#7a9969',
  cairn: '#9277ad',
  canyon: '#d06e38',
  pagoda: '#d87863',
  farm: '#d99549',
  mill: '#7bae90',
  sunflower: '#edab19',
  vineyard: '#b66368',
  orchard: '#95b555',
  sheep: '#8baf73',
  wind: '#79b9bc',
  hay: '#df9938',
  cottage: '#a6b379',
  lavender: '#966cc3',
  blossom: '#ed8ba0',
  tulips: '#e98a66',
  rain: '#6e9daf',
  picnic: '#91bc68',
  icecream: '#f19f82',
  maple: '#db5324',
  pumpkin: '#ef8029',
  snow: '#87b6db',
  skating: '#73bfd1',
  festive: '#649c79',
  skyline: '#927cb6',
  clock: '#ce8b40',
  books: '#b65c47',
  cafe: '#d47b68',
  museum: '#8aaac7',
  market: '#dc9043',
  theatre: '#a06c9d',
  ferris: '#d47681',
  park: '#6ca280',
  bank: '#63b49a',
  train: '#64a9b8',
  plane: '#84b4d7',
  balloon: '#eb8c72',
  bike: '#66b59e',
  van: '#da8e4d',
  ship: '#cf7254',
  viaduct: '#819d89',
  road: '#d5803c',
  suspension: '#ce7759',
  sign: '#76a071',
  dunes: '#e58c47',
  cactus: '#cf6740',
  savanna: '#e3a249',
  pyramids: '#db9f4a',
  bamboo: '#5eac79',
  terraces: '#79ac66',
  castle: '#9575af',
  canal: '#d67960',
  sauna: '#7dacca',
  reef: '#3fabb5',
  desk: '#daa05c',
  laptop: '#8e77c1',
  art: '#64b69a',
  music: '#c87475',
  photo: '#599dac',
  kitchen: '#da7745',
  plants: '#76ae72',
  lab: '#6cb5d0',
  workshop: '#c97832',
  mail: '#61a88c',
  observatory: '#df906b',
  aurora: '#4ab3b2',
  rocket: '#66acc6',
  satellite: '#967abb',
  comet: '#9671c6',
  rainbow: '#83c2a6',
  storm: '#648bb2',
  kites: '#e79c52',
  eclipse: '#d67c49',
  fireworks: '#df786e',
};

export function paperGradient(id: SceneId, dark: boolean) {
  const { zenith, horizon } = colours(id, dark);
  const tint = (tone: string, amount: number) => `color-mix(in srgb, ${tone} ${amount}%, var(--bg))`;
  const pigment = dark ? `color-mix(in srgb, ${pigments[id]} 46%, ${horizon})` : pigments[id];
  // Keep the wash faint under type. Transition towards the two ends of
  // the sky gradient before the artwork itself starts to become opaque.
  return `linear-gradient(100deg, ${tint(pigment, dark ? 14 : 10)}, ${tint(pigment, dark ? 19 : 16)} 36%, transparent 82%),
    linear-gradient(165deg, ${tint(zenith, dark ? 70 : 31)} 30%, ${tint(horizon, dark ? 40 : 46)})`;
}
