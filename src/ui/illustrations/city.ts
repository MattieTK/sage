import { at, circle, line, path, pine, rect, repeat, type Drawing, type Paint } from './kit.ts';

// A few motifs recur across the town, the view from the studio and the road out.
const glow = (p: Paint, x: number, y: number, r: number) => (p.dark ? circle(p.light, x, y, r, 0.12) + circle(p.light, x, y, r / 2, 0.18) : '');

function buildings(p: Paint, y: number, seed = 1) {
  return (
    repeat(15, (i) => {
      const x = 130 + 19 * i;
      const h = 8 + (((i + seed) ** 2 * 13) % 29);
      return (
        rect(p.far, x, y - h, 20, h) +
        rect(p.far, x + 4, y - h - 4, 8, 5) +
        (p.dark && i % 2 ? path(p.light, `M${x + 3} ${y - h + 4}h3v2h-3zm6 0h3v2h-3zm4 5h3v2h-3z`, 0.7) : '')
      );
    }) + rect(p.far, 0, y, 400, 100 - y)
  );
}

function hills(p: Paint) {
  return path(p.far, 'M0 70Q123 43 175 56T260 54Q299 36 333 54T400 40V100H0Z') + path(p.mid, 'M0 94Q154 56 211 66T324 65Q366 48 400 68V100H0Z');
}

const ripples = (p: Paint, y: number) =>
  rect(p.water, 0, y, 400, 100 - y) +
  repeat(16, (i) => line(i % 3 ? p.light : p.near, `M${212 + ((i * 71) % 182)} ${y + 2 + ((i * 17) % (97 - y))}h${5 + (i % 7)}`, 1.4, 0.6));

function tree(p: Paint, x: number, y: number, scale = 1) {
  return at(
    x,
    y,
    circle(p.near, 0, -25, 12) +
      circle(p.near, -6, -20, 9) +
      circle(p.near, 6, -21, 10) +
      circle(p.mid, -5, -29, 7, 0.8) +
      line(p.ink, 'M0 0V-26M0-14L7-22M0-19L-6-24', 2),
    scale,
  );
}

const lamp = (p: Paint, x: number, y: number, scale = 1) =>
  at(
    x,
    y,
    path(p.ink, 'M-3 0v-4h2v-24h-2l-1-8-2-1 6-5 6 5-2 1-1 8H1v24h2v4Z') +
      glow(p, 0, -32, 12) +
      rect(p.dark ? p.light : p.paper, -2.5, -35, 5, 6, 1),
    scale,
  );

const glass = (p: Paint) => (p.dark ? p.light : p.near);
const windows = (p: Paint, x: number, y: number, n: number) =>
  repeat(n, (i) => rect(glass(p), x + 10 * i, y, 6, 10, 1) + rect(p.ink, x + 10 * i - 1, y + 10, 8, 1));
const street = (p: Paint) => path(p.near, 'M0 90L400 83V100H0Z') + path(p.ink, 'M0 95L400 90V100H0Z');
const hedge = (p: Paint) => repeat(11, (i) => circle(p.ink, 225 + i * 18, 102, 8 + ((i * 7) % 9)));
const nightBeam = (p: Paint, d: string) => (p.dark ? path(p.light, d, 0.21) : '');

function awning(p: Paint, color: string) {
  return repeat(7, (i) => at(i * 8, 0, path(i % 2 ? p.paper : color, 'M0 0H8L8 10Q4 16 0 10Z'))) + path(p.ink, 'M0 0H56V3H0Z', 0.2);
}

