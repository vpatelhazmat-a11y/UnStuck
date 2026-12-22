import { clean, cut, isBucket, isEnergy, LIMITS, type Bucket, type Mode, type Spice } from '@unstuck/shared';
import { daysUntil, isDay } from '../days';
import { $, $$, clicked, esc, replaceList } from '../dom';
import { nextStep, nextStepIndex, SPICE_COUNT, SPICE_LABEL, stonesDone, type Step, type Task } from '../model';
import { notificationStatus } from '../native';
import { isPro, proChanged } from '../pro';
import { nudges } from '../reminders';
import { REPEATS, repeatValue, toRepeat } from '../routine';
import { plip } from '../sound';
import { byId, focused, persist, redraw, redrawn, save, setFocus, state } from '../state';
import { plural } from '../text';
import { aiAvailable, aiSwitched } from './ai';
import { breakDown, isCracking, splitStone } from './breakdown';
import { finishTask, toggleStone } from './crossing';
import { openPaywall } from './paywall';
import { say } from './river';
import { toast } from './toast';

/** The plan panel: the task in focus, its settings and its stones. */

/* ---------------- drawing ---------------- */

export function drawPlan(): void {
  const t = focused();
  $('#fEmpty').hidden = Boolean(t);
  $('#fBody').hidden = !t;
  $('#planSub').textContent = !t ? '' : t.steps.length ? `${stonesDone(t)} of ${plural(t.steps.length, 'stone')}` : 'no stones yet';
  if (!t) return;
  fill('#fTitle', t.title);
  fill('#fCue', t.cue ?? '');
  $<HTMLSelectElement>('#fEnergy').value = t.energy;
  $<HTMLInputElement>('#fDue').value = t.due ?? '';
  $<HTMLSelectElement>('#fRepeat').value = repeatValue(t.repeat);
  $<HTMLInputElement>('#fSpice').value = String(t.spice);
  $<HTMLSelectElement>('#fMode').value = t.mode;
  drawBucket(t.bucket);
  drawStepSize();
  drawSteps(t);
  if (!isCracking()) $('#fBreak').textContent = nextStep(t) ? 'Re-break the rest' : 'Break it down';
}

/** Set a text box, unless the person is typing in it. */
function fill(sel: string, value: string): void {
  const input = $<HTMLInputElement>(sel);
  if (document.activeElement !== input) input.value = value;
}

function drawBucket(bucket: Bucket): void {
  for (const b of $$('#fBucket button')) {
    b.classList.toggle('on', b.dataset.b === bucket);
    b.setAttribute('aria-pressed', String(b.dataset.b === bucket));
  }
  // The pill behind the picked pile can only be measured once the panel is on screen.
  requestAnimationFrame(() => {
    const on = $('#fBucket button.on');
    const pill = $('.segpill');
    if (!on.offsetWidth) return;
    pill.style.left = `${on.offsetLeft}px`;
    pill.style.width = `${on.offsetWidth}px`;
  });
}

/** The step size slider, with as many pebbles above it as stones to expect. */
function drawStepSize(): void {
  const input = $<HTMLInputElement>('#fSpice');
  const size = Number(input.value) as Spice;
  const count = SPICE_COUNT[size];
  const gap = 132 / count;
  const r = Math.max(2.5, Math.min(12, gap / 2 - 2));
  $('#peb').innerHTML = Array.from(
    { length: count },
    (_, i) => `<circle cx="${(gap * (i + 0.5)).toFixed(1)}" cy="${(28 - r).toFixed(1)}" r="${r.toFixed(1)}"/>`,
  ).join('');
  $('#spiceName').textContent = SPICE_LABEL[size];
  input.setAttribute('aria-valuetext', SPICE_LABEL[size]);
  input.style.setProperty('--fill', `${((size - 1) / 4) * 100}%`);
}

const TICK = '<svg class="ckm" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 12.5l3.8 3.8L17.5 9"/></svg>';

