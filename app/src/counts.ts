import { COUNT_DAYS_MAX, COUNT_MAX, type CountMetric, type CountStage, type CountsDay, type CountsReport } from '@unstuck/shared';
import { dayString } from './model';

/**
 * Anonymous daily totals, only for people who said yes. Nothing is even counted
 * before that. The phone keeps a small tally and now and then sends what's new;
 * the server adds it to everyone's total and doesn't keep whose it was.
 */
export interface Counts {
  v: 1;
  /** null until asked, then their answer. */
  yes: boolean | null;
  /** The day the app was first opened, kept on the phone to work out the stage. */
  from: string;
  /** Not sent yet, by day. */
  days: Record<string, { add: Partial<Record<CountMetric, number>>; told: CountMetric[] }>;
  /** When the last report went out. */
  sent: number;
}

const DAY = 864e5;
export const SEND_EVERY = 3 * 36e5;

export const freshCounts = (now: number): Counts => ({ v: 1, yes: null, from: dayString(now), days: {}, sent: 0 });

export function reviveCounts(raw: unknown, now: number): Counts {
  const c = freshCounts(now);
  if (!raw || typeof raw !== 'object') return c;
  const r = raw as Partial<Counts>;
  if (typeof r.yes === 'boolean') c.yes = r.yes;
  if (typeof r.from === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.from)) c.from = r.from;
  if (typeof r.sent === 'number' && r.sent <= now) c.sent = r.sent;
  if (c.yes && r.days && typeof r.days === 'object')
    for (const [k, d] of Object.entries(r.days)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && d && typeof d.add === 'object' && Array.isArray(d.told)) c.days[k] = d;
  return c;
}

/** Add one. Does nothing unless they said yes. */
export function bump(c: Counts, m: CountMetric, now: number): boolean {
  if (!c.yes) return false;
  const d = (c.days[dayString(now)] ??= { add: {}, told: [] });
  d.add[m] = Math.min(COUNT_MAX, (d.add[m] ?? 0) + 1);
  return true;
}

export const daysIn = (c: Counts, now: number): number => Math.round((Date.parse(`${dayString(now)}T12:00:00Z`) - Date.parse(`${c.from}T12:00:00Z`)) / DAY);

export function stageOf(c: Counts, now: number): CountStage {
  const d = daysIn(c, now);
  return d < 7 ? 'week1' : d < 30 ? 'month1' : 'later';
}

/** Offer it once, on a second or later day, when the app has already been useful. */
export const mayAskCounts = (c: Counts, stones: number, now: number): boolean => c.yes === null && stones >= 3 && daysIn(c, now) >= 1;

/** What to send now, or null when there's nothing new or it's too soon. */
export function report(c: Counts, now: number): CountsReport | null {
  if (!c.yes || now - c.sent < SEND_EVERY) return null;
  const oldest = dayString(now - (COUNT_DAYS_MAX - 1) * DAY);
  for (const k of Object.keys(c.days)) if (k < oldest) delete c.days[k];
  const days: CountsDay[] = Object.entries(c.days)
    .filter(([, d]) => Object.keys(d.add).length)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .slice(-COUNT_DAYS_MAX)
    .map(([day, d]) => ({ day, add: { ...d.add }, first: (Object.keys(d.add) as CountMetric[]).filter((m) => !d.told.includes(m)) }));
  return days.length ? { stage: stageOf(c, now), days } : null;
}

/** Take what was sent off the tally. Anything counted while it was on its way stays. */
export function settleReport(c: Counts, r: CountsReport, now: number): void {
  c.sent = now;
  const today = dayString(now);
  for (const { day, add } of r.days) {
    const d = c.days[day];
    if (!d) continue;
    for (const m of Object.keys(add) as CountMetric[]) {
      const left = (d.add[m] ?? 0) - add[m]!;
      if (left > 0) d.add[m] = left;
      else delete d.add[m];
      if (!d.told.includes(m)) d.told.push(m);
    }
    if (day !== today && !Object.keys(d.add).length) delete c.days[day];
  }
}

export function answer(c: Counts, yes: boolean): void {
  c.yes = yes;
  c.days = {};
}