const town = {
  skyline: {
    palette: 'plum',
    draw: (p) => {
      const tower = (x: number, y: number, color: string) =>
        rect(color, x, y, 21, 86 - y) +
        rect(color, x + 4, y - 4, 13, 5) +
        repeat(Math.floor((85 - y) / 7), (i) =>
          repeat(3, (j) => rect(p.dark && (i * 7 + j + x) % 4 ? p.light : p.far, x + 3 + 6 * j, y + 3 + 7 * i, 3, 3)),
        );
      return (
        buildings(p, 76) +
        tower(261, 50, p.mid) +
        tower(286, 36, p.near) +
        tower(313, 54, p.mid) +
        line(p.ink, 'M345 6v18', 2) +
        tower(335, 21, p.ink) +
        tower(364, 42, p.near) +
        tower(382, 56, p.ink) +
        tower(305, 65, p.near) +
        glow(p, 345, 6, 5) +
        circle(p.accent, 345, 6, 1.6) +
        rect(p.ink, 0, 80, 400, 6) +
        ripples(p, 85) +
        repeat(5, (i) => path(p.dark ? p.light : p.ink, `M${264 + 26 * i} 85h13l-9 16Z`, 0.32))
      );
    },
  },
  clock: {
    palette: 'gold',
    draw: (p) =>
      buildings(p, 82, 4) +
      path(p.mid, 'M216 87L284 54 313 67 361 47 400 75V100H216Z') +
      rect(p.near, 320, 32, 34, 60) +
      rect(p.ink, 347, 32, 8, 60) +
      path(p.ink, 'M315 34L325 24 334 6 345 24 359 34Z') +
      path(p.near, 'M315 34L325 24 334 6 331 28 343 34Z') +
      path(p.gold, 'M317 34H357V37H317ZM317 61H357V64H317Z') +
      glow(p, 334, 49, 18) +
      circle(p.light, 334, 49, 10) +
      line(p.ink, 'M330 44l4 5 6-3M334 40v1M326 49h1M334 57v1M342 49h1', 1.6) +
      windows(p, 326, 70, 2) +
      tree(p, 303, 90, 0.8) +
      tree(p, 377, 91, 1.2) +
      street(p) +
      lamp(p, 364, 93, 0.73),
  },
  books: {
    palette: 'clay',
    draw: (p) =>
      buildings(p, 84, 3) +
      rect(p.near, 275, 42, 125, 48) +
      path(p.ink, 'M269 43l15-14h103l13 14Z') +
      windows(p, 283, 50, 11) +
      windows(p, 283, 68, 11) +
      path(p.accent, 'M309 88V35L337 13 365 35V88Z') +
      line(p.ink, 'M306 37L337 12 368 37', 5) +
      path(p.paper, 'M319 33Q328 30 337 36Q346 30 355 33V47Q346 44 337 50Q328 44 319 47Z') +
      line(p.near, 'M337 36V49M323 38l9 2M342 40l9-2M323 42l9 2M342 44l9-2') +
      path(p.ink, 'M321 87V71a16 16 0 0 1 32 0V87Z') +
      windows(p, 329, 68, 2) +
      tree(p, 281, 88, 1.28) +
      street(p) +
      lamp(p, 372, 93) +
      hedge(p),
  },
  cafe: {
    palette: 'rose',
    draw: (p) =>
      buildings(p, 86, 6) +
      rect(p.near, 302, 19, 79, 69) +
      rect(p.ink, 299, 16, 85, 5) +
      windows(p, 308, 27, 7) +
      rect(glass(p), 314, 51, 54, 30) +
      path(p.ink, 'M331 50h3v36h-3zm18 0h3v36h-3z') +
      at(313, 41, awning(p, p.accent)) +
      street(p) +
      tree(p, 393, 89, 1.3) +
      lamp(p, 375, 92) +
      path(p.ink, 'M291 90V72H265V69H321V72H294V90ZM266 76H280V91H277V79H269V91H266ZM305 76H319V91H316V79H308V91H305Z') +
      path(p.accent, 'M253 60Q293 21 333 60Z') +
      path(p.paper, 'M269 60Q293 21 317 60H302Q293 31 284 60Z') +
      rect(p.ink, 292, 60, 2, 10) +
      rect(p.paper, 298, 64, 7, 6, 2) +
      glow(p, 293, 60, 15),
  },
  museum: {
    palette: 'ice',
    draw: (p) =>
      buildings(p, 86) +
      rect(p.near, 278, 51, 120, 35) +
      windows(p, 284, 62, 11) +
      circle(p.mid, 338, 42, 29) +
      path(p.near, 'M310 42Q326 7 338 13Q326 20 326 42Z') +
      rect(p.ink, 333, 8, 10, 7) +
      rect(p.near, 302, 46, 72, 37) +
      path(p.paper, 'M291 47L338 25 385 47V51H291Z') +
      path(p.mid, 'M306 44L338 30 370 44Z') +
      circle(p.gold, 338, 39, 4) +
      windows(p, 310, 60, 6) +
      repeat(7, (i) => at(298 + i * 12, 51, path(p.paper, 'M0 0H8V4H6V27H8V31H0V27H2V4H0Z'))) +
      repeat(4, (i) => rect(i % 2 ? p.near : p.paper, 293 - i * 5, 82 + i * 4, 90 + i * 10, 4)) +
      tree(p, 267, 89, 1.1) +
      tree(p, 393, 89) +
      rect(p.ink, 0, 97, 400, 3),
  },
  market: {
    palette: 'gold',
    draw: (p) => {
      const stall = (color: string) =>
        rect(p.ink, 2, 12, 52, 37) +
        rect(color, 0, 35, 56, 16) +
        repeat(3, (i) => repeat(4, (j) => circle([p.gold, p.accent, p.mid][i], 5 + i * 18 + j * 4, 32 - (j % 2) * 3, 3.6))) +
        awning(p, color) +
        glow(p, 28, 18, 16) +
        circle(p.light, 28, 18, 3);
      return (
        buildings(p, 84, 9) +
        street(p) +
        tree(p, 299, 85, 1.6) +
        line(p.ink, 'M249 12Q327 45 400 8') +
        repeat(10, (i) =>
          at(260 + 15 * i, 27 - (i - 4.3) ** 2 * 0.57, p.dark ? circle(p.light, 0, 1, 2) : path(i % 2 ? p.accent : p.gold, 'M-5 0H5L0 9Z')),
        ) +
        at(242, 52, stall(p.near), 0.69) +
        at(289, 44, stall(p.accent), 0.93) +
        at(348, 37, stall(p.near), 1.12)
      );
    },
  },
  theatre: {
    palette: 'plum',
    draw: (p) =>
      buildings(p, 82) +
      nightBeam(p, 'M301 68L233 0H268ZM366 72L379 0H400Z') +
      path(p.ink, 'M283 89V37H309V20H317V11H354V20H362V37H388V89Z') +
      repeat(5, (i) => rect(p.accent, 321 + i * 7, 17, 3, 26)) +
      rect(p.gold, 297, 36, 76, 27, 3) +
      rect(p.paper, 301, 40, 68, 19) +
      repeat(12, (i) => circle(p.light, 302 + i * 6, 38, 1.2) + circle(p.light, 302 + i * 6, 61, 1.2)) +
      repeat(3, (i) => at(315 + i * 20, 50, path(p.accent, 'M0-7L2-2 7-2 3 1 4 6 0 3-4 6-3 1-7-2-2-2Z'))) +
      glow(p, 335, 49, 31) +
      rect(p.accent, 313, 66, 44, 24) +
      windows(p, 317, 69, 4) +
      street(p) +
      lamp(p, 276, 90) +
      lamp(p, 395, 90),
  },
  ferris: {
    palette: 'rose',
    draw: (p) =>
      buildings(p, 88, 7) +
      line(p.near, 'M335 14A32 32 0 1 0 335.01 14', 2) +
      repeat(12, (i) => {
        const x = 335 + 32 * Math.cos((i * Math.PI) / 6),
          y = 46 + 32 * Math.sin((i * Math.PI) / 6);
        return (
          line(p.dark ? p.light : p.near, `M335 46L${x} ${y}`, 1) +
          rect(p.ink, x - 4, y - 2, 8, 8, 2) +
          rect(i % 2 ? p.gold : p.accent, x - 4, y + 2, 8, 4, 1) +
          rect(glass(p), x - 3, y - 1, 6, 3)
        );
      }) +
      line(p.ink, 'M314 93L335 46 356 93', 4) +
      circle(p.gold, 335, 46, 5) +
      glow(p, 335, 46, 15) +
      path(p.accent, 'M238 90L272 59 306 90ZM361 90L388 65 415 90Z') +
      street(p) +
      hedge(p),
  },
  park: {
    palette: 'pine',
    draw: (p) =>
      buildings(p, 82, 2) +
      tree(p, 266, 80, 0.7) +
      tree(p, 284, 85) +
      tree(p, 377, 89, 2.12) +
      tree(p, 398, 84, 1.28) +
      path(p.mid, 'M0 84Q282 91 400 75V100H0Z') +
      path(p.paper, 'M242 100L318 83L356 83L300 100Z', 0.65) +
      lamp(p, 303, 84, 1.38) +
      line(p.ink, 'M317 88V57M355 88V57M311 77H361', 3) +
      repeat(3, (i) => rect(p.accent, 311, 58 + 6 * i, 50, 4, 1)) +
      hedge(p),
  },
  bank: {
    palette: 'mint',
    draw: (p) =>
      buildings(p, 81, 6) +
      rect(p.near, 298, 35, 76, 54) +
      rect(p.mid, 303, 41, 66, 44) +
      path(p.ink, 'M288 36L336 11 384 36V40H288Z') +
      path(p.gold, 'M300 34L336 16 372 34Z') +
      circle(p.ink, 336, 27, 6) +
      circle(p.gold, 336, 27, 4) +
      rect(p.ink, 323, 50, 26, 34, 3) +
      windows(p, 328, 56, 2) +
      repeat(4, (i) => at([298, 311, 352, 365][i], 40, path(p.paper, 'M0 0H10V5H8V38H10V43H0V38H2V5H0Z'))) +
      street(p) +
      rect(p.gold, 292, 82, 88, 4) +
      rect(p.ink, 288, 86, 96, 4) +
      lamp(p, 281, 90) +
      lamp(p, 391, 90),
  },
} satisfies Record<string, Drawing>;

