import type { UserVault } from './vault';

/** Everything the Worker can see. Vars come from wrangler.jsonc, secrets from `wrangler secret put`. */
export interface Env {
  VAULT: DurableObjectNamespace<UserVault>;
  DB: D1Database;
  AI_RL: RateLimit;
  API_RL: RateLimit;

  ENVIRONMENT: string;
  AI_ENABLED: string;
  /** anthropic | mock. `mock` is refused in production. */
  AI_PROVIDER: string;
  MODEL: string;
  ANTHROPIC_BASE_URL: string;
  BEDROCK_REGION: string;
  BEDROCK_MODEL: string;
  /** required | off. `off` is refused in production. */
  ATTESTATION_MODE: string;
  FREE_DAILY_LIMIT: string;
  PRO_DAILY_LIMIT: string;
  MIN_APP_VERSION: string;
  ALLOWED_ORIGINS: string;
  /** RevenueCat entitlement identifier that means Pro. */
  RC_ENTITLEMENT: string;

  /* secrets */
  ANTHROPIC_API_KEY?: string;
  /** At least 32 random bytes, base64 or hex. Signs device tokens. */
  TOKEN_SECRET?: string;
  /** The exact Authorization header value configured in RevenueCat's webhook settings. */
  REVENUECAT_WEBHOOK_AUTH?: string;
  /** RevenueCat secret API key (v1). Lets the webhook confirm entitlements with RevenueCat. */
  REVENUECAT_API_KEY?: string;
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
}

export const isProduction = (env: Env): boolean => env.ENVIRONMENT === 'production';

export function intVar(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
