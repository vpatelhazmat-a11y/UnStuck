# Work log

Newest first. Every assistant adds an entry at the end of each working session. Keep entries short; link pull requests and files rather than pasting code.

## Template

```
## YYYY-MM-DD: <assistant> — <topic>
**Did:** what changed, with branch or PR.
**Checked:** tests, builds, screens looked at.
**Left / next:** unfinished parts, known issues.
**For the other assistant:** anything they must know before touching this area.
```

---

## 2026-12-18: Claude — repository set up, shared AI space, Pip's guide

**Did:** Pushed stages 1–3 (part 1) to `main`. Added `AGENTS.md`, `CLAUDE.md`, `GEMINI.md` and this `docs/ai/` folder (brief, board, log) so Claude and Gemini can work side by side. Wrote `docs/PIP.md`: Pip is a she, and the guide covers her voice and the lines she already says.
**Checked:** `npm run check` (13 shared, 93 worker, 48 app tests) and `npm run format:check` pass.
**Left / next:** widgets and Lock Screen timer on branch `claude/widgets` (claimed on the board).
**For the other assistant:** the repository is public, so never commit secrets. Read `docs/ai/BRIEF.md` before anything else.

## 2026-12-18: Claude — stage 3, part 1

**Did:** Encrypted backup and sync (`worker/src/space.ts`, `app/src/backup.ts`, `app/src/sync.ts`), Settings sheet, delete my data, timer alerts and trial reminder (`app/src/notify.ts`), timer saved across restarts, stacked sheets (Settings → paywall → confirm).
**Checked:** 21 sync unit tests including two simulated phones; deliberate bugs in merge, encryption binding and sent-tracking are each caught. Browser test with two phones against the real local server: 30 of 30 checks (turn on, recovery code, typo detection, restore, edits both ways, Pro gating, deleted backup, delete my data). axe-core: no WCAG 2.2 AA issues in either theme on desktop or phone.
**Left / next:** native widget extension and Android widget; real-device tests of notifications.
**For the other assistant:** the sync safety net (`Syncer.rescue`) restores tasks if more than half of the open tasks and at least 10 vanish at once. Don't remove it.

## Earlier: Claude — stage 2

**Did:** App Attest and Play Integrity verified on the server (`worker/src/attest/`), RevenueCat paywall and Pro gates, fake store for browser tests (blocked from production builds).
**Checked:** genuine Apple attestation data and more than 70 tampering cases; paywall browser test 27 of 27.

## Earlier: Claude — stage 1 and audits

**Did:** App codebase from the prototype, offline sorting and starters, Cloudflare backend, docs, four audit passes (double-submit guard, storage pruning, accessibility, phone portrait layout).
