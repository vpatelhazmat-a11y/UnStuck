import { waitUntil } from 'cloudflare:workers';
import { intVar, type Env } from './env';
import { flag } from './flags';

/**
 * A ceiling on AI calls per day for everyone together. Each device already has
 * its own allowance; this is the backstop for the day thousands of new devices
 * turn up at once. The number is AI_DAILY_CEILING, or the `ai_daily_ceiling`
 * flag in D1, which works within a minute and needs no deploy. 0 means no ceiling.
 *
 * Counting happens after the answer has gone out, so it never slows anyone
 * down. Each running copy of the Worker remembers the last total it saw, so the
 * ceiling can be passed by a few calls, never by many. If D1 can't be reached,
 * calls go ahead: the per-device allowance and the spend limit at Anthropic
 * still hold.
 */
const MAX = 100_000_000;
const RECHECK_MS = 60_000;

let seen: { day: string; calls: number; at: number } | null = null;

export function resetBudgetCache(): void {
  seen = null;
}

const dayOf = (now: number): string => new Date(now).toISOString().slice(0, 10);

async function ceilingFor(env: Env, now: number): Promise<number> {
  return intVar((await flag(env, 'ai_daily_ceiling', now)) ?? undefined, intVar(env.AI_DAILY_CEILING, 0, 0, MAX), 0, MAX);
}

/** May one more AI call go out today? */
export async function withinCeiling(env: Env, now: number): Promise<boolean> {
  const ceiling = await ceilingFor(env, now);
  const day = dayOf(now);
  if (!ceiling || seen?.day !== day || seen.calls < ceiling) return true;
  if (now - seen.at > RECHECK_MS) {
    try {
      const row = await env.DB.prepare('SELECT calls FROM ai_daily WHERE day = ?').bind(day).first<{ calls: number }>();
      seen = { day, calls: row?.calls ?? 0, at: now };
    } catch {
      return true;
    }
  }
  return seen.calls < ceiling;
}

/** Add one AI call to today's total, in the background. */
export function countAiCall(env: Env, now: number): void {
  const day = dayOf(now);
  waitUntil(
    (async () => {
      try {
        const row = await env.DB.prepare('INSERT INTO ai_daily (day, calls) VALUES (?1, 1) ON CONFLICT (day) DO UPDATE SET calls = calls + 1 RETURNING calls')
          .bind(day)
          .first<{ calls: number }>();
        const calls = row?.calls ?? 0;
        seen = { day, calls, at: now };
        const ceiling = await ceilingFor(env, now);
        // Once each, so an alert on these lines doesn't repeat all day.
        // oxlint-disable-next-line no-console
        if (ceiling && (calls === Math.ceil(ceiling * 0.8) || calls === ceiling)) console.warn(JSON.stringify({ alert: 'ai_ceiling', calls, ceiling }));
      } catch {
        // Losing a count is better than losing an answer.
      }
    })(),
  );
}
