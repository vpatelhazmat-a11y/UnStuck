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
import { mockProvider } from './mock';
import { MAX_TOKENS, SORT_SCHEMA, STEPS_SCHEMA, breakdownMessage, sortMessage, splitMessage } from './prompts';
import { ProviderError, anthropicProvider, bedrockProvider, type AiCall, type Failure, type Provider, type Usage } from './providers';

const TIMEOUT_MS = 9_000;
/** Only try the primary a second time when the first try failed this fast. */
const RETRY_WITHIN_MS = 3_000;

export interface RunMeta {
  via: 'primary' | 'fallback' | 'mock';
  usage: Usage | null;
  attempts: number;
}

export interface AiAnswer<T> {
  result: T;
  meta: RunMeta;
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

const RETRYABLE: ReadonlySet<Failure> = new Set(['busy', 'garbled']);
/** Failures that say something about the provider's health, as opposed to this one question. */
const OUTAGES: ReadonlySet<Failure> = new Set(['busy', 'timeout', 'rejected']);

const failureOf = (e: unknown): Failure => (e instanceof ProviderError ? e.failure : 'busy');

/** A short random pause, so phones that failed together don't all come back together. */
const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 200 + Math.random() * 400));

/**
 * Ask the model and check the answer. The primary gets one quick retry when
 * that could help, then the fallback provider has a go. Throws
 * HttpError('ai_unavailable') when nobody gave a usable answer; the app then
 * uses its own offline steps.
 */
export async function runAi<T>(
  providers: Providers,
  call: AiCall,
  normalize: (raw: unknown) => T | null,
  breaker: CircuitBreaker = primaryBreaker,
  now: () => number = Date.now,
): Promise<AiAnswer<T>> {
  const { primary, fallback, mock } = providers;
  let attempts = 0;
  const ask = async (provider: Provider, via: RunMeta['via']): Promise<AiAnswer<T>> => {
    attempts++;
    const { json, usage } = await provider(call, AbortSignal.timeout(TIMEOUT_MS));
    const result = normalize(json);
    if (result === null) throw new ProviderError('Model output did not match the expected shape.', 'garbled');
    return { result, meta: { via, usage, attempts } };
  };

  let failure: Failure = 'busy';
  if (primary) {
    const started = now();
    const mayRetry = (): boolean => attempts < 2 && RETRYABLE.has(failure) && now() - started < RETRY_WITHIN_MS;
    while (!breaker.isOpen(now()) && (attempts === 0 || mayRetry())) {
      if (attempts > 0) await pause();
      try {
        const answer = await ask(primary, mock ? 'mock' : 'primary');
        breaker.record(true, now());
        return answer;
      } catch (e) {
        failure = failureOf(e);
        breaker.record(!OUTAGES.has(failure), now());
      }
    }
  }

  // The fallback runs the same model, so it would decline the same question.
  if (fallback && failure !== 'declined') {
    try {
      return await ask(fallback, 'fallback');
    } catch {
      // Reported below, the same way as when there is no fallback.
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
  return r && (r.concern || r.steps.length >= LIMITS.SPLIT_MIN) ? r : null;
};
