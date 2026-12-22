import { SYNC_LIMITS } from '@unstuck/shared';
import { runDurableObjectAlarm } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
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

/** A random backup id and key, as the app derives them from a recovery code. */
function newSpace() {
  const b64 = (n: number) =>
    btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(n))))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  return { space: b64(32), key: b64(32) };
}

const task = (id: string, fields: Record<string, { v: unknown; h: string }>) => ({ kind: 'task', id, fields });

describe('encrypted backup: access', () => {
  it('creating and writing a backup is a Pro feature', async () => {
    const { token } = await registerDevice();
    const sp = newSpace();
    const r = await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes: [] } });
    expect(r.status).toBe(402);
    expect(r.body.error.code).toBe('pro_required');
  });

  it('a backup that was never created is not found, and is not created by reading', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    const r = await call('POST', '/v1/sync', { token, body: { ...sp, since: 0 } });
    expect(r.status).toBe(404);
    expect(r.body.error.message).toMatch(/No backup matches this code/);
    expect(await env.SPACES.getByName(`space:${sp.space}`).stats()).toEqual({ exists: false, rows: 0 });
  });

  it('only the right key opens a backup', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    expect(
      (await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes: [task('task_0001', { title: { v: 'c1', h: hlc(T) } })] } }))
        .status,
    ).toBe(200);
    const wrong = { ...sp, key: newSpace().key };
    const r = await call('POST', '/v1/sync', { token, body: { ...wrong, since: 0 } });
    expect(r.status).toBe(403);
    // A wrong key with create:true cannot take over an existing backup either.
    expect((await call('POST', '/v1/sync', { token, body: { ...wrong, create: true, since: 0 } })).status).toBe(403);
    expect((await call('POST', '/v1/sync/delete', { token, body: wrong })).status).toBe(403);
    expect((await call('POST', '/v1/sync', { token, body: { ...sp, since: 0 } })).body.rows).toHaveLength(1);
  });

  it('the server never stores the key itself', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0 } });
    const { runInDurableObject } = await import('cloudflare:test');
    const meta = await runInDurableObject(env.SPACES.getByName(`space:${sp.space}`), (_o, state) =>
      state.storage.sql.exec<{ key: string; value: string }>('SELECT key, value FROM meta').toArray(),
    );
    expect(JSON.stringify(meta)).not.toContain(sp.key);
    expect(meta.find((m) => m.key === 'key_hash')?.value).toMatch(/^[0-9a-f]{64}$/);
  });

  it('a phone without Pro can still restore (read) but not write', async () => {
    const owner = await proDevice();
    const sp = newSpace();
    await call('POST', '/v1/sync', {
      token: owner.token,
      body: { ...sp, create: true, since: 0, changes: [task('task_0002', { title: { v: 'c2', h: hlc(T) } })] },
    });
    const lapsed = await registerDevice();
    const read = await call('POST', '/v1/sync', { token: lapsed.token, body: { ...sp, since: 0 } });
    expect(read.status).toBe(200);
    expect(read.body.rows).toHaveLength(1);
    const write = await call('POST', '/v1/sync', {
      token: lapsed.token,
      body: { ...sp, since: 0, changes: [task('task_0002', { title: { v: 'x', h: hlc(T + 1) } })] },
    });
    expect(write.status).toBe(402);
  });

  it('needs a device token and a well-formed id and key', async () => {
    const sp = newSpace();
    expect((await call('POST', '/v1/sync', { body: { ...sp, since: 0 } })).status).toBe(401);
    const { token } = await proDevice();
    expect((await call('POST', '/v1/sync', { token, body: { since: 0 } })).status).toBe(400);
    expect((await call('POST', '/v1/sync', { token, body: { space: 'short', key: sp.key, since: 0 } })).status).toBe(400);
  });

  it('can be switched off', async () => {
    const { token } = await proDevice();
    await env.DB.prepare("UPDATE flags SET value = 'false' WHERE key = 'sync_enabled'").run();
    const { resetFlagCache } = await import('../src/flags');
    resetFlagCache();
    try {
      expect((await call('POST', '/v1/sync', { token, body: { ...newSpace(), since: 0 } })).body.error.code).toBe('sync_disabled');
    } finally {
      await env.DB.prepare("UPDATE flags SET value = 'true' WHERE key = 'sync_enabled'").run();
      resetFlagCache();
    }
  });
});

