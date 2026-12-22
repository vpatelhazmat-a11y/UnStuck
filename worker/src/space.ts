import { DurableObject } from 'cloudflare:workers';
import type { Env } from './env';
import { SYNC_LIMITS, mergeFields, type Change, type Fields } from './sync';

const DAY_MS = 24 * 60 * 60 * 1000;
const IDLE_MS = SYNC_LIMITS.IDLE_DELETE_DAYS * DAY_MS;

/** Rows travel as a JSON string: field values are arbitrary JSON, which RPC types cannot describe. */
export type SpaceSyncResult =
  { ok: true; seq: number; rowsJson: string; more: boolean; applied: number } | { ok: false; code: 'not_found' | 'forbidden' | 'full' };

/** Constant-time comparison of two hex strings of equal length. */
function sameHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/**
 * One encrypted backup. Its name is derived on the device from the user's
 * recovery code, and every request must carry a key derived from the same
 * code; only a SHA-256 hash of that key is stored here. Field values are
 * ciphertext the server cannot read. Any phone holding the code can join.
 *
 * Calls into a Durable Object run one at a time, so merges never interleave.
 */
export class BackupSpace extends DurableObject<Env> {
  private readonly sql: SqlStorage;
  /** Tables are made when a backup is created, so a mistyped code leaves nothing behind. */
  private ready: boolean;
  /** Smaller in tests. */
  protected maxBytes: number = SYNC_LIMITS.MAX_SPACE_BYTES;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.ready = this.sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'meta'").toArray().length > 0;
  }

  private createTables(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS rows (
        kind TEXT NOT NULL, id TEXT NOT NULL, fields TEXT NOT NULL, seq INTEGER NOT NULL,
        PRIMARY KEY (kind, id)
      );
      CREATE INDEX IF NOT EXISTS rows_seq ON rows(seq);
    `);
    this.ready = true;
  }

  private getMeta(key: string): string | null {
    if (!this.ready) return null;
    const r = this.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0];
    return r ? r.value : null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  private check(keyHash: string, create: boolean, now: number): 'ok' | 'not_found' | 'forbidden' {
    const stored = this.getMeta('key_hash');
    if (!stored) {
      if (!create) return 'not_found';
      this.createTables();
      this.setMeta('key_hash', keyHash);
      this.setMeta('created', String(now));
      return 'ok';
    }
    return sameHex(stored, keyHash) ? 'ok' : 'forbidden';
  }

  /** Mark the backup as used and push its idle deletion date forward. Once a day is enough for a 400-day limit. */
  private async touch(now: number): Promise<void> {
    if (now - (Number(this.getMeta('last_used') ?? '0') || 0) < DAY_MS) return;
    this.setMeta('last_used', String(now));
    await this.ctx.storage.setAlarm(now + IDLE_MS);
  }

  async sync(keyHash: string, create: boolean, since: number, changesJson: string, now: number): Promise<SpaceSyncResult> {
    const access = this.check(keyHash, create, now);
    if (access !== 'ok') return { ok: false, code: access };
    // Already validated by parseSyncBody in the Worker.
    const changes = JSON.parse(changesJson) as Change[];
    if (changes.length && this.sql.databaseSize > this.maxBytes) return { ok: false, code: 'full' };
    let applied = 0;
    this.ctx.storage.transactionSync(() => {
      for (const c of changes) {
        const cur = this.sql.exec<{ fields: string }>('SELECT fields FROM rows WHERE kind = ? AND id = ?', c.kind, c.id).toArray()[0];
        const merged = mergeFields(cur ? (JSON.parse(cur.fields) as Fields) : null, c.fields);
        if (!merged.changed || Object.keys(merged.fields).length > SYNC_LIMITS.MAX_ROW_FIELDS) continue;
        const seq = (Number(this.getMeta('seq') ?? '0') || 0) + 1;
        this.setMeta('seq', String(seq));
        this.sql.exec(
          'INSERT INTO rows (kind, id, fields, seq) VALUES (?, ?, ?, ?) ON CONFLICT(kind, id) DO UPDATE SET fields = excluded.fields, seq = excluded.seq',
          c.kind,
          c.id,
          JSON.stringify(merged.fields),
          seq,
        );
        applied++;
      }
    });
    await this.touch(now);
    const page = this.sql.exec<{ kind: string; id: string; fields: string; seq: number }>(
      'SELECT kind, id, fields, seq FROM rows WHERE seq > ? ORDER BY seq ASC LIMIT ?',
      since,
      SYNC_LIMITS.PAGE + 1,
    );
    const rows: string[] = [];
    let bytes = 0;
    let last = since;
    let more = false;
    for (const r of page) {
      if (rows.length >= SYNC_LIMITS.PAGE || (rows.length > 0 && bytes + r.fields.length > SYNC_LIMITS.MAX_PAGE_BYTES)) {
        more = true;
        break;
      }
      // `fields` is stored as JSON already, so it goes out as it is.
      rows.push(`{"kind":${JSON.stringify(r.kind)},"id":${JSON.stringify(r.id)},"fields":${r.fields},"seq":${r.seq}}`);
      bytes += r.fields.length;
      last = r.seq;
    }
    // With more pages, the client continues from the last row it got; otherwise it is fully caught up.
    const seq = more ? last : Number(this.getMeta('seq') ?? '0') || 0;
    return { ok: true, seq, rowsJson: `[${rows.join(',')}]`, more, applied };
  }

  /** Delete the whole backup. Deleting one that does not exist succeeds, so a retry is harmless. */
  async erase(keyHash: string): Promise<{ ok: boolean }> {
    const stored = this.getMeta('key_hash');
    if (stored && !sameHex(stored, keyHash)) return { ok: false };
    await this.wipe();
    return { ok: true };
  }

  /** Remove everything, tables and the deletion alarm included, so a deleted backup leaves no trace. */
  private async wipe(): Promise<void> {
    this.ready = false;
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
  }

  /** Runs when the backup has been idle for IDLE_DELETE_DAYS. */
  override async alarm(): Promise<void> {
    const last = Number(this.getMeta('last_used') ?? '0') || 0;
    const now = Date.now();
    if (last && now - last < IDLE_MS) {
      await this.ctx.storage.setAlarm(last + IDLE_MS);
      return;
    }
    await this.wipe();
  }

  /** For tests: how many rows and whether the backup exists. */
  stats(): { exists: boolean; rows: number } {
    if (!this.ready) return { exists: false, rows: 0 };
    const n = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM rows').toArray()[0]?.n ?? 0;
    return { exists: Boolean(this.getMeta('key_hash')), rows: n };
  }
}
