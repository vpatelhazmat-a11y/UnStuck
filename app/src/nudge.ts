import { DAY, daysUntil } from './days';
import { nextStep, started, stonesDone, type Task } from './model';
import { weekStart } from './moments';
import { compose, subjectOf, TONES, type Family, type Moment, type Tone } from './nudgeText';
import { isOpen } from './routine';
import { stonesBetween } from './wins';

/**
 * Pip's daily nudge: a small learning engine that runs only on the phone.
 *
 * It is modelled on Duolingo's "sleeping, recovering bandit" (Yancey and
 * Settles, KDD 2020): once a day it picks *when* to nudge and *what kind* of
 * message to send, using Thompson sampling over what has worked for this
 * person before. A nudge only counts as a win when a stone is crossed within
 * 30 minutes; a tap that leads nowhere counts as half. Message families that
 * don't fit today are asleep (not eligible), and exact wordings seen in the
 * last two weeks rest so they never go stale.
 *
 * Hard limits that learning can never override: one nudge a day at most,
 * none in quiet hours, none on a day a stone was already crossed, backing
 * off after three ignored nudges, and silence after 14 days away until the
 * person comes back. The Sunday recap takes that day's place, and a snoozed
 * nudge comes back only because the person asked for it.
 *
 * Every nudge is worded for the day it arrives, not the day it is planned:
 * "due tomorrow" written on a Monday would be wrong by Wednesday.
 *
 * Nothing here leaves the device. Pure functions over a small state object,
 * so the whole thing is easy to test.
 */

const MIN = 6e4;
/** A nudge "worked" if a stone is crossed this long after it arrives. */
export const WINDOW = 30 * MIN;
/** Wordings seen this recently are rested. */
const REST = 14 * DAY;
/** Days after the last visit to send a comeback nudge. After the last one, silence. */
export const COMEBACK_DAYS: readonly number[] = [2, 4, 7, 14];
const LAST_COMEBACK = Math.max(...COMEBACK_DAYS);

export interface SlotInfo {
  /** First hour (local). */
  from: number;
  /** Hour it ends (exclusive). */
  to: number;
  name: string;
}

/** Times of day Pip may nudge. Quiet hours (9 PM to 8 AM) are simply not a slot. */
export const SLOTS: readonly SlotInfo[] = [
  { from: 8, to: 11, name: 'Morning' },
  { from: 11, to: 14, name: 'Midday' },
  { from: 14, to: 17, name: 'Afternoon' },
  { from: 17, to: 21, name: 'Evening' },
];

/** A Beta(a, b) belief about how often something works. */
export interface Arm {
  a: number;
  b: number;
}

export interface Sent {
  /** Notification id. */
  id: number;
  at: number;
  slot: number;
  fam: Family;
  tone: Tone;
  /** Which exact wording, so it can rest. */
  tpl: string;
  opened?: boolean;
  acted?: boolean;
  /** Already counted in the arms. */
  scored?: boolean;
}

export interface NudgeState {
  v: 1;
  /** The person's switch in Settings. */
  on: boolean;
  /** 'learn' lets Pip find the best time; a number fixes the slot. */
  slot: 'learn' | number;
  /** When stones get crossed, by local hour, slowly fading. */
  hours: number[];
  slots: Arm[];
  /** The same two for Saturdays and Sundays, which run on different clocks. */
  weHours: number[];
  weSlots: Arm[];
  /** Typical minutes in the app per visit, slowly fading. 0 = not known yet. */
  visit: number;
  /** Keyed `${family}.${tone}`. */
  msgs: Record<string, Arm>;
  sent: Sent[];
  /** Nudges in a row that led to nothing. */
  ignored: number;
  /** Last time the person crossed a stone or opened the app. 0 = never. */
  lastActive: number;
  /** Last stone crossed. */
  lastStone: number;
  /** When Pip asked to nudge (so she asks once). */
  asked: number;
}

/** A task a nudge can point at, and its next step if it has one. */
export interface Subject {
  id: string;
  title: string;
  step: string | null;
}

