import type { AccountResponse, NonceResponse, SignInProvider, SignInRequest } from '@unstuck/shared';
import type { Env } from './env';
import { HttpError } from './http';
import { IdTokenError, SignInNotSetUpError, verifyIdToken } from './idtoken';
import { base64url, fromPem, hmac, randomBase64url, sameSecret, sha256, utf8 } from './lib/encoding';
import { signJwt } from './lib/jwt';

/**
 * Optional sign-in with Apple (iPhone) or Google (Android).
 *
 * Sign-in is never needed to use Lilypip. It ties a phone to a small,
 * anonymous account so a person can see they're signed in, sign out, and
 * delete the account from inside the app. Tasks are not stored here: the
 * encrypted backup stays locked by its recovery code, which the app keeps in
 * the person's own iCloud Keychain or Google account, never on our server.
 *
 * What we store: a random account id, a SHA-256 hash of the provider's user
 * id (so the same Apple or Google login finds the same account), and which
 * device ids are signed in. No name, no email.
 */

export const NONCE_TTL_MS = 10 * 60 * 1000;

/** Shortened to 32 characters, because the nonce travels inside Apple's and Google's tokens. */
const nonceSignature = async (secret: string, deviceId: string, body: string): Promise<string> =>
  (await hmac(secret, `signin|${deviceId}|${body}`)).slice(0, 32);

/** A one-time value the app hands to Apple or Google. It only works for this device, for ten minutes. */
export async function issueNonce(secret: string, deviceId: string, now: number): Promise<NonceResponse> {
  const exp = now + NONCE_TTL_MS;
  const body = `${exp.toString(36)}.${randomBase64url(16)}`;
  return { nonce: `${body}.${await nonceSignature(secret, deviceId, body)}`, expiresAt: exp };
}

