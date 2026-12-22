import type { SignInProvider } from '@unstuck/shared';
import type { SavedBackup } from '../account';
import { ApiError } from '../api';
import { $, clicked } from '../dom';
import { SignInCanceled, signInProvider } from '../native';
import { account, api, syncer } from '../services';
import { plural } from '../text';
import { refreshBackupPanel } from './backupPanel';
import { ask, closeSheet } from './sheets';
import { toast } from './toast';

/** Optional sign-in, in Settings. */

let busy = false;

const providerName = (p: SignInProvider | undefined): string => (p === 'google' ? 'Google' : 'Apple');
export const keychainName = (p: SignInProvider | null | undefined): string => (p === 'google' ? 'your Google account' : 'your iCloud Keychain');

const APPLE_LOGO =
  '<svg viewBox="0 0 17 20" aria-hidden="true"><path fill="currentColor" d="M14.1 10.6c0-2.6 2.1-3.8 2.2-3.9-1.2-1.8-3.1-2-3.7-2-1.6-.2-3.1.9-3.9.9-.8 0-2-.9-3.4-.9C3.5 4.8 1.8 5.8.9 7.4c-1.9 3.2-.5 8 1.3 10.6.9 1.3 1.9 2.7 3.3 2.6 1.3-.1 1.8-.9 3.4-.9s2 .9 3.4.8c1.4 0 2.3-1.3 3.2-2.6 1-1.5 1.4-2.9 1.4-3-.1 0-2.8-1-2.8-4.3zM11.5 3c.7-.9 1.2-2 1.1-3.2-1 0-2.3.7-3 1.6-.7.8-1.2 2-1.1 3.1 1.1.1 2.3-.6 3-1.5z"/></svg>';
const GOOGLE_LOGO =
  '<svg viewBox="0 0 18 18" aria-hidden="true"><path fill="#4285F4" d="M17.6 9.2c0-.6-.1-1.2-.2-1.7H9v3.3h4.8a4.1 4.1 0 0 1-1.8 2.7v2.2h2.9c1.7-1.6 2.7-3.9 2.7-6.5z"/><path fill="#34A853" d="M9 18c2.4 0 4.5-.8 6-2.2l-2.9-2.2c-.8.5-1.8.9-3.1.9-2.3 0-4.3-1.6-5-3.7H1v2.3A9 9 0 0 0 9 18z"/><path fill="#FBBC05" d="M4 10.8a5.4 5.4 0 0 1 0-3.6V4.9H1a9 9 0 0 0 0 8.2l3-2.3z"/><path fill="#EA4335" d="M9 3.6c1.3 0 2.5.5 3.4 1.3l2.6-2.6A9 9 0 0 0 1 4.9l3 2.3c.7-2.1 2.7-3.6 5-3.6z"/></svg>';

const MESSAGE = '<p class="pmsg" id="acMsg" role="status"></p>';

function message(text: string): void {
  const el = $('#acMsg');
  el.textContent = text;
  el.classList.toggle('err', Boolean(text));
}

export function drawAccount(): void {
  const shown = api.enabled && account.available;
  $('#acSec').hidden = !shown;
  if (shown) $('#acBody').innerHTML = account.signedIn ? signedInView() : signInView();
}

function signInView(): string {
  const provider = signInProvider();
  const button =
    provider === 'google'
      ? `<button class="btn sso google" id="acIn">${GOOGLE_LOGO}<span>Sign in with Google</span></button>`
      : `<button class="btn sso apple" id="acIn">${APPLE_LOGO}<span>Sign in with Apple</span></button>`;
  return `<p class="sub">Sign in so a new phone can open your backup without typing the recovery code. Lilypip works the same without it.</p>
<div class="sheetbtns">${button}</div>
<p class="fine">We don’t keep your name or email. Your recovery code is saved in ${keychainName(provider)}, never on our server.</p>
${MESSAGE}`;
}

