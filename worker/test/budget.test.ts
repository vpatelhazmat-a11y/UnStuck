import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetFlagCache } from '../src/flags';
import { signToken } from '../src/token';
import { call, registerDevice } from './helpers';

const sort = (token: string, ceiling?: string) =>
  call('POST', '/v1/ai/sort', { token, body: { text: 'call mum\nbuy milk' }, ...(ceiling ? { env: { AI_DAILY_CEILING: ceiling } } : {}) });
const setFlag = async (value: string | null) => {
  if (value === null) await env.DB.prepare("DELETE FROM flags WHERE key = 'ai_daily_ceiling'").run();
  else await env.DB.prepare("INSERT OR REPLACE INTO flags (key, value) VALUES ('ai_daily_ceiling', ?)").bind(value).run();
  resetFlagCache();
};

const total = async () => (await env.DB.prepare('SELECT SUM(calls) AS n FROM ai_daily').first<{ n: number | null }>())?.n ?? 0;
/** The count is written after the answer goes out. */
const counted = (n: number) => vi.waitFor(async () => expect(await total()).toBe(n));

afterEach(async () => {
  vi.restoreAllMocks();
  await env.DB.prepare('DELETE FROM ai_daily').run();
  await setFlag(null);
});

describe('the daily ceiling on AI calls for everyone together', () => {
  it('stops AI at the ceiling without using up anyone’s allowance, and says so in the log once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const a = await registerDevice();
    const b = await registerDevice();
    expect((await sort(a.token, '2')).status).toBe(200);
    await counted(1);
    expect((await sort(a.token, '2')).status).toBe(200);
    await counted(2);
    const r = await sort(b.token, '2');
    expect(r.status).toBe(503);
    expect(r.body.error.code).toBe('ai_disabled');
    await sort(b.token, '2');
    expect(await total()).toBe(2);
    expect((await call('GET', '/v1/me', { token: b.token })).body.quota.remaining).toBe(5);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('ai_ceiling'))).toHaveLength(1);
  });

  it('a call refused for that device’s own allowance does not count towards everyone’s', async () => {
    const { token } = await registerDevice();
    for (let i = 0; i < 7; i++) await sort(token, '100');
    await counted(5);
  });

  it('can be raised from D1 without a deploy, and 0 turns it off', async () => {
    const { token } = await registerDevice();
    await sort(token, '1');
    await counted(1);
    expect((await sort(token, '1')).status).toBe(503);
    await setFlag('100');
    expect((await sort(token, '1')).status).toBe(200);
    await setFlag('0');
    expect((await sort(token, '1')).status).toBe(200);
    await counted(3);
  });

  it('keeps going when D1 is down', async () => {
    const { token } = await registerDevice();
    const DB = {
      prepare: () => {
        throw new Error('down');
      },
    } as unknown as D1Database;
    const r = await call('POST', '/v1/ai/sort', { token, body: { text: 'call mum' }, env: { AI_DAILY_CEILING: '1', DB } });
    expect(r.status).toBe(200);
  });
});

describe('changing TOKEN_SECRET', () => {
  const NEW = 'a-new-secret-a-new-secret-a-new-secret-012345';
  const OLD = 'test-secret-test-secret-test-secret-0123456789';

  it('tokens from the old secret keep working while it is listed as the previous one', async () => {
    const { token } = await registerDevice();
    expect((await call('GET', '/v1/me', { token, env: { TOKEN_SECRET: NEW } })).status).toBe(401);
    const both = { TOKEN_SECRET: NEW, TOKEN_SECRET_PREVIOUS: OLD };
    expect((await call('GET', '/v1/me', { token, env: both })).status).toBe(200);
    const fresh = await call('POST', '/v1/device/refresh', { token, env: both });
    expect((await call('GET', '/v1/me', { token: fresh.body.token, env: { TOKEN_SECRET: NEW } })).status).toBe(200);
  });

  it('a token from any other secret is still refused', async () => {
    const now = Date.now();
    const forged = await signToken({ sub: 'dev_forged_0001', plat: 'ios', iat: now, exp: now + 1000_000 }, 'x'.repeat(40));
    expect((await call('GET', '/v1/me', { token: forged, env: { TOKEN_SECRET: NEW, TOKEN_SECRET_PREVIOUS: OLD } })).status).toBe(401);
  });
});
