// Stored IDs survive name changes. The keywords also describe the kinds of
// writing each picture might accompany, beyond the objects in the drawing.
export const collections = {
  Woodland: {
    valley: ['Pine valley', 'valley forest pines trees woods evergreen nature retreat trail walking'],
    birches: ['Silver birches', 'grove birch woodland trees quiet white calm'],
    cabin: ['Log cabin', 'cabin home house retreat lodge fire cosy cozy weekend getaway'],
    camp: ['Campfire', 'camp camping tent outdoors scouts adventure gathering stories'],
    waterfall: ['Hidden falls', 'waterfall cascade river creek flow energy'],
    bridge: ['Footbridge', 'bridge crossing stream connection integration links relationships'],
    redwood: ['Redwood grove', 'redwood giant sequoia woods tree roots growth resilience'],
    deer: ['Forest deer', 'deer wildlife animals stag antlers safari fauna'],
    fungi: ['Mushroom trail', 'fungi mushrooms foraging ecology biodiversity toadstool'],
    fireflies: ['Firefly clearing', 'fireflies insects glow magic evening summer dusk'],
  },
  Coast: {
    coast: ['Lighthouse', 'sea coast coastal salt-marsh river-mouth beacon guidance roadmap harbour navigation safety headland'],
    sail: ['White sails', 'sails sailing sailboat yacht ocean voyage regatta boat'],
    pier: ['End of the pier', 'jetty pier boardwalk seaside holiday promenade'],
    surf: ['Surf break', 'waves surfing ocean surf sea swell beach tide'],
    palm: ['Palm island', 'palm tropical island beach vacation coconut holiday paradise summer'],
    whale: ['Whale song', 'whales dolphin ocean marine conservation diving'],
    harbour: ['Fishing harbour', 'fishing boats port harbour fish waterfront shipping'],
    cliff: ['Chalk cliffs', 'cliff coast headland hike erosion geology dover'],
    kayak: ['Blue lagoon', 'kayak canoe paddling lake water lagoon paddle'],
    arch: ['Sea arch', 'rock arch coast cove caves low-tide'],
  },
  Mountains: {
    summit: ['Summit flag', 'peak goals milestones climbing success achievement targets mountain summit'],
    glacier: ['Glacier lake', 'ice glacier alpine lake frozen blue climate'],
    tent: ['Base camp', 'expedition trek backpacking hiking equipment gear packing preparation'],
    gondola: ['Cable car', 'gondola slopes ski skiing resort alps mountains lift'],
    volcano: ['Lava ridge', 'lava volcano eruption fire risk incident emergency urgent hot'],
    fjord: ['Mirror fjord', 'fjord reflection reflections norway still water mindfulness'],
    pass: ['Mountain pass', 'road trip switchbacks route journey path mountain driving'],
    cairn: ['Stone cairn', 'stones cairn balance focus meditation zen wellbeing wellness'],
    canyon: ['Copper canyon', 'canyon rocks desert arizona hiking gorge grand'],
    pagoda: ['Temple peak', 'pagoda temple japan kyoto japanese spiritual religion sanctuary shrine'],
  },
  Countryside: {
    farm: ['Red barn', 'farm fields farming harvest food agriculture barn rural crops'],
    mill: ['Windmill', 'wind breeze flour mill grain countryside holland'],
    sunflower: ['Sunflower field', 'sunflowers sunny happiness joy yellow optimism summer'],
    vineyard: ['Vineyard', 'wine grapes tasting vineyard dinner vintage'],
    orchard: ['Apple orchard', 'apple fruit picking trees orchard produce autumn'],
    sheep: ['Hillside flock', 'hillside sheep lamb wool pasture pets flock spring'],
    wind: ['Wind farm', 'power renewable turbines electricity energy sustainability clean green'],
    hay: ['Hay bales', 'straw wheat hay harvest grain september late-summer summer'],
    cottage: ['Thatched cottage', 'house family cottage chores home household village'],
    lavender: ['Lavender rows', 'purple lavender provence fragrance flowers garden summer'],
  },
  Seasons: {
    blossom: ['Cherry blossom', 'spring blossom sakura pink cherry march april renewal'],
    tulips: ['Tulip garden', 'spring tulips flowers blooms garden gardening may easter'],
    rain: ['April showers', 'spring rain umbrella rainy weather storm clouds forecast'],
    picnic: ['Summer picnic', 'summer park picnic basket lunch june july friends'],
    icecream: ['Ice cream van', 'summer august ice-cream dessert treats van beach'],
    maple: ['Maple leaves', 'autumn fall foliage maple leaves october colours'],
    pumpkin: ['Pumpkin patch', 'autumn fall october halloween pumpkin thanksgiving november'],
    snow: ['First snow', 'winter snow snowfall snowman frost january cold'],
    skating: ['Frozen pond', 'winter frozen ice skating skates rink february'],
    festive: ['Festive lights', 'winter december christmas festive holiday holidays presents gifts tree'],
  },
  City: {
    skyline: ['City skyline', 'city business strategy office startup urban buildings downtown skyline'],
    clock: ['Clock tower', 'clock planning schedule calendar deadlines time agenda weekly daily today'],
    books: ['Public library', 'books reading book library list study literature learning notes research'],
    cafe: ['Corner café', 'coffee tea cafe breakfast meetup meetings meeting chat catchup'],
    museum: ['Museum steps', 'museum history culture exhibition archive collection gallery'],
    market: ['Market stalls', 'shopping groceries list errands market retail sales customers'],
    theatre: ['Picture house', 'cinema film movies theatre entertainment watch screening video'],
    ferris: ['Ferris wheel', 'carnival fair rides fun festival playground kids children'],
    park: ['Park bench', 'park break rest mental health relaxation pause quiet walk'],
    bank: ['City bank', 'bank budget quarterly finance financial banking money costs expenses savings investment tax accounts accounting'],
  },
  Journeys: {
    train: ['Coastal railway', 'rail train railway commute travel tickets station'],
    plane: ['Above the clouds', 'flight plane travel flights airport abroad air flying itinerary trip'],
    balloon: ['Hot air balloons', 'balloon dreams vision ideas inspiration brainstorming discovery'],
    bike: ['Cycle path', 'bike bicycles cycling cycle fitness workout exercise sport ride'],
    van: ['Camper van', 'camper van roadtrip travel trip camping weekend holiday'],
    ship: ['Container ship', 'freight shipping logistics cargo supply delivery orders'],
    viaduct: ['Stone viaduct', 'arches railway viaduct architecture engineering infrastructure'],
    road: ['Open highway', 'highway car road driving transport journey commute direction'],
    suspension: ['Suspension bridge', 'bridge network partners connection community san-francisco golden-gate'],
    sign: ['Trail junction', 'signpost crossroads maps directions choices decisions options next-steps'],
  },
  Places: {
    dunes: ['Desert dunes', 'sand sahara desert dunes camel heat morocco'],
    cactus: ['Saguaro sunset', 'saguaro cactus desert mexico arizona southwest succulent'],
    savanna: ['Acacia plains', 'africa savanna grassland safari kenya acacia'],
    pyramids: ['River pyramids', 'egypt nile pyramids ancient archaeology history'],
    bamboo: ['Bamboo grove', 'bamboo asia china green forest garden'],
    terraces: ['Rice terraces', 'rice terraces fields bali vietnam asia farming'],
    castle: ['Hilltop castle', 'hilltop castle medieval fortress fantasy story security protection'],
    canal: ['Canal houses', 'amsterdam dutch canal travel city neighbourhood housing'],
    sauna: ['Lakeside sauna', 'sauna finland lake spa steam recovery rest self-care'],
    reef: ['Coral reef', 'underwater ocean coral reef fish dive diving snorkel swimming'],
  },
  Studio: {
    desk: ['Writing desk', 'desk writing journal notes diary draft blog essay articles editing copy content author'],
    laptop: [
      'Code studio',
      'coding code programming software engineering developer development tech bugs debugging sprint website app api computer',
    ],
    art: ['Garden easel', 'easel art design painting sketch drawing creative creativity illustration colour palette'],
    music: ['Vinyl afternoon', 'music records songs vinyl audio album listening sound playlist podcast'],
    photo: ['Photo walk', 'camera photography photos pictures photo lens memories'],
    kitchen: ['Kitchen window', 'cooking kitchen recipes food meals dinner baking chef meal menu'],
    plants: ['Plant shelf', 'plants houseplants gardening watering seeds habits routine growth'],
    lab: ['Glasshouse lab', 'glasshouse science research experiments testing chemistry biology lab results analysis data'],
    workshop: ['Workshop', 'tools build workshop diy construction making project projects repairs maintenance work'],
    mail: ['Post box', 'mail inbox email messages newsletter communication contacts letters updates feedback'],
  },
  Sky: {
    observatory: ['Observatory', 'stars telescope stargazing astronomy planets space sky saturn night dark cosmos'],
    aurora: ['Northern lights', 'aurora borealis arctic iceland lights polar winter'],
    rocket: ['Lift off', 'rocket launch project product release deployment space mission startup ship'],
    satellite: ['Ground station', 'radio signal satellite communication wifi internet remote technology'],
    comet: ['Meteor shower', 'meteors comet shooting stars wishes dreams universe astronomy'],
    rainbow: ['After the rain', 'rainbow hope pride diversity colour weather happiness'],
    storm: ['Thunderheads', 'lightning thunderstorm storm weather rain issues problems crisis'],
    kites: ['Kite festival', 'kite wind play family children kids summer weekend'],
    eclipse: ['Solar eclipse', 'sun eclipse lunar moon astronomy orbit solar'],
    fireworks: ['Fireworks', 'celebration birthday party events anniversary wedding new-year milestones wins'],
  },
} as const;

