import { mayAskReview, mayOffer } from '../moments';
import { notificationStatus, requestReview } from '../native';
import { notify } from '../notify';
import { shouldAsk } from '../nudge';
import { isPro } from '../pro';
import { moments, saveMoments } from '../progress';
import { nudges, saveNudges, scheduleNudges } from '../reminders';
import { shop } from '../services';
import { state } from '../state';
import { answerTotals, mayAskTotals } from '../totals';
import { openPaywall } from './paywall';
import { say } from './river';
import { anySheetOpen } from './sheets';
import { timer } from './timer';

/**
 * The few things Pip asks for: nudges, a place in everyone's totals, a look at
 * Pro, and the store's rating box. Each waits for a good moment, and the limits
 * on how often are in moments.ts, nudge.ts and counts.ts.
 */

let rough = false;

/** Something went wrong in this session, so it isn't the time to ask for anything. */
export function roughPatch(): void {
  rough = true;
}

const busyNow = (): boolean => state.sample || timer.running || anySheetOpen();

/** After a crossed stone: nudges come first, and the totals only once that's settled. */
export function askAfterStone(): void {
  if (state.sample) return;
  if (shouldAsk(nudges) && notify.available) setTimeout(() => void askToNudge(), 2600);
  else setTimeout(askForTotals, 6500);
}

/** After the first crossed stone, Pip offers to nudge. Asked once, never as a pop-up on launch. */
async function askToNudge(): Promise<void> {
  if (!shouldAsk(nudges)) return;
  const status = await notificationStatus();
  nudges.asked = Date.now();
  saveNudges();
  if (status === 'full' || status === 'denied') return;
  const yes = async (): Promise<void> => {
    const ok = await notify.ask();
    say(ok ? 'Deal. One gentle nudge a day. Change it in Settings.' : 'No nudges, then. Your list still works.', { ttl: 5000 });
    scheduleNudges();
  };
  say({ text: 'Want a nudge tomorrow with your next stone? One a day, never more.', act: ['Yes, nudge me', () => void yes()] }, { ttl: 15000 });
}

/** Asked once, as one of Pip's lines. No answer means no. */
function askForTotals(): void {
  if (busyNow() || !mayAskTotals(moments.life)) return;
  answerTotals(false);
  const yes = (): void => {
    answerTotals(true);
    say('Counted. You can change it in Settings.', { ttl: 5000 });
  };
  say({ text: 'Can I add your stones to everyone’s total? Just numbers, never what they say.', act: ['Count me in', yes] }, { ttl: 15000 });
}

/** A quiet mention of Pro after a good moment. Once a week at most, and never while the timer runs. */
export function offerPro(): void {
  if (isPro() || !shop.available || rough || busyNow() || !mayOffer(moments, Date.now())) return;
  moments.offerAt = Date.now();
  saveMoments();
  say({ text: 'Three stones today. If bigger days come, Pro has 60 AI helps a day.', act: ['See Pro', () => void openPaywall()] }, { ttl: 10000 });
}

/** After a finished task, let the store show its own rating box. The store decides if it appears. */
export async function maybeAskReview(): Promise<void> {
  if (rough || busyNow() || !mayAskReview(moments, Date.now())) return;
  if (!(await requestReview())) return;
  moments.reviewAt = Date.now();
  saveMoments();
}
