import type { BackupSpace } from './space';
import type { UserVault } from './vault';

/** Everything the Worker can see. Vars come from wrangler.jsonc, secrets from `wrangler secret put`. */
export interface Env {
  VAULT: DurableObjectNamespace<UserVault>;
  /** Encrypted backups, one per recovery code. */
  SPACES: DurableObjectNamespace<BackupSpace>;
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
  /** required | optional | off. Production always behaves as `required`. */
  ATTESTATION_MODE: string;
  /** Apple developer Team ID, e.g. ABCDE12345. */
  APPLE_TEAM_ID: string;
  IOS_BUNDLE_ID: string;
  /** "true" accepts App Attest keys from development builds run from Xcode. Never in production. */
  APP_ATTEST_ALLOW_DEV: string;
  ANDROID_PACKAGE: string;
  /** Optional comma-separated base64url SHA-256 digests of the app signing certificate. */
  ANDROID_CERT_SHA256: string;
  /** Android devices re-prove themselves this often (Play Integrity has a daily quota). */
  ANDROID_REATTEST_DAYS: string;
  FREE_DAILY_LIMIT: string;
  PRO_DAILY_LIMIT: string;
  /** AI calls a day for everyone together (budget.ts). 0 means no ceiling. */
  AI_DAILY_CEILING?: string;
  MIN_APP_VERSION: string;
  ALLOWED_ORIGINS: string;
  /** RevenueCat entitlement identifier that means Pro. */
  RC_ENTITLEMENT: string;
  /** Your name or company, shown on /privacy and /terms. */
  LEGAL_NAME?: string;
  /** Support email shown on /privacy and /terms. */
  CONTACT_EMAIL?: string;
  /** The app's numeric Apple ID in App Store Connect, for the /get link. Empty sends iPhones to the page instead. */
  APP_STORE_ID?: string;
  /** Extra comma-separated audiences for Sign in with Apple tokens. The iOS bundle id is always accepted. */
  APPLE_SIGNIN_AUDIENCES?: string;
  /** Comma-separated Google OAuth client ids whose ID tokens we accept (the web client id the Android app asks for). Empty turns Google sign-in off. */
  GOOGLE_CLIENT_IDS?: string;
  /** Key ID of the "Sign in with Apple" key (.p8) used to revoke Apple sign-ins when an account is deleted. */
  APPLE_SIGNIN_KEY_ID?: string;

  /* secrets */
  ANTHROPIC_API_KEY?: string;
  /** At least 32 random bytes, base64 or hex. Signs device tokens. */
  TOKEN_SECRET?: string;
  /** The secret before the last rotation. Tokens it signed keep working until they are refreshed. Remove it after 30 days. */
  TOKEN_SECRET_PREVIOUS?: string;
  /** The exact Authorization header value configured in RevenueCat's webhook settings. */
  REVENUECAT_WEBHOOK_AUTH?: string;
  /** RevenueCat secret API key (v1). Lets the webhook confirm entitlements with RevenueCat. */
  REVENUECAT_API_KEY?: string;
  /** Google Cloud service account key (JSON) with access to the Play Integrity API. */
  GOOGLE_SERVICE_ACCOUNT_JSON?: string;
  AWS_ACCESS_KEY_ID?: string;
  AWS_SECRET_ACCESS_KEY?: string;
  /** Contents of the "Sign in with Apple" .p8 key. With APPLE_SIGNIN_KEY_ID and APPLE_TEAM_ID, deleting an account also revokes the Apple sign-in. */
  APPLE_SIGNIN_PRIVATE_KEY?: string;
}

export const isProduction = (env: Env): boolean => env.ENVIRONMENT === 'production';

/** A comma-separated setting as a list, without blanks. */
export const listVar = (value: string | undefined): string[] =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

export function intVar(value: string | undefined, fallback: number, min: number, max: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
