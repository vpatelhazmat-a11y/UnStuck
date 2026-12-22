/** What goes into and comes out of the three AI helpers: sort a brain dump, break a task down, split a step. */

import { clean, cut } from './text.ts';
import { NOT_AN_OBJECT, invalid, isObject, textList, type Valid } from './valid.ts';

export const LIMITS = {
  /** AI actions per rolling 24 hours. */
  FREE_DAILY: 5,
  PRO_DAILY: 60,
  /** Brain dump text the server will accept. */
  DUMP_MAX_CHARS: 4000,
  TITLE_MAX: 90,
  STEP_MAX: 140,
  STEPS_MAX: 16,
  SPLIT_MIN: 2,
  SPLIT_MAX: 5,
  ITEMS_MAX: 30,
  /** Existing task titles sent as context, so Claude does not repeat them. */
  EXISTING_MAX: 60,
  MINUTES_MAX: 600,
} as const;

export const BUCKETS = ['now', 'soon', 'someday'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const ENERGIES = ['low', 'medium', 'high'] as const;
export type Energy = (typeof ENERGIES)[number];

export const MODES = ['', 'studying', 'cleaning', 'work', 'admin', 'creative'] as const;
export type Mode = (typeof MODES)[number];

/** Step size, 1 = big chunks … 5 = tiny crumbs. */
export type Spice = 1 | 2 | 3 | 4 | 5;

export interface SortItem {
  title: string;
  bucket: Bucket;
  energy: Energy;
  minutes: number | null;
}

export interface SortResult {
  items: SortItem[];
  /** True when the text suggests the person may be in crisis. */
  concern: boolean;
}

export interface StepsResult {
  steps: string[];
  concern: boolean;
}

export interface SortRequest {
  text: string;
  existing?: string[];
}

export interface BreakdownRequest {
  task: string;
  spice: Spice;
  mode: Mode;
  done?: string[];
}

export interface SplitRequest {
  task: string;
  step: string;
}

export const isBucket = (v: unknown): v is Bucket => typeof v === 'string' && (BUCKETS as readonly string[]).includes(v);
export const isEnergy = (v: unknown): v is Energy => typeof v === 'string' && (ENERGIES as readonly string[]).includes(v);
export const isMode = (v: unknown): v is Mode => typeof v === 'string' && (MODES as readonly string[]).includes(v);
export const isSpice = (v: unknown): v is Spice => v === 1 || v === 2 || v === 3 || v === 4 || v === 5;

/* ---------------- answers ---------------- */

/**
 * Turn whatever the model (or a server) returned into a safe SortResult.
 * An empty list is a real answer: nothing in the text was a task. Null means
 * the answer was jumbled.
 */
export function normalizeSort(raw: unknown): SortResult | null {
  if (!isObject(raw) || !Array.isArray(raw.items)) return null;
  const seen = new Set<string>();
  const items: SortItem[] = [];
  for (const it of raw.items) {
    if (!isObject(it)) continue;
    const title = cut(clean(it.title), LIMITS.TITLE_MAX);
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const m = typeof it.minutes === 'number' && Number.isFinite(it.minutes) ? Math.round(it.minutes) : NaN;
    items.push({
      title,
      bucket: isBucket(it.bucket) ? it.bucket : 'soon',
      energy: isEnergy(it.energy) ? it.energy : 'medium',
      minutes: m >= 1 ? Math.min(LIMITS.MINUTES_MAX, m) : null,
    });
    if (items.length >= LIMITS.ITEMS_MAX) break;
  }
  const concern = raw.concern === true;
  if (!items.length && raw.items.length && !concern) return null;
  return { items, concern };
}

/** Turn a raw steps payload into a safe StepsResult, or null. Only someone who may be in crisis gets an answer without steps. */
export function normalizeSteps(raw: unknown, max: number = LIMITS.STEPS_MAX): StepsResult | null {
  if (!isObject(raw) || !Array.isArray(raw.steps)) return null;
  const steps: string[] = [];
  for (const s of raw.steps) {
    const t = cut(clean(typeof s === 'string' ? s.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '') : ''), LIMITS.STEP_MAX);
    if (t) steps.push(t);
    if (steps.length >= max) break;
  }
  const concern = raw.concern === true;
  if (!steps.length && !concern) return null;
  return { steps, concern };
}

/* ---------------- requests ---------------- */

export function validateSortRequest(body: unknown): Valid<SortRequest> {
  if (!isObject(body)) return NOT_AN_OBJECT;
  if (typeof body.text !== 'string') return invalid('`text` must be a string.');
  const text = body.text.trim();
  if (!text) return invalid('`text` is empty.');
  if (text.length > LIMITS.DUMP_MAX_CHARS) return invalid(`\`text\` is longer than ${LIMITS.DUMP_MAX_CHARS} characters.`);
  const existing = textList(body.existing, LIMITS.EXISTING_MAX, LIMITS.TITLE_MAX);
  if (!existing) return invalid('`existing` must be an array of strings.');
  return { ok: true, value: { text, existing } };
}

export function validateBreakdownRequest(body: unknown): Valid<BreakdownRequest> {
  if (!isObject(body)) return NOT_AN_OBJECT;
  const task = cut(clean(body.task), LIMITS.TITLE_MAX);
  if (!task) return invalid('`task` is required.');
  const spice = body.spice === undefined ? 3 : body.spice;
  if (!isSpice(spice)) return invalid('`spice` must be 1 to 5.');
  const mode = body.mode === undefined ? '' : body.mode;
  if (!isMode(mode)) return invalid('`mode` is not a known mode.');
  const done = textList(body.done, LIMITS.STEPS_MAX, LIMITS.STEP_MAX);
  if (!done) return invalid('`done` must be an array of strings.');
  return { ok: true, value: { task, spice, mode, done } };
}

export function validateSplitRequest(body: unknown): Valid<SplitRequest> {
  if (!isObject(body)) return NOT_AN_OBJECT;
  const task = cut(clean(body.task), LIMITS.TITLE_MAX);
  const step = cut(clean(body.step), LIMITS.STEP_MAX);
  if (!task || !step) return invalid('`task` and `step` are required.');
  return { ok: true, value: { task, step } };
}
