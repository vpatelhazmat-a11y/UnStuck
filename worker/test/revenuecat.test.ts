import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import type { Env } from '../src/env';
import { handleRevenueCat, parseEvent, proUntilFromEntitlement, proUntilFromEvent, rcHooks } from '../src/revenuecat';
import { FOREVER } from '../src/vault';
import { call, newDeviceId, registerDevice } from './helpers';

const AUTH = { authorization: 'Bearer rc-test-auth' };
let evN = 0;
const event = (over: Record<string, unknown>) => ({
  api_version: '1.0',
  event: {
    id: `evt_${Date.now()}_${evN++}`,
    type: 'INITIAL_PURCHASE',
    entitlement_ids: ['pro'],
    event_timestamp_ms: Date.now(),
    expiration_at_ms: Date.now() + 30 * 864e5,
    ...over,
  },
});

/** As RevenueCat sends it: a transfer names both sides, and has no app_user_id, entitlements or dates. */
const transfer = (from: string, to: string) => ({
  api_version: '1.0',
  event: {
    id: `evt_${Date.now()}_${evN++}`,
    type: 'TRANSFER',
    event_timestamp_ms: Date.now(),
    store: 'APP_STORE',
    transferred_from: [from],
    transferred_to: [to],
  },
});

const send = (body: unknown, headers: Record<string, string> = AUTH) => call('POST', '/v1/webhooks/revenuecat', { body, headers });
const isPro = async (token: string) => (await call('GET', '/v1/me', { token })).body.pro as boolean;

describe('RevenueCat webhook', () => {
  it('rejects requests without the shared secret', async () => {
    expect((await send(event({ app_user_id: newDeviceId() }), {})).status).toBe(401);
    expect((await send(event({ app_user_id: newDeviceId() }), { authorization: 'Bearer wrong' })).status).toBe(401);
  });

  it('turns Pro on for a purchase and off on expiration', async () => {
    const { deviceId, token } = await registerDevice();
    expect(await isPro(token)).toBe(false);
    expect((await send(event({ app_user_id: deviceId }))).status).toBe(200);
    expect(await isPro(token)).toBe(true);
    await send(event({ app_user_id: deviceId, type: 'EXPIRATION', event_timestamp_ms: Date.now() + 1000 }));
    expect(await isPro(token)).toBe(false);
  });

  it('treats a lifetime purchase as forever', async () => {
    const { deviceId, token } = await registerDevice();
    await send(event({ app_user_id: deviceId, type: 'NON_RENEWING_PURCHASE', expiration_at_ms: null }));
    expect(await isPro(token)).toBe(true);
  });

  it('ignores duplicate deliveries and out-of-order events', async () => {
    const { deviceId, token } = await registerDevice();
    const purchase = event({ app_user_id: deviceId, event_timestamp_ms: Date.now() });
    await send(purchase);
    const again = await send(purchase);
    expect(again.body).toEqual({ ok: true, duplicate: true });
    // An older expiration arriving late must not remove the newer purchase.
    await send(event({ app_user_id: deviceId, type: 'EXPIRATION', event_timestamp_ms: Date.now() - 60_000 }));
    expect(await isPro(token)).toBe(true);
  });

  it('ignores ids that are not Lilypip device ids', async () => {
    const r = await send(event({ app_user_id: '$RCAnonymousID:abc' }));
    expect(r.body).toEqual({ ok: true, applied: 0 });
  });

  it('never strips Pro on a transfer it cannot verify', async () => {
    const { deviceId, token } = await registerDevice();
    await send(event({ app_user_id: deviceId }));
    expect((await send(transfer(deviceId, newDeviceId()))).body).toEqual({ ok: true, applied: 0 });
    expect(await isPro(token)).toBe(true);
  });

  it('keeps Pro on while the store retries a failed payment', async () => {
    const { deviceId, token } = await registerDevice();
    const hour = 36e5;
    await send(
      event({ app_user_id: deviceId, type: 'BILLING_ISSUE', expiration_at_ms: Date.now() - hour, grace_period_expiration_at_ms: Date.now() + 24 * hour }),
    );
    expect(await isPro(token)).toBe(true);
  });

  it('says what is missing from an event it cannot use', async () => {
    expect((await send({ hello: 1 })).status).toBe(400);
    expect((await send(event({ app_user_id: undefined }))).status).toBe(400);
    expect((await send({ event: { id: 'e1', type: 'TRANSFER', event_timestamp_ms: 1 } })).status).toBe(400);
  });

  it('forgets old deliveries', async () => {
    await env.DB.prepare("INSERT INTO rc_events VALUES ('evt_old', 'someone', 'RENEWAL', 1, 1)").run();
    await send(event({ app_user_id: newDeviceId() }));
    expect(await env.DB.prepare("SELECT 1 FROM rc_events WHERE id = 'evt_old'").first()).toBeNull();
  });
});

