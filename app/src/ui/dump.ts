import { LIMITS, type SortItem } from '@unstuck/shared';
import { dueFromText } from '../days';
import { $, $$, reducedMotion, scrollToElement, sleep } from '../dom';
import { newId, type Task } from '../model';
import { offlineSort } from '../offline';
import { api } from '../services';
import { dropSample, persist, redraw, state } from '../state';
import { plural } from '../text';
import { tally } from '../totals';
import { aiAvailable, maybeCare, tryAi } from './ai';
import { say } from './river';
import { toast } from './toast';

/** The notepad: a brain dump goes in, tasks in piles come out. */

const box = $<HTMLTextAreaElement>('#dumpText');
let sorting = false;

export function goToNotepad(): void {
  scrollToElement($('#dumpP'), 'center');
  setTimeout(() => box.focus({ preventScroll: true }), reducedMotion() ? 0 : 400);
}

/** Put words in the notepad, after anything already there. */
export function addToNotepad(text: string): void {
  const already = box.value.trim();
  box.value = already ? `${already}\n${text}` : text;
}

function showSorting(on: boolean): void {
  sorting = on;
  const button = $<HTMLButtonElement>('#sortBtn');
  button.disabled = on;
  button.classList.toggle('busy', on);
  button.textContent = on ? 'Sorting' : 'Sort it into piles';
}

async function sortDump(e: Event): Promise<void> {
  e.preventDefault();
  if (sorting) return;
  const typed = box.value;
  const text = typed.trim();
  if (!offlineSort(text).length) {
    box.focus();
    say('Pop anything in the notepad first. Messy is perfect.');
    return;
  }
  if (text.length > LIMITS.DUMP_MAX_CHARS) {
    toast(`That’s a big dump. Sort the first ${LIMITS.DUMP_MAX_CHARS.toLocaleString()} characters, then the rest.`);
    return;
  }
  showSorting(true);
  if (aiAvailable()) {
    say('Reading your brain dump… give me a second.', { ttl: 30000 });
    for (const pile of $$('#board .cards')) pile.insertAdjacentHTML('afterbegin', '<div class="skel"></div>');
  }
  const existing = (state.sample ? [] : state.tasks.filter((t) => !t.done)).map((t) => t.title).slice(0, LIMITS.EXISTING_MAX);
  const answer = await tryAi(() => api.sort({ text, existing }), 'Sorted with simple rules instead.');
  const byAi = Boolean(answer?.items.length);
  const from = box.getBoundingClientRect();
  const fresh = addTasks(byAi ? answer!.items : offlineSort(text));
  showSorting(false);
  // Keep anything typed while Pip was reading.
  if (box.value.startsWith(typed)) box.value = box.value.slice(typed.length).trimStart();
  tally('dump');
  persist();
  redraw();
  void flyIn(fresh, from);
  say(fresh.length ? sortedLine(fresh, byAi) : 'All of that is already in your piles. Tap one and we’ll cross it together.');
  maybeCare(answer?.concern ?? false);
}

function sortedLine(fresh: readonly Task[], byAi: boolean): string {
  const dated = fresh.filter((t) => t.due).length;
  let due = '';
  if (dated === fresh.length) due = dated === 1 ? ', with a due date' : ', all with due dates';
  else if (dated) due = `, ${dated} with a due date`;
  return `Sorted ${plural(fresh.length, 'thing')} into piles${due}. ${byAi ? 'Tap one and we’ll cross it together.' : 'Move any of them to the pile that fits.'}`;
}

/** Put sorted items in the piles, skipping any already there. Gives back the new tasks. */
export function addTasks(items: readonly SortItem[]): Task[] {
  dropSample();
  const have = new Set(state.tasks.filter((t) => !t.done).map((t) => sameTitle(t.title)));
  const fresh: Task[] = [];
  for (const { title, bucket, energy, minutes } of items) {
    const key = sameTitle(title);
    if (have.has(key)) continue;
    have.add(key);
    const now = Date.now();
    const due = dueFromText(title, now);
    fresh.push({
      id: newId(),
      title,
      bucket,
      energy,
      minutes,
      steps: [],
      spice: 3,
      mode: '',
      done: false,
      created: now,
      touched: now,
      ...(due ? { due } : {}),
    });
  }
  state.tasks.push(...fresh);
  return fresh;
}

/** Titles that differ only in case, spacing or end punctuation are the same task. */
function sameTitle(title: string): string {
  return title
    .toLowerCase()
    .replace(/[\s.!?…]+$/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** New cards tumble from the notepad into their piles. */
async function flyIn(tasks: readonly Task[], from: DOMRect): Promise<void> {
  if (reducedMotion() || !tasks.length) return;
  scrollToElement($('#piles'));
  await sleep(420);
  for (const [i, t] of tasks.entries()) {
    const card = document.querySelector<HTMLElement>(`.card[data-id="${CSS.escape(t.id)}"]`);
    if (!card) continue;
    const to = card.getBoundingClientRect();
    const dx = Math.max(-260, Math.min(260, from.left + from.width / 2 - (to.left + to.width / 2)));
    const dy = -180 - Math.random() * 80;
    card.animate(
      [
        { transform: `translate(${dx}px,${dy}px) scale(.55) rotate(${(Math.random() * 30 - 15).toFixed(0)}deg)`, opacity: 0 },
        { opacity: 1, offset: 0.4 },
        { transform: 'none', opacity: 1 },
      ],
      { duration: 800, delay: i * 90, easing: 'cubic-bezier(.2,.9,.25,1.15)', fill: 'backwards' },
    );
  }
}

export function wireDump(): void {
  $('#dump').addEventListener('submit', (e) => void sortDump(e));
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) void sortDump(e);
  });
  $('#toDump').addEventListener('click', goToNotepad);
  $('#clearSample').addEventListener('click', () => {
    dropSample();
    redraw();
    box.focus();
    say('Fresh river. Dump whatever’s rattling around and I’ll help sort it.');
  });
}
