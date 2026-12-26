// @vitest-environment happy-dom
import { expect, it } from 'vitest';
import { placeTip } from '../src/ui/rich/Chart';

const box = { w: 400, h: 200 };
const size = { w: 80, h: 40 };

it('puts a chart tooltip above what it points at when the plot has room there', () => {
  expect(placeTip({ x: 200, y: 120, below: 160 }, size, box)).toEqual({ left: 200, top: 120, below: false });
});

it('drops a chart tooltip below only when there is no room above it', () => {
  expect(placeTip({ x: 200, y: 20, below: 60 }, size, box)).toEqual({ left: 200, top: 60, below: true });
  // a taller tooltip needs more room: the same point that fits a short one sends a tall one below
  expect(placeTip({ x: 200, y: 50, below: 90 }, size, box).below).toBe(false);
  expect(placeTip({ x: 200, y: 50, below: 90 }, { w: 80, h: 60 }, box).below).toBe(true);
});

it('keeps a chart tooltip above when neither side fits but above has more room', () => {
  expect(placeTip({ x: 200, y: 30, below: 190 }, { w: 80, h: 60 }, box)).toEqual({ left: 200, top: 30, below: false });
});

it('keeps a chart tooltip inside the plot sides by its measured width', () => {
  expect(placeTip({ x: 10, y: 120, below: 160 }, size, box).left).toBe(44);
  expect(placeTip({ x: 395, y: 120, below: 160 }, size, box).left).toBe(356);
  expect(placeTip({ x: 10, y: 120, below: 160 }, { w: 396, h: 40 }, box).left).toBe(200);
});
