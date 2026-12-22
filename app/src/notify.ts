import { LocalNotifications } from '@capacitor/local-notifications';
import { DAY } from './days';
import { inOrder } from './inOrder';
import { cancelNativeSnooze } from './native';
import { nudgeIds, SNOOZE_ID, tonight, type Plan } from './nudge';
import { isNative, platform } from './platform';

/**
 * Local notifications: the "five minutes are up" alert when the app is in the
 * background, Pip's daily nudge (planned on the phone by nudge.ts), and the
 * reminder two days before a free trial renews. Nothing here talks to a
 * server; the phone schedules everything itself.
 */

const TIMER_ID = 1001;
const TRIAL_ID = 2001;

export type Permission = 'granted' | 'denied' | 'prompt';

const KINDS: readonly Plan['kind'][] = ['step', 'due', 'pick', 'dump', 'recap'];

const timerJobs = inOrder();
const nudgeJobs = inOrder();

const clearNudges = (): Promise<void> => LocalNotifications.cancel({ notifications: nudgeIds().map((id) => ({ id })) }).catch(() => {});

let channelsMade = false;

async function channels(): Promise<void> {
  if (platform !== 'android' || channelsMade) return;
  channelsMade = true;
  await LocalNotifications.createChannel({
    id: 'timer',
    name: 'Timer',
    description: 'When your five minutes are up',
    importance: 4,
    vibration: true,
  }).catch(() => {});
  await LocalNotifications.createChannel({
    id: 'account',
    name: 'Subscription reminders',
    description: 'A heads-up before a free trial turns into a paid subscription',
    importance: 3,
  }).catch(() => {});
  await LocalNotifications.createChannel({
    id: 'nudge',
    name: 'Nudges from Pip',
    description: 'At most one gentle nudge a day, with your next step',
    importance: 3,
    // Private: the Lock Screen shows that Pip wrote, not what the task is.
    visibility: 0,
  }).catch(() => {});
}

let actionsMade = false;

/**
 * Buttons under notifications. `foreground: true` opens the app straight into
 * the action. `foreground: false` is done by the native side without opening
 * it (NotificationActions.swift, QuietActionReceiver.java), which leaves a note
 * for the app in the inbox. On Android that needs the small change to the
 * notifications plugin in patches/.
 */
async function actions(): Promise<void> {
  if (actionsMade) return;
  actionsMade = true;
  const later = { id: 'later', title: 'Not now', foreground: false };
  await LocalNotifications.registerActionTypes({
    types: [
      { id: 'nudge-step', actions: [{ id: 'start', title: 'Start 5 min', foreground: true }, { id: 'open', title: 'Open', foreground: true }, later] },
      {
        id: 'nudge-step-pro',
        actions: [{ id: 'start', title: 'Start 5 min', foreground: true }, { id: 'smaller', title: 'Make it smaller', foreground: true }, later],
      },
      { id: 'nudge-due', actions: [{ id: 'start', title: 'Start 5 min', foreground: true }, { id: 'tonight', title: 'Tonight', foreground: false }, later] },
      { id: 'nudge-recap', actions: [{ id: 'jar', title: 'Open the jar', foreground: true }, later] },
      {
        id: 'trial',
        actions: [
          { id: 'manage', title: 'Manage my plan', foreground: true },
          { id: 'later', title: 'Keep Pro', foreground: false },
        ],
      },
      { id: 'nudge-pick', actions: [{ id: 'pick', title: 'Pick for me', foreground: true }, later] },
      { id: 'nudge-dump', actions: [{ id: 'add', title: 'Open notepad', foreground: true }, later] },
      {
        id: 'timer-end',
        actions: [
          { id: 'done', title: 'Tick it off', foreground: false },
          { id: 'more', title: '5 more minutes', foreground: true },
        ],
      },
      { id: 'timer-more', actions: [{ id: 'more', title: '5 more minutes', foreground: true }] },
    ],
  }).catch(() => {});
}