function drawSteps(t: Task): void {
  const next = nextStepIndex(t);
  const canSplit = aiAvailable();
  const row = (s: Step, i: number): string => {
    const n = i + 1;
    const tick = `<button class="chk" data-a="chk" aria-label="${s.done ? 'Untick' : 'Tick'} step ${n}">${s.done ? TICK : n}</button>`;
    const split = canSplit
      ? `<button class="mini split" data-a="split" title="Split this step into tinier ones" aria-label="Make step ${n} smaller">smaller</button>`
      : '';
    const remove = `<button class="mini" data-a="del" aria-label="Remove step ${n}">✕</button>`;
    return `<li class="${s.done ? 'done' : ''}${i === next ? ' next' : ''}" data-i="${i}">${tick}<span class="st"><span class="sx">${esc(s.t)}</span></span>${split}${remove}</li>`;
  };
  replaceList($('#fSteps'), t.steps.map(row).join('') || '<li class="nosteps">No stones yet. Break it down, or add the tiniest first step yourself.</li>');
}

/* ---------------- changing the task ---------------- */

/** Run `change` with the task in focus and the control that was used. */
const change =
  <T extends HTMLElement>(fn: (t: Task, el: T) => void) =>
  (e: Event): void => {
    const t = focused();
    if (t) fn(t, e.currentTarget as T);
  };

const blurOnEnter = (e: KeyboardEvent): void => {
  if (e.key === 'Enter') (e.currentTarget as HTMLElement).blur();
};

function rename(t: Task, input: HTMLInputElement): void {
  const title = cut(clean(input.value), LIMITS.TITLE_MAX);
  if (!title) {
    input.value = t.title;
    return;
  }
  t.title = title;
  save(t);
}

function setDue(t: Task, input: HTMLInputElement): void {
  if (isDay(input.value)) t.due = input.value;
  else delete t.due;
  save(t);
  if (t.due) void sayNoted(t.due);
}

/** Promise a nudge only when one can arrive. */
async function sayNoted(due: string): Promise<void> {
  const mayNudge = nudges.on && ['full', 'quiet'].includes(await notificationStatus());
  say(mayNudge && daysUntil(due) > 1 ? 'Noted. I’ll nudge you the day before.' : 'Noted. I’ll keep this one near the top.', { ttl: 4000 });
}

function setRepeat(t: Task, select: HTMLSelectElement): void {
  const days = toRepeat(select.value);
  if (days) {
    t.repeat = days;
    say('A routine. Finish it, and it comes back on its next day.', { ttl: 5000 });
  } else {
    delete t.repeat;
    delete t.wake;
  }
  save(t);
}

function setCue(t: Task, input: HTMLInputElement): void {
  const cue = input.value.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (cue === (t.cue ?? '')) return;
  if (cue) {
    t.cue = cue;
    const step = nextStep(t);
    say(step ? `Okay. ${cue}: ${step.t}` : `Okay. ${cue}, we start.`, { ttl: 6000 });
  } else delete t.cue;
  save(t);
}

function setStepSize(t: Task, input: HTMLInputElement): void {
  const size = Number(input.value) as Spice;
  if (size === t.spice) return;
  if (isPro()) {
    t.spice = size;
    save(t);
    return;
  }
  input.value = String(t.spice);
  drawStepSize();
  void openPaywall('Choosing the step size is part of Pro.');
}

function setMode(t: Task, select: HTMLSelectElement): void {
  if (select.value === t.mode) return;
  if (isPro()) {
    t.mode = select.value as Mode;
    save(t);
    return;
  }
  select.value = t.mode;
  void openPaywall('“It’s for” modes are part of Pro.');
}

function deleteTask(t: Task): void {
  const at = state.tasks.indexOf(t);
  state.tasks.splice(at, 1);
  setFocus(null);
  persist();
  redraw();
  toast(`Deleted “${t.title}”`, () => {
    state.tasks.splice(Math.min(at, state.tasks.length), 0, t);
    setFocus(t.id);
    save(t);
  });
}

