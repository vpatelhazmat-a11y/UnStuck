import { registerPlugin } from '@capacitor/core';
import { LiveActivity } from 'capacitor-live-activity';
import { inOrder } from './inOrder';
import { isNative, platform } from './platform';

/**
 * The Lock Screen timer and Home Screen widgets.
 *
 * iPhone: the timer is a Live Activity (Lock Screen and Dynamic Island),
 * drawn by the UnstuckWidgets extension from the values sent here. Widgets
 * read a small JSON snapshot that this app writes into a shared App Group.
 *
 * Android: the timer is an ongoing notification with a live countdown, and
 * the widget reads the same JSON snapshot from the app's private storage.
 * Both are handled by the app's own small native plugin, UnstuckNative.
 */

interface BothPhones {
  setWidgetData(o: { json: string }): Promise<void>;
  takeInbox(): Promise<{ ops: unknown }>;
  addListener(name: 'inbox', fn: () => void): Promise<unknown>;
  getSyncedSecret(): Promise<{ value?: string | null }>;
  setSyncedSecret(o: { value: string }): Promise<void>;
  removeSyncedSecret(): Promise<void>;
  notificationStatus(): Promise<{ status: NotifyStatus }>;
  requestReview(): Promise<{ ok: boolean }>;
  shareImage(o: { data: string; text: string }): Promise<{ done: boolean }>;
}

interface IphoneOnly {
  quietNotifications(): Promise<{ ok: boolean }>;
  signInWithApple(o: { nonce: string }): Promise<{ idToken: string; authorizationCode?: string }>;
}

interface AndroidOnly {
  scrollStatus(): Promise<{ on: boolean; allowed: boolean }>;
  setScroll(o: { on: boolean }): Promise<void>;
  openUsageAccess(): Promise<void>;
  cancelSnooze(): Promise<void>;
  showTimer(o: { endsAt: number; title: string; text: string; paused: boolean; leftSec: number }): Promise<void>;
  hideTimer(): Promise<void>;
  signInWithGoogle(o: { nonce: string; clientId: string }): Promise<{ idToken: string }>;
}

type UnstuckNativePlugin = BothPhones & IphoneOnly & AndroidOnly;

/** 'quiet' is Apple's provisional permission: delivered to Notification Center only. */
export type NotifyStatus = 'full' | 'quiet' | 'denied' | 'prompt';

const Native = registerPlugin<UnstuckNativePlugin>('UnstuckNative');

/** iPhone: turn on quiet (provisional) notifications without a prompt. False elsewhere. */
export async function quietNotifications(): Promise<boolean> {
  if (platform !== 'ios') return false;
  return (await Native.quietNotifications().catch(() => ({ ok: false }))).ok;
}

export async function notificationStatus(): Promise<NotifyStatus> {
  if (!isNative) return 'denied';
  return (await Native.notificationStatus().catch(() => ({ status: 'prompt' as const }))).status;
}

/** Ask the store for its own rating box. It may choose not to show it. */
export async function requestReview(): Promise<boolean> {
  if (!isNative) return false;
  return (await Native.requestReview().catch(() => ({ ok: false }))).ok;
}

/** Hand a PNG (as a data URL) and a line of text to the phone's share sheet. In a browser, share or download it. */
export async function shareImage(dataUrl: string, text: string): Promise<'shared' | 'saved' | 'canceled' | 'failed'> {
  const data = dataUrl.slice(dataUrl.indexOf(',') + 1);
  try {
    if (isNative) return (await Native.shareImage({ data, text })).done ? 'shared' : 'canceled';
    const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
    const file = new File([bytes], 'lilypip-win.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], text });
      return 'shared';
    }
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = file.name;
    a.click();
    return 'saved';
  } catch (e) {
    return (e as Error | null)?.name === 'AbortError' ? 'canceled' : 'failed';
  }
}

/* ---------------- widget snapshot ---------------- */

