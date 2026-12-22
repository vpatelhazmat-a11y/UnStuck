import { accountFor, deleteAccount, issueNonce, revokeApple, signIn, signOut } from './account';
import { countAiCall, withinCeiling } from './budget';
import { addCounts } from './counts';
import { getApp } from './get';
import { htmlResponse, privacyHtml, termsHtml } from './legal';
import {
  validateBreakdownRequest,
  validateCounts,
  validateProof,
  validateRegisterRequest,
  validateSortRequest,
  validateSignInRequest,
  validateSplitRequest,
  type AiResponse,
  type ChallengeResponse,
  type MeResponse,
  type TokenResponse,
  type Valid,
} from '@unstuck/shared';
import {
  breakdownCall,
  normalizeBreakdownResult,
  normalizeSortResult,
  normalizeSplitResult,
  providersFor,
  runAi,
  sortCall,
  splitCall,
  type RunMeta,
} from './ai/run';
import type { AiCall } from './ai/providers';
import { attestationMode, hooks as attestHooks, refreshNeedsProof, verifyProof } from './attest';
import { issueChallenge } from './attest/challenge';
import { intVar, type Env } from './env';
import { getConfig } from './flags';
import { BASE_HEADERS, HttpError, allowedOrigin, errorResponse, json, preflight, readJson, withCors } from './http';
import { handleRevenueCat, rcHooks, restLookup } from './revenuecat';
import { SPACE_PART_RE, SYNC_LIMITS, parseSyncBody } from './sync';
import { REFRESH_WINDOW_MS, TOKEN_TTL_MS, signToken, verifyToken, type TokenClaims } from './token';

export { UserVault } from './vault';
export { BackupSpace } from './space';
/** Test-only seams for device checks. */
export { attestHooks, rcHooks };

const AI_BODY_LIMIT = 16 * 1024;

interface Ctx {
  env: Env;
  req: Request;
  url: URL;
  now: number;
  log: Record<string, unknown>;
}

/* ---------------- auth ---------------- */

function tokenSecret(env: Env): string {
  const s = env.TOKEN_SECRET;
  if (!s || s.length < 32) throw new HttpError('internal', 'Server is not configured.');
  return s;
}

async function authenticate(c: Ctx, allowExpired = false): Promise<TokenClaims> {
  const h = c.req.headers.get('authorization') ?? '';
  const m = /^Bearer ([A-Za-z0-9_.-]+)$/.exec(h);
  if (!m) throw new HttpError('unauthorized', 'Missing device token.');
  let r = await verifyToken(m[1]!, tokenSecret(c.env), c.now);
  // After a rotation, phones holding a token from the old secret swap it at their next refresh instead of signing up again.
  const previous = c.env.TOKEN_SECRET_PREVIOUS;
  if (!r.ok && previous && previous.length >= 32) r = await verifyToken(m[1]!, previous, c.now);
  if (!r.ok) throw new HttpError('unauthorized', 'Invalid device token.');
  if (r.expired && (!allowExpired || c.now - r.claims.exp > REFRESH_WINDOW_MS)) throw new HttpError('unauthorized', 'Device token expired.');
  c.log.dev = r.claims.sub.slice(0, 6);
  return r.claims;
}

async function burstLimit(limiter: RateLimit, key: string, what: string): Promise<void> {
  try {
    const { success } = await limiter.limit({ key });
    if (!success) throw new HttpError('rate_limited', `Too many ${what} at once. Try again in a minute.`, { retryAfter: 60 });
  } catch (e) {
    if (e instanceof HttpError) throw e;
    // If the limiter itself fails, the strict daily quota still protects spend.
  }
}

async function issueToken(env: Env, sub: string, plat: TokenClaims['plat'], now: number): Promise<TokenResponse> {
  const exp = now + TOKEN_TTL_MS;
  return { token: await signToken({ sub, plat, iat: now, exp }, tokenSecret(env)), expiresAt: exp };
}

/* ---------------- handlers ---------------- */

async function challenge(c: Ctx): Promise<Response> {
  const ip = c.req.headers.get('cf-connecting-ip') ?? 'unknown';
  await burstLimit(c.env.API_RL, `ch:${ip}`, 'requests');
  const body: ChallengeResponse = await issueChallenge(tokenSecret(c.env), c.now);
  return json(body);
}

