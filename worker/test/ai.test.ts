import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { FOREVER } from '../src/vault';
import { call, newDeviceId, registerDevice } from './helpers';

const makePro = async (deviceId: string) => env.VAULT.getByName(deviceId).applyEntitlement(FOREVER, Date.now());

describe('AI sort', () => {
  it('sorts a brain dump into validated items and reports quota', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'pay rent today\ncall mom, learn piano someday', existing: ['Old task'] } });
    expect(r.status).toBe(200);
    expect(r.body.via).toBe('mock');
    expect(r.body.result.concern).toBe(false);
    expect(r.body.result.items.map((i: any) => [i.title, i.bucket])).toEqual([
      ['Pay rent today', 'now'],
      ['Call mom', 'soon'],
      ['Learn piano someday', 'someday'],
    ]);
    expect(r.body.quota).toEqual({ limit: 5, remaining: 4, resetAt: null });
  });

  it('passes the crisis flag through', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'laundry __concern__' } });
    expect(r.body.result.concern).toBe(true);
  });

  it('answers when nothing in the text is a task, whether or not someone may be in crisis', async () => {
    const { token } = await registerDevice();
    const crisis = await call('POST', '/v1/ai/sort', { token, body: { text: '__concern__' } });
    expect(crisis.body.result).toEqual({ items: [], concern: true });
    const feelings = await call('POST', '/v1/ai/sort', { token, body: { text: '__feelings__' } });
    expect(feelings.body.result).toEqual({ items: [], concern: false });
  });

  it('rejects invalid and oversized input without spending quota', async () => {
    const { token } = await registerDevice();
    expect((await call('POST', '/v1/ai/sort', { token, body: { text: '' } })).status).toBe(400);
    expect((await call('POST', '/v1/ai/sort', { token, body: { text: 'x'.repeat(5000) } })).status).toBe(400);
    const huge = await call('POST', '/v1/ai/sort', {
      token,
      rawBody: JSON.stringify({ text: 'y'.repeat(40_000) }),
      headers: { 'content-type': 'application/json' },
    });
    expect(huge.status).toBe(413);
    expect((await call('GET', '/v1/me', { token })).body.quota.remaining).toBe(5);
  });

  it('requires a device token', async () => {
    expect((await call('POST', '/v1/ai/sort', { body: { text: 'hi' } })).status).toBe(401);
  });
});

describe('AI breakdown and split', () => {
  it('breaks a task into the requested number of steps', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/ai/breakdown', { token, body: { task: 'Do the taxes', spice: 1, mode: 'admin', done: ['Find W-2'] } });
    expect(r.status).toBe(200);
    expect(r.body.result.steps).toHaveLength(3);
    const tiny = await call('POST', '/v1/ai/breakdown', { token, body: { task: 'Clean room', spice: 5 } });
    expect(tiny.body.result.steps).toHaveLength(12);
  });

  it('splits one stuck step into tinier steps', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/ai/split', { token, body: { task: 'Taxes', step: 'Fill in the form' } });
    expect(r.status).toBe(200);
    expect(r.body.result.steps).toHaveLength(3);
  });

  it('validates breakdown bodies', async () => {
    const { token } = await registerDevice();
    expect((await call('POST', '/v1/ai/breakdown', { token, body: { task: 'x', spice: 7 } })).status).toBe(400);
    expect((await call('POST', '/v1/ai/split', { token, body: { task: 'x' } })).status).toBe(400);
  });
});

describe('quota', () => {
  it('gives free users 5 actions per rolling day, then refuses with a reset time', async () => {
    const { token } = await registerDevice();
    for (let i = 0; i < 5; i++) expect((await call('POST', '/v1/ai/sort', { token, body: { text: `task ${i}` } })).status).toBe(200);
    const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'one more' } });
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe('quota_exceeded');
    expect(r.body.error.resetAt).toBeGreaterThan(Date.now() + 23 * 3600e3);
    expect(Number(r.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('gives Pro users the higher limit', async () => {
    const { token, deviceId } = await registerDevice();
    await makePro(deviceId);
    const me = await call('GET', '/v1/me', { token });
    expect(me.body).toEqual({ pro: true, quota: { limit: 60, remaining: 60, resetAt: null } });
  });

  it('after Pro ends, counts down to when a free action is really back', async () => {
    const hour = 3600e3;
    const start = Date.now() - 10 * hour;
    const vault = env.VAULT.getByName(newDeviceId());
    await vault.applyEntitlement(start + 9 * hour, start);
    for (let i = 0; i < 8; i++) await vault.reserve(5, 60, start + i * hour);
    // Eight uses against a limit of five: four have to be a day old before one is free again.
    const { quota } = await vault.quota(5, 60, start + 10 * hour);
    expect(quota).toEqual({ limit: 5, remaining: 0, resetAt: start + 3 * hour + 24 * hour });
  });

  it('never charges for failed AI calls', async () => {
    const { token } = await registerDevice();
    const fail = await call('POST', '/v1/ai/sort', { token, body: { text: 'boom __fail__' } });
    expect(fail.status).toBe(503);
    expect(fail.body.error.code).toBe('ai_unavailable');
    const garbage = await call('POST', '/v1/ai/breakdown', { token, body: { task: 'x __garbage__' } });
    expect(garbage.status).toBe(503);
    expect((await call('GET', '/v1/me', { token })).body.quota.remaining).toBe(5);
  });

  it('slows down bursts even for Pro users (10 AI calls per minute)', async () => {
    const { token, deviceId } = await registerDevice();
    await makePro(deviceId);
    // The limiter counts by clock minute, so a burst that crosses into a new minute may get up to twice as many.
    let ok = 0;
    let last = 200;
    while (last === 200 && ok <= 20) {
      last = (await call('POST', '/v1/ai/sort', { token, body: { text: `fast ${ok}` } })).status;
      if (last === 200) ok++;
    }
    expect(last).toBe(429);
    expect(ok).toBeGreaterThanOrEqual(10);
    expect(ok).toBeLessThanOrEqual(20);
    const me = await call('GET', '/v1/me', { token });
    expect(me.body.quota.remaining).toBe(60 - ok);
  });

  it('cannot be overspent by a burst of parallel requests', async () => {
    const { token } = await registerDevice();
    const results = await Promise.all(Array.from({ length: 9 }, (_, i) => call('POST', '/v1/ai/sort', { token, body: { text: `burst ${i}` } })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(4);
  });
});

describe('switches', () => {
  it('turns AI off from the database flag without a deploy', async () => {
    const { token } = await registerDevice();
    await env.DB.prepare("UPDATE flags SET value = 'false' WHERE key = 'ai_enabled'").run();
    try {
      const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'x' } });
      expect(r.status).toBe(503);
      expect(r.body.error.code).toBe('ai_disabled');
      expect((await call('GET', '/v1/config')).body.aiEnabled).toBe(false);
    } finally {
      await env.DB.prepare("UPDATE flags SET value = 'true' WHERE key = 'ai_enabled'").run();
    }
  });

  it('turns AI off from the environment kill switch', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'x' }, env: { AI_ENABLED: 'false' } });
    expect(r.body.error.code).toBe('ai_disabled');
  });

  it('refuses the mock provider in production', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'x' }, env: { ENVIRONMENT: 'production' } });
    expect(r.status).toBe(500);
  });

  it('reports AI unavailable, not a crash, when no provider is configured', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'x' }, env: { AI_PROVIDER: 'anthropic' } });
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('ai_unavailable');
    expect((await call('GET', '/v1/me', { token })).body.quota.remaining).toBe(5);
  });
});
