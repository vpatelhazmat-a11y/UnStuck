/// <reference types="vite/client" />

/** The version in app/package.json, put in by vite.config.ts. */
declare const __APP_VERSION__: string;

interface ImportMetaEnv {
  /** Base URL of the Lilypip API, e.g. https://unstuck-api.example.workers.dev. Empty = on-device only. */
  readonly VITE_API_URL?: string;
  /** RevenueCat public SDK keys (safe to ship in the app). */
  readonly VITE_RC_IOS_KEY?: string;
  readonly VITE_RC_ANDROID_KEY?: string;
  /** Public pages the paywall must link to (store rules). */
  readonly VITE_TERMS_URL?: string;
  readonly VITE_PRIVACY_URL?: string;
  /** Google OAuth web client id. Android's Sign in with Google asks for a token made for it. Empty hides Google sign-in. */
  readonly VITE_GOOGLE_WEB_CLIENT_ID?: string;
  /** The app's numeric id in App Store Connect. Shows "Rate Lilypip" in Settings on iPhone. Empty hides it. */
  readonly VITE_APP_STORE_ID?: string;
  /** "1" = fake store for development and automated tests. Never set for store builds. */
  readonly VITE_FAKE_STORE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
