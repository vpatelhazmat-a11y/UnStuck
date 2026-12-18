import { LocalNotifications } from '@capacitor/local-notifications';
import { isNative, platform } from './platform';

/**
 * Local notifications: the "five minutes are up" alert when the app is in the
 * background, and the reminder two days before a free trial renews.
 * Nothing here talks to a server; the phone schedules everything itself.
 */

const TIMER_ID = 1001;
const TRIAL_ID = 2001;
const DAY = 864e5;

export type Permission = 'granted' | 'denied' | 'prompt';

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
}

export const notify = {
  available: isNative,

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
  async timerAt(endsAt: number, body: string): Promise<void> {
    if (!isNative || endsAt <= Date.now()) return;
    if ((await this.permission()) !== 'granted') return;
    await channels();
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
          extra: { open: 'timer' },
        },
      ],
    }).catch(() => {});
  },

  async cancelTimer(): Promise<void> {
    if (!isNative) return;
    await LocalNotifications.cancel({ notifications: [{ id: TIMER_ID }] }).catch(() => {});
    await LocalNotifications.removeDeliveredNotificationsById({ ids: [TIMER_ID] }).catch(() => {});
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
    const store = platform === 'ios' ? 'Settings › Apple ID › Subscriptions' : 'Google Play › Payments & subscriptions';
    await LocalNotifications.schedule({
      notifications: [
        {
          id: TRIAL_ID,
          title: 'Your Unstuck Pro trial ends in 2 days',
          body: `${trial.price ? `If you keep it, ${trial.price} is charged on ${day}.` : `It renews on ${day}.`} To cancel, go to ${store}.`,
          schedule: { at: new Date(at), allowWhileIdle: true },
          channelId: 'account',
          isExactNotification: false,
          extra: { open: 'pro' },
        },
      ],
    }).catch(() => {});
    return true;
  },

  /** Tapping a notification. */
  onOpen(fn: (what: string) => void): void {
    if (!isNative) return;
    void LocalNotifications.addListener('localNotificationActionPerformed', (e) => {
      const open = (e.notification.extra as { open?: unknown } | undefined)?.open;
      if (typeof open === 'string') fn(open);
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
