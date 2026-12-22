import type { SavedBackup } from '../account';
import { ApiError } from '../api';
import { whenLabel } from '../days';
import { $, clicked, esc } from '../dom';
import { signal } from '../events';
import { isPro, proChanged } from '../pro';
import { account, api, backupChanged, syncer } from '../services';
import { redrawn, state } from '../state';
import { SyncCodeError } from '../sync';
import { plural } from '../text';
import { openPaywall } from './paywall';
import { ask, closeQuestion } from './sheets';
import { toast } from './toast';

/** Backup and sync, in Settings. */

/** Backup was turned on or off here, or this phone opened another one, so its recovery code is not what it was. */
export const codeChanged = signal();

type View = 'main' | 'code' | 'join';
let view: View = 'main';
/** The recovery code, only while it's on screen. */
let code = '';
let busy = false;

/** What went wrong, in words that say what to do next. */
export function backupError(e: unknown): string {
  if (e instanceof SyncCodeError) return e.message;
  if (e instanceof ApiError) {
    if (e.code === 'not_found') return 'No backup matches this code. Check it and try again.';
    if (e.code === 'forbidden') return 'This code doesn’t open that backup.';
    if (e.code === 'pro_required') return 'Turning on backup needs Lilypip Pro.';
    if (e.code === 'sync_disabled') return 'Backup is paused for a little while. Please try again later.';
    if (e.kind === 'offline' || e.kind === 'unavailable') return 'Couldn’t reach Lilypip’s server. Check your connection and try again.';
  }
  return 'Something went wrong. Please try again.';
}

/* ---------------- drawing ---------------- */

const MESSAGE = '<p class="pmsg" id="bkMsg" role="status"></p>';

function message(text: string, isError = false): void {
  const el = $('#bkMsg');
  el.textContent = text;
  el.classList.toggle('err', isError);
}

function show(next: View): void {
  view = next;
  if (view !== 'code') code = '';
  drawBackup();
}

export function resetBackupPanel(): void {
  $('#bkSec').hidden = !api.enabled;
  if (api.enabled) show('main');
}

/** Draw the panel again, unless the person is in the middle of something with a code. */
export function refreshBackupPanel(): void {
  if (view === 'main' && !busy) drawBackup();
}

function drawBackup(): void {
  const box = $('#bkBody');
  if (view === 'code') box.innerHTML = codeView();
  else if (view === 'join') box.innerHTML = joinView();
  else box.innerHTML = syncer.on ? statusView() : offerView();
}

function offerView(): string {
  const findButton = account.signedIn ? '<button class="btn line" id="bkFind">Find my backup</button>' : '';
  return `<p class="sub">Keep your tasks safe if you lose your phone, and the same on all your phones. They’re encrypted on this phone first, so no one else can read them. Not even us.</p>
<div class="sheetbtns"><button class="btn tom" id="bkOn">Turn on backup</button>${findButton}<button class="btn line" id="bkJoin">I have a recovery code</button></div>
${MESSAGE}`;
}

function codeView(): string {
  // Lines may break between the groups of four, never inside one.
  const groups = code
    .split('-')
    .map((g, i, all) => `<span>${esc(g)}${i < all.length - 1 ? '-' : ''}</span>`)
    .join('<wbr>');
  return `<p class="sub">This is your <b>recovery code</b>. It’s the only way to open your backup on another phone, and no one at Lilypip can see it or reset it.</p>
<p class="code" id="bkCode">${groups}</p>
<div class="sheetbtns"><button class="btn line" id="bkCopy">Copy code</button><button class="btn tom" id="bkSaved">I’ve saved it</button></div>
<p class="fine">Keep it somewhere safe, like your password manager. Anyone with this code can read your backup.</p>
${MESSAGE}`;
}

