import { HLC_RE, ID_RE, SYNC_LIMITS, type Fields } from '@unstuck/shared';
import { reviveTasks, type Task } from './model';

/**
 * The pure parts of encrypted backup and sync: the recovery code, key
 * derivation, encryption of each field, the clock and the merge rules.
 * No network, storage or UI here, so every rule can be tested directly.
 *
 * How it fits together:
 * - A backup is opened by a 128-bit secret. The user sees it once as a
 *   recovery code (28 characters in 7 groups, the last two a checksum).
 * - HKDF turns the secret into three independent values: the backup's id
 *   on the server, a key the server checks (it stores only a hash), and an
 *   AES-256-GCM key that never leaves the phone.
 * - Every field of every task is encrypted on its own, bound to its task id
 *   and field name, so the server cannot read, move or swap values.
 * - Each field carries a hybrid logical clock stamped when it was edited;
 *   for each field the newer edit wins on every phone.
 */

/* ---------------- encoding ---------------- */

const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford: no I, L, O, U

export function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function base32(bytes: Uint8Array): string {
  let bits = 0;
  let acc = 0;
  let out = '';
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(acc >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(acc << (5 - bits)) & 31];
  return out;
}

function unbase32(s: string, byteLength: number): Uint8Array | null {
  const out = new Uint8Array(byteLength);
  let bits = 0;
  let acc = 0;
  let i = 0;
  for (const ch of s) {
    const v = B32.indexOf(ch);
    if (v < 0) return null;
    acc = ((acc << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      if (i >= byteLength) return null;
      out[i++] = (acc >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
  }
  // Leftover bits must be zero padding, or the code was mistyped.
  if (i !== byteLength || (acc & ((1 << bits) - 1)) !== 0) return null;
  return out;
}

const sha256 = async (data: Uint8Array): Promise<Uint8Array> => new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource));

/* ---------------- recovery code ---------------- */

export const SECRET_BYTES = 16;

export function newSecret(): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(SECRET_BYTES));
}

async function checksum(secret: Uint8Array): Promise<string> {
  const d = await sha256(secret);
  return B32[d[0]! >>> 3]! + B32[((d[0]! & 7) << 2) | (d[1]! >>> 6)]!;
}

/** `7K2M-…` : 26 characters of secret plus 2 of checksum, in groups of four. */
export async function secretToCode(secret: Uint8Array): Promise<string> {
  const raw = base32(secret) + (await checksum(secret));
  return raw.match(/.{1,4}/g)!.join('-');
}

/** Forgiving about spaces, dashes, case and look-alike letters (O→0, I/L→1). Null if mistyped. */
export async function codeToSecret(code: string): Promise<Uint8Array | null> {
  const s = code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 28) return null;
  const secret = unbase32(s.slice(0, 26), SECRET_BYTES);
  if (!secret) return null;
  return (await checksum(secret)) === s.slice(26) ? secret : null;
}

/* ---------------- keys ---------------- */

export interface SpaceKeys {
  /** The backup's id on the server. */
  space: string;
  /** Proves to the server that this phone holds the code. The server keeps only its hash. */
  key: string;
  /** AES-256-GCM. Never leaves the phone. */
  enc: CryptoKey;
}

export async function deriveKeys(secret: Uint8Array): Promise<SpaceKeys> {
  const ikm = await crypto.subtle.importKey('raw', secret as BufferSource, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const salt = new TextEncoder().encode('unstuck-backup-v1');
  const part = async (info: string): Promise<string> =>
    b64url(new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode(info) }, ikm, 256)));
  const enc = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('encrypt') },
    ikm,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { space: await part('space'), key: await part('auth'), enc };
}

/* ---------------- field encryption ---------------- */

const aad = (kind: string, id: string, field: string): Uint8Array => new TextEncoder().encode(`unstuck|${kind}|${id}|${field}`);

export async function sealValue(enc: CryptoKey, kind: string, id: string, field: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(value ?? null));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad(kind, id, field) as BufferSource }, enc, plain));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return `e1.${b64url(out)}`;
}

