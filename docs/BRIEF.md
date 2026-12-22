# Lilypip: the full brief

Everything you need to understand the app before changing it. Keep this file true: if you change something it describes, change it here in the same pull request.

_Last updated: 2026-12-21._

## 1. The product in one paragraph

Lilypip is an iPhone and Android app for people whose brain freezes when a task feels big: many have ADHD or executive-function struggles, are tired, or are already behind. You dump everything on your mind into a notepad; Lilypip sorts it into three piles (Now, Soon, Someday), breaks any task into tiny "stepping stones", and walks you across one stone at a time with a five-minute "sun" timer. Pip, a small green frog, is the guide. Tagline: **the ADHD task-breaker that remembers.** It works offline, needs no account (signing in is optional), and never shames.

## 2. Who it is for, and what we learned

- Adults with ADHD or similar, students, people burnt out or behind on admin.
- They already use free tools like Goblin Tools (loved for "magic to-do" breakdowns and no account) but then copy steps into Todoist or TickTick, because Goblin Tools forgets. Lilypip keeps the plan.
- Paid planners (Tiimo, Saner) prove people pay monthly for help, but feel heavy. Lilypip stays light.
- The AI-to-do field is crowded; polish, warmth and tone decide who wins. Hence Pip and the storybook river look.

## 3. Features

**The core loop**
- **Brain dump**: one thought per line or comma; AI (or offline rules) turns it into tasks with a pile, energy level and time estimate.
- **Piles**: Now (at most 3), Soon, Someday. Energy filter (low, some, high). "Pick for me" chooses a task that fits your energy.
- **Stepping stones**: AI breaks a task into steps. **Step size** slider 1–5 (3–4 big chunks up to 12–16 tiny steps). **"It's for"** modes: studying, cleaning, work, admin, creative. **"Smaller"** splits one step into smaller ones.
- **The river**: Pip hops across stones as you tick steps. Finishing a task drops a pebble in the **Tiny wins** jar.
- **Five-minute sun timer**: start, pause, +5, reset. "Keep going or stop: both count."
- **Pip keeps me company**: body-double check-ins every 5, 10, 15 or 25 minutes.

**Works without the internet or AI**: rule-based sorting, 26 hand-written starter breakdowns plus a generated library of about 1,000 (`app/src/starters.json`, built by `npm run starters -w worker`), local check-ins. When AI is down, over quota or offline, the app says so in one line and carries on.

**Safety**: if someone may be in crisis, the app shows a calm safety card (988 in the US, findahelpline.com elsewhere) and never turns self-harm into a task or a step. The AI flags it, also when there was nothing else in the notepad. When the AI can't be reached, a short list of English phrases on the phone (`app/src/care.ts`) does the same, also for thoughts given to Siri, once the app opens. Words that don't become a task stay in the notepad.