/** How things stand on the day a nudge arrives, so its words can point at something real. */
export interface NudgeContext {
  /** The task in focus. */
  focus: (Subject & { cue?: string }) | null;
  /** A started task that still has stones left. */
  half: (Subject & { left: number }) | null;
  /** Open tasks across the piles. */
  open: number;
  /** Stones crossed the day before. */
  yesterday: number;
  /** Stones crossed since Monday, for the Sunday recap. */
  week: number;
  /** An open task due that day or the next: it takes priority. */
  due: (Subject & { when: 'today' | 'tomorrow' }) | null;
}

export interface Plan {
  id: number;
  at: number;
  slot: number;
  fam: Family;
  tone: Tone;
  tpl: string;
  title: string;
  body: string;
  /** Which buttons the notification shows. */
  kind: 'step' | 'due' | 'pick' | 'dump' | 'recap';
  /** Task to open, if any. */
  task?: string;
}

const FIRST_ID = 3001;
const LAST_ID = 3099;
/** "Snooze to tonight" has its own id, so re-planning doesn't cancel it. */
export const SNOOZE_ID = 3100;
/** When the Sunday recap arrives, unless the person fixed a time of day. */
const RECAP_HOUR = 18;
/** A due nudge offers "Tonight" only when it arrives before this hour. */
const TONIGHT = 19;

export function freshState(): NudgeState {
  return {
    v: 1,
    on: true,
    slot: 'learn',
    hours: Array.from({ length: 24 }, () => 0),
    slots: SLOTS.map(() => ({ a: 1, b: 1 })),
    weHours: Array.from({ length: 24 }, () => 0),
    weSlots: SLOTS.map(() => ({ a: 1, b: 1 })),
    visit: 0,
    msgs: {},
    sent: [],
    ignored: 0,
    lastActive: 0,
    lastStone: 0,
    asked: 0,
  };
}

const num = (x: unknown, d: number): number => (typeof x === 'number' && Number.isFinite(x) ? x : d);
const arm = (x: unknown): Arm => {
  const o = (x ?? {}) as Partial<Arm>;
  return { a: Math.max(0.01, num(o.a, 1)), b: Math.max(0.01, num(o.b, 1)) };
};

/** Read saved state, repairing anything missing or broken. */
export function reviveState(saved: unknown): NudgeState {
  const f = freshState();
  if (!saved || typeof saved !== 'object') return f;
  const o = saved as Partial<NudgeState>;
  const day = (x: unknown): number[] => (Array.isArray(x) && x.length === 24 ? x.map((h) => Math.max(0, num(h, 0))) : [...f.hours]);
  const arms = (x: unknown): Arm[] => (Array.isArray(x) && x.length === SLOTS.length ? x.map(arm) : f.slots.map((a) => ({ ...a })));
  const msgs: Record<string, Arm> = {};
  if (o.msgs && typeof o.msgs === 'object') for (const [k, v] of Object.entries(o.msgs)) msgs[k] = arm(v);
  const sent = Array.isArray(o.sent)
    ? o.sent.filter((s): s is Sent => !!s && typeof s === 'object' && typeof s.at === 'number' && typeof s.id === 'number').slice(-40)
    : [];
  const slot = o.slot === 'learn' || (typeof o.slot === 'number' && o.slot >= 0 && o.slot < SLOTS.length) ? o.slot : 'learn';
  return {
    v: 1,
    on: o.on !== false,
    slot,
    hours: day(o.hours),
    slots: arms(o.slots),
    weHours: day(o.weHours),
    weSlots: arms(o.weSlots),
    visit: Math.max(0, Math.min(120, num(o.visit, 0))),
    msgs,
    sent,
    ignored: Math.max(0, Math.floor(num(o.ignored, 0))),
    lastActive: num(o.lastActive, 0),
    lastStone: num(o.lastStone, 0),
    asked: num(o.asked, 0),
  };
}

/* ---------------- learning ---------------- */

const isWeekend = (t: number): boolean => [0, 6].includes(new Date(t).getDay());
const hoursFor = (s: NudgeState, t: number): number[] => (isWeekend(t) ? s.weHours : s.hours);
const slotsFor = (s: NudgeState, t: number): Arm[] => (isWeekend(t) ? s.weSlots : s.slots);

