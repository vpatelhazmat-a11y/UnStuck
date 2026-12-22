import { notify, type NotifyAction } from './notify';
import { commit, freshState, noteActivity, nudgeContext, plan, reviveState, settle, tonight, type NudgeState } from './nudge';
import { isPro } from './pro';
import { shop } from './services';
import { byId, state } from './state';
import * as store from './storage';

/**
 * Keeps the notifications on the phone in step with the app: Pip's daily
 * nudge, one put off until tonight, and the note before a free trial ends.
 * What to say and when is decided in nudge.ts.
 */

/** What Pip has learned about when to nudge, and the person's own settings for it. */
export let nudges: NudgeState = freshState();
let planTimer: ReturnType<typeof setTimeout> | undefined;
/** The task of a nudge put off until tonight. Dropped if a stone is crossed first, or the task goes away. */
let snoozed: string | null = null;

export function loadNudges(): void {
  nudges = reviveState(store.get<unknown>('nudge', null));
  if (!state.sample) noteActivity(nudges, Date.now(), 'open');
}

export const saveNudges = (): void => store.set('nudge', nudges);

/** Plan again soon. Batched, so a burst of changes plans once. */
export function scheduleNudges(): void {
  if (!notify.available) return;
  clearTimeout(planTimer);
  planTimer = setTimeout(() => void planNudges(), 1500);
}

export async function planNudges(): Promise<void> {
  clearTimeout(planTimer);
  if (state.sample) return notify.cancelNudges();
  settle(nudges, Date.now());
  if (snoozed) {
    const t = byId(snoozed);
    if (!t || t.done) dropSnooze();
  }
  const plans = plan(nudges, (at) => nudgeContext(state.tasks, state.focus, at), Date.now());
  commit(nudges, (await notify.nudges(plans, isPro())) ? plans : [], Date.now());
  saveNudges();
}

/** A stone was crossed, here or on a widget: today needs no more nudging. */
export function nudgeWorked(at: number): void {
  dropSnooze();
  noteActivity(nudges, at, 'stone');
  saveNudges();
}

function dropSnooze(): void {
  snoozed = null;
  void notify.cancelSnooze();
}

/** "Tonight" on a due nudge. False when it's evening already. */
export function snoozeTonight(a: NotifyAction): boolean {
  const at = tonight(Date.now());
  if (at === null || !a.title || !a.body) return false;
  snoozed = a.task ?? null;
  void notify.snooze({ at, title: a.title, body: a.body.replace(/\btoday\b/, 'tonight'), task: a.task });
  return true;
}

/** The phone put a nudge off by itself, from the notification's own button. */
export function noteSnoozed(task: string): void {
  snoozed = task || null;
}

/** Scheduled from the store's own record, so it follows cancellations too. */
export async function syncTrialReminder(): Promise<void> {
  if (!notify.available || !shop.available) return;
  await notify.trialReminder(await shop.trial().catch(() => null));
}
