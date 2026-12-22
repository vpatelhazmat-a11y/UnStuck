/** Anonymous daily totals. */

import { NOT_AN_OBJECT, invalid, isObject, type Valid } from './valid.ts';

/** Everything that is ever counted. Never text, never times, never an id. */
export const COUNT_METRICS = ['open', 'stone', 'task', 'timer', 'breakdown', 'dump', 'sit', 'share', 'outside', 'nudge_tap', 'paywall', 'buy'] as const;
export type CountMetric = (typeof COUNT_METRICS)[number];

/** How long someone has had the app, kept coarse on purpose. */
export const COUNT_STAGES = ['week1', 'month1', 'later'] as const;
export type CountStage = (typeof COUNT_STAGES)[number];

export interface CountsDay {
  /** The phone's own calendar day. */
  day: string;
  /** How many since the last report. */
  add: Partial<Record<CountMetric, number>>;
  /** Which of them this phone is reporting for the first time that day. */
  first: CountMetric[];
}

export interface CountsReport {
  stage: CountStage;
  days: CountsDay[];
}

/** One phone can't move a total by more than this per thing and day in one report. */
export const COUNT_MAX = 200;
export const COUNT_DAYS_MAX = 4;

export function validateCounts(body: unknown, now: number): Valid<CountsReport> {
  if (!isObject(body)) return NOT_AN_OBJECT;
  const stage = COUNT_STAGES.find((x) => x === body.stage);
  if (!stage) return invalid('`stage` is invalid.');
  if (!Array.isArray(body.days) || body.days.length < 1 || body.days.length > COUNT_DAYS_MAX) return invalid('`days` is invalid.');
  const days: CountsDay[] = [];
  for (const d of body.days) {
    if (!isObject(d) || typeof d.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.day)) return invalid('`day` is invalid.');
    // A report can cover the last few days, and phones are in every time zone, so there is a day and a half to spare either way.
    const daysAhead = (Date.parse(`${d.day}T12:00:00Z`) - now) / 864e5;
    if (!(daysAhead > -(COUNT_DAYS_MAX + 1.5) && daysAhead <= 1.5)) return invalid('`day` is out of range.');
    if (days.some((x) => x.day === d.day)) return invalid('Each day once.');
    const src = isObject(d.add) ? d.add : {};
    const add: CountsDay['add'] = {};
    for (const m of COUNT_METRICS) {
      const n = src[m];
      if (typeof n === 'number' && Number.isInteger(n) && n > 0) add[m] = Math.min(n, COUNT_MAX);
    }
    const said = Array.isArray(d.first) ? d.first : [];
    days.push({ day: d.day, add, first: COUNT_METRICS.filter((m) => add[m] && said.includes(m)) });
  }
  return { ok: true, value: { stage, days } };
}
