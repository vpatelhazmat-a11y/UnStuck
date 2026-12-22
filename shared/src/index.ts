/**
 * Shared contract between the Lilypip app and its backend.
 * Pure TypeScript with no dependencies, so both sides validate the same way.
 */

export const LIMITS = {
  /** AI actions per rolling 24 hours. */
  FREE_DAILY: 5,
  PRO_DAILY: 60,
  /** Brain dump text the server will accept. */
  DUMP_MAX_CHARS: 4000,
  TITLE_MAX: 90,
  STEP_MAX: 140,
  STEPS_MAX: 16,
  SPLIT_MIN: 2,
  SPLIT_MAX: 5,
  ITEMS_MAX: 30,
  /** Existing task titles sent as context, so Claude does not repeat them. */
  EXISTING_MAX: 60,
  MINUTES_MAX: 600,
} as const;

export const BUCKETS = ['now', 'soon', 'someday'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const ENERGIES = ['low', 'medium', 'high'] as const;
export type Energy = (typeof ENERGIES)[number];

export const MODES = ['', 'studying', 'cleaning', 'work', 'admin', 'creative'] as const;
export type Mode = (typeof MODES)[number];

/** Step size, 1 = big chunks … 5 = tiny crumbs. */
export type Spice = 1 | 2 | 3 | 4 | 5;

export interface SortItem {
  title: string;
  bucket: Bucket;
  energy: Energy;
  minutes: number | null;
}

export interface SortResult {
  items: SortItem[];
  /** True when the text suggests the person may be in crisis. */
  concern: boolean;
}

export interface StepsResult {
  steps: string[];
  concern: boolean;
}

export interface SortRequest {
  text: string;
  existing?: string[];
}

export interface BreakdownRequest {
  task: string;
  spice: Spice;
  mode: Mode;
  done?: string[];
}

export interface SplitRequest {
  task: string;
  step: string;
}

export interface QuotaInfo {
  limit: number;
  remaining: number;
  /** Epoch ms when the next action frees up, or null when not at the limit. */
  resetAt: number | null;
}

export interface MeResponse {
  pro: boolean;
  quota: QuotaInfo;
}

export interface AiResponse<T> {
  result: T;
  quota: QuotaInfo;
  /** Which path answered, for diagnostics only. */
  via: 'primary' | 'fallback' | 'mock';
}

export interface ConfigResponse {
  aiEnabled: boolean;
  syncEnabled: boolean;
  banner: string | null;
  minAppVersion: string;
  /** Anonymous daily totals may be offered. Missing on older servers. */
  countsEnabled?: boolean;
}

/* ---------------- anonymous daily totals ---------------- */

/** Everything that is ever counted. Never text, never times, never an id. */
export const COUNT_METRICS = ['open', 'stone', 'task', 'timer', 'breakdown', 'dump', 'sit', 'share', 'outside', 'nudge_tap', 'paywall', 'buy'] as const;
export type CountMetric = (typeof COUNT_METRICS)[number];

/** How long someone has had the app, kept coarse on purpose. */
export const COUNT_STAGES = ['week1', 'month1', 'later'] as const;
export type CountStage = (typeof COUNT_STAGES)[number];

export interface CountsDay {
  /** The phone's own calendar day. */
  day: string;
  /** How many since the last report. */
  add: Partial<Record<CountMetric, number>>;
  /** Which of them this phone is reporting for the first time that day. */
  first: CountMetric[];
}

export interface CountsReport {
  stage: CountStage;
  days: CountsDay[];
}

/** One phone can't move a total by more than this per thing and day in one report. */
export const COUNT_MAX = 200;
export const COUNT_DAYS_MAX = 4;

/**
 * Proof that a request comes from the real app on a real device.
 * iOS: `token` is an App Attest attestation (kind 'attestation') or assertion (kind 'assertion').
 * Android: `token` is a Play Integrity token (always kind 'attestation').
 * The device signs the string `unstuck|<purpose>|<deviceId>|<challenge>`.
 */
export interface DeviceProof {
  kind: 'attestation' | 'assertion';
  keyId: string;
  token: string;
  challenge: string;
}

/** The exact string a device signs for a device check. Server and app must agree byte for byte. */
export function clientDataFor(purpose: 'register' | 'refresh', deviceId: string, challenge: string): string {
  return `unstuck|${purpose}|${deviceId}|${challenge}`;
}

export interface RegisterRequest {
  deviceId: string;
  platform: 'ios' | 'android' | 'web';
  appVersion: string;
  proof?: DeviceProof;
}

export interface RefreshRequest {
  proof?: DeviceProof;
}

export interface ChallengeResponse {
  challenge: string;
  expiresAt: number;
}

export interface TokenResponse {
  token: string;
  expiresAt: number;
}

/* ---------------- encrypted backup and sync ---------------- */

/**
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

export type ErrorCode =
  | 'bad_request'
  | 'too_large'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'ai_disabled'
  | 'ai_unavailable'
  | 'sync_disabled'
  | 'pro_required'
  | 'attestation_required'
  | 'signin_unavailable'
  | 'internal';

/* ---------------- optional sign-in ---------------- */

export type SignInProvider = 'apple' | 'google';

export interface AccountResponse {
  signedIn: boolean;
  provider?: SignInProvider;
  /** When this phone signed in. */
  since?: number;
}

export interface NonceResponse {
  nonce: string;
  expiresAt: number;
}

export interface SignInRequest {
  provider: SignInProvider;
  idToken: string;
  nonce: string;
}

export function validateSignInRequest(body: unknown): Valid<SignInRequest> {
  if (!body || typeof body !== 'object') return { ok: false, message: 'Expected a JSON object.' };
  const b = body as Record<string, unknown>;
  if (b.provider !== 'apple' && b.provider !== 'google') return { ok: false, message: 'Unknown sign-in provider.' };
  if (typeof b.idToken !== 'string' || b.idToken.length < 20 || b.idToken.length > 8192) return { ok: false, message: 'Missing sign-in token.' };
  if (typeof b.nonce !== 'string' || !/^[A-Za-z0-9_.-]{20,200}$/.test(b.nonce)) return { ok: false, message: 'Missing sign-in nonce.' };
  return { ok: true, value: { provider: b.provider, idToken: b.idToken, nonce: b.nonce } };
}

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; resetAt?: number | null; retryAfter?: number };
}

