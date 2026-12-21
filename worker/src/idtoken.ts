import type { Env } from './env';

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
 * ("sub"), and only as a keyed hash. No name and no email.
 */

export type Provider = 'apple' | 'google';

export interface IdClaims {
  provider: Provider;
  sub: string;
}

interface ProviderInfo {
  issuers: string[];
  jwks: string;
  audiences: (env: Env) => string[];
}

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

export const PROVIDERS: Record<Provider, ProviderInfo> = {
  apple: {
    issuers: ['https://appleid.apple.com'],
    jwks: 'https://appleid.apple.com/auth/keys',
    audiences: (env) => [env.IOS_BUNDLE_ID, ...list(env.APPLE_SIGNIN_AUDIENCES)].filter(Boolean),
  },
  google: {
    issuers: ['https://accounts.google.com', 'accounts.google.com'],
    jwks: 'https://www.googleapis.com/oauth2/v3/certs',
    audiences: (env) => list(env.GOOGLE_CLIENT_IDS),
  },
};

/** Allowed clock difference between us and the provider. */
const SKEW_MS = 5 * 60 * 1000;
const JWKS_TTL_MS = 60 * 60 * 1000;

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
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    if (!r.ok) throw new Error(`keys ${r.status}`);
    const body = (await r.json()) as { keys?: Jwk[] };
    return Array.isArray(body.keys) ? body.keys : [];
  },
};

const cache = new Map<string, { at: number; keys: Jwk[] }>();

/** Drop cached provider keys (tests, and after a key we don't know turns up). */
export function clearJwksCache(): void {
  cache.clear();
}

async function keysFor(url: string, now: number, force = false): Promise<Jwk[]> {
  const hit = cache.get(url);
  if (hit && !force && now - hit.at < JWKS_TTL_MS) return hit.keys;
  const keys = await idHooks.fetchJwks(url);
  cache.set(url, { at: now, keys });
  return keys;
}

export class IdTokenError extends Error {}

function b64urlBytes(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function part(s: string): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(b64urlBytes(s)));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new IdTokenError('Malformed token.');
}

/**
 * Verify an ID token. Throws IdTokenError with a short reason when anything
 * is off; returns the provider and its user id when everything checks out.
 */
export async function verifyIdToken(env: Env, provider: Provider, token: string, nonce: string, now: number): Promise<IdClaims> {
  const info = PROVIDERS[provider];
  const audiences = info.audiences(env);
  if (!audiences.length) throw new IdTokenError(`Sign in with ${provider === 'apple' ? 'Apple' : 'Google'} is not set up.`);
  const bits = token.split('.');
  if (bits.length !== 3 || token.length > 8192) throw new IdTokenError('Malformed token.');
  const [h, p, s] = bits as [string, string, string];
  const header = part(h);
  const claims = part(p);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new IdTokenError('Unexpected token type.');

  let jwk = (await keysFor(info.jwks, now)).find((k) => k.kid === header.kid);
  // Providers rotate keys; a new kid means our cache is stale.
  if (!jwk) jwk = (await keysFor(info.jwks, now, true)).find((k) => k.kid === header.kid);
  if (!jwk || jwk.kty !== 'RSA' || !jwk.n || !jwk.e) throw new IdTokenError('Unknown signing key.');
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  let sig: Uint8Array;
  try {
    sig = b64urlBytes(s);
  } catch {
    throw new IdTokenError('Malformed token.');
  }
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new IdTokenError('Bad signature.');

  if (typeof claims.iss !== 'string' || !info.issuers.includes(claims.iss)) throw new IdTokenError('Wrong issuer.');
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.some((a) => typeof a === 'string' && audiences.includes(a))) throw new IdTokenError('Token is for another app.');
  if (typeof claims.exp !== 'number' || claims.exp * 1000 + SKEW_MS < now) throw new IdTokenError('Token expired.');
  if (typeof claims.iat === 'number' && claims.iat * 1000 - SKEW_MS > now) throw new IdTokenError('Token is from the future.');
  if (typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) throw new IdTokenError('Token has no user.');
  // The app passes our nonce to Apple and Google unchanged, so both tokens carry it as is.
  if (typeof claims.nonce !== 'string' || claims.nonce !== nonce) throw new IdTokenError('Token was not made for this sign-in.');
  return { provider, sub: claims.sub };
}
