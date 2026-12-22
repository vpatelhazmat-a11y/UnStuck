import { describe, expect, it } from 'vitest';
import { DAY, dayString, daysUntil, dueFromText, dueLabel, isDay, whenLabel } from '../src/days';
import { newId, pickScore, pickTask, pruneDone, resumeCandidate, reviveTasks, sampleTasks, type Task } from '../src/model';
import { buddyLine } from '../src/pipLines';
import { winsData, winsText } from '../src/wins';

const task = (over: Partial<Task> = {}): Task => ({
  id: newId(),
  title: 'T',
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

describe('ids', () => {
  it('are unique and valid sync row ids', () => {
    const ids = new Set(Array.from({ length: 2000 }, newId));
    expect(ids.size).toBe(2000);
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
  });
});

describe('reviveTasks', () => {
  it('keeps good tasks and repairs or drops bad ones', () => {
    const out = reviveTasks([
      { id: 'a1', title: 'Good', bucket: 'now', energy: 'high', steps: [{ t: 'x', done: true, at: 5 }, { nope: 1 }], spice: 9, mode: 'hacking', touched: 3 },
      { id: 'a2' },
      'junk',
      { id: 'a3', title: 'Fixed', bucket: 'later', energy: 'max' },
    ]);
    expect(out.map((t) => t.title)).toEqual(['Good', 'Fixed']);
    expect(out[0]).toMatchObject({ bucket: 'now', energy: 'high', spice: 3, mode: '', steps: [{ t: 'x', done: true, at: 5 }] });
    expect(out[1]).toMatchObject({ bucket: 'soon', energy: 'medium', steps: [] });
    expect(reviveTasks(null)).toEqual([]);
    expect(reviveTasks({})).toEqual([]);
  });
  it('round-trips the sample tasks', () => {
    const s = sampleTasks();
    expect(reviveTasks(JSON.parse(JSON.stringify(s)))).toEqual(s);
  });
});

describe('pick for me', () => {
  it('prefers urgent, energy-matched, in-progress tasks', () => {
    const tasks = [
      task({ title: 'heavy someday', bucket: 'someday', energy: 'high' }),
      task({ title: 'light now', bucket: 'now', energy: 'low', minutes: 5 }),
      task({ title: 'done', bucket: 'now', energy: 'low', done: true }),
    ];
    expect(pickTask(tasks, 'low', () => 0)?.title).toBe('light now');
    expect(pickTask([task({ done: true })], 'low')).toBeNull();
  });
});

describe('wins', () => {
  it('counts today only', () => {
    const now = new Date(2026, 5, 10, 15).getTime();
    const tasks = [
      task({ title: 'A', done: true, doneAt: now - 3600e3 }),
      task({
        title: 'B',
        steps: [
          { t: 's', done: true, at: now - 60e3 },
          { t: 's2', done: true, at: now - 3 * 864e5 },
        ],
        starts: [now - 1000, now - 5 * 864e5],
      }),
    ];
    const w = winsData(tasks, now);
    expect(w).toMatchObject({ tasks: 1, steps: 1, starts: 1 });
    expect(winsText(w)).toContain('Finished: A');
    expect(winsText(winsData([], now))).toContain('Showed up');
  });
});

describe('resume and labels', () => {
  it('finds the most recent half-done task', () => {
    const a = task({
      title: 'old',
      touched: 1,
      steps: [
        { t: 'a', done: true, at: 1 },
        { t: 'b', done: false, at: 0 },
      ],
    });
    const b = task({
      title: 'new',
      touched: 2,
      steps: [
        { t: 'a', done: true, at: 1 },
        { t: 'b', done: false, at: 0 },
      ],
    });
    expect(resumeCandidate([a, b, task()])?.title).toBe('new');
    const now = new Date(2026, 5, 10, 15).getTime();
    expect(whenLabel(now - 3600e3, now)).toBe('Earlier today');
    expect(whenLabel(now - 864e5, now)).toBe('Yesterday');
    expect(whenLabel(now - 30 * 864e5, now)).toBe('Last time');
  });
  it('buddy lines fill in the step and never leave a placeholder', () => {
    for (let n = 0; n < 40; n++) {
      expect(buddyLine(n, 'Open laptop')).not.toContain('{step}');
      expect(buddyLine(n, null)).not.toContain('{step}');
    }
  });
});

describe('pruneDone', () => {
  it('drops old finished tasks, caps the rest, never touches open ones', () => {
    const now = Date.now();
    const old = task({ title: 'old', done: true, doneAt: now - 400 * DAY });
    const recent = task({ title: 'recent', done: true, doneAt: now - DAY });
    const open = task({ title: 'open', touched: now - 900 * DAY });
    expect(pruneDone([old, recent, open], now).map((t) => t.title)).toEqual(['recent', 'open']);
    const many = Array.from({ length: 600 }, (_, i) => task({ done: true, doneAt: now - i * 1000 }));
    expect(pruneDone(many, now)).toHaveLength(500);
  });
});

describe('due dates', () => {
  const noon = new Date(2026, 5, 15, 12).getTime();
  it('accepts only real calendar days', () => {
    expect(isDay('2026-06-15')).toBe(true);
    expect(isDay('2026-02-30')).toBe(false);
    expect(isDay('15/06/2026')).toBe(false);
    expect(dayString(noon)).toBe('2026-06-15');
  });

  it('counts days across month ends and daylight-saving changes', () => {
    expect(daysUntil('2026-06-15', noon)).toBe(0);
    expect(daysUntil('2026-06-16', noon)).toBe(1);
    expect(daysUntil('2026-06-14', noon)).toBe(-1);
    expect(daysUntil('2026-07-01', noon)).toBe(16);
    expect(daysUntil('2026-11-02', new Date(2026, 9, 31, 23).getTime())).toBe(2);
  });

  it('labels gently, never "overdue"', () => {
    expect(dueLabel('2026-06-15', noon)).toBe('Due today');
    expect(dueLabel('2026-06-16', noon)).toBe('Due tomorrow');
    expect(dueLabel('2026-06-10', noon)).toMatch(/^Was due /);
    expect(dueLabel('2026-06-18', noon)).toMatch(/^Due /);
  });

  it('keeps a valid due date through saving, and drops a broken one', () => {
    const [a, b] = reviveTasks([
      { id: 'a', title: 'A', due: '2026-06-16' },
      { id: 'b', title: 'B', due: 'tomorrow' },
    ]);
    expect(a!.due).toBe('2026-06-16');
    expect(b!.due).toBeUndefined();
  });

  it('lets Pip’s pick favour what is due soon', () => {
    const [t] = reviveTasks([{ id: 'a', title: 'A', bucket: 'someday', energy: 'medium' }]);
    const base = pickScore(t!, 'medium', () => 0, noon);
    expect(pickScore({ ...t!, due: '2026-06-15' }, 'medium', () => 0, noon)).toBe(base + 5);
    expect(pickScore({ ...t!, due: '2026-06-16' }, 'medium', () => 0, noon)).toBe(base + 3);
    expect(pickScore({ ...t!, due: '2026-08-01' }, 'medium', () => 0, noon)).toBe(base);
  });
});

describe('a deadline named in a thought', () => {
  const tue = new Date(2026, 11, 22, 21, 30).getTime(); // Tuesday 22 December 2026, evening

  it.each([
    ['renew car registration before friday', '2026-12-25'],
    ['Send the form by Monday!', '2026-12-28'],
    ['slides due Thurs', '2026-12-24'],
    ['dentist on Wednesday', '2026-12-23'],
    ['hand in essay by Tuesday', '2026-12-22'],
    ['call the bank tomorrow', '2026-12-23'],
    ['pack the day after tomorrow', '2026-12-24'],
    ['pay rent due today', '2026-12-22'],
    ['book flights by Jan 5', '2027-01-05'],
    ['book flights before 5th of January', '2027-01-05'],
    ['return parcel by December 30th', '2026-12-30'],
    ['pay rent by the 1st', '2027-01-01'],
    ['invoice due the 28th', '2026-12-28'],
    ['renew the lease by the 31st', '2026-12-31'],
  ])('%s', (text, day) => expect(dueFromText(text, tue)).toBe(day));

  it.each([
    'learn piano',
    'plan Friday drinks',
    'reply to Priya about Saturday',
    'pack for tomorrow’s trip',
    'call mom back today',
    'go to bed before sun comes up',
    'fix the light on the 2nd floor',
    'clean by the 3rd shelf',
    'maybe a trip in May',
    'by February 30',
    'water plants on Mondays',
  ])('leaves "%s" without a date', (text) => expect(dueFromText(text, tue)).toBeUndefined());

  it('rolls over to a month that has the day', () => {
    const lateFeb = new Date(2027, 1, 10, 12).getTime();
    expect(dueFromText('report by the 30th', lateFeb)).toBe('2027-03-30');
  });
});
