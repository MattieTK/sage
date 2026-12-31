import { circle, line, path, rect } from '../ui/illustrations/kit';

// A yellow Lisbon tram, coming up the hill. It stands where the journal's plant does, at the same size.
const window = (x: number, w: number) =>
  rect('#2f5f63', x, 64, w, 32, 3) + path('#8fc0b8', `M${x + 3} 93V67H${x + w * .55}L${x + 3} 93Z`, .55);
export const tram = `<svg xmlns="http://www.w3.org/2000/svg" width="160" height="176" viewBox="0 0 160 176">
${path('#e7dfcb', 'M10 164Q80 153 150 164Q80 173 10 164Z')}
${line('#8a8d7c', 'M46 170L62 152M114 170L98 152', 2.4)}
${line('#5d6b63', 'M80 34L64 12M80 34L96 12M58 12H102', 2.6)}
${path('#e9ddc0', 'M36 50Q38 34 56 33H104Q122 34 124 50Z')}${path('#cdbd97', 'M108 33Q122 35 124 50H112Z')}
${rect('#35584c', 60, 38, 40, 11, 3)}${line('#ffe7a6', 'M67 43.500H80M85 43.500H93', 2.6)}
${path('#f1bd42', 'M30 50H130V138Q130 148 120 148H40Q30 148 30 138Z')}${path('#d99a2b', 'M118 50H130V138Q130 148 120 148H112Q118 146 118 136Z')}
${path('#fff3d6', 'M30 56H130V102H30Z')}${path('#ecdab0', 'M118 56H130V102H118Z')}
${window(37, 22)}${window(64, 32)}${window(101, 22)}
${line('#b9802a', 'M30 104H130', 2)}
${circle('#fff8df', 80, 121, 10)}${circle('#ffe08a', 80, 121, 6.500)}
${circle('#b8483a', 43, 128, 4)}${circle('#b8483a', 117, 128, 4)}
${rect('#4a5249', 38, 144, 84, 8, 3)}${path('#363e38', 'M50 152H110L104 160H56Z')}
</svg>`;
