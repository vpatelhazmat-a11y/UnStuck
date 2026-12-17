#!/usr/bin/env node
/**
 * End-to-end check against a running API (local or deployed).
 *   node scripts/smoke.mjs http://localhost:8787
 *   node scripts/smoke.mjs https://unstuck-api-staging.<you>.workers.dev
 * Uses 3 AI actions from a fresh test device. Exits non-zero on any failure.
 */
import { randomUUID } from 'node:crypto';

const base = (process.argv[2] || 'http://localhost:8787').replace(/\/+$/, '');
let failed = 0;
const ok = (name, cond, detail = '') => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!cond) failed++;
};
const req = async (method, path, body, token) => {
  const t0 = Date.now();
  const res = await fetch(base + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json, ms: Date.now() - t0 };
};

const health = await req('GET', '/v1/health');
ok('health', health.status === 200 && health.json?.ok, `provider=${health.json?.ai?.provider}`);
if (health.json?.ready) {
  for (const [k, v] of Object.entries(health.json.ready)) console.log(`      ${k}: ${v}`);
  ok('server secrets set', health.json.ready.tokenSecret && health.json.ready.ai, 'TOKEN_SECRET and the AI key are required');
}
const config = await req('GET', '/v1/config');
ok('config', config.status === 200 && typeof config.json?.aiEnabled === 'boolean');

const deviceId = `smoke_${randomUUID().replace(/-/g, '')}`;
const reg = await req('POST', '/v1/device/register', { deviceId, platform: 'web', appVersion: '0.1.0' });
ok('register device', reg.status === 200 && reg.json?.token, reg.status !== 200 ? JSON.stringify(reg.json) : '');
const token = reg.json?.token;
if (!token) {
  console.log('\nCannot continue without a token. If this is production, device registration stays closed until attestation is set up (see docs/SETUP.md).');
  process.exit(1);
}

const sort = await req('POST', '/v1/ai/sort', { text: 'do the taxes by friday\ncall mom\nlearn to bake bread someday' }, token);
ok('AI sort', sort.status === 200 && sort.json?.result?.items?.length >= 2, `${sort.ms} ms, via=${sort.json?.via}, items=${sort.json?.result?.items?.length}`);
const bd = await req('POST', '/v1/ai/breakdown', { task: 'Do the taxes', spice: 3, mode: 'admin' }, token);
ok('AI breakdown', bd.status === 200 && bd.json?.result?.steps?.length >= 3, `${bd.ms} ms, steps=${bd.json?.result?.steps?.length}`);
const sp = await req('POST', '/v1/ai/split', { task: 'Do the taxes', step: 'Fill in the W-2 numbers' }, token);
ok('AI split', sp.status === 200 && sp.json?.result?.steps?.length >= 2, `${sp.ms} ms`);
const me = await req('GET', '/v1/me', undefined, token);
ok('quota counts down', me.status === 200 && me.json?.quota?.remaining === me.json?.quota?.limit - 3, JSON.stringify(me.json?.quota));
const del = await req('DELETE', '/v1/me', undefined, token);
ok('delete my data', del.status === 200);

console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
