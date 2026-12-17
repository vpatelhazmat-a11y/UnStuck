-- Global, low-traffic tables only. Per-user data lives in each user's UserVault Durable Object.

-- Remote switches: ai_enabled, sync_enabled, banner, min_app_version.
CREATE TABLE IF NOT EXISTS flags (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT (unixepoch())
);

INSERT OR IGNORE INTO flags (key, value) VALUES ('ai_enabled', 'true');
INSERT OR IGNORE INTO flags (key, value) VALUES ('sync_enabled', 'false');

-- RevenueCat webhook events already applied, so a redelivered event is a no-op.
CREATE TABLE IF NOT EXISTS rc_events (
  id TEXT PRIMARY KEY,
  app_user_id TEXT NOT NULL,
  type TEXT NOT NULL,
  event_ts INTEGER NOT NULL,
  received_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS rc_events_received ON rc_events (received_at);
