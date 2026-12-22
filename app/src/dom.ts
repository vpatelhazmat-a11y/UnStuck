/** Tiny DOM helpers. */

export function $<T extends Element = HTMLElement>(sel: string): T {
  const el = document.querySelector<T>(sel);
  if (!el) throw new Error(`Missing element ${sel}`);
  return el;
}

export function $$<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] {
  return [...root.querySelectorAll<T>(sel)];
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

/** Escape text before it goes into an HTML template. Every user or AI string passes through this. */
export function esc(s: string | number | null | undefined): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]!);
}

export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export const reducedMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** For one listener on a whole list: the matching element that was clicked, if any. */
export const clicked = <T extends HTMLElement = HTMLElement>(e: Event, sel: string): T | null => (e.target as Element).closest<T>(sel);

/** Scroll to an element, gliding unless the person prefers less motion. */
export function scrollToElement(el: Element, block: ScrollLogicalPosition = 'start'): void {
  el.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block });
}

export function scrollToTop(): void {
  window.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
}

/** Play a CSS animation that hangs on a class again from the start. */
export function replay(el: HTMLElement, cls: string): void {
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
}

const KEYS = ['data-i', 'data-id', 'data-a', 'data-act'];
const keyOf = (el: Element): string =>
  KEYS.filter((k) => el.hasAttribute(k))
    .map((k) => `[${k}="${CSS.escape(el.getAttribute(k)!)}"]`)
    .join('');

/**
 * Replace a list's HTML without losing the keyboard's place: if one of its
 * buttons had focus, the same button in the new list gets it back.
 */
export function replaceList(box: HTMLElement, html: string): void {
  const active = document.activeElement;
  const item = active && box.contains(active) ? active.closest('[data-i],[data-id]') : null;
  const spot = active && item ? `${keyOf(item)} ${keyOf(active)}` : '';
  box.innerHTML = html;
  if (spot) box.querySelector<HTMLElement>(spot)?.focus({ preventScroll: true });
}

/** True the first time in each session of the app, so a greeting isn't repeated on every reload. */
export function firstThisSession(name: string): boolean {
  const key = `unstuck.${name}`;
  try {
    if (sessionStorage.getItem(key)) return false;
    sessionStorage.setItem(key, '1');
  } catch {
    /* No session storage in private mode: treat every time as the first. */
  }
  return true;
}

/* ---------------- links in a row, with "·" between them ---------------- */

export function setLink(sel: string, url: string | undefined): void {
  const a = $<HTMLAnchorElement>(sel);
  const ok = Boolean(url?.startsWith('https://'));
  a.hidden = !ok;
  if (ok) a.href = url!;
  tidySeparators(a.parentElement);
}

/** Show a "·" only when there is something visible on both sides. */
export function tidySeparators(row: HTMLElement | null): void {
  let waiting: HTMLElement | null = null;
  let anythingBefore = false;
  for (const el of (row?.children ?? []) as Iterable<HTMLElement>) {
    if (el.tagName === 'SPAN' && el.getAttribute('aria-hidden') === 'true') {
      el.hidden = true;
      if (anythingBefore) waiting ??= el;
    } else if (!el.hidden && el.textContent?.trim()) {
      if (waiting) waiting.hidden = false;
      waiting = null;
      anythingBefore = true;
    }
  }
}
