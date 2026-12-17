/**
 * Local-first sync rules, shared by the Durable Object and its tests.
 *
 * Every synced row is a set of fields. Each field carries its value and a
 * hybrid logical clock (HLC) string. For each field the higher HLC wins,
 * so two devices editing different fields of the same task both keep their edit.
 * Deletes are a `deleted: true` field (a tombstone), never a hard delete.
 */

export const SYNC_KINDS = ['task', 'step', 'win', 'pref'] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** 13-digit ms timestamp, 4-digit counter, node id. Sorts correctly as a string. */
export const HLC_RE = /^\d{13}-\d{4}-[A-Za-z0-9_-]{4,64}$/;

export interface FieldValue {
  v: unknown;
  h: string;
}

export type Fields = Record<string, FieldValue>;

export interface Change {
  kind: SyncKind;
  id: string;
  fields: Fields;
}

export interface Row extends Change {
  seq: number;
}

export const SYNC_LIMITS = {
  MAX_CHANGES: 500,
  MAX_FIELDS: 32,
  MAX_FIELD_BYTES: 4096,
  MAX_BODY_BYTES: 512 * 1024,
  PAGE: 500,
  /** Reject clocks further ahead than this, so one bad device clock cannot win forever. */
  MAX_CLOCK_SKEW_MS: 24 * 60 * 60 * 1000,
} as const;

const FIELD_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const ROW_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export type ParseResult = { ok: true; since: number; changes: Change[] } | { ok: false; message: string };

export function parseSyncBody(body: unknown, now: number): ParseResult {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, message: 'Expected a JSON object.' };
  const o = body as Record<string, unknown>;
  const since = o.since ?? 0;
  if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0) return { ok: false, message: '`since` must be a non-negative integer.' };
  const raw = o.changes ?? [];
  if (!Array.isArray(raw)) return { ok: false, message: '`changes` must be an array.' };
  if (raw.length > SYNC_LIMITS.MAX_CHANGES) return { ok: false, message: `At most ${SYNC_LIMITS.MAX_CHANGES} changes per request.` };
  const changes: Change[] = [];
  for (const [i, c] of raw.entries()) {
    if (typeof c !== 'object' || c === null || Array.isArray(c)) return { ok: false, message: `changes[${i}] must be an object.` };
    const ch = c as Record<string, unknown>;
    if (!(SYNC_KINDS as readonly unknown[]).includes(ch.kind)) return { ok: false, message: `changes[${i}].kind is invalid.` };
    if (typeof ch.id !== 'string' || !ROW_ID_RE.test(ch.id)) return { ok: false, message: `changes[${i}].id is invalid.` };
    if (typeof ch.fields !== 'object' || ch.fields === null || Array.isArray(ch.fields))
      return { ok: false, message: `changes[${i}].fields must be an object.` };
    const entries = Object.entries(ch.fields as Record<string, unknown>);
    if (!entries.length || entries.length > SYNC_LIMITS.MAX_FIELDS)
      return { ok: false, message: `changes[${i}] must have 1 to ${SYNC_LIMITS.MAX_FIELDS} fields.` };
    const fields: Fields = {};
    for (const [name, fv] of entries) {
      if (!FIELD_NAME_RE.test(name)) return { ok: false, message: `changes[${i}] has an invalid field name.` };
      if (typeof fv !== 'object' || fv === null || Array.isArray(fv)) return { ok: false, message: `changes[${i}].fields.${name} must be {v, h}.` };
      const f = fv as Record<string, unknown>;
      if (typeof f.h !== 'string' || !HLC_RE.test(f.h)) return { ok: false, message: `changes[${i}].fields.${name}.h is not a valid clock.` };
      if (Number(f.h.slice(0, 13)) > now + SYNC_LIMITS.MAX_CLOCK_SKEW_MS)
        return { ok: false, message: `changes[${i}].fields.${name}.h is too far in the future.` };
      if (!('v' in f)) return { ok: false, message: `changes[${i}].fields.${name}.v is missing.` };
      const encoded = JSON.stringify(f.v);
      if (encoded === undefined || encoded.length > SYNC_LIMITS.MAX_FIELD_BYTES)
        return { ok: false, message: `changes[${i}].fields.${name}.v is too large or not JSON.` };
      fields[name] = { v: JSON.parse(encoded) as unknown, h: f.h };
    }
    changes.push({ kind: ch.kind as SyncKind, id: ch.id, fields });
  }
  return { ok: true, since, changes };
}

/**
 * Merge incoming fields into existing ones. Returns the merged fields and
 * whether anything changed. Ties on the clock keep the existing value, which
 * makes the merge idempotent: sending the same change twice is harmless.
 */
export function mergeFields(existing: Fields | null, incoming: Fields): { fields: Fields; changed: boolean } {
  const out: Fields = { ...(existing ?? {}) };
  let changed = false;
  for (const [name, fv] of Object.entries(incoming)) {
    const cur = out[name];
    if (!cur || fv.h > cur.h) {
      out[name] = fv;
      changed = true;
    }
  }
  return { fields: out, changed };
}
