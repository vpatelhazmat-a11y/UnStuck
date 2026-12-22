import type { SignInProvider } from '@unstuck/shared';
import { listVar, type Env } from './env';
import { fromBase64, utf8 } from './lib/encoding';

/**
 * Checks "Sign in with Apple" and "Sign in with Google" ID tokens.
 *
 * Both are RS256 JSON Web Tokens signed by the provider. We fetch the
 * provider's public keys (cached for an hour), check the signature, the
 * issuer, that the token was made for this app (audience), that it hasn't
 * expired, and that it carries the one-time nonce this app asked for, so a
 * token copied from somewhere else can't be replayed.
 *
 * The only thing we keep from a token is the provider's stable user id
 * ("sub"), and only as a hash. No name and no email.
 */

interface ProviderInfo {
  name: string;
  issuers: string[];
  jwks: string;
  audiences: (env: Env) => string[];
}

const PROVIDERS: Record<SignInProvider, ProviderInfo> = {
  apple: {
    name: 'Apple',
    issuers: ['https://appleid.apple.com'],
    jwks: 'https://appleid.apple.com/auth/keys',
    audiences: (env) => listVar(`${env.IOS_BUNDLE_ID},${env.APPLE_SIGNIN_AUDIENCES ?? ''}`),
  },
  google: {
    name: 'Google',
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    jwks: 'https://www.googleapis.com/oauth2/v3/certs',
    audiences: (env) => listVar(env.GOOGLE_CLIENT_IDS),
  },
};

/** Allowed clock difference between us and the provider. */
const SKEW_MS = 5 * 60 * 1000;
const JWKS_TTL_MS = 60 * 60 * 1000;
/** A token with an unknown key makes us fetch the keys again, but not more often than this, so junk tokens can't make us flood the provider. */
const JWKS_MIN_AGE_MS = 60 * 1000;
const JWKS_TIMEOUT_MS = 8000;

interface Jwk {
  kid?: string;
  kty?: string;
  alg?: string;
  n?: string;
  e?: string;
}

/** Test seam: tests swap in their own keys instead of calling Apple or Google. */
export const idHooks: { fetchJwks: (url: string) => Promise<Jwk[]> } = {
  async fetchJwks(url) {
    const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(JWKS_TIMEOUT_MS) });
    if (!r.ok) throw new Error(`keys ${r.status}`);
    const body = (await r.json()) as { keys?: Jwk[] };
    return Array.isArray(body.keys) ? body.keys : [];
  },
};

const cache = new Map<string, { at: number; keys: Jwk[] }>();

/** For tests. */
export function clearJwksCache(): void {
  cache.clear();
}

async function keysFor(url: string, now: number, maxAge = JWKS_TTL_MS): Promise<Jwk[]> {
  const hit = cache.get(url);
  if (hit && now - hit.at < maxAge) return hit.keys;
  const keys = await idHooks.fetchJwks(url);
  cache.set(url, { at: now, keys });
  return keys;
}

/** Providers change their keys now and then, so a key we don't know may just mean our copy is old. */
async function findKey(url: string, kid: string, now: number): Promise<Jwk | undefined> {
  const withId = (key: Jwk): boolean => key.kid === kid;
  return (await keysFor(url, now)).find(withId) ?? (await keysFor(url, now, JWKS_MIN_AGE_MS)).find(withId);
}

/** The token itself is wrong. Anything else that goes wrong here is a problem on our side or the provider's. */
export class IdTokenError extends Error {}

/** This server has no settings for that provider yet. */
export class SignInNotSetUpError extends Error {}

function decodePart(part: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(fromBase64(part)));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>;
  } catch {
    // Reported below.
  }
  throw new IdTokenError('Malformed token.');
}

async function hasValidSignature(jwk: Jwk, signedPart: string, signature: string): Promise<boolean> {
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('jwk', { kty: 'RSA', n: jwk.n!, e: jwk.e!, alg: 'RS256', ext: true }, algorithm, false, ['verify']);
  let bytes: Uint8Array;
  try {
    bytes = fromBase64(signature);
  } catch {
    return false;
  }
  return crypto.subtle.verify(algorithm.name, key, bytes, utf8(signedPart));
}

/**
 * Checks an ID token and returns the provider's id for the person. Throws an
 * IdTokenError with a short reason when anything about the token is off.
 */
export async function verifyIdToken(env: Env, provider: SignInProvider, token: string, nonce: string, now: number): Promise<string> {
  const info = PROVIDERS[provider];
  const audiences = info.audiences(env);
  if (!audiences.length) throw new SignInNotSetUpError(`Sign in with ${info.name} is not set up.`);

  const parts = token.split('.');
  if (parts.length !== 3 || token.length > 8192) throw new IdTokenError('Malformed token.');
  const [encodedHeader, encodedClaims, signature] = parts as [string, string, string];
  const header = decodePart(encodedHeader);
  const claims = decodePart(encodedClaims);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new IdTokenError('Unexpected token type.');

  const jwk = await findKey(info.jwks, header.kid, now);
  if (!jwk || jwk.kty !== 'RSA' || !jwk.n || !jwk.e) throw new IdTokenError('Unknown signing key.');
  if (!(await hasValidSignature(jwk, `${encodedHeader}.${encodedClaims}`, signature))) throw new IdTokenError('Bad signature.');

  if (typeof claims.iss !== 'string' || !info.issuers.includes(claims.iss)) throw new IdTokenError('Wrong issuer.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => typeof a === 'string' && audiences.includes(a))) throw new IdTokenError('Token is for another app.');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 + SKEW_MS < now) throw new IdTokenError('Token expired.');
  if (typeof claims.iat === 'number' && claims.iat * 1000 - SKEW_MS > now) throw new IdTokenError('Token is from the future.');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw new IdTokenError('Token has no user.');
  // The app passes our nonce to Apple and Google unchanged, so both tokens carry it as is.
  if (typeof claims.nonce !== 'string' || claims.nonce !== nonce) throw new IdTokenError('Token was not made for this sign-in.');
  return claims.sub;
}
