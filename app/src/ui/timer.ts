import { $, replay } from '../dom';
import { signal } from '../events';
import { nextStep } from '../model';
import { hideLiveTimer, notificationStatus, showLiveTimer } from '../native';
import { notify } from '../notify';
import { buzz } from '../platform';
import { chime, tone, unlockAudio } from '../sound';
import { byId, focusChanged, focused, redrawn, save, state } from '../state';
import * as store from '../storage';
import { tally } from '../totals';
import { say } from './river';

/** The five-minute sun: the timer itself, its alert, and the timer on the Lock Screen. */

const FIVE_MINUTES = 300;
/** The clock moves on without the app. An alarm this late has already been given by the phone. */
const LATE_MS = 5000;

/** Seconds, except `endsAt`, which is a moment in time. */
export const timer = { total: FIVE_MINUTES, left: FIVE_MINUTES, endsAt: 0, running: false, done: false };
let ticker: ReturnType<typeof setInterval> | undefined;

/** Started, paused, reset or finished. */
export const timerChanged = signal();
/** The time or the buttons were drawn again; every second while it runs. */
export const timerDrawn = signal();

const touched = (): boolean => timer.running || timer.left < timer.total;
export const timerPaused = (): boolean => !timer.running && !timer.done && timer.left < timer.total;
export const timeLeft = (): string => `${Math.floor(timer.left / 60)}:${String(timer.left % 60).padStart(2, '0')}`;
const secondsLeft = (): number => Math.max(0, Math.ceil((timer.endsAt - Date.now()) / 1000));

/* ---------------- drawing ---------------- */

/** What the main button does next. */
export function timerLabel(): string {
  if (timer.running) return 'Pause';
  if (timer.done) return 'Another 5 minutes';
  return timer.left < timer.total ? 'Keep going' : 'Start 5 minutes';
}

function message(): string {
  if (timer.running) return 'Only the next stone. Nothing else exists.';
  if (timer.done) return 'Five minutes done. Keep going or stop. Both count.';
  if (timerPaused()) return 'Paused. Pick it back up when you can.';
  const t = focused();
  if (!t) return 'Pick a task, then start the clock.';
  const step = nextStep(t);
  return step ? `Five minutes on “${step.t}”. Stopping after counts.` : 'Just five minutes. Stopping after counts.';
}

export function drawTimer(): void {
  const circle = 2 * Math.PI * 78;
  const arc = $('#arc');
  arc.setAttribute('stroke-dasharray', circle.toFixed(1));
  arc.setAttribute('stroke-dashoffset', (circle * (timer.left / timer.total)).toFixed(1));
  $('#rays').classList.toggle('spin', timer.running);
  const time = $('#tTime');
  time.textContent = timeLeft();
  time.classList.toggle('urgent', timer.running && timer.left <= 10);
  $('#tMain').textContent = timerLabel();
  $('#tPlus').hidden = !timer.running;
  $('#tReset').hidden = !(timer.left < timer.total || timer.done);
  $('#tMsg').textContent = message();
  timerDrawn.emit();
}

/* ---------------- running ---------------- */

function changed(): void {
  drawTimer();
  store.set('timer', { total: timer.total, left: timer.left, end: timer.endsAt, run: timer.running, done: timer.done, task: state.focus }, true);
  tellPhone();
  timerChanged.emit();
}

function run(): void {
  timer.running = true;
  clearInterval(ticker);
  ticker = setInterval(tick, 1000);
}

export function stopTicking(): void {
  timer.running = false;
  clearInterval(ticker);
}

export function startTimer(): void {
  if (timer.running) return;
  const t = focused();
  if (!t) {
    say('Pick a task first, then I’ll raise the sun.', { ttl: 4000 });
    return;
  }
  if (timer.done) Object.assign(timer, { total: FIVE_MINUTES, left: FIVE_MINUTES, done: false });
  if (timer.left === timer.total) {
    t.starts = [...(t.starts ?? []), Date.now()].slice(-40);
    save(t);
  }
  timer.endsAt = Date.now() + timer.left * 1000;
  run();
  tally('timer');
  const step = nextStep(t);
  say(step ? `Go. Only this stone: ${step.t}` : 'Go. Only the next tiny thing. Nothing else exists.', { ttl: 8000 });
  tone(440, 660, 0.25, 0.1);
  changed();
  void maybeAskAlerts();
}

