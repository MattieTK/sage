import { at, circle, line, path, pine, rect, repeat, type Drawing, type Paint } from './kit.ts';

// Distant hills, treelines and water can be layered at different heights.
// All coordinates are in the common 400 × 100 landscape.
const hills = (p: Paint) =>
  path(p.far, 'M0 64Q70 29 141 54T233 47Q266 35 325 55T400 35V100H0Z') + path(p.mid, 'M0 68Q116 33 230 64T400 49V100H0Z');
const alps = (p: Paint) =>
  path(p.far, 'M0 67L83 39 130 57 169 22 204 53 238 29 263 51 278 45 297 53 353 21 377 43 400 32V100H0Z') +
  path(
    p.paper,
    'M144 44L169 22 184 36 170 32 163 40 162 34ZM216 45L238 29 251 41 239 37 235 42 232 39ZM321 39L353 21 371 37 354 30 347 37 347 31Z',
    0.85,
  ) +
  path(p.mid, 'M0 96L167 43 211 66 229 60 274 77 320 47 354 61 400 48V100H0Z');
const birds = (p: Paint, x: number, y: number) =>
  p.dark ? '' : at(x, y, line(p.ink, 'M0 1Q4 0 7 5Q10 0 15 0M17 11Q21 10 23 14Q25 10 29 10M-14 16Q-10 16-9 19Q-7 15-4 15', 1.25));
const glint = (p: Paint, x: number, y: number) =>
  at(x, y, line(p.light, 'M-18 2H13M3 5H24M-9 7H5M-21 9H-8M-11 12H10M16 11H25M-7 15H3M-4 19H15M-18 23H-7M-7 27H0', 1.4, 0.72));
const sea = (p: Paint, y: number) =>
  rect(p.water, 0, y, 400, 100 - y) +
  glint(p, 273, y) +
  at(
    0,
    y,
    line(
      p.paper,
      'M62 21H122M146 5H192M183 17H221M208 23H224M198 14H204M235 12H248M301 8H334M311 18H321M333 24H364M378 12H392M345 4H353',
      1.4,
      0.55,
    ),
  );
const grove = (color: string, x: number, y: number, count: number, size: number, rise = 0) =>
  repeat(count, (i) => pine(color, x + i * size * 0.23, y - i * rise, size * (0.5 + ((i * 7) % 13) / 22)));
const firefly = (p: Paint, x: number, y: number, r = 1.4) =>
  circle(p.dark ? '#d7ff7c' : p.gold, x, y, r * 4, 0.15) + circle(p.dark ? '#e8ff80' : p.gold, x, y, r * 2, 0.35) + circle(p.light, x, y, r);
const mushroom = (p: Paint, x: number, y: number, size: number, angle: number) =>
  at(
    x,
    y,
    path(p.paper, 'M-5 0Q-1-12-4-21H5Q2-12 6 0Z') +
      path(p.near, 'M-16-19Q0-13 16-19L0-24Z') +
      path(p.dark ? '#de7157' : '#c84936', 'M-17-19Q-9-42 4-36Q13-31 17-19Q0-21-17-19') +
      path(p.light, 'M-8-25a2 2 0 1 1 0 .1M-1-32a2 2 0 1 1 0 .1M3-25a1.5 1.5 0 1 1 0 .1'),
    size,
    angle,
  );
const sailboat = (p: Paint, x: number, y: number, size: number) =>
  at(
    x,
    y,
    line(p.ink, 'M0-54V-3M-17-6H16', 1.4) +
      path(p.paper, 'M2-50Q18-31 21-11L2-9ZM-2-42L-23-10H-2Z') +
      path(p.accent, 'M-2-42L-23-10H-17ZM2-52L14-49 2-46Z') +
      path(p.ink, 'M-26-7Q-11-4 24-7L17 0H-18Z') +
      line(p.light, 'M-18-4H13M-21 3H8M2 6H15M-11 9H-3', 1.4, 0.7) +
      (p.dark ? firefly(p, 0, -54, 1) : ''),
    size,
  );