function peaks(p: Paint) {
  return (
    path(p.far, 'M0 75L175 67 240 32 282 58 325 25 353 47 388 32 400 43V100H0Z') +
    path(p.paper, 'M218 44L240 32 261 45 242 39 239 43 235 38ZM297 47L325 25 346 42 330 36 324 40 319 35Z', 0.75) +
    path(p.mid, 'M0 91L202 60 271 76 320 56 356 69 400 51V100H0Z')
  );
}

const woods = (p: Paint, x: number, n: number) => repeat(n, (i) => pine(p.near, x + i * 9, 85, 17 + (((i + 3) * 17) % 30)));
const wheel = (p: Paint, x: number, y: number) => circle(p.ink, x, y, 8) + circle(p.paper, x, y, 4) + circle(p.near, x, y, 2);

const journeys = {
  train: {
    palette: 'ocean',
    draw: (p) =>
      hills(p) +
      ripples(p, 69) +
      repeat(7, (i) => rect(p.ink, 202 + 33 * i, 63, 5, 37)) +
      at(
        170,
        43,
        repeat(3, (i) => rect(p.paper, 50 * i, 0, 49, 21, 3) + windows(p, 4 + 50 * i, 3, 4)) +
          path(p.paper, 'M150 21V0H177Q187 0 201 16Q202 21 198 21Z') +
          path(p.ink, 'M176 3H184L194 13H180Z') +
          windows(p, 154, 3, 2) +
          rect(p.accent, 0, 14, 200, 4) +
          circle(p.light, 198, 16, 2) +
          glow(p, 198, 16, 7),
      ) +
      nightBeam(p, 'M368 59L400 54V63Z') +
      rect(p.ink, 141, 64, 259, 5) +
      path(p.near, 'M0 100L180 81 204 86 247 100ZM339 100L365 83 379 77 388 62H400V100Z') +
      pine(p.ink, 394, 79, 45),
  },
  plane: {
    palette: 'ice',
    draw: (p) => {
      const cloud = (color: string) => circle(color, 0, 0, 25) + circle(color, 34, 0, 32) + circle(color, 67, 0, 19);
      return (
        repeat(5, (i) => at(90 + 69 * i, 92 + (i % 2) * 8, cloud(p.far))) +
        at(350, 78, cloud(p.mid)) +
        at(242, 107, cloud(p.paper)) +
        at(315, 113, cloud(p.paper)) +
        at(
          334,
          40,
          line(p.paper, 'M-45-4H-228M-45 1H-205', 1.6, 0.75) +
            path(p.near, 'M7-3L-14-33H-24L-14 0Z') +
            path(p.paper, 'M-46-4L-26-7H27Q39-7 46 0Q40 7 7 7H-24L-46 2Z') +
            path(p.accent, 'M-45 1L-54-21H-45L-28-3ZM-16 2H12L-18 28H-29Z') +
            rect(p.ink, 27, -5, 10, 3, 1) +
            repeat(8, (i) => circle(p.near, -23 + 6 * i, -2, 1.6)) +
            glow(p, -24, 27, 6) +
            circle(p.light, -24, 27, 1.5),
          0.94,
          -14,
        )
      );
    },
  },
  balloon: {
    palette: 'rose',
    draw: (p) => {
      const balloon = (color: string) =>
        line(p.ink, 'M-7 45L-4 55H4L7 45') +
        path(color, 'M-7 47C-14 37-23 31-23 19C-23-9 23-9 23 19C23 31 14 37 7 47Z') +
        path(p.paper, 'M-3 47C-5 34-22 11-2-2C-11 15-4 28-1 47ZM3 47C5 34 22 11 2-2C11 15 4 28 1 47Z') +
        glow(p, 0, 44, 13) +
        rect(p.ink, -5, 54, 10, 7, 1);
      return (
        hills(p) +
        path(p.near, 'M0 100Q200 57 310 83T400 72V100Z') +
        at(242, 33, balloon(p.near), 0.4) +
        at(299, 27, balloon(p.gold), 0.57) +
        at(353, 12, balloon(p.accent), 1.12)
      );
    },
  },
  bike: {
    palette: 'mint',
    draw: (p) =>
      hills(p) +
      tree(p, 284, 84, 1.34) +
      tree(p, 393, 85, 1.9) +
      path(p.paper, 'M0 90L400 75V100H0Z') +
      path(p.near, 'M0 97Q301 103 400 88V100H0Z') +
      repeat(2, (i) =>
        at(
          314 + 46 * i,
          71,
          line(p.ink, 'M0-15a15 15 0 1 0 .01 0', 3) + line(p.near, 'M-14 0H14M0-14V14M-10-10L10 10M-10 10L10-10', 0.7) + circle(p.ink, 0, 0, 3),
        ),
      ) +
      line(p.accent, 'M314 71L329 50 337 72 314 71M337 72L353 49 329 50M360 71L349 38', 3.6) +
      line(p.ink, 'M329 50L326 43M319 42H333M349 39L357 36H363', 3) +
      circle(p.ink, 337, 72, 5) +
      nightBeam(p, 'M356 45L400 51V71Z') +
      circle(p.light, 356, 45, 3),
  },
  van: {
    palette: 'gold',
    draw: (p) =>
      peaks(p) +
      woods(p, 194, 12) +
      woods(p, 378, 4) +
      street(p) +
      path(p.accent, 'M288 81V45Q288 38 297 38H354L371 60V81Z') +
      path(p.paper, 'M288 60V45Q288 38 297 38H354L371 60Z') +
      rect(p.ink, 302, 29, 45, 9, 2) +
      rect(p.accent, 299, 25, 51, 8, 4) +
      rect(glass(p), 294, 44, 23, 12, 2) +
      rect(glass(p), 321, 44, 15, 12, 2) +
      path(p.near, 'M341 44H354L363 56H341Z') +
      line(p.ink, 'M318 60V80M337 60V80M332 63H334') +
      rect(p.paper, 285, 76, 89, 6, 2) +
      wheel(p, 303, 81) +
      wheel(p, 354, 81) +
      nightBeam(p, 'M369 69L400 63V82Z') +
      circle(p.light, 369, 69, 3) +
      hedge(p),
  },
  ship: {
    palette: 'clay',
    draw: (p) =>
      buildings(p, 81, 5) +
      ripples(p, 75) +
      path(p.paper, 'M294 62V32H288V24H318V32H314V62Z') +
      rect(p.ink, 292, 27, 22, 4) +
      line(p.ink, 'M304 24V11M298 17H310', 2) +
      glow(p, 304, 11, 6) +
      circle(p.light, 304, 11, 2) +
      repeat(8, (i) =>
        at(
          318 + (i % 3) * 21,
          53 - Math.floor(i / 3) * 10,
          rect([p.accent, p.gold, p.near][(i * 5) % 3], 0, 0, 20, 9) + line(p.ink, 'M4 2v5m4-5v5m4-5v5m4-5v5', 1, 0.3),
        ),
      ) +
      path(p.ink, 'M264 56L370 59 396 54 381 77H276Z') +
      path(p.accent, 'M272 70H386L381 78H276Z') +
      line(p.paper, 'M234 78H377M263 82H320M370 81l22-9', 2),
  },
  viaduct: {
    palette: 'pine',
    draw: (p) =>
      peaks(p) +
      path(p.water, 'M306 71Q348 84 252 100H359Q403 86 306 71Z') +
      repeat(5, (i) =>
        at(174 + 46 * i, 34, path(p.near, 'M0 63V0H46V63H40V28A17 17 0 0 0 6 28V63Z') + line(p.paper, 'M3 46V28A20 20 0 0 1 43 28V46', 2, 0.7)),
      ) +
      rect(p.ink, 168, 32, 232, 5) +
      rect(p.mid, 168, 29, 232, 3) +
      repeat(6, (i) => lamp(p, 175 + 46 * i, 30, 0.34)) +
      woods(p, 180, 9) +
      woods(p, 372, 5) +
      path(p.ink, 'M0 100V72Q190 59 282 100ZM314 100L400 69V100Z'),
  },
  road: {
    palette: 'clay',
    draw: (p) =>
      peaks(p) +
      woods(p, 220, 7) +
      woods(p, 376, 3) +
      path(p.near, 'M0 100L400 71V100Z') +
      path(p.ink, 'M234 100L326 60H335L400 100Z') +
      path(p.paper, 'M244 100L326 60 253 100ZM335 60L393 100H383Z') +
      path(p.gold, 'M329 64H331V68H329ZM328 72H332V79H328ZM327 86H333L334 100H326Z') +
      repeat(4, (i) =>
        at(
          346 + i * 15,
          66 + i * 7,
          rect(p.ink, -1, -18, 2, 18) + rect(p.gold, -6, -26, 12, 12, 2) + line(p.ink, 'M2-24L-2-20 2-16', 2) + glow(p, 0, -20, 8),
          0.5 + 0.2 * i,
        ),
      ),
  },
  suspension: {
    palette: 'ocean',
    draw: (p) =>
      buildings(p, 83) +
      ripples(p, 83) +
      line(p.accent, 'M150 15Q240 111 330 15M352 15Q376 53 400 55', 2.6) +
      repeat(14, (i) => line(p.accent, `M${156 + i * 12} ${63 - 48 * ((i * 12 - 84) / 90) ** 2}V69`)) +
      repeat(4, (i) => line(p.accent, `M${364 + i * 12} ${15 + 19 * (i + 1) - 2.25 * (i + 1) ** 2}V69`)) +
      path(p.accent, 'M323 87L326 12H333L331 87ZM350 87L348 12H355L358 87Z') +
      repeat(3, (i) => rect(p.accent, 330, 18 + 17 * i, 22, 6)) +
      rect(p.ink, 130, 68, 270, 6) +
      repeat(13, (i) => circle(p.light, 208 + i * 15, 67, 1.3)) +
      glow(p, 329, 12, 8) +
      glow(p, 352, 12, 8),
  },
  sign: {
    palette: 'pine',
    draw: (p) =>
      hills(p) +
      woods(p, 180, 14) +
      woods(p, 377, 4) +
      path(p.near, 'M0 100L0 73Q246 90 400 71V100Z') +
      path(p.paper, 'M275 100Q310 82 280 67Q310 69 315 83Q340 72 380 74Q316 85 319 100Z') +
      rect(p.ink, 335, 13, 7, 79, 2) +
      path(p.accent, 'M300 22H369L381 31 369 40H300Z') +
      path(p.gold, 'M375 44H304L292 53 304 62H375Z') +
      line(p.paper, 'M319 31H365L360 26M365 31L360 36M350 53H309L314 48M309 53L314 58', 2) +
      glow(p, 338, 18, 12) +
      hedge(p),
  },
} satisfies Record<string, Drawing>;

