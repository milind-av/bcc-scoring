// Club data in D1: one row per player, team and match (club_records), so a save writes only what changed.
//
//  kind      0 player, 1 team, 2 match
//  position  order within its list (new matches go first, new players and teams last)
//  revision  the club revision that last changed the record; clubs.revision is the latest of them
//  deleted   1 for a removed record, kept without its data so devices that still have it learn it is gone
//  summary   for a match, its setup and score without the balls (engine.summary): what devices get until they open it
//  data      the record as JSON text, or gzip-compressed JSON (a BLOB) once it is over 512 characters. A match being
//            scored is saved on every ball, so it stays plain text (cheaper to read and write) until it ends.
//
// Every write bumps the club's revision with a compare-and-swap in the same transaction, so two devices can never
// both build on the same revision.
import {fail_} from './shared.mjs';

export const KINDS = ['p', 't', 'm'], LISTS = ['players', 'teams', 'matches'];
const SMALL_ = 512;
export const scoring = m => Boolean(m) && (m.status === 'live' || m.status === 'inningsBreak');

// What is stored for a record: text, or gzip bytes. compress false keeps it text whatever its size.
export async function packText(text, compress = true) {
  if (!compress || text.length <= SMALL_) return text;
  return new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
}
export const pack = (value, compress = true) => packText(JSON.stringify(value), compress);
// D1 returns a BLOB as an array of bytes; SQLite in tests returns a Uint8Array.
const bytes = data => data instanceof Uint8Array ? data : new Uint8Array(data);
export async function unpackText(data) {
  if (typeof data === 'string') return data;
  return new Response(new Blob([bytes(data)]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
}
export const unpack = async data => JSON.parse(await unpackText(data));
export function base64(data) {
  const b = bytes(data); let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
  return btoa(s);
}

// The whole club as one object ({ revision, players, teams, matches }), read in one transaction. It also returns
// each record's revision and position, keyed "kind:id".
export async function readClub(db, clubID) {
  const [club, rows] = await db.batch([
    db.prepare('SELECT revision FROM clubs WHERE id = ?').bind(clubID),
    db.prepare('SELECT kind, id, position, revision, data FROM club_records WHERE club_id = ? AND deleted = 0 ORDER BY kind, position, id').bind(clubID)]);
  if (!club.results.length) fail_('Club not found.', 'NOT_FOUND');
  const state = { revision: club.results[0].revision, players: [], teams: [], matches: [] }, meta = new Map();
  for (const r of rows.results) { state[LISTS[r.kind]].push(await unpack(r.data)); meta.set(r.kind + ':' + r.id, { revision: r.revision, position: r.position }); }
  return { state, meta };
}

// Statements that read the given records ({ kind, id }, deleted ones included), 90 IDs at a time.
export function recordQueries(db, clubID, refs, columns = 'kind, id, position, revision, deleted, data') {
  const byKind = [[], [], []], out = [];
  refs.forEach(r => byKind[r.kind].push(r.id));
  byKind.forEach((ids, kind) => {
    for (let i = 0; i < ids.length; i += 90) {
      const part = ids.slice(i, i + 90);
      out.push(db.prepare('SELECT ' + columns + ' FROM club_records WHERE club_id = ? AND kind = ? AND id IN (' + part.map(() => '?').join(',') + ')').bind(clubID, kind, ...part));
    }
  });
  return out;
}

// Writes rows ({ kind, id, position, deleted, summary, data }) as club revision `revision` + 1, only if the club is
// still at `revision`. derived / results: the save changes what public pages show besides the match / a finished
// match. extra: functions (guard, guardValues) => statement, for other writes that must commit with these rows.
// Returns the new revision, or null if another save got there first (nothing is written then).
export async function writeRecords(db, clubID, revision, rows, { derived = false, results = false, extra = [] } = {}) {
  const next = revision + 1, guard = '(SELECT revision FROM clubs WHERE id = ?) = ?', statements = [];
  // 12 rows of 8 values stay under D1's 100 values per statement.
  for (let i = 0; i < rows.length; i += 12) {
    const part = rows.slice(i, i + 12);
    statements.push(db.prepare('INSERT INTO club_records (club_id, kind, id, position, revision, deleted, summary, data) SELECT column1, column2, column3, column4, column5, column6, column7, column8 FROM (VALUES ' + part.map(() => '(?,?,?,?,?,?,?,?)').join(',') + ') WHERE ' + guard +
      ' ON CONFLICT (club_id, kind, id) DO UPDATE SET position = excluded.position, revision = excluded.revision, deleted = excluded.deleted, summary = excluded.summary, data = excluded.data')
      .bind(...part.flatMap(r => [clubID, r.kind, r.id, r.position, next, r.deleted ? 1 : 0, r.deleted ? '' : r.summary || '', r.deleted ? '' : r.data]), clubID, revision));
  }
  extra.forEach(make => statements.push(make(guard, [clubID, revision])));
  // Last, so every statement above saw the club still at `revision`. A D1 batch is one transaction.
  statements.push(db.prepare('UPDATE clubs SET revision = ?' + (derived ? ', derived_revision = ?' : '') + (results ? ', results_revision = ?' : '') + ' WHERE id = ? AND revision = ?')
    .bind(next, ...(derived ? [next] : []), ...(results ? [next] : []), clubID, revision));
  const result = await db.batch(statements);
  return result[result.length - 1].meta.changes ? next : null;
}