describe('encrypted backup: merging', () => {
  it('two phones on one backup keep both edits, per field', async () => {
    const phone = await proDevice();
    const tablet = await proDevice();
    const sp = newSpace();
    const a = await call('POST', '/v1/sync', {
      token: phone.token,
      body: {
        ...sp,
        create: true,
        since: 0,
        changes: [task('task_0001', { title: { v: 'Taxes', h: hlc(T, 0, 'phone') }, bucket: { v: 'now', h: hlc(T, 0, 'phone') } })],
      },
    });
    expect(a.status).toBe(200);
    const since = a.body.seq;
    // The tablet renames (newer clock) and also sends a stale bucket (older clock).
    const b = await call('POST', '/v1/sync', {
      token: tablet.token,
      body: {
        ...sp,
        since: 0,
        changes: [task('task_0001', { title: { v: 'Do the taxes', h: hlc(T + 10, 0, 'tablet') }, bucket: { v: 'someday', h: hlc(T - 10, 0, 'tablet') } })],
      },
    });
    const row = b.body.rows.find((r: any) => r.id === 'task_0001');
    expect(row.fields.title.v).toBe('Do the taxes');
    expect(row.fields.bucket.v).toBe('now');
    // The phone pulls only what changed since its last sync.
    const pull = await call('POST', '/v1/sync', { token: phone.token, body: { ...sp, since } });
    expect(pull.body.rows.map((r: any) => r.fields.title.v)).toEqual(['Do the taxes']);
  });

  it('is idempotent: resending a change does nothing', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    const change = task('task_0001', { title: { v: 'c', h: hlc(T) } });
    const a = await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes: [change] } });
    const b = await call('POST', '/v1/sync', { token, body: { ...sp, since: a.body.seq, changes: [change] } });
    expect(b.body.rows).toEqual([]);
    expect(b.body.seq).toBe(a.body.seq);
  });

  it('keeps deletes as tombstones that win by clock', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes: [task('task_del01', { title: { v: 'X', h: hlc(T) } })] } });
    const r = await call('POST', '/v1/sync', { token, body: { ...sp, since: 0, changes: [task('task_del01', { deleted: { v: true, h: hlc(T + 5) } })] } });
    const row = r.body.rows.find((x: any) => x.id === 'task_del01');
    expect(row.fields).toMatchObject({ title: { v: 'X' }, deleted: { v: true } });
  });

  it('pages large histories', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    const changes = Array.from({ length: 500 }, (_, i) => ({ kind: 'win', id: `win_${String(i).padStart(6, '0')}`, fields: { t: { v: i, h: hlc(T) } } }));
    await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes } });
    await call('POST', '/v1/sync', {
      token,
      body: { ...sp, since: 0, changes: changes.slice(0, 20).map((c) => ({ ...c, id: c.id.replace('win_', 'win2_') })) },
    });
    const first = await call('POST', '/v1/sync', { token, body: { ...sp, since: 0 } });
    expect(first.body.rows).toHaveLength(500);
    expect(first.body.more).toBe(true);
    const second = await call('POST', '/v1/sync', { token, body: { ...sp, since: first.body.seq } });
    expect(second.body.rows).toHaveLength(20);
    expect(second.body.more).toBe(false);
  });

  it('rejects malformed changes', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0 } });
    const bad = async (changes: unknown) => (await call('POST', '/v1/sync', { token, body: { ...sp, since: 0, changes } })).status;
    expect(await bad([{ kind: 'hack', id: 'task_0001', fields: { a: { v: 1, h: hlc(T) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'x', fields: { a: { v: 1, h: hlc(T) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: { a: { v: 1, h: 'yesterday' } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: { a: { v: 1, h: hlc(T + 3 * 864e5) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: { a: { v: 'x'.repeat(SYNC_LIMITS.MAX_FIELD_BYTES + 10), h: hlc(T) } } }])).toBe(400);
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: {} }])).toBe(400);
    // A long encrypted step list fits.
    expect(await bad([{ kind: 'task', id: 'task_0001', fields: { steps: { v: 'e1.' + 'A'.repeat(12000), h: hlc(T) } } }])).toBe(200);
  });
});

