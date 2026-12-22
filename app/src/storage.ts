import { Preferences } from '@capacitor/preferences';

/**
 * On-device storage. Capacitor Preferences keeps data in native storage on
 * iOS (UserDefaults) and Android (SharedPreferences), which the OS does not
 * clear the way it can clear a WebView's localStorage. On the web it falls
 * back to localStorage.
 *
 * Everything is loaded into memory once at start-up, so reads are instant
 * and synchronous. Writes update memory first, then save in the background,
 * with the latest value always winning.
 */

const KEYS = [
  'tasks',
  'used',
  'focus',
  'sound',
  'dark',
  'device',
  'token',
  'quota',
  'attestKey',
  'pro',
  'sync',
  'timer',
  'alerts',
  'account',
  'nudge',
  'moments',
  'counts',
  'look',
] as const;
export type Key = (typeof KEYS)[number];

const PREFIX = 'unstuck.v1.';
const cache = new Map<Key, unknown>();
const pending = new Map<Key, ReturnType<typeof setTimeout>>();
let saveError: ((e: unknown) => void) | null = null;

export async function initStorage(): Promise<void> {
  await Promise.all(
    KEYS.map(async (k) => {
      try {
        const { value } = await Preferences.get({ key: PREFIX + k });
        if (value !== null) cache.set(k, JSON.parse(value));
      } catch {
        /* A corrupt value is treated as missing; the app rebuilds it. */
      }
    }),
  );
}

export function get<T>(key: Key, fallback: T): T {
  return cache.has(key) ? (cache.get(key) as T) : fallback;
}

/** Save a value. `immediate` skips the short batching delay (use before the app may close). */
export function set(key: Key, value: unknown, immediate = false): void {
  cache.set(key, value);
  clearTimeout(pending.get(key));
  const write = (): void => {
    pending.delete(key);
    Preferences.set({ key: PREFIX + key, value: JSON.stringify(value) }).catch((e: unknown) => saveError?.(e));
  };
  if (immediate) write();
  else pending.set(key, setTimeout(write, 250));
}

export function remove(key: Key): void {
  cache.delete(key);
  clearTimeout(pending.get(key));
  pending.delete(key);
  Preferences.remove({ key: PREFIX + key }).catch((e: unknown) => saveError?.(e));
}

/** Write anything still waiting. Call when the app goes to the background. */
export function flush(): void {
  for (const [key, t] of [...pending]) {
    clearTimeout(t);
    pending.delete(key);
    Preferences.set({ key: PREFIX + key, value: JSON.stringify(cache.get(key)) }).catch((e: unknown) => saveError?.(e));
  }
}

/**
 * Forget everything except what keeps this phone's identity and purchase:
 * the device id, its sign-in token and key, and Pro. Used by "Delete my data".
 */
export async function eraseUserData(): Promise<void> {
  const keep = new Set<Key>(['device', 'token', 'attestKey', 'pro']);
  for (const [k, t] of [...pending]) {
    clearTimeout(t);
    pending.delete(k);
  }
  await Promise.all(
    KEYS.filter((k) => !keep.has(k)).map(async (k) => {
      cache.delete(k);
      await Preferences.remove({ key: PREFIX + k });
    }),
  );
}

export function onSaveError(fn: (e: unknown) => void): void {
  saveError = fn;
}
