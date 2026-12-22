import { describe, expect, it } from 'vitest';
import { DAY, dayString } from '../src/days';
import type { Task } from '../src/model';
import { actionsFor } from '../src/notify';
import {
  COMEBACK_DAYS,
  commit,
  freshState,
  momentOf,
  noteActivity,
  noteOpened,
  noteVisit,
  nudgeContext,
  plan,
  reviveState,
  sampleBeta,
  settle,
  SLOTS,
  tonight,
  WINDOW,
  type NudgeContext,
  type NudgeState,
} from '../src/nudge';
import { rng } from '../src/track';

const usual: NudgeContext = {
  focus: { id: 'task-1', title: 'Do my taxes', step: 'open the tax folder' },
  half: null,
  open: 4,
  yesterday: 0,
  week: 0,
  due: null,
};
/** The same context on every day. */
const always =
  (over: Partial<NudgeContext> = {}) =>
  (): NudgeContext => ({ ...usual, ...over });
const ctx = always();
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
    const n = plan(s, always({ open: 0 }), at(7), rng(1))[0]!;
    expect(n.fam).toBe('next');
    expect(n.kind).toBe('step');
    expect(n.task).toBe('task-1');
    expect(n.body.toLowerCase()).toContain('open the tax folder');
  });

  it('asks for a brain dump when the piles are empty', () => {
    const s = active(freshState(), at(7));
    const n = plan(s, always({ focus: null, open: 0 }), at(7), rng(1))[0]!;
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
    const n = plan(s, always({ due: { id: 'rent', title: 'Rent form', step: 'find the form', when: 'tomorrow' } }), at(7), rng(1))[0]!;
    expect(n.fam).toBe('due');
    expect(n.kind).toBe('due');
    expect(n.task).toBe('rent');
    expect(n.body).toContain('Rent form');
  });

  it('looks back on Sunday evening when the week had stones, and learns nothing from it', () => {
    // Sunday is 21 June. Last here on Saturday.
    const s = active(freshState(), at(12, 0, 20));
    noteActivity(s, at(12, 0, 20), 'stone');
    const p = plan(s, always({ week: 9 }), at(12, 5, 20), rng(1));
    expect(p[0]!.kind).toBe('recap');
    expect(new Date(p[0]!.at).getDay()).toBe(0);
    expect(hourOf(p[0]!.at)).toBe(18);
    expect(p[0]!.body).toContain('9 stones');
    expect(p.filter((n) => n.kind === 'recap')).toHaveLength(1);

    commit(s, p, at(12, 5, 20));
    settle(s, at(23, 0, 21));
    expect(s.msgs[`recap.${p[0]!.tone}`]).toBeUndefined();
    expect(s.ignored).toBe(0);
  });

  it('keeps the recap to the time of day the person picked, and skips it in an empty week or when something is due', () => {
    const s = active({ ...freshState(), slot: 0 }, at(12, 0, 20));
    noteActivity(s, at(12, 0, 20), 'stone');
    expect(hourOf(plan(s, always({ week: 2 }), at(12, 5, 20), rng(1))[0]!.at)).toBeLessThan(11);
    expect(plan(s, always({ week: 0 }), at(12, 5, 20), rng(1))[0]!.kind).not.toBe('recap');
    const due = { id: 'rent', title: 'Rent form', step: null, when: 'tomorrow' as const };
    expect(plan(s, always({ week: 2, due }), at(12, 5, 20), rng(1))[0]!.kind).toBe('due');
  });

  it('learns weekends apart from weekdays', () => {
    const s = freshState();
    for (let i = 0; i < 20; i++) noteActivity(s, at(19, 0, 20), 'stone');
    for (let i = 0; i < 20; i++) noteActivity(s, at(9, 0, 16), 'stone');
    expect(s.weHours[19]).toBeGreaterThan(5);
    expect(s.hours[19]).toBe(0);
    expect(s.hours[9]).toBeGreaterThan(5);
  });

  it('gives people with short visits asks that fit a short visit', () => {
    const s = active(freshState(), at(7));
    noteVisit(s, 1.5);
    noteVisit(s, 0.01);
    expect(s.visit).toBeCloseTo(1.5);
    const r = rng(5);
    for (let i = 0; i < 40; i++) for (const n of plan(s, ctx, at(7), r)) expect(n.body).not.toMatch(/five minutes/i);
  });

  it('offers Tonight only while tonight is still ahead', () => {
    expect(tonight(at(10))).toBe(at(19));
    expect(tonight(at(18, 45))).toBeNull();
    expect(actionsFor({ kind: 'due', at: at(10) }, false)).toBe('nudge-due');
    expect(actionsFor({ kind: 'due', at: at(19, 30) }, true)).toBe('nudge-step-pro');
    expect(actionsFor({ kind: 'recap', at: at(18) }, true)).toBe('nudge-recap');
  });

  it('knows which part of the day it is', () => {
    expect([at(9), at(12), at(15), at(18), at(9, 0, 20)].map(momentOf)).toEqual(['morning', 'midday', 'afternoon', 'evening', 'weekend']);
  });

  describe('words that are true on the day', () => {
    const task = (id: string, over: Partial<Task> = {}): Task => ({
      id,
      title: id,
      bucket: 'soon',
      energy: 'medium',
      minutes: null,
      steps: [],
      spice: 3,
      mode: '',
      done: false,
      created: 0,
      touched: 0,
      ...over,
    });
    const crossed = (t: string, when: number) => ({ t, done: true, at: when });
    const open = (t: string) => ({ t, done: false, at: 0 });

    it('says today or tomorrow as it will be when the nudge arrives', () => {
      const tasks = [task('Rent form', { due: dayString(at(12, 0, 17)) })];
      expect(nudgeContext(tasks, null, at(9)).due).toBeNull();
      expect(nudgeContext(tasks, null, at(9, 0, 16)).due).toMatchObject({ id: 'Rent form', when: 'tomorrow' });
      expect(nudgeContext(tasks, null, at(9, 0, 17)).due).toMatchObject({ when: 'today' });
      expect(nudgeContext(tasks, null, at(9, 0, 18)).due).toBeNull();
    });

    it('counts yesterday from the day the nudge arrives, not the day it was planned', () => {
      const tasks = [task('Do my taxes', { steps: [crossed('a', at(10)), crossed('b', at(11)), open('c')] })];
      expect(nudgeContext(tasks, 'Do my taxes', at(18))).toMatchObject({ yesterday: 0, week: 2, half: { step: 'c', left: 1 } });
      expect(nudgeContext(tasks, 'Do my taxes', at(9, 0, 16)).yesterday).toBe(2);
      expect(nudgeContext(tasks, 'Do my taxes', at(9, 0, 17)).yesterday).toBe(0);
    });

    it('leaves out finished tasks, and routines still resting that day', () => {
      const tasks = [task('done', { done: true }), task('water plants', { repeat: [3], wake: dayString(at(12, 0, 17)) })];
      expect(nudgeContext(tasks, 'done', at(9))).toMatchObject({ focus: null, open: 0 });
      expect(nudgeContext(tasks, null, at(9, 0, 17)).open).toBe(1);
    });

    it('nudges the day before something is due, even if the app isn’t opened again', () => {
      const s = active(freshState(), at(7));
      // Due on Saturday the 20th, so the nudge belongs to Friday the 19th.
      const tasks = [task('Rent form', { due: dayString(at(12, 0, 20)) })];
      const p = plan(s, (t) => nudgeContext(tasks, null, t), at(7), rng(1));
      const due = p.filter((n) => n.fam === 'due');
      expect(due).toHaveLength(1);
      expect(new Date(due[0]!.at).getDate()).toBe(19);
      expect(due[0]!.body).toContain('tomorrow');
      expect(due[0]!.task).toBe('Rent form');
      // Still one a day at most.
      const days = p.map((n) => new Date(n.at).toDateString());
      expect(new Set(days).size).toBe(days.length);
    });

    it('holds those back too once three nudges in a row led to nothing', () => {
      const s = active(freshState(), at(7));
      s.ignored = 3;
      const tasks = [task('Rent form', { due: dayString(at(12, 0, 20)) })];
      expect(
        plan(s, (t) => nudgeContext(tasks, null, t), at(7), rng(1))
          .slice(1)
          .some((n) => n.fam === 'due'),
      ).toBe(false);
    });
  });
});
