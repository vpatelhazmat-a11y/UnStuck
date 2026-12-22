/**
 * Encrypted backup and sync.
 *
 * Backups live in a "space" whose id and key are derived on the device from a
 * recovery code only the user holds. The server stores a hash of the key and
 * ciphertext it cannot read. Each field of each row carries a hybrid logical
 * clock (HLC); for every field the higher clock wins.
 */

export const SYNC_KINDS = ['task', 'step', 'win', 'pref'] as const;
export type SyncKind = (typeof SYNC_KINDS)[number];

/** 13-digit ms timestamp, 4-digit counter, node id. Sorts correctly as a string. */
export const HLC_RE = /^\d{13}-\d{4}-[A-Za-z0-9_-]{4,64}$/;

/** A space id or key: 32 bytes as base64url without padding. */
export const SPACE_PART_RE = /^[A-Za-z0-9_-]{43}$/;

export const SYNC_LIMITS = {
  MAX_CHANGES: 500,
  MAX_FIELDS: 32,
  /** Per field value as JSON. Encrypted step lists are the largest values. */
  MAX_FIELD_BYTES: 16384,
  MAX_BODY_BYTES: 512 * 1024,
  PAGE: 500,
  /** A page also stops here, so one answer never gets too big for a phone or the server. */
  MAX_PAGE_BYTES: 2 * 1024 * 1024,
  /** Different fields one row can collect over time. The app uses about 25. */
  MAX_ROW_FIELDS: 64,
  /** The most one backup can hold. Years of tasks come to a few megabytes. */
  MAX_SPACE_BYTES: 64 * 1024 * 1024,
  /** Reject clocks further ahead than this, so one bad device clock cannot win forever. */
  MAX_CLOCK_SKEW_MS: 24 * 60 * 60 * 1000,
  /** A backup nobody has opened for this long is deleted. */
  IDLE_DELETE_DAYS: 400,
} as const;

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

export interface SpaceAuth {
  space: string;
  key: string;
}

export interface SyncRequest extends SpaceAuth {
  /** Create the space if it does not exist (turning backup on). Otherwise a missing space is an error. */
  create?: boolean;
  since: number;
  changes: Change[];
}

export interface SyncResponse {
  seq: number;
  more: boolean;
  rows: Row[];
}
