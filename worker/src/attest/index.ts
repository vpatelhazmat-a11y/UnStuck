import type { DeviceProof } from '@unstuck/shared';
import { intVar, isProduction, type Env } from '../env';
import { HttpError } from '../http';
import { AttestError, verifyAssertion, verifyAttestation, type AppleConfig } from './apple';
import { checkChallenge, clientDataFor } from './challenge';
import { verifyIntegrityToken, type GoogleConfig } from './google';

/**
 * Device checks: decides whether a sign-up or token refresh needs proof,
 * verifies the proof, and says what to remember about the device.
 */

export type Mode = 'required' | 'optional' | 'off';

/** Production always requires proof, whatever the variable says, so a config slip cannot open the door. */
export function attestationMode(env: Env): Mode {
  if (isProduction(env)) return 'required';
  return env.ATTESTATION_MODE === 'off' ? 'off' : env.ATTESTATION_MODE === 'optional' ? 'optional' : 'required';
}

/** What a device's UserVault remembers after a successful check. */
export interface Binding {
  platform: 'ios' | 'android';
  /** iOS only: App Attest key id and public key (SPKI, base64) for assertions. */
  keyId?: string;
  spki?: string;
  counter: number;
  /** Last successful check, epoch ms. */
  at: number;
}

export function appleConfig(env: Env): AppleConfig | null {
  if (!env.APPLE_TEAM_ID || !env.IOS_BUNDLE_ID) return null;
  return { teamId: env.APPLE_TEAM_ID, bundleId: env.IOS_BUNDLE_ID, allowDevelopment: env.APP_ATTEST_ALLOW_DEV === 'true' && !isProduction(env) };
}

export function googleConfig(env: Env): GoogleConfig | null {
  if (!env.ANDROID_PACKAGE || !env.GOOGLE_SERVICE_ACCOUNT_JSON) return null;
  return {
    packageName: env.ANDROID_PACKAGE,
    serviceAccountJson: env.GOOGLE_SERVICE_ACCOUNT_JSON,
    certDigests: (env.ANDROID_CERT_SHA256 || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  };
}

/** Replaceable in tests only. */
export const hooks = {
  fetch: undefined as typeof fetch | undefined,
  now: undefined as (() => number) | undefined,
  verifyAttestation,
  verifyAssertion,
};

const fail = (message: string): HttpError => new HttpError('attestation_required', message);

/**
 * Verify a proof for a device. Returns the binding to store.
 * Throws HttpError('attestation_required') with a plain reason when the proof is missing, stale or invalid.
 */
export async function verifyProof(opts: {
  env: Env;
  secret: string;
  platform: 'ios' | 'android' | 'web';
  purpose: 'register' | 'refresh';
  deviceId: string;
  proof: DeviceProof;
  binding: Binding | null;
  now: number;
}): Promise<Binding> {
  const { env, proof, platform, binding, now } = opts;
  if (!(await checkChallenge(proof.challenge, opts.secret, now))) throw fail('The device check expired. Please try again.');
  const clientData = clientDataFor(opts.purpose, opts.deviceId, proof.challenge);
  try {
    if (platform === 'ios') {
      const cfg = appleConfig(env);
      if (!cfg) throw fail('Device checks for iPhone are not set up on this server yet.');
      if (proof.kind === 'assertion') {
        if (!binding?.spki || binding.keyId !== proof.keyId) throw fail('This device needs a fresh check.');
        const r = await hooks.verifyAssertion({ assertion: proof.token, clientData, spki: binding.spki, previousCounter: binding.counter, config: cfg });
        return { ...binding, counter: r.counter, at: now };
      }
      const key = await hooks.verifyAttestation({ attestation: proof.token, keyId: proof.keyId, clientData, config: cfg, now });
      return { platform: 'ios', keyId: key.keyId, spki: key.spki, counter: 0, at: now };
    }
    if (platform === 'android') {
      const cfg = googleConfig(env);
      if (!cfg) throw fail('Device checks for Android are not set up on this server yet.');
      if (proof.kind !== 'attestation') throw fail('Android devices prove themselves with Play Integrity.');
      await verifyIntegrityToken({ token: proof.token, clientData, config: cfg, ...(hooks.fetch ? { fetch: hooks.fetch } : {}), now });
      return { platform: 'android', counter: 0, at: now };
    }
    throw fail('Device checks are only available in the iPhone and Android apps.');
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof AttestError) throw fail(`Device check failed: ${e.message}`);
    // Google or Apple could not be reached: a server problem, not the device's fault.
    throw new HttpError('internal', 'The device check service is unavailable. Please try again shortly.');
  }
}

/** Does this refresh need fresh proof? */
export function refreshNeedsProof(env: Env, platform: 'ios' | 'android' | 'web', binding: Binding | null, now: number): boolean {
  const mode = attestationMode(env);
  if (mode === 'off') return false;
  if (!binding) return mode === 'required';
  if (binding.platform === 'ios') return true; // assertions are cheap and have no quota
  const days = intVar(env.ANDROID_REATTEST_DAYS, 7, 1, 30);
  return now - binding.at > days * 86_400_000;
}
