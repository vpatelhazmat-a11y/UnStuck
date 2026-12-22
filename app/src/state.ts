import { signal } from './events';
import { pruneDone, reviveTasks, sampleTasks, type Task } from './model';
import * as store from './storage';

/**
 * The tasks, which one is in focus, and the ways to change them. Everything on
 * screen is drawn from here. The rest of the app listens to the signals below,
 * so this file doesn't need to know about any of it.
 */

export interface DrawOptions {
  /** The stone that was just crossed, to make it pop. */
  just?: number;
  /** New stones appear one after another. */
  pop?: boolean;
}

export const state: {
  tasks: Task[];
  /** The tasks on screen are examples for someone new. They are never saved, backed up or counted. */
  sample: boolean;
  focus: string | null;
} = { tasks: [], sample: false, focus: null };

/** Whatever shows tasks should draw itself again. */
export const redrawn = signal<[DrawOptions]>();
/** The person's tasks changed on this phone and were saved. */
export const tasksSaved = signal();
/** Another task, or none, is in focus. */
export const focusChanged = signal();

export const byId = (id: string | null | undefined): Task | null => state.tasks.find((t) => t.id === id) ?? null;
export const focused = (): Task | null => byId(state.focus);

export function redraw(opts: DrawOptions = {}): void {
  redrawn.emit(opts);
}

export function persist(): void {
  if (state.sample) return;
  store.set('tasks', state.tasks);
  store.set('used', true);
  tasksSaved.emit();
}

/** Save a task that was just changed, and show the change. */
export function save(t: Task, opts: DrawOptions = {}): void {
  t.touched = Date.now();
  persist();
  redraw(opts);
}

export function setFocus(id: string | null): void {
  if (state.focus === id) return;
  state.focus = id;
  if (!state.sample) store.set('focus', id);
  focusChanged.emit();
}

export function loadTasks(): void {
  state.tasks = pruneDone(reviveTasks(store.get<unknown>('tasks', [])));
  state.focus = store.get<string | null>('focus', null);
  if (!state.tasks.length && !store.get('used', false)) {
    state.tasks = sampleTasks();
    state.sample = true;
    state.focus = state.tasks[0]!.id;
  }
  if (!focused()) state.focus = null;
}

/** Clear the sample tasks away to make room for real ones. */
export function dropSample(): void {
  if (!state.sample) return;
  state.tasks = [];
  state.sample = false;
  state.focus = null;
  store.set('used', true);
}

/** Take in tasks merged from a backup. They don't count as an edit here, or phones would keep answering each other. */
export function replaceTasks(tasks: Task[]): void {
  if (state.sample) dropSample();
  state.tasks = tasks;
  if (state.focus && !focused()) setFocus(null);
  store.set('tasks', state.tasks);
  store.set('used', true);
  redraw();
}
