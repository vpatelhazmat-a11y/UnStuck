-- Optional sign-in with Apple or Google. Nothing personal is kept: no name, no email.
-- An account is a random id. A login maps a provider's user id (stored only as a keyed hash) to it.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS logins (
  provider TEXT NOT NULL,
  sub_hash TEXT NOT NULL,
  account_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (provider, sub_hash)
);

CREATE INDEX IF NOT EXISTS logins_account ON logins (account_id);

-- Which phones are signed in to which account.
CREATE TABLE IF NOT EXISTS account_devices (
  device_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  linked_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS account_devices_account ON account_devices (account_id);