function removeStep(t: Task, i: number): void {
  const [gone] = t.steps.splice(i, 1);
  save(t);
  toast('Stone removed', () => {
    // Looked up again, because a sync may have replaced the task since.
    const again = byId(t.id);
    if (!again || !gone) return;
    again.steps.splice(Math.min(i, again.steps.length), 0, gone);
    save(again);
  });
}

function addStep(t: Task): void {
  const input = $<HTMLInputElement>('#fAddIn');
  const text = cut(clean(input.value), LIMITS.STEP_MAX);
  if (!text) return;
  if (t.steps.length >= 40) {
    toast('That’s a lot of stones. Finish a few first.');
    return;
  }
  t.steps.push({ t: text, done: false, at: 0 });
  input.value = '';
  save(t);
  plip();
}

/** "Smaller" on a stone. Also reached from a nudge's button. */
export function makeSmaller(t: Task, i: number): void {
  if (isPro()) void splitStone(t, i);
  else void openPaywall('“Smaller” is part of Pro.');
}

function stepClick(e: Event): void {
  const button = clicked<HTMLButtonElement>(e, '[data-a]');
  const t = focused();
  const i = Number(button?.closest('li')?.dataset.i);
  if (!button || !t?.steps[i]) return;
  if (button.dataset.a === 'chk') void toggleStone(t, i);
  else if (button.dataset.a === 'del') removeStep(t, i);
  else if (!isCracking()) {
    if (isPro()) {
      button.textContent = '…';
      button.disabled = true;
    }
    makeSmaller(t, i);
  }
}

export function wirePlan(): void {
  redrawn.on(drawPlan);
  proChanged.on(drawPlan);
  // Without AI, stones have no "smaller" button.
  aiSwitched.on(drawPlan);
  $('#fRepeat').innerHTML = REPEATS.map((r) => `<option value="${r.v}">${r.n}</option>`).join('');
  $('#fTitle').addEventListener('change', change(rename));
  $('#fTitle').addEventListener('keydown', blurOnEnter);
  $('#fCue').addEventListener('change', change(setCue));
  $('#fCue').addEventListener('keydown', blurOnEnter);
  $('#fDue').addEventListener('change', change(setDue));
  $('#fRepeat').addEventListener('change', change(setRepeat));
  $('#fSpice').addEventListener('input', drawStepSize);
  $('#fSpice').addEventListener('change', change(setStepSize));
  $('#fMode').addEventListener('change', change(setMode));
  $('#fBreak').addEventListener(
    'click',
    change((t) => void breakDown(t)),
  );
  $('#fDone').addEventListener('click', change(finishTask));
  $('#fDel').addEventListener('click', change(deleteTask));
  $('#fSteps').addEventListener('click', stepClick);
  $('#fEnergy').addEventListener(
    'change',
    change<HTMLSelectElement>((t, { value }) => {
      if (!isEnergy(value)) return;
      t.energy = value;
      save(t);
    }),
  );
  $('#fBucket').addEventListener('click', (e) => {
    const bucket = clicked(e, 'button')?.dataset.b;
    const t = focused();
    if (!t || !isBucket(bucket)) return;
    t.bucket = bucket;
    save(t);
  });
  $('#fAdd').addEventListener('submit', (e) => {
    e.preventDefault();
    const t = focused();
    if (t) addStep(t);
  });
  // The river shows the same stones, and a boulder when there are none yet.
  $('#stonesG').addEventListener('click', (e) => {
    const t = focused();
    const target = e.target as Element;
    const stone = target.closest<SVGGElement>('.stone');
    if (!t) return;
    if (stone) void toggleStone(t, Number(stone.dataset.i));
    else if (target.closest('#boulder')) void breakDown(t);
  });
}
