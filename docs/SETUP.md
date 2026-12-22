# Setup: from this folder to a live staging server and a test build on your phone

Do these in order. Each step says what it costs and roughly how long it takes. Nothing here needs a credit card until step 2.

## 1. Your computer (15 minutes, free)

1. Install Node.js 24 from nodejs.org (or `nvm install 24`).
2. In this folder: `npm install`, then `npm run check`. Everything should pass.
3. Follow the Quick start in the README to see the app running against the mock backend.

## 2. Cloudflare: the backend (20 minutes, $5/month)

1. Create a Cloudflare account and turn on **Workers Paid** ($5/month). Durable Objects need it.
2. Turn on two-factor authentication.
3. In a terminal inside `worker/`:

```bash
npx wrangler login
npx wrangler d1 create unstuck-staging        # copy the database_id it prints
npx wrangler d1 create unstuck                # copy this one too
```

4. Paste the two ids into `worker/wrangler.jsonc` (`unstuck-staging` in the `env.staging` block, `unstuck` at the top).
5. Create the tables:

```bash
npx wrangler d1 migrations apply unstuck-staging --remote --env staging
npx wrangler d1 migrations apply unstuck --remote
```

6. Set the secrets for staging. Each command asks you to paste the value; it is never written to a file.

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"   # makes a TOKEN_SECRET
npx wrangler secret put TOKEN_SECRET --env staging
npx wrangler secret put ANTHROPIC_API_KEY --env staging
```

7. Deploy and test:

```bash
npm run deploy:staging
npm run smoke -- https://unstuck-api-staging.<your-subdomain>.workers.dev
```

8. In the Cloudflare dashboard: **Billing → Spend management**, set a monthly limit for Workers (start at $25) and budget alerts at $10 and $20.

## 3. Anthropic: the AI (10 minutes, pay per use)

1. In console.anthropic.com create two **workspaces**: `unstuck-staging` and `unstuck-production`, each with its own API key.
2. Set a **monthly spend limit** on each workspace: $20 for staging, and about twice your expected spend for production.
3. Turn on two-factor authentication.
4. When you have paying users, use **Request tier increase** on the Rate limits page. Do this before any marketing push: the Start tier's monthly cap pauses the API until the 1st of next month when it is hit.

Optional fallback: add `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` as secrets and set `BEDROCK_REGION` (for example `us-east-1`) in `wrangler.jsonc` to let Amazon Bedrock answer when Anthropic is down. Test it with the drill in RUNBOOK.md before relying on it.

## 4. Apple and Google developer accounts (1 hour, $99/year + $25 once)

1. Apple Developer Program ($99/year). Create the app in App Store Connect with the bundle id from `app/capacitor.config.ts` (`app.unstuck.tasks`; change it first if you want a different one, it can never change after the first upload). Under Certificates, Identifiers & Profiles → Identifiers → your app, tick **App Attest**.
   - Widgets and the Lock Screen timer: under Identifiers, create an **App Group** called `group.app.unstuck.tasks`, then tick **App Groups** on the app's identifier and on a second identifier, `app.unstuck.tasks.widgets` (the UnstuckWidgets extension), and add that group to both. If you change the bundle id, change the group name in `App.entitlements`, `UnstuckWidgets.entitlements`, `UnstuckNativePlugin.swift` and `UnstuckWidgets/WidgetData.swift` to match. Xcode's automatic signing can do all of this for you when you pick your team on both targets.
2. Google Play Console ($25 once). Create the app with the same package name.

## 5. Device checks: App Attest and Play Integrity (30 minutes, free)

These prove a request comes from your real app on a real phone, so nobody can script free AI calls. Production refuses devices without them.

**iPhone (App Attest)**

1. Copy your 10-character **Team ID** (top right of developer.apple.com) into `APPLE_TEAM_ID` in `worker/wrangler.jsonc`, at the top level and in `env.staging`.
2. The app already asks for the App Attest entitlement (`app/ios/App/App/App.entitlements`, environment `production`). Xcode builds from your Mac in Debug use Apple's development environment; staging accepts those because `APP_ATTEST_ALLOW_DEV` is `true` there. Production keeps it `false`.
3. One-time check of the Apple root certificate built into the server: download "Apple App Attestation Root CA" from https://www.apple.com/certificateauthority/private/ and confirm its SHA-256 fingerprint is `1C:B9:82:3B:A2:8B:A6:AD:2D:33:A0:06:94:1D:E2:AE:4F:51:3E:F1:D4:E8:31:B9:F7:E0:FA:7B:62:42:C9:32` (macOS: `openssl x509 -in Apple_App_Attestation_Root_CA.pem -noout -fingerprint -sha256`). The same certificate is in `worker/src/attest/apple.ts`.

**Android (Play Integrity)**

1. Google Cloud console: create a project (or use one), enable the **Google Play Integrity API**, and note the **project number** (a long number, not the id).
2. Play Console → your app → App integrity → Play Integrity API → **Link** that Cloud project.
3. In the Cloud project: IAM → Service accounts → create one (no roles needed) → Keys → Add key → JSON. Save the whole JSON as a secret, then delete the file:

```bash
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON --env staging   # paste the whole JSON
npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON                 # production
```

4. Build the Android app with the project number set: `GOOGLE_CLOUD_PROJECT_NUMBER=123456789012 npm run cap:android -w app` (it is written into the native config during sync).
5. Optional but recommended: Play Console → App integrity → App signing → copy the **SHA-256 certificate fingerprint** into `ANDROID_CERT_SHA256` in `wrangler.jsonc` (colons are fine). Then only your signed app passes.
6. The free Play Integrity quota is 10,000 checks a day. Each Android device uses one when it registers and one a week after that, so this covers roughly 50,000 daily Android users. Ask Google for more in the Play Console well before you get near it.

After deploying, `npm run smoke` shows `iosChecks: true` and `androidChecks: true`.

## 5b. Optional sign-in: Apple and Google (30 minutes, free)

Sign-in is optional for users, and the app hides the button until it's set up. The server never needs your users' names or emails.

**iPhone (Sign in with Apple)**

1. developer.apple.com → Identifiers → your app → tick **Sign in with Apple** and **Time Sensitive Notifications** (so the "five minutes are up" alert can get through a Focus). The app already asks for both in `App.entitlements`.
2. For deleting accounts (Apple asks apps to revoke the sign-in): Keys → **+** → tick Sign in with Apple → Configure → pick your app → Continue → Register. Download the `.p8` file (only once) and note the **Key ID**.
3. Put the Key ID in `APPLE_SIGNIN_KEY_ID` in `worker/wrangler.jsonc` (top level and `env.staging`), save the key as a secret, then delete the file:

```bash
npx wrangler secret put APPLE_SIGNIN_PRIVATE_KEY --env staging   # paste the whole .p8 file
npx wrangler secret put APPLE_SIGNIN_PRIVATE_KEY                 # production
```

Without the key, sign-in still works and accounts are still deleted; only the revoke step is skipped. `APPLE_TEAM_ID` (step 5) must be set too.

**Android (Sign in with Google)**

1. Google Cloud console, same project as Play Integrity → APIs & Services → **OAuth consent screen**: External, app name Lilypip, your support email, scopes `openid` only. Publish it.
2. Credentials → Create credentials → OAuth client ID → **Android**: package `app.unstuck.tasks` and the SHA-1 of your signing key (Play Console → App integrity → App signing; add the upload key's SHA-1 as a second Android client for test builds).
3. Credentials → Create credentials → OAuth client ID → **Web application** (no URLs needed). Copy its client id. This is the one the app asks Google to make tokens for.
4. Put that web client id in `app/.env.local` as `VITE_GOOGLE_WEB_CLIENT_ID=….apps.googleusercontent.com`, and in `GOOGLE_CLIENT_IDS` in `worker/wrangler.jsonc` (top level and `env.staging`). It isn't a secret.
5. Test on a phone signed in to a Google account. Settings → Account → Sign in with Google.

The recovery code is kept in iCloud Keychain on iPhone and in Google's Block Store on Android. Both need the phone to have a screen lock, and the person to have iCloud Keychain or Google backup turned on; without them, sign-in still works and the person types the code on a new phone as before.

## 6. A test build on your phone

1. In `app/.env.local` set `VITE_API_URL=https://unstuck-api-staging.<your-subdomain>.workers.dev`.
2. iPhone (Mac with Xcode): `npm run cap:ios -w app`, pick your team under Signing, press Run. For TestFlight: Product → Archive → Distribute.
3. Android (Android Studio): `GOOGLE_CLOUD_PROJECT_NUMBER=… npm run cap:android -w app`, press Run. For the Play internal test track: Build → Generate Signed App Bundle.

