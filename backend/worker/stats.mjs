// Ratings, career stats, awards and each finished match's analysis, worked out on the server once per change of
// results and kept in club_stats. Devices get these numbers instead of every ball, and draw the charts themselves.
//
//  ''        the club's stats file: each player's ratings, career numbers, impact per match and award counts
//  'm:<id>'  one finished match: each player's impact, the squads' strength before it, and the awards
//  'p:<id>'  one player's history: after each finished match they played, their ratings, impact, figures and awards
//  '#'       the season replay so far (server only), so a newly finished match is added on its own
//
// clubs.stats_revision is the results_revision these are from; clubs.stats_hash fingerprints the club's stats file
// (formula version first), which is what devices compare. Editing or removing a finished match, a match finished
// with an earlier date, or a new formula replays the whole season.
import {ANALYTICS_VERSION, seasonStart_, seasonMatch_, seasonOrder_} from './shared.mjs';
import engine from './engine.mjs';
import BCCSync from './delta.mjs';
import {pack, unpack, recordQueries} from './store.mjs';

export const statsFresh = club => club.stats_revision === club.results_revision && club.stats_hash.startsWith(ANALYTICS_VERSION + '.');
// Three decimals are plenty for anything shown, and keep the files small.
const round = v => JSON.parse(JSON.stringify(v, (k, x) => typeof x === 'number' && !Number.isInteger(x) ? Math.round(x * 1000) / 1000 : x));
const AT_ONCE_ = 50;

// Rows by key ({ key, revision, hash, data }), 90 keys a query.
export async function statRows(db, clubID, keys, columns = 'key, hash, data') {
  const out = [];
  for (let i = 0; i < keys.length; i += 90) {
    const part = keys.slice(i, i + 90);
    out.push(...(await db.prepare('SELECT ' + columns + ' FROM club_stats WHERE club_id = ? AND key IN (' + part.map(() => '?').join(',') + ')').bind(clubID, ...part).all()).results);
  }
  return out;
}

// Brings the club's stats up to date if they aren't. Returns the club file's hash.
export const ensureStats = (db, club) => statsFresh(club) ? club.stats_hash : computeStats(db, club.id);