/* ---------------- text helpers ---------------- */

/** Collapse whitespace, strip control characters, trim. */
export function clean(input: unknown): string {
  if (typeof input !== 'string') return '';
  return (
    input
      // oxlint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

/** Cut to a maximum length on a character boundary (keeps surrogate pairs intact). */
export function cut(s: string, max: number): string {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max).join('').trimEnd();
}

export const isBucket = (v: unknown): v is Bucket => typeof v === 'string' && (BUCKETS as readonly string[]).includes(v);
export const isEnergy = (v: unknown): v is Energy => typeof v === 'string' && (ENERGIES as readonly string[]).includes(v);
export const isMode = (v: unknown): v is Mode => typeof v === 'string' && (MODES as readonly string[]).includes(v);
export const isSpice = (v: unknown): v is Spice => v === 1 || v === 2 || v === 3 || v === 4 || v === 5;

/** IDs used for devices and synced rows. */
export const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/* ---------------- result normalizers ---------------- */

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Turn whatever the model (or a server) returned into a safe SortResult.
 * Returns null when nothing usable is left.
 */
export function normalizeSort(raw: unknown): SortResult | null {
  if (!isObj(raw) || !Array.isArray(raw.items)) return null;
  const seen = new Set<string>();
  const items: SortItem[] = [];
  for (const it of raw.items) {
    if (!isObj(it)) continue;
    const title = cut(clean(it.title), LIMITS.TITLE_MAX);
    if (!title) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const m = typeof it.minutes === 'number' && Number.isFinite(it.minutes) ? Math.round(it.minutes) : NaN;
    items.push({
      title,
      bucket: isBucket(it.bucket) ? it.bucket : 'soon',
      energy: isEnergy(it.energy) ? it.energy : 'medium',
      minutes: m >= 1 ? Math.min(LIMITS.MINUTES_MAX, m) : null,
    });
    if (items.length >= LIMITS.ITEMS_MAX) break;
  }
  if (!items.length) return null;
  return { items, concern: raw.concern === true };
}

/** Turn a raw steps payload into a safe StepsResult, or null. */
export function normalizeSteps(raw: unknown, max: number = LIMITS.STEPS_MAX): StepsResult | null {
  if (!isObj(raw) || !Array.isArray(raw.steps)) return null;
  const steps: string[] = [];
  for (const s of raw.steps) {
    const t = cut(clean(typeof s === 'string' ? s.replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '') : ''), LIMITS.STEP_MAX);
    if (t) steps.push(t);
    if (steps.length >= max) break;
  }
  if (!steps.length) return null;
  return { steps, concern: raw.concern === true };
}

/* ---------------- request validators ---------------- */

export type Valid<T> = { ok: true; value: T } | { ok: false; message: string };

export function validateSortRequest(body: unknown): Valid<SortRequest> {
  if (!isObj(body)) return { ok: false, message: 'Expected a JSON object.' };
  if (typeof body.text !== 'string') return { ok: false, message: '`text` must be a string.' };
  const text = body.text.trim();
  if (!text) return { ok: false, message: '`text` is empty.' };
  if (text.length > LIMITS.DUMP_MAX_CHARS) return { ok: false, message: `\`text\` is longer than ${LIMITS.DUMP_MAX_CHARS} characters.` };
  let existing: string[] = [];
  if (body.existing !== undefined) {
    if (!Array.isArray(body.existing)) return { ok: false, message: '`existing` must be an array of strings.' };
    existing = body.existing
      .map((x) => cut(clean(x), LIMITS.TITLE_MAX))
      .filter(Boolean)
      .slice(0, LIMITS.EXISTING_MAX);
  }
  return { ok: true, value: { text, existing } };
}

