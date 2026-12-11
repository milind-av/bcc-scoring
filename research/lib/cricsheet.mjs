// Cricsheet match JSON (https://cricsheet.org/format/json/) → the app's own state format, so the scoring engine in
// backend/ runs on professional matches unchanged. Players are keyed by Cricsheet's registry ID (falls back to name).
import fs from 'node:fs';
import path from 'node:path';

const total = inn => inn.overs.reduce((n, o) => n + o.deliveries.reduce((s, d) => s + d.runs.total, 0), 0);

// Every match file in a folder: [{ id, j }], id = the file name (Cricsheet uses Cricinfo match IDs).
export function readDir(dir) {
  return fs.readdirSync(dir).filter(f => f.endsWith('.json')).map(f => ({ id: f.replace(/\.json$/, ''), j: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) }));
}

// A match we can score and check: men's, two innings (super overs ignored), a winner without Duckworth-Lewis-Stern,
// a named Player of the Match and the standard overs for the format.
export function usable({ j }, overs) {
  const info = j.info, inns = (j.innings || []).filter(i => !i.super_over);
  return inns.length === 2 && inns.every(i => i.overs && i.overs.length) && Boolean(info.outcome && info.outcome.winner && !info.outcome.method && info.player_of_match && info.player_of_match.length) && (info.overs || overs) === overs;
}

export const inningsTotals = ({ j }) => j.innings.filter(i => !i.super_over).map(total);

// Converts a list of usable matches into one state: { players, teams, matches }. Each match keeps its Cricsheet
// season (m.season) and its Player of the Match as player IDs (m.pom; a few matches name two).
export function toState(list) {
  const players = {}, teams = {}, matches = [];
  for (const { id, j } of [...list].sort((a, b) => a.j.info.dates[0].localeCompare(b.j.info.dates[0]))) {
    const info = j.info, reg = (info.registry && info.registry.people) || {}, pid = n => reg[n] || ('n-' + n.replace(/[^A-Za-z0-9]/g, ''));
    const inns = j.innings.filter(i => !i.super_over), [tA, tB] = info.teams;
    for (const t of info.teams) {
      teams[t] = teams[t] || { id: t, name: t, shortName: t.slice(0, 3).toUpperCase(), color: '167D62', playerIDs: [] };
      (info.players[t] || []).forEach(n => { const p = pid(n); players[p] = players[p] || { id: p, name: n, phone: '', specialty: 'All-rounder' }; if (!teams[t].playerIDs.includes(p)) teams[t].playerIDs.push(p); });
    }
    const sq = { [tA]: [...new Set((info.players[tA] || []).map(pid))], [tB]: [...new Set((info.players[tB] || []).map(pid))] };
    const m = { id: 'm' + id, title: tA + ' v ' + tB, date: Date.parse(info.dates[0]) / 1000, oversLimit: info.overs, teamAID: tA, teamBID: tB, battingFirstTeamID: inns[0].team, status: 'completed', innings: [], pom: info.player_of_match.map(pid), winnerName: info.outcome.winner, season: String(info.season) };
    let k = 0;
    for (const inn of inns) {
      const bat = inn.team, bowl = bat === tA ? tB : tA, events = [], ensure = (p, t) => { if (!sq[t].includes(p)) sq[t].push(p); };
      for (const o of inn.overs) for (const d of o.deliveries) {
        const s = pid(d.batter), ns = pid(d.non_striker), b = pid(d.bowler); ensure(s, bat); ensure(ns, bat); ensure(b, bowl);
        const x = d.extras || {}, del = { batRuns: d.runs.batter, extra: 'none', extraRuns: 0, noBallByes: 0, noBallLegByes: false };
        if (x.wides) { del.extra = 'wide'; del.extraRuns = x.wides; }
        else if (x.noballs) { del.extra = 'noBall'; del.extraRuns = 1; del.noBallByes = (x.byes || 0) + (x.legbyes || 0) + (x.noballs - 1); del.noBallLegByes = Boolean(x.legbyes); }
        else if (x.byes) { del.extra = 'bye'; del.extraRuns = x.byes; }
        else if (x.legbyes) { del.extra = 'legBye'; del.extraRuns = x.legbyes; }
        const w = (d.wickets || []).find(w => w.kind !== 'retired hurt');
        if (w) {
          const kind = { caught: 'caught', 'caught and bowled': 'caught', bowled: 'bowled', lbw: 'lbw', stumped: 'stumped', 'hit wicket': 'hitWicket' }[w.kind] || 'runOut';
          del.wicket = kind; del.dismissedPlayerID = pid(w.player_out); ensure(del.dismissedPlayerID, bat);
          const f = w.kind === 'caught and bowled' ? b : w.fielders && w.fielders[0] && !w.fielders[0].substitute ? pid(w.fielders[0].name) : null;
          if (f && sq[bowl].includes(f) && ['caught', 'stumped', 'runOut'].includes(kind) && !['retired out', 'obstructing the field'].includes(w.kind)) del.fielding = { playerID: f, kind: kind === 'caught' ? 'catchTaken' : kind === 'stumped' ? 'stumping' : 'runOut', runsSaved: 0, runsCost: 0 };
        }
        events.push({ id: 'e' + id + '-' + (k++), strikerID: s, nonStrikerID: ns, bowlerID: b, delivery: del });
      }
      m.innings.push({ battingTeamID: bat, bowlingTeamID: bowl, events, retirements: [], keeperChanges: [] });
    }
    m.teamAPlayers = sq[tA]; m.teamBPlayers = sq[tB];
    matches.push(m);
  }
  return { revision: 0, players: Object.values(players), teams: Object.values(teams), matches };
}
