import { $, $$, clicked, esc } from '../dom';

/** The sheets that slide over the app, and the yes-or-no question sheet. */

interface OpenSheet {
  el: HTMLElement;
  /** What had focus before, so it can go back there. */
  opener: HTMLElement | null;
  onClose?: () => void;
}

/** Open sheets, top last. A sheet can open over another (Settings, then the paywall, then a question). */
const stack: OpenSheet[] = [];

export const anySheetOpen = (): boolean => stack.length > 0;

export function openSheet(el: HTMLElement, first: HTMLElement, onClose?: () => void): void {
  if (!el.hidden) {
    first.focus();
    return;
  }
  stack.push({ el, opener: document.activeElement as HTMLElement | null, onClose });
  el.style.zIndex = String(70 + stack.length);
  el.hidden = false;
  // Focus the first control without scrolling down to it, so a sheet always opens at its title.
  first.focus({ preventScroll: true });
  for (const scroller of [el, ...$$('.sheet', el)]) scroller.scrollTop = 0;
}

/** Close the top sheet and return focus to whatever opened it. False if none was open. */
export function closeSheet(): boolean {
  const top = stack.pop();
  if (!top) return false;
  top.el.hidden = true;
  top.onClose?.();
  top.opener?.focus();
  return true;
}

/** Close a sheet once its work is done, unless the person closed it themselves meanwhile. */
export function closeWhenDone(el: HTMLElement): void {
  if (stack.at(-1)?.el === el) closeSheet();
}

export function closeAllSheets(): void {
  while (closeSheet());
}

/** Keep the Tab key inside the top sheet. */
export function trapFocus(e: KeyboardEvent): void {
  const sheet = stack.at(-1)?.el;
  if (e.key !== 'Tab' || !sheet) return;
  const items = $$('a[href],button:not([disabled]),textarea:not([hidden]),input,select', sheet).filter((x) => x.offsetParent !== null);
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last) return;
  const active = document.activeElement;
  let to: HTMLElement | null = null;
  if (!sheet.contains(active)) to = first;
  else if (e.shiftKey && active === first) to = last;
  else if (!e.shiftKey && active === last) to = first;
  if (!to) return;
  e.preventDefault();
  to.focus();
}

/* ---------------- questions ---------------- */

export interface AskButton {
  label: string;
  kind: 'tom' | 'line' | 'danger';
  /** Shown on the button while it works. */
  busy?: string;
  run: () => void | Promise<void>;
}

let buttons: AskButton[] = [];
let explain: (e: unknown) => string = () => '';

/** Ask before doing something big. If a button's work fails, the sheet stays open with `explainError`'s line. */
export function ask(title: string, bodyHtml: string, choices: AskButton[], explainError: (e: unknown) => string): void {
  buttons = choices;
  explain = explainError;
  $('#askH').textContent = title;
  $('#askBody').innerHTML = bodyHtml;
  $('#askMsg').textContent = '';
  $('#askBtns').innerHTML = choices.map((b, i) => `<button class="btn ${b.kind} wide" data-ask="${i}">${esc(b.label)}</button>`).join('');
  // The last button is always the safe one.
  openSheet($('#askOv'), $(`[data-ask="${choices.length - 1}"]`));
}

export const closeQuestion = (): void => closeWhenDone($('#askOv'));

async function choose(el: HTMLButtonElement): Promise<void> {
  const button = buttons[Number(el.dataset.ask)];
  if (!button || el.disabled) return;
  const all = $$<HTMLButtonElement>('[data-ask]');
  all.forEach((b) => (b.disabled = true));
  if (button.busy) el.textContent = button.busy;
  try {
    await button.run();
  } catch (e) {
    el.textContent = button.label;
    $('#askMsg').textContent = explain(e);
  } finally {
    all.forEach((b) => (b.disabled = false));
  }
}

export function wireSheets(): void {
  for (const sheet of $$('.ovl'))
    sheet.addEventListener('click', (e) => {
      // A tap on the dark area around a sheet closes it. "Sit with Pip" fills the screen, so it has none.
      const outside = e.target === sheet && !sheet.classList.contains('sit');
      if (outside || clicked(e, '[data-close]')) closeSheet();
    });
  $('#askBtns').addEventListener('click', (e) => {
    const el = clicked<HTMLButtonElement>(e, '[data-ask]');
    if (el) void choose(el);
  });
}