export function validateBreakdownRequest(body: unknown): Valid<BreakdownRequest> {
  if (!isObj(body)) return { ok: false, message: 'Expected a JSON object.' };
  const task = cut(clean(body.task), LIMITS.TITLE_MAX);
  if (!task) return { ok: false, message: '`task` is required.' };
  const spice = body.spice === undefined ? 3 : body.spice;
  if (!isSpice(spice)) return { ok: false, message: '`spice` must be 1 to 5.' };
  const mode = body.mode === undefined ? '' : body.mode;
  if (!isMode(mode)) return { ok: false, message: '`mode` is not a known mode.' };
  let done: string[] = [];
  if (body.done !== undefined) {
    if (!Array.isArray(body.done)) return { ok: false, message: '`done` must be an array of strings.' };
    done = body.done
      .map((x) => cut(clean(x), LIMITS.STEP_MAX))
      .filter(Boolean)
      .slice(0, LIMITS.STEPS_MAX);
  }
  return { ok: true, value: { task, spice, mode, done } };
}

export function validateSplitRequest(body: unknown): Valid<SplitRequest> {
  if (!isObj(body)) return { ok: false, message: 'Expected a JSON object.' };
  const task = cut(clean(body.task), LIMITS.TITLE_MAX);
  const step = cut(clean(body.step), LIMITS.STEP_MAX);
  if (!task || !step) return { ok: false, message: '`task` and `step` are required.' };
  return { ok: true, value: { task, step } };
}

export function validateCounts(body: unknown, now: number): Valid<CountsReport> {
  if (!isObj(body)) return { ok: false, message: 'Expected a JSON object.' };
  const stage = COUNT_STAGES.find((x) => x === body.stage);
  if (!stage) return { ok: false, message: '`stage` is invalid.' };
  if (!Array.isArray(body.days) || body.days.length < 1 || body.days.length > COUNT_DAYS_MAX) return { ok: false, message: '`days` is invalid.' };
  const days: CountsDay[] = [];
  for (const d of body.days) {
    if (!isObj(d) || typeof d.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d.day)) return { ok: false, message: '`day` is invalid.' };
    // Phones are in every time zone, so allow a day either side of the server's.
    const at = Date.parse(`${d.day}T12:00:00Z`);
    if (!(Math.abs(at - now) < (COUNT_DAYS_MAX + 1.5) * 864e5) || at - now > 1.5 * 864e5) return { ok: false, message: '`day` is out of range.' };
    if (days.some((x) => x.day === d.day)) return { ok: false, message: 'Each day once.' };
    const src = isObj(d.add) ? d.add : {};
    const add: CountsDay['add'] = {};
    for (const m of COUNT_METRICS) {
      const n = src[m];
      if (typeof n === 'number' && Number.isInteger(n) && n > 0) add[m] = Math.min(n, COUNT_MAX);
    }
    const said = Array.isArray(d.first) ? d.first : [];
    days.push({ day: d.day, add, first: COUNT_METRICS.filter((m) => add[m] && said.includes(m)) });
  }
  return { ok: true, value: { stage, days } };
}

export function validateRegisterRequest(body: unknown): Valid<RegisterRequest> {
  if (!isObj(body)) return { ok: false, message: 'Expected a JSON object.' };
  if (typeof body.deviceId !== 'string' || !ID_RE.test(body.deviceId)) return { ok: false, message: '`deviceId` is invalid.' };
  const platform = body.platform;
  if (platform !== 'ios' && platform !== 'android' && platform !== 'web') return { ok: false, message: '`platform` is invalid.' };
  const appVersion = typeof body.appVersion === 'string' && /^\d{1,4}(\.\d{1,4}){0,3}$/.test(body.appVersion) ? body.appVersion : '0.0.0';
  if (body.proof === undefined) return { ok: true, value: { deviceId: body.deviceId, platform, appVersion } };
  const proof = validateProof(body.proof);
  if (!proof.ok) return proof;
  return { ok: true, value: { deviceId: body.deviceId, platform, appVersion, proof: proof.value } };
}

export function validateProof(v: unknown): Valid<DeviceProof> {
  if (!isObj(v)) return { ok: false, message: '`proof` must be an object.' };
  if (v.kind !== 'attestation' && v.kind !== 'assertion') return { ok: false, message: '`proof.kind` is invalid.' };
  if (typeof v.keyId !== 'string' || v.keyId.length > 256) return { ok: false, message: '`proof.keyId` is invalid.' };
  if (typeof v.token !== 'string' || !v.token || v.token.length > 16384) return { ok: false, message: '`proof.token` is invalid.' };
  if (typeof v.challenge !== 'string' || v.challenge.length > 256) return { ok: false, message: '`proof.challenge` is invalid.' };
  return { ok: true, value: { kind: v.kind, keyId: v.keyId, token: v.token, challenge: v.challenge } };
}

/** Compare dotted versions. Returns -1, 0 or 1. Non-numeric parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((x) => parseInt(x, 10) || 0);
  const pb = b.split('.').map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}
