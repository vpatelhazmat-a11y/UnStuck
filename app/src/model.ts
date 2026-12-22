import { cut, type Bucket, type Energy, type Mode, type Spice } from '@unstuck/shared';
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

/* ---------------- constants ---------------- */

export const DAY = 864e5;

export const BUCKET_INFO: ReadonlyArray<{ k: Bucket; n: string; s: string }> = [
  { k: 'now', n: 'Now', s: 'today-ish' },
  { k: 'soon', n: 'Soon', s: 'this week' },
  { k: 'someday', n: 'Someday', s: 'no pressure' },
];

export const ENERGY_LABEL: Readonly<Record<Energy, string>> = { low: 'Low energy', medium: 'Some energy', high: 'High energy' };
export const SPICE_LABEL = ['', 'Big chunks', 'A few steps', 'Bite-size', 'Small bites', 'Tiny crumbs'] as const;
export const SPICE_COUNT = [0, 3, 5, 8, 11, 15] as const;

export const CHEER = [
  'Plip! One stone closer.',
  'Nice hop.',
  'That one counts.',
  'Look at you, crossing a river.',
  'Stone secured.',
  'Wheee.',
  'Tiny step, real progress.',
  'The far shore just got closer.',
];

export const POKE = [
  'Ribbit. That tickles.',
  'Boop received.',
  'I’m Pip. Professional stone-hopper.',
  'Okay okay, back to the river.',
  'You found my secret button.',
  '*happy frog wobble*',
  'Ribbit ribbit. That means “you’ve got this.”',
];

/** Body-double check-ins. Local on purpose: they cost nothing and work offline. `{step}` is filled in when there is one. */
export const BUDDY = [
  'Still here. What’s the very next tiny thing?',
  'Quick check: still on the stone, or did a tab wander off with you? Come on back, no fuss.',
  'You’re doing it. Slow counts.',
  'Stuck? Make the stone smaller. That’s allowed.',
  'Water break? Then one more stone.',
  'Shoulders down, jaw unclenched. Next stone whenever you’re ready.',
  'Hey. You started. That was the hard part.',
  'Still on “{step}”? Two more minutes, then decide.',
  'Just “{step}”. Nothing else needs you right now.',
  'If “{step}” feels big, tap “smaller”. I’ll wait.',
  'Messy progress is still progress.',
  'Halfway through a thing is a real place to be.',
  'You don’t have to feel ready. You just have to touch the next stone.',
  'I’m right here on my lily pad. Keep going.',
  'Brain wandered? Totally normal. Back to “{step}”.',
  'Tiny win check: anything you can tick off?',
];

export function buddyLine(n: number, step: string | null, rand: () => number = Math.random): string {
  const pool = step ? BUDDY : BUDDY.filter((l) => !l.includes('{step}'));
  const line = pool[(n + Math.floor(rand() * 3)) % pool.length] ?? BUDDY[0]!;
  return step ? line.replace('{step}', step) : line;
}

/* ---------------- ids and time ---------------- */

export function newId(): string {
  const rnd = crypto.getRandomValues(new Uint8Array(6));
  return (
    Date.now().toString(36) +
    Array.from(rnd, (b) => b.toString(36).padStart(2, '0'))
      .join('')
      .slice(0, 9)
  );
}

