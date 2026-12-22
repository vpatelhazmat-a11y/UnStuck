# Lilypip

The task breaker for brains that freeze on big tasks. Dump everything on your mind, let Pip sort it into **Now / Soon / Someday**, crack the scariest task into stepping stones, and give it five minutes.

This repository holds the whole product:

| Folder    | What it is                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| `app/`    | The iPhone and Android app (Capacitor + Vite + TypeScript). Works fully offline; AI is an extra, never a requirement. |
| `worker/` | The backend on Cloudflare Workers. Holds the Claude API key, enforces quotas, verifies purchases, syncs Pro data. |
| `shared/` | The contract both sides use: limits, types and the validators that clean every AI answer.                         |
| `docs/`   | Setup, architecture, runbook and security notes.                                                                   |


> The full product and tech brief is in [`docs/BRIEF.md`](docs/BRIEF.md); Pip's character guide is [`docs/PIP.md`](docs/PIP.md). Rules for working on the code are in [`CLAUDE.md`](CLAUDE.md).

## Quick start (about 5 minutes, no accounts needed)

You need **Node.js 24** (`nvm use` reads `.nvmrc`) and npm 11, which comes with it.

```bash
npm install
cp worker/.dev.vars.example worker/.dev.vars        # then put a random TOKEN_SECRET in it
cp app/.env.example app/.env.local
npm run db:migrate:local -w worker                   # creates the local database
npm run dev:api                                      # terminal 1: backend on http://localhost:8787 (mock AI, free)
npm run dev:app                                      # terminal 2: app on http://localhost:5173
```

Open http://localhost:5173. The mock AI gives predictable answers, so you can try every screen without an API key or any spend. To use the real Claude model locally, set `AI_PROVIDER=anthropic` and `ANTHROPIC_API_KEY` in `worker/.dev.vars`.

## Checks

```bash
npm run check          # linter + typecheck + all tests + production build
npm run smoke -w worker -- http://localhost:8787    # end-to-end against a running backend
npm run loadtest -w worker -- --users 1000          # a crowd against a running local backend
```

| Suite                     | What it proves                                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `shared`       | Every AI answer is cleaned, capped and typed before anyone sees it; requests are validated.                       |
| `worker`      | Tokens, quotas, refunds, fallbacks, kill switches, the daily AI ceiling, backup size limits, RevenueCat, sync, sign-in, App Attest on genuine Apple data, Play Integrity. |
| `app`         | API client retries, errors and device checks, offline sorting, starter steps, routines, nudges, Pro offers, the inbox from widgets and Siri, data recovery, encrypted backup, two-phone sync and putting two backups together. |

## Running on a phone

```bash
npm run cap:ios -w app        # builds, syncs and opens Xcode (Mac only)
npm run cap:android -w app    # builds, syncs and opens Android Studio
```

For a phone build that talks to a server, set `VITE_API_URL` in `app/.env.local` to your **staging** Worker URL (HTTPS) before building. See [docs/SETUP.md](docs/SETUP.md).

## Where things stand

**Stage 1: the app and backend**

- The full app experience moved into a real codebase, with fonts bundled (no Google Fonts), a strict Content-Security-Policy, safe rendering of all user and AI text, native haptics, status bar, splash, Android back button and app icons.
- Works completely offline: rule-based sorting, a library of starter breakdowns for 28 common tasks, local body-double check-ins. When AI is down, over quota or offline, the app says so in one line and carries on.
- A calm safety card (988 and findahelpline.com) when someone may be in crisis, with or without the AI.
- The backend from the research plan: one Durable Object per user (quota, Pro status, sync), D1 for global switches, per-device burst limits, Claude Haiku 5.5 with prompt caching, low effort, no thinking and structured JSON, a circuit breaker, optional Amazon Bedrock fallback, a RevenueCat webhook, account data deletion, and structured logs that never contain user text.

**Stage 2: device checks and the paywall**

