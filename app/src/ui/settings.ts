import { $, setLink, sleep, tidySeparators } from '../dom';
import { legalUrl, storeName, storePage } from '../links';
import { clearWidgets, hideLiveTimer, notificationStatus, scrollCheck, SignInCanceled, takeInbox } from '../native';
import { notify } from '../notify';
import { SLOTS } from '../nudge';
import { platform } from '../platform';
import { isPro } from '../pro';
import { nudges, saveNudges, scheduleNudges } from '../reminders';
import { account, api, syncer } from '../services';
import { state } from '../state';
import { eraseUserData } from '../storage';
import { answerTotals, totalsAnswer, totalsOpen } from '../totals';
import { checkAccount, drawAccount, keychainName, lostBackupNote } from './accountPanel';
import { resetBackupPanel } from './backupPanel';
import { ask, closeQuestion, openSheet } from './sheets';
import { alertsOn, setAlerts, stopTicking, tellPhone } from './timer';

/** The Settings sheet. Account and backup have files of their own. */

function openSettings(): void {
  resetBackupPanel();
  drawAccount();
  void checkAccount();
  drawAbout();
  drawNudgeSettings();
  void drawAlertSettings();
  void drawScrollCheck();
  $('#ctRow').hidden = !totalsOpen() || state.sample;
  $<HTMLInputElement>('#ctOn').checked = totalsAnswer() === true;
  openSheet($('#setOv'), $('#setClose'));
  void syncer.run();
}

function drawAbout(): void {
  setLink('#setPrivacy', legalUrl('privacy'));
  setLink('#setTerms', legalUrl('terms'));
  setLink('#setRate', storePage());
  $('#rateRow').hidden = !storePage();
  $('#setVer').textContent = `Version ${__APP_VERSION__}`;
  tidySeparators($('#setVer').parentElement);
}

/* ---------------- alerts and nudges ---------------- */

async function drawAlertSettings(): Promise<void> {
  $('#ntSec').hidden = !notify.available;
  if (!notify.available) return;
  const permission = await notify.permission();
  $<HTMLInputElement>('#ntTimer').checked = alertsOn() && permission !== 'denied';
  let note = '';
  let late = false;
  if (alertsOn() && permission === 'denied')
    note = `Notifications are off for Lilypip. Turn them on in your phone’s Settings › ${platform === 'ios' ? 'Notifications' : 'Apps'} › Lilypip.`;
  else if (alertsOn() && permission === 'granted' && !(await notify.exactAllowed())) {
    note = 'Your phone may deliver the alert a little late.';
    late = true;
  }
  $('#ntNote').textContent = note;
  $('#ntNote').hidden = !note;
  $('#ntExact').hidden = !late;
}

async function switchAlerts(on: boolean): Promise<void> {
  setAlerts(on);
  if (on && (await notify.permission()) === 'prompt') await notify.ask();
  tellPhone();
  await drawAlertSettings();
}

/** Android asks for this on a page of its own before an alarm may ring on the exact minute. */
async function allowExactAlarms(): Promise<void> {
  await notify.allowExact();
  tellPhone();
  await drawAlertSettings();
}

function drawNudgeSettings(): void {
  $('#ndSec').hidden = !notify.available;
  $<HTMLInputElement>('#ndOn').checked = nudges.on;
  const slot = $<HTMLSelectElement>('#ndSlot');
  slot.value = String(nudges.slot);
  slot.disabled = !nudges.on;
}

async function switchNudges(on: boolean): Promise<void> {
  nudges.on = on;
  // They've made up their mind here, so Pip doesn't need to ask.
  nudges.asked ||= Date.now();
  saveNudges();
  drawNudgeSettings();
  if (on && (await notificationStatus()) === 'prompt') await notify.ask();
  scheduleNudges();
}

function setNudgeTime(value: string): void {
  nudges.slot = value === 'learn' ? 'learn' : Math.max(0, Math.min(SLOTS.length - 1, Number(value)));
  saveNudges();
  scheduleNudges();
}

