import {
  LIMITS,
  normalizeSort,
  normalizeSteps,
  type BreakdownRequest,
  type SortRequest,
  type SortResult,
  type SplitRequest,
  type StepsResult,
} from '@unstuck/shared';
import { isProduction, type Env } from '../env';
import { HttpError } from '../http';
import { primaryBreaker, type CircuitBreaker } from './breaker';
import { MAX_TOKENS, SORT_SCHEMA, STEPS_SCHEMA, breakdownMessage, sortMessage, splitMessage } from './prompts';
import { ProviderError, anthropicProvider, bedrockProvider, mockProvider, type AiCall, type Provider, type Usage } from './providers';

export const PRIMARY_TIMEOUT_MS = 9_000;
export const FALLBACK_TIMEOUT_MS = 9_000;

export interface RunMeta {
  via: 'primary' | 'fallback' | 'mock';
  usage: Usage | null;
  attempts: number;
}

export interface Providers {
  primary: Provider | null;
  fallback: Provider | null;
  mock: boolean;
}

export function providersFor(env: Env): Providers {
  if (env.AI_PROVIDER === 'mock') {
    if (isProduction(env)) throw new HttpError('internal', 'The mock AI provider cannot run in production.');
    return { primary: mockProvider(), fallback: null, mock: true };
  }
  return { primary: anthropicProvider(env), fallback: bedrockProvider(env), mock: false };
}

const jitter = (): Promise<void> => new Promise((r) => setTimeout(r, 200 + Math.random() * 400));

/**
 * Ask the model, validating the answer. Order: primary, one retry if the
 * failure is worth retrying and time allows, then the fallback provider.
 * Throws HttpError('ai_unavailable') when nothing produced a usable answer.
 */
export async function runAi<T>(
  providers: Providers,
  call: AiCall,
  normalize: (raw: unknown) => T | null,
  breaker: CircuitBreaker = primaryBreaker,
  now: () => number = Date.now,
): Promise<{ result: T; meta: RunMeta }> {
  let attempts = 0;
  const attempt = async (p: Provider, timeoutMs: number): Promise<{ result: T; usage: Usage | null }> => {
    attempts++;
    const out = await p(call, AbortSignal.timeout(timeoutMs));
    const result = normalize(out.json);
    if (result === null) throw new ProviderError('Model output did not match the expected shape.', true);
    return { result, usage: out.usage };
  };

  if (providers.primary && !breaker.isOpen(now())) {
    const started = now();
    try {
      const r = await attempt(providers.primary, PRIMARY_TIMEOUT_MS);
      breaker.record(true, now());
      return { result: r.result, meta: { via: providers.mock ? 'mock' : 'primary', usage: r.usage, attempts } };
    } catch (e) {
      breaker.record(false, now());
      const err = e instanceof ProviderError ? e : new ProviderError('Unexpected AI error.', true);
      const timedOut = /timed out/.test(err.message);
      const elapsed = now() - started;
      if (err.retryable && !timedOut && elapsed < 3_000 && !breaker.isOpen(now())) {
        await jitter();
        try {
          const r = await attempt(providers.primary, PRIMARY_TIMEOUT_MS);
          breaker.record(true, now());
          return { result: r.result, meta: { via: providers.mock ? 'mock' : 'primary', usage: r.usage, attempts } };
        } catch {
          breaker.record(false, now());
        }
      }
    }
  }

  if (providers.fallback) {
    try {
      const r = await attempt(providers.fallback, FALLBACK_TIMEOUT_MS);
      return { result: r.result, meta: { via: 'fallback', usage: r.usage, attempts } };
    } catch {
      /* fall through */
    }
  }

  throw new HttpError('ai_unavailable', 'Pip’s brain is offline right now. Your list still works, and you can add steps by hand.', { retryAfter: 30 });
}

/* ---------------- the three AI actions ---------------- */

export function sortCall(req: SortRequest): AiCall {
  return { kind: 'sort', user: sortMessage(req), schema: SORT_SCHEMA, maxTokens: MAX_TOKENS.sort };
}

export function breakdownCall(req: BreakdownRequest): AiCall {
  return { kind: 'breakdown', user: breakdownMessage(req), schema: STEPS_SCHEMA, maxTokens: MAX_TOKENS.breakdown };
}

export function splitCall(req: SplitRequest): AiCall {
  return { kind: 'split', user: splitMessage(req), schema: STEPS_SCHEMA, maxTokens: MAX_TOKENS.split };
}

export const normalizeSortResult = (raw: unknown): SortResult | null => normalizeSort(raw);
export const normalizeBreakdownResult = (raw: unknown): StepsResult | null => normalizeSteps(raw, LIMITS.STEPS_MAX);
export const normalizeSplitResult = (raw: unknown): StepsResult | null => {
  const r = normalizeSteps(raw, LIMITS.SPLIT_MAX);
  return r && r.steps.length >= LIMITS.SPLIT_MIN ? r : null;
};
