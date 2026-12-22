import { env } from 'cloudflare:test';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { checkNonce, issueNonce } from '../src/account';
import type { Env } from '../src/env';
import { clearJwksCache, idHooks, verifyIdToken } from '../src/idtoken';
import { call, registerDevice } from './helpers';

const GOOGLE_ID = 'test-web-client.apps.googleusercontent.com';
const withGoogle = { GOOGLE_CLIENT_IDS: GOOGLE_ID };
const enc = new TextEncoder();
const b64 = (b: Uint8Array) =>
  btoa(String.fromCharCode(...b))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const b64json = (o: unknown) => b64(enc.encode(JSON.stringify(o)));

let keys: CryptoKeyPair;
let otherKeys: CryptoKeyPair;

beforeAll(async () => {
  const gen = () =>
    crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, [
      'sign',
      'verify',
    ]) as Promise<CryptoKeyPair>;
  keys = await gen();
  otherKeys = await gen();
  const jwk = (await crypto.subtle.exportKey('jwk', keys.publicKey)) as JsonWebKey;
  idHooks.fetchJwks = async () => [{ kid: 'k1', kty: 'RSA', alg: 'RS256', n: jwk.n, e: jwk.e }];
});

afterEach(() => clearJwksCache());

async function idToken(claims: Record<string, unknown>, signer = keys.privateKey, kid = 'k1'): Promise<string> {
  const head = b64json({ alg: 'RS256', kid, typ: 'JWT' });
  const body = b64json(claims);
  const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', signer, enc.encode(`${head}.${body}`)));
  return `${head}.${body}.${b64(sig)}`;
}

const now = () => Math.floor(Date.now() / 1000);
const apple = (sub: string, nonce: string, extra: Record<string, unknown> = {}) =>
  idToken({ iss: 'https://appleid.apple.com', aud: 'app.unstuck.tasks', sub, nonce, iat: now(), exp: now() + 600, ...extra });
const google = (sub: string, nonce: string, extra: Record<string, unknown> = {}) =>
  idToken({ iss: 'https://accounts.google.com', aud: GOOGLE_ID, sub, nonce, iat: now(), exp: now() + 600, ...extra });

async function nonceFor(token: string): Promise<string> {
  const r = await call('GET', '/v1/account/nonce', { token });
  expect(r.status).toBe(200);
  return r.body.nonce;
}

describe('sign-in nonce', () => {
  it('only works for the device it was made for, and expires', async () => {
    const secret = 'x'.repeat(40);
    const t = Date.now();
    const { nonce } = await issueNonce(secret, 'devA', t);
    expect(await checkNonce(secret, 'devA', nonce, t)).toBe(true);
    expect(await checkNonce(secret, 'devB', nonce, t)).toBe(false);
    expect(await checkNonce(secret, 'devA', nonce, t + 11 * 60 * 1000)).toBe(false);
    expect(await checkNonce('y'.repeat(40), 'devA', nonce, t)).toBe(false);
    expect(await checkNonce(secret, 'devA', nonce.slice(0, -1) + (nonce.endsWith('A') ? 'B' : 'A'), t)).toBe(false);
  });
});

describe('the keys Apple and Google sign with', () => {
  it('are fetched again for a key we do not know, but at most once a minute', async () => {
    const real = idHooks.fetchJwks;
    let fetches = 0;
    idHooks.fetchJwks = (url) => {
      fetches++;
      return real(url);
    };
    try {
      const t = Date.now();
      const token = await idToken({ sub: 'x' }, keys.privateKey, 'a-key-nobody-has');
      const attempt = (at: number) => verifyIdToken(env as Env, 'apple', token, 'nonce', at);
      for (let i = 0; i < 5; i++) await expect(attempt(t + i)).rejects.toThrow('Unknown signing key.');
      expect(fetches).toBe(1);
      await expect(attempt(t + 61_000)).rejects.toThrow('Unknown signing key.');
      expect(fetches).toBe(2);
    } finally {
      idHooks.fetchJwks = real;
    }
  });
});

