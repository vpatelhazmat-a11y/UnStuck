/**
 * A list of functions to call when something happens. It lets one part of the
 * app announce a change without knowing who cares about it.
 */
export interface Signal<Args extends unknown[]> {
  on(fn: (...args: Args) => void): void;
  emit(...args: Args): void;
}

export function signal<Args extends unknown[] = []>(): Signal<Args> {
  const listeners: Array<(...args: Args) => void> = [];
  return {
    on: (fn) => void listeners.push(fn),
    emit: (...args) => listeners.forEach((fn) => fn(...args)),
  };
}
