# Working on Lilypip

The app was called Unstuck until December 2026. Code names keep the old word on purpose: the bundle id `app.unstuck.tasks`, `unstuck://` links, storage keys, `UnstuckWidgets`, the Worker and database names, and the strings that phones sign. Changing any of them breaks installed apps, backups or sign-in. Text people read always says Lilypip.

## Read before you change anything

1. `docs/BRIEF.md`: what the app is, who it is for, every feature, the business model and the full tech setup.
2. `docs/PIP.md` before writing any text the user will read.
3. The "Where things stand" and "Next" sections of `README.md`.

## How changes land

- One branch per item, named `claude/<short-topic>`, with a pull request into `main`. Never force-push or rewrite history that is already on GitHub.
- Update `docs/BRIEF.md` and the README's "Next" list in the same pull request when you change something they describe (a feature, a price, a limit, a service).

## Rules for the code

- Everything must pass `npm run check` (linter, typecheck, all tests, production build) and `npm run format:check` before a pull request. GitHub Actions also builds the iPhone and Android apps; a red build blocks merging.
- Add or update tests with every behaviour change. Tests live in `shared/test`, `worker/test` and `app/test`.
- Never commit secrets: `.dev.vars`, `.env.local`, API keys, service-account JSON. This repository is **public**. Secrets live in Cloudflare (`wrangler secret put`) and in GitHub Actions secrets.
- Never log or store what users type, except encrypted backups the server cannot read. See `docs/SECURITY.md`.
- Keep the app working offline and without AI. Every AI feature needs a fallback.
- Accessibility is required: WCAG 2.2 AA contrast, keyboard use, screen-reader names, 44px touch targets, both light and dark themes.
- User-facing text follows `docs/PIP.md`: short, warm, no guilt, no hype, no emoji.
- The widget snapshot format is `WidgetData` in `app/src/native.ts`; `app/ios/App/UnstuckWidgets/WidgetData.swift` and the Android `WidgetStore.java` must change with it. Things done outside the app (widget ticks, Siri, notification buttons) go through the inbox: `app/src/inbox.ts`, `Inbox.swift` and `Inbox.java` share one note format. `patches/` holds a small change to the notifications plugin that `npm install` applies; re-make it with `npx patch-package` when that plugin is updated. `UnstuckWidgets/GenericAttributes.swift` is a copy from capacitor-live-activity and must match the installed version.
- The sync safety net (`Syncer.rescue` in `app/src/sync.ts`) restores tasks if more than half of the open tasks and at least 10 vanish at once. Don't remove it.

## Where things are

| Path | What |
| --- | --- |
| `app/` | The phone app: Capacitor 9 + Vite + TypeScript. `app/src/app.ts` starts it, each part of the screen has its own file in `app/src/ui`, and `app/src/state.ts` holds the tasks; `app/ios` and `app/android` the native projects, `app/ios/App/UnstuckWidgets` the iPhone widgets and Lock Screen timer. |
| `worker/` | The backend on Cloudflare Workers: Durable Objects, D1, rate limits, AI calls, device checks, RevenueCat webhook, encrypted backup. |
| `shared/` | Types, limits and validators used by both. |
| `docs/` | Brief, setup, architecture, runbook, security, Pip's character guide. |
