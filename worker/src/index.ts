import type { Ctx, Handler } from './context';
import type { Env } from './env';
import { getConfig } from './flags';
import { getApp } from './get';
import { HttpError, allowedOrigin, errorResponse, preflight, withCors } from './http';
import { htmlResponse, privacyHtml, termsHtml } from './legal';
import { handleRevenueCat } from './revenuecat';
import * as account from './routes/account';
import * as ai from './routes/ai';
import * as backup from './routes/backup';
import * as device from './routes/device';
import * as me from './routes/me';
import * as status from './routes/status';

export { BackupSpace } from './space';
export { UserVault } from './vault';

const ROUTES: Record<string, Handler> = {
  'GET /v1/health': status.health,
  'GET /v1/config': status.config,
  'POST /v1/counts': status.counts,

  'GET /v1/device/challenge': device.challenge,
  'POST /v1/device/register': device.register,
  'POST /v1/device/refresh': device.refresh,

  'GET /v1/me': me.me,
  'DELETE /v1/me': me.deleteMe,
  'POST /v1/me/purchases': me.refreshPurchases,

  'GET /v1/account': account.getAccount,
  'DELETE /v1/account': account.deleteAccount,
  'GET /v1/account/nonce': account.getNonce,
  'POST /v1/account/signin': account.signIn,
  'POST /v1/account/signout': account.signOut,

  'POST /v1/ai/sort': ai.sort,
  'POST /v1/ai/breakdown': ai.breakdown,
  'POST /v1/ai/split': ai.split,

  'POST /v1/sync': backup.sync,
  'POST /v1/sync/delete': backup.deleteBackup,

  'POST /v1/webhooks/revenuecat': (c) => handleRevenueCat(c.req, c.env, undefined, c.now),

  'GET /privacy': async (c) => htmlResponse(privacyHtml(c.env, (await getConfig(c.env, c.now)).countsEnabled === true)),
  'GET /terms': (c) => htmlResponse(termsHtml(c.env)),
  'GET /get': (c) => getApp(c.req, c.url, c.env),
};

async function route(c: Ctx): Promise<Response> {
  // Link checkers, the stores' own included, often ask with HEAD: the same answer without a body.
  const isHead = c.req.method === 'HEAD';
  const handler = ROUTES[`${isHead ? 'GET' : c.req.method} ${c.url.pathname}`];
  if (!handler) throw new HttpError('not_found', 'No such endpoint.');
  const res = await handler(c);
  return isHead ? new Response(null, res) : res;
}

/** The whole API. Exported so tests can call it with a modified environment. */
export async function handleRequest(req: Request, env: Env): Promise<Response> {
  const now = Date.now();
  const url = new URL(req.url);
  const origin = allowedOrigin(req, env.ALLOWED_ORIGINS);
  if (req.method === 'OPTIONS') return preflight(origin);

  const c: Ctx = { env, req, url, now, log: { rid: crypto.randomUUID().slice(0, 8), m: req.method, p: url.pathname } };
  let res: Response;
  try {
    res = await route(c);
  } catch (e) {
    // Log the error type only. Messages can contain what someone typed.
    if (!(e instanceof HttpError)) c.log.err = e instanceof Error ? e.name : 'unknown';
    res = errorResponse(e instanceof HttpError ? e : new HttpError('internal', 'Something went wrong on our side.'));
  }
  c.log.s = res.status;
  c.log.ms = Date.now() - now;
  // oxlint-disable-next-line no-console -- one line per request, with no user text. See docs/RUNBOOK.md.
  console.log(JSON.stringify(c.log));
  return withCors(res, origin);
}

export default { fetch: handleRequest } satisfies ExportedHandler<Env>;