**Stage 3 additions**
- **Backup and sync (Pro)**: encrypted on the phone with a key from a 28-character recovery code only the user holds; the server cannot read it. Restore on any phone with the code. A phone without Pro can still restore, but not upload.
- **Settings sheet**: account, backup, timer alerts, look and sound, delete my data, privacy and terms links, version.
- **Optional sign-in**: Sign in with Apple (iPhone) or Google (Android), in Settings → Account. Never required. The server keeps only a hash of the provider's user id and a random account id: no name, no email. With backup on, the recovery code is saved in the person's iCloud Keychain or Google account (Block Store), so a new phone signed in the same way restores the backup without typing the code; the server still can't read it. Moving between iPhone and Android still needs the code. Sign out keeps the saved code; **Delete my account** removes the account, its sign-ins and the saved code, signs out every phone, and on iPhone asks Apple to revoke the sign-in. If the saved backup is only out of reach at that moment, Pip says so and "Find my backup" tries again; a new backup never takes its place. If the phone already has a backup of its own and a different one is saved, neither is touched: Pip asks "You have two backups" and offers to put them together (Pro) or keep them apart, and Settings goes on offering it. Putting them together brings every task of both onto the phone and into the saved backup; the phone's old backup stays on the server with its own code.
- **Timer alerts**: a notification when five minutes are up, even with the app closed. The timer survives the app being closed.
- **Trial reminder**: a notification 2 days before a free trial turns paid.
- **Due dates** (optional): pick a day in the task panel, or name it in a brain dump ("by Friday", "before 5 January", "tomorrow") and it is set by itself, on the phone (`dueFromText` in `app/src/days.ts`, English only). Cards show "Due today", "Due tomorrow", a weekday or a date; a passed date reads "Was due …", never "overdue". Pip's pick favours tasks due soon, and a task due today or tomorrow becomes the day's nudge, also when the app hasn't been opened since. Due dates and routines sync with Pro backup.
- **Routines** (`app/src/routine.ts`): a task can come back every day, every weekday or on one day of the week. Finishing it keeps the win and makes a fresh copy, steps unticked, that rests under the piles until its day. An undone routine just waits; it never piles up or reads as missed. The copy's id comes from the task and its day, so two phones finishing it offline make one copy.
- **Daily nudge from Pip** (on by default, Settings › Nudges from Pip): at most one notification a day, pointing at the real next step, with buttons that open straight into the action (Start 5 min, Make it smaller for Pro, Pick for me, Open notepad), and a Not now that doesn't open anything. Planned entirely on the phone by `app/src/nudge.ts`, a Thompson-sampling "sleeping, recovering bandit" like Duolingo's: it learns which time of day and which kind and tone of message lead to a crossed stone within 30 minutes, and rests wordings used in the last 14 days. Hard limits: never 9 PM to 8 AM, none on a day a stone was already crossed, every third day only after three ignored nudges, comeback nudges at 2, 4, 7 and 14 days away and then silence. Each nudge is worded for the day it arrives. Messages are built from parts in `app/src/nudgeText.ts` (about 350,000 combinations before task names are added, with titles that fit the time of day and weekends learned apart from weekdays), all checked against docs/PIP.md by tests. On iPhone, nudges start as Apple's quiet (provisional) notifications; Pip asks for full permission after the first crossed stone. The Android channel is private on the Lock Screen. The timer notification gets Tick it off and 5 more minutes buttons. Nothing about usage leaves the phone. Strategy: the "Pip's nudges and growth plan" doc.
- **Start cue** (optional): "I'll start… after coffee". An if-then plan is the best-supported trick we found for actually starting, so the nudge repeats it back: "After coffee: open the laptop."
- **Weekly look back**: on Sunday evening the daily nudge becomes "9 stones crossed this week", and Pip says it once in the app on Sunday or Monday. The wins jar switches between today and the last 7 days. An empty week gets no message.
- **Tonight**: a due-date nudge has a "Tonight" button that brings it back at 7 PM, unless a stone is crossed first.
- **Pro mentions** (`app/src/moments.ts`): one quiet line after the third stone of a day, at most once a week, never during a timer or after an error. The other two places are running out of AI helps and tapping a Pro feature.
- **Store rating box**: Apple's or Google's own box, after a finished task, once someone has crossed 10 stones on 3 different days, at most every four months, and never in a session with an error or the safety card. Settings has a "Rate Lilypip" link. No "are you enjoying the app?" question, because both stores forbid it.
- **Sit with Pip** (`#sitOv`): a full-screen body double. The next step, the five-minute timer and Pip on her lily pad, with an optional river sound made on the phone. The screen stays awake while it's open. Pip checks in now and then.
- **Pip's pond and looks** (`app/src/pond.ts`): the pond in the wins jar gains something at 1, 10, 25, 50, 100, 200, 400 and 800 stones, ever. It never shrinks or waits. Pip can wear a leaf, a scarf or a water lily earned with stones, or a sun hat, headphones, party hat or wizard hat with Pro.
- **Share a win** (`app/src/share.ts`): a picture drawn on the phone with a count and Pip, sent through the phone's own share sheet. The task's name stays off unless switched on. Offered after finishing a task of three or more stones; after two passes it stays in the jar. The text carries the `/get` link.
- **Scroll check** (off until set up; `ScrollCheck.java`, `ScrollCheck.swift`): after about 20 minutes of scrolling, one line from Pip with the next small step, twice a day at most; late at night it suggests sleep instead. On Android it needs usage access and looks only at a short list of apps, on the phone. On iPhone the person connects it with a Shortcuts automation, so it needs no special approval from Apple.
- **Anonymous daily totals** (`app/src/counts.ts`, `worker/src/counts.ts`): off on the server by default. When on, Pip asks once, on a later day, and no answer means no. Yes sends numbers like "4 stones, 1 timer" that are added to everyone's total for the day; nothing says which phone they came from.
- **Delete my data**: tasks, backup (everywhere), server usage counts, settings. Keeps the purchase.
- **Lock Screen timer and widgets**: iPhone Live Activity (Lock Screen and Dynamic Island), "Next step" and "Now" widgets; Android countdown notification and the same two widgets. The widgets have a tick button (iPhone: iOS 17 and later), so a stone can be crossed without opening the app.
- **Without opening the app**: Siri and Shortcuts on iPhone ("Add to Lilypip", "What's next in Lilypip", "Tick off my Lilypip step", "Start five minutes in Lilypip"); long-press shortcuts and a text share target on Android; and Tick it off, Tonight and Not now under notifications. The native side leaves a note in a small on-device inbox and the app catches up when it next runs (`app/src/inbox.ts`, `Inbox.swift`, `Inbox.java`). Thoughts given to Siri are sorted without AI.

**Look and feel**: bold modern storybook: cobalt, lemon, tomato and mint panels; fonts Gabarito (display) and Atkinson Hyperlegible (text), bundled, no Google Fonts. Light and dark themes; the app follows the phone until someone picks one. Sounds and haptics, both optional. Reduced-motion respected.

## 4. Free and Pro

| | Free | Pro |
| --- | --- | --- |
| Brain dump, piles, steps, timer, wins, offline | Yes | Yes |
| AI helps per day | 5 | 60 |
| Step size and "It's for" modes | Default only | All |
| "Smaller" | No | Yes |
| Pip's wardrobe | Three looks earned with stones | Four more |
| Backup and sync | Restore only | Yes |

