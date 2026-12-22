import { describe, expect, it } from 'vitest';
import { pickTask, reviveTasks, type Task } from '../src/model';
import { REPEATS, isOpen, nextCopy, nextDay, repeatValue, resting, spawnNext, toRepeat, unspawn, wakeLabel } from '../src/routine';

/** Monday 15 June 2026, noon local. */
const MON = new Date(2026, 5, 15, 12).getTime();
const at = (day: number, h = 12): number => new Date(2026, 5, day, h).getTime();
const task = (extra: Partial<Task> = {}): Task => ({
  id: 'abcdefgh1234',
  title: 'Take meds',
  bucket: 'now',
  energy: 'low',
  minutes: 2,
  steps: [
    { t: 'Fill a glass', done: true, at: MON },
    { t: 'Take them', done: true, at: MON },
  ],
  spice: 3,
  mode: '',
  done: false,
  created: 1,
  touched: 1,
  ...extra,
});

describe('routines', () => {
  it('finds the next day for every choice in the panel', () => {
    const want: Record<string, string | null> = {
      '': null,
      '0123456': '2026-06-16',
      '12345': '2026-06-16',
      '1': '2026-06-22',
      '2': '2026-06-16',
      '0': '2026-06-21',
    };
    for (const [v, d] of Object.entries(want)) expect(nextDay(task({ repeat: toRepeat(v) }), MON), v).toBe(d);
    // Friday to Monday for weekdays.
    expect(nextDay(task({ repeat: toRepeat('12345') }), at(19))).toBe('2026-06-22');
  });

  it('works late at night and across a clock change', () => {
    expect(nextDay(task({ repeat: toRepeat('0123456') }), at(15, 23))).toBe('2026-06-16');
    expect(nextDay(task({ repeat: toRepeat('0123456') }), new Date(2026, 9, 31, 23, 30).getTime())).toBe('2026-11-01');
    expect(nextDay(task({ repeat: toRepeat('0123456') }), new Date(2026, 2, 7, 23, 30).getTime())).toBe('2026-03-08');
  });

  it('comes back fresh: steps unticked, resting until its day, then open', () => {
    const n = nextCopy(task({ repeat: toRepeat('0123456'), due: '2026-06-15', cue: 'After coffee' }), MON)!;
    expect(n.cue).toBe('After coffee');
    expect(n.steps.every((s) => !s.done && s.at === 0)).toBe(true);
    expect(n.due).toBeUndefined();
    expect(resting(n, MON)).toBe(true);
    expect(isOpen(n, MON)).toBe(false);
    expect(isOpen(n, at(16, 0))).toBe(true);
    expect(isOpen(n, at(20))).toBe(true);
  });

  it('gives two phones the same copy, and an id sync accepts, however many times it repeats', () => {
    let t = task({ repeat: toRepeat('0123456') });
    expect(nextCopy(t, at(15, 9))!.id).toBe(nextCopy(t, at(15, 21))!.id);
    for (let d = 15; d < 25; d++) t = nextCopy(t, at(d))!;
    expect(t.id).toBe('abcdefgh1234_r20260625');
    expect(t.id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });

  it('finishing a resting one early moves on to the day after it', () => {
    const n = nextCopy(task({ repeat: toRepeat('0123456') }), MON)!;
    expect(nextCopy(n, MON)!.wake).toBe('2026-06-17');
  });

  it('never makes a second copy, and undo takes the copy away', () => {
    const t = task({ repeat: toRepeat('2') });
    const tasks = [t];
    t.done = true;
    expect(spawnNext(tasks, t, MON)).not.toBeNull();
    expect(spawnNext(tasks, t, MON)).toBeNull();
    expect(tasks).toHaveLength(2);
    unspawn(tasks, t, MON);
    expect(tasks).toEqual([t]);
  });

  it('undo keeps a copy that already has progress', () => {
    const t = task({ repeat: toRepeat('2'), done: true });
    const tasks = [t];
    spawnNext(tasks, t, MON)!.steps[0]!.done = true;
    unspawn(tasks, t, MON);
    expect(tasks).toHaveLength(2);
  });

  it('Pip never picks a resting routine', () => {
    const n = nextCopy(task({ repeat: toRepeat('0123456') }), Date.now())!;
    expect(pickTask([n], 'low')).toBeNull();
  });

  it('survives saving, and drops broken values', () => {
    const [a, b] = reviveTasks([
      { id: 'a', title: 'A', repeat: [3, 1, 1, 9, 'x'], wake: '2026-06-16' },
      { id: 'b', title: 'B', repeat: [], wake: 'soon' },
    ]);
    expect(a!.repeat).toEqual([1, 3]);
    expect(a!.wake).toBe('2026-06-16');
    expect(b!.repeat).toBeUndefined();
    expect(b!.wake).toBeUndefined();
    for (const r of REPEATS) expect(repeatValue(toRepeat(r.v)).split('').sort()).toEqual(r.v.split('').sort());
  });

  it('says when it is back', () => {
    expect(wakeLabel('2026-06-16', MON)).toBe('tomorrow');
    expect(wakeLabel('2026-06-19', MON)).toBe(new Date(2026, 5, 19).toLocaleDateString(undefined, { weekday: 'long' }));
  });
});
