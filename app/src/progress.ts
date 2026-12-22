import { stonesDone, type Task } from './model';
import { countStone, freshMoments, reviveMoments, type Moments } from './moments';
import { nudgeWorked } from './reminders';
import { spawnNext, unspawn } from './routine';
import { state } from './state';
import * as store from './storage';
import { tally } from './totals';

/**
 * What happens to the numbers when a stone or a task is crossed: the count
 * that grows Pip's pond, what the nudges learn, and the anonymous totals.
 * Sample tasks change none of it.
 */

export let moments: Moments = freshMoments();

export function loadMoments(): void {
  const seen = state.sample ? 0 : state.tasks.reduce((n, t) => n + stonesDone(t), 0);
  moments = reviveMoments(store.get<unknown>('moments', null), seen);
}

export const saveMoments = (): void => store.set('moments', moments);

/** Count a crossed stone. Returns how many were crossed that day. */
export function countCrossed(at: number = Date.now()): number {
  if (state.sample) return 0;
  const today = countStone(moments, at);
  saveMoments();
  nudgeWorked(at);
  tally('stone');
  return today;
}

/** A stone was unticked. */
export function countUncrossed(): void {
  if (state.sample) return;
  countStone(moments, Date.now(), -1);
  saveMoments();
}

/** Mark a task done. A task with no stones counts as one. Returns a routine's next copy, if it has one. */
export function finish(t: Task): Task | null {
  t.done = true;
  t.doneAt = Date.now();
  tally('task');
  if (!t.steps.length) countCrossed();
  else if (!state.sample) nudgeWorked(t.doneAt);
  return state.sample ? null : spawnNext(state.tasks, t);
}

/** Put a finished task back in its pile. */
export function reopen(t: Task): void {
  t.done = false;
  delete t.doneAt;
  if (!t.steps.length) countUncrossed();
  unspawn(state.tasks, t);
}
