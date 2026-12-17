import { env as testEnv } from 'cloudflare:test';
import type { Env } from '../src/env';
import { handleRequest } from '../src/index';

let n = 0;
export const newDeviceId = (): string => `dev_${Date.now().toString(36)}_${(n++).toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export interface CallOpts {
  body?: unknown;
  rawBody?: string;
  token?: string;
  headers?: Record<string, string>;
  /** Override environment values for this call. */
  env?: Partial<Env>;
}

export async function call(method: string, path: string, opts: CallOpts = {}): Promise<{ status: number; body: any; headers: Headers }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  let body: string | undefined;
  if (opts.rawBody !== undefined) body = opts.rawBody;
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['content-type'] ??= 'application/json';
  }
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const env = { ...testEnv, ...(opts.env ?? {}) } as Env;
  const res = await handleRequest(new Request(`https://api.test${path}`, { method, headers, ...(body !== undefined ? { body } : {}) }), env);
  const text = await res.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, headers: res.headers };
}

export async function registerDevice(deviceId = newDeviceId()): Promise<{ deviceId: string; token: string }> {
  const r = await call('POST', '/v1/device/register', {
    body: { deviceId, platform: 'ios', appVersion: '0.1.0' },
    headers: { 'cf-connecting-ip': `10.0.${n % 250}.${n++ % 250}` },
  });
  if (r.status !== 200) throw new Error(`register failed: ${r.status} ${JSON.stringify(r.body)}`);
  return { deviceId, token: r.body.token };
}
