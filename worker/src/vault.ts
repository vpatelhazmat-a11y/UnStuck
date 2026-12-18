import { DurableObject } from 'cloudflare:workers';
import type { QuotaInfo } from '@unstuck/shared';
import type { Binding } from './attest';
import type { Env } from './env';

export const DAY_MS = 24 * 60 * 60 * 1000;
/** Lifetime purchases never expire. */
export const FOREVER = 253402300799000;

export type ReserveResult = { ok: true; useId: number; quota: QuotaInfo; pro: boolean } | { ok: false; quota: QuotaInfo; pro: boolean };

/**
 * One UserVault per device. It holds that device's quota and Pro status
 * in its own SQLite database, so no single
 * database is shared by every user and one busy user cannot slow another.
 *
 * Calls into a Durable Object run one at a time, so reserve() can never
 * hand out more actions than the limit, even under a burst of requests.
 */
export class UserVault extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.blockConcurrencyWhile(async () => {
      this.sql.exec(`
        CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS uses (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS uses_at ON uses(at);
        CREATE TABLE IF NOT EXISTS rows (
          kind TEXT NOT NULL, id TEXT NOT NULL, fields TEXT NOT NULL, seq INTEGER NOT NULL,
          PRIMARY KEY (kind, id)
        );
        CREATE INDEX IF NOT EXISTS rows_seq ON rows(seq);
      `);
    });
  }

  /* ---------------- meta ---------------- */

  private getMeta(key: string): string | null {
    const r = this.sql.exec<{ value: string }>('SELECT value FROM meta WHERE key = ?', key).toArray()[0];
    return r ? r.value : null;
  }

  private setMeta(key: string, value: string): void {
    this.sql.exec('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
  }

  /** Record that the device registered; keeps first-seen and latest app version. */
  register(platform: string, appVersion: string, now: number): void {
    if (!this.getMeta('first_seen')) this.setMeta('first_seen', String(now));
    this.setMeta('platform', platform);
    this.setMeta('app_version', appVersion);
  }

  /* ---------------- device check binding ---------------- */

  getBinding(): Binding | null {
    const raw = this.getMeta('binding');
    if (!raw) return null;
    try {
      return JSON.parse(raw) as Binding;
    } catch {
      return null;
    }
  }

  /**
   * Save the result of a successful device check. For iOS assertions the
   * counter must have risen since the last saved one; two refreshes racing
   * with the same assertion cannot both win.
   */
  saveBinding(next: Binding): boolean {
    const cur = this.getBinding();
    if (cur && next.keyId && cur.keyId === next.keyId && next.counter !== 0 && next.counter <= cur.counter) return false;
    this.setMeta('binding', JSON.stringify(next));
    return true;
  }

  /* ---------------- Pro ---------------- */

  private proUntil(): number {
    return Number(this.getMeta('pro_until') ?? '0') || 0;
  }

  isPro(now: number): boolean {
    return this.proUntil() > now;
  }

  /**
   * Apply a RevenueCat entitlement change. Events can arrive out of order,
   * so an event older than the last one applied is ignored.
   */
  applyEntitlement(proUntil: number, eventTs: number): boolean {
    const last = Number(this.getMeta('rc_event_ts') ?? '0') || 0;
    if (eventTs < last) return false;
    this.setMeta('rc_event_ts', String(eventTs));
    this.setMeta('pro_until', String(Math.max(0, Math.min(FOREVER, proUntil))));
    return true;
  }

  /* ---------------- quota ---------------- */

  private quotaInfo(limit: number, now: number): QuotaInfo {
    const since = now - DAY_MS;
    const used = this.sql.exec<{ n: number }>('SELECT COUNT(*) AS n FROM uses WHERE at > ?', since).one().n;
    let resetAt: number | null = null;
    if (used >= limit) {
      const oldest = this.sql.exec<{ at: number }>('SELECT at FROM uses WHERE at > ? ORDER BY at ASC LIMIT 1', since).toArray()[0];
      resetAt = oldest ? oldest.at + DAY_MS : now + DAY_MS;
    }
    return { limit, remaining: Math.max(0, limit - used), resetAt };
  }

  quota(freeLimit: number, proLimit: number, now: number): { quota: QuotaInfo; pro: boolean } {
    const pro = this.isPro(now);
    return { quota: this.quotaInfo(pro ? proLimit : freeLimit, now), pro };
  }

  /** Take one AI action from the rolling 24-hour allowance, if any is left. */
  reserve(freeLimit: number, proLimit: number, now: number): ReserveResult {
    this.sql.exec('DELETE FROM uses WHERE at <= ?', now - DAY_MS);
    const pro = this.isPro(now);
    const limit = pro ? proLimit : freeLimit;
    const before = this.quotaInfo(limit, now);
    if (before.remaining <= 0) return { ok: false, quota: before, pro };
    const useId = this.sql.exec<{ id: number }>('INSERT INTO uses (at) VALUES (?) RETURNING id', now).one().id;
    return { ok: true, useId, quota: this.quotaInfo(limit, now), pro };
  }

  /** Give an action back when the AI call failed, so failures never cost the user. */
  release(useId: number): void {
    this.sql.exec('DELETE FROM uses WHERE id = ?', useId);
  }

  /* ---------------- deletion ---------------- */

  /**
   * Erase everything this device stored with us: usage history and device
   * details (backups are separate; see BackupSpace.erase). Purchase state is
   * kept so a paying user does not lose what they bought; RevenueCat holds
   * the purchase record itself. Rows from the old per-device sync are removed.
   */
  wipe(): void {
    this.ctx.storage.transactionSync(() => {
      this.sql.exec('DELETE FROM rows');
      this.sql.exec('DELETE FROM uses');
      this.sql.exec("DELETE FROM meta WHERE key NOT IN ('pro_until', 'rc_event_ts')");
    });
  }
}
