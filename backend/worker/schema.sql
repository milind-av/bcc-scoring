-- Crease: one database for every club. Run on a new database; an existing single-club database is upgraded with
-- scripts/migrate-multi-club.mjs instead. Times are whole seconds since 1970 (INTEGER).

-- One row per club. revision goes up by one with every save of the club's data; derived_revision is the last
-- revision that changed what a public score page shows besides the match (a player, a team, a finished match);
-- results_revision the last that changed a finished match. stats_revision is the results_revision club_stats was
-- worked out for, and stats_hash the fingerprint of the club's stats file (formula version first).
CREATE TABLE IF NOT EXISTS clubs (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0,
  derived_revision INTEGER NOT NULL DEFAULT 0,
  results_revision INTEGER NOT NULL DEFAULT 0,
  stats_revision INTEGER NOT NULL DEFAULT -1,
  stats_hash TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_clubs_created_by ON clubs(created_by);
-- A club's players (kind 0), teams (1) and matches (2), one row each. data is JSON text, or gzip-compressed JSON
-- (BLOB) for larger records; a match being scored stays text until it ends. summary is a match's setup and score
-- without the balls (JSON), which is all devices get until they open the match. A deleted record keeps its row
-- without data, so devices learn it is gone. See backend/worker/store.mjs.
CREATE TABLE IF NOT EXISTS club_records (
  club_id TEXT NOT NULL,
  kind INTEGER NOT NULL CHECK (kind IN (0, 1, 2)),
  id TEXT NOT NULL,
  position INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  summary TEXT NOT NULL DEFAULT '',
  data BLOB NOT NULL,
  PRIMARY KEY (club_id, kind, id)
);
-- "What changed since revision N" for the 15-second check.
CREATE INDEX IF NOT EXISTS idx_club_records_revision ON club_records(club_id, revision);
-- One device scores a match at a time. The first device to record a ball holds the match until it ends; another
-- device takes over only when someone chooses to. device is the random code the browser made for itself.
CREATE TABLE IF NOT EXISTS match_scorers (
  club_id TEXT NOT NULL,
  match_id TEXT NOT NULL,
  device TEXT NOT NULL,
  source TEXT NOT NULL,
  since INTEGER NOT NULL,
  seen INTEGER NOT NULL,
  PRIMARY KEY (club_id, match_id)
) WITHOUT ROWID;
-- Ratings, career stats, awards and match analysis, worked out on the server once per change of results and sent to
-- devices as numbers (they draw the charts). key '' is the club's stats file, 'm:<id>' one finished match, 'p:<id>'
-- one player's history, '#' the season replay so far (server only). revision: the results_revision it is from.
-- See backend/worker/stats.mjs.
CREATE TABLE IF NOT EXISTS club_stats (
  club_id TEXT NOT NULL,
  key TEXT NOT NULL,
  revision INTEGER NOT NULL,
  hash TEXT NOT NULL,
  data BLOB NOT NULL,
  PRIMARY KEY (club_id, key)
);
-- Access keys open one club with one role. Only a SHA-256 hash of each key is kept.
CREATE TABLE IF NOT EXISTS access_keys (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  label TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'scorer', 'player')),
  hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_access_keys_club ON access_keys(club_id);
-- A person who has signed in with Google. One account can belong to several clubs.
CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  google_sub TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_accounts_email ON accounts(email);
-- Sign-in sessions belong to an account, not a club; each request names the club it is for.
CREATE TABLE IF NOT EXISTS sessions (
  hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
-- A club's Google members. A club owner invites an email; the first Google account that signs in with that email
-- claims the membership (account_id), and from then on only that account can use it.
CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  club_id TEXT NOT NULL,
  email TEXT NOT NULL,
  account_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'scorer', 'player')),
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (club_id, email)
);
CREATE INDEX IF NOT EXISTS idx_memberships_email ON memberships(email);
CREATE INDEX IF NOT EXISTS idx_memberships_account ON memberships(account_id);
-- Live-score notifications: one row per browser and club (Web Push subscription + chosen kinds).
CREATE TABLE IF NOT EXISTS push_subscriptions (
  club_id TEXT NOT NULL,
  endpoint TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  prefs TEXT NOT NULL DEFAULT '{}',
  member TEXT,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (club_id, endpoint)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_push_endpoint ON push_subscriptions(endpoint);
-- Devices per sign-in, so a club owner can see how many devices use each key and how many have the app open now.
-- device is a random code each browser makes for itself; no IP address or device details are kept.
-- source is 'key:<access key id>' or 'member:<membership id>'.
CREATE TABLE IF NOT EXISTS device_visits (
  club_id TEXT NOT NULL,
  source TEXT NOT NULL,
  device TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (source, device)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_device_visits_club ON device_visits(club_id);
