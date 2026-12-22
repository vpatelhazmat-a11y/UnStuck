import { LIMITS } from '@unstuck/shared';
import { DAY } from './days';
import type { Task } from './model';

/**
 * Things done outside the app: a step ticked on a widget, a thought handed to
 * Siri, a notification button that doesn't open the app, text shared from
 * another Android app. The native side can't run the app's code, so it leaves
 * a note in a small queue (Inbox.swift, Inbox.java) and the app reads the
 * queue when it next runs. Everything in it is checked here before use.
 */
export type InboxOp =
  /** A step ticked on a widget, by Siri, or on the "five minutes" alert. */
  | { op: 'tick'; at: number; task: string; step: string }
  /** A thought for the piles, sorted without AI because nobody is watching. */
  | { op: 'add'; at: number; text: string }
  /** Text shared from another app: goes in the notepad, not straight to the piles. */
  | { op: 'draft'; at: number; text: string }
  /** "Not now" and "Tonight" on a nudge. The native side has already done the visible part. */
  | { op: 'later' | 'tonight'; at: number; nid: number; task: string }
  /** Siri or a shortcut asked for five minutes; the app is opening. */
  | { op: 'start'; at: number };

export const INBOX_MAX = 50;

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Keep only well-formed notes, oldest first, with times that make sense. */
export function readInbox(raw: unknown, now: number): InboxOp[] {
  if (!Array.isArray(raw)) return [];
  const out: InboxOp[] = [];
  for (const r of raw.slice(0, INBOX_MAX)) {
    if (!r || typeof r !== 'object') continue;
    const o = r as Record<string, unknown>;
    const t = typeof o.at === 'number' && Number.isFinite(o.at) ? o.at : now;
    // A phone clock set forward, or a very old note, shouldn't put a stone in the wrong year.
    const at = Math.min(now, Math.max(now - 60 * DAY, t));
    if (o.op === 'tick') {
      const task = str(o.task, 80);
      const step = str(o.step, LIMITS.STEP_MAX * 2);
      if (task && step) out.push({ op: 'tick', at, task, step });
    } else if (o.op === 'add' || o.op === 'draft') {
      const text = str(o.text, LIMITS.DUMP_MAX_CHARS);
      if (text) out.push({ op: o.op, at, text });
    } else if (o.op === 'later' || o.op === 'tonight') {
      out.push({ op: o.op, at, nid: typeof o.nid === 'number' && Number.isInteger(o.nid) ? o.nid : 0, task: str(o.task, 80) });
    } else if (o.op === 'start') out.push({ op: 'start', at });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** Tick the first open step with these words. Null when the task or step is gone or already done. */
export function tickFromOutside(tasks: readonly Task[], op: { task: string; step: string; at: number }): Task | null {
  const t = tasks.find((x) => x.id === op.task && !x.done);
  const s = t?.steps.find((x) => !x.done && x.t.trim() === op.step);
  if (!t || !s) return null;
  s.done = true;
  s.at = op.at;
  return t;
}

/** Steps after the next one, so a widget can move on by itself after a tick. */
export const stepsAfterNext = (t: Pick<Task, 'steps'>, max = 5): string[] =>
  t.steps
    .filter((x) => !x.done)
    .slice(1, 1 + max)
    .map((x) => x.t);
