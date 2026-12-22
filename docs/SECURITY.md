# Security and privacy

## Built so far

| Area | What is in place | Where |
| --- | --- | --- |
| API key | Lives only in Cloudflare secrets. The app never talks to Anthropic. | `worker/src/ai/providers.ts` |
| Device identity | Signed 24-hour device tokens (HMAC-SHA256), refreshable for 30 days. Forged, tampered and expired tokens are refused (tested). | `worker/src/token.ts` |
| Device checks | iPhone: App Attest. The server checks Apple's certificate chain to a pinned root, the nonce, app id, counter and key id, then requires a signed assertion with a rising counter on every token refresh. Android: Play Integrity Standard, decoded on the server; package, request hash, freshness, Play-recognised app, genuine device and (optionally) signing certificate are all checked, and the device is re-checked every 7 days. Challenges are single-purpose, signed, and expire in 5 minutes. Tested with genuine Apple attestation data and more than 70 tampering cases; malformed input is refused, never a server error. | `worker/src/attest/` |
| New devices in production | Must pass the device check (`ATTESTATION_MODE=required`). Staging is `optional` so simulators still work. | `worker/src/routes/device.ts` (`register`) |
| Spend | Rolling 24 h quota per device in its Durable Object (burst-safe, tested); 10 AI calls/min per device; failed calls refunded; a daily ceiling on AI calls for everyone together (`AI_DAILY_CEILING`, 50,000), so one bad day can't spend the month; spend limits at Anthropic and Cloudflare (SETUP.md). | `worker/src/vault.ts` |
| Backup storage | One backup holds at most 64 MB, a row at most 64 fields, and an answer about 2 MB. A mistyped code or a deleted backup leaves nothing stored. | `worker/src/space.ts` |
| Phone backups | On Android only the list and settings go into the phone's own backup, and to Google only when it is locked with the screen lock. Tokens and keys stay out. | `app/android/app/src/main/res/xml/data_extraction_rules.xml` |
| Input | JSON only, size caps before parsing (16 KB AI, 512 KB sync), strict validators shared with the app. | `worker/src/http.ts`, `shared/src/index.ts` |
| Prompt injection | User text sits inside tags the user cannot close; the model has no tools, URLs or secrets; output must match a JSON schema and is re-validated on both sides. | `worker/src/ai/prompts.ts` |
| Rendering | All user and AI text is escaped before display; a test checks that markup in a step shows as text. Strict Content-Security-Policy: own scripts only, network only to the API. | `app/src/dom.ts`, `app/vite.config.ts` |
| Logging | One line per request: route, status, time, provider, token counts, a 6-character device prefix. Never task text, never error messages that might echo it. Cloudflare's automatic request logs are off, because they would keep IP addresses. | `worker/src/index.ts` |
| Crisis content | The model returns a `concern` flag, and without the AI the phone checks for a few phrases itself; the app shows a calm card with 988 and findahelpline.com. Nothing about it is logged or stored. | `app/index.html` (`#careOv`), `app/src/care.ts` |
| Paywall | Prices come from the store, never from the app. Apple's required renewal and cancellation text and the terms and privacy links are on the paywall. The browser-only fake store is blocked from production builds. | `app/src/purchases.ts`, `app/vite.config.ts` |
| Purchases | Pro is decided on the server from RevenueCat webhooks (shared secret, compared in constant time), deduplicated, and confirmed with RevenueCat's API when its key is set (otherwise ordered by event time). Delivery records are deleted after 90 days. | `worker/src/revenuecat.ts` |
| Deletion | `DELETE /v1/me` erases usage history and device details; purchase state is kept so a payer keeps what they bought. | `worker/src/vault.ts` (`wipe`) |
| iOS privacy | `PrivacyInfo.xcprivacy` declares UserDefaults use (reason CA92.1) and user content sent for app functionality, not linked, no tracking. Export compliance answered in Info.plist. | `app/ios/App/App/` |
| Supply chain | Dependabot for npm and Actions; install scripts allowed only for esbuild and workerd (npm 11 `allowScripts`). | `.github/dependabot.yml`, `package.json` |

## Also in place

- Device sign-in token in the Keychain / Keystore-encrypted storage (falls back to Preferences only if secure storage fails, so the phone isn't re-checked every launch).
- Encrypted backups: per-field AES-GCM on the device with a key from the user's recovery code.
- In-app Delete my data, wired to `DELETE /v1/me` and the backup delete.
- Privacy policy and terms at `/privacy` and `/terms` (`worker/src/legal.ts`), naming Cloudflare, Anthropic, Amazon (fallback), RevenueCat, Apple and Google. Pages have no scripts and a `default-src 'none'` CSP. The App Store privacy label and Google data-safety answers to match are in `docs/STORE.md`.

## Your checklist (accounts)

- [ ] Two-factor authentication on Cloudflare, Anthropic, AWS, Apple, Google, RevenueCat and GitHub.
- [ ] Separate Anthropic workspaces and keys for staging and production, each with a spend limit.
- [ ] To change `TOKEN_SECRET`: put the current value in `TOKEN_SECRET_PREVIOUS`, then set a new `TOKEN_SECRET`. Phones swap their tokens at the next refresh, so nobody is signed out. Delete `TOKEN_SECRET_PREVIOUS` after 30 days. If the old one leaked, skip the first part: every phone then does a fresh device check, so expect a busy hour.
- [ ] Once, compare the Apple App Attest root fingerprint with Apple's download (SETUP.md step 5).
- [ ] Keep the Google service-account JSON only in Cloudflare secrets; delete the downloaded file.
- [ ] Rotate the Anthropic key every 90 days and immediately after any leak.
