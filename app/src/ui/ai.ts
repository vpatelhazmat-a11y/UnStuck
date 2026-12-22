import { ApiError, type FailKind } from '../api';
import { $ } from '../dom';
import { signal } from '../events';
import { isPro } from '../pro';
import { aiAllowanceChanged, api } from '../services';
import { plural } from '../text';
import { roughPatch } from './asks';
import { openPaywall } from './paywall';
import { openSheet } from './sheets';
import { toast } from './toast';

/** Pip's AI, and what to say when it can't help. Every caller has something on the phone to fall back on. */

let paused = false;
/** The server switched AI off, or back on, for everyone. */
export const aiSwitched = signal();

export const aiAvailable = (): boolean => api.enabled && !paused;

export function pauseAi(on: boolean): void {
  if (paused === on) return;
  paused = on;
  aiSwitched.emit();
}

/** Ask the AI. If it can't help, say why and what happens `instead` (or nothing, if that's empty), and give back null. */
export async function tryAi<T>(call: () => Promise<T>, instead: string): Promise<T | null> {
  if (!aiAvailable()) return null;
  try {
    return await call();
  } catch (e) {
    explain(e, instead);
    return null;
  }
}

const REASON: Readonly<Record<FailKind, string>> = {
  quota: 'That’s today’s AI help used up (it refills over the day).',
  offline: 'You’re offline.',
  rate: 'Pip needs a short breather.',
  off: 'Pip’s AI isn’t switched on in this version.',
  unavailable: 'Pip’s AI is having a moment.',
  error: 'Pip’s AI is having a moment.',
};

function explain(e: unknown, instead: string): void {
  roughPatch();
  if (!instead) return;
  const kind = e instanceof ApiError ? e.kind : 'error';
  const text = `${REASON[kind]} ${instead}`;
  if (kind === 'quota' && !isPro()) toast(text, () => void openPaywall('Out of AI helps for today? Pro gives you 60 a day.'), 'Go Pro');
  else toast(text);
}

let careShown = false;

/**
 * The safety card, when someone may be in crisis. Once per session is enough,
 * unless the card is the `onlyAnswer` to what they just did.
 */
export function maybeCare(concern: boolean, onlyAnswer = false): void {
  if (!concern || (careShown && !onlyAnswer)) return;
  careShown = true;
  roughPatch();
  openSheet($('#careOv'), $('#careClose'));
}

/** A mouse or trackpad means a real keyboard is likely; phones never see the shortcut. */
const hasKeyboard = matchMedia('(hover: hover) and (pointer: fine)').matches;

/** The line under the notepad: how it works, and how many AI helps are left. */
function drawAiNote(): void {
  const parts = aiAvailable()
    ? ['One thought per line or comma.', hasKeyboard ? 'Ctrl+Enter works too.' : '', helpsLeft()]
    : ['Pip’s AI is offline, so sorting uses simple rules on your phone.'];
  $('#dumpNote').textContent = parts.filter(Boolean).join(' ');
}

function helpsLeft(): string {
  const { quota } = api;
  if (!quota?.limit) return '';
  if (quota.remaining <= 0) return 'Pip’s AI help is used up for now; it refills over the day.';
  return `${plural(quota.remaining, 'AI help')} left today.`;
}

export function wireAi(): void {
  drawAiNote();
  aiSwitched.on(drawAiNote);
  aiAllowanceChanged.on(drawAiNote);
}