export type Collection = keyof typeof collections;
export type SceneId = { [K in Collection]: keyof (typeof collections)[K] }[Collection];
export const scenes = Object.entries(collections).flatMap(([group, items]) =>
  Object.entries(items).map(([id, [name, keywords]]) => ({ id: id as SceneId, name, group: group as Collection, keywords })),
);
export type Scene = (typeof scenes)[number];
const byId = new Map(scenes.map((s) => [s.id, s]));

// Group nearby concepts, in order of visual relevance. A term can belong to
// more than one group. Together "rock" and "pool" point to a rocky shore,
// while "swimming" and "pool" favour the blue lagoon.
const topics: [string, SceneId[]][] = [
  [
    'tide tidal tidepool rockpool pooling intertidal littoral shore shoreline rock rocky cove coastal beachcombing',
    ['arch', 'surf', 'cliff', 'coast', 'reef'],
  ],
  [
    'sea ocean marine coastline estuary saltmarsh mudflat sandbank bay saltwater seaside seashore coast atlantic pacific channel gull seabird headland',
    ['coast', 'sail', 'surf', 'cliff', 'whale', 'arch', 'reef'],
  ],
  ['pool water swimming swim dip bathing watersports aquatic', ['kayak', 'reef', 'arch', 'waterfall', 'fjord', 'surf']],
  ['reef coral shell seashell starfish anemone crab shrimp kelp seaweed mollusc fish snorkelling diving octopus', ['reef', 'arch', 'whale']],
  ['surf wave swell windsurfing surfing paddleboarding', ['surf', 'kayak', 'sail']],
  ['beach sand island tropical sunshine holiday vacation resort summer', ['palm', 'surf', 'icecream', 'pier']],
  ['boat boating yacht marina sailor nautical harbour harbor sailing voyage', ['sail', 'harbour', 'ship']],
  ['lake lakeside loch reservoir wetland marshland pond marsh reed freshwater kayaking canoeing', ['kayak', 'fjord', 'sauna', 'skating']],
  ['brook creek river riverbank stream rapids flowing riverside rivers waterfall', ['waterfall', 'bridge', 'kayak']],
  ['bird birdwatching birding feather wing migration nesting nest robin sparrow finch eagle ornithology', ['cliff', 'valley', 'coast', 'deer']],
  ['wildlife animal habitat ecology species mammal fauna woodland', ['deer', 'fungi', 'savanna']],
  ['forage foraging fieldwork specimen botany biodiversity fungi fungus mushroom', ['fungi', 'lab', 'plants']],
  ['tree forest woods woodland pine conifer evergreen forestry hiking trail wilderness', ['valley', 'redwood', 'birches']],
  ['leaf leaves foliage leafy canopy oak wood timber', ['maple', 'birches', 'redwood']],
  [
    'meadow hedgerow wildflower flower floral garden bloom blooming petal blossom bee pollinator butterfly spring',
    ['tulips', 'blossom', 'sunflower', 'lavender'],
  ],
  ['plant planting grow seed gardening horticulture allotment houseplant herb vegetable', ['plants', 'tulips', 'orchard']],
  ['farm rural countryside field crop agriculture farming pasture meadow', ['farm', 'sheep', 'hay', 'mill']],
  ['autumn autumnal fall harvest pumpkin halloween october thanksgiving', ['maple', 'pumpkin', 'hay', 'orchard']],
  ['summer summertime picnic warm sunshine sunny outdoors', ['picnic', 'sunflower', 'icecream', 'palm']],
  ['winter wintry snow snowy snowing freezing frost frosty blizzard cold ice icy', ['snow', 'skating', 'festive', 'glacier', 'aurora']],
  ['mountain mountainside alpine ridge hill summit peak altitude climb climbing hiking trek trekking', ['summit', 'pass', 'tent', 'gondola']],
  [
    'night midnight nocturnal evening darkness dusk stargazing star constellation milky galaxy universe astronomy',
    ['observatory', 'comet', 'aurora'],
  ],
  ['weather forecast clouds drizzle downpour rainy raining rain rainfall monsoon', ['rain', 'storm', 'rainbow']],
  ['sunrise sunset dawn twilight golden horizon desert', ['cactus', 'dunes', 'savanna']],
  ['walking walks walk hiking path wayfinding exploring explore route ramble map', ['sign', 'bridge', 'pass', 'valley']],
  ['trip tourism tourist journey travel travelling traveling itinerary destination holiday vacation tour passport', ['plane', 'train', 'van']],
  ['japan japanese kyoto tokyo osaka temple shrine', ['pagoda', 'blossom', 'bamboo']],
  ['meeting team catchup colleague conversation interview chat discussion standup onboarding', ['cafe', 'suspension', 'skyline']],
  [
    'read reading bookshelf novel fiction author book literature bibliography study education school university course lesson homework',
    ['books', 'desk', 'museum'],
  ],
  ['write writing journal journaling essay writer notes note notebook diary publishing blog documentation', ['desk', 'books']],
  ['design art artist gallery draw drawing creative sketch sketching paint painting colour color style visual', ['art', 'museum', 'photo']],
  [
    'coding code programming developer software computer laptop git github bug debug app deployment website database algorithm javascript python',
    ['laptop', 'workshop', 'rocket'],
  ],
  ['launch product release ship shipping rollout deploy deployment roadmap', ['rocket', 'coast', 'ship']],
  ['business startup company management operations corporate strategy work job career client', ['skyline', 'workshop', 'bank']],
  [
    'money finance financial budget budgeting expense bills saving investing investment revenue invoice payment cost tax cash price pension',
    ['bank', 'market'],
  ],
  ['project build repair maintenance setup task todo chores checklist making tools renovation', ['workshop', 'sign']],
  [
    'plan planning calendar organise organize agenda week weekly month monthly quarterly schedule deadline review goals today tomorrow',
    ['clock', 'sign', 'summit'],
  ],
  ['health wellness sleep relax relaxation mindfulness mindful meditation balance focus therapy', ['cairn', 'sauna', 'park']],
  ['fitness exercise workout gym running run training cycling marathon sport', ['bike', 'summit', 'road']],
  ['cook recipe meal lunch breakfast dinner food baking bake bread nutrition kitchen ingredients', ['kitchen', 'cafe', 'picnic']],
  ['home family household house neighbourhood housing property moving', ['cottage', 'cabin', 'canal']],
  ['event celebrate celebration party birthday anniversary wedding gathering', ['fireworks', 'ferris', 'kites']],
  [
    'science research experiment data statistics analytics analysis testing hypothesis biology chemistry physics',
    ['lab', 'observatory', 'books'],
  ],
];