/** Throws if the value was not sealed with this key for exactly this task and field. */
export async function openValue(enc: CryptoKey, kind: string, id: string, field: string, sealed: unknown): Promise<unknown> {
  if (typeof sealed !== 'string' || !sealed.startsWith('e1.')) throw new Error('Not an encrypted value.');
  const raw = fromB64url(sealed.slice(3));
  if (raw.length < 12 + 16) throw new Error('Encrypted value is too short.');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: raw.slice(0, 12) as BufferSource, additionalData: aad(kind, id, field) as BufferSource },
    enc,
    raw.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as unknown;
}

/* ---------------- hybrid logical clock ---------------- */

export class Clock {
  constructor(
    readonly node: string,
    public last = 0,
    public count = 0,
  ) {}

  /** A clock for an edit made now. Always greater than any clock this phone has seen. */
  stamp(nowMs: number): string {
    if (nowMs > this.last) {
      this.last = nowMs;
      this.count = 0;
    } else if (++this.count > 9999) {
      this.last += 1;
      this.count = 0;
    }
    return `${String(this.last).padStart(13, '0')}-${String(this.count).padStart(4, '0')}-${this.node}`;
  }

  /** Move forward past a clock from another phone, so our next edit sorts after it. */
  seen(h: string, nowMs: number): void {
    if (!HLC_RE.test(h)) return;
    const ms = Number(h.slice(0, 13));
    const c = Number(h.slice(14, 18));
    if (ms > nowMs + SYNC_LIMITS.MAX_CLOCK_SKEW_MS) return;
    if (ms > this.last) {
      this.last = ms;
      this.count = c;
    } else if (ms === this.last && c > this.count) this.count = c;
  }
}

/* ---------------- sync state and merge rules ---------------- */

/** The task fields that travel. `deleted` is added for tombstones. */
export const TASK_FIELDS = [
  'title',
  'bucket',
  'energy',
  'minutes',
  'steps',
  'spice',
  'mode',
  'done',
  'doneAt',
  'created',
  'touched',
  'starts',
  'due',
  'repeat',
  'wake',
  'cue',
] as const;

/** Compile-time check: a field added to Task but not listed above would silently be lost on sync. */
type Unsynced = Exclude<keyof Task, 'id' | (typeof TASK_FIELDS)[number]>;
const everyFieldTravels: [Unsynced] extends [never] ? true : Unsynced = true;
void everyFieldTravels;

/** One field as this phone last knew it: its value as JSON, its clock, and whether the server has it. */
export interface Slot {
  j: string;
  h: string;
  sent: boolean;
}

export interface SyncState {
  v: 1;
  /** The backup this belongs to. Missing in states saved by older versions. */
  space?: string;
  /** Server sequence number this phone has pulled up to. */
  seq: number;
  node: string;
  last: number;
  count: number;
  rows: Record<string, Record<string, Slot>>;
}

export function emptyState(node: string): SyncState {
  return { v: 1, seq: 0, node, last: 0, count: 0, rows: {} };
}

export function reviveState(raw: unknown, node: string): SyncState {
  const o = raw as Partial<SyncState> | null;
  if (!o || o.v !== 1 || typeof o.rows !== 'object' || o.rows === null) return emptyState(node);
  return {
    v: 1,
    ...(typeof o.space === 'string' ? { space: o.space } : {}),
    seq: Number.isSafeInteger(o.seq) && o.seq! >= 0 ? o.seq! : 0,
    node: typeof o.node === 'string' && o.node ? o.node : node,
    last: Number(o.last) || 0,
    count: Number(o.count) || 0,
    rows: o.rows,
  };
}

/**
 * What this phone knows, ready to go into another backup that may hold tasks
 * of its own. Edits keep their clocks, so if both have the same task, the newer
 * edit of each field wins. Deletes stay behind, and every task here counts as
 * wanted: putting two backups together never takes a task out of either.
 */
export function forAnotherBackup(state: SyncState): SyncState {
  const rows: SyncState['rows'] = {};
  for (const [id, { deleted, ...fields }] of Object.entries(state.rows)) {
    if (deleted?.j === 'true') continue;
    rows[id] = Object.fromEntries(Object.entries(fields).map(([f, slot]) => [f, { ...slot, sent: false }]));
  }
  return { ...state, seq: 0, rows };
}

const fieldJson = (t: Task, f: (typeof TASK_FIELDS)[number]): string => JSON.stringify(t[f] ?? null);

