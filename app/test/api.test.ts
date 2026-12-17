import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, unknown>();
vi.mock('../src/storage', () => ({
  get: (k: string, d: unknown) => (mem.has(k) ? mem.get(k) : d),
  set: (k: string, v: unknown) => void mem.set(k, v),
  remove: (k: string) => void mem.delete(k),
}));

const { Api, ApiError } = await import('../src/api');

type Handler = (path: string, init: RequestInit) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
function fakeFetch(handler: Handler) {
  const calls: Array<{ path: string; auth: string | null }> = [];
  const f = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    calls.push({ path, auth: new Headers(init.headers).get('authorization') });
    const r = await handler(path, init);
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { f, calls };
}

const make = (handler: Handler) => {
  const { f, calls } = fakeFetch(handler);
  return { api: new Api({ baseUrl: 'https://api.test/', appVersion: '0.1.0', platform: 'web', fetch: f }), calls };
};

const quota = { limit: 5, remaining: 4, resetAt: null };

beforeEach(() => mem.clear());

describe('Api', () => {
  it('registers once, reuses the token, and normalizes results', async () => {
    const { api, calls } = make((path) => {
      if (path === '/v1/device/register') return { status: 200, body: { token: 'tok1', expiresAt: Date.now() + 864e5 } };
      return { status: 200, body: { result: { items: [{ title: '  Pay rent ', bucket: 'nope' }], concern: false }, quota, via: 'primary' } };
    });
    const a = await api.sort({ text: 'x' });
    const b = await api.sort({ text: 'y' });
    expect(a.items[0]).toEqual({ title: 'Pay rent', bucket: 'soon', energy: 'medium', minutes: null });
    expect(b.items).toHaveLength(1);
    expect(calls.filter((c) => c.path === '/v1/device/register')).toHaveLength(1);
    expect(calls.filter((c) => c.path === '/v1/ai/sort').every((c) => c.auth === 'Bearer tok1')).toBe(true);
    expect(api.quota).toEqual(quota);
    expect(mem.get('device')).toMatch(/^d_[0-9a-f]{32}$/);
  });

  it('shares one registration between parallel calls', async () => {
    const { api, calls } = make(async (path) => {
      if (path === '/v1/device/register') {
        await new Promise((r) => setTimeout(r, 20));
        return { status: 200, body: { token: 'tok', expiresAt: Date.now() + 864e5 } };
      }
      return { status: 200, body: { result: { steps: ['a', 'b'], concern: false }, quota, via: 'primary' } };
    });
    await Promise.all([api.breakdown({ task: 'x', spice: 3, mode: '' }), api.breakdown({ task: 'y', spice: 3, mode: '' })]);
    expect(calls.filter((c) => c.path === '/v1/device/register')).toHaveLength(1);
  });

  it('refreshes an expired token and retries once on 401', async () => {
    mem.set('token', { token: 'old', expiresAt: Date.now() - 1000 });
    let n = 0;
    const { api, calls } = make((path) => {
      if (path === '/v1/device/refresh') return { status: 200, body: { token: `new${++n}`, expiresAt: Date.now() + 864e5 } };
      if (path === '/v1/me' && n === 1) return { status: 401, body: { error: { code: 'unauthorized', message: 'x' } } };
      return { status: 200, body: { pro: false, quota } };
    });
    await api.me();
    expect(calls.map((c) => c.path)).toEqual(['/v1/device/refresh', '/v1/me', '/v1/device/refresh', '/v1/me']);
  });

  it('maps server errors to plain kinds', async () => {
    const err = (code: string, status: number) =>
      make((path) =>
        path === '/v1/device/register'
          ? { status: 200, body: { token: 't', expiresAt: Date.now() + 864e5 } }
          : { status, body: { error: { code, message: 'm', resetAt: 123 } } },
      ).api;
    await expect(err('quota_exceeded', 429).sort({ text: 'x' })).rejects.toMatchObject({ kind: 'quota', resetAt: 123 });
    await expect(err('rate_limited', 429).sort({ text: 'x' })).rejects.toMatchObject({ kind: 'rate' });
    await expect(err('ai_unavailable', 503).sort({ text: 'x' })).rejects.toMatchObject({ kind: 'unavailable' });
    await expect(err('bad_request', 400).sort({ text: 'x' })).rejects.toMatchObject({ kind: 'error' });
  });

  it('turns itself off when the server refuses the device', async () => {
    const { api } = make(() => ({ status: 403, body: { error: { code: 'attestation_required', message: 'no' } } }));
    await expect(api.sort({ text: 'x' })).rejects.toMatchObject({ kind: 'off' });
    expect(api.enabled).toBe(false);
  });

  it('treats network failures and garbage answers safely', async () => {
    const dead = new Api({
      baseUrl: 'https://api.test',
      appVersion: '0.1.0',
      platform: 'web',
      fetch: (async () => {
        throw new TypeError('network');
      }) as unknown as typeof fetch,
    });
    await expect(dead.sort({ text: 'x' })).rejects.toBeInstanceOf(ApiError);
    await expect(dead.sort({ text: 'x' })).rejects.toMatchObject({ kind: 'offline' });
    const { api } = make((path) =>
      path === '/v1/device/register'
        ? { status: 200, body: { token: 't', expiresAt: Date.now() + 864e5 } }
        : { status: 200, body: { result: { items: 'nope' }, quota, via: 'primary' } },
    );
    await expect(api.sort({ text: 'x' })).rejects.toMatchObject({ kind: 'unavailable' });
  });

  it('does nothing without a server', async () => {
    const api = new Api({ baseUrl: '', appVersion: '0.1.0', platform: 'web' });
    expect(api.enabled).toBe(false);
    expect(await api.config()).toBeNull();
    await expect(api.sort({ text: 'x' })).rejects.toMatchObject({ kind: 'off' });
  });
});
