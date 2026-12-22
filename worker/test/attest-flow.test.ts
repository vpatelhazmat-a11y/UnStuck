import { clientDataFor } from '@unstuck/shared';
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { hooks as attestHooks } from '../src/attest';
import { checkChallenge, issueChallenge } from '../src/attest/challenge';
import { AttestError } from '../src/attest/error';
import { checkVerdict, requestHashFor, resetGoogleTokenCache, verifyIntegrityToken } from '../src/attest/google';
import { call, newDeviceId } from './helpers';

/* ---------------- a fake Google: real RSA service-account key, scripted verdicts ---------------- */

let serviceAccountJson = '';
let verdictFor: (requestHash: string) => unknown = () => ({});
const googleCalls: string[] = [];

beforeAll(async () => {
  const kp = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as ArrayBuffer);
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pkcs8))}\n-----END PRIVATE KEY-----\n`;
  serviceAccountJson = JSON.stringify({ client_email: 'unstuck@test.iam.gserviceaccount.com', private_key: pem });
});

const fakeGoogle = (async (url: string, init: RequestInit) => {
  googleCalls.push(new URL(url).hostname);
  if (url.startsWith('https://oauth2.googleapis.com/token')) {
    const body = new URLSearchParams(String(init.body));
    const [h, c, sig] = (body.get('assertion') ?? '').split('.');
    expect(h && c && sig).toBeTruthy();
    expect(JSON.parse(atob(c!.replace(/-/g, '+').replace(/_/g, '/')))).toMatchObject({ scope: 'https://www.googleapis.com/auth/playintegrity' });
    return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }));
  }
  expect(new Headers(init.headers).get('authorization')).toBe('Bearer ya29.test');
  const token = JSON.parse(String(init.body)).integrity_token as string;
  if (token === 'rejected') return new Response('{}', { status: 400 });
  return new Response(JSON.stringify({ tokenPayloadExternal: verdictFor(token) }));
}) as unknown as typeof fetch;

const goodVerdict = (requestHash: string, now = Date.now()) => ({
  requestDetails: { requestPackageName: 'app.unstuck.tasks', requestHash, timestampMillis: String(now) },
  appIntegrity: { appRecognitionVerdict: 'PLAY_RECOGNIZED', packageName: 'app.unstuck.tasks', certificateSha256Digest: ['abc'] },
  deviceIntegrity: { deviceRecognitionVerdict: ['MEETS_DEVICE_INTEGRITY'] },
});

const prodEnv = () => ({
  ENVIRONMENT: 'production',
  AI_PROVIDER: 'mock-not-used',
  ANDROID_PACKAGE: 'app.unstuck.tasks',
  GOOGLE_SERVICE_ACCOUNT_JSON: serviceAccountJson,
  APPLE_TEAM_ID: 'TEAM123456',
  IOS_BUNDLE_ID: 'app.unstuck.tasks',
});

afterEach(() => {
  attestHooks.fetch = undefined;
  verdictFor = () => ({});
  googleCalls.length = 0;
  resetGoogleTokenCache();
});

describe('challenges', () => {
  it('are signed, expire after five minutes and cannot be forged', async () => {
    const s = 'x'.repeat(40);
    const { challenge } = await issueChallenge(s, 1_000_000_000_000);
    expect(await checkChallenge(challenge, s, 1_000_000_000_000 + 60_000)).toBe(true);
    expect(await checkChallenge(challenge, s, 1_000_000_000_000 + 6 * 60_000)).toBe(false);
    expect(await checkChallenge(challenge, 'y'.repeat(40), 1_000_000_000_000)).toBe(false);
    expect(
      await checkChallenge(
        challenge.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')),
        s,
        1_000_000_000_000,
      ),
    ).toBe(false);
    expect(await checkChallenge('c1.nope', s, 1_000_000_000_000)).toBe(false);
  });
  it('are served by the API', async () => {
    const r = await call('GET', '/v1/device/challenge');
    expect(r.status).toBe(200);
    expect(r.body.challenge).toMatch(/^c1\./);
    expect(await checkChallenge(r.body.challenge, env.TOKEN_SECRET!, Date.now())).toBe(true);
  });
});

describe('Play Integrity verdicts', () => {
  const cfg = { packageName: 'app.unstuck.tasks', serviceAccountJson: '', certDigests: [] as string[] };
  it('accepts a good verdict and rejects each kind of bad one', async () => {
    const cd = 'unstuck|register|dev|c1';
    const h = await requestHashFor(cd);
    const now = Date.now();
    await expect(checkVerdict(goodVerdict(h, now), cd, cfg, now)).resolves.toMatchObject({ appVerdict: 'PLAY_RECOGNIZED' });
    const bad = async (mut: (v: any) => void) => {
      const v = goodVerdict(h, now) as any;
      mut(v);
      await expect(checkVerdict(v, cd, cfg, now)).rejects.toBeInstanceOf(AttestError);
    };
    await bad((v) => (v.requestDetails.requestPackageName = 'com.evil'));
    await bad((v) => (v.requestDetails.requestHash = 'other'));
    await bad((v) => (v.requestDetails.timestampMillis = String(now - 3_600_000)));
    await bad((v) => (v.appIntegrity.appRecognitionVerdict = 'UNRECOGNIZED_VERSION'));
    await bad((v) => (v.deviceIntegrity.deviceRecognitionVerdict = ['MEETS_BASIC_INTEGRITY']));
    await bad((v) => (v.deviceIntegrity = {}));
    await expect(checkVerdict(goodVerdict(h, now), cd, { ...cfg, certDigests: ['zzz'] }, now)).rejects.toThrow(/certificate/);
  });

  it('signs in to Google with the service account and decodes the token', async () => {
    const cd = 'unstuck|register|dev|c2';
    verdictFor = () => goodVerdict('ignored');
    // Wrong hash on purpose: proves the decoded payload is checked, not just Google's 200.
    await expect(verifyIntegrityToken({ token: 't', clientData: cd, config: { ...cfg, serviceAccountJson }, fetch: fakeGoogle })).rejects.toThrow(/challenge/);
    const h = await requestHashFor(cd);
    verdictFor = () => goodVerdict(h);
    await expect(verifyIntegrityToken({ token: 't', clientData: cd, config: { ...cfg, serviceAccountJson }, fetch: fakeGoogle })).resolves.toBeTruthy();
    expect(googleCalls.filter((host) => host === 'oauth2.googleapis.com')).toHaveLength(1); // access token reused
    await expect(verifyIntegrityToken({ token: 'rejected', clientData: cd, config: { ...cfg, serviceAccountJson }, fetch: fakeGoogle })).rejects.toBeInstanceOf(
      AttestError,
    );
  });
});

/* ---------------- the whole sign-up and refresh flow ---------------- */

async function androidProof(deviceId: string, purpose: 'register' | 'refresh') {
  const { challenge } = (await call('GET', '/v1/device/challenge')).body;
  const h = await requestHashFor(clientDataFor(purpose, deviceId, challenge));
  return { kind: 'attestation', keyId: 'play', token: `tok-${h}`, challenge };
}

describe('production sign-up with device checks', () => {
  it('Android: a genuine device signs up; without proof it is refused', async () => {
    attestHooks.fetch = fakeGoogle;
    verdictFor = (token) => goodVerdict(token.slice(4));
    const deviceId = newDeviceId();
    const none = await call('POST', '/v1/device/register', { body: { deviceId, platform: 'android' }, env: prodEnv() });
    expect(none.body.error.code).toBe('attestation_required');
    const ok = await call('POST', '/v1/device/register', {
      body: { deviceId, platform: 'android', proof: await androidProof(deviceId, 'register') },
      env: prodEnv(),
    });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    const health = await call('GET', '/v1/health', { env: prodEnv() });
    expect(health.body.ready).toMatchObject({ devices: 'required', iosChecks: true, androidChecks: true });
  });

  it('Android: a Google outage is a retryable error, not a lockout', async () => {
    const deviceId = newDeviceId();
    attestHooks.fetch = (async (url: string, init: RequestInit) =>
      url.includes('playintegrity') ? new Response('busy', { status: 503 }) : fakeGoogle(url, init)) as unknown as typeof fetch;
    const down = await call('POST', '/v1/device/register', {
      body: { deviceId, platform: 'android', proof: await androidProof(deviceId, 'register') },
      env: prodEnv(),
    });
    expect(down.status).toBeGreaterThanOrEqual(500);
    expect(down.body.error.message).toMatch(/try again/i);
    attestHooks.fetch = fakeGoogle;
    verdictFor = (token) => goodVerdict(token.slice(4));
    const back = await call('POST', '/v1/device/register', {
      body: { deviceId, platform: 'android', proof: await androidProof(deviceId, 'register') },
      env: prodEnv(),
    });
    expect(back.status).toBe(200);
  });

  it('Android: a proof made for one device cannot sign up another', async () => {
    attestHooks.fetch = fakeGoogle;
    verdictFor = (token) => goodVerdict(token.slice(4));
    const a = newDeviceId();
    const proof = await androidProof(a, 'register');
    const r = await call('POST', '/v1/device/register', { body: { deviceId: newDeviceId(), platform: 'android', proof }, env: prodEnv() });
    expect(r.body.error.code).toBe('attestation_required');
  });

  it('Android: refresh needs a new proof only after 7 days', async () => {
    attestHooks.fetch = fakeGoogle;
    verdictFor = (token) => goodVerdict(token.slice(4));
    const deviceId = newDeviceId();
    const reg = await call('POST', '/v1/device/register', {
      body: { deviceId, platform: 'android', proof: await androidProof(deviceId, 'register') },
      env: prodEnv(),
    });
    const r1 = await call('POST', '/v1/device/refresh', { token: reg.body.token, env: prodEnv() });
    expect(r1.status).toBe(200);
    await env.VAULT.getByName(deviceId).saveBinding({ platform: 'android', counter: 0, at: Date.now() - 8 * 86_400_000 });
    const r2 = await call('POST', '/v1/device/refresh', { token: reg.body.token, env: prodEnv() });
    expect(r2.body.error.code).toBe('attestation_required');
    const r3 = await call('POST', '/v1/device/refresh', { token: reg.body.token, body: { proof: await androidProof(deviceId, 'refresh') }, env: prodEnv() });
    expect(r3.status).toBe(200);
  });

  it('iOS: attestation binds the key; each refresh needs an assertion with a rising counter', async () => {
    const realAttest = attestHooks.verifyAttestation;
    const realAssert = attestHooks.verifyAssertion;
    attestHooks.verifyAttestation = async (o) => {
      expect(o.clientData).toMatch(/^unstuck\|register\|/);
      return { keyId: o.keyId, spki: 'SPKI', environment: 'production' };
    };
    attestHooks.verifyAssertion = async (o) => {
      expect(o.spki).toBe('SPKI');
      const counter = Number(o.assertion);
      if (counter <= o.previousCounter) throw new AttestError('Assertion counter did not increase (possible replay).');
      return { counter };
    };
    try {
      const deviceId = newDeviceId();
      const ch = async () => (await call('GET', '/v1/device/challenge')).body.challenge as string;
      const reg = await call('POST', '/v1/device/register', {
        body: { deviceId, platform: 'ios', proof: { kind: 'attestation', keyId: 'KEY1', token: 'att', challenge: await ch() } },
        env: prodEnv(),
      });
      expect(reg.status).toBe(200);
      const tok = reg.body.token;
      expect((await call('POST', '/v1/device/refresh', { token: tok, env: prodEnv() })).body.error.code).toBe('attestation_required');
      const assertion = async (n: number, keyId = 'KEY1') =>
        call('POST', '/v1/device/refresh', {
          token: tok,
          body: { proof: { kind: 'assertion', keyId, token: String(n), challenge: await ch() } },
          env: prodEnv(),
        });
      expect((await assertion(1)).status).toBe(200);
      expect((await assertion(1)).body.error.code).toBe('attestation_required'); // replay
      expect((await assertion(2, 'OTHER')).body.error.code).toBe('attestation_required'); // wrong key
      expect((await assertion(5)).status).toBe(200);
    } finally {
      attestHooks.verifyAttestation = realAttest;
      attestHooks.verifyAssertion = realAssert;
    }
  });

  it('refuses checks that are not configured, and web devices, in production', async () => {
    const deviceId = newDeviceId();
    const proof = { kind: 'attestation', keyId: 'k', token: 't', challenge: (await call('GET', '/v1/device/challenge')).body.challenge };
    const noApple = await call('POST', '/v1/device/register', { body: { deviceId, platform: 'ios', proof }, env: { ...prodEnv(), APPLE_TEAM_ID: '' } });
    expect(noApple.body.error.message).toMatch(/not set up/);
    const web = await call('POST', '/v1/device/register', { body: { deviceId, platform: 'web', proof }, env: prodEnv() });
    expect(web.body.error.code).toBe('attestation_required');
  });

  it('staging in optional mode lets testers in but still checks any proof sent', async () => {
    const deviceId = newDeviceId();
    const opt = { ENVIRONMENT: 'staging', ATTESTATION_MODE: 'optional' };
    expect((await call('POST', '/v1/device/register', { body: { deviceId, platform: 'ios' }, env: opt })).status).toBe(200);
    const bad = { kind: 'attestation', keyId: 'k', token: 't', challenge: 'c1.expired' };
    expect((await call('POST', '/v1/device/register', { body: { deviceId, platform: 'ios', proof: bad }, env: opt })).body.error.code).toBe(
      'attestation_required',
    );
  });
});
