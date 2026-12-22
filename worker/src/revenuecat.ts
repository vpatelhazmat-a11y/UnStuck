import { ID_RE } from '@unstuck/shared';
import type { Env } from './env';
import { HttpError, json, readJson } from './http';
import { sameSecret } from './lib/encoding';
import { FOREVER } from './vault';

/**
 * RevenueCat webhook: keeps each user's Pro status current.
 *
 * The app sets RevenueCat's app user id to the Lilypip device (or account) id,
 * so an event's app_user_id points straight at that user's UserVault.
 * When REVENUECAT_API_KEY is set (recommended), the handler asks RevenueCat for
 * the authoritative entitlement instead of trusting the event alone, which also
 * handles restores and transfers between devices correctly.
 */

export interface RcEvent {
  id: string;
  type: string;
  timestamp: number;
  /** Whose Pro status this event may change. Transfers name everyone involved instead of one user. */
  users: string[];
  /** The entitlements the event is about, when it says. */
  entitlements: string[] | null;
  /** When Pro ends, or null for a lifetime purchase. */
  expiresAt: number | null;
}

/** Returns epoch ms until which the user is Pro (0 = not Pro). Throws if RevenueCat cannot be reached. */
export type EntitlementLookup = (appUserId: string) => Promise<number>;

const TIMEOUT_MS = 8000;
/** Long enough to spot any repeat: RevenueCat gives up on a delivery within hours. */
const KEEP_EVENTS_MS = 90 * 24 * 60 * 60 * 1000;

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

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []);
const number = (value: unknown): number | null => (typeof value === 'number' ? value : null);

export function parseEvent(body: unknown): RcEvent {
  const event = isObject(body) ? body.event : null;
  if (!isObject(event)) throw new HttpError('bad_request', 'Missing event.');
  const { id, type, event_timestamp_ms: timestamp } = event;
  if (typeof id !== 'string' || !id || id.length > 128) throw new HttpError('bad_request', 'Missing event id.');
  if (typeof type !== 'string') throw new HttpError('bad_request', 'Missing event type.');
  if (typeof timestamp !== 'number') throw new HttpError('bad_request', 'Missing event_timestamp_ms.');

  const users = type === 'TRANSFER' ? [...strings(event.transferred_from), ...strings(event.transferred_to)] : strings([event.app_user_id]);
  if (!users.length) throw new HttpError('bad_request', 'The event names no user.');

  // While a failed payment is being retried, the store lets the person keep what they pay for a little longer.
  const expiresAt = number(event.expiration_at_ms);
  const graceUntil = number(event.grace_period_expiration_at_ms);
  return {
    id,
    type,
    timestamp,
    users: [...new Set(users)],
    entitlements: Array.isArray(event.entitlement_ids) ? strings(event.entitlement_ids) : null,
    expiresAt: expiresAt !== null && graceUntil !== null ? Math.max(expiresAt, graceUntil) : expiresAt,
  };
}

/** What the event alone says about Pro, or null when it says nothing. */
export function proUntilFromEvent(event: RcEvent, entitlement: string): number | null {
  if (event.type === 'EXPIRATION') return (event.entitlements ?? [entitlement]).includes(entitlement) ? 0 : null;
  if (!ACTIVE_TYPES.has(event.type) || !event.entitlements?.includes(entitlement)) return null;
  return event.expiresAt ?? FOREVER;
}

/** Test-only: replace the RevenueCat REST lookup. */
export const rcHooks = { lookup: undefined as EntitlementLookup | undefined };

interface RcEntitlement {
  /** Null for a lifetime purchase. */
  expires_date?: string | null;
  /** Set while a failed payment is being retried and the store still gives access. */
  grace_period_expires_date?: string | null;
}

export function proUntilFromEntitlement(entitlement: RcEntitlement | undefined): number {
  if (!entitlement) return 0;
  if (entitlement.expires_date == null) return FOREVER;
  const dates = [entitlement.expires_date, entitlement.grace_period_expires_date].map((date) => Date.parse(date ?? '')).filter(Number.isFinite);
  return Math.max(0, ...dates);
}

const entitlementName = (env: Env): string => env.RC_ENTITLEMENT || 'pro';

export function restLookup(env: Env): EntitlementLookup | null {
  if (rcHooks.lookup) return rcHooks.lookup;
  const key = env.REVENUECAT_API_KEY;
  if (!key) return null;
  return async (appUserId) => {
    const res = await fetch(`https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(appUserId)}`, {
      headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`RevenueCat answered ${res.status}`);
    }
    const data = (await res.json()) as { subscriber?: { entitlements?: Record<string, RcEntitlement> } };
    return proUntilFromEntitlement(data.subscriber?.entitlements?.[entitlementName(env)]);
  };
}

export async function handleRevenueCat(req: Request, env: Env, lookup: EntitlementLookup | null = restLookup(env), now = Date.now()): Promise<Response> {
  const expected = env.REVENUECAT_WEBHOOK_AUTH;
  if (!expected || !sameSecret(req.headers.get('authorization') ?? '', expected)) throw new HttpError('unauthorized', 'Bad webhook authorization.');

  const event = parseEvent(await readJson(req, 64 * 1024));
  const seen = await env.DB.prepare('SELECT 1 FROM rc_events WHERE id = ?').bind(event.id).first();
  if (seen) return json({ ok: true, duplicate: true });

  // People who bought before the app gave them a Lilypip id show up under RevenueCat's own ids. Those aren't ours to change.
  const deviceIds = event.users.filter((id) => ID_RE.test(id));
  let applied = 0;
  for (const deviceId of deviceIds) {
    if (lookup) {
      let proUntil: number;
      try {
        proUntil = await lookup(deviceId);
      } catch {
        // Tell RevenueCat to retry later instead of guessing.
        throw new HttpError('internal', 'Could not reach RevenueCat; please retry.');
      }
      // This is how things stand now, however old the event is.
      await env.VAULT.getByName(deviceId).applyEntitlement(proUntil, now);
      applied++;
      continue;
    }
    // A transfer has no dates of its own, so without the REST key it says nothing and nobody loses Pro on a guess.
    const proUntil = proUntilFromEvent(event, entitlementName(env));
    if (proUntil === null) continue;
    await env.VAULT.getByName(deviceId).applyEntitlement(proUntil, event.timestamp);
    applied++;
  }

  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO rc_events (id, app_user_id, type, event_ts, received_at) VALUES (?, ?, ?, ?, ?)').bind(
      event.id,
      event.users[0]!.slice(0, 128),
      event.type.slice(0, 64),
      event.timestamp,
      now,
    ),
    env.DB.prepare('DELETE FROM rc_events WHERE received_at < ?').bind(now - KEEP_EVENTS_MS),
  ]);
  return json({ ok: true, applied });
}
