import { LIMITS, clean, cut, type Bucket, type SortItem, type Spice } from '@unstuck/shared';
import { SPICE_COUNT } from './model';
import { ANY_TASK, recipeFor } from './recipes';

/**
 * Everything Pip can do without the internet or AI: sorting by simple rules,
 * ready-made breakdowns for common tasks (recipes.ts, then the generated
 * starters below), and a gentle generic breakdown for anything else. Used when offline, when the server is busy,
 * and when the day's AI allowance is used up, so the app never dead-ends.
 */

const NOW_RE =
  /\b(today|tonight|tomorrow|asap|urgent|overdue|due|now|deadline|before (?:mon|tue|wed|thu|fri|sat|sun)\w*|by (?:mon|tue|wed|thu|fri|sat|sun)\w*)\b/i;
const SOMEDAY_RE = /\b(someday|some day|eventually|one day|maybe|learn|dream|sometime|when i have time)\b/i;

export function offlineSort(text: string): SortItem[] {
  const seen = new Set<string>();
  const items: SortItem[] = [];
  for (const raw of text.split(/\n|,|;/)) {
    const t = cut(clean(raw.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '')), LIMITS.TITLE_MAX);
    if (!t || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    const bucket: Bucket = NOW_RE.test(t) ? 'now' : SOMEDAY_RE.test(t) ? 'someday' : 'soon';
    items.push({ title: t.charAt(0).toUpperCase() + t.slice(1), bucket, energy: 'medium', minutes: null });
    if (items.length >= LIMITS.ITEMS_MAX) break;
  }
  return items;
}

/* ---------------- the generated starter library ---------------- */

/** One pre-made breakdown from app/src/starters.json (built by `npm run starters -w worker`). */
export interface Starter {
  title: string;
  words: string[];
  steps: string[];
}

/** Words that say nothing about which task it is. Keep in sync with worker/scripts/starters.ts. */
const STOP = new Set(
  'a an and the to of for in on at my your our up out off with from into by or do get go make some all any new old one two it its this that these those me be is are was'.split(
    ' ',
  ),
);

export function wordsOf(title: string): string[] {
  return [
    ...new Set(
      title
        .toLowerCase()
        .replace(/[’']/g, '')
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length > 2 && !STOP.has(w)),
    ),
  ];
}

let generated: Starter[] = [];

/** Use a set of generated starters (the app loads them in the background at start-up). */
export function useStarters(list: Starter[]): void {
  generated = list.filter((s) => Array.isArray(s.words) && s.words.length > 0 && Array.isArray(s.steps) && s.steps.length > 0);
}

/** Load the bundled library without holding up the first screen. */
export async function loadStarters(): Promise<void> {
  try {
    const mod = (await import('./starters.json')) as { default: { starters?: Starter[] } };
    useStarters(mod.default.starters ?? []);
  } catch {
    /* No library: the hand-written starters and the generic steps still work. */
  }
}

/**
 * The generated starter whose words best cover the task title. Needs at
 * least two shared words (or the starter's only word), and at least half of
 * the starter's words, so "Clean the oven" doesn't get "Clean the garage".
 */
export function findStarter(title: string): Starter | null {
  const have = new Set(wordsOf(title));
  if (have.size === 0) return null;
  let best: Starter | null = null;
  let bestScore = 0;
  for (const s of generated) {
    let hits = 0;
    for (const w of s.words) if (have.has(w)) hits++;
    if (hits === 0) continue;
    if (hits < Math.min(2, s.words.length) || hits * 2 < s.words.length) continue;
    // Prefer more shared words, then the closest-fitting starter.
    const score = hits + hits / (s.words.length + have.size);
    if (score > bestScore) {
      best = s;
      bestScore = score;
    }
  }
  return best;
}

/** Pick a starter breakdown for a task title, sized to the step-size slider. */
export function starterSteps(title: string, spice: Spice, done: readonly string[] = []): string[] {
  const steps = recipeFor(title) ?? findStarter(title)?.steps ?? ANY_TASK;
  const doneSet = new Set(done.map((d) => d.toLowerCase()));
  const fresh = steps.filter((s) => !doneSet.has(s.toLowerCase()));
  const want = SPICE_COUNT[spice];
  if (fresh.length <= want) return fresh.slice();
  // Fewer, bigger steps: keep the first and last and spread the rest evenly.
  const out: string[] = [];
  for (let i = 0; i < want; i++) out.push(fresh[Math.round((i * (fresh.length - 1)) / Math.max(1, want - 1))]!);
  return [...new Set(out)];
}

export function offlineSplit(step: string): string[] {
  const s = cut(step, 80);
  return [`Get set up for “${s}”`, 'Do just the first minute of it', `Keep going with “${s}”, or stop and note where you got to`];
}
