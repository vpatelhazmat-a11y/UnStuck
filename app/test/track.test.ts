import { describe, expect, it } from 'vitest';
import { blob, layout, pipPos, rng, trailPath } from '../src/track';

const steps = (n: number, done = 0) => Array.from({ length: n }, (_, i) => ({ done: i < done }));

describe('track geometry', () => {
  it('keeps every stone inside the width at phone and desktop sizes', () => {
    for (const W of [320, 390, 560, 900, 1200]) {
      for (const n of [0, 1, 3, 9, 16, 40]) {
        const L = layout(steps(n), W);
        expect(L.st).toHaveLength(n);
        for (const s of L.st) {
          expect(s.x - s.r).toBeGreaterThanOrEqual(0);
          expect(s.x + s.r).toBeLessThanOrEqual(W);
          expect(s.y).toBeLessThan(L.H);
        }
        expect(Number.isFinite(L.H)).toBe(true);
      }
    }
  });
  it('places Pip at the start, on the last ticked stone, or on the far bank', () => {
    expect(pipPos(steps(5), 600).x).toBe(layout(steps(5), 600).start.x);
    const mid = pipPos(steps(5, 2), 600);
    expect(mid.x).toBeCloseTo(layout(steps(5), 600).st[1]!.x);
    expect(pipPos(steps(5, 5), 600).x).toBeCloseTo(layout(steps(5), 600).end.x - 8);
    expect(pipPos(null, 600)).toEqual(pipPos(steps(0), 600));
  });
  it('draws deterministic outlines and valid paths', () => {
    expect(blob(10, 10, 5, 3, 1)).toBe(blob(10, 10, 5, 3, 1));
    expect(blob(10, 10, 5, 3, 1)).toMatch(/^M[\d.\- ]+( Q[\d.\- ]+)+Z$/);
    const r = rng(0);
    for (let i = 0; i < 100; i++) {
      const v = r();
      expect(v).toBeGreaterThan(0);
      expect(v).toBeLessThan(1);
    }
    const L = layout(steps(12), 400);
    expect(trailPath([L.start, ...L.st, L.end], L)).not.toMatch(/NaN|Infinity/);
  });
});