// The desk, sill and worktop frame the landscape beyond the glass.
const sill = (p: Paint) =>
  rect(p.near, 0, 77, 400, 23) +
  rect(p.ink, 0, 88, 400, 12) +
  path(p.ink, 'M222 0H228V77H222ZM298 0H303V77H298ZM382 0H390V77H382ZM222 37H400V41H222Z', 0.65);

const pot = (p: Paint, x: number, y: number, size: number, color: string) =>
  at(
    x,
    y,
    repeat(5, (i) =>
      at(0, -15, path(i % 2 ? p.near : p.ink, 'M0 0Q-10-11 0-28Q11-14 0 0') + line(p.mid, 'M0 0V-19'), i === 2 ? 1.12 : 0.8, i * 31 - 62),
    ) +
      path(color, 'M-12-18H12L9 0H-9Z') +
      rect(p.paper, -13, -19, 26, 4, 1),
    size,
  );

function mug(p: Paint, x: number, y: number, color: string) {
  return at(
    x,
    y,
    line(color, 'M6-14H11Q18-6 7-5', 3) +
      path(color, 'M-9-17H9V-6Q9 0 4 0H-4Q-9 0-9-6Z') +
      line(p.paper, 'M-2-21C-9-29 4-26-2-35M4-20Q0-24 5-28', 1.6, 0.8),
  );
}

