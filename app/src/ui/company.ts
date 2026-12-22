import { $ } from '../dom';
import { nextStep } from '../model';
import { buddyLine } from '../pipLines';
import { riverSound, squeak, unlockAudio } from '../sound';
import { focused, redrawn } from '../state';
import { tally } from '../totals';
import { crossNextStone } from './crossing';
import { say } from './river';
import { openSheet } from './sheets';
import { pressTimer, timeLeft, timerDrawn, timerLabel } from './timer';

/** Pip as a body double: her check-ins while you work, and the full-screen "Sit with Pip". */

/* ---------------- check-ins ---------------- */

const checkInsOn = $<HTMLInputElement>('#bdOn');
const checkInEvery = $<HTMLSelectElement>('#bdEvery');
let checkIns: ReturnType<typeof setInterval> | undefined;
let count = 0;

function checkIn(): void {
  count++;
  const t = focused();
  squeak();
  say(buddyLine(count, (t && nextStep(t)?.t) ?? null), { ttl: 15000 });
}

/** Pip checks in while the switch is on, and always while you sit together. */
function scheduleCheckIns(): void {
  clearInterval(checkIns);
  if (checkInsOn.checked || sitting()) checkIns = setInterval(checkIn, Number(checkInEvery.value) * 60_000);
}

function switchCheckIns(): void {
  unlockAudio();
  count = 0;
  const t = focused();
  let line = 'Okay, I’ll be quiet. Flip me back on anytime.';
  if (checkInsOn.checked)
    line = t
      ? `I’ll sit right here while you work on “${t.title}”. I’ll check in every ${checkInEvery.value} minutes.`
      : 'I’m here. Pick a task and I’ll keep you company.';
  say(line, { ttl: 7000 });
  scheduleCheckIns();
}

/* ---------------- sit with Pip ---------------- */

const sheet = $('#sitOv');
const sitting = (): boolean => !sheet.hidden;
let riverOn = false;
let screenLock: WakeLockSentinel | null = null;

function drawSit(): void {
  if (!sitting()) return;
  const t = focused();
  const step = t ? nextStep(t) : undefined;
  $('#sitTask').textContent = t ? t.title : 'Nothing picked, and that’s fine';
  $('#sitStep').textContent = step?.t ?? (t ? 'Just be here with it' : 'Just five minutes');
  $('#sitTime').textContent = timeLeft();
  $('#sitMain').textContent = timerLabel();
  $('#sitDone').hidden = !step;
}

function sit(): void {
  unlockAudio();
  tally('sit');
  $('#sitSay').textContent = 'I’ll sit right here while you work.';
  openSheet(sheet, $('#sitMain'), getUp);
  drawSit();
  scheduleCheckIns();
  void keepScreenOn();
}

function getUp(): void {
  playRiver(false);
  scheduleCheckIns();
  void screenLock?.release().catch(() => {});
  screenLock = null;
}

function playRiver(on: boolean): void {
  riverOn = riverSound(on);
  $('#sitSound').setAttribute('aria-pressed', String(riverOn));
}

async function keepScreenOn(): Promise<void> {
  try {
    if (!('wakeLock' in navigator)) return;
    const lock = await navigator.wakeLock.request('screen');
    // They may have got up before the phone answered.
    if (sitting()) screenLock = lock;
    else await lock.release();
  } catch {
    /* Low battery or not allowed. The screen dims as usual. */
  }
}

export function wireCompany(): void {
  checkInsOn.addEventListener('change', switchCheckIns);
  checkInEvery.addEventListener('change', scheduleCheckIns);
  redrawn.on(drawSit);
  timerDrawn.on(drawSit);
  $('#sitBtn').addEventListener('click', sit);
  $('#sitMain').addEventListener('click', pressTimer);
  $('#sitDone').addEventListener('click', () => void crossNextStone());
  $('#sitSound').addEventListener('click', () => playRiver(!riverOn));
  document.addEventListener('visibilitychange', () => {
    // The phone lets go of the screen when the app is hidden, so take it back on return.
    if (document.visibilityState === 'visible' && sitting()) void keepScreenOn();
  });
}
