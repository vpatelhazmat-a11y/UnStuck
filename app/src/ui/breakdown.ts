import { cut, LIMITS, type StepsResult } from '@unstuck/shared';
import { soundsLikeCrisis } from '../care';
import { $ } from '../dom';
import { nextStepIndex, type Step, type Task } from '../model';
import { offlineSplit, starterSteps } from '../offline';
import { api } from '../services';
import { plip } from '../sound';
import { byId, focused, redraw, save } from '../state';
import { plural } from '../text';
import { tally } from '../totals';
import { maybeCare, tryAi } from './ai';
import { crackBoulder, releaseBubble, say } from './river';

/** Breaking a task into stones, or one stone into smaller ones. */

let cracking = false;
export const isCracking = (): boolean => cracking;

/** While the whole task is being broken down, the button and the list show that Pip is at it. */
function showCracking(on: boolean): void {
  const button = $<HTMLButtonElement>('#fBreak');
  button.disabled = on;
  button.classList.toggle('busy', on);
  crackBoulder(on);
  if (!on) return;
  button.textContent = 'Cracking';
  say('Cracking it into stones…', { ttl: 30000 });
  const list = $('#fSteps');
  list.querySelector('.nosteps')?.remove();
  list.insertAdjacentHTML('beforeend', '<li class="skelrow"></li>'.repeat(3));
}

const toSteps = (texts: readonly string[]): Step[] => texts.map((t) => ({ t: cut(t, LIMITS.STEP_MAX), done: false, at: 0 }));

/** The phone's own answer, for when the AI can't give one. Words about self-harm get the safety card, never steps. */
function withoutAi(words: string, steps: () => string[]): StepsResult {
  const concern = soundsLikeCrisis(words);
  return { steps: concern ? [] : steps(), concern };
}

/** Break a whole task into stones, keeping the ones already crossed. */
export async function breakDown(t: Task): Promise<void> {
  if (cracking) return;
  cracking = true;
  showCracking(true);
  const done = t.steps.filter((s) => s.done).map((s) => s.t);
  const starter = withoutAi(t.title, () => starterSteps(t.title, t.spice, done));
  const answer = await tryAi(
    () => api.breakdown({ task: t.title, spice: t.spice, mode: t.mode, done }),
    starter.steps.length ? 'Here’s a starter set you can edit.' : '',
  );
  const { steps, concern } = answer ?? starter;
  cracking = false;
  showCracking(false);

  // The task may have been deleted or changed while we waited.
  const live = byId(t.id);
  if (live && steps.length) {
    layStones(live, toSteps(steps), answer ? '' : 'Starter set, so change anything that doesn’t fit. ');
    if (!concern) plip();
  } else {
    releaseBubble();
    redraw();
    if (live && !concern) say('That’s every stone I had. Add the next one in your own words.');
  }
  maybeCare(concern, !steps.length);
}

function layStones(t: Task, steps: Step[], note: string): void {
  const before = t.steps;
  t.steps = [...before.filter((s) => s.done), ...steps];
  tally('breakdown');
  save(t, { pop: true });
  // They may have opened another task while Pip was working on this one.
  const name = focused()?.id === t.id ? '' : `“${t.title}”: `;
  const text = `${name}${plural(t.steps.length, 'stone')} across. ${note}Only look at stone ${nextStepIndex(t) + 1}: ${steps[0]!.t}`;
  // Stones that were still open may have been the person's own words, so they can have them back.
  if (before.some((s) => !s.done)) say({ text, act: ['Put mine back', () => putBack(t.id, before)] }, { ttl: 14000 });
  else say(text);
}

function putBack(id: string, steps: Step[]): void {
  const t = byId(id);
  if (!t) return;
  t.steps = steps;
  save(t, { pop: true });
  say('Just as they were.', { ttl: 4000 });
}

/** Make one stone smaller. */
export async function splitStone(t: Task, i: number): Promise<void> {
  const target = t.steps[i]?.t;
  if (cracking || !target) return;
  cracking = true;
  const simple = withoutAi(target, () => offlineSplit(target));
  const answer = await tryAi(() => api.split({ task: t.title, step: target }), simple.concern ? '' : 'Here’s a simple split.');
  const { steps, concern } = answer ?? simple;
  cracking = false;

  const live = byId(t.id);
  // Stones may have moved meanwhile (a tick on a widget, a sync), so find it again by its words.
  const at = live ? live.steps.findIndex((s) => !s.done && s.t === target) : -1;
  if (live && at >= 0 && steps.length) {
    live.steps.splice(at, 1, ...toSteps(steps));
    tally('breakdown');
    save(live, { pop: true });
    if (!concern) plip();
    say(concern ? 'Made that one smaller.' : 'Made that one smaller. Hop hop.');
  } else redraw();
  maybeCare(concern, !steps.length);
}
