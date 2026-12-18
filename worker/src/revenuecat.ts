import { ID_RE } from '@unstuck/shared';
import type { Env } from './env';
import { HttpError, json, readJson } from './http';
import { FOREVER } from './vault';

/**
 * RevenueCat webhook: keeps each user's Pro status current.
 *
 * The app sets RevenueCat's app user id to the Unstuck device (or account) id,
 * so an event's app_user_id points straight at that user's UserVault.
 * When REVENUECAT_API_KEY is set (recommended), the handler asks RevenueCat for
 * the authoritative entitlement instead of trusting the event alone, which also
 * handles restores and transfers between devices correctly.
 */

interface RcEvent {
  id: string;
  type: string;
  app_user_id: string;
  original_app_user_id?: string;
  entitlement_ids?: string[] | null;
  expiration_at_ms?: number | null;
  event_timestamp_ms: number;
  transferred_from?: string[];
  transferred_to?: string[];
}

/** Returns epoch ms until which the user is Pro (0 = not Pro). Throws if RevenueCat cannot be reached. */
export type EntitlementLookup = (appUserId: string) => Promise<number>;

const ACTIVE_TYPES = new Set([
  'INITIAL_PURCHASE',
  'RENEWAL',
  'PRODUCT_CHANGE',
  'UNCANCELLATION',
  'NON_RENEWING_PURCHASE',
  'SUBSCRIPTION_EXTENDED',
  'TEMPORARY_ENTITLEMENT_GRANT',
  'CANCELLATION',
  'BILLING_ISSUE',
]);

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length ^ eb.length;
  for (let i = 0; i < Math.max(ea.length, eb.length); i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

function parseEvent(body: unknown): RcEvent {
  const ev = (body as { event?: unknown } | null)?.event as Record<string, unknown> | undefined;
  if (!ev || typeof ev !== 'object') throw new HttpError('bad_request', 'Missing event.');
  if (typeof ev.id !== 'string' || !ev.id || ev.id.length > 128) throw new HttpError('bad_request', 'Missing event id.');
  if (typeof ev.type !== 'string') throw new HttpError('bad_request', 'Missing event type.');
  if (typeof ev.app_user_id !== 'string') throw new HttpError('bad_request', 'Missing app_user_id.');
  if (typeof ev.event_timestamp_ms !== 'number') throw new HttpError('bad_request', 'Missing event_timestamp_ms.');
  const strArr = (v: unknown): string[] | undefined => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined);
  return {
    id: ev.id,
    type: ev.type,
    app_user_id: ev.app_user_id,
    ...(typeof ev.original_app_user_id === 'string' ? { original_app_user_id: ev.original_app_user_id } : {}),
    entitlement_ids: strArr(ev.entitlement_ids) ?? null,
    expiration_at_ms: typeof ev.expiration_at_ms === 'number' ? ev.expiration_at_ms : null,
    event_timestamp_ms: ev.event_timestamp_ms,
    ...(strArr(ev.transferred_from) ? { transferred_from: strArr(ev.transferred_from)! } : {}),
    ...(strArr(ev.transferred_to) ? { transferred_to: strArr(ev.transferred_to)! } : {}),
  };
}

/** What the event alone says about Pro, or null when it says nothing. */
export function proUntilFromEvent(ev: RcEvent, entitlement: string): number | null {
  if (ev.type === 'EXPIRATION') return (ev.entitlement_ids ?? [entitlement]).includes(entitlement) ? 0 : null;
  if (!ACTIVE_TYPES.has(ev.type)) return null;
  if (!(ev.entitlement_ids ?? []).includes(entitlement)) return null;
  return ev.expiration_at_ms ?? FOREVER;
}

/** Test-only: replace the RevenueCat REST lookup. */
export const rcHooks = { lookup: undefined as EntitlementLookup | undefined };

export function restLookup(env: Env): EntitlementLookup | null {
  if (rcHooks.lookup) return rcHooks.lookup;
  const key = env.REVENUECAT_API_KEY;
  if (!key) return null;
  const entitlement = env.RC_ENTITLEMENT || 'pro';
  return async (appUserId) => {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
      headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`RevenueCat answered ${res.status}`);
    }
    const data = (await res.json()) as { subscriber?: { entitlements?: Record<string, { expires_date?: string | null }> } };
    const ent = data.subscriber?.entitlements?.[entitlement];
    if (!ent) return 0;
    if (ent.expires_date == null) return FOREVER;
    const t = Date.parse(ent.expires_date);
    return Number.isFinite(t) ? t : 0;
  };
}

export async function handleRevenueCat(req: Request, env: Env, lookup: EntitlementLookup | null = restLookup(env), now = Date.now()): Promise<Response> {
  const expected = env.REVENUECAT_WEBHOOK_AUTH;
  const got = req.headers.get('authorization') ?? '';
  if (!expected || !timingSafeEqual(got, expected)) throw new HttpError('unauthorized', 'Bad webhook authorization.');

  const ev = parseEvent(await readJson(req, 64 * 1024));
  const seen = await env.DB.prepare('SELECT 1 FROM rc_events WHERE id = ?').bind(ev.id).first();
  if (seen) return json({ ok: true, duplicate: true });

  const entitlement = env.RC_ENTITLEMENT || 'pro';
  const ids = new Set<string>(ev.type === 'TRANSFER' ? [...(ev.transferred_from ?? []), ...(ev.transferred_to ?? [])] : [ev.app_user_id]);
  const targets = [...ids].filter((id) => ID_RE.test(id));

  let applied = 0;
  for (const id of targets) {
    let proUntil: number | null;
    if (lookup) {
      try {
        proUntil = await lookup(id);
      } catch {
        // Tell RevenueCat to retry later instead of guessing.
        throw new HttpError('internal', 'Could not reach RevenueCat; please retry.');
      }
    } else if (ev.type === 'TRANSFER') {
      // Without the REST key a transfer cannot be resolved safely; RevenueCat will
      // send the follow-up purchase events. Never strip Pro on a guess.
      proUntil = null;
    } else {
      proUntil = proUntilFromEvent(ev, entitlement);
    }
    if (proUntil === null) continue;
    await env.VAULT.getByName(id).applyEntitlement(proUntil, ev.event_timestamp_ms);
    applied++;
  }

  await env.DB.prepare('INSERT OR IGNORE INTO rc_events (id, app_user_id, type, event_ts, received_at) VALUES (?, ?, ?, ?, ?)')
    .bind(ev.id, ev.app_user_id.slice(0, 128), ev.type.slice(0, 64), ev.event_timestamp_ms, now)
    .run();
  return json({ ok: true, applied });
}
