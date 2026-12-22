import { beforeEach, describe, expect, it, vi } from 'vitest';

const mem = new Map<string, unknown>();
vi.mock('../src/storage', () => ({
  get: (k: string, d: unknown) => (mem.has(k) ? mem.get(k) : d),
  set: (k: string, v: unknown) => void mem.set(k, v),
  remove: (k: string) => void mem.delete(k),
}));

const sec = new Map<string, string>();
let secureBroken = false;
vi.mock('../src/secrets', () => ({
  secrets: {
    get: async (k: string) => sec.get(k) ?? null,
    set: async (k: string, v: string) => {
      if (secureBroken) throw new Error('keychain unavailable');
      sec.set(k, v);
    },
    remove: async (k: string) => void sec.delete(k),
  },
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

beforeEach(() => {
  mem.clear();
  sec.clear();
  secureBroken = false;
});

describe('Api', () => {
  it('reads the saved AI allowance, and says when it changes', async () => {
    const { f } = fakeFetch((path) =>
      path === '/v1/device/register'
        ? { status: 200, body: { token: 'tok1', expiresAt: Date.now() + 864e5 } }
        : { status: 200, body: { result: { items: [{ title: 'Pay rent', bucket: 'now' }], concern: false }, quota, via: 'primary' } },
    );
    const seen: unknown[] = [];
    const api = new Api({ baseUrl: 'https://api.test', appVersion: '0.1.0', platform: 'web', fetch: f, onChange: () => seen.push(api.quota) });
    expect(api.quota).toBeNull();
    // Storage is read after the app has started, not when this object is made.
    mem.set('quota', { ...quota, remaining: 2 });
    expect(api.quota?.remaining).toBe(2);
    await api.sort({ text: 'x' });
    expect(seen).toEqual([quota]);
  });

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

describe('device checks', () => {
  const fakeCheck = (log: string[], opts: { ios?: boolean; failAttest?: boolean } = {}) => {
    let kept: string | null = null;
    return {
      platform: (opts.ios ? 'ios' : 'android') as 'ios' | 'android',
      available: async () => true,
      attest: async (cd: string) => {
        log.push(`attest ${cd.split('|').slice(0, 2).join('|')}`);
        if (opts.failAttest) throw new Error('no app attest on this phone');
        return { keyId: 'KEY', token: `att:${cd}` };
      },
      assert: async (cd: string) => {
        if (!opts.ios || !kept) return null;
        log.push(`assert ${cd.split('|').slice(0, 2).join('|')}`);
        return { keyId: kept, token: `as:${cd}` };
      },
      keep: (k: string) => void (kept = k),
      forget: () => void (kept = null),
      get kept() {
        return kept;
      },
    };
  };

  it('signs up with a proof bound to this device and the server challenge', async () => {
    const log: string[] = [];
    const dc = fakeCheck(log, { ios: true });
    let sent: any = null;
    const { f } = fakeFetch((path, init) => {
      if (path === '/v1/device/challenge') return { status: 200, body: { challenge: 'c1.abc', expiresAt: Date.now() + 60_000 } };
      if (path === '/v1/device/register') {
        sent = JSON.parse(String(init.body));
        return { status: 200, body: { token: 't', expiresAt: Date.now() + 864e5 } };
      }
      return { status: 200, body: { pro: false, quota } };
    });
    const api = new Api({ baseUrl: 'https://api.test', appVersion: '1.0.0', platform: 'ios', fetch: f, deviceCheck: dc });
    await api.me();
    expect(sent.proof).toMatchObject({ kind: 'attestation', keyId: 'KEY', challenge: 'c1.abc' });
    expect(sent.proof.token).toBe(`att:unstuck|register|${sent.deviceId}|c1.abc`);
    expect(dc.kept).toBe('KEY');
  });

  it('answers a refresh check with an iPhone assertion', async () => {
    const log: string[] = [];
    const dc = fakeCheck(log, { ios: true });
    dc.keep('KEY');
    mem.set('token', { token: 'old', expiresAt: Date.now() - 1 });
    const { f, calls } = fakeFetch((path, init) => {
      if (path === '/v1/device/challenge') return { status: 200, body: { challenge: 'c1.r', expiresAt: Date.now() + 60_000 } };
      if (path === '/v1/device/refresh') {
        const body = init.body ? JSON.parse(String(init.body)) : null;
        return body?.proof
          ? { status: 200, body: { token: 'new', expiresAt: Date.now() + 864e5 } }
          : { status: 403, body: { error: { code: 'attestation_required', message: 'x' } } };
      }
      return { status: 200, body: { pro: false, quota } };
    });
    const api = new Api({ baseUrl: 'https://api.test', appVersion: '1.0.0', platform: 'ios', fetch: f, deviceCheck: dc });
    await api.me();
    expect(log).toEqual(['assert unstuck|refresh']);
    expect(calls.map((c) => c.path)).toEqual(['/v1/device/refresh', '/v1/device/challenge', '/v1/device/refresh', '/v1/me']);
  });

  it('falls back to a full sign-up when the saved key is refused', async () => {
    const log: string[] = [];
    const dc = fakeCheck(log, { ios: true });
    dc.keep('STALE');
    mem.set('token', { token: 'old', expiresAt: Date.now() - 1 });
    const { f } = fakeFetch((path) => {
      if (path === '/v1/device/challenge') return { status: 200, body: { challenge: 'c1.x', expiresAt: Date.now() + 60_000 } };
      if (path === '/v1/device/refresh') return { status: 403, body: { error: { code: 'attestation_required', message: 'x' } } };
      if (path === '/v1/device/register') return { status: 200, body: { token: 'fresh', expiresAt: Date.now() + 864e5 } };
      return { status: 200, body: { pro: false, quota } };
    });
    const api = new Api({ baseUrl: 'https://api.test', appVersion: '1.0.0', platform: 'ios', fetch: f, deviceCheck: dc });
    await api.me();
    expect(log).toEqual(['assert unstuck|refresh', 'attest unstuck|register']);
    expect(dc.kept).toBe('KEY');
    expect(JSON.parse(sec.get('token')!).token).toBe('fresh');
  });

  it('still signs up without a proof when the phone cannot make one (the server decides)', async () => {
    const log: string[] = [];
    const dc = fakeCheck(log, { failAttest: true });
    let sent: any = null;
    const { f } = fakeFetch((path, init) => {
      if (path === '/v1/device/challenge') return { status: 200, body: { challenge: 'c1.y', expiresAt: Date.now() + 60_000 } };
      if (path === '/v1/device/register') {
        sent = JSON.parse(String(init.body));
        return { status: 200, body: { token: 't', expiresAt: Date.now() + 864e5 } };
      }
      return { status: 200, body: { pro: false, quota } };
    });
    const api = new Api({ baseUrl: 'https://api.test', appVersion: '1.0.0', platform: 'android', fetch: f, deviceCheck: dc });
    await api.me();
    expect(sent.proof).toBeUndefined();
  });
});

describe('sign-in token storage', () => {
  const ok = (path: string) =>
    path === '/v1/device/register' ? { status: 200, body: { token: 'fresh', expiresAt: Date.now() + 864e5 } } : { status: 200, body: { pro: false, quota } };

  it('keeps the token in secure storage, not in ordinary storage', async () => {
    const { api } = make(ok);
    await api.me();
    expect(JSON.parse(sec.get('token')!).token).toBe('fresh');
    expect(mem.has('token')).toBe(false);
  });

  it('moves a token saved by an older version into secure storage without signing in again', async () => {
    mem.set('token', { token: 'legacy', expiresAt: Date.now() + 864e5 });
    const { api, calls } = make(ok);
    await api.me();
    expect(calls.map((c) => c.path)).toEqual(['/v1/me']);
    expect(calls[0]!.auth).toBe('Bearer legacy');
    expect(JSON.parse(sec.get('token')!).token).toBe('legacy');
    expect(mem.has('token')).toBe(false);
  });

  it('falls back to ordinary storage when secure storage fails, so the phone is not re-checked every launch', async () => {
    secureBroken = true;
    const { api } = make(ok);
    await api.me();
    expect((mem.get('token') as any).token).toBe('fresh');
    const { api: again, calls } = make(ok);
    await again.me();
    expect(calls.map((c) => c.path)).toEqual(['/v1/me']);
  });

  it('reads secure storage once per run', async () => {
    const { api, calls } = make(ok);
    await api.me();
    sec.clear();
    await api.me();
    expect(calls.map((c) => c.path)).toEqual(['/v1/device/register', '/v1/me', '/v1/me']);
  });
});
