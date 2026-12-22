import type { ConfigResponse } from '@unstuck/shared';
import type { Env } from './env';

/**
 * Remote switches, stored in D1 so they can be flipped in seconds without a
 * deploy (see docs/RUNBOOK.md). Cached in memory for a minute, and if D1 is
 * unreachable the last known values (or safe defaults) are used, so a D1
 * problem never takes the API down.
 */
const TTL_MS = 60_000;
let cache: { at: number; values: Record<string, string> } | null = null;

export function resetFlagCache(): void {
  cache = null;
}

async function loadFlags(env: Env, now: number): Promise<Record<string, string>> {
  if (cache && now - cache.at < TTL_MS) return cache.values;
  try {
    const { results } = await env.DB.prepare('SELECT key, value FROM flags').all<{ key: string; value: string }>();
    const values: Record<string, string> = {};
    for (const r of results) values[r.key] = r.value;
    cache = { at: now, values };
    return values;
  } catch {
    // Keep serving the last good values; retry D1 after a short pause.
    if (cache) {
      cache = { at: now - TTL_MS + 10_000, values: cache.values };
      return cache.values;
    }
    return {};
  }
}

/** One switch by name, or null when it isn't set. */
export async function flag(env: Env, key: string, now = Date.now()): Promise<string | null> {
  return (await loadFlags(env, now))[key] ?? null;
}

export async function getConfig(env: Env, now = Date.now()): Promise<ConfigResponse> {
  const f = await loadFlags(env, now);
  const banner = (f.banner ?? '').trim();
  return {
    aiEnabled: env.AI_ENABLED !== 'false' && f.ai_enabled !== 'false',
    syncEnabled: f.sync_enabled === 'true',
    banner: banner ? banner.slice(0, 200) : null,
    countsEnabled: f.counts_enabled === 'true',
    minAppVersion: f.min_app_version || env.MIN_APP_VERSION || '0.0.0',
  };
}
