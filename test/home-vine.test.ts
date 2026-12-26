import { expect, it } from 'vitest';
import { trace } from '../src/home/Vine';

it.each([320, 390, 768, 1280, 1920])('draws in scroll order with a crossing at each section gap at %ipx', width => {
  const boundaries = [3150, 4480, 6920];
  const joints = trace(width, 2000, boundaries, 7600);
  for (const [i, joint] of joints.entries()) {
    expect(joint.x).toBeGreaterThan(0);
    expect(joint.x).toBeLessThan(width);
    if (!i) continue;
    const previous = joints[i - 1];
    expect(joint.at).toBeGreaterThan(previous.at);
    expect(joint.curve.startsWith(`M${previous.x} ${previous.y} C`)).toBe(true);
    if ((previous.x < width / 2) !== (joint.x < width / 2)) {
      expect(boundaries.some(y => Math.abs(y - joint.y) < 30)).toBe(true);
    }
  }
  for (const y of boundaries) expect(joints.some(j => j.y === y && Math.abs(j.x - width / 2) < width * .04)).toBe(true);
});
