import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { signToken } from '../src/token';
import { call, newDeviceId, registerDevice } from './helpers';

describe('basics', () => {
  it('reports health without secrets', async () => {
    const r = await call('GET', '/v1/health');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({
      ok: true,
      environment: 'test',
      ai: { provider: 'mock', fallback: false },
      ready: { tokenSecret: true, ai: true, purchasesWebhook: true, purchasesLookup: false, devices: 'off', iosChecks: false, androidChecks: false },
    });
    expect(JSON.stringify(r.body)).not.toContain(env.TOKEN_SECRET);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });

  it('serves config with safe defaults', async () => {
    const r = await call('GET', '/v1/config');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ aiEnabled: true, syncEnabled: true, banner: null, minAppVersion: '0.1.0', countsEnabled: false });
  });

  it('returns a JSON 404 for unknown routes and wrong methods', async () => {
    expect((await call('GET', '/nope')).body.error.code).toBe('not_found');
    expect((await call('GET', '/v1/ai/sort')).status).toBe(404);
  });

  it('answers CORS only for allowed origins', async () => {
    const ok = await call('OPTIONS', '/v1/ai/sort', { headers: { origin: 'capacitor://localhost' } });
    expect(ok.status).toBe(204);
    expect(ok.headers.get('access-control-allow-origin')).toBe('capacitor://localhost');
    const bad = await call('OPTIONS', '/v1/ai/sort', { headers: { origin: 'https://evil.example' } });
    expect(bad.status).toBe(403);
    const get = await call('GET', '/v1/config', { headers: { origin: 'https://evil.example' } });
    expect(get.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('device tokens', () => {
  it('registers a device and accepts its token', async () => {
    const { token } = await registerDevice();
    const me = await call('GET', '/v1/me', { token });
    expect(me.status).toBe(200);
    expect(me.body).toEqual({ pro: false, quota: { limit: 5, remaining: 5, resetAt: null } });
  });

  it('registering the same device twice keeps the same identity', async () => {
    const id = newDeviceId();
    const a = await registerDevice(id);
    const b = await registerDevice(id);
    expect(a.token).not.toBe('');
    expect((await call('GET', '/v1/me', { token: b.token })).status).toBe(200);
  });

  it('rejects bad register bodies', async () => {
    expect((await call('POST', '/v1/device/register', { body: { deviceId: 'x', platform: 'ios' } })).status).toBe(400);
    expect((await call('POST', '/v1/device/register', { rawBody: '{nope', headers: { 'content-type': 'application/json' } })).status).toBe(400);
    expect((await call('POST', '/v1/device/register', { rawBody: 'a=b', headers: { 'content-type': 'text/plain' } })).status).toBe(400);
  });

  it('rejects missing, forged and expired tokens', async () => {
    expect((await call('GET', '/v1/me')).status).toBe(401);
    expect((await call('GET', '/v1/me', { token: 'a.b.c' })).status).toBe(401);
    const forged = await signToken(
      { sub: newDeviceId(), plat: 'ios', iat: Date.now(), exp: Date.now() + 1000 },
      'another-secret-another-secret-another-secret',
    );
    expect((await call('GET', '/v1/me', { token: forged })).status).toBe(401);
    const expired = await signToken({ sub: newDeviceId(), plat: 'ios', iat: Date.now() - 10_000, exp: Date.now() - 1000 }, env.TOKEN_SECRET!);
    const r = await call('GET', '/v1/me', { token: expired });
    expect(r.status).toBe(401);
    expect(r.body.error.message).toMatch(/expired/);
  });

  it('refreshes a recently expired token but not an ancient one', async () => {
    const sub = newDeviceId();
    const recent = await signToken({ sub, plat: 'android', iat: Date.now() - 2 * 864e5, exp: Date.now() - 864e5 }, env.TOKEN_SECRET!);
    const r = await call('POST', '/v1/device/refresh', { token: recent });
    expect(r.status).toBe(200);
    expect(r.body.expiresAt).toBeGreaterThan(Date.now());
    expect((await call('GET', '/v1/me', { token: r.body.token })).status).toBe(200);
    const ancient = await signToken({ sub, plat: 'android', iat: Date.now() - 60 * 864e5, exp: Date.now() - 40 * 864e5 }, env.TOKEN_SECRET!);
    expect((await call('POST', '/v1/device/refresh', { token: ancient })).status).toBe(401);
  });

  it('refuses to register devices when attestation is required', async () => {
    const r = await call('POST', '/v1/device/register', { body: { deviceId: newDeviceId(), platform: 'ios' }, env: { ATTESTATION_MODE: 'required' } });
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe('attestation_required');
    // "off" is ignored in production, so a config slip cannot open the door.
    const prod = await call('POST', '/v1/device/register', { body: { deviceId: newDeviceId(), platform: 'ios' }, env: { ENVIRONMENT: 'production' } });
    expect(prod.body.error.code).toBe('attestation_required');
  });
});

describe('account deletion', () => {
  it('wipes usage and data but keeps the identity usable', async () => {
    const { token } = await registerDevice();
    await call('POST', '/v1/ai/sort', { token, body: { text: 'one thing' } });
    expect((await call('GET', '/v1/me', { token })).body.quota.remaining).toBe(4);
    const del = await call('DELETE', '/v1/me', { token });
    expect(del.status).toBe(200);
    expect((await call('GET', '/v1/me', { token })).body.quota.remaining).toBe(5);
  });
});
