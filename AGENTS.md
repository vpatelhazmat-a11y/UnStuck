# Working on Unstuck: shared rules for AI agents

This repository is worked on by more than one AI assistant (Claude and Gemini) for the owner. This file is the front door for both. Read it first, every session.

## Read before you change anything

1. `docs/ai/BRIEF.md`: what the app is, who it is for, every feature, the business model and the full tech setup.
2. `docs/ai/BOARD.md`: what is being worked on, by whom, and what is next.
3. The last 5 entries of `docs/ai/LOG.md`: what the other assistant did recently.
4. `docs/PIP.md` before writing any text the user will read.

## Working together

- **Claim before you start.** Put your name on the item in `docs/ai/BOARD.md` ("In progress: Claude" or "In progress: Gemini") and push that change on its own, so the other assistant sees it. Never work on an item someone else has claimed.
- **One branch per item.** Name it `claude/<short-topic>` or `gemini/<short-topic>`. Open a pull request into `main`. Never push straight to `main`, never force-push, never rewrite history that is already on GitHub.
- **Log when you finish a session.** Add an entry at the top of `docs/ai/LOG.md` using its template: what you did, what you checked, what is left, and anything the other assistant must know. Keep it short and factual.
- **Questions for the owner** go in the "Waiting on the owner" section of the board, not buried in a log entry.
- **Disagree in writing.** If you think the other assistant's work has a problem, write it in the log or a PR comment with the reason and the file and line. Do not silently undo it.
- **Update the brief** when you change something it describes (a feature, a price, a limit, a service). The brief must always match the code.

## Rules for the code

- Everything must pass `npm run check` (typecheck, all tests, production build) and `npm run format:check` before a pull request. GitHub Actions also builds the iPhone and Android apps; a red build blocks merging.
- Add or update tests with every behaviour change. Tests live in `shared/test`, `worker/test` and `app/test`.
- Never commit secrets: `.dev.vars`, `.env.local`, API keys, service-account JSON. This repository is **public**. Secrets live in Cloudflare (`wrangler secret put`) and in GitHub Actions secrets.
- Never log or store what users type, except encrypted backups the server cannot read. See `docs/SECURITY.md`.
- Keep the app working offline and without AI. Every AI feature needs a fallback.
- Accessibility is required: WCAG 2.2 AA contrast, keyboard use, screen-reader names, 44px touch targets, both light and dark themes.
- User-facing text follows `docs/PIP.md`: short, warm, no guilt, no hype, no emoji.

## Where things are

| Path | What |
| --- | --- |
| `app/` | The phone app: Capacitor 9 + Vite + TypeScript. `app/src/app.ts` is the UI, `app/ios` and `app/android` the native projects. |
| `worker/` | The backend on Cloudflare Workers: Durable Objects, D1, rate limits, AI calls, device checks, RevenueCat webhook, encrypted backup. |
| `shared/` | Types, limits and validators used by both. |
| `docs/` | Setup, architecture, runbook, security, Pip's character guide. |
| `docs/ai/` | The shared space for AI assistants: brief, board, log. |
