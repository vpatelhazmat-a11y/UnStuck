import { base64url, fromPem, sha256, utf8 } from '../lib/encoding';
import { signJwt } from '../lib/jwt';
import { AttestError } from './error';

/**
 * Google Play Integrity (Standard API) verification.
 *
 * The app asks Play for a token whose requestHash is base64url(SHA256(clientData)).
 * The server sends the token to Google's decodeIntegrityToken endpoint, signed in
 * with a service account, and checks the verdict.
 */

export interface GoogleConfig {
  packageName: string;
  /** Service account JSON with client_email and private_key. */
  serviceAccountJson: string;
  /** Optional: SHA-256 digests (base64url) of your app signing certificate. Empty = not checked. */
  certDigests: string[];
}

export interface IntegrityResult {
  deviceVerdicts: string[];
  appVerdict: string;
}

type Fetch = typeof fetch;

const TIMEOUT_MS = 8000;

export const requestHashFor = async (clientData: string): Promise<string> => base64url(await sha256(utf8(clientData)));

/* ---------------- service account sign-in ---------------- */

interface ServiceAccount {
  client_email: string;
  private_key: string;
}

function parseServiceAccount(json: string): ServiceAccount {
  try {
    const account = JSON.parse(json) as Partial<ServiceAccount>;
    if (account.client_email && account.private_key) return account as ServiceAccount;
  } catch {
    // Reported below.
  }
  throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON is not a valid service account key.');
}

let tokenCache: { account: string; token: string; expiresAt: number } | null = null;

export function resetGoogleTokenCache(): void {
  tokenCache = null;
}

async function accessToken(account: ServiceAccount, f: Fetch, now: number): Promise<string> {
  if (tokenCache?.account === account.client_email && tokenCache.expiresAt - 60_000 > now) return tokenCache.token;
  const iat = Math.floor(now / 1000);
  const claims = {
    iss: account.client_email,
    scope: 'https://www.googleapis.com/auth/playintegrity',
    aud: 'https://oauth2.googleapis.com/token',
    iat,
    exp: iat + 3600,
  };
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  const key = await crypto.subtle.importKey('pkcs8', fromPem(account.private_key), algorithm, false, ['sign']);
  const assertion = await signJwt({ alg: 'RS256', typ: 'JWT' }, claims, (data) => crypto.subtle.sign(algorithm.name, key, data));
  const res = await f('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Google sign-in answered ${res.status}`);
  }
  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) throw new Error('Google sign-in returned no token');
  tokenCache = { account: account.client_email, token: data.access_token, expiresAt: now + (data.expires_in ?? 3600) * 1000 };
  return data.access_token;
}

/* ---------------- verdict ---------------- */

interface Payload {
  requestDetails?: { requestPackageName?: string; requestHash?: string; timestampMillis?: string | number };
  appIntegrity?: { appRecognitionVerdict?: string; packageName?: string; certificateSha256Digest?: string[] };
  deviceIntegrity?: { deviceRecognitionVerdict?: string[] };
}

/** Pure check of a decoded verdict. Exported for tests. */
export async function checkVerdict(p: Payload, clientData: string, cfg: GoogleConfig, now: number): Promise<IntegrityResult> {
  const rd = p.requestDetails ?? {};
  if (rd.requestPackageName !== cfg.packageName) throw new AttestError('Integrity token is for a different app.');
  if (rd.requestHash !== (await requestHashFor(clientData))) throw new AttestError('Integrity token does not match the challenge.');
  const ts = Number(rd.timestampMillis);
  if (!Number.isFinite(ts) || Math.abs(now - ts) > 10 * 60_000) throw new AttestError('Integrity token is too old.');
  const app = p.appIntegrity ?? {};
  if (app.appRecognitionVerdict !== 'PLAY_RECOGNIZED') throw new AttestError('App is not the version from Google Play.');
  if (app.packageName !== cfg.packageName) throw new AttestError('Integrity token names a different package.');
  if (cfg.certDigests.length && !(app.certificateSha256Digest ?? []).some((d) => cfg.certDigests.includes(d)))
    throw new AttestError('App signing certificate does not match.');
  const device = p.deviceIntegrity?.deviceRecognitionVerdict ?? [];
  if (!device.includes('MEETS_DEVICE_INTEGRITY')) throw new AttestError('Device did not pass Play Integrity.');
  return { deviceVerdicts: device, appVerdict: app.appRecognitionVerdict };
}

export async function verifyIntegrityToken(opts: {
  token: string;
  clientData: string;
  config: GoogleConfig;
  fetch?: Fetch;
  now?: number;
}): Promise<IntegrityResult> {
  const f = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now();
  if (!opts.token || opts.token.length > 16384) throw new AttestError('Integrity token is missing or too large.');
  const account = parseServiceAccount(opts.config.serviceAccountJson);
  const res = await f(`https://playintegrity.googleapis.com/v1/${encodeURIComponent(opts.config.packageName)}:decodeIntegrityToken`, {
    method: 'POST',
    headers: { authorization: `Bearer ${await accessToken(account, f, now)}`, 'content-type': 'application/json' },
    body: JSON.stringify({ integrity_token: opts.token }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status === 400) {
    await res.body?.cancel();
    throw new AttestError('Integrity token was rejected by Google.');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Play Integrity answered ${res.status}`);
  }
  const data = (await res.json()) as { tokenPayloadExternal?: Payload };
  return checkVerdict(data.tokenPayloadExternal ?? {}, opts.clientData, opts.config, now);
}