export interface WidgetTask {
  id: string;
  title: string;
  /** The next unticked step, if any. */
  next: string | null;
  done: number;
  total: number;
  /** The few steps after `next`, so the widget can move on when a step is ticked on it. */
  rest: string[];
}

export interface WidgetTimer {
  state: 'running' | 'paused' | 'done';
  /** When it ends (running), ms since 1970. */
  endsAt: number;
  /** Seconds left (paused). */
  left: number;
  total: number;
}

export interface WidgetData {
  v: 1;
  updated: number;
  /** The task in focus (what the timer is on). */
  focus: WidgetTask | null;
  /** Up to three tasks from Now. */
  now: WidgetTask[];
  nowCount: number;
  timer: WidgetTimer | null;
}

let lastJson = '';
let pending: ReturnType<typeof setTimeout> | null = null;

/** Send a new snapshot to the widgets. Unchanged snapshots are skipped; bursts are merged. */
export function sendWidgets(data: Omit<WidgetData, 'v' | 'updated'>): void {
  if (!isNative) return;
  const json = JSON.stringify({ v: 1, ...data });
  if (json === lastJson) return;
  lastJson = json;
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    const full = JSON.stringify({ v: 1, updated: Date.now(), ...data });
    Native.setWidgetData({ json: full }).catch(() => {});
  }, 400);
}

export function clearWidgets(): void {
  sendWidgets({ focus: null, now: [], nowCount: 0, timer: null });
}

/* ---------------- things done outside the app ---------------- */

/** Notes left by widgets, Siri and notification buttons since the last look. Reading them empties the queue. */
export async function takeInbox(): Promise<unknown> {
  if (!isNative) return [];
  try {
    const { ops } = await Native.takeInbox();
    // A tick on a widget moved the widgets on without the app, so what was sent last no longer says what they show.
    if (Array.isArray(ops) && ops.length) lastJson = '';
    return ops;
  } catch {
    return [];
  }
}

/** Called when something lands in the queue while the app is running. */
export function onInbox(fn: () => void): void {
  if (isNative) void Native.addListener('inbox', fn).catch(() => {});
}

/** Android keeps a snooze set from a notification button itself; iPhone's is an ordinary notification. */
export async function cancelNativeSnooze(): Promise<void> {
  if (platform === 'android') await Native.cancelSnooze().catch(() => {});
}

/* ---------------- scroll check ---------------- */

/** Android's switch and whether usage access is allowed. iPhone uses a Shortcuts automation instead (ScrollCheck.swift). */
export const scrollCheck = {
  async status(): Promise<{ on: boolean; allowed: boolean }> {
    if (platform !== 'android') return { on: false, allowed: false };
    return Native.scrollStatus().catch(() => ({ on: false, allowed: false }));
  },
  async set(on: boolean): Promise<void> {
    if (platform === 'android') await Native.setScroll({ on }).catch(() => {});
  },
  async openAccess(): Promise<void> {
    if (platform === 'android') await Native.openUsageAccess().catch(() => {});
  },
};

/* ---------------- Lock Screen timer ---------------- */

const ACTIVITY = 'timer';
let activityOn = false;
const lockScreen = inOrder();

export interface LiveTimer {
  state: 'running' | 'paused' | 'done';
  endsAt: number;
  leftSec: number;
  totalSec: number;
  task: string;
  step: string;
}

function values(t: LiveTimer): Record<string, string> {
  return {
    state: t.state,
    endsAt: String(Math.round(t.endsAt)),
    startedAt: String(Math.round(t.endsAt - t.totalSec * 1000)),
    left: String(t.leftSec),
    total: String(t.totalSec),
    task: t.task,
    step: t.step,
  };
}

