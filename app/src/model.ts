import { cut, isBucket, isEnergy, isMode, isSpice, type Bucket, type Energy, type Mode, type Spice } from '@unstuck/shared';
import { DAY, daysUntil, isDay } from './days';
import { isOpen, toRepeat } from './routine';

/* ---------------- types ---------------- */

export interface Step {
  t: string;
  done: boolean;
  /** When it was ticked (epoch ms), 0 if not done. */
  at: number;
}

export interface Task {
  id: string;
  title: string;
  bucket: Bucket;
  energy: Energy;
  minutes: number | null;
  steps: Step[];
  spice: Spice;
  mode: Mode;
  done: boolean;
  doneAt?: number;
  created: number;
  touched: number;
  /** Times the five-minute timer was started on this task. */
  starts?: number[];
  /** Optional due date, a local calendar day as YYYY-MM-DD. */
  due?: string;
  /** Weekdays it comes back on, 0 = Sunday. See routine.ts. */
  repeat?: number[];
  /** A routine resting until this local day (YYYY-MM-DD). */
  wake?: string;
  /** "When will I start?", in the person's words: "After coffee". */
  cue?: string;
}

/* ---------------- where a task stands ---------------- */

/** The first stone that isn't crossed yet: -1 when they all are, or when there are none. */
export const nextStepIndex = (t: Pick<Task, 'steps'>): number => t.steps.findIndex((s) => !s.done);
export const nextStep = (t: Pick<Task, 'steps'>): Step | undefined => t.steps[nextStepIndex(t)];
export const stonesDone = (t: Pick<Task, 'steps'>): number => t.steps.filter((s) => s.done).length;
/** Some stones are crossed and some aren't. */
export const started = (t: Pick<Task, 'steps'>): boolean => stonesDone(t) > 0 && nextStep(t) !== undefined;

/* ---------------- constants ---------------- */

export const BUCKET_INFO: ReadonlyArray<{ k: Bucket; n: string; s: string }> = [
  { k: 'now', n: 'Now', s: 'today-ish' },
  { k: 'soon', n: 'Soon', s: 'this week' },
  { k: 'someday', n: 'Someday', s: 'no pressure' },
];

export const ENERGY_LABEL: Readonly<Record<Energy, string>> = { low: 'Low energy', medium: 'Some energy', high: 'High energy' };
export const SPICE_LABEL = ['', 'Big chunks', 'A few steps', 'Bite-size', 'Small bites', 'Tiny crumbs'] as const;
export const SPICE_COUNT = [0, 3, 5, 8, 11, 15] as const;

/* ---------------- ids ---------------- */

export function newId(): string {
  const rnd = crypto.getRandomValues(new Uint8Array(6));
  return (
    Date.now().toString(36) +
    Array.from(rnd, (b) => b.toString(36).padStart(2, '0'))
      .join('')
      .slice(0, 9)
  );
}

/* ---------------- sample content (never saved) ---------------- */

export function sampleTasks(now: number = Date.now()): Task[] {
  const y = now - DAY;
  const mk = (title: string, bucket: Bucket, energy: Energy, minutes: number, extra: Partial<Task> = {}): Task => ({
    id: newId(),
    title,
    bucket,
    energy,
    minutes,
    steps: [],
    spice: 3,
    mode: '',
    done: false,
    created: y - DAY,
    touched: y - DAY * 2,
    ...extra,
  });
  const tax = [
    'Find last year’s return in your email',
    'Make a folder called Taxes 2026',
    'Download the W-2 from the payroll site',
    'Photo the charity receipts on the fridge',
    'Open the tax software and log in',
    'Type in the W-2 numbers',
    'Add the charity receipts',
    'Skim the summary page for anything weird',
    'Submit and save the confirmation',
  ];
  return [
    mk('Do the taxes', 'now', 'high', 90, {
      spice: 4,
      mode: 'admin',
      touched: y,
      starts: [now - 3 * 36e5],
      steps: tax.map((t, i) => ({ t, done: i < 4, at: i < 4 ? y - (4 - i) * 6e5 : 0 })),
    }),
    mk('Reply to Priya about Saturday', 'now', 'low', 5),
    mk('Take the gym bag out of the car', 'now', 'low', 3),
    mk('Book a dentist cleaning', 'soon', 'medium', 10),
    mk('Renew passport', 'soon', 'medium', 40),
    mk('Clear the desk', 'soon', 'low', 15, {
      spice: 2,
      steps: [
        { t: 'Throw out the obvious trash', done: true, at: now - 36e5 },
        { t: 'Put mugs in the kitchen', done: true, at: now - 33e5 },
        { t: 'Stack the papers in one pile', done: false, at: 0 },
        { t: 'Wipe the surface', done: false, at: 0 },
      ],
    }),
    mk('Answer the landlord’s email', 'now', 'low', 10, { done: true, doneAt: now - 2 * 36e5 }),
    mk('Sort old phone photos', 'someday', 'medium', 60),
    mk('Learn to bake bread', 'someday', 'high', 120),
  ];
}