/** A visit to the app ended after this many minutes. Short visits get shorter asks. */
export function noteVisit(s: NudgeState, minutes: number): void {
  const m = Math.max(0, Math.min(120, minutes));
  if (m < 0.1) return;
  s.visit = s.visit ? s.visit * 0.8 + m * 0.2 : m;
}

/** The person opened the app or crossed a stone. */
export function noteActivity(s: NudgeState, t: number, kind: 'open' | 'stone'): void {
  s.lastActive = Math.max(s.lastActive, t);
  if (kind !== 'stone') return;
  s.lastStone = Math.max(s.lastStone, t);
  const hours = hoursFor(s, t);
  for (let i = 0; i < 24; i++) hours[i]! *= 0.97;
  hours[new Date(t).getHours()]! += 1;
  for (const x of s.sent) if (!x.acted && t >= x.at && t <= x.at + WINDOW) x.acted = true;
  s.ignored = 0;
}

/** A nudge was tapped (or one of its buttons). */
export function noteOpened(s: NudgeState, id: number): void {
  const x = s.sent.find((n) => n.id === id);
  if (x) x.opened = true;
}

/** Score every nudge whose 30 minutes are over. */
export function settle(s: NudgeState, now: number): void {
  for (const x of s.sent) {
    if (x.scored || now < x.at + WINDOW) continue;
    x.scored = true;
    // A recap is a look back, not a push: nothing to learn, and no harm if it's left alone.
    if (x.fam === 'recap') continue;
    const r = x.acted ? 1 : x.opened ? 0.5 : 0;
    const sl = slotsFor(s, x.at)[x.slot];
    if (sl) {
      sl.a += r;
      sl.b += 1 - r;
    }
    const k = `${x.fam}.${x.tone}`;
    const m = (s.msgs[k] ??= { a: 1, b: 1 });
    m.a += r;
    m.b += 1 - r;
    s.ignored = r > 0 ? 0 : s.ignored + 1;
  }
  s.sent = s.sent.filter((x) => !x.scored || now - x.at < REST).slice(-40);
}

/* ---------------- random draws ---------------- */

/** Standard normal, Box-Muller. */
function normal(rand: () => number): number {
  const u = Math.max(1e-12, rand());
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand());
}