const studio = {
  desk: {
    palette: 'gold',
    draw: (p) =>
      hills(p) +
      sill(p) +
      line(p.ink, 'M369 79L389 40 362 20 347 26', 4) +
      rect(p.ink, 354, 77, 30, 5, 2) +
      nightBeam(p, 'M329 35H354L365 86H277Z') +
      glow(p, 340, 36, 18) +
      circle(p.light, 340, 36, 6) +
      path(p.accent, 'M322 36Q339 6 358 36Z') +
      path(p.ink, 'M285 83L294 62 326 67 353 62 362 83 326 87Z') +
      path(p.paper, 'M286 80L295 61Q315 59 326 65Q341 59 353 61L360 80Q339 76 326 84Q312 76 286 80Z') +
      line(p.near, 'M326 65V84M298 66L318 68M296 70L315 72M295 74L309 75M333 68L347 66M334 72L344 71') +
      line(p.ink, 'M339 77L361 52', 3) +
      mug(p, 265, 82, p.accent),
  },
  laptop: {
    palette: 'plum',
    draw: (p) =>
      buildings(p, 76) +
      sill(p) +
      glow(p, 336, 52, 42) +
      rect(p.paper, 294, 26, 84, 52, 4) +
      rect(p.ink, 297, 29, 78, 46, 2) +
      repeat(3, (i) => circle([p.accent, p.gold, p.water][i], 303 + 5 * i, 34, 1.6)) +
      line(p.light, 'M320 43L309 53 320 63M351 43L362 53 351 63', 4) +
      line(p.accent, 'M340 40L331 66', 4) +
      path(p.paper, 'M294 76H378L388 83Q388 86 383 86H289Q284 86 284 83Z') +
      rect(p.mid, 323, 81, 26, 3, 1) +
      pot(p, 263, 82, 0.92, p.gold),
  },
  art: {
    palette: 'mint',
    draw: (p) =>
      hills(p) +
      tree(p, 265, 87, 1.15) +
      tree(p, 389, 82, 1.5) +
      path(p.near, 'M0 100Q254 52 400 86V100Z') +
      line(p.ink, 'M301 95L337 12 370 95M337 12V87', 5) +
      rect(p.paper, 304, 21, 66, 50) +
      rect(p.water, 308, 25, 58, 42) +
      circle(p.light, 350, 37, 8) +
      path(p.mid, 'M308 67V52L321 37 345 56 360 45 366 49V67Z') +
      path(p.ink, 'M308 67V55L336 62 366 50V67Z') +
      pine(p.near, 320, 67, 20) +
      pine(p.ink, 325, 67, 26) +
      rect(p.accent, 300, 70, 74, 5) +
      glow(p, 350, 37, 13) +
      line(p.ink, 'M282 89L271 56M283 89L287 52M284 90L297 62', 3) +
      rect(p.gold, 274, 71, 19, 24, 3) +
      hedge(p),
  },
  music: {
    palette: 'rose',
    draw: (p) =>
      buildings(p, 77) +
      sill(p) +
      rect(p.accent, 268, 22, 58, 58, 2) +
      circle(p.gold, 297, 48, 18) +
      path(p.near, 'M268 80V54L295 41 326 57V80Z') +
      circle(p.ink, 339, 47, 36) +
      repeat(5, (i) => line(p.near, `M339 ${16 + i * 4}a${31 - i * 4} ${31 - i * 4} 0 1 0 .01 0`, 1.2)) +
      path(p.paper, 'M306 36L324 15 339 47ZM339 47L370 63 352 79Z', 0.18) +
      circle(p.gold, 339, 47, 13) +
      circle(p.accent, 339, 47, 9) +
      circle(p.ink, 339, 47, 2) +
      glow(p, 339, 47, 15) +
      rect(p.ink, 277, 79, 108, 10, 2) +
      rect(p.accent, 281, 82, 27, 3, 1) +
      repeat(3, (i) => circle(p.light, 363 + i * 7, 84, 2)),
  },
  photo: {
    palette: 'ocean',
    draw: (p) =>
      peaks(p) +
      ripples(p, 69) +
      path(p.ink, 'M0 100L274 94 310 82 350 88 400 70V100Z') +
      line(p.ink, 'M310 94L338 48 365 92M338 48V94', 4) +
      rect(p.ink, 299, 29, 79, 35, 4) +
      path(p.ink, 'M319 34L326 19H349L355 34Z') +
      rect(p.paper, 299, 33, 79, 11) +
      rect(p.ink, 305, 25, 11, 6) +
      rect(p.near, 363, 35, 11, 6) +
      glow(p, 368, 38, 13) +
      circle(p.paper, 338, 46, 22) +
      circle(p.ink, 338, 46, 19) +
      circle(p.water, 338, 46, 14) +
      circle(p.near, 338, 46, 9) +
      circle(p.light, 343, 40, 4) +
      circle(p.paper, 331, 51, 2),
  },
  kitchen: {
    palette: 'clay',
    draw: (p) =>
      hills(p) +
      sill(p) +
      pot(p, 394, 81, 0.92, p.gold) +
      rect(p.ink, 286, 79, 83, 6, 2) +
      glow(p, 329, 78, 18) +
      line(p.light, 'M300 78H353', 2) +
      rect(p.accent, 297, 45, 62, 33, 9) +
      line(p.ink, 'M296 51H286V58H296M360 51H370V58H360', 4) +
      line(p.paper, 'M305 55V65Q305 71 310 71', 2) +
      at(295, 42, path(p.ink, 'M0 0Q33-20 66 0V4H0Z') + rect(p.ink, 28, -14, 10, 7, 3), 1, -6) +
      line(p.paper, 'M315 25Q309 20 316 12M332 18Q329 12 334 7M351 21Q356 16 352 10', 3, 0.78) +
      mug(p, 257, 81, p.paper),
  },
  plants: {
    palette: 'pine',
    draw: (p) =>
      hills(p) +
      sill(p) +
      line(p.ink, 'M275 0L256 36H294L275 0M275 0V36', 1.5) +
      path(p.accent, 'M256 36H294Q275 72 256 36Z') +
      repeat(5, (i) => circle(p.near, 265 + 6 * i, 31 + (i % 2) * 4, 8)) +
      pot(p, 299, 82, 0.92, p.accent) +
      pot(p, 339, 81, 1.49, p.gold) +
      pot(p, 383, 84, 0.81, p.paper) +
      repeat(7, (i) => circle(p.light, 251 + i * 21, 9 + 9 * Math.sin(i / 2), 1.7) + glow(p, 251 + i * 21, 9 + 9 * Math.sin(i / 2), 6)),
  },
  lab: {
    palette: 'ice',
    draw: (p) =>
      hills(p) +
      sill(p) +
      path(p.paper, 'M304 21H322V43L343 77Q344 83 338 83H288Q282 83 283 77L304 43Z') +
      path(p.water, 'M300 55H326L339 78H287Z') +
      rect(p.ink, 301, 19, 24, 5, 2) +
      circle(p.paper, 357, 63, 21) +
      rect(p.paper, 350, 24, 14, 31) +
      rect(p.ink, 347, 22, 20, 5, 2) +
      path(p.accent, 'M340 61H374A17 17 0 1 1 340 61Z') +
      repeat(5, (i) => circle(p.light, 307 + ((i * 7) % 16), 72 - i * 4, 2) + circle(p.light, 351 + ((i * 5) % 13), 72 - i * 6, 2)) +
      glow(p, 313, 68, 21) +
      glow(p, 358, 68, 20) +
      repeat(3, (i) => circle(p.light, 310 + i * 19, 10 + i * 3, i + 1)),
  },
  workshop: {
    palette: 'gold',
    draw: (p) =>
      buildings(p, 75) +
      sill(p) +
      line(p.ink, 'M305 70L295 29M323 67L343 19M360 65V29', 6) +
      at(293, 25, rect(p.near, -18, -8, 36, 16, 3), 1, -12) +
      at(344, 18, rect(p.accent, -6, -12, 12, 25, 4), 1, 22) +
      circle(p.near, 360, 31, 10) +
      rect(p.far, 356, 17, 8, 15) +
      rect(p.accent, 286, 52, 93, 32, 4) +
      line(p.ink, 'M286 63H379M315 52V41H350V52', 4) +
      rect(p.gold, 325, 58, 14, 13, 2) +
      glow(p, 332, 64, 13) +
      lamp(p, 262, 78, 1.25),
  },
  mail: {
    palette: 'mint',
    draw: (p) =>
      hills(p) +
      tree(p, 259, 83, 1.4) +
      tree(p, 389, 85, 1.9) +
      path(p.near, 'M0 100Q238 63 400 84V100Z') +
      rect(p.ink, 332, 52, 10, 45) +
      path(p.accent, 'M298 57V40Q298 23 316 23H355Q372 23 372 40V57Z') +
      path(p.ink, 'M298 57V40A17 17 0 0 1 332 40V57Z') +
      at(285, 39, rect(p.paper, 0, 0, 42, 25, 2) + line(p.near, 'M0 0L21 15 42 0M0 25L15 11M42 25L27 11'), 1, -9) +
      path(p.gold, 'M349 45V10H371V22H353V45Z') +
      circle(p.ink, 351, 45, 4) +
      lamp(p, 280, 90, 0.84) +
      hedge(p),
  },
} satisfies Record<string, Drawing>;

export const city = { ...town, ...journeys, ...studio } satisfies Record<string, Drawing>;
