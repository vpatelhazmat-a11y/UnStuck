/**
 * One-time challenges for device checks. Stateless: the server signs a random
 * value and an expiry with TOKEN_SECRET, so nothing needs storing. A challenge
 * lives for five minutes and is bound to one device and one purpose through
 * the client data string the device signs.
 */

export const CHALLENGE_TTL_MS = 5 * 60_000;

const enc = new TextEncoder();

const b64url = (u: Uint8Array): string =>
  btoa(String.fromCharCode(...u))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

async function hmac(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', enc.encode(`challenge:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data))));
}

export async function issueChallenge(secret: string, now: number): Promise<{ challenge: string; expiresAt: number }> {
  const rand = b64url(crypto.getRandomValues(new Uint8Array(24)));
  const exp = now + CHALLENGE_TTL_MS;
  const body = `c1.${rand}.${exp}`;
  return { challenge: `${body}.${await hmac(secret, body)}`, expiresAt: exp };
}

export async function checkChallenge(challenge: string, secret: string, now: number): Promise<boolean> {
  const m = /^(c1\.[A-Za-z0-9_-]{32}\.(\d{13}))\.([A-Za-z0-9_-]{43})$/.exec(challenge);
  if (!m) return false;
  const exp = Number(m[2]);
  if (exp < now || exp > now + CHALLENGE_TTL_MS + 60_000) return false;
  const expected = await hmac(secret, m[1]!);
  // Constant-time comparison.
  let diff = expected.length ^ m[3]!.length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ (m[3]!.charCodeAt(i) || 0);
  return diff === 0;
}

/** The exact string the device signs; shared with the app so both always agree. */
export { clientDataFor } from '@unstuck/shared';
