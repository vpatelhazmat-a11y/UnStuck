import type { Task } from './model';
import { plural } from './text';

/** Tiny wins: what was crossed today or this week, for the jar and the weekly look back. */

export interface WinItem {
  kind: 'task' | 'steps';
  txt: string;
  id?: string;
  at: number;
}

export interface Wins {
  items: WinItem[];
  steps: number;
  starts: number;
  tasks: number;
}

/** What was crossed today, or over the last `days` days counting today. */
export function winsData(tasks: Task[], now: number = Date.now(), days = 1): Wins {
  const from = new Date(now);
  from.setHours(0, 0, 0, 0);
  from.setDate(from.getDate() - (days - 1));
  const to = new Date(now);
  to.setHours(24, 0, 0, 0);
  const inside = (t: number): boolean => t >= from.getTime() && t < to.getTime();
  const items: WinItem[] = [];
  let steps = 0;
  let starts = 0;
  for (const t of tasks) {
    if (t.done && t.doneAt && inside(t.doneAt)) items.push({ kind: 'task', txt: t.title, id: t.id, at: t.doneAt });
    const sd = t.steps.filter((s) => s.done && s.at && inside(s.at));
    steps += sd.length;
    if (sd.length && !t.done) items.push({ kind: 'steps', txt: `${plural(sd.length, 'stone')} on “${t.title}”`, at: Math.max(...sd.map((s) => s.at)) });
    starts += (t.starts ?? []).filter(inside).length;
  }
  items.sort((a, b) => a.at - b.at);
  return { items, steps, starts, tasks: items.filter((i) => i.kind === 'task').length };
}

/** How many stones were crossed from one moment up to another. */
export function stonesBetween(tasks: readonly Task[], from: number, to: number): number {
  return tasks.reduce((n, t) => n + t.steps.filter((s) => s.done && s.at >= from && s.at < to).length, 0);
}

export function winsText(w: Wins, days = 1): string {
  return [
    `My tiny wins ${days > 1 ? 'this week' : 'today'} (made with Lilypip):`,
    ...w.items.map((i) => `• ${i.kind === 'task' ? `Finished: ${i.txt}` : i.txt}`),
    w.starts ? `• Started the five-minute sun ${plural(w.starts, 'time')}` : '',
    w.items.length || w.starts ? '' : '• Showed up. That counts.',
  ]
    .filter(Boolean)
    .join('\n');
}