async function register(c: Ctx): Promise<Response> {
  const ip = c.req.headers.get('cf-connecting-ip') ?? 'unknown';
  await burstLimit(c.env.API_RL, `reg:${ip}`, 'sign-ups');
  const v = validateRegisterRequest(await readJson(c.req, 32 * 1024));
  if (!v.ok) throw new HttpError('bad_request', v.message);
  const { deviceId, platform, appVersion, proof } = v.value;
  const mode = attestationMode(c.env);
  const vault = c.env.VAULT.getByName(deviceId);
  if (proof && mode !== 'off') {
    if (proof.kind !== 'attestation') throw new HttpError('bad_request', 'Sign-up needs a full device attestation.');
    const binding = await verifyProof({ env: c.env, secret: tokenSecret(c.env), platform, purpose: 'register', deviceId, proof, binding: null, now: c.now });
    await vault.saveBinding(binding);
    c.log.att = binding.platform;
  } else if (mode === 'required') {
    throw new HttpError('attestation_required', 'This app needs a quick device check before it can use Pip’s AI.');
  }
  await vault.register(platform, appVersion, c.now);
  return json(await issueToken(c.env, deviceId, platform, c.now));
}

async function refresh(c: Ctx): Promise<Response> {
  const claims = await authenticate(c, true);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  let proofBody: unknown;
  if (c.req.headers.get('content-type')?.startsWith('application/json')) proofBody = ((await readJson(c.req, 32 * 1024)) as { proof?: unknown } | null)?.proof;
  const vault = c.env.VAULT.getByName(claims.sub);
  const binding = await vault.getBinding();
  if (refreshNeedsProof(c.env, claims.plat, binding, c.now)) {
    if (proofBody === undefined) throw new HttpError('attestation_required', 'A quick device check is needed to keep going.');
    const p = validateProof(proofBody);
    if (!p.ok) throw new HttpError('bad_request', p.message);
    const next = await verifyProof({
      env: c.env,
      secret: tokenSecret(c.env),
      platform: claims.plat,
      purpose: 'refresh',
      deviceId: claims.sub,
      proof: p.value,
      binding,
      now: c.now,
    });
    if (!(await vault.saveBinding(next))) throw new HttpError('attestation_required', 'That device check was already used. Please try again.');
    c.log.att = next.platform;
  }
  return json(await issueToken(c.env, claims.sub, claims.plat, c.now));
}

function limits(env: Env): [number, number] {
  return [intVar(env.FREE_DAILY_LIMIT, 5, 0, 1000), intVar(env.PRO_DAILY_LIMIT, 60, 0, 10000)];
}

async function me(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  const [free, pro] = limits(c.env);
  const r = await c.env.VAULT.getByName(claims.sub).quota(free, pro, c.now);
  const body: MeResponse = { pro: r.pro, quota: r.quota };
  return json(body);
}

/**
 * Called by the app right after a purchase or restore, so Pro (and the higher
 * AI allowance) starts immediately instead of waiting for the webhook.
 * The answer comes from RevenueCat's servers, never from the app.
 */
async function refreshPurchases(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, `rc:${claims.sub}`, 'purchase checks');
  const vault = c.env.VAULT.getByName(claims.sub);
  const lookup = restLookup(c.env);
  if (lookup) {
    let proUntil: number;
    try {
      proUntil = await lookup(claims.sub);
    } catch {
      throw new HttpError('internal', 'Could not reach the purchase service. Pro will switch on shortly.');
    }
    await vault.applyEntitlement(proUntil, c.now);
  }
  const [free, pro] = limits(c.env);
  const r = await vault.quota(free, pro, c.now);
  const body: MeResponse = { pro: r.pro, quota: r.quota };
  return json(body);
}

async function deleteMe(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  await c.env.VAULT.getByName(claims.sub).wipe();
  await signOut(c.env, claims.sub);
  return json({ ok: true });
}

/* ---------------- optional sign-in ---------------- */

async function accountNonce(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  return json(await issueNonce(tokenSecret(c.env), claims.sub, c.now));
}

async function accountSignIn(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, `signin:${claims.sub}`, 'sign-in attempts');
  const v = validateSignInRequest(await readJson(c.req, 16 * 1024));
  if (!v.ok) throw new HttpError('bad_request', v.message);
  c.log.prov = v.value.provider;
  return json(await signIn(c.env, tokenSecret(c.env), claims.sub, v.value.provider, v.value.idToken, v.value.nonce, c.now));
}

async function accountGet(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  return json(await accountFor(c.env, claims.sub));
}

async function accountSignOut(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  await signOut(c.env, claims.sub);
  return json({ signedIn: false });
}

async function accountDelete(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  // Optional body: { authorizationCode } from a fresh Sign in with Apple, so we can revoke it.
  let code: string | null = null;
  if (c.req.headers.get('content-type')) {
    const b = (await readJson(c.req, 4 * 1024)) as { authorizationCode?: unknown } | null;
    if (b && typeof b.authorizationCode === 'string' && /^[A-Za-z0-9._-]{10,1024}$/.test(b.authorizationCode)) code = b.authorizationCode;
  }
  const deleted = await deleteAccount(c.env, claims.sub);
  if (deleted && code) c.log.revoked = await revokeApple(c.env, code, c.now);
  return json({ signedIn: false });
}

