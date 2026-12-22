import { $, $$, firstThisSession, reducedMotion } from '../dom';

/** Confetti, the finished-task card and the opening splash. All of it stays off when someone prefers less motion. */

const CONFETTI = ['#ff5533', '#2f45ff', '#ffd84d', '#2fc46a', '#14110f'];

function scrap(style: string, i: number): HTMLElement {
  const el = document.createElement('span');
  el.className = 'p';
  el.style.cssText = `${style};background:${CONFETTI[i % CONFETTI.length]}`;
  document.body.appendChild(el);
  return el;
}

/** A small burst of confetti from the middle of an element. */
export function burst(el: Element, count: number): void {
  if (reducedMotion()) return;
  const box = el.getBoundingClientRect();
  const left = box.left + box.width / 2 - 4;
  const top = box.top + box.height / 2 - 4;
  for (let i = 0; i < count; i++) {
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.5;
    const far = 36 + Math.random() * 44;
    const p = scrap(`left:${left}px;top:${top}px`, i);
    p.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: `translate(${(Math.cos(angle) * far).toFixed(0)}px,${(Math.sin(angle) * far).toFixed(0)}px) rotate(260deg)`, opacity: 0 },
      ],
      { duration: 700, easing: 'cubic-bezier(.2,.8,.3,1)' },
    ).onfinish = () => p.remove();
  }
}

/** Confetti falling over the whole river. */
export function bigBurst(): void {
  if (reducedMotion()) return;
  const box = $('#focus').getBoundingClientRect();
  for (let i = 0; i < 70; i++) {
    const p = scrap(
      `left:${box.left + Math.random() * box.width}px;top:${Math.max(0, box.top) - 10}px;width:${6 + Math.random() * 6}px;height:${8 + Math.random() * 8}px`,
      i,
    );
    const across = (Math.random() * 120 - 60).toFixed(0);
    const down = (Math.min(box.height, innerHeight) * (0.6 + Math.random() * 0.4)).toFixed(0);
    p.animate(
      [{ transform: 'translate(0,0) rotate(0)' }, { transform: `translate(${across}px,${down}px) rotate(${(Math.random() * 720).toFixed(0)}deg)`, opacity: 0 }],
      { duration: 1600 + Math.random() * 1200, delay: Math.random() * 300, easing: 'cubic-bezier(.25,.6,.4,1)' },
    ).onfinish = () => p.remove();
  }
}

let celebrationEnd: ReturnType<typeof setTimeout> | undefined;

/** The full-screen card for a finished task. It leaves by itself, or on a tap. */
export function celebrate(title: string): void {
  if (reducedMotion()) return;
  const card = $('#cele');
  $('#celeT').textContent = title;
  card.hidden = false;
  void card.offsetWidth;
  card.classList.add('on');
  // One timer for the card, so an earlier task's timer can't cut this one short.
  clearTimeout(celebrationEnd);
  celebrationEnd = setTimeout(endCelebration, 2300);
}

function endCelebration(): void {
  const card = $('#cele');
  clearTimeout(celebrationEnd);
  card.classList.remove('on');
  celebrationEnd = setTimeout(() => (card.hidden = true), 560);
}

export function splash(): void {
  if (reducedMotion()) return;
  const blocks = $$('.hero>.blk,.work>.blk,.piles');
  const enter = (): void =>
    blocks.forEach((b, i) => {
      b.style.setProperty('--d', `${i * 0.07}s`);
      b.classList.add('enter');
      setTimeout(() => b.classList.remove('enter'), 1400);
    });
  if (!firstThisSession('splash')) return enter();
  const el = $('#splash');
  el.hidden = false;
  const end = (): void => {
    if (el.classList.contains('out')) return;
    el.classList.add('out');
    enter();
    setTimeout(() => (el.hidden = true), 700);
  };
  el.addEventListener('click', end);
  setTimeout(end, 1500);
}

export function wireEffects(): void {
  $('#cele').addEventListener('click', endCelebration);
}
