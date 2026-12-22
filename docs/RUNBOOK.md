# Runbook: what to do when something goes wrong

Keep this short and boring. The app works offline, so no incident can stop people using their lists.

## First five minutes

1. Check status.claude.com and cloudflarestatus.com.
2. Check the Worker's logs in the Cloudflare dashboard (Workers → unstuck-api → Logs). Each line has `s` (status), `ms`, `via` (primary, fallback or mock) and never user text.
3. Decide which case below you are in.

## Switches (no deploy needed, take effect within a minute)

```bash
# Turn AI off for everyone (the app falls back to on-device features)
npx wrangler d1 execute unstuck --remote --command "UPDATE flags SET value='false' WHERE key='ai_enabled'"
# Turn it back on
npx wrangler d1 execute unstuck --remote --command "UPDATE flags SET value='true' WHERE key='ai_enabled'"
# Show a one-line banner in the app (empty string removes it)
npx wrangler d1 execute unstuck --remote --command "INSERT INTO flags (key,value) VALUES ('banner','Pip''s AI is resting. Your list works as normal.') ON CONFLICT(key) DO UPDATE SET value=excluded.value"
# Ask old app versions to update
npx wrangler d1 execute unstuck --remote --command "INSERT INTO flags (key,value) VALUES ('min_app_version','1.2.0') ON CONFLICT(key) DO UPDATE SET value=excluded.value"
# Raise or lower the daily ceiling on AI calls for everyone together (0 = no ceiling)
npx wrangler d1 execute unstuck --remote --command "INSERT INTO flags (key,value) VALUES ('ai_daily_ceiling','100000') ON CONFLICT(key) DO UPDATE SET value=excluded.value"
# How many AI calls each day so far
npx wrangler d1 execute unstuck --remote --command "SELECT * FROM ai_daily ORDER BY day DESC LIMIT 14"
```

## Anonymous daily totals

Off until you turn it on. While it's off, the app doesn't ask, count or send anything. Before turning it on: have the privacy page's "Anonymous daily totals" section reviewed, and change the store answers in `docs/STORE.md` ("If you turn on anonymous totals"). The privacy page adds its section by itself when the switch is on.

```bash
npx wrangler d1 execute unstuck --remote --command "UPDATE flags SET value='true' WHERE key='counts_enabled'"
# The last two weeks: how many people did each thing, and how often
npx wrangler d1 execute unstuck --remote --command "SELECT day, metric, SUM(phones) AS people, SUM(total) AS times FROM daily_counts WHERE day >= date('now','-14 days') GROUP BY day, metric ORDER BY day DESC, people DESC"
```

Only people who said yes are in it, so read it as shares ("of those who opened the app, how many crossed a stone"), not as your number of users. App Store Connect and Play Console show installs and retention.

Add `--env staging` and use `unstuck-staging` for the staging database.

If D1 itself is unreachable, the Worker keeps the last known switches. The hard kill switch is the `AI_ENABLED` variable in `wrangler.jsonc` (set to `"false"`, then `npm run deploy`).

## Cases

| What you see | What to do |
| --- | --- |
| Anthropic errors, `via: fallback` in logs | Nothing if Bedrock is set up. Otherwise set the banner and wait. The circuit breaker already stops users waiting on timeouts. |
| `ai_unavailable` everywhere, no fallback | Check the Anthropic console: spend limit reached? Raise it, or turn AI off and set a banner. |
| A bad deploy (errors right after deploying) | `npx wrangler rollback` in `worker/`. |
| A spike of 429s | Normal during a viral moment: the burst limiter is working. If Anthropic returns 429 (`via` missing, many `ai_unavailable`), request a tier increase. |
| Cloudflare is down | Nothing to do. The app keeps working offline and the calls retry on their own. |
| New Android users can't sign in (`Device check service is unavailable` in logs) | Check the Google Cloud status page and the Play Integrity quota (10,000/day) in Play Console. Existing users are fine: they only re-check weekly, and the app works offline meanwhile. New users have everything except AI and backup until Google recovers. Production always asks for a device check, whatever `ATTESTATION_MODE` says, so there is no switch to skip it. |
| New iPhone users get `attestation_required` | Usually a wrong `APPLE_TEAM_ID` or bundle id after a change: `npm run smoke` shows `iosChecks`. Apple's App Attest service has outages too: the app keeps trying on its own, so wait it out. |
| Someone says they paid but has no Pro | Ask them to tap Restore on the paywall. If that fails, find their app user id (the device id) in RevenueCat and check the `pro` entitlement and the webhook log. `purchasesLookup` must be `true` in `npm run smoke`. |
| `alert: ai_ceiling` in the logs, or everyone gets `ai_disabled` while `ai_enabled` is on | The day's ceiling on AI calls is close or reached. If the installs are real, raise it (see Switches). If they aren't, leave it: it did its job and resets at midnight UTC. |
| Spend alert | Check usage per day in the Anthropic console. Quotas cap each device, so a jump means many new devices: check that production still has `ATTESTATION_MODE=required`. |

## Monthly drills (15 minutes)

1. **Fallback drill (if Bedrock is set up):** on staging, temporarily set `ANTHROPIC_BASE_URL` to `https://invalid.example` and deploy; `npm run smoke` should still pass with `via=fallback`. Put it back.
2. **Restore drill:** `npx wrangler d1 time-travel info unstuck` shows the restore point; practise `wrangler d1 time-travel restore` into staging.
3. **Kill-switch drill:** flip `ai_enabled` off and on in staging and watch the app fall back and recover.

## After any incident

Write ten lines: what happened, who was affected, how long, the fix, and the one change that would prevent it.
