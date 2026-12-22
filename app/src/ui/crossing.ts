import { nextStep, nextStepIndex, type Step, type Task } from '../model';
import { CHEER } from '../pipLines';
import { buzz } from '../platform';
import { justGrew } from '../pond';
import { countCrossed, countUncrossed, finish, moments, reopen, saveMoments } from '../progress';
import { wakeLabel } from '../routine';
import { fanfare, plip } from '../sound';
import { byId, focused, save, setFocus, state } from '../state';
import { askAfterStone, maybeAskReview, offerPro } from './asks';
import { bigBurst, celebrate } from './effects';
import { openJar } from './jar';
import { drawRiver, hopAfter, isHopping, say } from './river';
import { openShare } from './shareWin';
import { toast } from './toast';

/** Crossing stones and finishing tasks: what happens on screen, from the hop to the confetti. */

/** Stones Pip is hopping for. A second tap on one of them is a slip of the finger. */
const inAir = new Set<Step>();
let ticks = 0;

/** Tick or untick one stone. */
export async function toggleStone(t: Task, i: number): Promise<void> {
  const step = t.steps[i];
  if (!step || inAir.has(step)) return;
  inAir.add(step);
  const tick = ++ticks;
  let today = 0;
  await hopAfter(() => {
    step.done = !step.done;
    step.at = step.done ? Date.now() : 0;
    if (step.done) {
      plip();
      buzz('tick');
      today = countCrossed();
      askAfterStone();
    } else countUncrossed();
    save(t, step.done ? { just: i } : {});
    if (step.done) document.querySelector(`#fSteps li[data-i="${i}"]`)?.classList.add('popped');
  });
  inAir.delete(step);
  if (!step.done) {
    drawRiver();
    return;
  }
  // After several quick ticks, only the last gets a cheer.
  if (tick === ticks) cheer(t);
  if (today === 3) setTimeout(offerPro, 6500);
}

/** Tick the next stone of the task in focus. Not while Pip is in the air: a double tap would tick two. */
export async function crossNextStone(): Promise<void> {
  const t = focused();
  if (t && !isHopping()) await toggleStone(t, nextStepIndex(t));
}

/** What Pip says after a stone, and the confetti when it was the last one. */
function cheer(t: Task): void {
  const grew = state.sample ? null : justGrew(moments.life);
  const next = nextStep(t);
  if (!next) {
    fanfare();
    bigBurst();
    const news = grew ? `, and Pip’s pond has something new: ${grew.name}.` : '!';
    say({ text: `We made it across${news} Tick the whole task when you’re ready.`, act: ['Tick the task', () => finishTask(t)] }, { ttl: 12000 });
  } else if (grew) say({ text: `Plip! Pip’s pond has something new: ${grew.name}.`, act: ['Have a look', () => openJar()] }, { ttl: 9000 });
  else say(`${CHEER[Math.floor(Math.random() * CHEER.length)]!} Next: ${next.t}`, { ttl: 6000 });
}

export function finishTask({ id }: Task): void {
  // Looked up by id, here and in the undo, because a sync may have replaced the task since the button was drawn.
  const t = byId(id);
  if (!t || t.done) return;
  fanfare();
  buzz('success');
  bigBurst();
  celebrate(t.title);
  const next = finish(t);
  setFocus(null);
  save(t);
  askAfterStone();
  setTimeout(() => void maybeAskReview(), 4500);

  // Sharing is offered after a proper river, and waits in the jar once it's been passed up twice.
  const offerShare = !state.sample && t.steps.length >= 3 && moments.shy < 2;
  if (offerShare) {
    moments.shy++;
    saveMoments();
  }
  say(
    {
      text: next?.wake
        ? `“${t.title}” is done. It rests now and comes back ${wakeLabel(next.wake)}.`
        : `“${t.title}” is done. That’s a big pebble for the jar.`,
      act: offerShare ? ['Show someone', () => openShare({ stones: t.steps.length, week: false, done: true }, t.title)] : ['See the jar', () => openJar()],
    },
    { ttl: 8000 },
  );
  toast(`Done: ${t.title}`, () => {
    const again = byId(id);
    if (!again) return;
    reopen(again);
    setFocus(id);
    save(again);
  });
}