Staging runs device checks in `optional` mode: a phone that passes is bound to its key, and a simulator or emulator without checks still gets in, so testers are never stuck. Quotas apply to every device either way.

## 7. RevenueCat: the paywall (45 minutes, free until you earn $2,500/month)

1. Create the products in App Store Connect (a subscription group with monthly $4.99 and yearly $34.99 with a 7-day free trial, plus a non-consumable lifetime $79.99) and the same three in Play Console. For the launch offer, add a $24.99 first-year introductory price to the yearly product.
2. In RevenueCat: create a project, add both apps, import the products, create an entitlement called exactly `pro` and attach all three products, then create the **current offering** with the Monthly, Annual and Lifetime packages.
3. Copy the two **public** SDK keys into `app/.env.local`: `VITE_RC_IOS_KEY=appl_…` and `VITE_RC_ANDROID_KEY=goog_…`. These are meant to ship inside the app.
4. Once the app exists in App Store Connect, put its numeric Apple ID (App Information) in `VITE_APP_STORE_ID`. It turns on "Rate Lilypip" in Settings on iPhone; Android needs nothing. Put the same number in `APP_STORE_ID` in `worker/wrangler.jsonc` so `https://<your server>/get` opens the App Store on iPhones. Use that link in posts, with a name for each place: `/get?c=tiktok`.
5. Terms and privacy: the backend serves both at `/terms` and `/privacy`, and the app links to them automatically. Put your name or company in `LEGAL_NAME` and a support email in `CONTACT_EMAIL` in `worker/wrangler.jsonc` (top level and `env.staging`), then redeploy. To host your own pages instead, set `VITE_TERMS_URL` and `VITE_PRIVACY_URL`. Apple rejects subscription apps without both links on the paywall. Have a lawyer read both pages before launch.
6. Webhooks → add `https://<api>/v1/webhooks/revenuecat` with a long random Authorization value. Save the same value with `wrangler secret put REVENUECAT_WEBHOOK_AUTH`.
7. **Required:** save a RevenueCat secret API key with `wrangler secret put REVENUECAT_API_KEY`. Without it, a buyer who reinstalls the app and taps Restore would not get Pro back on the new install. `npm run smoke` shows `purchasesLookup: true` once it is set.
8. Test with sandbox accounts: an Apple sandbox tester (Settings → Developer on the phone) and a Play licence tester. Sandbox trials last minutes, not days, so you can watch a renewal and a cancellation.

To try the paywall in a browser without any store, build with `VITE_FAKE_STORE=1 npx vite build --mode test`. A normal production build refuses that setting, so the fake store can never ship.

## Offline starter library (once, about an hour, under $1)

With your Anthropic key set up (`ant auth login`, or `ANTHROPIC_API_KEY`), run `npm run starters -w worker`. It sends two Message Batches to Claude Haiku 5.5 and writes about 1,000 ready-made breakdowns to `app/src/starters.json`. It can be stopped and re-run. Then `npm run check` and commit the file.

## 8. Production

Production is the top level of `wrangler.jsonc`. It runs with `ATTESTATION_MODE=required`: a new device must pass App Attest or Play Integrity, and every token refresh on iPhone must carry a fresh signed assertion. Set the same secrets without `--env staging`, check `npm run smoke` shows `devices: "required"` with both checks `true`, then `npm run deploy`.

The register endpoint is limited to 60 requests a minute per IP address, on top of the device checks.