/**
 * Compare the tasks with what sync last knew and stamp every field that
 * changed with a fresh clock. Tasks that disappeared get a `deleted`
 * tombstone; a task that comes back (undo) is undeleted. Returns true if
 * anything needs sending.
 */
export function noteLocal(state: SyncState, tasks: readonly Task[], clock: Clock, nowMs: number): boolean {
  let changed = false;
  const present = new Set<string>();
  const put = (id: string, f: string, j: string): void => {
    const row = (state.rows[id] ??= {});
    if (row[f]?.j === j) return;
    // An empty field sync has never seen is not an edit. Stamping it would let a
    // phone that just learned about a new field erase the value set on another.
    if (!row[f] && j === 'null') return;
    row[f] = { j, h: clock.stamp(nowMs), sent: false };
    changed = true;
  };
  for (const t of tasks) {
    // The server only accepts ids like ours; an odd one (from a very old version) stays on this phone.
    if (!ID_RE.test(t.id)) continue;
    present.add(t.id);
    for (const f of TASK_FIELDS) put(t.id, f, fieldJson(t, f));
    put(t.id, 'deleted', 'false');
  }
  for (const id of Object.keys(state.rows)) if (!present.has(id)) put(id, 'deleted', 'true');
  return changed;
}

export interface Outgoing {
  id: string;
  fields: Record<string, { value: unknown; h: string }>;
}

/** Fields the server does not have yet, grouped by task. */
export function unsent(state: SyncState): Outgoing[] {
  const out: Outgoing[] = [];
  for (const [id, row] of Object.entries(state.rows)) {
    const fields: Outgoing['fields'] = {};
    for (const [f, s] of Object.entries(row)) if (!s.sent) fields[f] = { value: JSON.parse(s.j) as unknown, h: s.h };
    if (Object.keys(fields).length) out.push({ id, fields });
  }
  return out;
}

/** Mark fields as sent, unless they were edited again while the request was in flight. */
export function markSent(state: SyncState, sent: readonly Outgoing[]): void {
  for (const o of sent) for (const [f, { h }] of Object.entries(o.fields)) if (state.rows[o.id]?.[f]?.h === h) state.rows[o.id]![f]!.sent = true;
}

/**
 * Take in decrypted fields from the server. Only fields with a newer clock
 * than ours win. Returns the ids of tasks that changed.
 */
export function applyRemote(state: SyncState, rows: ReadonlyArray<{ id: string; fields: Fields }>, clock: Clock, nowMs: number): Set<string> {
  const touched = new Set<string>();
  for (const r of rows) {
    for (const [f, { v, h }] of Object.entries(r.fields)) {
      clock.seen(h, nowMs);
      const cur = state.rows[r.id]?.[f];
      if (cur && cur.h >= h) continue;
      (state.rows[r.id] ??= {})[f] = { j: JSON.stringify(v ?? null), h, sent: true };
      touched.add(r.id);
    }
  }
  return touched;
}

/**
 * Rebuild the tasks that changed from the merged fields. A task arriving
 * with missing or unreadable fields is cleaned by the same rules as data
 * loaded from storage, or left out if nothing usable remains.
 */
export function materialize(state: SyncState, tasks: readonly Task[], touched: ReadonlySet<string>): Task[] {
  if (!touched.size) return [...tasks];
  const out = tasks.filter((t) => !touched.has(t.id));
  for (const id of touched) {
    const row = state.rows[id];
    if (!row || row.deleted?.j === 'true') continue;
    const raw: Record<string, unknown> = { id };
    for (const f of TASK_FIELDS) if (row[f]) raw[f] = JSON.parse(row[f].j) as unknown;
    const t = reviveTasks([raw])[0];
    if (t) {
      const at = tasks.findIndex((x) => x.id === id);
      if (at >= 0) out.splice(Math.min(at, out.length), 0, t);
      else out.push(t);
    }
  }
  return out;
}

/** Forget tombstones the server has had for a long time, so sync state does not grow forever. */
export function pruneState(state: SyncState, nowMs: number, keepDays = 200): void {
  const cutoff = nowMs - keepDays * 864e5;
  for (const [id, row] of Object.entries(state.rows)) {
    const d = row.deleted;
    if (d?.j === 'true' && d.sent && Number(d.h.slice(0, 13)) < cutoff) delete state.rows[id];
  }
}