/* ---------------- loading saved data safely ---------------- */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Rebuild tasks from storage, dropping anything malformed instead of crashing. */
export function reviveTasks(raw: unknown): Task[] {
  if (!Array.isArray(raw)) return [];
  const out: Task[] = [];
  for (const r of raw) {
    if (!isObj(r) || typeof r.id !== 'string' || typeof r.title !== 'string' || !r.title) continue;
    // Generous caps: they only stop runaway data (a damaged file or backup), never real use.
    const steps = Array.isArray(r.steps)
      ? r.steps
          .filter(isObj)
          .filter((s) => typeof s.t === 'string' && s.t)
          .slice(0, 80)
          .map((s) => ({ t: cut(String(s.t), 400), done: s.done === true, at: typeof s.at === 'number' ? s.at : 0 }))
      : [];
    const repeat = toRepeat(r.repeat);
    out.push({
      id: r.id,
      title: cut(r.title, 300),
      bucket: isBucket(r.bucket) ? r.bucket : 'soon',
      energy: isEnergy(r.energy) ? r.energy : 'medium',
      minutes: typeof r.minutes === 'number' && r.minutes > 0 ? r.minutes : null,
      steps,
      spice: isSpice(r.spice) ? r.spice : 3,
      mode: isMode(r.mode) ? r.mode : '',
      done: r.done === true,
      ...(typeof r.doneAt === 'number' ? { doneAt: r.doneAt } : {}),
      created: typeof r.created === 'number' ? r.created : 0,
      touched: typeof r.touched === 'number' ? r.touched : 0,
      ...(Array.isArray(r.starts) ? { starts: r.starts.filter((x): x is number => typeof x === 'number').slice(-40) } : {}),
      ...(typeof r.due === 'string' && isDay(r.due) ? { due: r.due } : {}),
      ...(repeat ? { repeat } : {}),
      ...(typeof r.wake === 'string' && isDay(r.wake) ? { wake: r.wake } : {}),
      ...(typeof r.cue === 'string' && r.cue.trim() ? { cue: cut(r.cue.trim(), 40) } : {}),
    });
  }
  return out;
}

/**
 * Finished tasks are kept for the wins jar and history, but not forever:
 * everything is rewritten on each save, so an ever-growing list would slow the
 * app down after months of use. Open tasks are never touched.
 */
export const DONE_KEEP_DAYS = 180;
export const DONE_KEEP_MAX = 500;

export function pruneDone(tasks: Task[], now: number = Date.now()): Task[] {
  const cutoff = now - DONE_KEEP_DAYS * DAY;
  const keepDone = new Set(
    tasks
      .filter((t) => t.done && (t.doneAt ?? t.touched) >= cutoff)
      .sort((a, b) => (b.doneAt ?? b.touched) - (a.doneAt ?? a.touched))
      .slice(0, DONE_KEEP_MAX)
      .map((t) => t.id),
  );
  return tasks.filter((t) => !t.done || keepDone.has(t.id));
}

/* ---------------- pick for me ---------------- */

const LEVEL: Readonly<Record<Energy, number>> = { low: 1, medium: 2, high: 3 };

/** Higher is a better fit for the energy the person has right now. */
export function pickScore(t: Task, en: Energy, rand: () => number = Math.random, now: number = Date.now()): number {
  let s = { now: 4, soon: 2, someday: 0 }[t.bucket];
  if (t.due) {
    const n = daysUntil(t.due, now);
    s += n <= 0 ? 5 : n === 1 ? 3 : n <= 3 ? 1 : 0;
  }
  // A routine on its own day.
  if (t.wake && daysUntil(t.wake, now) === 0) s += 2;
  const gap = LEVEL[t.energy] - LEVEL[en];
  s += gap <= 0 ? 3 + gap : -3 * gap;
  if (started(t)) s += 2;
  if (t.minutes && t.minutes <= 15 && en === 'low') s += 2;
  return s + rand() * 1.5;
}

export function pickTask(tasks: Task[], en: Energy, rand: () => number = Math.random): Task | null {
  const open = tasks.filter((t) => isOpen(t));
  if (!open.length) return null;
  return open.map((t) => ({ t, s: pickScore(t, en, rand) })).sort((a, b) => b.s - a.s)[0]!.t;
}

/* ---------------- resume card ---------------- */

export function resumeCandidate(tasks: Task[]): Task | null {
  return tasks.filter((t) => isOpen(t) && started(t)).sort((a, b) => b.touched - a.touched)[0] ?? null;
}