**Prices**: Yearly **$34.99** with a **7-day free trial** (launch offer **$24.99** for the first year), Monthly **$4.99**, Lifetime **$79.99**. Prices on screen always come from the store. Entitlement name in RevenueCat: `pro`.

## 5. Tech setup

**Monorepo** (npm workspaces): `shared`, `worker`, `app`. Node 24, npm 11, TypeScript ~7.0, Vitest ~5.1, Prettier (printWidth 160, single quotes).

**App** (`app/`)
- Capacitor 9.2 + Vite 8 + plain TypeScript (no framework). `src/app.ts` starts the app, each part of the screen has its own file in `src/ui/`, styles in `src/styles.css`, markup in `index.html`. Strict Content-Security-Policy injected at build.
- iOS uses Swift Package Manager (no CocoaPods); Android compileSdk 37, Gradle 9.8.
- Plugins: App, Haptics, Preferences, SplashScreen, StatusBar, LocalNotifications, `@capgo/capacitor-app-attest` (device checks), `@revenuecat/purchases-capacitor` (purchases), `capacitor-live-activity` (Lock Screen timer), `capacitor-secure-storage-plugin` (Keychain/Keystore for the backup secret).
- Key modules: `api.ts` (server client, retries, device checks), `storage.ts`, `state.ts` (the tasks and the signals the screen follows), `model.ts`, `offline.ts` and `recipes.ts`, `purchases.ts` (RevenueCat, plus a fake store for browser tests), `backup.ts` and `sync.ts` (encryption and sync), `notify.ts`, `nudge.ts` and `nudgeText.ts` (Pip's daily nudge), `native.ts` (widgets and Live Activity bridge).
- Bundle id / package: `app.unstuck.tasks`. Deep links: `unstuck://task/<id>`, `unstuck://timer`, `unstuck://add`.

**Backend** (`worker/`), on Cloudflare Workers
- One **UserVault** Durable Object (SQLite) per device: AI quota, Pro status, device-check binding.
- One **BackupSpace** Durable Object per backup: encrypted rows, per-field last-writer-wins by hybrid logical clock. Idle backups delete themselves after 400 days.
- **D1** for global switches (`ai_enabled`, `sync_enabled`, banner, minimum app version), RevenueCat event ids, and one row a day with everyone's AI calls together (a ceiling of 50,000 a day; `worker/src/budget.ts`).
- **AI**: Claude Haiku 5.5, structured JSON output, low effort, no extended thinking, one cached system prompt; circuit breaker; optional Amazon Bedrock fallback; a mock provider for tests.
- **Device checks**: Apple App Attest and Google Play Integrity, verified on the server. Production requires them.
- **Tokens**: HMAC device tokens, 24 hours, refreshable for 30 days.
- **Purchases**: RevenueCat webhook plus a REST lookup on Restore.
- Routes: `/v1/health`, `/v1/config`, `/v1/device/challenge|register|refresh`, `/v1/me` (GET, DELETE), `/v1/me/purchases`, `/v1/ai/sort|breakdown|split`, `/v1/sync`, `/v1/sync/delete`, `/v1/webhooks/revenuecat`.
- Environments: `staging` (device checks optional) and production (required). See `worker/wrangler.jsonc`.

**Testing**: `npm run check` runs the linter, typecheck, about 340 unit tests and a production build. `npm run e2e -w app` runs 40 Playwright browser tests at two screen sizes (first run, brain dump, breakdown, due dates, routines, reload, timer, offline, paywall, axe-core accessibility in both themes) on desktop and phone sizes against the local backend with the mock AI. GitHub Actions (`.github/workflows/ci.yml`) runs all of these and builds the Android and iPhone apps.

**Legal and stores**: privacy policy and terms at `/privacy` and `/terms` on the backend (`worker/src/legal.ts`, owner name and email from `LEGAL_NAME` / `CONTACT_EMAIL`). Store text and privacy-label answers in `docs/STORE.md`. `/get` is the one link for posts and shares: it opens the App Store or Google Play depending on the phone (`APP_STORE_ID`), with `?c=tiktok` style campaign names passed to the store's own reports and never kept.

**Docs**: `docs/SETUP.md` (accounts, keys, deploy), `docs/ARCHITECTURE.md`, `docs/RUNBOOK.md` (what to do when things break), `docs/SECURITY.md`, `docs/PIP.md`.

## 6. What only the owner can do

Create the Apple Developer, Google Play, Cloudflare, Anthropic, RevenueCat and Google Cloud accounts; add API keys as secrets; set up products and the `pro` entitlement; set `LEGAL_NAME` and `CONTACT_EMAIL` for the privacy and terms pages; run the starter-library script once; test on real phones. `docs/SETUP.md` walks through each.

## 7. Principles

1. Never shame. Stopping counts.
2. The next tiny step, not the whole plan.
3. Works offline, works without AI, works without an account (sign-in is optional).
4. Private by default: what users type is not stored; backups are end-to-end encrypted.
5. Cheap to run per user, and nothing breaks when users pile in.
6. Polished enough to feel human-made: every element designed, every state handled.