function signedInView(): string {
  const { provider } = account.state;
  const kept = syncer.on
    ? `Your recovery code is saved in ${keychainName(provider)}, so a new phone signed in the same way can open your backup.`
    : `When you turn on backup, its recovery code is saved in ${keychainName(provider)} too.`;
  return `<p class="bkst"><i class="dot ok" aria-hidden="true"></i><span>Signed in with ${providerName(provider)}.</span></p>
<p class="fine">${kept}</p>
<div class="sheetbtns"><button class="btn line" id="acOut">Sign out</button></div>
${MESSAGE}
<button class="linkbtn" id="acDel">Delete my account</button>`;
}

/** Empty when the person closed Apple's or Google's sheet themselves. */
function accountError(e: unknown): string {
  if (e instanceof SignInCanceled) return '';
  if (e instanceof ApiError) {
    if (e.code === 'signin_unavailable') return 'Sign-in isn’t available just now. Please try again later.';
    if (e.kind === 'offline' || e.kind === 'unavailable') return 'Couldn’t reach Lilypip’s server. Check your connection and try again.';
    if (e.code === 'unauthorized' || e.code === 'bad_request') return 'That sign-in didn’t go through. Please try again.';
  }
  return 'Something went wrong. Please try again.';
}

function signedInMessage(backup: SavedBackup): string {
  switch (backup.found) {
    case 'none':
      return 'Signed in.';
    case 'opened':
      return backup.tasks ? `Signed in. Restored ${plural(backup.tasks, 'task')} from your backup.` : 'Signed in. Your backup is on.';
    case 'gone':
      return 'Signed in. Your saved backup was deleted, so you can start a new one.';
    case 'unreachable':
      return 'Signed in. Your backup is safe, but out of reach right now. Tap “Find my backup” in a bit.';
  }
}

async function signIn(): Promise<void> {
  const backup = await account.signIn();
  drawAccount();
  refreshBackupPanel();
  toast(signedInMessage(backup));
  $('#acOut').focus();
}

async function signOut(): Promise<void> {
  await account.signOut();
  drawAccount();
  toast('Signed out. Your tasks stay on this phone.');
  $('#acIn').focus();
}

async function work(button: HTMLButtonElement, run: () => Promise<void>): Promise<void> {
  if (busy) return;
  busy = true;
  button.disabled = true;
  message('');
  try {
    await run();
  } catch (e) {
    button.disabled = false;
    message(accountError(e));
  } finally {
    busy = false;
  }
}

function askDeleteAccount(): void {
  const { provider } = account.state;
  ask(
    'Delete your account?',
    `<p class="sub">This deletes your Lilypip account and signs out every phone. The recovery code saved in ${keychainName(provider)} is removed too.</p>
<p class="fine">Your tasks and your backup stay. To delete those, use “Delete my data”.${provider === 'apple' ? ' Apple will ask you to confirm.' : ''}</p>`,
    [
      {
        label: 'Delete my account',
        kind: 'danger',
        busy: 'Deleting…',
        run: async () => {
          await account.deleteAccount();
          closeSheet();
          drawAccount();
          toast('Your account is deleted.');
        },
      },
      { label: 'Keep my account', kind: 'line', run: () => void closeSheet() },
    ],
    accountError,
  );
}

/** Ask the server whether this phone was signed out from another one. */
export async function checkAccount(): Promise<void> {
  if (!api.enabled || !account.signedIn) return;
  await account.refresh();
  if (!$('#setOv').hidden && !busy) drawAccount();
}

export function wireAccountPanel(): void {
  $('#acBody').addEventListener('click', (e) => {
    const button = clicked<HTMLButtonElement>(e, 'button[id]');
    if (button?.id === 'acIn') void work(button, signIn);
    else if (button?.id === 'acOut') void work(button, signOut);
    else if (button?.id === 'acDel') askDeleteAccount();
  });
}
