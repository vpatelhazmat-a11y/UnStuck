/**
 * Short-lived device tokens: a compact HS256 JWT signed with TOKEN_SECRET.
 * The payload carries only the device id, platform and times. No personal data.
 */

export const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
/** An expired token can still be swapped for a new one for this long. */
export const REFRESH_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface TokenClaims {
  sub: string;
  plat: 'ios' | 'android' | 'web';
  iat: number;
  exp: number;
  v: 1;
}

const enc = new TextEncoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function key(secret: string): Promise<CryptoKey> {
  if (secret.length < 32) throw new Error('TOKEN_SECRET must be at least 32 characters.');
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keyCache.set(secret, k);
  }
  return k;
}

const HEADER = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));

export async function signToken(claims: Omit<TokenClaims, 'v'>, secret: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify({ ...claims, v: 1 })));
  const data = `${HEADER}.${body}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(data)));
  return `${data}.${b64url(sig)}`;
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
  const [h, b, s] = parts as [string, string, string];
  if (h !== HEADER) return { ok: false };
  const sig = fromB64url(s);
  if (!sig) return { ok: false };
  const valid = await crypto.subtle.verify('HMAC', await key(secret), sig, enc.encode(`${h}.${b}`));
  if (!valid) return { ok: false };
  const raw = fromB64url(b);
  if (!raw) return { ok: false };
  let claims: unknown;
  try {
    claims = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return { ok: false };
  }
  if (!isClaims(claims)) return { ok: false };
  if (claims.iat > now + 5 * 60 * 1000) return { ok: false };
  return { ok: true, claims, expired: claims.exp <= now };
}

function isClaims(c: unknown): c is TokenClaims {
  if (typeof c !== 'object' || c === null) return false;
  const o = c as Record<string, unknown>;
  return (
    o.v === 1 &&
    typeof o.sub === 'string' &&
    /^[A-Za-z0-9_-]{8,64}$/.test(o.sub) &&
    (o.plat === 'ios' || o.plat === 'android' || o.plat === 'web') &&
    typeof o.iat === 'number' &&
    typeof o.exp === 'number' &&
    o.exp > o.iat
  );
}
