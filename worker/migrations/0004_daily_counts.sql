-- Anonymous daily totals, from people who said yes in the app. One row per day,
-- platform and thing counted, for everyone together. No device id, no account, no text.
CREATE TABLE IF NOT EXISTS daily_counts (
  day TEXT NOT NULL,
  platform TEXT NOT NULL,
  stage TEXT NOT NULL,
  metric TEXT NOT NULL,
  total INTEGER NOT NULL DEFAULT 0,
  phones INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, platform, stage, metric)
) WITHOUT ROWID;

-- Off until the privacy policy change has been reviewed (docs/RUNBOOK.md).
INSERT OR IGNORE INTO flags (key, value) VALUES ('counts_enabled', 'false');