async function ai<Req, Res>(
  c: Ctx,
  validate: (b: unknown) => Valid<Req>,
  build: (r: Req) => AiCall,
  normalize: (raw: unknown) => Res | null,
): Promise<Response> {
  const claims = await authenticate(c);
  const cfg = await getConfig(c.env, c.now);
  if (!cfg.aiEnabled || !(await withinCeiling(c.env, c.now)))
    throw new HttpError('ai_disabled', 'Pip’s brain is resting for a bit. Your list still works.', { retryAfter: 300 });
  await burstLimit(c.env.AI_RL, claims.sub, 'AI requests');
  const v = validate(await readJson(c.req, AI_BODY_LIMIT));
  if (!v.ok) throw new HttpError('bad_request', v.message);
  const providers = providersFor(c.env);

  const vault = c.env.VAULT.getByName(claims.sub);
  const [free, pro] = limits(c.env);
  const reservation = await vault.reserve(free, pro, c.now);
  if (!('useId' in reservation)) {
    throw new HttpError(
      'quota_exceeded',
      reservation.pro
        ? 'That’s the daily fair-use limit. It refills over the day.'
        : 'That’s today’s free AI help. It refills over the day, or go Pro for more.',
      {
        resetAt: reservation.quota.resetAt,
        retryAfter: reservation.quota.resetAt ? (reservation.quota.resetAt - c.now) / 1000 : 3600,
      },
    );
  }
  countAiCall(c.env, c.now);
  let out: { result: Res; meta: RunMeta };
  try {
    out = await runAi(providers, build(v.value), normalize);
  } catch (e) {
    // Failed AI calls never use up the user's allowance.
    await vault.release(reservation.useId);
    throw e;
  }
  c.log.via = out.meta.via;
  c.log.attempts = out.meta.attempts;
  if (out.meta.usage) c.log.tok = out.meta.usage;
  const body: AiResponse<Res> = { result: out.result, quota: reservation.quota, via: out.meta.via };
  return json(body);
}

/* ---------------- anonymous daily totals ---------------- */

/** Off until switched on in D1. The token only shows the report comes from the real app; whose it is isn't stored. */
async function counts(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  const body = await readJson(c.req, 4 * 1024);
  if (!(await getConfig(c.env, c.now)).countsEnabled) return json({ ok: false });
  const v = validateCounts(body, c.now);
  if (!v.ok) throw new HttpError('bad_request', v.message);
  // The request log would otherwise tie "this phone reported today" to a device prefix.
  delete c.log.dev;
  await addCounts(c.env, claims.plat, v.value);
  return json({ ok: true });
}

/* ---------------- encrypted backup and sync ---------------- */

function spaceAuth(body: unknown): { space: string; key: string } {
  const o = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  if (typeof o.space !== 'string' || !SPACE_PART_RE.test(o.space) || typeof o.key !== 'string' || !SPACE_PART_RE.test(o.key))
    throw new HttpError('bad_request', 'A backup id and key are required.');
  return { space: o.space, key: o.key };
}

/** The server keeps only a hash of the space key, so a copy of its storage cannot be used to write. */
async function keyHash(key: string): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`unstuck-space-key|${key}`)));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const spaceStub = (env: Env, space: string) => env.SPACES.getByName(`space:${space}`);

/**
 * Push encrypted changes and pull everything newer than `since`.
 * Writing (and creating a backup) needs Pro on this device; reading does not,
 * so someone whose subscription ended can still restore what they backed up.
 */
async function sync(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  const cfg = await getConfig(c.env, c.now);
  if (!cfg.syncEnabled) throw new HttpError('sync_disabled', 'Backup is switched off for a while. Everything is safe on your phone.', { retryAfter: 300 });
  const body = await readJson(c.req, SYNC_LIMITS.MAX_BODY_BYTES);
  const { space, key } = spaceAuth(body);
  const parsed = parseSyncBody(body, c.now);
  if (!parsed.ok) throw new HttpError('bad_request', parsed.message);
  const create = (body as Record<string, unknown>).create === true;
  if ((create || parsed.changes.length > 0) && !(await c.env.VAULT.getByName(claims.sub).isPro(c.now)))
    throw new HttpError('pro_required', 'Backup and sync are part of Lilypip Pro.');
  const r = await spaceStub(c.env, space).sync(await keyHash(key), create, parsed.since, JSON.stringify(parsed.changes), c.now);
  if (!r.ok) {
    if (r.code === 'full') throw new HttpError('too_large', 'This backup is full.');
    if (r.code === 'not_found') throw new HttpError('not_found', 'No backup matches this code. Check it and try again.');
    throw new HttpError('forbidden', 'This code does not open that backup.');
  }
  c.log.applied = r.applied;
  return new Response(`{"seq":${r.seq},"more":${r.more},"rows":${r.rowsJson}}`, { headers: BASE_HEADERS });
}

