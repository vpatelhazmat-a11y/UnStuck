import { DAY, whenLabel } from '../days';
import { firstThisSession } from '../dom';
import { nextStep, nextStepIndex, resumeCandidate } from '../model';
import { recapWeek } from '../moments';
import { moments, saveMoments } from '../progress';
import { focused, state } from '../state';
import { plural } from '../text';
import { stonesBetween } from '../wins';
import { finishTask } from './crossing';
import { goToNotepad } from './dump';
import { openJar } from './jar';
import { openPick } from './pick';
import { openTask } from './piles';
import { say, type Line } from './river';

/** What Pip says by herself: hello to someone new, the week's look back, where you left off, and her idle lines. */

/** Her first words to someone new, with the one thing worth doing next. */
const hello = (): Line => ({ text: 'Hi, I’m Pip. These tasks are just a sample. What’s on your mind?', act: ['Start a brain dump', goToNotepad] });

export function idle(): Line | null {
  const t = focused();
  if (!t) return { text: 'Hi, I’m Pip. Pick something from your piles and we’ll cross it together.', act: ['Pick for me', openPick] };
  if (t.steps.length && !nextStep(t)) return { text: 'We made it across! Tick the whole task when you’re ready.', act: ['Tick the task', () => finishTask(t)] };
  return state.sample && t.steps.length ? hello() : null;
}

/** When the app opens. */
export function greet(): void {
  // Nothing to look back on yet: the tasks are samples, so Pip says hello instead.
  if (state.sample) say(hello(), { ttl: 16000 });
  else if (!lookBack()) offerToResume();
}

/** Sunday evening or Monday: one line about the week, if anything was crossed. */
function lookBack(): boolean {
  const week = recapWeek(moments, Date.now());
  if (!week) return false;
  const crossed = stonesBetween(state.tasks, week.from, week.from + 7 * DAY);
  if (!crossed) return false;
  moments.recap = week.key;
  saveMoments();
  say({ text: `${plural(crossed, 'stone')} crossed this week. Every one counts.`, act: ['Open the jar', () => openJar(7)] }, { ttl: 14000 });
  return true;
}

function offerToResume(): void {
  const t = resumeCandidate(state.tasks);
  if (!t || !firstThisSession('resumed')) return;
  const last = t.steps.findLastIndex((s) => s.done) + 1;
  const resume = (): void => {
    openTask(t.id);
    const step = nextStep(t);
    if (step) say(`Welcome back. Next stone: ${step.t}`, { ttl: 9000 });
  };
  say(
    {
      text: `${whenLabel(t.touched)} you got to stone ${last} of “${t.title}”. Want to pick up where you left off?`,
      act: [`Pick up at stone ${nextStepIndex(t) + 1}`, resume],
    },
    { ttl: 16000 },
  );
}
