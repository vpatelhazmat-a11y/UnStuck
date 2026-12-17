import { env } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import { mergeFields, parseSyncBody } from '../src/sync';
import { FOREVER } from '../src/vault';
import { call, registerDevice } from './helpers';

const hlc = (t: number, c = 0, node = 'nodeA') => `${String(t).padStart(13, '0')}-${String(c).padStart(4, '0')}-${node}`;
const T = Date.now();

beforeAll(async () => {
  await env.DB.prepare("UPDATE flags SET value = 'true' WHERE key = 'sync_enabled'").run();
});

async function proDevice() {
  const d = await registerDevice();
  await env.VAULT.getByName(d.deviceId).applyEntitlement(FOREVER, Date.now());
  return d;
}

describe('sync endpoint', () => {
  it('is a Pro feature', async () => {
    const { token } = await registerDevice();
    const r = await call('POST', '/v1/sync', { token, body: { since: 0, changes: [] } });
    expect(r.status).toBe(402);
    expect(r.body.error.code).toBe('pro_required');
  });

  it('can be switched off', async () => {
    const { token } = await proDevice();
    await env.DB.prepare("UPDATE flags SET value = 'false' WHERE key = 'sync_enabled'").run();
    const { resetFlagCache } = await import('../src/flags');
    resetFlagCache();
    try {
      expect((await call('POST', '/v1/sync', { token, body: { since: 0 } })).body.error.code).toBe('sync_disabled');
    } finally {
      await env.DB.prepare("UPDATE flags SET value = 'true' WHERE key = 'sync_enabled'").run();
      resetFlagCache();
    }
  });

  it('merges per field so two devices keep both edits', async () => {
    const { token } = await proDevice();
    const phone = await call('POST', '/v1/sync', {
      token,
      body: {
        since: 0,
        changes: [{ kind: 'task', id: 'task_0001', fields: { title: { v: 'Taxes', h: hlc(T, 0, 'phone') }, bucket: { v: 'now', h: hlc(T, 0, 'phone') } } }],
      },
    });
    expect(phone.status).toBe(200);
    expect(phone.body.rows).toHaveLength(1);
    const since = phone.body.seq;

    // The tablet renames (newer clock) and also sends a stale bucket (older clock).
    const tablet = await call('POST', '/v1/sync', {
      token,
      body: {
        since: 0,
        changes: [
          {
            kind: 'task',
            id: 'task_0001',
            fields: { title: { v: 'Do the taxes', h: hlc(T + 10, 0, 'tablet') }, bucket: { v: 'someday', h: hlc(T - 10, 0, 'tablet') } },
          },
        ],
      },
    });
    const row = tablet.body.rows.find((r: any) => r.id === 'task_0001');
    expect(row.fields.title.v).toBe('Do the taxes');
    expect(row.fields.bucket.v).toBe('now');

    // The phone pulls only what changed since its last sync.
    const pull = await call('POST', '/v1/sync', { token, body: { since } });
    expect(pull.body.rows.map((r: any) => r.fields.title.v)).toEqual(['Do the taxes']);
  });

  it('is idempotent: resending a change does nothing', async () => {
    const { token } = await proDevice();
    const change = { kind: 'step', id: 'step_0001', fields: { text: { v: 'Open laptop', h: hlc(T) } } };
    const a = await call('POST', '/v1/sync', { token, body: { since: 0, changes: [change] } });
    const b = await call('POST', '/v1/sync', { token, body: { since: a.body.seq, changes: [change] } });
    expect(b.body.rows).toEqual([]);
    expect(b.body.seq).toBe(a.body.seq);
  });

  it('keeps deletes as tombstones that win by clock', async () => {
    const { token } = await proDevice();
    await call('POST', '/v1/sync', { token, body: { changes: [{ kind: 'task', id: 'task_del01', fields: { title: { v: 'X', h: hlc(T) } } }] } });
    const r = await call('POST', '/v1/sync', {
      token,
      body: { changes: [{ kind: 'task', id: 'task_del01', fields: { deleted: { v: true, h: hlc(T + 5) } } }] },
    });
    const row = r.body.rows.find((x: any) => x.id === 'task_del01');
    expect(row.fields).toMatchObject({ title: { v: 'X' }, deleted: { v: true } });
  });

  it('pages large histories', async () => {
    const { token } = await proDevice();
    const changes = Array.from({ length: 500 }, (_, i) => ({ kind: 'win', id: `win_${String(i).padStart(6, '0')}`, fields: { t: { v: i, h: hlc(T) } } }));
    await call('POST', '/v1/sync', { token, body: { since: 0, changes } });
    await call('POST', '/v1/sync', { token, body: { since: 0, changes: changes.slice(0, 20).map((c) => ({ ...c, id: c.id.replace('win_', 'win2_') })) } });
    const first = await call('POST', '/v1/sync', { token, body: { since: 0 } });
    expect(first.body.rows).toHaveLength(500);
    expect(first.body.more).toBe(true);
    const second = await call('POST', '/v1/sync', { token, body: { since: first.body.seq } });
    expect(second.body.rows).toHaveLength(20);
    expect(second.body.more).toBe(false);
  });

  it('rejects malformed changes', async () => {
    const { token } = await proDevice();
    const bad = async (changes: unknown) => (await call('POST', '/v1/sync', { token, body: { since: 0, changes } })).status;
    expect(await bad([{ kind: 'hack', id: 'task_0001', fields: { a: { v: 1, h: hlc(T) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'x', fields: { a: { v: 1, h: hlc(T) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: { a: { v: 1, h: 'yesterday' } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: { a: { v: 1, h: hlc(T + 3 * 864e5) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: { a: { v: 'x'.repeat(5000), h: hlc(T) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: {} }])).toBe(400);
  });
});

describe('sync rules', () => {
  it('mergeFields keeps the higher clock and ignores ties', () => {
    const a = { x: { v: 1, h: hlc(1) } };
    expect(mergeFields(a, { x: { v: 2, h: hlc(1) } })).toEqual({ fields: a, changed: false });
    expect(mergeFields(a, { x: { v: 2, h: hlc(2) } }).fields.x?.v).toBe(2);
    expect(mergeFields(null, a)).toEqual({ fields: a, changed: true });
  });
  it('parseSyncBody enforces limits', () => {
    expect(parseSyncBody({ since: -1 }, T).ok).toBe(false);
    expect(parseSyncBody({ changes: new Array(501).fill({}) }, T).ok).toBe(false);
    expect(parseSyncBody({}, T)).toEqual({ ok: true, since: 0, changes: [] });
  });
});