export async function computeStats(db, clubID) {
  const [club, saved, list] = await db.batch([
    db.prepare('SELECT results_revision AS results FROM clubs WHERE id = ?').bind(clubID),
    db.prepare("SELECT data FROM club_stats WHERE club_id = ? AND key = '#'").bind(clubID),
    db.prepare('SELECT id, revision, summary FROM club_records WHERE club_id = ? AND kind = 2 AND deleted = 0').bind(clubID)]);
  const results = club.results[0].results;
  // The finished matches now, in season order, from their summaries (no balls read yet).
  const done = list.results.map(r => ({ ...JSON.parse(r.summary), rev: r.revision })).filter(x => x.status === 'completed').sort(seasonOrder_), now = new Map(done.map(x => [x.id, x]));
  let s = saved.results.length ? await unpack(saved.results[0].data) : null;
  // The saved replay can go on only if every match in it is unchanged and every new one comes after them.
  const resume = s && s.v === ANALYTICS_VERSION && Object.entries(s.done).every(([id, rev]) => now.has(id) && now.get(id).rev === rev) &&
    done.every(x => x.id in s.done || !s.last || seasonOrder_(s.last, x) < 0);
  if (!resume) s = { v: ANALYTICS_VERSION, ...seasonStart_([]), done: {}, last: null, career: {}, impact: {}, awards: {} };
  const todo = done.filter(x => !(x.id in s.done)), history = {}, rows = [];
  if (resume) for (const r of await statRows(db, clubID, [...new Set(todo.flatMap(x => x.teamAPlayers.concat(x.teamBPlayers)))].map(id => 'p:' + id))) history[r.key.slice(2)] = await unpack(r.data);
  for (let i = 0; i < todo.length; i += AT_ONCE_) {
    const part = todo.slice(i, i + AT_ONCE_), full = new Map();
    for (const r of await db.batch(recordQueries(db, clubID, part.map(x => ({ kind: 2, id: x.id })), 'id, data'))) for (const row of r.results) full.set(row.id, await unpack(row.data));
    for (const x of part) {
      const m = full.get(x.id);
      if (!m) continue;   // removed since the list was read: the next run starts again
      const { impacts, changes } = seasonMatch_(s, m), awards = engine.awards(m, impacts);
      rows.push(['m:' + m.id, round({ impacts, before: Object.fromEntries(changes.map(c => [c.id, { strength: c.before.strength }])), awards })]);
      for (const { id, after: a } of changes) {
        const impact = impacts.find(i => i.id === id).total, won = awards.filter(w => w.id === id && w.key !== 'top').map(w => w.key);
        s.career[id] = engine.careerAdd(s.career[id] || engine.careerCount(), m, id);
        const sum = s.impact[id] || [0, 0]; s.impact[id] = [sum[0] + impact, sum[1] + 1];
        won.forEach(k => { s.awards[id] = s.awards[id] || {}; s.awards[id][k] = (s.awards[id][k] || 0) + 1; });
        (history[id] = history[id] || []).push(round({ m: m.id, r: [a.career, a.batting, a.bowling, a.fielding, a.captaincy], c: a.captained || 0, i: impact, s: engine.statLine(m, id), w: won }));
      }
      s.done[m.id] = x.rev; s.last = { date: x.date, id: x.id };
    }
  }
  Object.entries(history).forEach(([id, h]) => rows.push(['p:' + id, h]));
  const file = round({ ratings: s.ratings, career: Object.fromEntries(Object.entries(s.career).map(([id, c]) => [id, engine.careerTotals(c)])), impact: s.impact, awards: s.awards, held: s.held, dropped: s.dropped });
  const hash = ANALYTICS_VERSION + '.' + BCCSync.hash(JSON.stringify(file));
  rows.push(['', file, hash], ['#', s]);
  // A whole replay rewrites only what changed, and removes the rows it no longer makes (a match no longer finished).
  const old = resume ? null : new Map((await db.prepare('SELECT key, hash FROM club_stats WHERE club_id = ?').bind(clubID).all()).results.map(r => [r.key, r.hash]));
  const write = [];
  for (const [key, data, h] of rows) {
    const rowHash = h || BCCSync.hash(JSON.stringify(data));
    if (old && old.get(key) === rowHash && key !== '#') { old.delete(key); continue; }
    if (old) old.delete(key);
    write.push([key, rowHash, await pack(data)]);
  }
  const statements = [];
  // Rows from an older run never replace or remove a newer one's.
  for (let i = 0; i < write.length; i += 20) {
    const part = write.slice(i, i + 20);
    statements.push(db.prepare('INSERT INTO club_stats (club_id, key, revision, hash, data) VALUES ' + part.map(() => '(?,?,?,?,?)').join(',') + ' ON CONFLICT (club_id, key) DO UPDATE SET revision = excluded.revision, hash = excluded.hash, data = excluded.data WHERE excluded.revision >= club_stats.revision')
      .bind(...part.flatMap(([key, h, data]) => [clubID, key, results, h, data])));
  }
  const gone = old ? [...old.keys()] : [];
  for (let i = 0; i < gone.length; i += 90) statements.push(db.prepare('DELETE FROM club_stats WHERE club_id = ? AND revision <= ? AND key IN (' + gone.slice(i, i + 90).map(() => '?').join(',') + ')').bind(clubID, results, ...gone.slice(i, i + 90)));
  statements.push(db.prepare('UPDATE clubs SET stats_revision = ?, stats_hash = ? WHERE id = ? AND stats_revision <= ?').bind(results, hash, clubID, results));
  await db.batch(statements);
  return hash;
}
