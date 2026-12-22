import { Account } from './account';
import { Api } from './api';
import { deviceCheck } from './devicecheck';
import { signal } from './events';
import { nativeSignIn, signInProvider, syncedSecret } from './native';
import { platform } from './platform';
import { isPro } from './pro';
import { createStore, type Store } from './purchases';
import { secrets } from './secrets';
import { replaceTasks, state } from './state';
import * as store from './storage';
import { Syncer } from './sync';

/** The parts of the app that talk to the outside world, set up once and shared by every screen. */

/** The number of AI helps left changed, or the server won't serve this phone. */
export const aiAllowanceChanged = signal();

export const api = new Api({
  // Empty when the build has no backend: the app then runs fully on the phone.
  baseUrl: (import.meta.env.VITE_API_URL ?? '').trim(),
  appVersion: __APP_VERSION__,
  platform,
  deviceCheck: deviceCheck(),
  onChange: () => aiAllowanceChanged.emit(),
});

export const shop: Store = createStore({
  iosKey: import.meta.env.VITE_RC_IOS_KEY ?? '',
  androidKey: import.meta.env.VITE_RC_ANDROID_KEY ?? '',
  fake: import.meta.env.VITE_FAKE_STORE === '1',
});

/** The backup started, finished, or ran into a problem. */
export const backupChanged = signal();

export const syncer = new Syncer({
  transport: api,
  secrets,
  loadState: () => store.get<unknown>('sync', null),
  saveState: (s) => (s ? store.set('sync', s) : store.remove('sync')),
  tasks: () => (state.sample ? [] : state.tasks),
  setTasks: replaceTasks,
  canWrite: isPro,
  now: Date.now,
  onStatus: () => backupChanged.emit(),
});

const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID ?? '').trim();
const provider = signInProvider();

export const account = new Account({
  // Google needs its client id; without one, sign-in simply isn't offered.
  provider: provider === 'google' && !GOOGLE_CLIENT_ID ? null : provider,
  api,
  nativeSignIn: (which, nonce) => nativeSignIn(which, nonce, GOOGLE_CLIENT_ID),
  synced: syncedSecret,
  backup: syncer,
  load: () => store.get('account', null),
  save: (a) => (a ? store.set('account', a, true) : store.remove('account')),
});