- App Attest (iPhone) and Play Integrity (Android), verified on the server, so production can accept real phones and refuse scripts.
- The paywall: yearly ($34.99 with a 7-day trial), monthly ($4.99) and lifetime ($79.99), with prices read from the store, purchase, restore, manage subscription, and Apple's required disclosure text. Pro unlocks all step sizes, "It's for" modes, "Smaller" and 60 AI helps a day; free users see a small Pro tag on those and a "Go Pro" button when they run out.
- Pro is confirmed with the server right after buying, so the higher limit applies at once.

**Stage 3: staying with you when the app is closed**

- Encrypted backup and sync for Pro: a recovery code, per-field encryption the server can't read, and a safety net so a phone that suddenly lost its tasks can't wipe them everywhere else.
- A Settings sheet with "Delete my data", which removes everything on the phone and the server.
- A "time's up" notification and the trial-ending reminder, and the timer now survives the app being closed or restarted.
- Widgets and the Lock Screen timer: on iPhone, a Live Activity (Lock Screen and Dynamic Island), a "Next step" widget for the Home and Lock Screen and a "Now" widget; on Android, a countdown notification and "Next step" and "Now" widgets. Taps open the right task.

**Stage 4: ready for the stores**

- Privacy policy and terms served by the backend at `/privacy` and `/terms`, linked from the paywall and Settings.
- Store listing text, screenshot plan and privacy-label answers in [docs/STORE.md](docs/STORE.md).
- The device sign-in token lives in the Keychain/Keystore.
- Browser end-to-end tests (Playwright, on desktop and phone sizes, including accessibility checks) run in CI.
- A generator for an offline library of about 1,000 starter breakdowns (`npm run starters -w worker`); the app uses it once it has been run.
- Optional sign-in with Apple (iPhone) or Google (Android) in Settings. A new phone signed in the same way restores the backup from the recovery code kept in iCloud Keychain or the Google account. A phone that already has a backup of its own asks before the two are put together, so neither is lost. In-app account deletion, as both stores require.
- Pip's daily nudge: one smart notification a day, learned on the phone (best time, message kind and tone), with action buttons, quiet hours, back-off and a gentle permission ask after the first crossed stone.
- Routines: tasks that come back every day, every weekday or on a chosen day, resting in between.
- Things you can do without opening the app: tick a step on a widget, Siri and Shortcuts on iPhone, long-press shortcuts and sharing text into the notepad on Android, and notification buttons that work quietly.
- Routines, start cues, a weekly look back, Sit with Pip, Pip's pond and looks, and a win picture to share.
- Ready for a crowd: a daily ceiling on AI spending, size limits on backups, no IP addresses in the logs, and a load test of 10,000 people (docs/ARCHITECTURE.md, "Room for a busy day").
- Optional due dates on tasks, picked by hand or read from the brain dump ("by Friday"), shown on cards, favoured by Pip's pick, and nudged the day before.

**Next**

1. Run `npm run starters -w worker` once with an Anthropic key and commit `app/src/starters.json`.
2. The Lock Screen and widget screenshot from a real phone (the other store screenshots and the feature graphic are done).
3. A lawyer's look at the privacy policy and terms.
4. Turn on sign-in: the Sign in with Apple capability and key, and a Google OAuth web client id (docs/SETUP.md, step 5b).
5. Anonymous daily totals are built but switched off: turn them on after the lawyer's look (docs/RUNBOOK.md).
6. On Android, declare usage access for the scroll check in Play Console (docs/STORE.md has the text).

**Waiting on the owner:** the accounts and keys in [docs/SETUP.md](docs/SETUP.md), and a real-phone test of sign-in, the widgets, the Lock Screen timer, App Attest, Play Integrity, purchases and the Claude call.

The real Claude call, App Attest on a physical iPhone, Play Integrity on a physical Android phone and real store purchases all need your accounts, so they have not run live yet; every test used the mock AI, genuine recorded Apple data, a fake Google server and a fake store. After adding your keys, run `npm run smoke -w worker`, then follow the phone test in docs/SETUP.md.
