CREATE TABLE IF NOT EXISTS club_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  revision INTEGER NOT NULL DEFAULT 0,
  generation TEXT NOT NULL,
  previous_generation TEXT
);
CREATE TABLE IF NOT EXISTS state_chunks (
  generation TEXT NOT NULL,
  position INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (generation, position)
);
CREATE TABLE IF NOT EXISTS access_keys (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'scorer', 'player')),
  hash TEXT NOT NULL UNIQUE,
  created_at REAL NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO club_meta (id, revision, generation) VALUES (1, 0, 'initial');
INSERT OR IGNORE INTO state_chunks (generation, position, data)
VALUES ('initial', 0, '{"revision":0,"players":[],"teams":[],"matches":[]}');
CREATE TABLE IF NOT EXISTS google_members (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  google_sub TEXT UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'scorer', 'player')),
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS google_sessions (
  hash TEXT PRIMARY KEY,
  member_id TEXT NOT NULL REFERENCES google_members(id) ON DELETE CASCADE,
  expires_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_google_sessions_member ON google_sessions(member_id);
-- Live-score notifications: one row per browser that turned them on (Web Push subscription + chosen kinds).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  prefs TEXT NOT NULL DEFAULT '{}',
  member TEXT,
  updated_at REAL NOT NULL
);
-- Devices per sign-in, so the owner can see how many devices use each key and how many have the app open now.
-- device is a random code each browser makes for itself; no IP address or device details are kept.
-- source is 'owner', 'key:<access key id>' or 'member:<Google member id>'.
CREATE TABLE IF NOT EXISTS device_visits (
  source TEXT NOT NULL,
  device TEXT NOT NULL,
  first_seen REAL NOT NULL,
  last_seen REAL NOT NULL,
  PRIMARY KEY (source, device)
);
