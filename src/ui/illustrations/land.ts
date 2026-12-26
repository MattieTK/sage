import { at, circle, line, path, pine, rect, repeat, type Drawing, type Paint } from './kit.ts';

// Layered country backgrounds. Keep the horizon continuous beyond the scene’s
// focal point, even where the edge usually fades into the title.
const hills = (p: Paint) =>
  path(p.far, 'M0 68Q110 26 203 55T332 53Q372 37 400 47V100H0Z') + path(p.mid, 'M0 92Q112 64 167 69Q251 39 298 60T400 67V100H0Z');
const meadow = (p: Paint) => hills(p) + path(p.near, 'M0 100Q85 68 190 82T323 76Q364 65 400 69V100Z');
const water = (p: Paint, y: number) =>
  rect(p.water, 0, y, 400, 100 - y) +
  at(262, y, line(p.light, 'M-56 6h15m8 10h10M-4 3h35M5 6h14m5 0h11M1 9h15m-7 4h19m-24 4h9m2 4h6m-7 3h3m38-7h14m34-6h23', 1.3, 0.6));
const poplars = (p: Paint, x: number, y: number, scale = 1) =>
  at(x, y, path(p.ink, 'M-2 0v-6Q-10-7 0-32Q10-7 1-6V0ZM9 0v-5Q3-6 10-24Q18-6 11-5V0ZM17 0v-6Q12-7 18-19Q26-7 19-6V0Z'), scale);
const canopy = (color: string) =>
  path(color, 'M-34-39Q-46-55-29-57Q-30-68-17-66Q-5-80 10-66Q29-70 29-56Q45-52 34-39Q39-27 21-28Q13-20 0-26Q-17-22-22-29Q-36-27-34-39Z');
const tree = (p: Paint, leaves: string) =>
  canopy(leaves) + path(p.ink, 'M-7 0Q-2-4-3-25L-19-45L-4-32L-6-56L1-35L10-49L3-29L24-42L4-23Q2-7 9 0Z');
const fence = (p: Paint, x: number, y: number, n: number) =>
  at(x, y, rect(p.ink, 0, -9, n * 13, 2) + rect(p.ink, 0, -4, n * 13, 2) + repeat(n + 1, (i) => rect(p.ink, 13 * i, -12, 3, 13, 1)));
const specks = (color: string, count: number, y: number, spread: number) =>
  repeat(count, (i) => circle(color, 212 + ((i * 73) % 188), y + ((i * 13) % spread), 0.7 + (i % 4) * 0.27, 0.78));
const scarlet = (p: Paint) => (p.dark ? '#b65150' : '#d14739');
const peach = (p: Paint) => (p.dark ? '#d1969d' : '#ffcdc4');
const fireflies = (p: Paint) => (p.dark ? specks(p.light, 10, 56, 28) : '');
const birds = (p: Paint) => (p.dark ? '' : line(p.near, 'M223 30q4 0 7 4q1-5 7-5M239 41q3 0 5 3q1-3 5-4', 1.4));

function sunflower(p: Paint) {
  return (
    path(p.ink, 'M-2 0V-12Q-19-12-18-26Q-9-27-2-17V-40H2V-23Q7-34 18-32Q19-18 2-18V0Z') +
    repeat(12, (i) => at(0, -44, path(p.gold, 'M0 0Q-10-14 0-19Q10-14 0 0'), 1, i * 30)) +
    circle(p.ink, 0, -44, 9) +
    circle(p.near, -2, -46, 5)
  );
}
function sheep(p: Paint) {
  return (
    line(p.ink, 'M-7-8V0M6-8V0', 2.5) +
    path(p.paper, 'M-12-9Q-15-16-9-16Q-7-21 0-18Q5-22 8-17Q15-17 12-10Q14-4 5-5Q1-1-4-5Q-11-2-12-9Z') +
    path(p.ink, 'M10-13Q1-17 8-18Q11-20 15-18Q23-19 16-14L15-9Q11-6 10-13Z') +
    circle(p.paper, 13, -15, 0.9)
  );
}
function turbine(p: Paint, x: number, y: number, scale: number, angle: number) {
  return at(
    x,
    y,
    path(p.paper, 'M-2 0L-1-50H1L2 0Z') +
      repeat(3, (i) => at(0, -50, path(p.paper, 'M0 0L-2-13L1-38L2-11Z'), 1, angle + 120 * i)) +
      circle(p.dark ? scarlet(p) : p.near, 0, -50, 2.5),
    scale,
  );
}
function bale(p: Paint, x: number, y: number, scale: number) {
  return at(
    x,
    y,
    rect(p.near, -20, -22, 22, 22, 3) + circle(p.gold, 1, -11, 11) + line(p.near, 'M0-11Q4-15 5-10C6-1-10-4-6-14Q-3-23 6-17M-13-21V-2', 1.3),
    scale,
  );
}

