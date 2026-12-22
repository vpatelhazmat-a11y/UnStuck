import { DAY, dayString, daysUntil } from './days';
import type { Task } from './model';

/**
 * Routines: tasks that come back. When a repeating task is finished, the
 * finished one stays in the wins jar and a fresh copy, with its steps
 * unticked, rests until its next day. Nothing piles up: a routine left
 * undone simply waits, it never makes a second copy of itself.
 *
 * The copy's id is worked out from the task and its day, so two phones that
 * finish the same routine offline make the same copy, not two.
 */

/** The choices in the task panel. '' means it doesn't repeat; otherwise weekday numbers, 0 = Sunday. */
export const REPEATS: ReadonlyArray<{ v: string; n: string }> = [
  { v: '', n: 'Doesn’t repeat' },
  { v: '0123456', n: 'Every day' },
  { v: '12345', n: 'Every weekday' },
  { v: '1', n: 'Every Monday' },
  { v: '2', n: 'Every Tuesday' },
  { v: '3', n: 'Every Wednesday' },
  { v: '4', n: 'Every Thursday' },
  { v: '5', n: 'Every Friday' },
  { v: '6', n: 'Every Saturday' },
  { v: '0', n: 'Every Sunday' },
];

/** Read weekday numbers from saved data or the panel: sorted, unique, 0 to 6. Undefined if none. */
export function toRepeat(x: unknown): number[] | undefined {
  const raw: unknown[] = typeof x === 'string' ? x.split('').map(Number) : Array.isArray(x) ? x : [];
  const days = [...new Set(raw.filter((d): d is number => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 6))].sort((a, b) => a - b);
  return days.length ? days : undefined;
}

export const repeatValue = (r: readonly number[] | undefined): string => (r ?? []).join('');

export const repeatName = (r: readonly number[]): string => REPEATS.find((x) => x.v === repeatValue(r))?.n ?? 'Repeats';

/** Resting until a later day, so it stays out of the piles for now. */
export function resting(t: Task, now: number = Date.now()): boolean {
  return !t.done && t.wake !== undefined && daysUntil(t.wake, now) > 0;
}

/** Open and not resting: what the piles, Pip's pick, the widgets and nudges look at. */
export function isOpen(t: Task, now: number = Date.now()): boolean {
  return !t.done && !resting(t, now);
}

/** The first repeat day after both today and the day this one was for. */
export function nextDay(t: Task, now: number = Date.now()): string | null {
  if (!t.repeat?.length) return null;
  const ahead = t.wake ? Math.max(0, daysUntil(t.wake, now)) : 0;
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + ahead);
  for (let i = 0; i < 7; i++) {
    d.setDate(d.getDate() + 1);
    if (t.repeat.includes(d.getDay())) return dayString(d.getTime());
  }
  return null;
}

const SERIES = /_r\d{8}$/;
const seriesOf = (id: string): string => id.replace(SERIES, '');

/** The next copy of a routine that was just finished, or null if it doesn't repeat. */
export function nextCopy(t: Task, now: number = Date.now()): Task | null {
  const wake = nextDay(t, now);
  if (!wake) return null;
  return {
    id: `${seriesOf(t.id)}_r${wake.replace(/-/g, '')}`,
    title: t.title,
    bucket: t.bucket,
    energy: t.energy,
    minutes: t.minutes,
    steps: t.steps.map((s) => ({ t: s.t, done: false, at: 0 })),
    spice: t.spice,
    mode: t.mode,
    done: false,
    created: now,
    touched: now,
    repeat: [...t.repeat!],
    ...(t.cue ? { cue: t.cue } : {}),
    wake,
  };
}

/** Add the next copy after finishing a routine. Does nothing if it is already there. */
export function spawnNext(tasks: Task[], t: Task, now: number = Date.now()): Task | null {
  const n = nextCopy(t, now);
  if (!n || tasks.some((x) => x.id === n.id)) return null;
  tasks.push(n);
  return n;
}

/** Undo of finishing: take away the resting copy, unless something was already done on it. */
export function unspawn(tasks: Task[], t: Task, now: number = Date.now()): void {
  const s = seriesOf(t.id);
  for (let i = tasks.length - 1; i >= 0; i--) {
    const x = tasks[i]!;
    if (x.id !== t.id && seriesOf(x.id) === s && resting(x, now) && !x.steps.some((y) => y.done)) tasks.splice(i, 1);
  }
}

/** "tomorrow", "Tuesday" or a date. */
export function wakeLabel(day: string, now: number = Date.now()): string {
  const n = daysUntil(day, now);
  if (n === 1) return 'tomorrow';
  const noon = new Date(now);
  noon.setHours(12, 0, 0, 0);
  const d = new Date(noon.getTime() + n * DAY);
  return n < 7 ? d.toLocaleDateString(undefined, { weekday: 'long' }) : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
