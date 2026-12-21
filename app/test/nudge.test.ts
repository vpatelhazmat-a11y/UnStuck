import { describe, expect, it } from 'vitest';
import {
  COMEBACK_DAYS,
  DAY,
  SLOTS,
  WINDOW,
  commit,
  freshState,
  noteActivity,
  noteOpened,
  plan,
  reviveState,
  sampleBeta,
  settle,
  type NudgeContext,
  type NudgeState,
} from '../src/nudge';
import { rng } from '../src/track';

const ctx: NudgeContext = { focus: { title: 'Do my taxes', step: 'open the tax folder' }, half: null, open: 4, yesterday: 0 };
/** Monday 15 June 2026, local time. */
const at = (h: number, m = 0, day = 15): number => new Date(2026, 5, day, h, m).getTime();
const hourOf = (t: number): number => new Date(t).getHours();

function active(s: NudgeState, t: number): NudgeState {
  noteActivity(s, t, 'open');
  return s;
}

describe('Pip’s nudge engine', () => {
  it('plans one daily nudge plus comebacks, all outside quiet hours', () => {
    const s = active(freshState(), at(7));
    const p = plan(s, ctx, at(7), rng(1));
    expect(p.length).toBe(1 + COMEBACK_DAYS.length);
    for (const n of p) {
      expect(hourOf(n.at)).toBeGreaterThanOrEqual(8);
      expect(hourOf(n.at)).toBeLessThan(21);
      expect(n.at).toBeGreaterThan(at(7));
    }
    const days = p.map((n) => new Date(n.at).toDateString());
    expect(new Set(days).size).toBe(days.length);
    expect(p.slice(1).every((n) => n.fam === 'back')).toBe(true);
  });

  it('skips today once a stone is crossed, and starts tomorrow', () => {
    const s = active(freshState(), at(9));
    noteActivity(s, at(9, 5), 'stone');
    const [first] = plan(s, ctx, at(9, 10), rng(2));
    expect(new Date(first!.at).getDate()).toBe(16);
  });

  it('never plans two nudges for the same day as one already sent', () => {
    const s = active(freshState(), at(8));
    const p = plan(s, ctx, at(8), rng(4));
    commit(s, p, at(8));
    const later = p[0]!.at + 5 * 60e3;
    const again = plan(s, ctx, later, rng(5));
    expect(new Date(again[0]!.at).toDateString()).not.toBe(new Date(p[0]!.at).toDateString());
  });

  it('keeps to the time of day the person picked', () => {
    const s = active(freshState(), at(7));
    s.slot = 3;
    for (let i = 0; i < 20; i++) {
      const [n] = plan(s, ctx, at(7), rng(10 + i));
      expect(hourOf(n!.at)).toBeGreaterThanOrEqual(SLOTS[3]!.from);
      expect(hourOf(n!.at)).toBeLessThan(SLOTS[3]!.to);
    }
  });

  it('moves to tomorrow when today’s slot has passed', () => {
    const s = active(freshState(), at(20, 55));
    s.slot = 0;
    const [n] = plan(s, ctx, at(20, 55), rng(3));
    expect(new Date(n!.at).getDate()).toBe(16);
  });

  it('goes quiet after the last comeback day', () => {
    const s = active(freshState(), at(10, 0, 1));
    const last = COMEBACK_DAYS[COMEBACK_DAYS.length - 1]!;
    expect(plan(s, ctx, at(10, 0, 1 + last + 1), rng(1))).toEqual([]);
  });

  it('sends nothing when switched off', () => {
    const s = active(freshState(), at(7));
    s.on = false;
    expect(plan(s, ctx, at(7), rng(1))).toEqual([]);
  });

  it('scores a nudge 1 if a stone follows, 0.5 if only opened, 0 if ignored', () => {
    const s = active(freshState(), at(7));
    commit(
      s,
      [
        { id: 1, at: at(9), slot: 0, fam: 'next', tone: 'calm', tpl: 'a', title: '', body: '', kind: 'step' },
        { id: 2, at: at(9, 0, 16), slot: 0, fam: 'next', tone: 'calm', tpl: 'b', title: '', body: '', kind: 'step' },
        { id: 3, at: at(9, 0, 17), slot: 0, fam: 'next', tone: 'calm', tpl: 'c', title: '', body: '', kind: 'step' },
      ],
      at(7),
    );
    noteActivity(s, at(9, 10), 'stone');
    noteOpened(s, 2);
    settle(s, at(12, 0, 17));
    const m = s.msgs['next.calm']!;
    expect(m.a).toBeCloseTo(1 + 1 + 0.5 + 0);
    expect(m.b).toBeCloseTo(1 + 0 + 0.5 + 1);
    expect(s.ignored).toBe(1);
    // A stone long after the nudge doesn't count for it.
    expect(at(9, 10) - at(9)).toBeLessThan(WINDOW);
  });

  it('backs off to every third day after three ignored nudges, and recovers on activity', () => {
    const s = active(freshState(), at(8));
    s.ignored = 3;
    s.sent = [{ id: 9, at: at(9), slot: 0, fam: 'pick', tone: 'calm', tpl: 'x', scored: true }];
    const [n] = plan(s, ctx, at(10), rng(1));
    expect(new Date(n!.at).getDate()).toBe(18);
    noteActivity(s, at(11), 'stone');
    expect(s.ignored).toBe(0);
  });

  it('learns which time of day works', () => {
    const s = active(freshState(), at(7));
    s.slots = [
      { a: 1, b: 30 },
      { a: 1, b: 30 },
      { a: 1, b: 30 },
      { a: 30, b: 1 },
    ];
    let evening = 0;
    for (let i = 0; i < 50; i++) if (hourOf(plan(s, ctx, at(7), rng(100 + i))[0]!.at) >= 17) evening++;
    expect(evening).toBeGreaterThan(45);
  });

  it('points at the real next step when there is one', () => {
    const s = active(freshState(), at(7));
    s.msgs = { 'next.calm': { a: 50, b: 1 } };
    const n = plan(s, { ...ctx, open: 0 }, at(7), rng(1), 'task-1')[0]!;
    expect(n.fam).toBe('next');
    expect(n.kind).toBe('step');
    expect(n.task).toBe('task-1');
    expect(n.body.toLowerCase()).toContain('open the tax folder');
  });

  it('asks for a brain dump when the piles are empty', () => {
    const s = active(freshState(), at(7));
    const n = plan(s, { focus: null, half: null, open: 0, yesterday: 0 }, at(7), rng(1))[0]!;
    expect(n.fam).toBe('dump');
    expect(n.kind).toBe('dump');
  });

  it('draws Beta samples with the right average', () => {
    const r = rng(42);
    let sum = 0;
    for (let i = 0; i < 4000; i++) sum += sampleBeta(3, 7, r);
    expect(sum / 4000).toBeCloseTo(0.3, 1);
    for (let i = 0; i < 200; i++) {
      const x = sampleBeta(0.5, 0.5, r);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(1);
    }
  });

  it('repairs broken saved state', () => {
    const s = reviveState({ on: false, slot: 9, hours: [1, 2], slots: 'x', msgs: { 'a.b': { a: 'x' } }, sent: [null, { id: 1, at: 5 }] });
    expect(s.on).toBe(false);
    expect(s.slot).toBe('learn');
    expect(s.hours).toHaveLength(24);
    expect(s.slots).toHaveLength(SLOTS.length);
    expect(s.msgs['a.b']).toEqual({ a: 1, b: 1 });
    expect(s.sent).toHaveLength(1);
    expect(reviveState(null)).toEqual(freshState());
  });

  it('drops old scored nudges so saved state stays small', () => {
    const s = freshState();
    s.sent = Array.from({ length: 60 }, (_, i) => ({ id: i, at: at(9) - 30 * DAY, slot: 0, fam: 'pick' as const, tone: 'calm' as const, tpl: 't' }));
    settle(s, at(9));
    expect(s.sent.length).toBe(0);
  });

  it('puts a task due today or tomorrow first', () => {
    const s = active(freshState(), at(7));
    const n = plan(s, { ...ctx, due: { title: 'Rent form', step: 'find the form', when: 'tomorrow' } }, at(7), rng(1), 'rent')[0]!;
    expect(n.fam).toBe('due');
    expect(n.kind).toBe('step');
    expect(n.task).toBe('rent');
    expect(n.body).toContain('Rent form');
  });
});