export const land = {
  farm: {
    palette: 'gold',
    draw: (p) =>
      hills(p) +
      poplars(p, 289, 72, 0.83) +
      path(p.paper, 'M359 68V38Q369 20 379 38V68Z') +
      path(p.ink, 'M357 38Q369 16 381 38Z') +
      path(scarlet(p), 'M308 69V48L317 33L328 28H353L365 48V69Z') +
      path(p.ink, 'M306 48L315 32L327 26H355L368 48H346L338 35L327 30L318 35L311 48ZM347 48H365V69H347Z') +
      rect(p.paper, 315, 48, 24, 21) +
      rect(scarlet(p), 317, 50, 20, 19) +
      line(p.paper, 'M317 50L337 69M317 69L337 50', 2) +
      path(p.light, 'M323 37H331V44H323ZM351 53H356V60H351Z') +
      path(p.near, 'M0 81Q124 98 275 72Q348 65 400 68V100H0Z') +
      path(p.gold, 'M166 100L305 71L209 100ZM246 100L314 71L275 100ZM305 100L323 71L334 100ZM363 100L330 71L396 100Z') +
      fence(p, 354, 83, 4) +
      birds(p),
  },
  mill: {
    palette: 'mint',
    draw: (p) =>
      hills(p) +
      poplars(p, 369, 70, 0.9) +
      path(p.paper, 'M312 77L320 34H346L354 77Z') +
      path(p.ink, 'M315 35Q333 6 351 35Z M328 78V65Q333 59 338 65V78Z') +
      rect(p.light, 337, 46, 5, 7) +
      line(p.ink, 'M312 56H354M314 53H352M314 52V57M352 52V57', 1.6) +
      repeat(4, (i) =>
        at(
          333,
          34,
          rect(p.ink, -1, -39, 2, 39) + rect(p.accent, 1, -39, 6, 29) + path(p.paper, 'M2-38H6V-31H2ZM2-29H6V-22H2ZM2-20H6V-13H2Z'),
          1,
          36 + 90 * i,
        ),
      ) +
      circle(p.gold, 333, 34, 4) +
      birds(p) +
      path(p.near, 'M0 100V81Q131 65 209 79T400 70V100Z') +
      path(p.water, 'M152 100Q353 84 292 77Q318 81 400 82Q271 87 251 100Z'),
  },
  sunflower: {
    palette: 'gold',
    draw: (p) =>
      meadow(p) +
      specks(p.gold, 35, 76, 15) +
      at(284, 97, sunflower(p), 0.74, -9) +
      at(383, 103, sunflower(p), 1.1, 5) +
      at(335, 108, sunflower(p), 1.5, -8) +
      fireflies(p),
  },
  vineyard: {
    palette: 'rose',
    draw: (p) =>
      hills(p) +
      poplars(p, 302, 59, 0.9) +
      poplars(p, 370, 54, 1.3) +
      rect(p.paper, 326, 39, 34, 22) +
      path(p.accent, 'M319 40L330 30H356L365 40Z') +
      rect(p.ink, 331, 35, 14, 28) +
      path(p.paper, 'M328 36L338 26L348 36Z') +
      path(p.light, 'M336 41H340V46H336ZM350 44H355V50H350Z') +
      path(p.gold, 'M0 100Q197 57 400 52V100Z') +
      repeat(9, (i) => path(i % 2 ? p.near : p.ink, 'M' + (265 + i * 13) + ' 57l' + (i * 21 - 119) + ' 43h26L' + (269 + i * 13) + ' 57Z')) +
      fence(p, 363, 92, 3),
  },
  orchard: {
    palette: 'mint',
    draw: (p) => {
      const apple =
        tree(p, p.near) +
        [
          [-27, -38],
          [-21, -53],
          [-9, -46],
          [-4, -61],
          [10, -56],
          [19, -41],
          [28, -50],
          [10, -33],
        ]
          .map(([x, y]) => circle(scarlet(p), x, y, 3.7) + circle(peach(p), x - 1, y - 1, 0.92))
          .join('');
      return (
        meadow(p) +
        at(240, 78, apple, 0.38) +
        at(278, 83, apple, 0.57) +
        at(389, 78, apple, 0.81) +
        at(335, 93, apple, 1.22) +
        path(p.gold, 'M290 83H313L311 97H292Z') +
        line(p.ink, 'M291 86H312M292 91H311') +
        repeat(3, (i) => circle(scarlet(p), 295 + i * 7, 82 - (i % 2) * 3, 4)) +
        circle(scarlet(p), 360, 92, 4) +
        fireflies(p)
      );
    },
  },
  sheep: {
    palette: 'pine',
    draw: (p) =>
      meadow(p) +
      fence(p, 210, 72, 6) +
      at(389, 74, tree(p, p.ink), 0.69) +
      at(285, 83, sheep(p), 0.66) +
      at(318, 87, sheep(p), 1.4) +
      at(369, 94, sheep(p), 1.02) +
      path(p.ink, 'M0 100Q135 67 247 90T400 93V100Z') +
      specks(p.gold, 14, 92, 7),
  },
  wind: {
    palette: 'ocean',
    draw: (p) =>
      hills(p) +
      turbine(p, 236, 76, 0.48, 0) +
      turbine(p, 286, 76, 0.65, 40) +
      turbine(p, 383, 77, 0.71, 16) +
      turbine(p, 335, 79, 0.96, -16) +
      path(p.near, 'M0 100Q120 68 206 77T400 74V100Z') +
      path(p.ink, 'M244 100Q339 93 400 77V100Z'),
  },
  hay: {
    palette: 'gold',
    draw: (p) =>
      hills(p) +
      poplars(p, 354, 60, 1.2) +
      path(p.gold, 'M0 100Q199 68 400 56V100Z') +
      line(p.near, 'M203 100L319 64M257 100L341 62M330 100L365 61M390 100L380 63', 1, 0.55) +
      bale(p, 299, 73, 0.65) +
      bale(p, 385, 77, 0.8) +
      bale(p, 331, 95, 1.42) +
      path(p.ink, 'M361 100L356 86L364 96L367 80L371 96L382 82L377 97L396 86L391 99Z'),
  },
  cottage: {
    palette: 'pine',
    draw: (p) =>
      meadow(p) +
      at(380, 75, tree(p, p.ink), 0.82) +
      fence(p, 232, 81, 6) +
      rect(p.paper, 306, 49, 60, 30) +
      rect(p.ink, 351, 22, 8, 19) +
      line(p.paper, 'M355 19Q365 14 351 12T336 5', 3, 0.5) +
      path(p.gold, 'M299 53L311 29Q343 26 359 28L372 53Z') +
      path(p.ink, 'M299 53L320 34L340 53ZM314 79V61Q320 55 326 61V79Z') +
      path(p.dark ? p.light : p.near, 'M340 58H347V67H340ZM352 58H359V67H352Z') +
      (p.dark ? circle(p.light, 349, 63, 16, 0.14) : '') +
      path(p.mid, 'M266 100Q273 85 320 79Q300 87 303 100Z') +
      specks(peach(p), 20, 85, 14),
  },
  lavender: {
    palette: 'plum',
    draw: (p) =>
      hills(p) +
      poplars(p, 330, 63, 1.4) +
      poplars(p, 364, 63, 0.85) +
      path(p.near, 'M0 100Q260 40 400 62V100Z') +
      repeat(8, (i) =>
        path(
          i % 2 ? p.mid : p.dark ? '#8462ac' : '#b28bc7',
          'M' + (291 + i * 9) + ' 61q' + (i * 15 - 80) + ' 9 ' + (i * 26 - 132) + ' 39h28Q' + (251 + i * 24) + ' 73 ' + (294 + i * 9) + ' 61Z',
        ),
      ) +
      repeat(10, (i) =>
        at(337 + i * 7, 100, line(p.ink, 'M0 0V-15') + rect('#d8c7fc', -1.5, -24, 3, 14, 1.5), 0.6 + (i % 4) * 0.25, (i - 4) * 7),
      ) +
      fireflies(p),
  },

  blossom: {
    palette: 'rose',
    draw: (p) =>
      hills(p) +
      water(p, 66) +
      path(p.ink, 'M0 100Q270 99 313 82Q360 72 400 73V100Z') +
      at(348, 83, tree(p, peach(p)), 1.16) +
      repeat(10, (i) => circle(p.paper, 320 + ((i * 23) % 58), 18 + ((i * 11) % 24), 3 + (i % 4), 0.52)) +
      specks(peach(p), 27, 42, 47) +
      line(peach(p), 'M283 87h9m-7 4h4m-26-14h8m-41 10h6', 2),
  },
  tulips: {
    palette: 'mint',
    draw: (p) =>
      meadow(p) +
      specks(peach(p), 24, 72, 14) +
      repeat(9, (i) =>
        at(
          227 + 22 * i,
          102,
          path(p.ink, 'M-1 0Q-13-8-12-23L-1-8V-37H1V-15L11-28Q13-10 1 0Z') +
            path([scarlet(p), p.gold, peach(p)][i % 3], 'M-8-51L-3-46L0-53L4-46L8-52Q11-32 0-32Q-10-32-8-51Z') +
            path(p.paper, 'M-6-46L3-33Q-7-34-6-46Z', 0.34),
          [0.45, 0.67, 0.51, 0.98, 1.25, 0.86, 1.55, 1.02, 1.24][i],
          i % 2 ? 9 : -8,
        ),
      ),
  },
  rain: {
    palette: 'ocean',
    sky: false,
    draw: (p) =>
      path(p.far, 'M0 0H400V24Q370 44 352 27Q322 36 307 15Q277 31 246 20Q182 40 0 12Z') +
      hills(p) +
      water(p, 72) +
      poplars(p, 374, 78, 1.12) +
      at(
        327,
        77,
        line(p.ink, 'M-10-7Q-8 4 0-2V-61', 3) +
          path(scarlet(p), 'M-35-30Q-28-57 0-57Q28-57 35-30Q27-36 17-30Q10-37 0-30Q-8-36-17-30Q-26-36-35-30Z') +
          path(p.gold, 'M-17-30Q-15-50 0-57Q-2-48 0-30Q-8-36-17-30ZM17-30Q15-50 0-57Q28-57 35-30Q27-36 17-30Z'),
        1,
        13,
      ) +
      path(scarlet(p), 'M298 97L319 81H325L314 97ZM328 97L330 81H334L342 97Z', 0.56) +
      repeat(33, (i) => line(p.paper, 'M' + (200 + ((i * 57) % 214)) + ' ' + ((i * 39) % 94) + 'l-4 8', 1, 0.69)),
  },
  picnic: {
    palette: 'mint',
    draw: (p) =>
      meadow(p) +
      at(396, 82, tree(p, p.ink), 1.44) +
      path(scarlet(p), 'M261 96L308 72H384L369 96Z') +
      line(p.paper, 'M280 86H375M270 92H372M294 79H379M303 96L335 73M281 96L321 72M329 96L349 73M351 96L365 73', 3, 0.6) +
      line(p.ink, 'M322 64Q338 30 354 64', 3) +
      rect(p.gold, 316, 62, 43, 21, 5) +
      line(p.near, 'M317 67H358M317 74H358M325 68V81M334 68V81M342 68V81M350 68V81', 1.6, 0.67) +
      at(346, 65, rect(p.paper, -4, -27, 9, 28, 5) + line(p.mid, 'M-3-23L1-19M-3-15L1-11'), 1, 26) +
      circle(scarlet(p), 312, 82, 6) +
      circle(p.gold, 305, 86, 4) +
      fireflies(p),
  },
  icecream: {
    palette: 'rose',
    draw: (p) =>
      water(p, 60) +
      path(p.gold, 'M0 100L0 85Q240 94 400 70V100Z') +
      rect(p.paper, 285, 40, 74, 42, 7) +
      path(peach(p), 'M285 67H357V46H370L385 65V82H285Z') +
      path(p.ink, 'M294 46H350V65H294ZM361 50H368L379 64H361Z') +
      repeat(7, (i) => rect(i % 2 ? p.paper : scarlet(p), 294 + 8 * i, 42, 8, 10, 2)) +
      repeat(4, (i) => circle([peach(p), p.gold, p.mid, p.light][i], 300 + 10 * i, 64, 4)) +
      repeat(2, (i) => circle(p.ink, 303 + i * 64, 82, 9) + circle(p.paper, 303 + i * 64, 82, 4)) +
      path(p.gold, 'M312 24H334L323 42Z') +
      circle(p.paper, 323, 19, 11) +
      circle(scarlet(p), 323, 8, 4) +
      (p.dark ? line(p.light, 'M385 70L400 66V78Z', 2) : ''),
  },
  maple: {
    palette: 'gold',
    draw: (p) =>
      meadow(p) +
      at(300, 80, tree(p, p.gold), 0.66) +
      at(390, 78, tree(p, p.accent), 0.92) +
      at(343, 88, tree(p, scarlet(p)), 1.12) +
      repeat(17, (i) =>
        at(
          244 + ((i * 29) % 155),
          44 + ((i * 13) % 54),
          path(i % 2 ? scarlet(p) : p.gold, 'M-1 4L-6 1L-3 0L-4-3L-1-2L0-6L2-2L4-3L3 0L6 1L1 4V7H0V4Z'),
          0.55 + (i % 3) * 0.25,
          i * 17,
        ),
      ),
  },
  pumpkin: {
    palette: 'plum',
    draw: (p) => {
      const gourd =
        line(p.ink, 'M0-32Q3-40 10-40', 4) +
        rect(p.dark ? '#ae5134' : '#e86e28', -24, -34, 48, 34, 16) +
        rect(p.dark ? '#d66c36' : '#f9a040', -13, -36, 26, 37, 13);
      return (
        meadow(p) +
        fence(p, 257, 69, 12) +
        at(290, 86, gourd, 0.63, -8) +
        at(383, 90, gourd, 0.79, 7) +
        at(
          335,
          93,
          gourd + path(p.dark ? '#ffed98' : p.ink, 'M-14-18L-10-27L-5-18ZM5-18L10-27L14-18ZM-14-14L-7-11L-5-13L1-10L7-13L9-11L14-14Q0 3-14-14Z'),
          1.33,
        ) +
        path(p.ink, 'M254 100Q278 77 298 99Q302 87 314 90Q314 96 311 100ZM354 100Q376 78 400 97V100Z')
      );
    },
  },
  snow: {
    palette: 'ice',
    draw: (p) =>
      hills(p) +
      pine(p.near, 282, 76, 48) +
      pine(p.ink, 384, 84, 75) +
      pine(p.mid, 302, 79, 29) +
      path(p.paper, 'M0 100Q165 62 271 74T400 72V100Z') +
      line(p.ink, 'M301 46L329 63M349 61L369 43M363 48V41M309 50L307 41', 2) +
      circle('#f1f5fb', 338, 68, 21) +
      circle('#f1f5fb', 338, 38, 14) +
      path(p.ink, 'M320 27H327V13H348V27H355V31H320Z') +
      path(scarlet(p), 'M324 46H352V52H347L355 68H348L340 52H324Z') +
      path('#ef8b36', 'M335 38V43L318 42Z') +
      circle(p.ink, 330, 36, 1.5) +
      circle(p.ink, 340, 36, 1.5) +
      repeat(3, (i) => circle(p.ink, 335, 60 + i * 8, 2)) +
      specks('#fff', 29, 2, 85),
  },
  skating: {
    palette: 'ice',
    draw: (p) =>
      hills(p) +
      repeat(8, (i) => pine(p.near, 224 + 26 * i, 63, 20 + ((i * 17) % 33))) +
      water(p, 60) +
      path(p.paper, 'M0 100V60H400Q318 62 356 71Q260 64 240 83T353 94L400 75V100Z') +
      line(p.paper, 'M252 93C285 89 309 94 324 84S289 74 300 84S356 88 335 79', 1.5) +
      at(
        332,
        79,
        line(p.ink, 'M0 0L-5-13L0-23L-14-14L-27-18M-18-17L3-31L16-29L23-35', 3) +
          path(scarlet(p), 'M-13-20L0-36L7-31L2-19Z') +
          circle(p.ink, 6, -40, 5) +
          path(p.gold, 'M0-40Q4-53 12-43ZM4-34L-23-39L-13-33Z') +
          line(p.paper, 'M-5 2H5M-29-23L-26-14', 2),
      ),
  },
  festive: {
    palette: 'pine',
    draw: (p) =>
      hills(p) +
      pine(p.mid, 292, 77, 42) +
      pine(p.near, 387, 74, 54) +
      path(p.paper, 'M0 100Q317 85 400 69V100Z') +
      pine(p.ink, 337, 91, 75) +
      path(p.gold, 'M337 6L340 14L349 14L342 19L345 28L337 22L329 28L332 19L325 14L334 14Z') +
      repeat(3, (i) =>
        at(
          337,
          43 + i * 16,
          line(p.gold, 'M-10-4Q0 3 10-4') +
            repeat(5, (j) => circle([p.light, scarlet(p), peach(p)][(i + j) % 3], -9 + j * 4.5, -3 + Math.sin(j * 0.8) * 3, 1.5)),
          0.86 + i * 0.48,
        ),
      ) +
      rect(scarlet(p), 297, 78, 23, 18, 1) +
      rect(p.gold, 306, 78, 4, 18) +
      rect(p.gold, 353, 68, 23, 22, 1) +
      rect(scarlet(p), 362, 68, 4, 22) +
      specks(p.paper, 22, 0, 71),
  },

  dunes: {
    palette: 'clay',
    draw: (p) => {
      const camel =
        path(
          p.ink,
          'M-17-15L-22-9L-18-18L-10-21Q-4-36 4-22L10-19L16-33L23-32L25-28L19-28L14-15L10-13L15 0H12L6-12L3 0H1L3-12H-9L-7 0H-10L-13-12L-18 0H-21Z',
        ) + path(p.gold, 'M-9-20H5L2-15H-7Z');
      return (
        path(p.far, 'M0 57Q150 52 230 67Q284 57 312 46Q371 64 400 60V100H0Z') +
        path(p.mid, 'M240 90Q309 59 312 46Q371 64 400 60V100Z') +
        path(p.near, 'M0 100Q210 39 280 78Q334 60 400 81V100Z') +
        at(297, 76, camel, 0.52, -6) +
        at(341, 71, camel, 0.87) +
        path(p.ink, 'M0 100Q204 77 263 96Q317 106 400 72V100Z')
      );
    },
  },
  cactus: {
    palette: 'clay',
    draw: (p) => {
      const saguaro =
        line(p.ink, 'M0 0V-66M0-28Q-19-28-19-40V-47M0-20Q14-20 14-30V-42', 9) +
        line(p.accent, 'M-3-14V-65M-21-46V-38', 1.45, 0.7) +
        circle(p.gold, 15, -46, 3);
      return (
        path(p.far, 'M0 55H219L238 43L243 24H250L256 45L266 52H298L309 34H330L339 55H400V100H0Z') +
        path(p.mid, 'M0 100Q225 48 400 60V100Z') +
        at(287, 82, saguaro, 0.55) +
        at(384, 87, saguaro, 0.72) +
        at(340, 91, saguaro, 1.07) +
        path(p.near, 'M0 100Q144 96 282 81L351 91L400 72V100Z') +
        path(p.ink, 'M276 100L268 91L281 95L278 81L286 93L297 85L291 100ZM372 100L380 87L389 84L400 85V100Z')
      );
    },
  },
  savanna: {
    palette: 'gold',
    draw: (p) => {
      const acacia =
        path(p.ink, 'M-9 0Q-1-7-5-31L-33-49L-4-37L-12-54L0-40L25-61L6-38L33-48L4-31Q-1-9 8 0Z') +
        path(p.ink, 'M-42-45Q-62-46-43-53Q-42-61-21-57Q-12-68 5-63Q23-72 36-60Q62-59 53-52Q56-44 33-47Q8-42-3-52Q-20-43-42-45Z');
      return (
        hills(p) +
        at(219, 77, acacia, 0.38) +
        at(384, 75, acacia, 0.42) +
        at(339, 87, acacia) +
        birds(p) +
        path(p.near, 'M0 100Q167 64 278 77Q327 90 400 73V100Z') +
        repeat(22, (i) => at(222 + i * 9, 100, path(p.ink, 'M0 0L-3-11L1-4L4-17L3-3L9-8L5 0Z'), 0.36 + (i % 5) * 0.17))
      );
    },
  },
  pyramids: {
    palette: 'gold',
    draw: (p) => {
      const pyramid = path(p.mid, 'M-50 0L0-58L44 0Z') + path(p.near, 'M0-58L44 0H18Z') + path(p.paper, 'M0-58L8-47H-9Z', 0.58);
      return (
        path(p.far, 'M0 65L198 54L400 60V100H0Z') +
        at(272, 67, pyramid, 0.55) +
        at(381, 67, pyramid, 0.68) +
        at(331, 70, pyramid, 1) +
        path(p.ink, 'M0 78L160 64L302 71L400 66V100H0Z') +
        water(p, 74) +
        path(p.paper, 'M300 92L320 65L316 92Z') +
        path(p.ink, 'M296 92H330L322 96H302Z') +
        at(
          386,
          102,
          path(
            p.ink,
            'M-5 0L-4-49L4 0ZM-4-46Q-30-49-25-25Q-18-41-4-46Q-20-59-34-44Q-27-63-4-49Q-18-69 2-74Q-7-65-4-49Q7-65 24-55Q8-56-2-46Q22-49 21-31Q11-44-4-46Z',
          ),
        )
      );
    },
  },
  bamboo: {
    palette: 'mint',
    draw: (p) =>
      hills(p) +
      repeat(13, (i) => at(210 + 16 * i, 106, rect(i % 2 ? p.mid : p.far, -4, -128, 8, 128), 1, (i % 3) * 9 - 12)) +
      repeat(6, (i) =>
        at(
          222 + 36 * i,
          108,
          rect(i % 2 ? p.ink : p.near, -7, -126, 14, 126) +
            line(p.paper, 'M-5 0V-120', 1, 0.42) +
            repeat(4, (j) =>
              at(
                0,
                -18 - 28 * j,
                rect(p.mid, -8, -1, 16, 3, 2) +
                  ((i + j) % 3 ? '' : path(p.ink, 'M0 0Q11-12 34-7Q20-2 0 0Q22 3 20 19Q8 12 0 0Q-23-4-25-19Q-10-17 0 0Z')),
              ),
            ),
          1,
          [6, -4, 12, 0, -15, 7][i],
        ),
      ) +
      path(p.ink, 'M0 100Q222 73 268 98T400 78V100Z') +
      (p.dark ? specks(p.light, 13, 18, 75) : ''),
  },
  terraces: {
    palette: 'mint',
    draw: (p) =>
      path(p.far, 'M0 67L157 50L199 28L240 48L275 50L316 28L340 37L378 16L400 34V100H0Z') +
      path(p.mid, 'M0 61Q94 21 219 64Q293 43 338 55Q365 27 400 35V100H0Z') +
      repeat(6, (i) =>
        at(
          0,
          i * 8,
          path(i % 2 ? p.near : p.ink, 'M0 55Q170 36 234 58Q355 63 400 42V100H0Z') +
            path(i % 2 ? p.water : p.far, 'M0 55Q170 36 234 58Q355 63 400 42V47Q325 67 234 60Q130 39 0 60Z'),
        ),
      ) +
      rect(p.gold, 325, 41, 25, 13) +
      path(p.ink, 'M317 42L336 29L357 42ZM332 54V46H340V54Z') +
      poplars(p, 359, 50, 0.7),
  },
  castle: {
    palette: 'plum',
    draw: (p) => {
      const turret = rect(p.paper, -9, -39, 18, 39) + path(p.ink, 'M-13-39L0-61L13-39ZM-3-31Q0-38 3-31V-24H-3Z') + rect(p.light, -2, -31, 4, 6);
      return (
        hills(p) +
        pine(p.ink, 285, 87, 25) +
        pine(p.near, 387, 80, 36) +
        at(338, 67, turret, 0.9) +
        path(p.accent, 'M338 12V3L359 7Z') +
        rect(p.mid, 302, 42, 65, 30) +
        repeat(6, (i) => rect(p.mid, 305 + 10 * i, 38, 5, 7)) +
        path(p.ink, 'M329 69V57Q337 42 345 57V69Z') +
        at(311, 71, turret, 0.76) +
        at(365, 69, turret, 0.82) +
        path(p.near, 'M0 100Q226 99 271 88L311 67L352 65L400 84V100Z') +
        path(p.gold, 'M337 65Q350 73 327 80T346 100H363Q309 88 337 81T337 65Z')
      );
    },
  },
  canal: {
    palette: 'rose',
    draw: (p) =>
      hills(p) +
      repeat(6, (i) => {
        const house = [p.near, p.mid, p.accent, p.ink, p.mid, p.near][i];
        const gable = ['M-2 0L14-17L30 0Z', 'M0 0V-5H6V-10H11V-15H17V-10H22V-5H28V0Z', 'M0 0Q9 0 8-10Q14-20 20-10Q19 0 28 0Z'][i % 3];
        const h = [29, 39, 33, 48, 35, 44][i];
        return at(
          228 + 29 * i,
          71,
          rect(house, 0, -h, 28, h) +
            at(0, -h, path(house, gable) + circle(p.light, 14, -5, 2)) +
            repeat(6, (j) => rect(!p.dark || (i + j) % 3 ? p.light : p.mid, 4 + (j % 3) * 8, -h + 4 + Math.floor(j / 3) * 10, 4, 6)) +
            rect(p.ink, 11, -10, 6, 10),
        );
      }) +
      water(p, 71) +
      repeat(14, (i) => rect(i % 2 ? p.accent : p.near, 231 + i * 12, 72, 8, 5 + ((i * 7) % 20))) +
      line(p.light, 'M271 78h21m7 5h27m2-7h19m12 9h22m-81 3h8m20 5h32', 1.3, 0.55) +
      path(p.ink, 'M341 100Q368 73 400 77V90Q377 83 352 100Z'),
  },
  sauna: {
    palette: 'ice',
    draw: (p) =>
      hills(p) +
      repeat(11, (i) => pine(i % 2 ? p.ink : p.near, 239 + 16 * i, 66, 16 + ((i * 13) % 44))) +
      water(p, 66) +
      path(p.ink, 'M297 70L400 58V74Z') +
      rect(p.near, 310, 38, 56, 30) +
      path(p.ink, 'M302 40L323 25H351L373 40ZM347 65V44H359V65Z') +
      rect(p.light, 316, 45, 23, 16) +
      rect(p.ink, 327, 45, 2, 16) +
      rect(p.ink, 349, 16, 6, 16) +
      line(p.paper, 'M352 14Q369 9 338 7Q329 6 333 2', 3, 0.63) +
      path(p.mid, 'M307 87L353 70H366L336 87Z') +
      line(p.ink, 'M307 87H337M311 87V94M334 87V94M317 83H344M331 79H352', 2) +
      (p.dark ? path(p.gold, 'M316 70H337L316 92L294 92Z', 0.34) : ''),
  },
  reef: {
    palette: 'ocean',
    sky: false,
    draw: (p) => {
      const coral = line(p.accent, 'M0 0V-42M0-8Q-19-12-16-29M0-22Q14-21 13-38M12-28Q23-26 23-35M-14-16L-23-25', 5);
      const fish =
        path(p.gold, 'M-19-10L-8-3Q8-16 19 0Q8 16-8 3L-19 10Z') + path(p.paper, 'M0-7H4V7H0ZM9-7L13-4V5L9 7Z') + circle(p.ink, 13, -1, 1.5);
      return (
        path(p.water, 'M0 0H400V100H0Z', 0.92) +
        path(p.paper, 'M280 0L221 100H253L297 0ZM315 0L292 100H307L322 0Z', 0.18) +
        path(p.mid, 'M0 100Q215 40 316 81T400 49V100Z') +
        at(371, 92, coral, 1.32) +
        at(286, 93, coral, 0.71, -15) +
        at(328, 35, fish, 1.28, -12) +
        at(276, 45, fish, 0.63) +
        at(299, 18, fish, 0.54, 9) +
        path(p.ink, 'M0 100Q215 92 262 83Q302 78 308 94Q368 101 400 66V100Z') +
        repeat(6, (i) => circle(p.paper, 352 + ((i * 7) % 19), 29 - i * 5, 1 + (i % 3), 0.66))
      );
    },
  },
} satisfies Record<string, Drawing>;