describe('optional sign-in', () => {
  it('a new phone is signed out', async () => {
    const { token } = await registerDevice();
    const r = await call('GET', '/v1/account', { token });
    expect(r.body).toEqual({ signedIn: false });
  });

  it('signs in with Apple, and the same Apple ID on a second phone finds the same account', async () => {
    const a = await registerDevice();
    const b = await registerDevice();
    const sub = `apple.${crypto.randomUUID()}`;
    const n1 = await nonceFor(a.token);
    const r1 = await call('POST', '/v1/account/signin', { token: a.token, body: { provider: 'apple', idToken: await apple(sub, n1), nonce: n1 } });
    expect(r1.status).toBe(200);
    expect(r1.body).toMatchObject({ signedIn: true, provider: 'apple' });
    const n2 = await nonceFor(b.token);
    const r2 = await call('POST', '/v1/account/signin', { token: b.token, body: { provider: 'apple', idToken: await apple(sub, n2), nonce: n2 } });
    expect(r2.status).toBe(200);
    const rows = await env.DB.prepare('SELECT DISTINCT account_id FROM account_devices WHERE device_id IN (?, ?)').bind(a.deviceId, b.deviceId).all();
    expect(rows.results).toHaveLength(1);
    expect((await call('GET', '/v1/account', { token: b.token })).body).toMatchObject({ signedIn: true, provider: 'apple' });
  });

  it('never stores the Apple or Google user id itself', async () => {
    const a = await registerDevice();
    const sub = `plain-sub-${crypto.randomUUID()}`;
    const n = await nonceFor(a.token);
    await call('POST', '/v1/account/signin', { token: a.token, body: { provider: 'apple', idToken: await apple(sub, n), nonce: n } });
    const hit = await env.DB.prepare('SELECT COUNT(*) AS n FROM logins WHERE sub_hash = ?').bind(sub).first<{ n: number }>();
    expect(hit?.n).toBe(0);
  });

  it('signs in with Google when a client id is set up, and refuses when it is not', async () => {
    const a = await registerDevice();
    const n = await nonceFor(a.token);
    const tok = await google(`g-${crypto.randomUUID()}`, n);
    const off = await call('POST', '/v1/account/signin', { token: a.token, body: { provider: 'google', idToken: tok, nonce: n } });
    expect(off.status).toBe(503);
    expect(off.body.error.code).toBe('signin_unavailable');
    const on = await call('POST', '/v1/account/signin', { token: a.token, env: withGoogle, body: { provider: 'google', idToken: tok, nonce: n } });
    expect(on.status).toBe(200);
    expect(on.body.provider).toBe('google');
  });

  it('refuses forged, expired, wrong-app and replayed tokens', async () => {
    const a = await registerDevice();
    const b = await registerDevice();
    const n = await nonceFor(a.token);
    const sub = `s-${crypto.randomUUID()}`;
    const bad = async (idToken: string, nonce = n, token = a.token) =>
      (await call('POST', '/v1/account/signin', { token, body: { provider: 'apple', idToken, nonce } })).status;
    expect(
      await bad(
        await idToken({ iss: 'https://appleid.apple.com', aud: 'app.unstuck.tasks', sub, nonce: n, iat: now(), exp: now() + 600 }, otherKeys.privateKey),
      ),
    ).toBe(401);
    expect(await bad(await apple(sub, n, { exp: now() - 3600 }))).toBe(401);
    expect(await bad(await apple(sub, n, { aud: 'com.someone.else' }))).toBe(401);
    expect(await bad(await apple(sub, n, { iss: 'https://evil.example' }))).toBe(401);
    expect(await bad(await apple(sub, 'some-other-nonce-value-123'))).toBe(401);
    // A nonce made for phone A can't be used by phone B.
    expect(await bad(await apple(sub, n), n, b.token)).toBe(400);
    expect((await call('GET', '/v1/account', { token: a.token })).body.signedIn).toBe(false);
  });

  it('signing out unlinks only this phone', async () => {
    const a = await registerDevice();
    const n = await nonceFor(a.token);
    await call('POST', '/v1/account/signin', { token: a.token, body: { provider: 'apple', idToken: await apple(`o-${crypto.randomUUID()}`, n), nonce: n } });
    const r = await call('POST', '/v1/account/signout', { token: a.token });
    expect(r.body).toEqual({ signedIn: false });
    expect((await call('GET', '/v1/account', { token: a.token })).body.signedIn).toBe(false);
  });

  it('deleting the account removes its logins and signs out every phone', async () => {
    const a = await registerDevice();
    const b = await registerDevice();
    const sub = `d-${crypto.randomUUID()}`;
    for (const d of [a, b]) {
      const n = await nonceFor(d.token);
      await call('POST', '/v1/account/signin', { token: d.token, body: { provider: 'apple', idToken: await apple(sub, n), nonce: n } });
    }
    const acc = await env.DB.prepare('SELECT account_id FROM account_devices WHERE device_id = ?').bind(a.deviceId).first<{ account_id: string }>();
    expect((await call('DELETE', '/v1/account', { token: a.token })).status).toBe(200);
    expect((await call('GET', '/v1/account', { token: b.token })).body.signedIn).toBe(false);
    const left = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM logins WHERE account_id = ?1) + (SELECT COUNT(*) FROM accounts WHERE id = ?1) AS n')
      .bind(acc!.account_id)
      .first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it('"Delete my data" also signs this phone out', async () => {
    const a = await registerDevice();
    const n = await nonceFor(a.token);
    await call('POST', '/v1/account/signin', { token: a.token, body: { provider: 'apple', idToken: await apple(`m-${crypto.randomUUID()}`, n), nonce: n } });
    await call('DELETE', '/v1/me', { token: a.token });
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM account_devices WHERE device_id = ?').bind(a.deviceId).first<{ n: number }>();
    expect(row?.n).toBe(0);
  });

  it('needs a device token', async () => {
    expect((await call('GET', '/v1/account/nonce')).status).toBe(401);
    expect((await call('POST', '/v1/account/signin', { body: {} })).status).toBe(401);
  });
});

describe('revoking Apple sign-in on account deletion', () => {
  it('swaps the code for a token and revokes it, when the key is set up', async () => {
    const { appleHooks } = await import('../src/account');
    const ec = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pk = new Uint8Array((await crypto.subtle.exportKey('pkcs8', ec.privateKey)) as ArrayBuffer);
    const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...pk))}\n-----END PRIVATE KEY-----`;
    const seen: { url: string; body: URLSearchParams }[] = [];
    const real = appleHooks.fetch;
    appleHooks.fetch = async (url, init) => {
      seen.push({ url: String(url), body: new URLSearchParams(String(init?.body)) });
      return String(url).endsWith('/token') ? Response.json({ refresh_token: 'rt-1' }) : new Response('', { status: 200 });
    };
    try {
      const a = await registerDevice();
      const n = await nonceFor(a.token);
      await call('POST', '/v1/account/signin', { token: a.token, body: { provider: 'apple', idToken: await apple(`r-${crypto.randomUUID()}`, n), nonce: n } });
      const r = await call('DELETE', '/v1/account', {
        token: a.token,
        body: { authorizationCode: 'c0de.from-apple_123' },
        env: { APPLE_SIGNIN_KEY_ID: 'KEY123', APPLE_SIGNIN_PRIVATE_KEY: pem, APPLE_TEAM_ID: 'TEAM123456' },
      });
      expect(r.status).toBe(200);
      expect(seen.map((s) => s.url)).toEqual(['https://appleid.apple.com/auth/token', 'https://appleid.apple.com/auth/revoke']);
      expect(seen[0]!.body.get('code')).toBe('c0de.from-apple_123');
      expect(seen[1]!.body.get('token')).toBe('rt-1');
      const secret = seen[0]!.body.get('client_secret')!;
      const [h, p, s] = secret.split('.');
      const ok = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        ec.publicKey,
        Uint8Array.from(atob(s!.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s!.length + 3) % 4)), (ch) => ch.charCodeAt(0)),
        enc.encode(`${h}.${p}`),
      );
      expect(ok).toBe(true);
    } finally {
      appleHooks.fetch = real;
    }
  });

  it('still deletes the account when the key is not set up', async () => {
    const a = await registerDevice();
    const n = await nonceFor(a.token);
    await call('POST', '/v1/account/signin', { token: a.token, body: { provider: 'apple', idToken: await apple(`q-${crypto.randomUUID()}`, n), nonce: n } });
    const r = await call('DELETE', '/v1/account', { token: a.token, body: { authorizationCode: 'c0de.from-apple_123' } });
    expect(r.status).toBe(200);
    expect((await call('GET', '/v1/account', { token: a.token })).body.signedIn).toBe(false);
  });
});