export async function checkNonce(secret: string, deviceId: string, nonce: string, now: number): Promise<boolean> {
  const m = /^(([0-9a-z]+)\.[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{32})$/.exec(nonce);
  if (!m) return false;
  const [, body, expiry, signature] = m as unknown as [string, string, string, string];
  const exp = Number.parseInt(expiry, 36);
  if (!Number.isFinite(exp) || exp < now || exp > now + NONCE_TTL_MS) return false;
  return sameSecret(signature, await nonceSignature(secret, deviceId, body));
}

async function subHash(provider: SignInProvider, sub: string): Promise<string> {
  return base64url(await sha256(utf8(`unstuck-login|${provider}|${sub}`)));
}

export async function accountFor(env: Env, deviceId: string): Promise<AccountResponse> {
  const row = await env.DB.prepare('SELECT provider, linked_at FROM account_devices WHERE device_id = ?')
    .bind(deviceId)
    .first<{ provider: SignInProvider; linked_at: number }>();
  return row ? { signedIn: true, provider: row.provider, since: row.linked_at } : { signedIn: false };
}

/** The provider's id for this person, from a sign-in we have checked. */
async function verifiedUserId(env: Env, provider: SignInProvider, idToken: string, nonce: string, now: number): Promise<string> {
  try {
    return await verifyIdToken(env, provider, idToken, nonce, now);
  } catch (e) {
    if (e instanceof SignInNotSetUpError) throw new HttpError('signin_unavailable', e.message);
    if (e instanceof IdTokenError) throw new HttpError('unauthorized', 'Couldn’t confirm that sign-in. Please try again.');
    // Couldn't fetch the provider's keys.
    throw new HttpError('signin_unavailable', 'Couldn’t reach the sign-in service. Please try again.', { retryAfter: 60 });
  }
}

/** Finds the account behind an Apple or Google login, or makes one. */
async function accountOf(env: Env, provider: SignInProvider, userId: string, now: number): Promise<string> {
  const hash = await subHash(provider, userId);
  const find = async (): Promise<string | undefined> =>
    (await env.DB.prepare('SELECT account_id FROM logins WHERE provider = ? AND sub_hash = ?').bind(provider, hash).first<{ account_id: string }>())
      ?.account_id;

  const existing = await find();
  if (existing) return existing;

  const created = `acc_${randomBase64url(16)}`;
  await env.DB.batch([
    env.DB.prepare('INSERT INTO accounts (id, created_at) VALUES (?, ?)').bind(created, now),
    // If two phones race on the very first sign-in, the second insert is ignored and the first one's account wins below.
    env.DB.prepare('INSERT OR IGNORE INTO logins (provider, sub_hash, account_id, created_at) VALUES (?, ?, ?, ?)').bind(provider, hash, created, now),
  ]);
  const winner = await find();
  if (!winner || winner === created) return created;
  await env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(created).run();
  return winner;
}

export async function signIn(env: Env, secret: string, deviceId: string, { provider, idToken, nonce }: SignInRequest, now: number): Promise<AccountResponse> {
  if (!(await checkNonce(secret, deviceId, nonce, now))) throw new HttpError('bad_request', 'That sign-in took too long. Please try again.');
  const accountId = await accountOf(env, provider, await verifiedUserId(env, provider, idToken, nonce, now), now);
  await env.DB.prepare(
    'INSERT INTO account_devices (device_id, account_id, provider, linked_at) VALUES (?, ?, ?, ?) ON CONFLICT(device_id) DO UPDATE SET account_id = excluded.account_id, provider = excluded.provider, linked_at = excluded.linked_at',
  )
    .bind(deviceId, accountId, provider, now)
    .run();
  return { signedIn: true, provider, since: now };
}

export async function signOut(env: Env, deviceId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM account_devices WHERE device_id = ?').bind(deviceId).run();
}

/* ---------------- revoking an Apple sign-in ---------------- */

/** Test seam for Apple's token endpoints. */
export const appleHooks: { fetch: typeof fetch } = { fetch: (input, init) => fetch(input, init) };

const APPLE_TIMEOUT_MS = 8000;

/** The short-lived ES256 "client secret" Apple asks for, signed with the Sign in with Apple key. */
export async function appleClientSecret(env: Env, now: number): Promise<string | null> {
  const kid = env.APPLE_SIGNIN_KEY_ID?.trim();
  const pem = env.APPLE_SIGNIN_PRIVATE_KEY;
  const team = env.APPLE_TEAM_ID?.trim();
  if (!kid || !pem || !team) return null;
  const key = await crypto.subtle.importKey('pkcs8', fromPem(pem), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const iat = Math.floor(now / 1000);
  const claims = { iss: team, iat, exp: iat + 300, aud: 'https://appleid.apple.com', sub: env.IOS_BUNDLE_ID };
  return signJwt({ alg: 'ES256', kid }, claims, (data) => crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, data));
}

/**
 * Apple asks apps to revoke the person's Sign in with Apple tokens when they
 * delete their account. The app gets a fresh one-time authorization code from
 * Apple just before deleting; we swap it for a token and revoke that.
 * Best effort: deletion never waits on Apple. Returns whether it revoked.
 */
export async function revokeApple(env: Env, authorizationCode: string, now: number): Promise<boolean> {
  try {
    const secret = await appleClientSecret(env, now);
    if (!secret) return false;
    const post = (path: string, fields: Record<string, string>): Promise<Response> =>
      appleHooks.fetch(`https://appleid.apple.com/auth/${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: env.IOS_BUNDLE_ID, client_secret: secret, ...fields }).toString(),
        signal: AbortSignal.timeout(APPLE_TIMEOUT_MS),
      });

    const exchange = await post('token', { code: authorizationCode, grant_type: 'authorization_code' });
    if (!exchange.ok) return false;
    const tokens = (await exchange.json()) as { refresh_token?: string; access_token?: string };
    const token = tokens.refresh_token ?? tokens.access_token;
    if (!token) return false;
    const revoked = await post('revoke', { token, token_type_hint: tokens.refresh_token ? 'refresh_token' : 'access_token' });
    return revoked.ok;
  } catch {
    return false;
  }
}

/** Delete the account this phone is signed in to, its logins, and sign out every phone. */
export async function deleteAccount(env: Env, deviceId: string): Promise<boolean> {
  const row = await env.DB.prepare('SELECT account_id FROM account_devices WHERE device_id = ?').bind(deviceId).first<{ account_id: string }>();
  if (!row) return false;
  await env.DB.batch([
    env.DB.prepare('DELETE FROM account_devices WHERE account_id = ?').bind(row.account_id),
    env.DB.prepare('DELETE FROM logins WHERE account_id = ?').bind(row.account_id),
    env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(row.account_id),
  ]);
  return true;
}
