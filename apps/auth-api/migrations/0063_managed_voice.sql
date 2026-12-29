CREATE TABLE managed_voice_reservations (
  id INTEGER PRIMARY KEY,
  account_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('dictation', 'live')),
  started_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  seconds INTEGER NOT NULL CHECK (seconds > 0)
);

CREATE INDEX managed_voice_reservations_window ON managed_voice_reservations(kind, started_at);
CREATE INDEX managed_voice_reservations_retention ON managed_voice_reservations(started_at);

CREATE TABLE managed_voice_corrections (
  account_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  alias TEXT NOT NULL,
  term TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (account_id, alias)
);

CREATE INDEX managed_voice_corrections_recent ON managed_voice_corrections(account_id, updated_at);
