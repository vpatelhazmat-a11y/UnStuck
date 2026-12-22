import { describe, expect, it } from 'vitest';
import type { Task } from '../src/model';
import { countStone, freshMoments, mayAskReview, mayOffer, OFFER_EVERY, recapWeek, REVIEW_EVERY, reviveMoments, weekStart } from '../src/moments';
import { winsData, winsText } from '../src/wins';

/** Monday 2026-01-05, local time. */
const at = (day: number, h = 12): number => new Date(2026, 0, day, h).getTime();

describe('moments', () => {
  it('counts stones for life and per day, and unticking takes one back', () => {
    const m = freshMoments();
    expect(countStone(m, at(5))).toBe(1);
    expect(countStone(m, at(5))).toBe(2);
    expect(countStone(m, at(6))).toBe(1);
    expect(m.life).toBe(3);
    expect(countStone(m, at(6), -1)).toBe(0);
    expect(m.life).toBe(2);
    expect(Object.keys(m.days)).toEqual(['2026-01-05']);
    expect(countStone(freshMoments(), at(6), -1)).toBe(0);
  });

  it('keeps only the last 60 days', () => {
    const m = freshMoments();
    for (let i = 0; i < 80; i++) countStone(m, at(1 + i));
    expect(Object.keys(m.days)).toHaveLength(60);
    expect(m.life).toBe(80);
  });

  it('starts an old install from the stones its tasks already show', () => {
    expect(reviveMoments(null, 12).life).toBe(12);
    expect(reviveMoments({ life: 40 }, 12).life).toBe(40);
    expect(reviveMoments({ life: 'x', days: { bad: 3, '2026-01-05': 2 }, recap: 4 }, 0)).toEqual({ ...freshMoments(), days: { '2026-01-05': 2 } });
  });

  it('looks back on Sunday from 4 PM and on Monday, once a week', () => {
    const m = freshMoments();
    expect(weekStart(at(11, 20))).toBe(at(5, 0));
    expect(recapWeek(m, at(10, 20))).toBeNull();
    expect(recapWeek(m, at(11, 10))).toBeNull();
    const w = recapWeek(m, at(11, 18))!;
    expect(w).toEqual({ from: at(5, 0), key: '2026-01-05' });
    expect(recapWeek(m, at(12, 9))).toEqual(w);
    m.recap = w.key;
    expect(recapWeek(m, at(12, 9))).toBeNull();
    expect(recapWeek(m, at(18, 18))?.key).toBe('2026-01-12');
  });

  it('offers Pro once a week at most', () => {
    const m = { ...freshMoments(), offerAt: at(5) };
    expect(mayOffer(m, at(5) + OFFER_EVERY - 1)).toBe(false);
    expect(mayOffer(m, at(5) + OFFER_EVERY)).toBe(true);
  });

  it('asks for a rating only after real use, and at most every four months', () => {
    const m = freshMoments();
    for (let i = 0; i < 12; i++) countStone(m, at(5));
    expect(mayAskReview(m, at(5))).toBe(false);
    countStone(m, at(6));
    countStone(m, at(8));
    expect(mayAskReview(m, at(8))).toBe(true);
    m.reviewAt = at(8);
    expect(mayAskReview(m, at(8) + REVIEW_EVERY - 1)).toBe(false);
    expect(mayAskReview(m, at(8) + REVIEW_EVERY)).toBe(true);
  });
});

describe('the seven-day jar', () => {
  const task = (over: Partial<Task>): Task => ({
    id: 'a',
    title: 'A',
    bucket: 'now',
    energy: 'low',
    minutes: null,
    steps: [],
    spice: 3,
    mode: '',
    done: false,
    created: 0,
    touched: 0,
    ...over,
  });
  it('counts today and the six days before it', () => {
    const tasks = [
      task({ steps: [5, 6, 11].map((d) => ({ t: 'x', done: true, at: at(d, 0) })) }),
      task({ id: 'b', title: 'B', done: true, doneAt: at(4, 23), starts: [at(9)] }),
    ];
    const w = winsData(tasks, at(11, 9), 7);
    expect([w.steps, w.tasks, w.starts]).toEqual([3, 0, 1]);
    expect(winsData(tasks, at(11, 9)).steps).toBe(1);
    expect(winsText(w, 7)).toContain('this week');
  });
});