/** The scroll check: a switch on Android, a short how-to on iPhone, nothing in a browser. */
export async function drawScrollCheck(): Promise<void> {
  $('#scSec').hidden = platform === 'web';
  $('#scIphone').hidden = platform !== 'ios';
  $('#scAndroid').hidden = platform !== 'android';
  if (platform !== 'android') return;
  const { on, allowed } = await scrollCheck.status();
  $<HTMLInputElement>('#scOn').checked = on;
  $('#scAllow').hidden = !on || allowed;
  $('#scNote').textContent =
    on && !allowed
      ? 'One more step: find Lilypip in the list and allow usage access.'
      : 'Lilypip looks at whether a scrolling app, like Instagram, TikTok or YouTube, has been open. That stays on this phone and isn’t saved.';
}

async function switchScrollCheck(on: boolean): Promise<void> {
  await scrollCheck.set(on);
  if (on && (await notify.permission()) !== 'granted') await notify.ask();
  await drawScrollCheck();
}

/* ---------------- delete my data ---------------- */

async function askDelete(): Promise<void> {
  const list = [
    'Your tasks, steps and wins on this phone',
    syncer.on && 'Your backup, on every phone that uses it',
    account.signedIn && `Your Lilypip account, and the recovery code saved in ${keychainName(account.state.provider)}`,
    api.enabled && 'What Lilypip’s server keeps about this phone: how many AI helps it has used',
    'Your settings and any scheduled alerts',
  ].filter(Boolean);
  const lost = await lostBackupNote();
  const purchase = isPro()
    ? `<p class="fine">Your Pro purchase stays with this phone. Deleting data doesn’t cancel a subscription: do that in ${storeName()} settings.</p>`
    : '';
  ask(
    'Delete my data?',
    `<p class="sub">This can’t be undone. It deletes:</p><ul class="dellist">${list.map((x) => `<li>${x}</li>`).join('')}</ul>${lost}${purchase}`,
    [
      { label: 'Delete everything', kind: 'danger', busy: 'Deleting…', run: deleteEverything },
      { label: 'Keep my data', kind: 'line', run: closeQuestion },
    ],
    (e) =>
      e instanceof SignInCanceled
        ? ''
        : 'Couldn’t reach Lilypip’s server, so not everything is deleted yet. Your tasks are still here. Please try again when you’re online.',
  );
}

/** The server's copies go first, so nothing is left behind there once this phone has forgotten how to reach it. */
async function deleteEverything(): Promise<void> {
  // The account comes first because Apple asks the person to confirm, and they may still change their mind.
  if (account.signedIn) await account.deleteAccount();
  if (syncer.on) await syncer.disable(syncer.status.problem !== 'gone');
  // This phone's own record goes last: any call after it would sign the phone up again.
  if (api.enabled) await api.deleteMe();
  stopTicking();
  await notify.clearAll();
  await takeInbox();
  await scrollCheck.set(false);
  await hideLiveTimer();
  clearWidgets();
  // Widgets are updated in batches. Give the empty one time to arrive.
  await sleep(500);
  await eraseUserData();
  location.reload();
}

/** Call `fn` with a switch's new position. */
function onSwitch(sel: string, fn: (on: boolean) => void): void {
  const input = $<HTMLInputElement>(sel);
  input.addEventListener('change', () => fn(input.checked));
}

export function wireSettings(): void {
  $('#setBtn').addEventListener('click', openSettings);
  $('#delBtn').addEventListener('click', () => void askDelete());
  onSwitch('#ntTimer', (on) => void switchAlerts(on));
  onSwitch('#ndOn', (on) => void switchNudges(on));
  onSwitch('#scOn', (on) => void switchScrollCheck(on));
  onSwitch('#ctOn', answerTotals);
  $('#ndSlot').addEventListener('change', (e) => setNudgeTime((e.target as HTMLSelectElement).value));
  $('#scAllow').addEventListener('click', () => void scrollCheck.openAccess());
  $('#ntExact').addEventListener('click', () => void allowExactAlarms());
}
