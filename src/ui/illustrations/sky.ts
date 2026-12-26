import { at, circle, line, path, pine, rect, repeat, type Drawing, type Paint } from './kit.ts';

function ridge(p: Paint) {
  return (
    path(p.far, 'M0 82L145 49 175 62 226 35 254 56 275 47 319 64 375 37 400 49V100H0Z') +
    path(p.mid, 'M0 100L125 63 175 74 219 56 285 77 336 69 400 43V100Z')
  );
}
function hill(p: Paint) {
  return (
    path(p.ink, 'M0 100Q123 71 181 84T298 71Q335 65 375 72L400 60V100Z') +
    [251, 263, 269, 282, 370, 379, 390, 397].map((x, i) => pine(p.ink, x, i < 4 ? 82 : 73, 14 + ((i * 7) % 18))).join('')
  );
}
function streak(x: number, y: number, length: number, p: Paint) {
  return at(x, y, path(p.light, `M0 0l${length} ${-length * 0.5}L1 2Z`) + circle(p.light, 0, 1, 1.6) + circle(p.light, 0, 1, 4, 0.2));
}
function burst(x: number, y: number, size: number, color: string) {
  return at(
    x,
    y,
    repeat(14, (i) => at(0, 0, line(color, 'M0 -7L0 -16M0 -19v1', 1.5) + circle(color, 0, -23 + (i % 3), 1), i % 2 ? 0.8 : 1, (i * 360) / 14)),
    size,
  );
}

