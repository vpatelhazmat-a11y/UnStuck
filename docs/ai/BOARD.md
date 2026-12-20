# Board

Who is doing what. Claim an item by writing your name next to it and pushing that change before you start. Move it to Done with a link to the pull request when it is merged.

## In progress

- **Lock Screen timer and Home Screen widgets**: Claude. Code is in the pull request from branch `claude/widgets`; needs a real-phone check once merged.

## Next (unclaimed)

- Move the browser end-to-end tests (Playwright) into the repo and run them in CI.
- Pre-generate a library of about 1,000 starter breakdowns with the Batch API.
- Privacy policy and terms pages (the app links to `VITE_PRIVACY_URL` and `VITE_TERMS_URL`).
- App Store and Google Play listings: screenshots, descriptions, privacy labels.
- Move the device sign-in token from Preferences into the Keychain/Keystore (the backup secret already is).

## Waiting on the owner

- A real-phone look at the widgets, the Lock Screen timer (iPhone) and the timer notification (Android). Simulators can't show Live Activities reliably.

- Accounts and keys listed in `docs/SETUP.md` (Apple, Google Play, Cloudflare, Anthropic, RevenueCat, Google Cloud).
- A real-phone test of App Attest, Play Integrity, purchases and the Claude call.

## Done

- Stage 1: app codebase, offline features, Cloudflare backend, tests, docs.
- Stage 2: App Attest and Play Integrity, RevenueCat paywall, Pro gates.
- Stage 3, part 1: encrypted backup and sync, Settings sheet, delete my data, timer alerts, trial reminder, timer survives restarts.
