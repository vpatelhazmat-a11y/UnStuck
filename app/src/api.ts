import {
  type AccountResponse,
  type NonceResponse,
  type SignInProvider,
  clientDataFor,
  normalizeSort,
  normalizeSteps,
  type AiResponse,
  type ApiErrorBody,
  type BreakdownRequest,
  type ChallengeResponse,
  type DeviceProof,
  type ConfigResponse,
  type CountsReport,
  type ErrorCode,
  type MeResponse,
  type QuotaInfo,
  type SortRequest,
  type SortResult,
  type SpaceAuth,
  type SyncRequest,
  type SyncResponse,
  type SplitRequest,
  type StepsResult,
  type TokenResponse,
} from '@unstuck/shared';
import type { DeviceCheck } from './devicecheck';
import { secrets } from './secrets';
import * as store from './storage';

/**
 * The only door to the Lilypip backend. Every failure becomes an ApiError
 * with a plain `kind`, so the UI can always fall back to on-device features
 * instead of showing an error page.
 */

export type FailKind =
  /** No connection, or the request timed out. */
  | 'offline'
  /** Today's AI allowance is used up. */
  | 'quota'
  /** Too many requests in a short time. */
  | 'rate'
  /** AI is switched off or its providers are down. */
  | 'unavailable'
  /** This build has no backend, or the server will not register this device. */
  | 'off'
  /** Anything else. */
  | 'error';

export class ApiError extends Error {
  constructor(
    public readonly kind: FailKind,
    message: string,
    public readonly resetAt: number | null = null,
    public readonly code: ErrorCode | null = null,
  ) {
    super(message);
  }
}

const AI_TIMEOUT_MS = 25_000;
const OTHER_TIMEOUT_MS = 8_000;
const SYNC_TIMEOUT_MS = 20_000;

export interface ApiOptions {
  baseUrl: string;
  appVersion: string;
  platform: 'ios' | 'android' | 'web';
  fetch?: typeof fetch;
  now?: () => number;
  /** Apple App Attest / Play Integrity. Absent in a browser. */
  deviceCheck?: DeviceCheck;
  /** The AI helps left changed, or the server refused this phone. */
  onChange?: () => void;
}

interface StoredToken {
  token: string;
  expiresAt: number;
}

function isToken(v: unknown): v is StoredToken {
  return typeof v === 'object' && v !== null && typeof (v as StoredToken).token === 'string' && typeof (v as StoredToken).expiresAt === 'number';
}

function parseToken(raw: string | null): StoredToken | null {
  if (!raw) return null;
  try {
    const v: unknown = JSON.parse(raw);
    return isToken(v) ? v : null;
  } catch {
    return null;
  }
}

