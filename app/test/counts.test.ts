import { validateCounts } from '@unstuck/shared';
import { describe, expect, it } from 'vitest';
import { SEND_EVERY, answer, bump, freshCounts, mayAskCounts, report, reviveCounts, settleReport, stageOf } from '../src/counts';

const T0 = new Date(2026, 5, 1, 9).getTime();
const DAY = 864e5;

describe('anonymous daily totals', () => {
  it('counts nothing before a yes, and forgets everything after a no', () => {
    const c = freshCounts(T0);
    expect(bump(c, 'stone', T0)).toBe(false);
    expect(c.days).toEqual({});
    answer(c, true);
    expect(bump(c, 'stone', T0)).toBe(true);
    answer(c, false);
    expect(c.days).toEqual({});
    expect(report(c, T0 + DAY)).toBeNull();
  });

  it('is offered once, on a later day, after a few stones', () => {
    const c = freshCounts(T0);
    expect(mayAskCounts(c, 9, T0)).toBe(false);
    expect(mayAskCounts(c, 2, T0 + DAY)).toBe(false);
    expect(mayAskCounts(c, 3, T0 + DAY)).toBe(true);
    answer(c, false);
    expect(mayAskCounts(c, 50, T0 + 9 * DAY)).toBe(false);
  });

  it('sends only what is new, and says "first" once per thing and day', () => {
    const c = freshCounts(T0);
    answer(c, true);
    bump(c, 'stone', T0);
    bump(c, 'stone', T0);
    const a = report(c, T0)!;
    expect(a).toEqual({ stage: 'week1', days: [{ day: '2026-06-01', add: { stone: 2 }, first: ['stone'] }] });
    // One more while the report is on its way.
    bump(c, 'stone', T0 + 5);
    settleReport(c, a, T0 + 10);
    expect(report(c, T0 + 20)).toBeNull();
    bump(c, 'timer', T0 + SEND_EVERY);
    expect(report(c, T0 + 10 + SEND_EVERY)!.days).toEqual([{ day: '2026-06-01', add: { stone: 1, timer: 1 }, first: ['timer'] }]);
  });

  it('drops days that are too old, and only ever sends what the server accepts', () => {
    const c = freshCounts(T0);
    answer(c, true);
    for (let i = 0; i < 12; i++) bump(c, 'open', T0 + i * DAY);
    const now = T0 + 11 * DAY;
    const r = report(c, now)!;
    expect(r.days.map((d) => d.day)).toEqual(['2026-06-09', '2026-06-10', '2026-06-11', '2026-06-12']);
    expect(validateCounts(JSON.parse(JSON.stringify(r)), now)).toEqual({ ok: true, value: r });
    expect(stageOf(c, now)).toBe('month1');
    expect(stageOf(c, T0 + 40 * DAY)).toBe('later');
  });

  it('survives a restart and ignores a damaged save', () => {
    const c = freshCounts(T0);
    answer(c, true);
    bump(c, 'sit', T0);
    expect(reviveCounts(JSON.parse(JSON.stringify(c)), T0)).toEqual(c);
    expect(reviveCounts({ yes: 'maybe', from: 'x', days: 4, sent: T0 + DAY }, T0)).toEqual(freshCounts(T0));
  });
});
