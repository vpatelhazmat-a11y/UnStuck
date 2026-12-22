#!/usr/bin/env node
/**
 * Load test: many people using the app at once, against a local or staging
 * Worker running the mock AI. It refuses to run against production.
 *
 *   npm run dev -w worker                            (in one terminal)
 *   npm run loadtest -w worker -- --users 10000      (in another)
 *
 * Each pretend person does what a busy day in the app does: signs up, reads the
 * switches, sorts a list, breaks down two tasks, makes a step smaller, checks
 * the allowance and swaps the token. One in ten has Pro and saves an encrypted
 * backup, then reads it back on a second phone; that part needs RC_AUTH set to
 * the same value as REVENUECAT_WEBHOOK_AUTH in .dev.vars.
 */
import { randomBytes } from 'node:crypto';

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const BASE = arg('url', 'http://localhost:8787').replace(/\/+$/, '');
const USERS = Number(arg('users', '1000'));
const AT_ONCE = Number(arg('at-once', '100'));
const RC_AUTH = process.env.RC_AUTH ?? '';

const id = () => randomBytes(16).toString('hex');
const times = new Map();
const problems = new Map();
let requests = 0;

async function send(name, method, path, { body, token, ip, auth, want = 200 } = {}) {
  const headers = { 'cf-connecting-ip': ip };
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  if (auth) headers.authorization = auth;
  const t0 = performance.now();
  let status = 0;
  let json = null;
  try {
    const res = await fetch(BASE + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
    status = res.status;
    json = await res.json();
  } catch (e) {
    status = `no answer (${e.cause?.code ?? e.name})`;
  }
  requests++;
  if (!times.has(name)) times.set(name, []);
  times.get(name).push(performance.now() - t0);
  if (status !== want) {
    const key = `${name}: ${status} ${json?.error?.code ?? ''}`.trim();
    problems.set(key, (problems.get(key) ?? 0) + 1);
    return null;
  }
  return json;
}
const wrong = (what) => problems.set(what, (problems.get(what) ?? 0) + 1);

async function person(n) {
  const ip = `10.${(n >> 16) & 255}.${(n >> 8) & 255}.${n & 255}`;
  const phone = async () => {
    const deviceId = `load_${id()}`;
    const r = await send('sign up', 'POST', '/v1/device/register', { ip, body: { deviceId, platform: 'ios', appVersion: '1.0.0' } });
    return { deviceId, token: r?.token };
  };
  const { deviceId, token } = await phone();
  if (!token) return;
  await send('switches', 'GET', '/v1/config', { ip });
  await send('AI: sort', 'POST', '/v1/ai/sort', { ip, token, body: { text: `call mum ${n}\ndo the taxes by friday\nlearn to bake` } });
  for (const task of [`Do the laundry ${n}`, `Answer the email from ${n}`])
    await send('AI: break down', 'POST', '/v1/ai/breakdown', { ip, token, body: { task, spice: 3, mode: 'admin' } });
  await send('AI: smaller', 'POST', '/v1/ai/split', { ip, token, body: { task: 'Do the laundry', step: 'Sort the colours' } });
  const me = await send('allowance', 'GET', '/v1/me', { ip, token });
  if (me && me.quota.remaining !== me.quota.limit - 4) wrong('allowance was counted wrong');
  await send('swap token', 'POST', '/v1/device/refresh', { ip, token });

  if (!RC_AUTH || n % 10) return;
  const now = Date.now();
  const event = { id: id(), type: 'INITIAL_PURCHASE', app_user_id: deviceId, entitlement_ids: ['pro'], expiration_at_ms: now + 864e5, event_timestamp_ms: now };
  await send('purchase', 'POST', '/v1/webhooks/revenuecat', { ip, auth: RC_AUTH, body: { event } });
  const code = { space: randomBytes(32).toString('base64url'), key: randomBytes(32).toString('base64url') };
  const h = (i) => `${String(now).padStart(13, '0')}-${String(i).padStart(4, '0')}-load0001`;
  const changes = Array.from({ length: 40 }, (_, i) => ({
    kind: 'task',
    id: `task_${String(i).padStart(6, '0')}`,
    fields: { title: { v: `e1.${'A'.repeat(80)}`, h: h(i) }, steps: { v: `e1.${'A'.repeat(900)}`, h: h(i) } },
  }));
  await send('save backup', 'POST', '/v1/sync', { ip, token, body: { ...code, create: true, since: 0, changes } });
  const second = await phone();
  const back = await send('open backup', 'POST', '/v1/sync', { ip, token: second.token, body: { ...code, since: 0 } });
  if (back && back.rows.length !== 40) wrong('backup came back incomplete');
}

const health = await fetch(`${BASE}/v1/health`).then((r) => r.json());
if (health.environment === 'production' || health.ai?.provider !== 'mock') {
  console.error('This only runs against a server that uses the mock AI and is not production.');
  process.exit(1);
}

const t0 = performance.now();
let next = 0;
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    while (next < USERS) await person(next++);
  }),
);
const secs = (performance.now() - t0) / 1000;

const pct = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(0).padStart(7);
console.log(`\n${USERS} people, ${AT_ONCE} at once: ${requests} requests in ${secs.toFixed(0)} s (${(requests / secs).toFixed(0)} a second)\n`);
console.log(`${'milliseconds'.padEnd(18)}${'count'.padStart(8)}${'half'.padStart(7)}${'95%'.padStart(7)}${'99%'.padStart(7)}${'worst'.padStart(7)}`);
for (const [name, a] of times) {
  a.sort((x, y) => x - y);
  console.log(`${name.padEnd(18)}${String(a.length).padStart(8)}${pct(a, 0.5)}${pct(a, 0.95)}${pct(a, 0.99)}${pct(a, 1)}`);
}
console.log(problems.size ? '\nProblems:' : '\nNo errors, every allowance and backup was right.');
for (const [k, n] of problems) console.log(`  ${n} x ${k}`);
process.exit(problems.size ? 1 : 0);