function pause(): void {
  timer.left = secondsLeft();
  stopTicking();
  say('Paused. The sun will wait for you.', { ttl: 5000 });
  changed();
}

export function pressTimer(): void {
  unlockAudio();
  if (timer.running) pause();
  else startTimer();
}

function addFive(): void {
  timer.total += FIVE_MINUTES;
  timer.left += FIVE_MINUTES;
  timer.endsAt += FIVE_MINUTES * 1000;
  say('Five more minutes of sun. You’re rolling.', { ttl: 4000 });
  changed();
}

function reset(): void {
  stopTicking();
  Object.assign(timer, { total: FIVE_MINUTES, left: FIVE_MINUTES, done: false });
  changed();
}

/** Bring the clock up to date. Also called when the app comes back, because phones pause it in the background. */
export function tick(): void {
  if (!timer.running) return;
  timer.left = secondsLeft();
  if (timer.left > 0) {
    drawTimer();
    return;
  }
  stopTicking();
  timer.done = true;
  if (Date.now() - timer.endsAt < LATE_MS) {
    chime();
    buzz('alarm');
  }
  replay($('#sun'), 'flash');
  say('Five minutes, done. Keep going, or stop here. Both count.', { ttl: 12000 });
  changed();
}

/** Bring back a timer from before the app was closed. One that ended meanwhile shows as done, quietly. */
export function restoreTimer(): void {
  const saved = store.get<{ total?: unknown; left?: unknown; end?: unknown; run?: unknown; done?: unknown; task?: unknown } | null>('timer', null);
  if (state.sample || !saved || typeof saved.total !== 'number' || typeof saved.left !== 'number') return;
  if (!(saved.total > 0) || saved.total > 6 * 3600) return;
  if (typeof saved.task === 'string' && byId(saved.task)) state.focus = saved.task;
  timer.total = Math.round(saved.total);
  if (saved.run && typeof saved.end === 'number') {
    timer.endsAt = saved.end;
    timer.left = Math.min(timer.total, secondsLeft());
    if (timer.left > 0) run();
    else timer.done = true;
  } else {
    timer.left = Math.max(0, Math.min(timer.total, Math.round(saved.left)));
    timer.done = saved.done === true;
  }
}

/* ---------------- the alert and the Lock Screen ---------------- */

export const alertsOn = (): boolean => store.get<boolean>('alerts', true);

export function setAlerts(on: boolean): void {
  store.set('alerts', on);
}

/** Keep the phone's own alert and the Lock Screen timer in step with this one. */
export function tellPhone(): void {
  const t = focused();
  const step = t ? nextStep(t)?.t : undefined;
  if (timer.running && alertsOn())
    void notify.timerAt(
      timer.endsAt,
      step ? `Tick off “${step}” if it’s done. Keep going or stop: both count.` : 'Keep going or stop here. Both count.',
      t && step && !state.sample ? { task: t.id, step } : null,
    );
  else void notify.cancelTimer();

  if (!alertsOn() || !(touched() || timer.done)) {
    void hideLiveTimer();
    return;
  }
  void showLiveTimer({
    state: timer.running ? 'running' : timer.done ? 'done' : 'paused',
    endsAt: timer.endsAt,
    leftSec: timer.left,
    totalSec: timer.total,
    task: t?.title ?? 'Five minutes',
    step: step ?? '',
  });
}

/** The first time the timer starts, ask (once) whether Pip may alert when it ends. */
async function maybeAskAlerts(): Promise<void> {
  if (!notify.available || !alertsOn()) return;
  // 'quiet' (iPhone provisional) would deliver the alert silently, so ask for the real thing.
  const status = await notificationStatus();
  if (status !== 'prompt' && status !== 'quiet') return;
  if (await notify.ask()) tellPhone();
}

export function wireTimer(): void {
  $('#rays').innerHTML = Array.from({ length: 12 }, (_, i) => `<rect x="-4.5" y="-112" width="9" height="17" rx="4.5" transform="rotate(${i * 30})"/>`).join(
    '',
  );
  $('#tMain').addEventListener('click', pressTimer);
  $('.dial').addEventListener('click', pressTimer);
  $('#tPlus').addEventListener('click', addFive);
  $('#tReset').addEventListener('click', reset);
  redrawn.on(drawTimer);
  // The Lock Screen names the task, so it has to follow the focus.
  focusChanged.on(() => {
    if (touched()) changed();
  });
}
