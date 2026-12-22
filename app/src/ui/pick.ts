import { isEnergy, type Energy } from '@unstuck/shared';
import { $, $$, clicked, reducedMotion, scrollToElement, scrollToTop, sleep } from '../dom';
import { nextStep, pickTask } from '../model';
import { plip, tone, unlockAudio } from '../sound';
import { byId, state } from '../state';
import { openTask } from './piles';
import { say } from './river';

/** "Pick for me": say how much energy there is, and Pip chooses. */

const menu = $('#pickPop');
const button = $('#pickBtn');
let picking = false;

export function openPick(): void {
  menu.hidden = false;
  button.setAttribute('aria-expanded', 'true');
  menu.querySelector('button')?.focus();
  scrollToTop();
}

/** False if it wasn't open. */
export function closePick(): boolean {
  if (menu.hidden) return false;
  menu.hidden = true;
  button.setAttribute('aria-expanded', 'false');
  return true;
}

const NO_STONES: Readonly<Record<Energy, string>> = {
  low: 'This one. It’s gentle. Crack it into stones and start with the first.',
  medium: 'This one. Crack it into stones, then take the first.',
  high: 'Ooh, you’ve got energy. This one. Let’s crack it into stones.',
};

async function pick(energy: Energy): Promise<void> {
  if (picking) return;
  closePick();
  unlockAudio();
  const winner = pickTask(state.tasks, energy);
  if (!winner) {
    say('Nothing in your piles yet. Dump something in the notepad first.');
    $('#dumpText').focus();
    return;
  }
  const focusBefore = state.focus;
  const tasksBefore = state.tasks;
  picking = true;
  await spin(winner.id);
  picking = false;
  // While the wheel spun, the person may have opened a task or replaced the
  // piles. Their choice wins; never jump to a task that no longer exists.
  if (state.focus !== focusBefore || state.tasks !== tasksBefore || !byId(winner.id) || winner.done) return;
  openTask(winner.id);
  const step = nextStep(winner);
  let line = NO_STONES[energy];
  if (step) line = `This one! Only this stone: ${step.t}`;
  else if (winner.steps.length) line = 'This one! Every stone is crossed, so tick it off.';
  say(line, { ttl: 9000 });
}

/** Light up the cards one after another, slower and slower, and stop on the winner. */
async function spin(winnerId: string): Promise<void> {
  const cards = $$('#board .card');
  if (reducedMotion() || cards.length < 2) return;
  scrollToElement($('#piles'));
  await sleep(450);
  const first = Math.floor(Math.random() * cards.length);
  const target = cards.findIndex((c) => c.dataset.id === winnerId);
  const turns = cards.length * 2 + ((target - first + cards.length) % cards.length);
  let pause = 55;
  for (let k = 0; k < turns; k++) {
    const card = cards[(first + k) % cards.length]!;
    card.classList.add('spot');
    tone(500 + k * 12, 520 + k * 12, 0.05, 0.05, 'square');
    await sleep(pause);
    card.classList.remove('spot');
    pause = Math.min(260, pause * 1.09);
  }
  const card = cards[target];
  if (!card) return;
  card.classList.add('spot', 'win');
  plip();
  await sleep(700);
  card.classList.remove('spot', 'win');
}

export function wirePick(): void {
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (!closePick()) openPick();
  });
  $('#emptyPick').addEventListener('click', (e) => {
    e.stopPropagation();
    openPick();
  });
  document.addEventListener('click', (e) => {
    if (!menu.contains(e.target as Node)) closePick();
  });
  menu.addEventListener('click', (e) => {
    const energy = clicked(e, '[data-en]')?.dataset.en;
    if (isEnergy(energy)) void pick(energy);
  });
}
