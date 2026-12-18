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
```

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
| New Android users can't sign in (`Device check service is unavailable` in logs) | Check the Google Cloud status page and the Play Integrity quota (10,000/day) in Play Console. Existing users are fine: they only re-check weekly, and the app works offline meanwhile. If it lasts hours, set `ATTESTATION_MODE` to `"optional"`, deploy, and set it back to `"required"` the moment Google recovers. |
| New iPhone users get `attestation_required` | Usually a wrong `APPLE_TEAM_ID` or bundle id after a change: `npm run smoke` shows `iosChecks`. Apple's App Attest service has outages too; the same temporary `"optional"` switch applies. |
| Someone says they paid but has no Pro | Ask them to tap Restore on the paywall. If that fails, find their app user id (the device id) in RevenueCat and check the `pro` entitlement and the webhook log. `purchasesLookup` must be `true` in `npm run smoke`. |
| Spend alert | Check usage per day in the Anthropic console. Quotas cap each device, so a jump means many new devices: check that production still has `ATTESTATION_MODE=required`. |

## Monthly drills (15 minutes)

1. **Fallback drill (if Bedrock is set up):** on staging, temporarily set `ANTHROPIC_BASE_URL` to `https://invalid.example` and deploy; `npm run smoke` should still pass with `via=fallback`. Put it back.
2. **Restore drill:** `npx wrangler d1 time-travel info unstuck` shows the restore point; practise `wrangler d1 time-travel restore` into staging.
3. **Kill-switch drill:** flip `ai_enabled` off and on in staging and watch the app fall back and recover.

## After any incident

Write ten lines: what happened, who was affected, how long, the fix, and the one change that would prevent it.
