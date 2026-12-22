import { HLC_RE, ID_RE, SYNC_KINDS, SYNC_LIMITS, type Change, type FieldValue, type Fields, type SyncKind, type Valid } from '@unstuck/shared';

/**
 * Local-first sync rules, shared by the Durable Object and its tests.
 *
 * Every synced row is a set of fields. Each field carries its value and a
 * hybrid logical clock (HLC) string. For each field the higher HLC wins,
 * so two devices editing different fields of the same task both keep their edit.
 * Deletes are a `deleted: true` field (a tombstone), never a hard delete.
 */

const FIELD_NAME_RE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isKind = (value: unknown): value is SyncKind => (SYNC_KINDS as readonly unknown[]).includes(value);

const invalid = (message: string): { ok: false; message: string } => ({ ok: false, message });

export interface SyncBody {
  create: boolean;
  since: number;
  changes: Change[];
}

function parseField(raw: unknown, where: string, now: number): Valid<FieldValue> {
  if (!isObject(raw)) return invalid(`${where} must be {v, h}.`);
  if (typeof raw.h !== 'string' || !HLC_RE.test(raw.h)) return invalid(`${where}.h is not a valid clock.`);
  if (Number(raw.h.slice(0, 13)) > now + SYNC_LIMITS.MAX_CLOCK_SKEW_MS) return invalid(`${where}.h is too far in the future.`);
  if (raw.v === undefined) return invalid(`${where}.v is missing.`);
  if (JSON.stringify(raw.v).length > SYNC_LIMITS.MAX_FIELD_BYTES) return invalid(`${where}.v is too large.`);
  return { ok: true, value: { v: raw.v, h: raw.h } };
}

function parseChange(raw: unknown, where: string, now: number): Valid<Change> {
  if (!isObject(raw)) return invalid(`${where} must be an object.`);
  if (!isKind(raw.kind)) return invalid(`${where}.kind is invalid.`);
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id)) return invalid(`${where}.id is invalid.`);
  if (!isObject(raw.fields)) return invalid(`${where}.fields must be an object.`);
  const entries = Object.entries(raw.fields);
  if (!entries.length || entries.length > SYNC_LIMITS.MAX_FIELDS) return invalid(`${where} must have 1 to ${SYNC_LIMITS.MAX_FIELDS} fields.`);

  const fields: Fields = {};
  for (const [name, rawField] of entries) {
    if (!FIELD_NAME_RE.test(name)) return invalid(`${where} has an invalid field name.`);
    const field = parseField(rawField, `${where}.fields.${name}`, now);
    if (!field.ok) return field;
    fields[name] = field.value;
  }
  return { ok: true, value: { kind: raw.kind, id: raw.id, fields } };
}

export function parseSyncBody(body: unknown, now: number): Valid<SyncBody> {
  if (!isObject(body)) return invalid('Expected a JSON object.');
  const { since = 0, changes: rawChanges = [] } = body;
  if (typeof since !== 'number' || !Number.isSafeInteger(since) || since < 0) return invalid('`since` must be a non-negative integer.');
  if (!Array.isArray(rawChanges)) return invalid('`changes` must be an array.');
  if (rawChanges.length > SYNC_LIMITS.MAX_CHANGES) return invalid(`At most ${SYNC_LIMITS.MAX_CHANGES} changes per request.`);

  const changes: Change[] = [];
  for (const [i, raw] of rawChanges.entries()) {
    const change = parseChange(raw, `changes[${i}]`, now);
    if (!change.ok) return change;
    changes.push(change.value);
  }
  return { ok: true, value: { create: body.create === true, since, changes } };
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
