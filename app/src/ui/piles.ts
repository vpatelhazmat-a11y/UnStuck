import type { Bucket } from '@unstuck/shared';
import { dayString, daysUntil, dueLabel } from '../days';
import { $, clicked, esc, reducedMotion, replaceList, replay, scrollToTop } from '../dom';
import { BUCKET_INFO, ENERGY_LABEL, stonesDone, type Task } from '../model';
import { isOpen, repeatName, resting, wakeLabel } from '../routine';
import { plip } from '../sound';
import { byId, redraw, redrawn, setFocus, state } from '../state';
import { finishTask } from './crossing';
import { burst } from './effects';
import { releaseBubble } from './river';

/** The three piles, Now, Soon and Someday, and the routines resting below them. */

/** The day the piles were last drawn for, because due dates and routines change at midnight. */
let drawnDay = '';
export const pilesAreOld = (): boolean => drawnDay !== dayString();

const EMPTY: Readonly<Record<Bucket, string>> = {
  now: 'Nothing urgent. Lovely.',
  soon: 'Clear for now.',
  someday: 'Nothing waiting. Dream bigger?',
};

function tags(t: Task): string {
  const out: string[] = [];
  if (t.repeat) out.push(`<span class="duetag"><span aria-hidden="true">↻ </span>${esc(repeatName(t.repeat))}</span>`);
  if (t.due) out.push(`<span class="duetag${daysUntil(t.due) <= 1 ? ' soon' : ''}">${esc(dueLabel(t.due))}</span>`);
  return out.length ? `<span class="tags">${out.join('')}</span>` : '';
}

function card(t: Task): string {
  const all = t.steps.length;
  const done = stonesDone(t);
  const bar = all
    ? `<span class="bar" role="img" aria-label="${done} of ${all} steps done"><b style="width:${Math.round((done / all) * 100)}%"></b></span>`
    : '';
  const energy = `<span class="en ${t.energy}" aria-hidden="true"><b></b><b></b><b></b></span>${ENERGY_LABEL[t.energy]}`;
  return `<article class="card${state.focus === t.id ? ' on' : ''}" data-id="${esc(t.id)}"><button class="tick" data-act="done" aria-label="Mark ${esc(t.title)} done" title="Mark done"></button><button class="open" data-act="open"><span class="t">${esc(t.title)}</span><span class="meta">${energy}${t.minutes ? ` · ~${t.minutes} min` : ''}</span>${tags(t)}${bar}</button></article>`;
}

function drawPiles(): void {
  drawnDay = dayString();
  $('#sampleNote').hidden = !state.sample;
  replaceList(
    $('#board'),
    BUCKET_INFO.map((b) => {
      const pile = state.tasks.filter((t) => isOpen(t) && t.bucket === b.k);
      const cards = pile.map(card).join('') || `<p class="empty">${EMPTY[b.k]}</p>`;
      return `<section class="col" data-b="${b.k}"><h3>${b.n} <small>${b.s}</small><i>${pile.length}</i></h3><div class="cards">${cards}</div></section>`;
    }).join(''),
  );
  const asleep = state.tasks.filter((t) => resting(t)).sort((a, b) => (a.wake! < b.wake! ? -1 : 1));
  $('#restSec').hidden = !asleep.length;
  $('#restList').innerHTML = asleep
    .map((t) => `<li><button data-id="${esc(t.id)}"><b>${esc(t.title)}</b><span>back ${esc(wakeLabel(t.wake!))}</span></button></li>`)
    .join('');
}

/** Put a task on the river and scroll up to it. */
export function openTask(id: string): void {
  releaseBubble();
  const changed = state.focus !== id;
  setFocus(id);
  redraw(changed ? { pop: true } : {});
  if (changed) swapIn();
  scrollToTop();
}

/** A small slide on the two panels that now show another task. */
function swapIn(): void {
  if (reducedMotion()) return;
  for (const panel of [$('#focus'), $('#plan')]) {
    replay(panel, 'swap');
    setTimeout(() => panel.classList.remove('swap'), 900);
  }
}

export function wirePiles(): void {
  redrawn.on(drawPiles);
  $('#board').addEventListener('click', (e) => {
    const button = clicked(e, '[data-act]');
    const el = button?.closest<HTMLElement>('.card');
    const t = byId(el?.dataset.id);
    if (!button || !el || !t) return;
    if (button.dataset.act === 'open') {
      openTask(t.id);
      return;
    }
    burst(button, 14);
    plip();
    el.classList.add('gone');
    setTimeout(() => finishTask(t), reducedMotion() ? 0 : 280);
  });
  $('#restList').addEventListener('click', (e) => {
    const id = clicked(e, '[data-id]')?.dataset.id;
    if (id) openTask(id);
  });
}