/** Which set of buttons a nudge gets. "Tonight" only shows while tonight is still ahead. */
export function actionsFor(p: Pick<Plan, 'kind' | 'at'>, pro: boolean): string {
  const kind = p.kind === 'due' && tonight(p.at) === null ? 'step' : p.kind;
  return kind === 'step' && pro ? 'nudge-step-pro' : `nudge-${kind}`;
}

/** What a tap on a notification (or one of its buttons) asks for. */
export interface NotifyAction {
  /** What the notification is about: 'timer', 'pro', 'nudge'. */
  open: string;
  /** Which button: 'tap' for the notification itself. */
  action: string;
  /** Nudge id, for learning. */
  nid?: number;
  task?: string;
  kind?: Plan['kind'];
  /** The notification's own words, so a snoozed one can say them again. */
  title?: string;
  body?: string;
}

export const notify = {
  available: isNative,

  /** Channels and buttons, so notifications made by the native side (scroll check, Tonight) have them too. Shows nothing. */
  async prepare(): Promise<void> {
    if (!isNative) return;
    await channels();
    await actions();
  },

  async permission(): Promise<Permission> {
    if (!isNative) return 'denied';
    try {
      const { display } = await LocalNotifications.checkPermissions();
      return display === 'granted' ? 'granted' : display === 'denied' ? 'denied' : 'prompt';
    } catch {
      return 'denied';
    }
  },

  /** Shows the system prompt if it has not been answered yet. */
  async ask(): Promise<boolean> {
    if (!isNative) return false;
    try {
      const { display } = await LocalNotifications.requestPermissions();
      return display === 'granted';
    } catch {
      return false;
    }
  },

  /**
   * Android 12+ asks users to allow exact alarms separately. Without it the
   * alert can arrive a little late, so the timer never forces the settings
   * screen; the Settings sheet offers it instead.
   */
  async exactAllowed(): Promise<boolean> {
    if (platform !== 'android') return true;
    try {
      return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted';
    } catch {
      return true;
    }
  },

  async allowExact(): Promise<boolean> {
    if (platform !== 'android') return true;
    try {
      return (await LocalNotifications.changeExactNotificationSetting()).exact_alarm === 'granted';
    } catch {
      return false;
    }
  },

  /** Alert at `endsAt`. Silent while the app is open: Pip chimes in the app instead. */
  timerAt(endsAt: number, body: string, step: { task: string; step: string } | null): Promise<void> {
    return timerJobs(async () => {
      if (!isNative || endsAt <= Date.now()) return;
      if ((await this.permission()) !== 'granted') return;
      await channels();
      await actions();
      await LocalNotifications.cancel({ notifications: [{ id: TIMER_ID }] }).catch(() => {});
      await LocalNotifications.schedule({
        notifications: [
          {
            id: TIMER_ID,
            title: 'Five minutes, done',
            body,
            schedule: { at: new Date(endsAt), allowWhileIdle: true },
            channelId: 'timer',
            foreground: false,
            isExactNotification: await this.exactAllowed(),
            actionTypeId: step ? 'timer-end' : 'timer-more',
            // The person set this timer and is waiting for it, so it may break through a Focus.
            interruptionLevel: 'timeSensitive',
            extra: { open: 'timer', task: step?.task ?? '', step: step?.step ?? '' },
          },
        ],
      }).catch(() => {});
    });
  },

  cancelTimer(): Promise<void> {
    return timerJobs(async () => {
      if (!isNative) return;
      await LocalNotifications.cancel({ notifications: [{ id: TIMER_ID }] }).catch(() => {});
      await LocalNotifications.removeDeliveredNotificationsById({ ids: [TIMER_ID] }).catch(() => {});
    });
  },

  /**
   * Remind two days before a free trial renews. Pass null when there is no
   * trial (or it will not renew) to cancel any reminder.
   */
  async trialReminder(trial: { endsAt: number; price: string | null } | null): Promise<boolean> {
    if (!isNative) return false;
    await LocalNotifications.cancel({ notifications: [{ id: TRIAL_ID }] }).catch(() => {});
    if (!trial) return false;
    const at = trial.endsAt - 2 * DAY;
    if (at <= Date.now() + 60_000) return false;
    if ((await this.permission()) !== 'granted') return false;
    await channels();
    const day = new Date(trial.endsAt).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
    const store = platform === 'ios' ? 'Settings › your name › Subscriptions' : 'Google Play › Payments & subscriptions';
    await LocalNotifications.schedule({
      notifications: [
        {
          id: TRIAL_ID,
          title: 'Your Lilypip Pro trial ends in 2 days',
          body: `${trial.price ? `If you keep it, ${trial.price} is charged on ${day}.` : `It renews on ${day}.`} To cancel, go to ${store}.`,
          schedule: { at: new Date(at), allowWhileIdle: true },
          channelId: 'account',
          isExactNotification: false,
          actionTypeId: 'trial',
          extra: { open: 'pro' },
        },
      ],
    }).catch(() => {});
    return true;
  },

  /**
   * Schedule Pip's nudges, replacing any planned before. `pro` picks which
   * buttons step nudges get ("Make it smaller" is a Pro feature).
   */
  nudges(plans: readonly Plan[], pro: boolean): Promise<boolean> {
    return nudgeJobs(async () => {
      if (!isNative) return false;
      await clearNudges();
      if (!plans.length || (await this.permission()) !== 'granted') return false;
      await channels();
      await actions();
      await LocalNotifications.schedule({
        notifications: plans.map((p) => ({
          id: p.id,
          title: p.title,
          body: p.body,
          schedule: { at: new Date(p.at), allowWhileIdle: true },
          channelId: 'nudge',
          isExactNotification: false,
          actionTypeId: actionsFor(p, pro),
          extra: { open: 'nudge', nid: p.id, task: p.task ?? '', kind: p.kind },
        })),
      }).catch(() => {});
      return true;
    });
  },

  /** "Tonight" on a due nudge: the same words again this evening. False when it's evening already. */
  async snooze(s: { at: number; title: string; body: string; task?: string }): Promise<boolean> {
    if (!isNative || (await this.permission()) !== 'granted') return false;
    await channels();
    await actions();
    await LocalNotifications.schedule({
      notifications: [
        {
          id: SNOOZE_ID,
          title: s.title,
          body: s.body,
          schedule: { at: new Date(s.at), allowWhileIdle: true },
          channelId: 'nudge',
          isExactNotification: false,
          actionTypeId: 'nudge-step',
          extra: { open: 'nudge', task: s.task ?? '', kind: 'step' },
        },
      ],
    }).catch(() => {});
    return true;
  },

  async cancelSnooze(): Promise<void> {
    if (!isNative) return;
    await LocalNotifications.cancel({ notifications: [{ id: SNOOZE_ID }] }).catch(() => {});
    await cancelNativeSnooze();
  },

  async cancelNudges(): Promise<void> {
    if (!isNative) return;
    await nudgeJobs(clearNudges);
  },

  /** Tapping a notification or one of its buttons. */
  onAction(fn: (a: NotifyAction) => void): void {
    if (!isNative) return;
    void LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
      const x = (e.notification.extra ?? {}) as { open?: unknown; nid?: unknown; task?: unknown; kind?: unknown };
      if (typeof x.open !== 'string') return;
      fn({
        open: x.open,
        action: e.actionId || 'tap',
        nid: typeof x.nid === 'number' ? x.nid : undefined,
        task: typeof x.task === 'string' && x.task ? x.task : undefined,
        kind: KINDS.find((k) => k === x.kind),
        title: e.notification.title,
        body: e.notification.body,
      });
    });
  },

  async clearAll(): Promise<void> {
    if (!isNative) return;
    try {
      const { notifications } = await LocalNotifications.getPending();
      if (notifications.length) await LocalNotifications.cancel({ notifications: notifications.map((n) => ({ id: n.id })) });
      await LocalNotifications.removeAllDeliveredNotifications();
    } catch {
      /* nothing to clear */
    }
  },
};
