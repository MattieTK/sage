// 400 x 100, y down. x=300..380 is the focal point (x=260..400 visible on phones).
// The renderer supplies sky gradient, sun/moon at x=273 y=28 and stars unless sky:false.
// All primitives return SVG markup strings. Only static art, no user data.
export type Palette = 'pine' | 'ocean' | 'gold' | 'rose' | 'ice' | 'plum' | 'clay' | 'mint';
export type Paint = {
  dark: boolean;
  far: string;
  mid: string;
  near: string;
  ink: string; // landscape layers, lightest to darkest
  water: string;
  paper: string;
  accent: string;
  gold: string;
  light: string; // warm windows
};
export type Drawing = { palette: Palette; sky?: boolean; draw: (p: Paint) => string };
export const path = (fill: string, d: string, opacity = 1) => `<path fill="${fill}" d="${d}" opacity="${opacity}"/>`;
export const line = (stroke: string, d: string, width = 1, opacity = 1) =>
  `<path fill="none" stroke="${stroke}" d="${d}" stroke-width="${width}" opacity="${opacity}" stroke-linecap="round" stroke-linejoin="round"/>`;
export const circle = (fill: string, x: number, y: number, r: number, opacity = 1) =>
  `<circle fill="${fill}" cx="${x}" cy="${y}" r="${r}" opacity="${opacity}"/>`;
export const rect = (fill: string, x: number, y: number, w: number, h: number, rx = 0) =>
  `<rect fill="${fill}" x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"/>`;
export const at = (x: number, y: number, svg: string, scale = 1, angle = 0) =>
  `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})">${svg}</g>`;
export const repeat = (n: number, fn: (i: number) => string) => Array.from({ length: n }, (_, i) => fn(i)).join('');
export const pine = (color: string, x: number, y: number, h: number) =>
  at(x, y, path(color, 'M0-40L-7-24H-4L-10-14H-6L-13-3H-1V0H1V-3H13L6-14H10L4-24H7Z'), h / 40);