export function dayKey(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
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
    const spice = r.spice === 1 || r.spice === 2 || r.spice === 3 || r.spice === 4 || r.spice === 5 ? r.spice : 3;
    const bucket = r.bucket === 'now' || r.bucket === 'soon' || r.bucket === 'someday' ? r.bucket : 'soon';
    const energy = r.energy === 'low' || r.energy === 'medium' || r.energy === 'high' ? r.energy : 'medium';
    const mode = ['', 'studying', 'cleaning', 'work', 'admin', 'creative'].includes(r.mode as string) ? (r.mode as Mode) : '';
    out.push({
      id: r.id,
      title: cut(r.title, 300),
      bucket,
      energy,
      minutes: typeof r.minutes === 'number' && r.minutes > 0 ? r.minutes : null,
      steps,
      spice,
      mode,
      done: r.done === true,
      ...(typeof r.doneAt === 'number' ? { doneAt: r.doneAt } : {}),
      created: typeof r.created === 'number' ? r.created : 0,
      touched: typeof r.touched === 'number' ? r.touched : 0,
      ...(Array.isArray(r.starts) ? { starts: r.starts.filter((x): x is number => typeof x === 'number').slice(-40) } : {}),
      ...(typeof r.due === 'string' && isDay(r.due) ? { due: r.due } : {}),
      ...(toRepeat(r.repeat) ? { repeat: toRepeat(r.repeat)! } : {}),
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

const LEVEL: Record<Energy, number> = { low: 1, medium: 2, high: 3 };

/** Higher is a better fit for the energy the person has right now. */
/* ---------------- due dates ---------------- */

const DAY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real calendar day written as YYYY-MM-DD. */
export function isDay(s: string): boolean {
  const m = DAY_RE.exec(s);
  if (!m) return false;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]);
}

/** Today (or another moment) as YYYY-MM-DD, local time. */
export function dayString(t: number = Date.now()): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Whole days from today until the due day: 0 today, 1 tomorrow, negative if it has passed. */
export function daysUntil(due: string, now: number = Date.now()): number {
  const m = DAY_RE.exec(due);
  if (!m) return NaN;
  const a = new Date(now);
  const from = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const to = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Math.round((to - from) / DAY);
}

/** Short, calm label for a card. A passed date is stated plainly, never as "overdue". */
export function dueLabel(due: string, now: number = Date.now()): string {
  const n = daysUntil(due, now);
  if (Number.isNaN(n)) return '';
  const m = DAY_RE.exec(due)!;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (n < 0) return `Was due ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
  if (n === 0) return 'Due today';
  if (n === 1) return 'Due tomorrow';
  if (n < 7) return `Due ${d.toLocaleDateString(undefined, { weekday: 'short' })}`;
  return `Due ${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const LEAD = String.raw`\b(?:by|before|until|due(?:\s+(?:on|by))?)\s+(?:this\s+)?`;
const LEAD_ON = String.raw`\b(?:by|before|until|on|due(?:\s+(?:on|by))?)\s+(?:this\s+)?`;
const MONTH = String.raw`(jan|feb|mar|apr|may|june?|july?|aug|sept?|oct|nov|dec)[a-z]*\.?`;
const NTH = String.raw`(\d{1,2})(?:st|nd|rd|th)?`;
const TODAY_RE = new RegExp(`${LEAD}(?:today|tonight)\\b`, 'i');
const TOMORROW_RE = /\b(day after )?tomorrow\b(?!['’]s)/i;
const WEEKDAY_RE = new RegExp(`${LEAD_ON}(${WEEKDAYS.join('|')}|mon|tues?|wed|thu(?:rs?)?|fri)\\b`, 'i');
const MONTH_DAY_RE = new RegExp(`${LEAD_ON}(?:the\\s+)?(?:${MONTH}\\s+${NTH}|${NTH}\\s+(?:of\\s+)?${MONTH})\\b`, 'i');
const THE_NTH_RE = new RegExp(`${LEAD}the\\s+(\\d{1,2})(?:st|nd|rd|th)\\b(?!\\s+(?!(?:of|or|for|at|to)\\b)[a-z])`, 'i');

/**
 * The deadline a thought names out loud: "by Friday", "before 5 January", "tomorrow", "by the 1st".
 * Only clear wording counts. "Lunch with Fri" or "sometime in May" gives nothing, and the person can
 * always pick a day by hand.
 */
export function dueFromText(text: string, now: number = Date.now()): string | undefined {
  const d = new Date(now);
  const plus = (n: number): string => dayString(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12).getTime());
  if (TODAY_RE.test(text)) return plus(0);
  const tomorrow = TOMORROW_RE.exec(text);
  if (tomorrow) return plus(tomorrow[1] ? 2 : 1);
  const wd = WEEKDAY_RE.exec(text);
  if (wd) {
    const to = WEEKDAYS.findIndex((x) => x.startsWith(wd[1]!.toLowerCase().slice(0, 3)));
    return plus((to - d.getDay() + 7) % 7);
  }
  // The next time that date comes round: this year or the next one, this month or a later one.
  const md = MONTH_DAY_RE.exec(text);
  if (md) {
    const month = MONTHS.indexOf((md[1] ?? md[4])!.toLowerCase().slice(0, 3)) + 1;
    const day = Number(md[2] ?? md[3]);
    for (const y of [d.getFullYear(), d.getFullYear() + 1]) {
      const s = `${y}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (isDay(s) && daysUntil(s, now) >= 0) return s;
    }
    return undefined;
  }
  const nth = THE_NTH_RE.exec(text);
  if (nth) {
    for (let i = 0; i < 3; i++) {
      const first = new Date(d.getFullYear(), d.getMonth() + i, 1);
      const s = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-${nth[1]!.padStart(2, '0')}`;
      if (isDay(s) && daysUntil(s, now) >= 0) return s;
    }
  }
  return undefined;
}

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
  if (t.steps.some((x) => x.done) && t.steps.some((x) => !x.done)) s += 2;
  if (t.minutes && t.minutes <= 15 && en === 'low') s += 2;
  return s + rand() * 1.5;
}

export function pickTask(tasks: Task[], en: Energy, rand: () => number = Math.random): Task | null {
  const open = tasks.filter((t) => isOpen(t));
  if (!open.length) return null;
  return open.map((t) => ({ t, s: pickScore(t, en, rand) })).sort((a, b) => b.s - a.s)[0]!.t;
}

/* ---------------- tiny wins ---------------- */

export interface WinItem {
  kind: 'task' | 'steps';
  txt: string;
  id?: string;
  at: number;
}

export interface Wins {
  items: WinItem[];
  steps: number;
  starts: number;
  tasks: number;
}

/** What was crossed today, or over the last `days` days counting today. */
export function winsData(tasks: Task[], now: number = Date.now(), days = 1): Wins {
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (days - 1));
  const to = new Date(now);
  to.setHours(24, 0, 0, 0);
  const inside = (t: number): boolean => t >= from.getTime() && t < to.getTime();
  const items: WinItem[] = [];
  let steps = 0;
  let starts = 0;
  for (const t of tasks) {
    if (t.done && t.doneAt && inside(t.doneAt)) items.push({ kind: 'task', txt: t.title, id: t.id, at: t.doneAt });
    const sd = t.steps.filter((s) => s.done && s.at && inside(s.at));
    steps += sd.length;
    if (sd.length && !t.done)
      items.push({ kind: 'steps', txt: `${sd.length} ${sd.length === 1 ? 'stone' : 'stones'} on “${t.title}”`, at: Math.max(...sd.map((s) => s.at)) });
    starts += (t.starts ?? []).filter(inside).length;
  }
  items.sort((a, b) => a.at - b.at);
  return { items, steps, starts, tasks: items.filter((i) => i.kind === 'task').length };
}

export function winsText(w: Wins, days = 1): string {
  return [
    `My tiny wins ${days > 1 ? 'this week' : 'today'} (made with Lilypip):`,
    ...w.items.map((i) => `• ${i.kind === 'task' ? `Finished: ${i.txt}` : i.txt}`),
    w.starts ? `• Started the five-minute sun ${w.starts} ${w.starts === 1 ? 'time' : 'times'}` : '',
    w.items.length || w.starts ? '' : '• Showed up. That counts.',
  ]
    .filter(Boolean)
    .join('\n');
}

/* ---------------- resume card ---------------- */

export function resumeCandidate(tasks: Task[]): Task | null {
  return tasks.filter((t) => isOpen(t) && t.steps.some((s) => s.done) && t.steps.some((s) => !s.done)).sort((a, b) => b.touched - a.touched)[0] ?? null;
}

export function whenLabel(t: number, now: number = Date.now()): string {
  const k = dayKey(t);
  if (k === dayKey(now)) return 'Earlier today';
  if (k === dayKey(now - DAY)) return 'Yesterday';
  if (now - t < 6 * DAY) return `On ${new Date(t).toLocaleDateString(undefined, { weekday: 'long' })}`;
  return 'Last time';
}
