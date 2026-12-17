# Unstuck

The task breaker for brains that freeze on big tasks. Dump everything on your mind, let Pip sort it into **Now / Soon / Someday**, crack the scariest task into stepping stones, and give it five minutes.

This repository holds the whole product:

| Folder    | What it is                                                                                                         |
| --------- | ------------------------------------------------------------------------------------------------------------------ |
| `app/`    | The iPhone and Android app (Capacitor + Vite + TypeScript). Works fully offline; AI is an extra, never a requirement. |
| `worker/` | The backend on Cloudflare Workers. Holds the Claude API key, enforces quotas, verifies purchases, syncs Pro data. |
| `shared/` | The contract both sides use: limits, types and the validators that clean every AI answer.                         |
| `docs/`   | Setup, architecture, runbook and security notes.                                                                   |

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
npm run check          # typecheck + all tests + production build
npm run smoke -w worker -- http://localhost:8787    # end-to-end against a running backend
```

| Suite                     | What it proves                                                                                                    |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `shared` (13 tests)       | Every AI answer is cleaned, capped and typed before anyone sees it; requests are validated.                       |
| `worker` (58 tests)       | Tokens, quotas (including parallel bursts), refunds on AI failure, fallbacks, kill switches, RevenueCat, sync.    |
| `app` (23 tests)          | API client retries and errors, offline sorting and starter steps, data recovery, river geometry at every width.   |

## Running on a phone

```bash
npm run cap:ios -w app        # builds, syncs and opens Xcode (Mac only)
npm run cap:android -w app    # builds, syncs and opens Android Studio
```

For a phone build that talks to a server, set `VITE_API_URL` in `app/.env.local` to your **staging** Worker URL (HTTPS) before building. See [docs/SETUP.md](docs/SETUP.md).

## Where things stand

**Done in this stage**

- The full app experience moved into a real codebase, with fonts bundled (no Google Fonts), a strict Content-Security-Policy, safe rendering of all user and AI text, native haptics, status bar, splash, Android back button and app icons.
- Works completely offline: rule-based sorting, a library of starter breakdowns for 26 common tasks, local body-double check-ins. When AI is down, over quota or offline, the app says so in one line and carries on.
- A calm safety card (988 and findahelpline.com) when Pip's AI flags that someone may be in crisis.
- The backend from the research plan: one Durable Object per user (quota, Pro status, sync), D1 for global switches, per-device burst limits, Claude Haiku 5.5 with prompt caching, low effort, no thinking and structured JSON, a circuit breaker, optional Amazon Bedrock fallback, a RevenueCat webhook, account data deletion, and structured logs that never contain user text.

**Next stage**

1. App Attest (iOS) and Play Integrity (Android). Until these exist, the production server refuses new devices on purpose; the staging server lets testers in.
2. RevenueCat in the app: paywall, purchase, restore, trial reminder.
3. Pro sync in the app (the server side is built and tested) and encrypted backups.
4. Widgets, the Lock Screen timer (Live Activity) and timer notifications.
5. A pre-generated starter library of about 1,000 tasks via the Batch API.

The real Claude call has been built to Anthropic's documented request format but has not run against the live API yet; the mock provider was used for every test. The first thing to do after adding your key is `npm run smoke -w worker`.
