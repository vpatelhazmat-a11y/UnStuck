import { intVar, type Env } from './env';
import { HttpError } from './http';
import { REFRESH_WINDOW_MS, verifyToken, type TokenClaims } from './token';

/** What every request handler gets. */
export interface Ctx {
  env: Env;
  req: Request;
  url: URL;
  now: number;
  /** One line per request, written when it ends. Never put anything a person typed in here. */
  log: Record<string, unknown>;
}

export type Handler = (c: Ctx) => Promise<Response> | Response;

const MIN_SECRET_LENGTH = 32;

export function tokenSecret(env: Env): string {
  const secret = env.TOKEN_SECRET;
  if (!secret || secret.length < MIN_SECRET_LENGTH) throw new HttpError('internal', 'Server is not configured.');
  return secret;
}

export async function authenticate(c: Ctx, options: { allowExpired?: boolean } = {}): Promise<TokenClaims> {
  const token = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(c.req.headers.get('authorization') ?? '')?.[1];
  if (!token) throw new HttpError('unauthorized', 'Missing device token.');

  let check = await verifyToken(token, tokenSecret(c.env), c.now);
  // After a rotation, phones holding a token from the old secret swap it at their next refresh instead of signing up again.
  const previous = c.env.TOKEN_SECRET_PREVIOUS;
  if (!check.ok && previous && previous.length >= MIN_SECRET_LENGTH) check = await verifyToken(token, previous, c.now);
  if (!check.ok) throw new HttpError('unauthorized', 'Invalid device token.');

  const refreshable = options.allowExpired === true && c.now - check.claims.exp <= REFRESH_WINDOW_MS;
  if (check.expired && !refreshable) throw new HttpError('unauthorized', 'Device token expired.');

  c.log.dev = check.claims.sub.slice(0, 6);
  return check.claims;
}

export async function burstLimit(limiter: RateLimit, key: string, what = 'requests'): Promise<void> {
  let allowed = true;
  try {
    allowed = (await limiter.limit({ key })).success;
  } catch {
    // If the limiter itself fails, the strict daily quota still protects spend.
  }
  if (!allowed) throw new HttpError('rate_limited', `Too many ${what} at once. Try again in a minute.`, { retryAfter: 60 });
}

/** The start of nearly every request: who is asking, and are they asking too fast? */
export async function requireDevice(c: Ctx): Promise<TokenClaims> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub);
  return claims;
}

export const vaultOf = (env: Env, deviceId: string) => env.VAULT.getByName(deviceId);

/** AI actions per rolling day. */
export const dailyLimits = (env: Env): { free: number; pro: number } => ({
  free: intVar(env.FREE_DAILY_LIMIT, 5, 0, 1000),
  pro: intVar(env.PRO_DAILY_LIMIT, 60, 0, 10_000),
});
