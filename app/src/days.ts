/**
 * Calendar days: due dates, the days routines come back, and "Yesterday". A
 * day is written as YYYY-MM-DD in the person's own time zone.
 */

export const DAY = 864e5;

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

/** When something was last touched, the way a friend would say it. */
export function whenLabel(t: number, now: number = Date.now()): string {
  const ago = -daysUntil(dayString(t), now);
  if (ago === 0) return 'Earlier today';
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return `On ${new Date(t).toLocaleDateString(undefined, { weekday: 'long' })}`;
  return 'Last time';
}