describe('encrypted backup: deletion', () => {
  it('deleting removes the backup for every phone; deleting twice is fine', async () => {
    const phone = await proDevice();
    const tablet = await proDevice();
    const sp = newSpace();
    await call('POST', '/v1/sync', {
      token: phone.token,
      body: { ...sp, create: true, since: 0, changes: [task('task_0003', { title: { v: 'c', h: hlc(T) } })] },
    });
    expect((await call('POST', '/v1/sync/delete', { token: tablet.token, body: sp })).status).toBe(200);
    expect(await env.SPACES.getByName(`space:${sp.space}`).stats()).toEqual({ exists: false, rows: 0 });
    expect((await call('POST', '/v1/sync', { token: phone.token, body: { ...sp, since: 0 } })).status).toBe(404);
    expect((await call('POST', '/v1/sync/delete', { token: tablet.token, body: sp })).status).toBe(200);
  });

  it('a backup idle for over a year deletes itself; a used one does not', async () => {
    const { token } = await proDevice();
    const idle = newSpace();
    const used = newSpace();
    for (const sp of [idle, used])
      await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes: [task('task_0004', { title: { v: 'c', h: hlc(T) } })] } });
    const { runInDurableObject } = await import('cloudflare:test');
    // Pretend the idle one was last used 401 days ago.
    await runInDurableObject(env.SPACES.getByName(`space:${idle.space}`), (_o, state) => {
      state.storage.sql.exec("UPDATE meta SET value = ? WHERE key = 'last_used'", String(Date.now() - 401 * 864e5));
    });
    expect(await runDurableObjectAlarm(env.SPACES.getByName(`space:${idle.space}`))).toBe(true);
    expect(await env.SPACES.getByName(`space:${idle.space}`).stats()).toEqual({ exists: false, rows: 0 });
    expect(await runDurableObjectAlarm(env.SPACES.getByName(`space:${used.space}`))).toBe(true);
    expect(await env.SPACES.getByName(`space:${used.space}`).stats()).toEqual({ exists: true, rows: 1 });
  });
});

describe('encrypted backup: size limits', () => {
  it('a mistyped code and a deleted backup leave nothing stored', async () => {
    const { token } = await proDevice();
    const typo = newSpace();
    await call('POST', '/v1/sync', { token, body: { ...typo, since: 0 } });
    const gone = newSpace();
    await call('POST', '/v1/sync', { token, body: { ...gone, create: true, since: 0 } });
    await call('POST', '/v1/sync/delete', { token, body: gone });
    const { runInDurableObject } = await import('cloudflare:test');
    for (const sp of [typo, gone]) {
      const left = await runInDurableObject(env.SPACES.getByName(`space:${sp.space}`), async (_o, state) => ({
        tables: state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name IN ('meta', 'rows')").toArray().length,
        alarm: await state.storage.getAlarm(),
      }));
      expect(left).toEqual({ tables: 0, alarm: null });
    }
    // The same code can be used for a new backup afterwards.
    expect((await call('POST', '/v1/sync', { token, body: { ...gone, create: true, since: 0 } })).status).toBe(200);
  });

  it('refuses new writes once full, but can still be read', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    const push = (id: string) =>
      call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes: [task(id, { title: { v: 'c', h: hlc(T) } })] } });
    expect((await push('task_0001')).status).toBe(200);
    const { runInDurableObject } = await import('cloudflare:test');
    await runInDurableObject(env.SPACES.getByName(`space:${sp.space}`), (o) => {
      (o as unknown as { maxBytes: number }).maxBytes = 1;
    });
    const r = await push('task_0002');
    expect(r.status).toBe(413);
    expect((await call('POST', '/v1/sync', { token, body: { ...sp, since: 0 } })).body.rows).toHaveLength(1);
  });

  it('one row cannot collect endless different fields', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    for (let batch = 0; batch < 3; batch++) {
      const fields = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${batch}_${i}`, { v: 1, h: hlc(T + batch) }]));
      expect((await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 0, changes: [task('task_0001', fields)] } })).status).toBe(200);
    }
    const r = await call('POST', '/v1/sync', { token, body: { ...sp, since: 0 } });
    expect(Object.keys(r.body.rows[0].fields)).toHaveLength(60);
  });

  it('big backups come in pages that stay small, and nothing is lost', async () => {
    const { token } = await proDevice();
    const sp = newSpace();
    const big = 'e1.' + 'A'.repeat(16000);
    for (let i = 0; i < 10; i++) {
      const changes = Array.from({ length: 30 }, (_, k) => task(`task_${i}_${String(k).padStart(4, '0')}`, { steps: { v: big, h: hlc(T) } }));
      expect((await call('POST', '/v1/sync', { token, body: { ...sp, create: true, since: 1e9, changes } })).status).toBe(200);
    }
    const seen = new Set<string>();
    let since = 0;
    let pages = 0;
    for (;;) {
      const r = await call('POST', '/v1/sync', { token, body: { ...sp, since } });
      pages++;
      for (const row of r.body.rows) seen.add(row.id);
      since = r.body.seq;
      if (!r.body.more) break;
    }
    expect(seen.size).toBe(300);
    expect(pages).toBe(3);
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
    expect(parseSyncBody({ changes: Array.from({ length: 501 }, () => ({})) }, T).ok).toBe(false);
    expect(parseSyncBody({}, T)).toEqual({ ok: true, value: { create: false, since: 0, changes: [] } });
  });
});