/** Gamma(k, 1), Marsaglia-Tsang. */
function gamma(k: number, rand: () => number): number {
  if (k < 1) return gamma(k + 1, rand) * Math.pow(Math.max(1e-12, rand()), 1 / k);
  const d = k - 1 / 3;
  const c = 1 / Math.sqrt(9 * d);
  for (;;) {
    let x: number;
    let v: number;
    do {
      x = normal(rand);
      v = 1 + c * x;
    } while (v <= 0);
    v = v * v * v;
    const u = rand();
    if (u < 1 - 0.0331 * x ** 4 || Math.log(Math.max(1e-12, u)) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
  }
}

/** A draw from Beta(a, b): one guess at how well an option works. */
export function sampleBeta(a: number, b: number, rand: () => number): number {
  const x = gamma(a, rand);
  const y = gamma(b, rand);
  return x / (x + y);
}

/** Thompson sampling: draw a guess for each option and take the best. */
function pickBest<T>(opts: readonly T[], belief: (o: T) => Arm, rand: () => number): T {
  let best: T = opts[0] as T;
  let top = -1;
  for (const o of opts) {
    const { a, b } = belief(o);
    const g = sampleBeta(a, b, rand);
    if (g > top) {
      top = g;
      best = o;
    }
  }
  return best;
}

/* ---------------- what there is to say ---------------- */

const subject = (t: Task): Subject => ({ id: t.id, title: t.title, step: nextStep(t)?.t ?? null });

/** How things will stand at `at`, if nothing changes before then. */
export function nudgeContext(tasks: readonly Task[], focusId: string | null, at: number): NudgeContext {
  const open = tasks.filter((t) => isOpen(t, at));
  const focus = open.find((t) => t.id === focusId);
  const half = focus && started(focus) ? focus : open.find(started);
  const today = startOfDay(at);
  // The soonest due date wins.
  const due = (['today', 'tomorrow'] as const).map((when, n) => ({ when, task: open.find((t) => t.due && daysUntil(t.due, at) === n) })).find((x) => x.task);
  return {
    focus: focus ? { ...subject(focus), cue: focus.cue } : null,
    half: half ? { ...subject(half), left: half.steps.length - stonesDone(half) } : null,
    open: open.length,
    yesterday: stonesBetween(tasks, addDays(today, -1), today),
    week: stonesBetween(tasks, weekStart(at), at),
    due: due?.task ? { ...subject(due.task), when: due.when } : null,
  };
}

/* ---------------- planning ---------------- */

function startOfDay(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

function addDays(t: number, n: number): number {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

/** Which slot: the person's choice, or learned (with when they tend to cross stones as a head start). */
function chooseSlot(s: NudgeState, day: number, rand: () => number): number {
  if (typeof s.slot === 'number') return s.slot;
  const hours = hoursFor(s, day);
  const slots = slotsFor(s, day);
  const total = hours.reduce((x, y) => x + y, 0) || 1;
  const idx = SLOTS.map((_, i) => i);
  return pickBest(
    idx,
    (i) => {
      const sl = SLOTS[i]!;
      let h = 0;
      for (let k = sl.from; k < sl.to; k++) h += hours[k]!;
      const a = slots[i]!;
      return { a: a.a + (2 * h) / total, b: a.b };
    },
    rand,
  );
}

/** A time inside the slot: the hour this person is most active in, at a round-ish minute. */
function timeIn(s: NudgeState, slot: number, day: number, rand: () => number): number {
  const sl = SLOTS[slot]!;
  const hours = hoursFor(s, day);
  let hour = sl.from + 1;
  let top = 0;
  for (let h = sl.from; h < sl.to; h++)
    if (hours[h]! > top) {
      top = hours[h]!;
      hour = h;
    }
  const d = new Date(day);
  d.setHours(Math.min(hour, sl.to - 1), Math.floor(rand() * 10) * 5, 0, 0);
  return d.getTime();
}

function families(ctx: NudgeContext): Family[] {
  if (ctx.due) return ['due'];
  const f: Family[] = [];
  if (ctx.focus?.step) f.push('next');
  if (ctx.half) f.push('half');
  if (ctx.open > 0) f.push('pick');
  if (ctx.yesterday > 0 && ctx.open > 0) f.push('wins');
  if (!f.length) f.push('dump');
  return f;
}

function kindOf(fam: Family): Plan['kind'] {
  if (fam === 'due' || fam === 'dump' || fam === 'recap') return fam;
  return fam === 'next' || fam === 'half' ? 'step' : 'pick';
}

/** Which part of the day a nudge lands in, so its words fit. */
export function momentOf(at: number): Moment {
  if (isWeekend(at)) return 'weekend';
  const h = new Date(at).getHours();
  return h < 11 ? 'morning' : h < 14 ? 'midday' : h < 17 ? 'afternoon' : 'evening';
}

/** "Snooze to tonight": 7 PM today, or null when it's already too close to that. */
export function tonight(now: number): number | null {
  const d = new Date(now);
  d.setHours(TONIGHT, 0, 0, 0);
  return d.getTime() - now >= 30 * MIN ? d.getTime() : null;
}

/** The Sunday that ends the week `t` is in, at midnight. */
function sundayOf(t: number): number {
  return addDays(startOfDay(t), (7 - new Date(t).getDay()) % 7);
}

/**
 * Work out the nudges to schedule from now on: today's or tomorrow's daily
 * nudge, then the ones for if the app isn't opened again: comebacks, and the
 * day before something is due. Call it each time the app opens or goes to the
 * background; it replaces the last plan. `contextAt` tells how things stand
 * at a moment.
 */
export function plan(s: NudgeState, contextAt: (at: number) => NudgeContext, now: number, rand: () => number = Math.random): Plan[] {
  if (!s.on) return [];
  const today = startOfDay(now);
  const last = s.lastActive || now;
  const away = Math.floor((today - startOfDay(last)) / DAY);
  if (away > LAST_COMEBACK) return [];

  const recent = new Set(s.sent.filter((x) => now - x.at < REST).map((x) => x.tpl));
  const out: Plan[] = [];
  let id = FIRST_ID;
  const make = (when: number, slot: number, only?: Family): void => {
    const ctx = contextAt(when);
    let at = when;
    let fams = only ? [only] : families(ctx);
    // Sunday of a week with stones in it: look back together instead of pointing forward.
    if (ctx.week > 0 && s.ignored < 3 && !ctx.due && startOfDay(at) === sundayOf(now)) {
      fams = ['recap'];
      if (typeof s.slot !== 'number') {
        const d = new Date(at);
        d.setHours(RECAP_HOUR, 0, 0, 0);
        if (d.getTime() > now + 10 * MIN) at = d.getTime();
      }
    }
    const combos = fams.flatMap((f) => TONES.map((t) => [f, t] as const));
    const [fam, tone] = pickBest(combos, ([f, t]) => s.msgs[`${f}.${t}`] ?? { a: 1, b: 1 }, rand);
    const m = compose(fam, tone, ctx, rand, recent, { moment: momentOf(at), brief: s.visit > 0 && s.visit < 3 });
    recent.add(m.tpl);
    out.push({
      id: id++,
      at,
      slot,
      fam,
      tone,
      tpl: m.tpl,
      title: m.title,
      body: m.body,
      kind: kindOf(fam),
      task: fam === 'next' || fam === 'half' || fam === 'due' ? subjectOf(fam, ctx)?.id : undefined,
    });
  };

  // Today's or tomorrow's daily nudge. Skipped today if a stone was already crossed
  // or a nudge already went out; after three ignored in a row, only every third day.
  const gap = s.ignored >= 3 ? 3 : 1;
  const lastSent = Math.max(0, ...s.sent.filter((x) => x.at <= now).map((x) => x.at));
  let first = today;
  const doneToday = s.lastStone >= today || lastSent >= today;
  if (doneToday) first = addDays(today, 1);
  if (lastSent && gap > 1) first = Math.max(first, addDays(startOfDay(lastSent), gap));
  const slot = chooseSlot(s, first, rand);
  let at = timeIn(s, slot, first, rand);
  if (at <= now + 10 * MIN) {
    // This slot has passed today: try a later slot today, else the same slot tomorrow.
    const later = SLOTS.findIndex((_, i) => i > slot && timeIn(s, i, first, () => 0) > now + 10 * MIN);
    if (first === today && later >= 0 && typeof s.slot !== 'number') at = timeIn(s, later, first, rand);
    else at = timeIn(s, slot, addDays(first, 1), rand);
  }
  const daySlot = SLOTS.findIndex((sl) => new Date(at).getHours() >= sl.from && new Date(at).getHours() < sl.to);
  make(at, Math.max(0, daySlot));

  // The days after that, counted from the last visit.
  for (let d = 1; d <= LAST_COMEBACK; d++) {
    const day = addDays(startOfDay(last), d);
    if (day <= startOfDay(at)) continue;
    const dueNext = s.ignored < 3 && contextAt(day).due?.when === 'tomorrow';
    if (!dueNext && !COMEBACK_DAYS.includes(d)) continue;
    const sl = chooseSlot(s, day, rand);
    make(timeIn(s, sl, day, rand), sl, dueNext ? 'due' : 'back');
  }
  return out.filter((p) => p.id <= LAST_ID);
}

/** Remember what was scheduled, replacing anything still in the future from the last plan. */
export function commit(s: NudgeState, plans: readonly Plan[], now: number): void {
  s.sent = s.sent.filter((x) => x.at <= now);
  for (const p of plans) s.sent.push({ id: p.id, at: p.at, slot: p.slot, fam: p.fam, tone: p.tone, tpl: p.tpl });
}

/** Every id a nudge can use, so old ones can be cancelled. */
export function nudgeIds(): number[] {
  return Array.from({ length: LAST_ID - FIRST_ID + 1 }, (_, i) => FIRST_ID + i);
}

/** Ask once: after the first crossed stone, if notifications aren't set up yet. */
export function shouldAsk(s: NudgeState): boolean {
  return s.on && !s.asked;
}
