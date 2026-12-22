# Architecture

## The one rule: the phone never needs the server

Everything the person relies on (their piles, stones, timer, wins, body double) runs on the phone and is stored on the phone. The server adds AI help, Pro features and sync. If the server, Cloudflare or Anthropic is down, the app keeps working and says so in one line.

## Layers

```
Phone (Capacitor app)
  ├─ On-device storage (Capacitor Preferences)
  ├─ Offline sorter + starter library (app/src/offline.ts, recipes.ts)
  └─ Api client (app/src/api.ts): device token, timeouts, one retry, plain error kinds
        │ HTTPS, JSON, max 16 KB per AI request
        ▼
Cloudflare Worker (worker/src/index.ts lists every address; worker/src/routes/ answers them)
  ├─ Burst limit per device (Workers Rate Limiting, 10 AI calls/min)
  ├─ UserVault Durable Object per device: rolling 24 h quota, Pro status, device check
  ├─ BackupSpace Durable Object per recovery code: encrypted rows it cannot read
  ├─ D1: remote switches (flags) and RevenueCat event log
  └─ AI runner (worker/src/ai/run.ts)
        ├─ Claude Haiku 5.5 (primary): cached system prompt, effort low, thinking off, JSON schema
        ├─ Circuit breaker: skips the primary for 60 s after repeated outages (a question the model declines doesn't count)
        └─ Amazon Bedrock (optional fallback, same model)
```

## Inside the app

`app/src/app.ts` starts everything and is the only file that knows about every part. The rest falls into three groups:

- **Rules**, with no screen and no storage, so they are easy to test: `model.ts` (tasks), `days.ts`, `routine.ts`, `wins.ts`, `nudge.ts` and `nudgeText.ts`, `moments.ts`, `counts.ts`, `offline.ts` and `recipes.ts`, `backup.ts` and `sync.ts`, `track.ts` (where the stones go).
- **State and services**: `state.ts` holds the tasks and is the only way to change them. `progress.ts`, `reminders.ts` and `totals.ts` keep what follows from a crossed stone. `services.ts` sets up the server client, the store, backup and sign-in once.
- **The screen**, one file for each part, in `app/src/ui/`. Each has a `wire…` function that `app.ts` calls once.

Parts don't call each other to stay up to date. A change is announced with a signal (`events.ts`), such as `redrawn` after any change to the tasks or `proChanged` when Pro starts or ends, and whoever cares listens. That keeps the imports one-way: no file needs another that needs it back.

An undo or a button that is pressed later looks its task up again by id, because a sync may have replaced it meanwhile.

## An AI request, step by step

1. The app sends `POST /v1/ai/breakdown` with its device token.
2. The Worker checks the token signature and expiry, then the remote AI switch.
3. The per-device burst limiter allows at most 10 AI calls a minute.
4. The body is read with a hard 16 KB cap and validated by the shared validators.
5. The user's UserVault reserves one action from the rolling 24-hour allowance (5 free, 60 Pro). Durable Objects handle one call at a time per user, so a burst of parallel requests cannot overspend (tested).
6. Claude is called. Failures worth retrying get one retry with jitter, then the fallback.
7. The answer is validated again (`normalizeSort` / `normalizeSteps`): unknown fields dropped, lengths capped, piles and energy forced into allowed values.
8. If anything fails, the reserved action is given back. Users are never charged for errors.
9. The app validates the answer a second time and renders it with escaping, never as HTML.

## A new phone, step by step

1. The app asks `GET /v1/device/challenge` for a signed, five-minute challenge.
2. It signs `unstuck|register|<deviceId>|<challenge>` with the phone's hardware: App Attest on iPhone (a new key, attested by Apple), Play Integrity Standard on Android.
3. `POST /v1/device/register` sends the proof. The server checks the challenge, then Apple's certificate chain and counters, or Google's decoded verdict, and stores the result in that device's Durable Object.
4. The device gets a 24-hour token. Each refresh on iPhone carries a signed assertion with a higher counter than the last; Android re-checks every 7 days. A copied token on another device fails at the next refresh.

If a check is refused, the app forgets its key, tries once more from scratch, and otherwise just keeps working offline.

## Purchases

RevenueCat handles the stores. The app shows the store's own prices and buys through RevenueCat with the device id as the user id; the server learns about it from RevenueCat's webhook (and asks RevenueCat directly after a purchase or Restore). When a purchase moves to a new phone, both phones are checked again. While a store retries a failed payment, Pro stays on for as long as the store allows. The app trusts its own copy of Pro only for unlocking screens; the AI limit is always decided on the server.

## Why these choices

- **Workers bill CPU time, not waiting time.** A 3-second wait for Claude costs a few milliseconds of CPU.
- **D1 is never waited on during an AI call** beyond the switches, which are cached for a minute. The day's total of AI calls (`budget.ts`) is written after the answer has gone out.
- **One Durable Object per user** means no shared database on the hot path. D1 is single-threaded per database, so it only holds low-traffic global tables.
- **Quota lives in the Durable Object**, not the rate limiter: Cloudflare's rate limiter counts per location and approximately.
- **Prompt caching** needs one identical system prompt above 512 tokens; the prompt is shared by all three AI actions and a test keeps it above that size.
- **No thinking, low effort**: thinking tokens are billed as output. Sorting and writing short steps do not need it.
- **Body-double lines are local**: they would be the most frequent AI call and add the least.

## Sync design

Each row (task, step, win, preference) is a set of fields. Each field carries a hybrid logical clock. For every field the newer clock wins; ties keep the existing value, so resending is harmless. Deletes are tombstones. The server returns rows changed since the client's last sequence number, 500 at a time.

## Room for a busy day

`npm run loadtest -w worker` plays a crowd against a local or staging Worker on the mock AI, and checks every answer: allowances, Pro limits, backups. On 22 December 2026 it ran 10,000 people, 200 at a time, on one small computer: 84,000 requests in 5 and a half minutes (253 a second), no errors, every allowance and backup right, 99% of answers within 1.5 seconds. Cloudflare spreads the same work over many machines, so this proves the code is correct under pressure, not how fast the live service will be.

- **Every person has their own Durable Object**, so a busy user can't slow anyone else, and there is no shared table that all requests write to. The daily AI total is counted in the background.
- **Use the Workers Paid plan ($5 a month).** The free plan stops at 100,000 requests a day, which about 10,000 active people can reach.
- **Google checks up to 10,000 Android sign-ups a day for free.** Ask Google for more before a big launch (docs/SETUP.md).
- **Anthropic limits requests a minute per account.** Check yours in the Claude Console before a launch. Above it, people get the on-device steps, not an error.

## Cost at a glance

From the research plan (Claude Haiku 5.5 at about $0.00032 per action): about $40/month at 1,000 active users, about $585 at 100,000 and about $4,700 at 1 million, all-in. AI is about 60% of that. Cloudflare stays under $60/month even at 1 million users.
