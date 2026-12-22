import type { CountMetric } from '@unstuck/shared';
import { answer, bump, freshCounts, mayAskCounts, report, reviveCounts, settleReport, type Counts } from './counts';
import { api } from './services';
import { state } from './state';
import * as store from './storage';

/**
 * Anonymous daily totals: counting on this phone, and sending what's new.
 * Only after a yes, and only while the server has its switch on. The rules
 * are in counts.ts.
 */
let counts: Counts = freshCounts(Date.now());
let open = false;
let sending = false;

/** The server's switch. While it's off, nothing is asked, counted or sent. */
export const totalsOpen = (): boolean => open;
export const totalsAnswer = (): boolean | null => counts.yes;
export const mayAskTotals = (stones: number): boolean => open && mayAskCounts(counts, stones, Date.now());

export function loadTotals(): void {
  counts = reviveCounts(store.get<unknown>('counts', null), Date.now());
  // Saved even when new, so the first day the app was opened is remembered.
  store.set('counts', counts);
}

export function openTotals(on: boolean): void {
  const first = on && !open;
  open = on;
  if (first) tally('open');
  void sendTotals();
}

export function tally(what: CountMetric): void {
  if (open && !state.sample && bump(counts, what, Date.now())) store.set('counts', counts);
}

export function answerTotals(yes: boolean): void {
  answer(counts, yes);
  store.set('counts', counts);
}

export async function sendTotals(): Promise<void> {
  if (!open || sending || !api.enabled) return;
  const news = report(counts, Date.now());
  if (!news) return;
  sending = true;
  try {
    if (await api.counts(news)) settleReport(counts, news, Date.now());
    store.set('counts', counts);
  } catch {
    /* The tally waits for next time. */
  } finally {
    sending = false;
  }
}
