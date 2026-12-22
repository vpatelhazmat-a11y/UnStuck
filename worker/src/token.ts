import { ID_RE } from '@unstuck/shared';
import { base64url, fromBase64, utf8 } from './lib/encoding';
import { signJwt } from './lib/jwt';

/**
 * Short-lived device tokens: a compact HS256 JWT signed with TOKEN_SECRET.
 * The payload carries only the device id, platform and times. No personal data.
 */

export const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
/** An expired token can still be swapped for a new one for this long. */
export const REFRESH_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

/** Servers' clocks may differ by this much. */
const CLOCK_SKEW_MS = 5 * 60 * 1000;

export interface TokenClaims {
  sub: string;
  plat: 'ios' | 'android' | 'web';
  iat: number;
  exp: number;
  v: 1;
}

const keyCache = new Map<string, Promise<CryptoKey>>();

function key(secret: string): Promise<CryptoKey> {
  if (secret.length < 32) throw new Error('TOKEN_SECRET must be at least 32 characters.');
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', utf8(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keyCache.set(secret, k);
  }
  return k;
}

const HEADER = { alg: 'HS256', typ: 'JWT' };
const ENCODED_HEADER = base64url(utf8(JSON.stringify(HEADER)));

export function signToken(claims: Omit<TokenClaims, 'v'>, secret: string): Promise<string> {
  return signJwt(HEADER, { ...claims, v: 1 }, async (data) => crypto.subtle.sign('HMAC', await key(secret), data));
}

export type VerifyResult = { ok: true; claims: TokenClaims; expired: boolean } | { ok: false };

/**
 * Check signature and shape. `expired` is reported separately so the refresh
 * endpoint can accept recently expired tokens while normal calls refuse them.
 */
export async function verifyToken(token: string, secret: string, now: number): Promise<VerifyResult> {
  if (token.length > 2048) return { ok: false };
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false };
  const [header, body, signature] = parts as [string, string, string];
  if (header !== ENCODED_HEADER) return { ok: false };
  let claims: unknown;
  try {
    const valid = await crypto.subtle.verify('HMAC', await key(secret), fromBase64(signature), utf8(`${header}.${body}`));
    if (!valid) return { ok: false };
    claims = JSON.parse(new TextDecoder().decode(fromBase64(body)));
  } catch {
    // Not base64, or not JSON.
    return { ok: false };
  }
  if (!isClaims(claims)) return { ok: false };
  if (claims.iat > now + CLOCK_SKEW_MS) return { ok: false };
  return { ok: true, claims, expired: claims.exp <= now };
}

function isClaims(c: unknown): c is TokenClaims {
  if (typeof c !== 'object' || c === null) return false;
  const o = c as Record<string, unknown>;
  return (
    o.v === 1 &&
    typeof o.sub === 'string' &&
    ID_RE.test(o.sub) &&
    (o.plat === 'ios' || o.plat === 'android' || o.plat === 'web') &&
    typeof o.iat === 'number' &&
    typeof o.exp === 'number' &&
    o.exp > o.iat
  );
}
