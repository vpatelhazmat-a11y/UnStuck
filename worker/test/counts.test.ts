import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetFlagCache } from '../src/flags';
import { call, registerDevice } from './helpers';

const day = (off = 0): string => new Date(Date.now() + off * 864e5).toISOString().slice(0, 10);
const flag = async (v: string): Promise<void> => {
  await env.DB.prepare("INSERT INTO flags (key, value) VALUES ('counts_enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").bind(v).run();
  resetFlagCache();
};
const rows = async () => (await env.DB.prepare('SELECT * FROM daily_counts ORDER BY metric').all()).results;

describe('anonymous daily totals', () => {
  beforeEach(async () => {
    await env.DB.prepare('DELETE FROM daily_counts').run();
    await flag('true');
  });

  it('is off by default: nothing is stored, and the privacy page says no analytics', async () => {
    await flag('false');
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/counts', { token, body: { stage: 'week1', days: [{ day: day(), add: { stone: 2 }, first: ['stone'] }] } });
    expect(r.body).toEqual({ ok: false });
    expect(await rows()).toEqual([]);
    expect((await call('GET', '/v1/config')).body.countsEnabled).toBe(false);
    const page = String((await call('GET', '/privacy')).body);
    expect(page).toContain('and no analytics');
    expect(page).not.toContain('Anonymous daily totals');
  });

  it('adds phones together and keeps nothing about which phone', async () => {
    const [a, b] = [await registerDevice(), await registerDevice()];
    const d = day();
    await call('POST', '/v1/counts', { token: a.token, body: { stage: 'week1', days: [{ day: d, add: { stone: 4, timer: 1 }, first: ['stone', 'timer'] }] } });
    await call('POST', '/v1/counts', { token: a.token, body: { stage: 'week1', days: [{ day: d, add: { stone: 1 }, first: [] }] } });
    await call('POST', '/v1/counts', { token: b.token, body: { stage: 'week1', days: [{ day: d, add: { stone: 2 }, first: ['stone'] }] } });
    expect(await rows()).toEqual([
      { day: d, platform: 'ios', stage: 'week1', metric: 'stone', total: 7, phones: 2 },
      { day: d, platform: 'ios', stage: 'week1', metric: 'timer', total: 1, phones: 1 },
    ]);
    const page = String((await call('GET', '/privacy')).body);
    expect(page).toContain('Anonymous daily totals');
    expect(page).not.toContain('no analytics');
  });

  it('refuses strangers, odd days and unknown names, and caps big numbers', async () => {
    expect((await call('POST', '/v1/counts', { body: {} })).status).toBe(401);
    const { token } = await registerDevice();
    const send = (body: unknown) => call('POST', '/v1/counts', { token, body });
    expect((await send({ stage: 'week1', days: [{ day: day(-30), add: { stone: 1 }, first: [] }] })).status).toBe(400);
    expect((await send({ stage: 'week1', days: [{ day: day(5), add: { stone: 1 }, first: [] }] })).status).toBe(400);
    expect((await send({ stage: 'nope', days: [{ day: day(), add: { stone: 1 }, first: [] }] })).status).toBe(400);
    expect((await send({ stage: 'later', days: Array.from({ length: 9 }, (_, i) => ({ day: day(-i), add: {}, first: [] })) })).status).toBe(400);
    await send({ stage: 'later', days: [{ day: day(), add: { stone: 1e9, taskText: 3, timer: -4, open: 1.5 }, first: ['stone', 'timer'] }] });
    expect(await rows()).toEqual([{ day: day(), platform: 'ios', stage: 'later', metric: 'stone', total: 200, phones: 1 }]);
  });
});
