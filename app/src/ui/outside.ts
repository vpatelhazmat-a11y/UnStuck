import { $, scrollToElement } from '../dom';
import { readInbox, tickFromOutside } from '../inbox';
import { nextStep, nextStepIndex, type Task } from '../model';
import { takeInbox } from '../native';
import type { NotifyAction } from '../notify';
import { noteOpened } from '../nudge';
import { offlineSort } from '../offline';
import { countCrossed } from '../progress';
import { noteSnoozed, nudges, saveNudges, snoozeTonight } from '../reminders';
import { byId, persist, redraw, state } from '../state';
import { tally } from '../totals';
import { publishWidgets } from '../widgets';
import { maybeCare } from './ai';
import { crossNextStone, finishTask } from './crossing';
import { addTasks, addToNotepad, goToNotepad } from './dump';
import { openJar } from './jar';
import { openPaywall } from './paywall';
import { openPick } from './pick';
import { openTask } from './piles';
import { makeSmaller } from './plan';
import { say } from './river';
import { closeAllSheets } from './sheets';
import { startTimer, tellPhone } from './timer';

/** Ways in from outside the app: links, notifications and their buttons, widgets, Siri and shared text. */

/** The timer starts a moment after the screen has settled, so the person sees it happen. */
const startSoon = (): void => void setTimeout(startTimer, 500);

/** Where a link leads: unstuck://task/<id>, timer, start, pick, add or pro. Anything else just opens the app. */
export function openLink(where: string, id = ''): void {
  closeAllSheets();
  switch (where) {
    case 'task':
      if (byId(id)) openTask(id);
      return;
    case 'timer':
    case 'start':
      scrollToElement($('#sun'), 'center');
      if (where === 'start') startSoon();
      return;
    case 'pick':
      return openPick();
    case 'add':
      return goToNotepad();
    case 'pro':
      return void openPaywall();
  }
}

/** A tap on a notification, or on one of its buttons. */
export function onNotification(a: NotifyAction): void {
  if (a.open === 'nudge') onNudge(a);
  else if (a.open === 'timer') {
    openLink('timer');
    if (a.action === 'done') void crossNextStone();
    if (a.action === 'more') startTimer();
  } else if (a.action !== 'later') openLink(a.open);
}

function onNudge(a: NotifyAction): void {
  if (a.nid) {
    noteOpened(nudges, a.nid);
    saveNudges();
  }
  if (a.action === 'later') return;
  tally('nudge_tap');
  if (a.action === 'tonight') {
    if (snoozeTonight(a)) say('Okay. I’ll bring it back at 7 tonight.', { ttl: 5000 });
    return;
  }
  // A tap on the nudge itself does what its first button would, except start the timer.
  const does = a.action === 'tap' ? a.kind : a.action;
  if (does === 'jar' || does === 'recap') {
    closeAllSheets();
    openJar(7);
    return;
  }
  if (does === 'pick') return openLink('pick');
  if (does === 'add' || does === 'dump') return openLink('add');
  const t = byId(a.task);
  if (!t || t.done) return closeAllSheets();
  openLink('task', t.id);
  if (does === 'start') startSoon();
  if (does === 'smaller' && nextStep(t)) makeSmaller(t, nextStepIndex(t));
}

/** Catch up with what was done outside the app: widget ticks, Siri, notification buttons, shared text. */
export async function readOutside(): Promise<void> {
  const notes = readInbox(await takeInbox(), Date.now());
  if (!notes.length) return;
  let ticked: Task | null = null;
  let stones = 0;
  let added = 0;
  let concern = false;
  const shared: string[] = [];
  let start = false;
  for (const note of notes) {
    switch (note.op) {
      case 'tick': {
        const t = state.sample ? null : tickFromOutside(state.tasks, note);
        if (!t) break;
        t.touched = Date.now();
        ticked = t;
        stones++;
        countCrossed(note.at);
        tally('outside');
        break;
      }
      case 'add': {
        const { items, left } = offlineSort(note.text);
        if (items.length) added += addTasks(items).length;
        if (left.length) {
          concern = true;
          addToNotepad(left.join('\n'));
        }
        break;
      }
      case 'draft':
        shared.push(note.text);
        break;
      case 'start':
        start = true;
        break;
      case 'tonight':
        noteSnoozed(note.task);
        noteOpened(nudges, note.nid);
        break;
      case 'later':
        noteOpened(nudges, note.nid);
        break;
    }
  }
  saveNudges();
  if (stones || added) {
    persist();
    redraw();
  } else publishWidgets(); // A widget may show a tick that didn't count here.
  // The Lock Screen timer names the next stone, which may have moved on.
  if (stones) tellPhone();
  if (ticked) sayTicked(ticked, stones);
  else if (added)
    say(added === 1 ? 'Your thought is in the piles. Move it where it fits.' : `Your ${added} thoughts are in the piles. Move any of them where they fit.`);
  if (shared.length) {
    addToNotepad(shared.join('\n'));
    openLink('add');
  }
  if (start) openLink('start');
  maybeCare(concern, true);
}

function sayTicked(t: Task, stones: number): void {
  const news = stones === 1 ? 'That stone is in.' : `Those ${stones} stones are in.`;
  const next = nextStep(t);
  if (next) say(`${news} Next: ${next.t}`, { ttl: 10000 });
  else say({ text: `${news} “${t.title}” is all crossed.`, act: ['Tick the task', () => finishTask(t)] }, { ttl: 10000 });
}
