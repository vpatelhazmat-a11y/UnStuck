-- How many AI calls everyone made together each day, so one bad day cannot spend the month's budget.
CREATE TABLE IF NOT EXISTS ai_daily (
  day TEXT PRIMARY KEY,
  calls INTEGER NOT NULL
) WITHOUT ROWID;
