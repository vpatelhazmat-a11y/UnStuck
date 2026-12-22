import { DAY, dayString } from './model';

/**
 * When to say something extra: the weekly look back, a quiet Pro offer, and
 * the store's own rating box. All of it is counted on the phone and nothing
 * here is sent anywhere.
 *
 * The rules are strict on purpose. One offer a week at most, and only right
 * after something went well. The rating box only after a finished task, on a
 * day with no errors, and at most once every four months. Nobody is asked
 * how they feel about the app first: both stores forbid that.
 */

export interface Moments {
  v: 1;
  /** Stones crossed, ever. It only goes down when a stone is unticked. */
  life: number;
  /** Stones per local day, for the last 60 days that had any. */
  days: Record<string, number>;
  /** Last Pro offer. */
  offerAt: number;
  /** Last time the rating box was asked for. */
  reviewAt: number;
  /** Offers to share a win in a row that led to nothing. After two, it waits in the jar. */
  shy: number;
  /** Monday of the last week that was looked back on, as YYYY-MM-DD. */
  recap: string;
}

export const OFFER_EVERY = 7 * DAY;
export const REVIEW_EVERY = 122 * DAY;

export const freshMoments = (): Moments => ({ v: 1, life: 0, days: {}, offerAt: 0, reviewAt: 0, shy: 0, recap: '' });

const num = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);

/** Read saved state. `seen` is how many stones the saved tasks show, so an old install starts from its real total. */
export function reviveMoments(x: unknown, seen = 0): Moments {
  const f = freshMoments();
  if (!x || typeof x !== 'object') return { ...f, life: seen };
  const o = x as Partial<Moments>;
  const days: Record<string, number> = {};
  if (o.days && typeof o.days === 'object')
    for (const [k, v] of Object.entries(o.days)) if (/^\d{4}-\d{2}-\d{2}$/.test(k) && num(v)) days[k] = Math.floor(num(v));
  return {
    v: 1,
    life: Math.max(Math.floor(num(o.life)), seen),
    days,
    offerAt: num(o.offerAt),
    reviewAt: num(o.reviewAt),
    shy: num(o.shy),
    recap: typeof o.recap === 'string' ? o.recap : '',
  };
}

/** A stone was crossed (+1) or unticked (-1). Returns today's count. */
export function countStone(m: Moments, t: number, by: 1 | -1 = 1): number {
  const k = dayString(t);
  m.life = Math.max(0, m.life + by);
  const n = Math.max(0, (m.days[k] ?? 0) + by);
  if (n) m.days[k] = n;
  else delete m.days[k];
  const keys = Object.keys(m.days).sort();
  for (const old of keys.slice(0, Math.max(0, keys.length - 60))) delete m.days[old];
  return n;
}

/** Monday 00:00 of the week `t` is in. */
export function weekStart(t: number): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** The week to look back on now: this one from Sunday 4 PM, last week's on a Monday. Null otherwise, or if already shown. */
export function recapWeek(m: Moments, now: number): { from: number; key: string } | null {
  const d = new Date(now);
  let from: number;
  if (d.getDay() === 0 && d.getHours() >= 16) from = weekStart(now);
  else if (d.getDay() === 1) from = weekStart(now - DAY);
  else return null;
  const key = dayString(from);
  return m.recap === key ? null : { from, key };
}

export function mayOffer(m: Moments, now: number): boolean {
  return now - m.offerAt >= OFFER_EVERY;
}

/** The person has used the app enough to have an opinion, and wasn't asked lately. */
export function mayAskReview(m: Moments, now: number): boolean {
  return m.life >= 10 && Object.keys(m.days).length >= 3 && now - m.reviewAt >= REVIEW_EVERY;
}
