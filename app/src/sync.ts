import { SYNC_LIMITS, type Change, type Fields, type SpaceAuth, type SyncRequest, type SyncResponse } from '@unstuck/shared';
import {
  Clock,
  applyRemote,
  b64url,
  codeToSecret,
  deriveKeys,
  emptyState,
  forAnotherBackup,
  fromB64url,
  markSent,
  materialize,
  newSecret,
  noteLocal,
  openValue,
  pruneState,
  reviveState,
  sealValue,
  secretToCode,
  unsent,
  type Outgoing,
  type SpaceKeys,
  type SyncState,
} from './backup';
import type { Task } from './model';
import type { Secrets } from './secrets';

/**
 * Runs encrypted backup and sync: turning it on (a new recovery code),
 * joining with a code on another phone, and the push-pull loop after edits.
 * Only one run happens at a time; edits made during a run trigger another.
 */

export interface SyncTransport {
  sync(req: SyncRequest): Promise<SyncResponse>;
  deleteSpace(auth: SpaceAuth): Promise<void>;
}

export interface SyncDeps {
  transport: SyncTransport;
  secrets: Secrets;
  loadState(): unknown;
  saveState(state: SyncState | null): void;
  /** The tasks to back up (none while the sample tasks are showing). */
  tasks(): Task[];
  /** Replace the tasks after a merge. `changed` lists the task ids that came from another phone. */
  setTasks(tasks: Task[], changed: ReadonlySet<string>): void;
  canWrite(): boolean;
  now(): number;
  onStatus?(s: SyncStatus): void;
}

export type SyncProblem = 'offline' | 'pro' | 'gone' | 'paused' | 'error' | null;

export interface SyncStatus {
  on: boolean;
  busy: boolean;
  lastOk: number | null;
  problem: SyncProblem;
  /** Tasks restored by the safety net instead of deleting them everywhere. */
  rescued: number;
}

export class SyncCodeError extends Error {}

/** A name for this phone in its clocks, so two phones never stamp the same one. */
const newNode = (): string => b64url(crypto.getRandomValues(new Uint8Array(6)));

const SECRET = 'backup';
const BATCH_BYTES = 300 * 1024;
/** More open tasks than this vanishing at once looks like lost data, not deliberate deletes. */
const SAFETY_MIN = 10;

/** The error shape the app's Api client throws. */
interface ApiLike {
  kind?: string;
  code?: string | null;
}

/** True when a code will never open a backup: it was deleted, or the code is wrong. Anything else may work later. */
export const opensNothing = (e: unknown): boolean => e instanceof SyncCodeError || problemFor(e) === 'gone';

function problemFor(e: unknown): SyncProblem {
  const err = e as ApiLike;
  if (err?.code === 'not_found' || err?.code === 'forbidden') return 'gone';
  if (err?.code === 'pro_required') return 'pro';
  if (err?.code === 'sync_disabled') return 'paused';
  if (err?.kind === 'offline' || err?.kind === 'rate' || err?.kind === 'unavailable') return 'offline';
  return 'error';
}

export class Syncer {
  private keys: SpaceKeys | null = null;
  private state: SyncState | null = null;
  private clock: Clock | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private timer: ReturnType<typeof setTimeout> | null = null;
  readonly status: SyncStatus = { on: false, busy: false, lastOk: null, problem: null, rescued: 0 };

  constructor(private readonly d: SyncDeps) {}

  /** Load the saved secret, if backup is on. */
  async init(): Promise<void> {
    const s = await this.d.secrets.get(SECRET);
    if (!s) {
      this.d.saveState(null);
      return this.emit();
    }
    this.keys = await deriveKeys(fromB64url(s));
    this.state = reviveState(this.d.loadState(), newNode());
    // The app was closed halfway through opening another backup. Start from what this one holds.
    if (this.state.space && this.state.space !== this.keys.space) this.state = emptyState(newNode());
    this.clock = new Clock(this.state.node, this.state.last, this.state.count);
    this.status.on = true;
    this.emit();
  }

  get on(): boolean {
    return this.status.on;
  }

  /** The recovery code for this phone's backup, to show again. */
  async code(): Promise<string | null> {
    const s = await this.d.secrets.get(SECRET);
    return s ? secretToCode(fromB64url(s)) : null;
  }