export const wild = {
  valley: {
    palette: 'pine',
    draw: (p) =>
      path(p.far, 'M0 100L92 72 134 52 171 59 223 36 256 54 282 51 337 28 361 39 400 19V100Z') +
      path(p.mid, 'M0 100Q112 59 164 66T261 73Q293 59 320 50T367 46L400 31V100Z') +
      path(p.near, 'M42 100Q133 63 204 82T298 76Q347 58 400 48V100Z') +
      path(p.ink, 'M171 100Q221 92 251 88T331 73L400 57V100Z') +
      repeat(56, (i) => pine(p.ink, 213 + i * 3.4, 104 - i * 0.72 + 2 * Math.sin(i / 5), (11 + i * 0.46) * (0.34 + ((13 * i) % 17) / 24))) +
      birds(p, 198, 19) +
      (p.dark ? line(p.light, 'M164 29L206 9m-8 4 7-4', 0.9) : ''),
  },
  birches: {
    palette: 'gold',
    draw: (p) =>
      hills(p) +
      path(p.near, 'M0 64Q123 106 243 73T400 71V100H0Z') +
      repeat(7, (i) =>
        at(
          [176, 221, 244, 296, 333, 361, 392][i],
          88 + (i % 3) * 5,
          circle(i % 2 ? p.gold : p.mid, -6, -76, 25, 0.78) +
            circle(i % 2 ? p.mid : p.gold, 10, -87, 18, 0.92) +
            path(p.paper, 'M-5 0L-2-100H2L5 0ZM0-49L-20-71-1-55ZM0-65L17-88 0-70Z') +
            line(p.near, 'M-3-20H1M0-14H3M-3-36H-1M-2-60H1M0-44H3M-2-8H-1', 1.8),
          1,
          ((i * 17) % 13) - 5,
        ),
      ) +
      path(p.ink, 'M0 88Q115 74 211 88T400 82V100H0Z') +
      repeat(14, (i) => at(235 + i * 12, 48 + ((i * 31) % 50), path(p.gold, 'M0 0Q5-2 5 2Q2 4 0 0'), 1, i * 51)),
  },
  cabin: {
    palette: 'pine',
    draw: (p) =>
      alps(p) +
      grove(p.near, 205, 84, 12, 38) +
      grove(p.near, 365, 84, 5, 57) +
      path(p.ink, 'M0 100Q188 86 300 78T400 73V100Z') +
      path(p.mid, 'M328 78Q359 83 337 90T355 100H331Q314 94 331 88T322 78Z') +
      rect(p.ink, 346, 34, 7, 19) +
      line(p.paper, 'M349 31C360 22 324 22 337 9', 5, 0.5) +
      path(p.dark ? p.mid : p.accent, 'M307 79V56L325 39 344 57V79Z') +
      rect(p.near, 344, 57, 20, 22) +
      path(p.ink, 'M300 59L325 36H348L370 59H341L325 44 309 59Z') +
      line(p.paper, 'M301 57L325 36H348L369 57', 3) +
      rect(p.ink, 322, 64, 7, 15) +
      rect(p.light, 311, 63, 7, 7) +
      rect(p.light, 349, 63, 10, 7) +
      (p.dark ? path(p.light, 'M349 70L359 70 379 87H359ZM311 70H318L299 89H284Z', 0.23) : '') +
      pine(p.ink, 390, 92, 76) +
      pine(p.ink, 280, 88, 31),
  },
  camp: {
    palette: 'plum',
    draw: (p) =>
      hills(p) +
      grove(p.near, 206, 77, 23, 42) +
      path(p.ink, 'M0 94Q239 73 324 77T400 73V100H0Z') +
      pine(p.ink, 227, 85, 76) +
      pine(p.ink, 392, 88, 62) +
      path(p.gold, 'M267 80L290 48H314L331 78Z') +
      path(p.accent, 'M290 48L309 79H331L314 48Z') +
      path(p.ink, 'M274 80L290 56 297 79Z') +
      circle(p.gold, 345, 67, 31, p.dark ? 0.18 : 0.08) +
      circle(p.gold, 345, 67, 20, 0.19) +
      line(p.near, 'M327 85L359 79M331 79L356 86', 6) +
      path('#ed7443', 'M334 79Q327 73 335 55Q335 63 340 62Q348 53 343 40Q358 51 351 66L359 57Q366 71 352 80Z') +
      path('#ffdd73', 'M339 79Q335 71 345 59Q343 71 351 68Q354 77 349 79Z') +
      firefly(p, 338, 39, 0.8) +
      firefly(p, 350, 29, 1) +
      firefly(p, 357, 46, 0.75),
  },
  waterfall: {
    palette: 'mint',
    draw: (p) =>
      hills(p) +
      grove(p.near, 287, 45, 17, 33) +
      sea(p, 79) +
      path(p.near, 'M0 71L207 64 224 47 278 53 302 32 387 32 400 21V83L374 85 338 73 300 81 235 77 189 85 0 89Z') +
      path(p.ink, 'M263 80L289 53 311 60 314 43 362 40 369 64 394 62 400 51V98L365 88 332 79Z') +
      path(p.water, 'M316 32H352Q345 60 359 82H305Q318 68 316 32') +
      path(p.paper, 'M316 32H335Q326 44 324 78L310 82Q321 56 316 32ZM343 32H350Q343 55 350 73Z') +
      repeat(10, (i) => circle(p.paper, 304 + i * 6, 81 - ((i * 11) % 5), 4 + (i % 4), 0.75)) +
      line(p.paper, 'M297 87H343M331 92H364M317 96H328', 1.8) +
      pine(p.ink, 389, 78, 65),
  },
  bridge: {
    palette: 'rose',
    draw: (p) =>
      hills(p) +
      sea(p, 64) +
      path(p.near, 'M0 53L220 65 284 62 314 69 256 88 0 92ZM400 39L364 64 355 81 400 94Z') +
      path(p.ink, 'M238 74Q336 13 400 67V81Q339 23 248 82Z') +
      line(p.accent, 'M240 59Q335-1 400 52M252 68V51M274 57V39M296 49V31M317 44V26M338 43V25M359 46V28M380 54V36', 3) +
      path(p.ink, 'M152 100L193 74 241 59 273 70 265 85 220 100ZM400 58L384 54 367 72 380 87 400 90Z') +
      pine(p.ink, 224, 70, 48) +
      (p.dark ? firefly(p, 296, 31) + firefly(p, 359, 28) : birds(p, 364, 9)),
  },
  redwood: {
    palette: 'clay',
    draw: (p) =>
      hills(p) +
      grove(p.near, 195, 93, 14, 65) +
      repeat(4, (i) =>
        at(
          [223, 293, 344, 393][i],
          92 - (i % 2) * 8,
          path(p.ink, 'M-22 0L-11-13-6-110H7L11-14 25 0H8L2-8 4 0ZM0-47L-19-56-29-69-15-58 0-54ZM0-65L15-71 30-88 17-66 0-58Z') +
            path(p.accent, 'M-17-2L-9-14-5-106H2L-4-17-1-6-6-10Z', 0.84) +
            circle(p.near, -12, -85, 30) +
            circle(p.ink, 11, -101, 36),
          i === 2 ? 1.45 : 1,
          i % 2 ? -3 : 3,
        ),
      ) +
      path(p.ink, 'M0 100Q176 63 286 86T400 69V100Z') +
      path(p.light, 'M289 0L213 100H241L300 0ZM305 0L251 100H259L312 0Z', p.dark ? 0.08 : 0.2),
  },
  deer: {
    palette: 'gold',
    draw: (p) =>
      hills(p) +
      grove(p.near, 180, 82, 10, 48) +
      grove(p.near, 367, 87, 5, 50) +
      path(p.near, 'M0 73Q195 96 285 83T400 71V100H0Z') +
      path(
        p.ink,
        'M318 84L319 67 316 57 310 51 318 54Q331 49 342 54L351 36 349 28 355 31 363 30 371 37 366 40 360 38 354 54 349 63 350 83H347L343 65 330 64 323 72 321 84ZM324 61L315 73 312 84H310L312 70 320 58ZM342 61L340 82H337L336 61Z',
      ) +
      line(
        p.ink,
        'M357 33Q338 24 342 8M348 27Q341 26 334 17M343 17L335 10M350 27L348 13M360 32Q369 24 365 11M365 24L374 17M365 21L360 14',
        2.1,
      ) +
      circle(p.gold, 361, 34, 0.9) +
      path(p.ink, 'M0 95Q120 82 226 91T400 78V100H0Z'),
  },
  fungi: {
    palette: 'pine',
    draw: (p) =>
      hills(p) +
      grove(p.near, 197, 88, 17, 55) +
      path(p.ink, 'M0 95Q240 83 291 77T400 73V100H0Z') +
      mushroom(p, 335, 84, 1.64, -7) +
      mushroom(p, 359, 88, 1.13, 16) +
      mushroom(p, 299, 87, 0.79, -14) +
      repeat(17, (i) => at(218 + i * 12, 97, path(p.mid, 'M0 0Q-10-5-8-16Q0-13 0 0Q3-18 10-20Q11-6 0 0'), 0.35 + ((i * 5) % 8) / 12)) +
      (p.dark ? firefly(p, 308, 46) + firefly(p, 374, 33) : ''),
  },
  fireflies: {
    palette: 'mint',
    draw: (p) =>
      hills(p) +
      path(p.near, 'M0 100Q182 78 304 62T400 54V100Z') +
      pine(p.ink, 236, 89, 74) +
      pine(p.ink, 391, 91, 78) +
      repeat(25, (i) => at(200 + i * 9, 100, path(p.ink, 'M0 0Q-1-24-11-33Q0-29 3-10Q7-29 12-31L5 0Z'), 0.4 + ((i * 3) % 11) / 13)) +
      repeat(19, (i) => firefly(p, 216 + ((i * 41) % 177), 49 + Math.sin(i * 2.3) * 23 + (i % 5) * 4, 0.7 + ((i * 3) % 8) / 6)),
  },

  coast: {
    palette: 'ocean',
    draw: (p) =>
      path(p.far, 'M0 54Q80 30 168 51T245 58L265 61H0Z') +
      sea(p, 61) +
      path(p.mid, 'M143 100L199 82 219 85 248 83 257 92 266 95H400V100Z') +
      (p.dark ? path(p.light, 'M338 26L217 11V43L338 29Z', 0.24) : birds(p, 218, 29)) +
      path(p.ink, 'M333 33V23L340 17 347 23V33ZM329 32H351L348 36H332Z') +
      line(p.ink, 'M340 18V13M330 33V28M350 33V28M330 29H350') +
      rect(p.light, 335, 25, 10, 5) +
      path(p.paper, 'M333 36H347L352 72H328ZM353 56H378V70H353Z') +
      path(p.accent, 'M332 44H348L349 52H331ZM349 57L358 48H375L382 57Z') +
      path(p.ink, 'M339 38h2v4h-2zM339 54h2v4h-2zM337 71v-7q3-4 6 0v7zM358 60h4v8h-4z') +
      rect(p.dark ? p.light : p.ink, 370, 60, 4, 4) +
      path(p.ink, 'M278 100L301 89 306 79 316 76 325 67 346 69 357 66 370 67 386 55 400 52V100Z') +
      path(p.near, 'M243 100L272 91 282 94 304 85 322 81 315 96 348 85 364 89 388 74 400 73V100Z'),
  },
  sail: {
    palette: 'ocean',
    draw: (p) =>
      path(p.far, 'M0 63V39Q116 33 203 55T282 66ZM345 63L378 53 394 55 400 50V67Z') +
      sea(p, 62) +
      sailboat(p, 225, 72, 0.47) +
      sailboat(p, 337, 84, 1.27) +
      birds(p, 306, 24) +
      path(p.near, 'M0 92Q153 84 243 96T400 90V100H0Z', 0.7),
  },
  pier: {
    palette: 'rose',
    draw: (p) =>
      sea(p, 58) +
      birds(p, 351, 20) +
      path(p.near, 'M312 61L346 61 400 99V100H242Z') +
      path(p.gold, 'M312 61L346 61 398 100H244Z', 0.56) +
      line(p.ink, 'M306 65H352M299 69H356M290 74H363M280 80H371M266 88H382M251 97H394', 1.4) +
      repeat(4, (i) => {
        const x = 7 * i * i,
          y = 63 + 3.5 * i * i;
        return repeat(2, (j) =>
          at(
            j ? 349 + x * 0.75 : 309 - x,
            y,
            rect(p.ink, -2, -17, 4, 27) + rect(p.gold, -2.5, -17, 5, 3) + (p.dark ? firefly(p, 0, -17) : ''),
            0.6 + 0.32 * i,
          ),
        );
      }) +
      line(p.ink, 'M309 54Q302 61 302 53Q290 65 281 60Q259 84 246 73M349 54Q354 61 354 53Q362 65 370 60Q383 84 396 73', 1.2),
  },
  surf: {
    palette: 'mint',
    draw: (p) =>
      sea(p, 55) +
      birds(p, 230, 24) +
      path(p.mid, 'M0 80Q115 46 201 70T400 42V100H0Z') +
      path(p.near, 'M0 91Q234 94 282 50T360 43C308 26 322 106 400 60V100H0Z') +
      path(p.paper, 'M225 78C287 64 302-3 365 35L355 34 369 50Q345 30 333 45Q333 30 319 36Q341 17 290 45Q258 71 225 78') +
      line(p.water, 'M266 79Q290 72 318 42M310 52Q293 86 375 85M315 58Q311 81 349 81', 2) +
      path(p.ink, 'M0 100Q141 78 256 93T400 80V100Z') +
      repeat(15, (i) => circle(p.paper, 342 + ((i * 23) % 46), 23 + ((i * 17) % 43), 0.7 + (i % 3) * 0.5)),
  },
  palm: {
    palette: 'gold',
    draw: (p) =>
      sea(p, 58) +
      birds(p, 215, 40) +
      path(p.paper, 'M256 87Q324 59 400 83V93Z') +
      path(p.near, 'M265 86Q327 52 398 86Z') +
      at(
        344,
        76,
        path(p.ink, 'M-4 0Q-2-27-22-46Q0-32 3 0Z') +
          at(
            -21,
            -44,
            repeat(7, (i) => at(0, 0, path(p.ink, 'M0 0Q13-19 34 4L21-2 21 1 12-4 14-1Z'), 1, [-175, -143, -96, -44, 1, 32, 158][i])),
          ),
      ) +
      at(
        353,
        80,
        path(p.ink, 'M-2 0Q-4-21 19-35Q1-19 2 0Z') +
          at(
            17,
            -33,
            repeat(6, (i) => at(0, 0, path(p.near, 'M0 0Q10-13 23 5L13-1 14 2Z'), 1, i * 53)),
          ),
      ) +
      line(p.light, 'M295 92H332M322 95H376M285 95H291', 1.5),
  },
  whale: {
    palette: 'ice',
    draw: (p) =>
      sea(p, 54) +
      path(p.mid, 'M0 89Q206 55 294 77T400 68V100H0Z') +
      path(p.ink, 'M321 82Q336 51 302 45Q293 43 293 23Q299 30 314 28Q329 27 336 40Q343 24 356 26Q369 28 381 16Q380 41 355 45Q335 50 349 82Z') +
      line(p.water, 'M300 34Q319 31 329 43M343 43Q351 34 369 32M338 51V66', 2) +
      repeat(10, (i) => circle(p.paper, 291 + ((i * 31) % 76), 56 + ((i * 17) % 23), 1 + (i % 3) * 0.5)) +
      path(p.paper, 'M277 87Q308 87 301 71Q319 84 323 71Q331 83 350 74Q358 76 367 65Q370 83 388 83Z') +
      path(p.near, 'M0 97Q157 70 267 90T400 81V100H0Z'),
  },
  harbour: {
    palette: 'clay',
    draw: (p) =>
      hills(p) +
      sea(p, 63) +
      repeat(5, (i) =>
        at(
          303 + i * 21,
          63,
          rect(i % 2 ? p.paper : p.accent, -10, -21, 20, 21) +
            path(p.ink, 'M-12-21L0-33 12-21ZM-2 0V-8H2V0Z') +
            rect(p.light, -6, -17, 4, 5) +
            rect(p.light, 3, -17, 4, 5) +
            path(i % 2 ? p.paper : p.accent, 'M-10 2H9L6 22 2 14-3 25Z', 0.4),
          0.85 + (i % 3) * 0.16,
        ),
      ) +
      rect(p.near, 287, 60, 113, 5) +
      sailboat(p, 239, 73, 0.65) +
      path(p.ink, 'M293 76H369L354 88H312ZM313 74V60H341L347 74Z') +
      line(p.ink, 'M334 64V36L357 75M317 62L334 39', 1.6) +
      rect(p.light, 318, 64, 7, 6) +
      rect(p.light, 329, 64, 7, 6) +
      path(p.accent, 'M334 36L351 41 334 44ZM300 81H363L359 85H307Z') +
      glint(p, 322, 90),
  },
  cliff: {
    palette: 'ocean',
    draw: (p) =>
      sea(p, 59) +
      path(p.mid, 'M209 63L235 46 286 42 322 39 322 64Z') +
      path(p.paper, 'M250 69L260 47 305 41 318 27 362 20 400 29V100H376L337 82 341 64 326 72 293 64Z') +
      path(
        p.far,
        'M265 66L271 45 279 44ZM292 65L308 37 301 66ZM325 73L340 25 336 67ZM341 83L366 23 358 76 367 64 362 92ZM381 94L388 34 400 27V100Z',
      ) +
      path(p.near, 'M248 51L267 38 304 35 320 22 354 14 400 24V35L364 24 331 31 309 44Z') +
      path(p.ink, 'M314 100L361 84 378 82 400 70V100Z') +
      line(p.paper, 'M277 75H323M327 85H343M321 88H334', 1.8) +
      birds(p, 222, 22),
  },
  kayak: {
    palette: 'mint',
    draw: (p) =>
      alps(p) +
      sea(p, 58) +
      path(p.near, 'M0 74V51Q152 22 260 72ZM373 64L399 40V65Z') +
      grove(p.ink, 196, 61, 6, 24, -1.6) +
      pine(p.ink, 395, 59, 35) +
      path(p.accent, 'M287 71Q329 76 381 70L362 80H300Z') +
      path(p.ink, 'M317 74Q323 65 326 54L339 53 341 73Z') +
      circle(p.ink, 333, 47, 6) +
      path(p.gold, 'M326 55L336 55 337 68 324 66Z') +
      line(p.ink, 'M308 76L354 44M302 80L313 73M348 48L359 41', 2.6) +
      line(p.gold, 'M302 80L313 73M348 48L359 41', 5) +
      line(p.paper, 'M298 84H347M321 89H351M304 92H319M368 81H380', 1.6),
  },
  arch: {
    palette: 'clay',
    draw: (p) =>
      sea(p, 60) +
      sailboat(p, 328, 70, 0.43) +
      path(
        p.near,
        'M0 59L179 41 241 53 275 72H0ZM264 82L288 58 295 35 311 22 341 19 357 27 369 25 391 52 400 54V92L351 84Q367 41 332 36Q310 36 303 80Z',
      ) +
      path(p.mid, 'M273 79L293 44 302 39 288 75 302 59 299 78ZM355 39L366 30 386 55 378 48 384 77 367 73Z') +
      path(p.ink, 'M339 100L361 79 385 73 400 60V100ZM199 100L222 91 245 94 258 100Z') +
      birds(p, 365, 9) +
      line(p.paper, 'M324 85H348M279 90H296M242 79H271', 1.3),
  },

  summit: {
    palette: 'ice',
    draw: (p) =>
      alps(p) +
      path(p.near, 'M0 83L160 64 230 90 276 69 306 48 328 34 345 35 363 54 369 52 400 79V100H0Z') +
      path(p.ink, 'M202 100L314 55 277 83 350 52 330 76 372 57 400 78V100Z') +
      path(p.paper, 'M263 76L328 34 345 35 363 54 348 48 343 53 333 43 314 58 312 53Z') +
      line(p.ink, 'M334 36V8', 2) +
      path(p.accent, 'M335 9Q343 5 351 10T369 8L365 21Q359 24 350 20T335 20Z') +
      birds(p, 211, 16) +
      (p.dark ? firefly(p, 334, 8, 0.75) : ''),
  },
  glacier: {
    palette: 'ice',
    draw: (p) =>
      alps(p) +
      sea(p, 66) +
      path(p.paper, 'M0 73L117 43 217 56 230 73H0ZM269 76L305 41 321 48 346 18 370 51 382 41 400 65V81Z') +
      path(p.water, 'M269 76L305 41 301 65 321 48 314 65 346 18 334 55 351 43 332 73 379 57 382 41 400 66V81Z', 0.7) +
      path(p.mid, 'M305 41L321 48 303 63ZM346 18L371 51 355 43 337 49ZM383 42L400 65 387 67Z') +
      path(p.near, 'M284 75L313 63 344 71 380 58 400 68V82Z', 0.62) +
      path(p.paper, 'M245 90L263 82 272 91ZM341 90L360 84 386 92ZM154 100L189 82 227 100Z') +
      line(p.paper, 'M277 81H352M311 85H327M330 95H390', 1.5, 0.8),
  },
  tent: {
    palette: 'clay',
    draw: (p) =>
      alps(p) +
      path(p.near, 'M0 64L169 82 211 58 276 77 317 66 359 73 400 57V100H0Z') +
      path(p.ink, 'M0 100Q188 66 281 82T400 72V100Z') +
      pine(p.ink, 395, 84, 66) +
      line(p.paper, 'M273 85L328 43 380 85M313 48V88', 1) +
      path(p.accent, 'M287 86Q310 37 325 42L345 44Q355 45 370 85Z') +
      path(p.gold, 'M287 86Q306 39 325 42Q344 48 350 85Z') +
      path(p.ink, 'M300 86Q327 28 339 85Z') +
      path(p.dark ? p.light : p.accent, 'M304 84Q325 40 334 85Z') +
      line(p.ink, 'M344 46Q352 56 355 83', 1.5) +
      (p.dark ? path(p.light, 'M304 84H334L366 100H274Z', 0.25) + firefly(p, 322, 75, 2) : birds(p, 318, 16)),
  },
  gondola: {
    palette: 'ice',
    draw: (p) =>
      alps(p) +
      path(p.paper, 'M0 100L211 76 233 85 270 71 315 86 400 59V100Z') +
      grove(p.near, 197, 81, 13, 23) +
      grove(p.ink, 349, 101, 7, 39, 3.4) +
      line(p.ink, 'M88 83Q227 62 400 0M88 79Q227 58 400-4', 1.3) +
      at(
        337,
        21,
        line(p.ink, 'M-9 2L9-4M0-1V14', 3) +
          rect(p.accent, -20, 12, 40, 28, 8) +
          rect(p.ink, -21, 11, 42, 4, 2) +
          rect(p.ink, -17, 38, 34, 4, 2) +
          repeat(3, (i) => rect(p.dark ? p.light : p.ink, -16 + i * 11, 17, 10, 12, 2)) +
          line(p.paper, 'M-17 33H17', 1.8),
      ) +
      pine(p.ink, 256, 97, 30) +
      pine(p.ink, 235, 99, 45),
  },
  volcano: {
    palette: 'clay',
    draw: (p) =>
      hills(p) +
      circle('#ff7743', 331, 38, 32, p.dark ? 0.34 : 0.16) +
      repeat(8, (i) => circle(p.near, 328 + i * 6, 29 - i * 4, 6 + i * 2, 0.5)) +
      path(p.near, 'M0 93L160 61 214 82 281 62 316 33 346 33 379 63 400 70V100H0Z') +
      path(p.accent, 'M249 83L302 53 316 33 327 42 301 61 268 77ZM340 41L377 70 359 64 350 66Z') +
      path('#ff7246', 'M263 100L300 69 312 67 314 53 330 36 340 35 351 56 366 66 373 78 355 65 337 45 320 55 320 72 304 76 288 100Z') +
      line('#ffe480', 'M316 34H346M337 35L316 53 317 68 302 72 279 96M339 34L349 56 358 65', 2) +
      repeat(12, (i) => circle(p.gold, 291 + ((i * 17) % 67), 10 + ((i * 7) % 19), (i % 3) * 0.45 + 0.6)) +
      path(p.ink, 'M0 100L223 81 274 94 299 91 350 77 400 82V100Z'),
  },
  fjord: {
    palette: 'pine',
    draw: (p) =>
      alps(p) +
      sea(p, 59) +
      path(p.mid, 'M0 13L170 31 209 12 235 16 246 43 292 61H0ZM318 59L355 28 376 19 400 26V62Z') +
      path(p.mid, 'M0 100V61H292L249 77 236 100ZM318 59L355 90 376 99 400 92V61Z', 0.6) +
      path(p.near, 'M0 17L194 33 212 59 246 71H0ZM354 72L371 45 387 48 400 23V74Z') +
      line(p.paper, 'M239 58H286M312 69H359M347 74H384M231 84H279M298 90H336', 1.2, 0.63) +
      path(p.ink, 'M143 100L223 77 245 81 276 100ZM312 100L362 85 384 89 400 80V100Z') +
      grove(p.ink, 205, 89, 6, 25) +
      pine(p.ink, 375, 94, 42) +
      birds(p, 304, 19),
  },
  pass: {
    palette: 'pine',
    draw: (p) =>
      alps(p) +
      path(p.near, 'M0 90L119 52 186 69 222 51 309 75 372 39 400 38V100H0Z') +
      path(p.mid, 'M0 100L245 89 299 69 374 65 400 73V100Z') +
      path(
        p.paper,
        'M276 100Q219 80 325 80C399 80 363 69 318 68Q278 67 301 62Q338 59 302 57Q339 58 308 62Q286 66 326 66C386 66 416 84 325 86Q260 86 307 100Z',
      ) +
      line(p.near, 'M289 100Q240 83 325 83C407 83 375 68 326 67', 1, 0.9) +
      pine(p.ink, 214, 87, 37) +
      pine(p.ink, 199, 90, 53) +
      pine(p.ink, 392, 98, 49) +
      at(
        339,
        81,
        rect(p.accent, -9, -6, 17, 7, 2) +
          rect(p.ink, -5, -9, 10, 5, 2) +
          circle(p.ink, -5, 1, 2) +
          circle(p.ink, 5, 1, 2) +
          (p.dark ? path(p.light, 'M-9-2L-41-6-41 4Z', 0.6) : ''),
      ),
  },
  cairn: {
    palette: 'plum',
    draw: (p) =>
      hills(p) +
      sea(p, 58) +
      path(p.near, 'M0 92L239 84 264 88 315 76 354 78 400 65V100H0Z') +
      repeat(5, (i) =>
        at(
          337 + (i % 2) * 4,
          [80, 67, 55, 45, 37][i],
          path(i % 2 ? p.near : p.ink, 'M-37-3Q-36-13-10-14Q23-16 36-7Q42 2 11 2H-21Q-38 2-37-3') +
            path(i % 2 ? p.mid : p.far, 'M-36-7Q-23-19 24-12Q4-12-7-10Q-20-4-36-7'),
          1 - i * 0.155,
          i % 2 ? 4 : -3,
        ),
      ) +
      path(p.ink, 'M0 100Q229 96 276 89T400 87V100Z') +
      birds(p, 219, 29),
  },
  canyon: {
    palette: 'clay',
    draw: (p) =>
      path(p.far, 'M0 71V37L123 31 137 63 202 47 229 47 239 58 303 52 321 26 343 26 354 52 400 36V100H0Z') +
      path(p.mid, 'M0 100V45L218 50 241 78 284 59 299 34 324 34 332 61 360 56 376 23 400 23V100Z') +
      path(p.water, 'M286 100Q374 85 312 76T344 65Q301 68 329 73Q403 86 341 100Z') +
      path(p.near, 'M0 100V67L185 53 224 64 253 18 271 18 277 48 294 71 310 78ZM353 100L370 78 380 39 400 36V100Z') +
      path(p.accent, 'M243 66L253 18H264L261 56 257 47ZM299 34H316L304 41 299 55ZM371 80L380 39H389L387 58Z') +
      path(p.ink, 'M0 100V74L198 64 244 86 265 82 300 100ZM360 100L400 72V100Z') +
      birds(p, 296, 12),
  },
  pagoda: {
    palette: 'rose',
    draw: (p) =>
      alps(p) +
      path(p.near, 'M0 100L239 91 299 70 334 84 400 54V100Z') +
      line(p.ink, 'M341 29V7', 2) +
      circle(p.gold, 341, 11, 2) +
      repeat(3, (i) =>
        at(
          341,
          30 + i * 17,
          rect(p.accent, -15, 0, 30, 18) +
            rect(p.ink, -12, 4, 24, 13) +
            repeat(3, (j) => rect(p.dark ? p.light : p.paper, -9 + 7 * j, 5, 4, 8)) +
            path(p.ink, 'M-29-3Q-20 0 0-14Q20 0 29-3L23 3H-23Z') +
            line(p.gold, 'M-28-2Q-25 2 0 2T28-2', 1),
          0.75 + i * 0.2,
        ),
      ) +
      path(p.ink, 'M0 100L241 86 275 94 320 79 354 79 400 66V100Z') +
      pine(p.ink, 391, 75, 47) +
      pine(p.ink, 290, 98, 38) +
      birds(p, 235, 17),
  },
} satisfies Record<string, Drawing>;
