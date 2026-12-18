import { AppAttest } from '@capgo/capacitor-app-attest';
import { Capacitor } from '@capacitor/core';
import * as store from './storage';

/**
 * Proves to the server that requests come from the real Unstuck app on a real
 * device: Apple App Attest on iPhone, Google Play Integrity on Android.
 * In a browser it is simply unavailable and the app runs without it.
 */

export interface DeviceProofParts {
  keyId: string;
  token: string;
}

export interface DeviceCheck {
  readonly platform: 'ios' | 'android' | 'web';
  available(): Promise<boolean>;
  /** Full check, bound to `clientData`. iOS makes a new key each time. */
  attest(clientData: string): Promise<DeviceProofParts>;
  /** Lighter check with the key from the last successful attest (iOS only). Null when there is none. */
  assert(clientData: string): Promise<DeviceProofParts | null>;
  /** Remember the key the server accepted. */
  keep(keyId: string): void;
  forget(): void;
}

class NativeDeviceCheck implements DeviceCheck {
  private supported: Promise<boolean> | null = null;
  constructor(readonly platform: 'ios' | 'android') {}

  available(): Promise<boolean> {
    this.supported ??= AppAttest.isSupported()
      .then((r) => r.isSupported)
      .catch(() => false);
    return this.supported;
  }

  async attest(clientData: string): Promise<DeviceProofParts> {
    const { keyId } = await AppAttest.prepare();
    const r = await AppAttest.createAttestation({ keyId, challenge: clientData });
    return { keyId: r.keyId, token: r.token };
  }

  async assert(clientData: string): Promise<DeviceProofParts | null> {
    if (this.platform !== 'ios') return null;
    const keyId = store.get<string | null>('attestKey', null);
    if (!keyId) return null;
    const r = await AppAttest.createAssertion({ keyId, payload: clientData });
    return { keyId: r.keyId, token: r.token };
  }

  keep(keyId: string): void {
    if (this.platform === 'ios') store.set('attestKey', keyId, true);
  }

  forget(): void {
    store.remove('attestKey');
  }
}

const unavailable: DeviceCheck = {
  platform: 'web',
  available: async () => false,
  attest: async () => {
    throw new Error('Device checks are not available here.');
  },
  assert: async () => null,
  keep: () => {},
  forget: () => {},
};

export function deviceCheck(): DeviceCheck {
  const p = Capacitor.getPlatform();
  return Capacitor.isNativePlatform() && (p === 'ios' || p === 'android') && Capacitor.isPluginAvailable('AppAttest') ? new NativeDeviceCheck(p) : unavailable;
}
