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

1. Apple Developer Program ($99/year). Create the app in App Store Connect with the bundle id from `app/capacitor.config.ts` (`app.unstuck.tasks`; change it first if you want a different one, it can never change after the first upload).
2. Google Play Console ($25 once). Create the app with the same package name.

## 5. A test build on your phone

1. In `app/.env.local` set `VITE_API_URL=https://unstuck-api-staging.<your-subdomain>.workers.dev`.
2. iPhone (Mac with Xcode): `npm run cap:ios -w app`, pick your team under Signing, press Run. For TestFlight: Product → Archive → Distribute.
3. Android (Android Studio): `npm run cap:android -w app`, press Run. For the Play internal test track: Build → Generate Signed App Bundle.

The staging server accepts devices without App Attest or Play Integrity, so testers can use AI right away. Quotas still apply to every device.

## 6. RevenueCat (when the paywall is built, next stage)

1. Create a project with an entitlement called `pro` and three products: monthly $4.99, yearly $34.99 with a 7-day trial, lifetime $79.99.
2. Webhooks → add `https://<api>/v1/webhooks/revenuecat` with a long random Authorization value. Save the same value with `wrangler secret put REVENUECAT_WEBHOOK_AUTH`.
3. **Required:** save a RevenueCat secret API key with `wrangler secret put REVENUECAT_API_KEY`. Without it, a buyer who reinstalls the app and taps Restore would not get Pro back on the new install. `npm run smoke` shows `purchasesLookup: true` once it is set.

## 7. Production

Production is the top level of `wrangler.jsonc`. It **refuses new devices** (`ATTESTATION_MODE=required`) until App Attest and Play Integrity verification ships in the next stage. That is deliberate: it stops anyone from farming free AI calls before device checks exist. Set the same secrets without `--env staging`, then `npm run deploy`.