function words(text: string): string[] {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

function singular(term: string) {
  if (term.endsWith('ies') && term.length > 4) return term.slice(0, -3) + 'y';
  if (/(ches|shes|xes|sses)$/.test(term)) return term.slice(0, -2);
  if (term.length > 3 && /[^sui]s$/.test(term)) return term.slice(0, -1);
  return term;
}

const modifiers = new Set('weekend list plan note guide walk walking life idea review update routine weekly monthly checklist'.split(' '));
const descriptors = new Set('light blue white green pink yellow purple still hot'.split(' '));
const timesOfDay = new Set('dawn sunrise sunset twilight evening dusk night midnight'.split(' '));
const filler = new Set('a an and as at be by for from in into is it me my of on or our the this to us we with your'.split(' '));
const titles = new Map<string, Map<SceneId, number>>();
const picker = new Map<string, Map<SceneId, number>>();
const names = new Map<string, Scene>();
let longestPhrase = 1;

function add(target: typeof titles, term: string, id: SceneId, weight: number) {
  const matches = target.get(term) ?? new Map<SceneId, number>();
  matches.set(id, Math.max(weight, matches.get(id) ?? 0));
  target.set(term, matches);
}

// A fragment like “first” finds First snow in the picker. Only the full
// name or an independent subject like “snow” can suggest it for a heading.
// Hyphenated keywords keep phrases like “new year” together in the same way.
function register(text: string, id: SceneId, weight: number) {
  const parts = words(text).map(singular);
  longestPhrase = Math.max(longestPhrase, parts.length);
  add(titles, parts.join(' '), id, weight);
  for (const part of parts) add(picker, part, id, parts.length > 1 ? 8 : weight);
}
for (const scene of scenes) {
  names.set(words(scene.name).join(' '), scene);
  register(scene.name, scene.id, 13);
  for (const keyword of scene.keywords.split(' ')) register(keyword, scene.id, 9);
  register(scene.group, scene.id, 4);
}
for (const [terms, ids] of topics) {
  for (const term of words(terms)) ids.forEach((id, i) => register(term, id, i === 0 ? 10 : 8 - i));
}

function subjects(tokens: string[]) {
  const terms: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    // Match the longest phrase before removing filler, so “End of the pier” stays intact.
    let term = tokens[i];
    for (let n = Math.min(longestPhrase, tokens.length - i); n > 1; n--) {
      const phrase = tokens.slice(i, i + n).join(' ');
      if (titles.has(phrase)) {
        term = phrase;
        i += n - 1;
        break;
      }
    }
    if (filler.has(term)) continue;
    // In “field notes” and “field guide”, field describes the document, not farmland.
    if (term === 'field' && (tokens[i + 1] === 'note' || tokens[i + 1] === 'guide')) continue;
    // Treat “sea shells” and “seashells” alike when the compound is known.
    if (i + 1 < tokens.length && titles.has(term + tokens[i + 1])) term += tokens[++i];
    if (!modifiers.has(term) && !descriptors.has(term)) terms.push(term);
  }
  // “Dawn” alone can suggest a sunrise. With a known setting, keep all the
  // alternatives relevant too, in case the page already uses the best match.
  return terms.some(term => titles.has(term) && !timesOfDay.has(term))
    ? terms.filter(term => !timesOfDay.has(term))
    : terms;
}