/** Delete a whole backup, for every phone that uses it. Needs the key, not Pro. */
async function deleteSpace(c: Ctx): Promise<Response> {
  const claims = await authenticate(c);
  await burstLimit(c.env.API_RL, claims.sub, 'requests');
  const { space, key } = spaceAuth(await readJson(c.req, 4096));
  const r = await spaceStub(c.env, space).erase(await keyHash(key));
  if (!r.ok) throw new HttpError('forbidden', 'This code does not open that backup.');
  return json({ ok: true });
}

function health(c: Ctx): Response {
  const e = c.env;
  const p = e.AI_PROVIDER === 'mock' ? 'mock' : e.ANTHROPIC_API_KEY ? 'anthropic' : 'not-configured';
  // Which pieces are configured (true/false only, never the values), so a deploy can be checked at a glance.
  const ready = {
    tokenSecret: Boolean(e.TOKEN_SECRET && e.TOKEN_SECRET.length >= 32),
    ai: p !== 'not-configured',
    purchasesWebhook: Boolean(e.REVENUECAT_WEBHOOK_AUTH),
    purchasesLookup: Boolean(e.REVENUECAT_API_KEY),
    devices: attestationMode(e),
    iosChecks: Boolean(e.APPLE_TEAM_ID && e.IOS_BUNDLE_ID),
    androidChecks: Boolean(e.ANDROID_PACKAGE && e.GOOGLE_SERVICE_ACCOUNT_JSON),
  };
  return json({
    ok: true,
    environment: e.ENVIRONMENT,
    ai: { provider: p, fallback: Boolean(e.AWS_ACCESS_KEY_ID && e.BEDROCK_REGION) },
    ready,
    time: c.now,
  });
}

/* ---------------- router ---------------- */

type Handler = (c: Ctx) => Promise<Response> | Response;

const ROUTES: Record<string, Handler> = {
  'GET /v1/health': health,
  'GET /v1/config': async (c) => json(await getConfig(c.env, c.now)),
  'GET /v1/device/challenge': challenge,
  'POST /v1/device/register': register,
  'POST /v1/device/refresh': refresh,
  'GET /v1/me': me,
  'DELETE /v1/me': deleteMe,
  'POST /v1/me/purchases': refreshPurchases,
  'GET /v1/account': accountGet,
  'GET /v1/account/nonce': accountNonce,
  'POST /v1/account/signin': accountSignIn,
  'POST /v1/account/signout': accountSignOut,
  'DELETE /v1/account': accountDelete,
  'POST /v1/ai/sort': (c) => ai(c, validateSortRequest, sortCall, normalizeSortResult),
  'POST /v1/ai/breakdown': (c) => ai(c, validateBreakdownRequest, breakdownCall, normalizeBreakdownResult),
  'POST /v1/ai/split': (c) => ai(c, validateSplitRequest, splitCall, normalizeSplitResult),
  'POST /v1/counts': counts,
  'POST /v1/sync': sync,
  'POST /v1/sync/delete': deleteSpace,
  'GET /privacy': async (c) => htmlResponse(privacyHtml(c.env, (await getConfig(c.env, c.now)).countsEnabled === true)),
  'GET /terms': (c) => htmlResponse(termsHtml(c.env)),
  'GET /get': async (c) => getApp(c.req, c.url, c.env),
  'POST /v1/webhooks/revenuecat': (c) => handleRevenueCat(c.req, c.env, undefined, c.now),
};

/** The whole API. Exported so tests can call it with a modified environment. */
export async function handleRequest(req: Request, env: Env): Promise<Response> {
  const started = Date.now();
  const url = new URL(req.url);
  const origin = allowedOrigin(req, env.ALLOWED_ORIGINS);
  const c: Ctx = { env, req, url, now: started, log: { rid: crypto.randomUUID().slice(0, 8), m: req.method, p: url.pathname } };

  if (req.method === 'OPTIONS') return preflight(origin);

  let res: Response;
  try {
    const handler = ROUTES[`${req.method} ${url.pathname}`];
    if (!handler) throw new HttpError('not_found', 'No such endpoint.');
    res = await handler(c);
  } catch (e) {
    if (e instanceof HttpError) {
      res = errorResponse(e);
    } else {
      // Log the error type only. Messages can contain user content.
      c.log.err = e instanceof Error ? e.name : 'unknown';
      res = errorResponse(new HttpError('internal', 'Something went wrong on our side.'));
    }
  }
  c.log.s = res.status;
  c.log.ms = Date.now() - started;
  console.log(JSON.stringify(c.log));
  return withCors(res, origin);
}

export default {
  fetch: (req: Request, env: Env) => handleRequest(req, env),
} satisfies ExportedHandler<Env>;