const joinView = (): string => `<p class="sub">Type the recovery code from your other phone. Tasks from the backup are added to any already here.</p>
<label class="fld" for="bkIn">Recovery code</label>
<input class="codein" id="bkIn" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="48" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" aria-describedby="bkMsg">
${MESSAGE}
<div class="sheetbtns"><button class="btn tom" id="bkJoinGo">Restore</button><button class="btn line" id="bkBack">Back</button></div>`;

function statusView(): string {
  const { problem, rescued } = syncer.status;
  const { dot, text } = statusLine();
  const saved = rescued
    ? `<p class="fine">Pip noticed ${plural(rescued, 'task')} missing on this phone and brought ${rescued === 1 ? 'it' : 'them'} back from your backup.</p>`
    : '';
  const showCode = problem === 'gone' ? '' : '<button class="btn line" id="bkShow">Show recovery code</button>';
  return `<p class="bkst"><i class="dot ${dot}" aria-hidden="true"></i><span>${esc(text)}</span></p>
${saved}
<div class="sheetbtns">${nextButton()}${showCode}</div>
${MESSAGE}
<button class="linkbtn" id="bkOff">Turn off backup</button>`;
}

function nextButton(): string {
  const { problem, busy: running } = syncer.status;
  if (problem === 'pro') return '<button class="btn tom" id="bkPro">Go Pro</button>';
  if (problem === 'gone') return '<button class="btn tom" id="bkNew">Start a new backup</button>';
  return `<button class="btn line" id="bkNow"${running ? ' disabled' : ''}>Back up now</button>`;
}

function statusLine(): { dot: 'ok' | 'warn' | 'bad'; text: string } {
  const { busy: running, problem, lastOk } = syncer.status;
  if (running) return { dot: 'ok', text: 'Backing up…' };
  switch (problem) {
    case 'offline':
      return { dot: 'warn', text: 'Waiting for a connection. Your changes are safe on this phone.' };
    case 'pro':
      return { dot: 'warn', text: 'Paused: backing up new changes needs Pro. Your backup can still be restored.' };
    case 'gone':
      return { dot: 'bad', text: 'This backup was deleted from another phone. Your tasks are still here.' };
    case 'paused':
      return { dot: 'warn', text: 'Backup is paused for a little while. It picks up again on its own.' };
    case 'error':
      return { dot: 'warn', text: 'Couldn’t back up just now. Pip will try again.' };
    default:
      return { dot: 'ok', text: lastOk ? `Backed up ${ago(lastOk)}.` : 'Backup is on.' };
  }
}

