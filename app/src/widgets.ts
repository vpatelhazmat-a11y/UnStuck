import { stepsAfterNext } from './inbox';
import { nextStep, stonesDone, type Task } from './model';
import { clearWidgets, sendWidgets, type WidgetTask } from './native';
import { isOpen } from './routine';
import { focused, state } from './state';
import { timer, timerPaused } from './ui/timer';

/** What the Home Screen widgets show: the next step, the Now pile and the timer. */

function widgetTask(t: Task): WidgetTask {
  return {
    id: t.id,
    title: t.title,
    next: nextStep(t)?.t ?? null,
    done: stonesDone(t),
    total: t.steps.length,
    rest: stepsAfterNext(t),
  };
}

export function publishWidgets(): void {
  if (state.sample) {
    clearWidgets();
    return;
  }
  const now = state.tasks.filter((t) => isOpen(t) && t.bucket === 'now');
  const focus = focused();
  const paused = timerPaused();
  sendWidgets({
    focus: focus && !focus.done ? widgetTask(focus) : null,
    now: now.slice(0, 3).map(widgetTask),
    nowCount: now.length,
    timer: timer.running || paused ? { state: paused ? 'paused' : 'running', endsAt: timer.endsAt, left: timer.left, total: timer.total } : null,
  });
}