// Heading matches accumulate across concepts. Search requires every word,
// with prefix matching for partial input. Rare terms carry more weight.
function rank(text: string, search: boolean) {
  const all = words(text);
  const exact = names.get(all.join(' '));
  const tokens = search
    ? all.filter((w) => !filler.has(w) || all.length === 1).map(singular)
    : subjects(all.map(singular));
  const query = [...new Set(tokens)];
  if (!query.length) return search ? scenes : [];
  const source = search ? picker : titles;
  const hasSubject = search && query.some((w) => !modifiers.has(w) && picker.has(w));
  const scores = new Map<SceneId, number>();
  let first = true;
  for (const term of query) {
    if (hasSubject && modifiers.has(term)) continue;
    const matches = new Map(source.get(term));
    const specificity = 1 + 1 / Math.max(1, matches.size);
    if (search) {
      for (const [key, ids] of picker) {
        if (key.startsWith(term)) for (const id of ids.keys()) if (!matches.has(id)) matches.set(id, 2);
      }
      for (const id of scores.keys()) if (!matches.has(id)) scores.delete(id);
    }
    for (const [id, weight] of matches) {
      if (!search || first || scores.has(id)) scores.set(id, (scores.get(id) ?? 0) + weight * specificity);
    }
    first = false;
  }
  if (exact) scores.set(exact.id, Infinity);
  return [...scores].sort((a, b) => b[1] - a[1]).map(([id]) => byId.get(id)!);
}

export const searchScenes = (query: string) => rank(query, true);
export const suggestedScenes = (heading: string) => rank(heading, false);
export function resolveScene(value: string, heading: string): Scene {
  return byId.get(value as SceneId) ?? suggestedScenes(heading)[0] ?? scenes[0];
}
