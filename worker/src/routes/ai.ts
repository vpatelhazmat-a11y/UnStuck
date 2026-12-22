import { validateBreakdownRequest, validateSortRequest, validateSplitRequest, type AiResponse, type Valid } from '@unstuck/shared';
import type { AiCall } from '../ai/providers';
import {
  breakdownCall,
  normalizeBreakdownResult,
  normalizeSortResult,
  normalizeSplitResult,
  providersFor,
  runAi,
  sortCall,
  splitCall,
  type AiAnswer,
} from '../ai/run';
import { countAiCall, withinCeiling } from '../budget';
import { authenticate, burstLimit, dailyLimits, vaultOf, type Ctx, type Handler } from '../context';
import { getConfig } from '../flags';
import { HttpError, json, readJson } from '../http';
import type { ReserveResult } from '../vault';

/** The three things Pip's AI does. They differ only in what they check, ask and accept. */

const BODY_LIMIT = 16 * 1024;

interface Action<Request, Result> {
  validate: (body: unknown) => Valid<Request>;
  call: (request: Request) => AiCall;
  normalize: (raw: unknown) => Result | null;
}

function quotaError({ pro, quota }: ReserveResult, now: number): HttpError {
  return new HttpError(
    'quota_exceeded',
    pro ? 'That’s the daily fair-use limit. It refills over the day.' : 'That’s today’s free AI help. It refills over the day, or go Pro for more.',
    { resetAt: quota.resetAt, retryAfter: quota.resetAt ? (quota.resetAt - now) / 1000 : 3600 },
  );
}

function aiHandler<Request, Result>(action: Action<Request, Result>): Handler {
  return async (c: Ctx) => {
    const { sub: deviceId } = await authenticate(c);
    const { aiEnabled } = await getConfig(c.env, c.now);
    if (!aiEnabled || !(await withinCeiling(c.env, c.now)))
      throw new HttpError('ai_disabled', 'Pip’s brain is resting for a bit. Your list still works.', { retryAfter: 300 });
    await burstLimit(c.env.AI_RL, deviceId, 'AI requests');
    const request = action.validate(await readJson(c.req, BODY_LIMIT));
    if (!request.ok) throw new HttpError('bad_request', request.message);
    const providers = providersFor(c.env);

    const vault = vaultOf(c.env, deviceId);
    const limits = dailyLimits(c.env);
    const reservation = await vault.reserve(limits.free, limits.pro, c.now);
    if (!reservation.ok) throw quotaError(reservation, c.now);
    countAiCall(c.env, c.now);

    let answer: AiAnswer<Result>;
    try {
      answer = await runAi(providers, action.call(request.value), action.normalize);
    } catch (e) {
      // Failed AI calls never use up the person's allowance.
      await vault.release(reservation.useId);
      throw e;
    }
    c.log.via = answer.meta.via;
    c.log.attempts = answer.meta.attempts;
    if (answer.meta.usage) c.log.tok = answer.meta.usage;
    const body: AiResponse<Result> = { result: answer.result, quota: reservation.quota, via: answer.meta.via };
    return json(body);
  };
}

export const sort = aiHandler({ validate: validateSortRequest, call: sortCall, normalize: normalizeSortResult });
export const breakdown = aiHandler({ validate: validateBreakdownRequest, call: breakdownCall, normalize: normalizeBreakdownResult });
export const split = aiHandler({ validate: validateSplitRequest, call: splitCall, normalize: normalizeSplitResult });
