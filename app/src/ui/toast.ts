import { $ } from '../dom';

/** Short messages at the bottom of the screen, and the banner at the top. */

let hideTimer: ReturnType<typeof setTimeout> | undefined;
let onButton: (() => void) | null = null;

/** A short message, optionally with one button (Undo, unless `label` says otherwise). */
export function toast(text: string, action?: () => void, label = 'Undo'): void {
  $('#toastTxt').textContent = text;
  onButton = action ?? null;
  const button = $('#toastUndo');
  button.hidden = !action;
  button.textContent = label;
  $('#toast').hidden = false;
  clearTimeout(hideTimer);
  // Longer messages stay longer, so there's time to read them.
  hideTimer = setTimeout(hideToast, Math.max(action ? 6000 : 4500, 2000 + text.length * 60));
}

function hideToast(): void {
  $('#toast').hidden = true;
  onButton = null;
}

/** The last banner someone closed. The same words don't come back until the app restarts. */
let closedBanner = '';

export function banner(text: string | null): void {
  const show = Boolean(text) && text !== closedBanner;
  $('#banner').hidden = !show;
  $('#bannerTxt').textContent = show ? text : '';
}

export function wireToast(): void {
  $('#toastUndo').addEventListener('click', () => {
    const run = onButton;
    hideToast();
    run?.();
  });
  $('#bannerX').addEventListener('click', () => {
    closedBanner = $('#bannerTxt').textContent ?? '';
    banner(null);
  });
}