function ago(t: number): string {
  const minutes = Math.round((Date.now() - t) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${plural(minutes, 'minute')} ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${plural(hours, 'hour')} ago` : whenLabel(t).toLowerCase();
}

/** The line at the top of the app that says where the tasks are kept. */
export function drawSaveStatus(): void {
  const { busy: running, problem, lastOk } = syncer.status;
  let text = 'Saved on this device';
  if (state.sample) text = 'Sample, not saved';
  else if (syncer.on && running) text = 'Backing up…';
  else if (syncer.on && problem) text = 'Saved on this device · backup waiting';
  else if (syncer.on && lastOk) text = 'Saved and backed up';
  $('#saveSt').textContent = text;
}

/* ---------------- buttons ---------------- */

/** Run something slow with the button showing it, and explain it if it fails. */
async function work(button: HTMLButtonElement, label: string, run: () => Promise<void>): Promise<void> {
  const before = button.textContent;
  busy = true;
  button.disabled = true;
  button.textContent = label;
  message('');
  try {
    await run();
  } catch (e) {
    button.disabled = false;
    button.textContent = before;
    message(backupError(e), true);
  } finally {
    busy = false;
  }
}

async function turnOn(): Promise<void> {
  // A backup deleted from another phone is let go first.
  if (syncer.on) await syncer.disable(false);
  // One saved by another phone comes before a new one, so the person doesn't end up with two.
  if (account.signedIn && (await openSaved()) === 'opened') return;
  code = await syncer.enable();
  codeChanged.emit();
  show('code');
  $('#bkSaved').focus();
}

/** Open the backup saved with the person's account, if there is one. */
async function openSaved(): Promise<SavedBackup['found']> {
  const backup = await account.openSaved();
  if (backup.found === 'unreachable') throw backup.error;
  if (backup.found === 'opened') joined(backup.tasks);
  return backup.found;
}

async function find(): Promise<void> {
  const found = await openSaved();
  if (found === 'opened') return;
  show('main');
  message(
    found === 'unknown'
      ? 'Couldn’t look for a saved backup just now. Please try again in a bit.'
      : 'No saved backup found. If you have a recovery code, you can use that.',
  );
}

async function join(typed: string): Promise<void> {
  joined(await syncer.join(typed));
}

function joined(added: number): void {
  codeChanged.emit();
  show('main');
  toast(added ? `Restored ${plural(added, 'task')} from your backup.` : 'Backup is on. Your tasks will stay in step.');
}

async function copyCode(): Promise<void> {
  try {
    await navigator.clipboard.writeText(code);
    message('Copied.');
  } catch {
    getSelection()?.selectAllChildren($('#bkCode'));
    message('Selected. Copy it from here.');
  }
}

const BUTTONS: Readonly<Record<string, (button: HTMLButtonElement) => void | Promise<void>>> = {
  bkOn: (b) => (isPro() ? work(b, 'Turning on…', turnOn) : openPaywall('Backup and sync are part of Lilypip Pro.')),
  bkNew: (b) => (isPro() ? work(b, 'Turning on…', turnOn) : openPaywall('Backup and sync are part of Lilypip Pro.')),
  bkPro: () => openPaywall('Backing up new changes is part of Lilypip Pro.'),
  bkFind: (b) => work(b, 'Looking…', find),
  bkJoin: () => {
    show('join');
    $('#bkIn').focus();
  },
  bkBack: () => {
    show('main');
    $('#bkJoin').focus();
  },
  bkJoinGo: (b) => work(b, 'Restoring…', () => join($<HTMLInputElement>('#bkIn').value)),
  bkCopy: copyCode,
  bkSaved: () => show('main'),
  bkShow: async () => {
    code = (await syncer.code()) ?? '';
    show('code');
    $('#bkSaved').focus();
  },
  bkNow: () => syncer.run(),
  bkOff: askTurnOff,
};

function askTurnOff(): void {
  const turnOff = async (deleteToo: boolean): Promise<void> => {
    const own = await syncer.code();
    await syncer.disable(deleteToo);
    if (deleteToo) await account.forgetCode(own);
    codeChanged.emit();
    closeQuestion();
    show('main');
    toast(deleteToo ? 'Backup deleted. Your tasks are still on this phone.' : 'Backup is off on this phone. Your backup is still there for your other phones.');
  };
  ask(
    'Turn off backup?',
    '<p class="sub">Your tasks stay on this phone either way.</p>',
    [
      { label: 'Turn off on this phone', kind: 'line', run: () => turnOff(false) },
      { label: 'Turn off and delete the backup', kind: 'danger', run: () => turnOff(true) },
      { label: 'Cancel', kind: 'line', run: closeQuestion },
    ],
    backupError,
  );
}

export function wireBackupPanel(): void {
  redrawn.on(drawSaveStatus);
  backupChanged.on(() => {
    drawSaveStatus();
    if (!$('#setOv').hidden) refreshBackupPanel();
  });
  proChanged.on(() => {
    if (isPro() && syncer.status.problem === 'pro') void syncer.run();
  });
  $('#bkBody').addEventListener('click', (e) => {
    const button = clicked<HTMLButtonElement>(e, 'button[id]');
    if (button && !busy) void BUTTONS[button.id]?.(button);
  });
  $('#bkBody').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || (e.target as Element).id !== 'bkIn') return;
    e.preventDefault();
    $('#bkJoinGo').click();
  });
}
