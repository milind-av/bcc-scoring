// Per-player numbers for one match, for checking against the official Player of the Match:
//   imp       the app's impact (backend/Analytics.gs impacts_), in tens of impact points
//   ms        the app's match score (impact + award credits), what the app uses to pick Man of the Match
//   lnc       Lewis (2005) net contribution with Duckworth-Lewis resources (lib/dl.mjs), batting + bowling, in tens of runs
//   credits   the nine visible numbers award voters weigh. These mirror consensusCounts_ in backend/Analytics.gs, so a
//             fitted "Lewis + credits" scorer gets exactly the inputs the app's match score gets.
import { lnc } from './dl.mjs';

export const CREDITS = ['runs', 'sixes', 'fifty', 'wickets', 'economy', 'stumpings', 'deathWickets', 'topOrderWickets', 'shareOfTeamRuns'];
const runsOf = e => e.delivery.batRuns + e.delivery.extraRuns + (e.delivery.noBallByes || 0);
export const inningsRuns = inn => inn.events.reduce((n, e) => n + runsOf(e), 0);
export const firstInningsAverage = matches => matches.reduce((n, m) => n + inningsRuns(m.innings[0]), 0) / matches.length;

export function credits(match) {
  const illegal = d => d.extra === 'wide' || d.extra === 'noBall', all = match.innings.flatMap(i => i.events);
  const legalN = all.filter(e => !illegal(e.delivery)).length, runsAll = all.reduce((n, e) => n + runsOf(e), 0);
  const matchEconomy = legalN ? runsAll * 6 / legalN : 0, deathFrom = Math.floor(0.75 * (match.oversLimit || 20));
  const c = {}, get = id => c[id] || (c[id] = { runs: 0, sixes: 0, conceded: 0, legal: 0, wickets: 0, stumpings: 0, deathWickets: 0, topOrderWickets: 0, share: 0 });
  match.innings.forEach(inn => {
    const order = [], teamRuns = inningsRuns(inn);
    let legal = 0;
    inn.events.forEach(e => {
      const d = e.delivery, isLegal = !illegal(d), over = Math.floor(legal / 6);
      [e.strikerID, e.nonStrikerID].forEach(x => { if (x && !order.includes(x)) order.push(x); });
      const s = get(e.strikerID), b = get(e.bowlerID);
      s.runs += d.batRuns; if (d.batRuns === 6) s.sixes++; if (teamRuns) s.share += d.batRuns / teamRuns;
      b.conceded += d.batRuns + (isLegal ? 0 : d.extraRuns); if (isLegal) b.legal++;
      if (d.wicket && d.wicket !== 'runOut') { b.wickets++; if (over >= deathFrom) b.deathWickets++; const pos = order.indexOf(d.dismissedPlayerID) + 1; if (pos >= 1 && pos <= 4) b.topOrderWickets++; }
      if (d.fielding && d.fielding.playerID && d.fielding.kind === 'stumping') get(d.fielding.playerID).stumpings++;
      if (isLegal) legal++;
    });
  });
  const out = {};
  Object.entries(c).forEach(([id, x]) => { out[id] = { runs: x.runs / 10, sixes: x.sixes, fifty: x.runs >= 50 ? 1 : 0, wickets: x.wickets, economy: x.legal ? (matchEconomy - x.conceded * 6 / x.legal) * x.legal / 60 : 0, stumpings: x.stumpings, deathWickets: x.deathWickets, topOrderWickets: x.topOrderWickets, shareOfTeamRuns: x.share * 10 }; });
  return out;
}

// One row per player who batted, bowled or had a fielding chance (nobody else can be Player of the Match).
// analysis = the engine's season_(state).matches[m.id]; R, firstAvg = Duckworth-Lewis resources and par for Lewis.
export function matchRows(m, analysis, winner, R, firstAvg, extraZ) {
  const L = lnc(m, R, firstAvg), L2 = extraZ ? lnc(m, R, extraZ) : null, C = credits(m), side = id => (m.teamAPlayers.includes(id) ? m.teamAID : m.teamBID);
  return analysis.impacts.filter(i => i.ballsFaced || i.ballsBowled || i.fieldingChances).map(i => {
    const row = { id: i.id, win: side(i.id) === winner, pom: m.pom.includes(i.id), imp: i.total / 10, ms: i.matchScore / 10, lnc: ((L.bat[i.id] || 0) + (L.bowl[i.id] || 0)) / 10, lncBat: (L.bat[i.id] || 0) / 10, lncBowl: (L.bowl[i.id] || 0) / 10 };
    if (L2) row.lncZ = ((L2.bat[i.id] || 0) + (L2.bowl[i.id] || 0)) / 10;
    CREDITS.forEach(k => { row[k] = (C[i.id] || {})[k] || 0; });
    return row;
  });
}
