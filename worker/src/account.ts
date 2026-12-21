import type { AccountResponse, NonceResponse, SignInProvider } from '@unstuck/shared';
import type { Env } from './env';
import { HttpError } from './http';
import { IdTokenError, verifyIdToken } from './idtoken';

/**
 * Optional sign-in with Apple (iPhone) or Google (Android).
 *
 * Sign-in is never needed to use Unstuck. It ties a phone to a small,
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

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function mac(secret: string, msg: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(msg)))).slice(0, 32);
}

/** A one-time value the app hands to Apple or Google. It only works for this device, for ten minutes. */
export async function issueNonce(secret: string, deviceId: string, now: number): Promise<NonceResponse> {
  const exp = now + NONCE_TTL_MS;
  const rand = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const body = `${exp.toString(36)}.${rand}`;
  return { nonce: `${body}.${await mac(secret, `signin|${deviceId}|${body}`)}`, expiresAt: exp };
}

export async function checkNonce(secret: string, deviceId: string, nonce: string, now: number): Promise<boolean> {
  const m = /^([0-9a-z]+)\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{32})$/.exec(nonce);
  if (!m) return false;
  const exp = Number.parseInt(m[1]!, 36);
  if (!Number.isFinite(exp) || exp < now || exp > now + NONCE_TTL_MS) return false;
  const want = await mac(secret, `signin|${deviceId}|${m[1]}.${m[2]}`);
  // Constant-time compare.
  let diff = want.length ^ m[3]!.length;
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (m[3]!.charCodeAt(i) || 0);
  return diff === 0;
}

async function subHash(provider: SignInProvider, sub: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`unstuck-login|${provider}|${sub}`)));
  return b64url(d);
}

export async function accountFor(env: Env, deviceId: string): Promise<AccountResponse> {
  const row = await env.DB.prepare('SELECT provider, linked_at FROM account_devices WHERE device_id = ?')
    .bind(deviceId)
    .first<{ provider: SignInProvider; linked_at: number }>();
  return row ? { signedIn: true, provider: row.provider, since: row.linked_at } : { signedIn: false };
}

export async function signIn(
  env: Env,
  secret: string,
  deviceId: string,
  provider: SignInProvider,
  idToken: string,
  nonce: string,
  now: number,
): Promise<AccountResponse> {
  if (!(await checkNonce(secret, deviceId, nonce, now))) throw new HttpError('bad_request', 'That sign-in took too long. Please try again.');
  let claims;
  try {
    claims = await verifyIdToken(env, provider, idToken, nonce, now);
  } catch (e) {
    if (e instanceof IdTokenError && /not set up/.test(e.message)) throw new HttpError('signin_unavailable', e.message);
    if (e instanceof IdTokenError) throw new HttpError('unauthorized', 'Couldn’t confirm that sign-in. Please try again.');
    // Couldn't fetch the provider's keys.
    throw new HttpError('signin_unavailable', 'Couldn’t reach the sign-in service. Please try again.', { retryAfter: 60 });
  }
  const hash = await subHash(provider, claims.sub);
  let accountId = (
    await env.DB.prepare('SELECT account_id FROM logins WHERE provider = ? AND sub_hash = ?').bind(provider, hash).first<{ account_id: string }>()
  )?.account_id;
  if (!accountId) {
    accountId = `acc_${b64url(crypto.getRandomValues(new Uint8Array(16)))}`;
    await env.DB.batch([
      env.DB.prepare('INSERT INTO accounts (id, created_at) VALUES (?, ?)').bind(accountId, now),
      // If two phones race on the very first sign-in, the second insert is ignored and we read the winner below.
      env.DB.prepare('INSERT OR IGNORE INTO logins (provider, sub_hash, account_id, created_at) VALUES (?, ?, ?, ?)').bind(provider, hash, accountId, now),
    ]);
    const winner = await env.DB.prepare('SELECT account_id FROM logins WHERE provider = ? AND sub_hash = ?')
      .bind(provider, hash)
      .first<{ account_id: string }>();
    if (winner && winner.account_id !== accountId) {
      await env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(accountId).run();
      accountId = winner.account_id;
    }
  }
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
export const appleHooks: { fetch: typeof fetch } = { fetch: (i, init) => fetch(i, init) };

function pemToPkcs8(pem: string): Uint8Array {
  const b = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  return Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
}

/** The short-lived ES256 "client secret" Apple asks for, signed with the Sign in with Apple key. */
export async function appleClientSecret(env: Env, now: number): Promise<string | null> {
  const kid = env.APPLE_SIGNIN_KEY_ID?.trim();
  const pem = env.APPLE_SIGNIN_PRIVATE_KEY;
  const team = env.APPLE_TEAM_ID?.trim();
  if (!kid || !pem || !team) return null;
  const key = await crypto.subtle.importKey('pkcs8', pemToPkcs8(pem), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const iat = Math.floor(now / 1000);
  const head = b64url(enc.encode(JSON.stringify({ alg: 'ES256', kid })));
  const body = b64url(enc.encode(JSON.stringify({ iss: team, iat, exp: iat + 300, aud: 'https://appleid.apple.com', sub: env.IOS_BUNDLE_ID })));
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(`${head}.${body}`)));
  return `${head}.${body}.${b64url(sig)}`;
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
    const form = (o: Record<string, string>) => ({
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(o).toString(),
    });
    const t = await appleHooks.fetch(
      'https://appleid.apple.com/auth/token',
      form({ client_id: env.IOS_BUNDLE_ID, client_secret: secret, code: authorizationCode, grant_type: 'authorization_code' }),
    );
    if (!t.ok) return false;
    const tok = (await t.json()) as { refresh_token?: string; access_token?: string };
    const token = tok.refresh_token ?? tok.access_token;
    if (!token) return false;
    const r = await appleHooks.fetch(
      'https://appleid.apple.com/auth/revoke',
      form({ client_id: env.IOS_BUNDLE_ID, client_secret: secret, token, token_type_hint: tok.refresh_token ? 'refresh_token' : 'access_token' }),
    );
    return r.ok;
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