export function newDeviceId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return `d_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

function kindFor(code: ErrorCode | null, status: number): FailKind {
  switch (code) {
    case 'quota_exceeded':
      return 'quota';
    case 'rate_limited':
      return 'rate';
    case 'ai_disabled':
    case 'ai_unavailable':
      return 'unavailable';
    case 'attestation_required':
      return 'off';
    default:
      return status >= 500 ? 'unavailable' : 'error';
  }
}

export class Api {
  private readonly base: string;
  private readonly f: typeof fetch;
  private readonly now: () => number;
  private tokenPromise: Promise<string> | null = null;
  /** undefined until the saved token has been read once. */
  private tokenCache: StoredToken | null | undefined = undefined;
  /** Set when the server refuses this device; stops retrying until restart. */
  private refused = false;

  constructor(private readonly opts: ApiOptions) {
    this.base = opts.baseUrl.replace(/\/+$/, '');
    this.f = opts.fetch ?? fetch.bind(globalThis);
    this.now = opts.now ?? Date.now;
  }

  /** False when this build has no server or the server refused the device. */
  get enabled(): boolean {
    return Boolean(this.base) && !this.refused;
  }

  /** How many AI helps are left, as the server last told us. */
  get quota(): QuotaInfo | null {
    return store.get<QuotaInfo | null>('quota', null);
  }

  get deviceId(): string {
    let id = store.get<string | null>('device', null);
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = newDeviceId();
      store.set('device', id, true);
    }
    return id;
  }

  /* ---------------- transport ---------------- */

  private async raw(method: string, path: string, body: unknown, token: string | null, timeoutMs: number): Promise<{ status: number; data: unknown }> {
    if (!this.base) throw new ApiError('off', 'No server configured.');
    if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new ApiError('offline', 'You’re offline.');
    let res: Response;
    try {
      res = await this.f(`${this.base}${path}`, {
        method,
        headers: {
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new ApiError('offline', 'Couldn’t reach Pip’s server.');
    }
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      /* non-JSON error page from a proxy; handled by status below */
    }
    return { status: res.status, data };
  }

  private fail(status: number, data: unknown): ApiError {
    const err = (data as ApiErrorBody | null)?.error;
    const code = err?.code ?? null;
    const kind = kindFor(code, status);
    if (kind === 'quota' && err?.resetAt !== undefined) this.setQuota({ limit: this.quota?.limit ?? 0, remaining: 0, resetAt: err.resetAt ?? null });
    return new ApiError(kind, err?.message ?? `Request failed (${status}).`, err?.resetAt ?? null, code);
  }

  private setQuota(q: QuotaInfo): void {
    store.set('quota', q);
    this.opts.onChange?.();
  }

  /* ---------------- device token ---------------- */

  /** A one-time challenge and the device's signature over it, or null when this device cannot prove itself. */
  private async proof(purpose: 'register' | 'refresh', kind: 'attestation' | 'assertion'): Promise<DeviceProof | null> {
    const dc = this.opts.deviceCheck;
    if (!dc || !(await dc.available())) return null;
    const ch = await this.raw('GET', '/v1/device/challenge', undefined, null, OTHER_TIMEOUT_MS);
    if (ch.status !== 200) throw this.fail(ch.status, ch.data);
    const { challenge } = ch.data as ChallengeResponse;
    const clientData = clientDataFor(purpose, this.deviceId, challenge);
    try {
      const parts = kind === 'assertion' ? await dc.assert(clientData) : await dc.attest(clientData);
      return parts ? { kind, keyId: parts.keyId, token: parts.token, challenge } : null;
    } catch {
      // The device could not make a proof (older phone, simulator, Play services missing). The server decides.
      return null;
    }
  }

  private async register(): Promise<StoredToken> {
    const proof = await this.proof('register', 'attestation');
    const r = await this.raw(
      'POST',
      '/v1/device/register',
      { deviceId: this.deviceId, platform: this.opts.platform, appVersion: this.opts.appVersion, ...(proof ? { proof } : {}) },
      null,
      OTHER_TIMEOUT_MS,
    );
    if (r.status !== 200) {
      const e = this.fail(r.status, r.data);
      if (e.kind === 'off') {
        this.refused = true;
        this.opts.onChange?.();
      }
      throw e;
    }
    if (proof) this.opts.deviceCheck?.keep(proof.keyId);
    return r.data as TokenResponse;
  }

  /**
   * Swap the token for a fresh one. The server may ask for a device check:
   * iPhone answers with a quick assertion, Android with a new Play Integrity
   * token. If that is not possible, the caller falls back to a full sign-up.
   */
  private async refresh(old: string): Promise<StoredToken | null> {
    let r = await this.raw('POST', '/v1/device/refresh', undefined, old, OTHER_TIMEOUT_MS);
    if (r.status === 403 && (r.data as ApiErrorBody | null)?.error?.code === 'attestation_required') {
      const proof = (await this.proof('refresh', 'assertion')) ?? (await this.proof('refresh', 'attestation'));
      if (!proof) return null;
      r = await this.raw('POST', '/v1/device/refresh', { proof }, old, OTHER_TIMEOUT_MS);
      if (r.status === 403) {
        // The saved key is no longer accepted (for example after restoring onto a new phone).
        this.opts.deviceCheck?.forget();
        return null;
      }
      if (r.status === 200 && proof.kind === 'attestation') this.opts.deviceCheck?.keep(proof.keyId);
    }
    if (r.status === 200) return r.data as TokenResponse;
    if (r.status === 401) return null;
    throw this.fail(r.status, r.data);
  }

  /**
   * The sign-in token lives in the Keychain (iPhone) or Keystore-encrypted
   * storage (Android), not in ordinary app storage. Older versions kept it in
   * Preferences; it moves across on first read. If secure storage fails, the
   * token stays in Preferences so the phone isn't asked for a fresh device
   * check on every launch.
   */
  private async loadToken(): Promise<StoredToken | null> {
    if (this.tokenCache !== undefined) return this.tokenCache;
    let t = parseToken(await secrets.get('token').catch(() => null));
    const legacy = store.get<StoredToken | null>('token', null);
    if (!t && isToken(legacy)) {
      t = legacy;
      await this.saveToken(legacy);
    } else if (t && legacy !== null) store.remove('token');
    this.tokenCache = t;
    return t;
  }

  private async saveToken(t: StoredToken): Promise<void> {
    this.tokenCache = t;
    try {
      await secrets.set('token', JSON.stringify(t));
      store.remove('token');
    } catch {
      store.set('token', t, true);
    }
  }

  /** A valid token, refreshing or registering as needed. Concurrent callers share one attempt. */
  private token(forceNew = false): Promise<string> {
    if (this.tokenPromise) return this.tokenPromise;
    this.tokenPromise = (async () => {
      const saved = await this.loadToken();
      if (!forceNew && saved && saved.expiresAt - 5 * 60_000 > this.now()) return saved.token;
      let next: StoredToken | null = saved ? await this.refresh(saved.token) : null;
      if (!next) next = await this.register();
      await this.saveToken(next);
      return next.token;
    })().finally(() => {
      this.tokenPromise = null;
    });
    return this.tokenPromise;
  }

  /** An authenticated call. A 401 gets one fresh token and one retry. */
  private async authed<T>(method: string, path: string, body: unknown, timeoutMs: number): Promise<T> {
    if (!this.enabled) throw new ApiError('off', 'Pip’s AI isn’t available in this version.');
    let r = await this.raw(method, path, body, await this.token(), timeoutMs);
    if (r.status === 401) r = await this.raw(method, path, body, await this.token(true), timeoutMs);
    if (r.status !== 200) throw this.fail(r.status, r.data);
    return r.data as T;
  }

  /* ---------------- endpoints ---------------- */

  async config(): Promise<ConfigResponse | null> {
    if (!this.base) return null;
    try {
      const r = await this.raw('GET', '/v1/config', undefined, null, OTHER_TIMEOUT_MS);
      return r.status === 200 ? (r.data as ConfigResponse) : null;
    } catch {
      return null;
    }
  }

  async me(): Promise<MeResponse> {
    const r = await this.authed<MeResponse>('GET', '/v1/me', undefined, OTHER_TIMEOUT_MS);
    this.setQuota(r.quota);
    return r;
  }

  /** Ask the server to confirm a purchase with RevenueCat now. Returns the server's view of Pro and quota. */
  async refreshPurchases(): Promise<MeResponse> {
    const r = await this.authed<MeResponse>('POST', '/v1/me/purchases', undefined, OTHER_TIMEOUT_MS);
    this.setQuota(r.quota);
    return r;
  }

  /** Anonymous daily totals. False when the server has them switched off. */
  async counts(report: CountsReport): Promise<boolean> {
    return (await this.authed<{ ok: boolean }>('POST', '/v1/counts', report, OTHER_TIMEOUT_MS)).ok === true;
  }

  async deleteMe(): Promise<void> {
    await this.authed('DELETE', '/v1/me', undefined, OTHER_TIMEOUT_MS);
    store.remove('quota');
  }

  /* ---------------- optional sign-in ---------------- */

  account(): Promise<AccountResponse> {
    return this.authed<AccountResponse>('GET', '/v1/account', undefined, OTHER_TIMEOUT_MS);
  }

  signInNonce(): Promise<NonceResponse> {
    return this.authed<NonceResponse>('GET', '/v1/account/nonce', undefined, OTHER_TIMEOUT_MS);
  }

  signIn(provider: SignInProvider, idToken: string, nonce: string): Promise<AccountResponse> {
    return this.authed<AccountResponse>('POST', '/v1/account/signin', { provider, idToken, nonce }, OTHER_TIMEOUT_MS);
  }

  async signOut(): Promise<void> {
    await this.authed('POST', '/v1/account/signout', undefined, OTHER_TIMEOUT_MS);
  }

  /** `authorizationCode` from a fresh Sign in with Apple lets the server revoke it, as Apple asks. */
  async deleteAccount(authorizationCode?: string): Promise<void> {
    await this.authed('DELETE', '/v1/account', authorizationCode ? { authorizationCode } : undefined, OTHER_TIMEOUT_MS);
  }

  /** Push encrypted changes to a backup and pull newer ones. */
  sync(req: SyncRequest): Promise<SyncResponse> {
    return this.authed<SyncResponse>('POST', '/v1/sync', req, SYNC_TIMEOUT_MS);
  }

  /** Delete a backup for every phone that uses it. */
  async deleteSpace(auth: SpaceAuth): Promise<void> {
    await this.authed('POST', '/v1/sync/delete', auth, OTHER_TIMEOUT_MS);
  }

  private async ai<T>(path: string, body: unknown, normalize: (raw: unknown) => T | null): Promise<T> {
    const r = await this.authed<AiResponse<unknown>>('POST', path, body, AI_TIMEOUT_MS);
    if (r.quota) this.setQuota(r.quota);
    // Trust nothing: the same checks the server ran, run again before anything is shown.
    const result = normalize(r.result);
    if (result === null) throw new ApiError('unavailable', 'Pip got a jumbled answer.');
    return result;
  }

  sort(req: SortRequest): Promise<SortResult> {
    return this.ai('/v1/ai/sort', req, normalizeSort);
  }

  breakdown(req: BreakdownRequest): Promise<StepsResult> {
    return this.ai('/v1/ai/breakdown', req, (raw) => normalizeSteps(raw));
  }

  split(req: SplitRequest): Promise<StepsResult> {
    return this.ai('/v1/ai/split', req, (raw) => normalizeSteps(raw, 5));
  }
}
