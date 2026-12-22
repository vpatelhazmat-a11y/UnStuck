/** What every server answer has in common, and how versions compare. */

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

export interface ApiErrorBody {
  error: { code: ErrorCode; message: string; resetAt?: number | null; retryAfter?: number };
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
