import type { ChallengeResponse } from '@unstuck/shared';
import { hmac, randomBase64url, sameSecret } from '../lib/encoding';

/**
 * Short-lived challenges for device checks. Stateless: the server signs a
 * random value and an expiry with TOKEN_SECRET, so nothing needs storing. A
 * challenge lives for five minutes and is bound to one device and one purpose
 * through the client data string the device signs.
 */

export const CHALLENGE_TTL_MS = 5 * 60_000;

/** Room for the clocks of two servers to differ. */
const CLOCK_SKEW_MS = 60_000;

const sign = (secret: string, body: string): Promise<string> => hmac(`challenge:${secret}`, body);

export async function issueChallenge(secret: string, now: number): Promise<ChallengeResponse> {
  const expiresAt = now + CHALLENGE_TTL_MS;
  const body = `c1.${randomBase64url(24)}.${expiresAt}`;
  return { challenge: `${body}.${await sign(secret, body)}`, expiresAt };
}

export async function checkChallenge(challenge: string, secret: string, now: number): Promise<boolean> {
  const m = /^(c1\.[A-Za-z0-9_-]{32}\.(\d{13}))\.([A-Za-z0-9_-]{43})$/.exec(challenge);
  if (!m) return false;
  const [, body, expiry, signature] = m as unknown as [string, string, string, string];
  const expiresAt = Number(expiry);
  if (expiresAt < now || expiresAt > now + CHALLENGE_TTL_MS + CLOCK_SKEW_MS) return false;
  return sameSecret(signature, await sign(secret, body));
}