export const sky = {
  observatory: {
    palette: 'rose',
    draw: (p) =>
      ridge(p) +
      (p.dark ? streak(220, 34, 42, p) : '') +
      path(p.ink, 'M302 75V56H316Q316 33 337 33T358 56V75Z') +
      path(p.paper, 'M317 54Q317 36 335 35 324 42 324 54ZM327 54Q327 43 339 35 352 38 356 54Z') +
      path(p.ink, 'M331 46L354 21 361 28 339 51ZM352 21L355 18 364 27 361 30Z') +
      path(p.gold, 'M317 58H357V76H317Z') +
      path(p.light, 'M306 60h7v5h-7zM322 61h4v5h-4zM332 61h4v5h-4zM342 61h4v5h-4z') +
      hill(p) +
      path(p.near, 'M327 70Q351 76 309 85T297 100H329Q295 94 325 87T327 70'),
  },
  aurora: {
    palette: 'ice',
    sky: false,
    draw: (p) =>
      repeat(88, (i) => {
        const x = 138 + 3 * i,
          y = 28 + Math.sin(i / 11) * 13 + Math.cos(i / 6) * 6;
        return line(p.dark ? '#6affd3' : '#33ae99', `M${x} ${y}l10 -29`, 4, (p.dark ? 0.34 : 0.19) + 0.12 * Math.sin(i / 3));
      }) +
      path(p.dark ? '#cebaff' : '#ffefba', 'M70 10Q215 -15 282 33T412 6Q362 73 281 41T70 10', 0.4) +
      ridge(p) +
      path(p.paper, 'M194 51L226 35 254 56 224 44 217 50 217 45ZM341 54L375 37 400 49 380 46 374 50 369 45Z') +
      rect(p.water, 0, 71, 400, 29) +
      path(p.far, 'M180 71h200l-55 15-54-9-22 10Z', 0.65) +
      repeat(11, (i) => pine(p.ink, 329 + 8 * i, 104 - (i % 4) * 3, 16 + ((i * 13) % 37))),
  },
  rocket: {
    palette: 'ocean',
    draw: (p) =>
      path(p.far, 'M0 75Q175 41 265 74T400 65V100H0Z') +
      path(p.near, 'M207 100V75H282V68H316V100ZM366 100V58H371V50H374V58H383V100Z') +
      line(p.ink, 'M308 92V34H313V91M308 38H324M308 46H319M308 57H325', 2) +
      path(p.gold, 'M334 53L327 97H353L345 53Z') +
      path(p.light, 'M337 54L333 94H348L343 54Z') +
      path(p.accent, 'M335 36Q322 46 326 58L337 51H343L354 58Q358 47 345 36Z') +
      path('#ffeed3', 'M334 52Q327 24 340 10Q353 24 346 52Z') +
      path(p.accent, 'M333 23Q335 16 340 10Q345 16 347 23ZM334 49H346V53H334Z') +
      circle(p.ink, 340, 31, 4.8) +
      circle(p.water, 341, 30, 3) +
      repeat(10, (i) => circle(p.far, 244 + i * 18, 99 - ((i * 7) % 17), 13 + (i % 4))) +
      path(p.paper, 'M243 100Q247 88 261 93Q276 78 288 93Q304 77 316 88Q323 75 339 83Q359 70 367 91Q389 82 400 92V100Z'),
  },
  satellite: {
    palette: 'plum',
    draw: (p) =>
      ridge(p) +
      path(p.ink, 'M317 77L327 45H334L344 77ZM310 70V62H325V76Z') +
      line(p.ink, 'M311 20L348 27L365 59M348 27L329 45', 1.6) +
      path(p.paper, 'M306 16Q298 61 365 59Q321 51 306 16Z') +
      path(p.near, 'M306 16Q295 77 365 59Q315 59 306 16Z') +
      circle(p.accent, 348, 27, 3) +
      line(p.light, 'M351 19q5 2 6 7M354 13q8 3 10 13M356 7q13 4 15 18', 2) +
      hill(p),
  },
  comet: {
    palette: 'plum',
    sky: false,
    draw: (p) =>
      streak(323, 42, 68, p) +
      streak(276, 31, 24, p) +
      streak(203, 28, 48, p) +
      streak(369, 32, 42, p) +
      streak(319, 18, 52, p) +
      circle(p.light, 323, 43, 9, 0.18) +
      path(p.far, 'M0 86L242 59 308 79 344 57 400 83V100H0Z') +
      path(p.near, 'M0 60Q255 105 400 70V100H0Z') +
      repeat(15, (i) => pine(p.ink, 233 + 12 * i, 104, 20 + Math.round(14 * Math.cos(i * 0.42)) + ((i * 7) % 17))),
  },
  rainbow: {
    palette: 'mint',
    sky: false,
    draw: (p) =>
      ['#f07b6f', '#f6af59', '#ffe78a', '#8bc390', '#79b8d5', '#9a83bc']
        .map((c, i) => {
          const r = 60 - i * 4;
          return line(c, `M${330 - r} 77a${r} ${r} 0 0 1 ${r * 2} 0`, 4.2, p.dark ? 0.75 : 0.95);
        })
        .join('') +
      repeat(11, (i) => circle(p.paper, 208 + 18 * i, 70 + 7 * Math.sin(i * 2), 12 + (i % 3) * 5)) +
      path(p.mid, 'M0 60Q200 50 290 82T400 71V100H0Z') +
      path(p.near, 'M30 100Q270 96 400 69V100Z') +
      pine(p.ink, 358, 85, 37) +
      pine(p.ink, 379, 85, 25),
  },
  storm: {
    palette: 'ice',
    sky: false,
    draw: (p) =>
      repeat(32, (i) => line(p.paper, `M${140 + i * 9} ${27 + ((i * 17) % 45)}l-9 18`, 1, 0.65)) +
      ridge(p) +
      repeat(13, (i) => circle(p.near, 150 + 22 * i, 10 + 6 * Math.cos(i), 21 + (i % 4) * 3)) +
      path('#fff3ad', 'M341 25L316 55H330L313 85L354 46H339L361 25Z') +
      path(p.ink, 'M0 96L243 69 340 94 400 66V100H0Z') +
      pine(p.ink, 384, 80, 38),
  },
  kites: {
    palette: 'gold',
    draw: (p) =>
      path(p.mid, 'M0 87Q125 45 277 82T400 56V100H0Z') +
      path(p.near, 'M0 100Q204 47 400 95V100Z') +
      [p.accent, p.ink, p.paper]
        .map((c, i) =>
          at(
            342 + i * 34 * (i === 2 ? -1 : 1),
            21 + i * 10,
            line(p.ink, 'M0 10Q0 29 -19 37T-38 85', 1) +
              path(c, 'M0 -14L13 -3 0 16 -13 -3Z') +
              path(p.gold, 'M0 -14V16L13 -3Z') +
              path(c, 'M-6 20L3 26V19L-6 25ZM-15 29L-7 35V28L-15 34Z'),
            1 - i * 0.21,
            14,
          ),
        )
        .join(''),
  },
  eclipse: {
    palette: 'clay',
    sky: false,
    draw: (p) =>
      repeat(5, (i) => circle(p.light, 336, 36, 52 - i * 7, 0.09 + i * 0.045)) +
      circle('#ffedaa', 336, 36, 22) +
      circle(p.ink, 335, 35, 21) +
      path('#fffce5', 'M351 42L353 50 362 52 353 53 351 62 350 53 340 52 350 50Z') +
      path(p.mid, 'M0 82L232 45 288 79 365 62 400 73V100H0Z') +
      path(p.ink, 'M0 100L227 65 307 90 400 58V100Z'),
  },
  fireworks: {
    palette: 'rose',
    sky: false,
    draw: (p) =>
      burst(333, 31, 1.15, p.light) +
      burst(276, 42, 0.72, p.accent) +
      burst(379, 44, 0.8, p.gold) +
      burst(238, 16, 0.4, p.paper) +
      repeat(25, (i) => rect(i % 2 ? p.mid : p.near, 128 + i * 12, 68 + ((i * 17) % 24), 14, 44)) +
      repeat(17, (i) => rect(p.ink, 186 + i * 13, 79 + ((i * 11) % 17), 15, 30) + rect(p.light, 189 + i * 13, 83 + ((i * 11) % 17), 3, 4)) +
      path(p.ink, 'M308 100V69H314L320 46 325 69H331V100Z') +
      circle(p.light, 320, 73, 4),
  },
} satisfies Record<string, Drawing>;