/** Show or update the Lock Screen timer. */
export function showLiveTimer(t: LiveTimer): Promise<void> {
  return lockScreen(async () => {
    if (!isNative) return;
    try {
      if (platform === 'android') {
        if (t.state === 'done') await Native.hideTimer();
        else
          await Native.showTimer({
            endsAt: t.endsAt,
            title: t.state === 'paused' ? 'Paused' : t.step || t.task || 'Five minutes',
            text: t.state !== 'paused' ? t.task : t.task ? `${t.task} · pick it back up when you can` : 'Pick it back up when you can.',
            paused: t.state === 'paused',
            leftSec: t.leftSec,
          });
        return;
      }
      const contentState = values(t);
      if (activityOn && (await LiveActivity.isRunning({ id: ACTIVITY })).value) {
        if (t.state === 'done')
          await LiveActivity.endActivity({ id: ACTIVITY, contentState, dismissalPolicy: 'after', dismissalDate: Math.round(Date.now() / 1000) + 15 * 60 });
        else await LiveActivity.updateActivity({ id: ACTIVITY, contentState });
        if (t.state === 'done') activityOn = false;
        return;
      }
      if (t.state === 'done') return;
      if (!(await LiveActivity.isAvailable()).value) return;
      await LiveActivity.startActivity({ id: ACTIVITY, attributes: { kind: 'timer' }, contentState });
      activityOn = true;
    } catch {
      /* Live Activities switched off by the user, or not supported: the in-app timer still works. */
    }
  });
}

/** Remove the Lock Screen timer right away (reset). */
export function hideLiveTimer(): Promise<void> {
  return lockScreen(async () => {
    if (!isNative) return;
    try {
      if (platform === 'android') await Native.hideTimer();
      else {
        const running = (await LiveActivity.isRunning({ id: ACTIVITY })).value;
        if (running) await LiveActivity.endActivity({ id: ACTIVITY, contentState: { state: 'done' }, dismissalPolicy: 'immediate' });
      }
    } catch {
      /* nothing showing */
    }
    activityOn = false;
  });
}

/** After a restart, pick up a Live Activity the previous run left behind. */
export function adoptLiveTimer(): Promise<boolean> {
  return lockScreen(async () => {
    if (platform !== 'ios') return false;
    try {
      activityOn = (await LiveActivity.isRunning({ id: ACTIVITY })).value;
    } catch {
      activityOn = false;
    }
    return activityOn;
  });
}

/* ---------------- optional sign-in and the synced backup key ---------------- */

/** Thrown when the person closes the Apple or Google sheet. Not an error worth showing. */
export class SignInCanceled extends Error {}

const canceled = (e: unknown): boolean => {
  const code = (e as { code?: unknown } | null)?.code;
  return code === 'canceled' || /cancel/i.test((e as Error | null)?.message ?? '');
};

/** Ask Apple (iPhone) or Google (Android) for an ID token carrying our nonce. */
export async function nativeSignIn(provider: 'apple' | 'google', nonce: string, clientId = ''): Promise<{ idToken: string; code?: string }> {
  try {
    const r: { idToken: string; authorizationCode?: string } =
      provider === 'apple' ? await Native.signInWithApple({ nonce }) : await Native.signInWithGoogle({ nonce, clientId });
    if (!r?.idToken) throw new Error('No token');
    return { idToken: r.idToken, ...(r.authorizationCode ? { code: r.authorizationCode } : {}) };
  } catch (e) {
    if (canceled(e)) throw new SignInCanceled();
    throw e;
  }
}

/**
 * The recovery code, kept in the person's iCloud Keychain (iPhone) or
 * Google account backup (Android), so a new phone signed in to the same
 * account can open the backup. Our server never sees it.
 */
export const syncedSecret = {
  /** Null when no code is saved. Throws when the phone can't tell. */
  async get(): Promise<string | null> {
    return isNative ? ((await Native.getSyncedSecret()).value ?? null) : null;
  },
  async set(value: string): Promise<void> {
    if (isNative) await Native.setSyncedSecret({ value });
  },
  async remove(): Promise<void> {
    if (isNative) await Native.removeSyncedSecret().catch(() => {});
  },
};

export const signInProvider = (): 'apple' | 'google' | null => (platform === 'ios' ? 'apple' : platform === 'android' ? 'google' : null);
