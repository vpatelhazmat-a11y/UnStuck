import { signal } from './events';
import * as store from './storage';

/** Whether this phone has Pro, as the store (instant) or our server (what counts for AI limits) sees it. */
const seenBy = { store: false, server: false };

export const proChanged = signal();

export const isPro = (): boolean => seenBy.store || seenBy.server;

export function loadPro(): void {
  const saved = store.get<Partial<typeof seenBy> | null>('pro', null);
  seenBy.store = saved?.store === true;
  seenBy.server = saved?.server === true;
}

export function setPro(from: keyof typeof seenBy, on: boolean): void {
  const before = isPro();
  seenBy[from] = on;
  store.set('pro', { ...seenBy });
  if (before !== isPro()) proChanged.emit();
}