  /** Turn backup on with a brand-new backup. Returns the recovery code to show the user. */
  async enable(): Promise<string> {
    const secret = newSecret();
    await this.switchTo(secret, true);
    return secretToCode(secret);
  }

  /**
   * Open an existing backup on this phone. Returns how many tasks it added to
   * those already here. If this phone has another backup, all of that one's
   * tasks go along, and it stays on the server as it was.
   */
  async join(code: string): Promise<number> {
    const secret = await codeToSecret(code);
    if (!secret) throw new SyncCodeError('That code doesn’t look right. Check each group of four and try again.');
    await this.catchUp();
    const before = new Set(this.d.tasks().map((t) => t.id));
    await this.switchTo(secret, false);
    return this.d.tasks().filter((t) => !before.has(t.id)).length;
  }

  /** Turn backup off on this phone. With `deleteBackup`, also delete it on the server for every phone. */
  async disable(deleteBackup: boolean): Promise<void> {
    if (deleteBackup && this.keys) await this.d.transport.deleteSpace({ space: this.keys.space, key: this.keys.key });
    await this.d.secrets.remove(SECRET);
    this.reset();
  }

  /** Call after any local edit. Syncs a couple of seconds later, so a burst of edits is one request. */
  changed(delayMs = 2500): void {
    if (!this.status.on || this.status.problem === 'gone') return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.run();
    }, delayMs);
  }

  /** Sync now. Never throws; problems land in `status`. */
  async run(): Promise<void> {
    if (!this.status.on || this.status.problem === 'gone') return;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    this.running = (async () => {
      do {
        this.again = false;
        const keys = this.keys;
        let problem: SyncProblem = null;
        try {
          await this.cycle(false);
          if (this.state && unsent(this.state).length && !this.d.canWrite()) problem = 'pro';
        } catch (e) {
          problem = problemFor(e);
        }
        // If backup was turned off or started over meanwhile, how this run went no longer matters.
        if (this.keys === keys) this.status.problem = problem;
      } while (this.again && this.on && this.status.problem === null);
    })();
    try {
      await this.running;
    } finally {
      this.running = null;
      this.emit();
    }
  }

  /* ---------------- internals ---------------- */

  /** Fetch what other phones added to the backup this phone is about to leave. */
  private async catchUp(): Promise<void> {
    await this.running;
    if (!this.on) return;
    try {
      await this.cycle(false);
    } catch (e) {
      // A deleted backup has nothing more to give. For anything else, leaving now could miss something.
      if (problemFor(e) !== 'gone') throw e;
    }
  }

  /** Make the backup that `secret` opens this phone's own. If that fails, the one it had takes over again. */
  private async switchTo(secret: Uint8Array, create: boolean): Promise<void> {
    const had = { keys: this.keys, state: this.state, clock: this.clock };
    const { problem } = this.status;
    this.keys = await deriveKeys(secret);
    this.state = had.state ? forAnotherBackup(had.state) : emptyState(newNode());
    this.clock = new Clock(this.state.node, this.state.last, this.state.count);
    Object.assign(this.status, { on: true, problem: null });
    try {
      await this.cycle(create);
      // Turned off again while it was opening.
      if (!this.on) return;
      await this.d.secrets.set(SECRET, b64url(secret));
    } catch (e) {
      if (had.state && this.on) {
        Object.assign(this, had);
        this.status.problem = problem;
        this.persist();
      } else this.reset();
      throw e;
    } finally {
      this.emit();
    }
  }

  private reset(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.keys = null;
    this.state = null;
    this.clock = null;
    Object.assign(this.status, { on: false, busy: false, lastOk: null, problem: null, rescued: 0 });
    this.d.saveState(null);
    this.emit();
  }

  private emit(): void {
    this.d.onStatus?.({ ...this.status });
  }

  private persist(): void {
    if (!this.keys || !this.state || !this.clock) return;
    this.state.space = this.keys.space;
    this.state.last = this.clock.last;
    this.state.count = this.clock.count;
    this.d.saveState(this.state);
  }

  /**
   * Safety net: if many open tasks vanished at once (storage lost, a bug),
   * put them back from the sync state instead of deleting them on every phone.
   */
  private rescue(tasks: Task[]): Task[] {
    const st = this.state!;
    const here = new Set(tasks.map((t) => t.id));
    const missingOpen = Object.entries(st.rows)
      .filter(([id, row]) => !here.has(id) && row.deleted?.j !== 'true' && row.done?.j !== 'true' && row.title)
      .map(([id]) => id);
    const openHere = tasks.filter((t) => !t.done).length;
    if (missingOpen.length < SAFETY_MIN || missingOpen.length <= openHere) return tasks;
    const restored = materialize(st, tasks, new Set(missingOpen));
    this.status.rescued += missingOpen.length;
    this.d.setTasks(restored, new Set(missingOpen));
    return restored;
  }

  /** One full push and pull, until the server has everything and this phone has caught up. */
  private async cycle(create: boolean): Promise<void> {
    const keys = this.keys!;
    const st = this.state!;
    const clock = this.clock!;
    /** Backup was turned off, or started over, while this run was waiting. */
    const stopped = (): boolean => this.keys !== keys;
    this.status.busy = true;
    this.emit();
    try {
      let tasks = this.rescue(this.d.tasks());
      if (noteLocal(st, tasks, clock, this.d.now())) this.persist();
      let first = true;
      for (;;) {
        const batch = this.d.canWrite() || create ? this.nextBatch(st) : [];
        const changes = await this.seal(keys, batch);
        if (stopped()) return;
        const res = await this.d.transport.sync({ space: keys.space, key: keys.key, since: st.seq, changes, ...(create && first ? { create: true } : {}) });
        first = false;
        markSent(st, batch);
        const rows = await this.open(keys, res.rows);
        if (stopped()) return;
        const touched = applyRemote(st, rows, clock, this.d.now());
        if (touched.size) {
          tasks = materialize(st, this.d.tasks(), touched);
          this.d.setTasks(tasks, touched);
          // Values cleaned while rebuilding get a fresh clock, so every phone ends up identical.
          noteLocal(st, this.d.tasks(), clock, this.d.now());
        }
        st.seq = res.seq;
        this.persist();
        if (!res.more && !(batch.length && unsent(st).length && (this.d.canWrite() || create))) break;
      }
      pruneState(st, this.d.now());
      this.persist();
      this.status.lastOk = this.d.now();
    } finally {
      if (!stopped()) this.status.busy = false;
    }
  }

  /** Unsent fields, as many as fit in one request. */
  private nextBatch(st: SyncState): Outgoing[] {
    const out: Outgoing[] = [];
    let bytes = 0;
    for (const o of unsent(st)) {
      // Rough size after encryption: base64 of the JSON plus overhead per field.
      const size = Object.values(o.fields).reduce((n, f) => n + JSON.stringify(f.value).length * 1.4 + 80, 64);
      if (out.length && (out.length >= SYNC_LIMITS.MAX_CHANGES || bytes + size > BATCH_BYTES)) break;
      out.push(o);
      bytes += size;
    }
    return out;
  }

  private async seal(keys: SpaceKeys, batch: Outgoing[]): Promise<Change[]> {
    return Promise.all(
      batch.map(async (o) => {
        const fields: Fields = {};
        for (const [f, { value, h }] of Object.entries(o.fields)) fields[f] = { v: await sealValue(keys.enc, 'task', o.id, f, value), h };
        return { kind: 'task' as const, id: o.id, fields };
      }),
    );
  }

  /** Decrypt rows from the server. A field that fails to decrypt is skipped, never trusted. */
  private async open(keys: SpaceKeys, rows: SyncResponse['rows']): Promise<Array<{ id: string; fields: Fields }>> {
    const out: Array<{ id: string; fields: Fields }> = [];
    for (const r of rows) {
      if (r.kind !== 'task') continue;
      const fields: Fields = {};
      for (const [f, { v, h }] of Object.entries(r.fields)) {
        try {
          fields[f] = { v: await openValue(keys.enc, 'task', r.id, f, v), h };
        } catch {
          /* damaged or not ours */
        }
      }
      if (Object.keys(fields).length) out.push({ id: r.id, fields });
    }
    return out;
  }
}