describe('RevenueCat webhook with REST lookup', () => {
  const request = (body: unknown) =>
    new Request('https://api.test/v1/webhooks/revenuecat', {
      method: 'POST',
      headers: { ...AUTH, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('uses RevenueCat as the source of truth, including transfers', async () => {
    const a = await registerDevice();
    const b = await registerDevice();
    await env.VAULT.getByName(a.deviceId).applyEntitlement(FOREVER, Date.now() - 1000);
    const truth: Record<string, number> = { [a.deviceId]: 0, [b.deviceId]: Date.now() + 864e5 };
    const res = await handleRevenueCat(request(transfer(a.deviceId, b.deviceId)), env as Env, async (id) => truth[id] ?? 0);
    expect(res.status).toBe(200);
    expect(await isPro(a.token)).toBe(false);
    expect(await isPro(b.token)).toBe(true);
  });

  it('believes RevenueCat now over an earlier check, even when the event is older than that check', async () => {
    const { deviceId, token } = await registerDevice();
    rcHooks.lookup = async () => 0;
    try {
      await call('POST', '/v1/me/purchases', { token });
    } finally {
      rcHooks.lookup = undefined;
    }
    const purchase = event({ app_user_id: deviceId, event_timestamp_ms: Date.now() - 60_000 });
    await handleRevenueCat(request(purchase), env as Env, async () => Date.now() + 864e5);
    expect(await isPro(token)).toBe(true);
  });

  it('asks RevenueCat to retry when the lookup fails, and does not record the event', async () => {
    const { deviceId } = await registerDevice();
    const body = event({ app_user_id: deviceId });
    await expect(
      handleRevenueCat(request(body), env as Env, async () => {
        throw new Error('down');
      }),
    ).rejects.toMatchObject({ code: 'internal' });
    const seen = await env.DB.prepare('SELECT 1 FROM rc_events WHERE id = ?').bind(body.event.id).first();
    expect(seen).toBeNull();
  });
});

describe('proUntilFromEvent', () => {
  const proUntil = (over: Record<string, unknown>) => proUntilFromEvent(parseEvent(event({ app_user_id: 'someone', ...over })), 'pro');
  it('maps event types', () => {
    expect(proUntil({ type: 'RENEWAL', expiration_at_ms: 5 })).toBe(5);
    expect(proUntil({ type: 'CANCELLATION', expiration_at_ms: 9 })).toBe(9);
    expect(proUntil({ type: 'NON_RENEWING_PURCHASE', expiration_at_ms: null })).toBe(FOREVER);
    expect(proUntil({ type: 'EXPIRATION' })).toBe(0);
    expect(proUntil({ type: 'RENEWAL', entitlement_ids: ['other'], expiration_at_ms: 5 })).toBeNull();
    expect(proUntil({ type: 'TEST' })).toBeNull();
  });
});

describe('proUntilFromEntitlement', () => {
  const date = (ms: number) => new Date(ms).toISOString();
  it('reads the end date, the extra days during a payment problem, and lifetime purchases', () => {
    expect(proUntilFromEntitlement(undefined)).toBe(0);
    expect(proUntilFromEntitlement({ expires_date: null })).toBe(FOREVER);
    expect(proUntilFromEntitlement({ expires_date: date(5000), grace_period_expires_date: null })).toBe(5000);
    expect(proUntilFromEntitlement({ expires_date: date(5000), grace_period_expires_date: date(9000) })).toBe(9000);
    expect(proUntilFromEntitlement({ expires_date: 'soon' })).toBe(0);
  });
});

describe('purchase check right after buying', () => {
  it('asks RevenueCat and switches Pro on immediately', async () => {
    const { deviceId, token } = await registerDevice();
    rcHooks.lookup = async (id) => (id === deviceId ? Date.now() + 365 * 864e5 : 0);
    try {
      const r = await call('POST', '/v1/me/purchases', { token });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ pro: true, quota: { limit: 60 } });
    } finally {
      rcHooks.lookup = undefined;
    }
  });
  it('cannot be faked by the app: without a RevenueCat key nothing changes', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/me/purchases', { token, body: { pro: true } });
    expect(r.body).toMatchObject({ pro: false, quota: { limit: 5 } });
  });
  it('reports a retryable error when RevenueCat is down', async () => {
    const { token } = await registerDevice();
    rcHooks.lookup = async () => {
      throw new Error('down');
    };
    try {
      expect((await call('POST', '/v1/me/purchases', { token })).status).toBe(500);
    } finally {
      rcHooks.lookup = undefined;
    }
  });
});
