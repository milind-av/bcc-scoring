// Upgrades a one-club database (the schema before Crease) to the multi-club schema, in place. The existing club
// becomes the first club, keeping its data, revision, access keys, Google members, sign-in sessions, notification
// subscriptions and device counts. The old OWNER_KEY_HASH owner key becomes an owner key of that club. Its data, one
// JSON document split into chunks before, becomes one row per player, team and match, the larger ones compressed,
// each match with its summary. Its stats are worked out by the Worker on first use.
//
//   node scripts/migrate-multi-club.mjs --database bcc-scoring --slug bcc --name "BCC" --short BCC [--remote]
//
// It first downloads a full backup of the database to backups/ (gitignored), then reads the club's data and runs the
// upgrade, which stops without changing anything if the club was saved in between. OWNER_KEY_HASH is read from .env
// and never printed. Run it once, while nobody is scoring, before deploying the multi-club Worker on that database.
import {readFileSync, writeFileSync, mkdirSync, rmSync, mkdtempSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

const engine = createRequire(import.meta.url)('../backend/web/engine.js');

const q = v => "'" + String(v).replace(/'/g, "''") + "'";
const secs = column => 'CAST(' + column + ' AS INTEGER)';
// A record as the Worker stores it (see backend/worker/store.mjs): JSON text when short, gzip bytes otherwise.
const stored = value => { const text = JSON.stringify(value); return text.length <= 512 ? q(text) : "X'" + gzipSync(text).toString('hex') + "'"; };

// The upgrade as SQL. Each old table is rebuilt with a club_id; nothing is dropped before its rows are copied.
// state is the club's data as read from the database just before ({ revision, players, teams, matches }).
export function migrationSQL({clubID, slug, name, shortName, ownerKeyID, ownerKeyHash, state}) {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(slug)) throw new Error('Slug: lowercase letters, digits and dashes.');
  if (!/^[A-Z0-9]{1,5}$/.test(shortName)) throw new Error('Short name: up to 5 capital letters or digits.');
  if (ownerKeyHash && !/^[0-9a-f]{64}$/.test(ownerKeyHash)) throw new Error('OWNER_KEY_HASH must be a SHA-256 hex digest.');
  if (!state || !Number.isInteger(state.revision) || !['players', 'teams', 'matches'].every(k => Array.isArray(state[k]))) throw new Error('Read the club data first.');
  const C = q(clubID), now = "CAST(strftime('%s','now') AS INTEGER)", R = state.revision;
  // Matches keep their order (newest first) as positions; each record starts at the club's current revision.
  const records = ['players', 'teams', 'matches'].flatMap((list, kind) => state[list].map((x, position) =>
    `INSERT INTO club_records (club_id, kind, id, position, revision, deleted, summary, data) VALUES (${C}, ${kind}, ${q(x.id)}, ${position}, ${R}, 0, ${q(kind === 2 ? JSON.stringify(engine.summary(x)) : '')}, ${stored(x)});`));
  const tooLong = records.find(r => r.length > 95000);
  if (tooLong) throw new Error('A record is too large for one statement: ' + tooLong.slice(0, 120));
  return `
-- Stops here, before changing anything, if the club was saved after its data was read.
SELECT json(CASE WHEN (SELECT revision FROM club_meta WHERE id = 1) = ${R} THEN '1' ELSE 'The club was saved after it was read. Run the upgrade again.' END);

CREATE TABLE clubs (
  id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL, short_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')), created_by TEXT, created_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0, derived_revision INTEGER NOT NULL DEFAULT 0, results_revision INTEGER NOT NULL DEFAULT 0,
  stats_revision INTEGER NOT NULL DEFAULT -1, stats_hash TEXT NOT NULL DEFAULT '');
CREATE INDEX idx_clubs_created_by ON clubs(created_by);
INSERT INTO clubs (id, slug, name, short_name, status, created_by, created_at, revision, derived_revision, results_revision)
  SELECT ${C}, ${q(slug)}, ${q(name)}, ${q(shortName)}, 'active', NULL, ${now}, revision, revision, revision FROM club_meta WHERE id = 1;

CREATE TABLE club_records (club_id TEXT NOT NULL, kind INTEGER NOT NULL CHECK (kind IN (0, 1, 2)), id TEXT NOT NULL, position INTEGER NOT NULL,
  revision INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, summary TEXT NOT NULL DEFAULT '', data BLOB NOT NULL, PRIMARY KEY (club_id, kind, id));
CREATE INDEX idx_club_records_revision ON club_records(club_id, revision);
${records.join('\n')}
DROP TABLE state_chunks;
DROP TABLE club_meta;
CREATE TABLE match_scorers (club_id TEXT NOT NULL, match_id TEXT NOT NULL, device TEXT NOT NULL, source TEXT NOT NULL,
  since INTEGER NOT NULL, seen INTEGER NOT NULL, PRIMARY KEY (club_id, match_id)) WITHOUT ROWID;
CREATE TABLE club_stats (club_id TEXT NOT NULL, key TEXT NOT NULL, revision INTEGER NOT NULL, hash TEXT NOT NULL, data BLOB NOT NULL, PRIMARY KEY (club_id, key));

CREATE TABLE access_keys_v2 (id TEXT PRIMARY KEY, club_id TEXT NOT NULL, label TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'scorer', 'player')), hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0);
INSERT INTO access_keys_v2 (id, club_id, label, role, hash, created_at, revoked) SELECT id, ${C}, label, role, hash, ${secs('created_at')}, revoked FROM access_keys;
${ownerKeyHash ? `INSERT INTO access_keys_v2 (id, club_id, label, role, hash, created_at, revoked) VALUES (${q(ownerKeyID)}, ${C}, 'Owner key', 'owner', ${q(ownerKeyHash)}, ${now}, 0);` : ''}
DROP TABLE access_keys;
ALTER TABLE access_keys_v2 RENAME TO access_keys;
CREATE INDEX idx_access_keys_club ON access_keys(club_id);

CREATE TABLE accounts (id TEXT PRIMARY KEY, google_sub TEXT NOT NULL UNIQUE, email TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE INDEX idx_accounts_email ON accounts(email);
CREATE TABLE sessions (hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL) WITHOUT ROWID;
CREATE INDEX idx_sessions_account ON sessions(account_id);
CREATE TABLE memberships (id TEXT PRIMARY KEY, club_id TEXT NOT NULL, email TEXT NOT NULL, account_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'scorer', 'player')), disabled INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, UNIQUE (club_id, email));
CREATE INDEX idx_memberships_email ON memberships(email);
CREATE INDEX idx_memberships_account ON memberships(account_id);
INSERT INTO accounts (id, google_sub, email, created_at) SELECT id, google_sub, lower(email), ${secs('created_at')} FROM google_members WHERE google_sub IS NOT NULL;
INSERT INTO memberships (id, club_id, email, account_id, role, disabled, created_at)
  SELECT id, ${C}, lower(email), CASE WHEN google_sub IS NOT NULL THEN id END, role, disabled, ${secs('created_at')} FROM google_members;
INSERT INTO sessions (hash, account_id, expires_at)
  SELECT s.hash, s.member_id, ${secs('s.expires_at')} FROM google_sessions s JOIN google_members m ON m.id = s.member_id WHERE m.google_sub IS NOT NULL AND m.disabled = 0;
DROP TABLE google_sessions;
DROP TABLE google_members;

CREATE TABLE push_subscriptions_v2 (club_id TEXT NOT NULL, endpoint TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  prefs TEXT NOT NULL DEFAULT '{}', member TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (club_id, endpoint)) WITHOUT ROWID;
INSERT INTO push_subscriptions_v2 (club_id, endpoint, p256dh, auth, prefs, member, updated_at) SELECT ${C}, endpoint, p256dh, auth, prefs, member, ${secs('updated_at')} FROM push_subscriptions;
DROP TABLE push_subscriptions;
ALTER TABLE push_subscriptions_v2 RENAME TO push_subscriptions;
CREATE INDEX idx_push_endpoint ON push_subscriptions(endpoint);

CREATE TABLE device_visits_v2 (club_id TEXT NOT NULL, source TEXT NOT NULL, device TEXT NOT NULL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, PRIMARY KEY (source, device)) WITHOUT ROWID;
INSERT INTO device_visits_v2 (club_id, source, device, first_seen, last_seen)
  SELECT ${C}, CASE WHEN source = 'owner' THEN ${q('key:' + (ownerKeyID || 'owner'))} ELSE source END, device, ${secs('first_seen')}, ${secs('last_seen')} FROM device_visits;
DROP TABLE device_visits;
ALTER TABLE device_visits_v2 RENAME TO device_visits;
CREATE INDEX idx_device_visits_club ON device_visits(club_id);
`;
}

function arg(name, fallback) { const i = process.argv.indexOf('--' + name); return i > 0 ? process.argv[i + 1] : fallback; }
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  // A failure prints its message only: the error itself can carry the club's data.
  process.on('uncaughtException', e => { console.error('Stopped: ' + String(e.message).split('\n')[0]); process.exit(1); });
  const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), worker = path.join(root, 'backend/worker');
  const database = arg('database'), slug = arg('slug'), name = arg('name'), shortName = arg('short'), remote = process.argv.includes('--remote');
  if (!database || !slug || !name || !shortName) { console.error('Usage: node scripts/migrate-multi-club.mjs --database NAME --slug bcc --name "BCC" --short BCC [--remote]'); process.exit(1); }
  const env = Object.fromEntries(readFileSync(path.join(root, '.env'), 'utf8').split('\n').filter(l => /^[A-Z_]+=/.test(l)).map(l => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
  const wrangler = (...a) => execFileSync('npx', ['--yes', 'wrangler@4', 'd1', ...a, ...(remote ? ['--remote'] : ['--local'])], {cwd: worker, stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1 << 30}).toString();
  mkdirSync(path.join(root, 'backups'), {recursive: true});
  const backup = path.join(root, 'backups', database + '-before-multi-club-' + new Date().toISOString().replace(/[:.]/g, '-') + '.sql');
  wrangler('export', database, '--output', backup);
  console.log('Backup saved to ' + path.relative(root, backup));
  // The club's data as one document, from the committed generation of chunks.
  const read = sql => JSON.parse(wrangler('execute', database, '--command', sql, '--json'))[0].results;
  const meta = read('SELECT revision, generation FROM club_meta WHERE id = 1')[0];
  const state = JSON.parse(read('SELECT data FROM state_chunks WHERE generation = ' + q(meta.generation) + ' ORDER BY position').map(r => r.data).join(''));
  state.revision = meta.revision;
  console.log('Read ' + state.players.length + ' players, ' + state.teams.length + ' teams and ' + state.matches.length + ' matches at revision ' + meta.revision + '.');
  const dir = mkdtempSync(path.join(tmpdir(), 'crease-migrate-')), file = path.join(dir, 'migrate.sql');
  try {
    writeFileSync(file, migrationSQL({clubID: randomUUID(), slug, name, shortName, ownerKeyID: randomUUID(), ownerKeyHash: env.OWNER_KEY_HASH || '', state}), {mode: 0o600});
    wrangler('execute', database, '--file', file, '--yes');
  } finally { rmSync(dir, {recursive: true, force: true}); }
  console.log('Upgraded ' + database + ': its club is now "' + name + '" (' + slug + ').');
}
