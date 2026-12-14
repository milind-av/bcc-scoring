// Generated from backend/web/engine.js. Do not edit.
const module = { exports: {} };
/* BCC scoring engine for the browser. A rule-for-rule port of Boundary/Core/ScoringEngine.swift
 * and Models.swift, producing the same JSON the iPhone app reads and the backend validates. */
(function (root) {
  'use strict';
  const uuid = () => crypto.randomUUID().toUpperCase();
  const isLegal = extra => extra !== 'wide' && extra !== 'noBall';
  const creditsBowler = wicket => wicket !== 'runOut';
  class ScoringError extends Error {}
  const fail = message => { throw new ScoringError(message); };

  const EXTRAS = { none: 'Runs', wide: 'Wide', noBall: 'No ball', bye: 'Byes', legBye: 'Leg byes' };
  const DISMISSALS = { bowled: 'Bowled', caught: 'Caught', lbw: 'LBW', runOut: 'Run out', stumped: 'Stumped', hitWicket: 'Hit wicket' };
  const FIELDING = { catchTaken: 'Catch', brilliantCatch: 'Brilliant catch', droppedCatch: 'Dropped catch', runOut: 'Run out', stumping: 'Stumping', stop: 'Good stop', brilliantStop: 'Brilliant fielding', misfield: 'Misfield' };

  function delivery(input = {}) {
    const d = { batRuns: input.batRuns || 0, extra: input.extra || 'none', extraRuns: input.extraRuns || 0, noBallByes: input.noBallByes || 0, noBallLegByes: Boolean(input.noBallLegByes) };
    if (input.wicket) { d.wicket = input.wicket; d.dismissedPlayerID = input.dismissedPlayerID || null; }
    if (input.fielding) d.fielding = { playerID: input.fielding.playerID, kind: input.fielding.kind, runsSaved: input.fielding.runsSaved || 0, runsCost: input.fielding.runsCost || 0 };
    if (input.captainCredit) d.captainCredit = { fieldPlacement: Boolean(input.captainCredit.fieldPlacement), bowlingChange: Boolean(input.captainCredit.bowlingChange) };
    return d;
  }
  const total = d => d.batRuns + d.extraRuns + d.noBallByes;
  function completedRuns(d) {
    switch (d.extra) {
      case 'wide': return Math.max(0, d.extraRuns - 1);
      case 'noBall': return d.batRuns + d.noBallByes;
      case 'bye': case 'legBye': return d.extraRuns;
      default: return d.batRuns;
    }
  }
  function label(d) {
    const t = total(d);
    if (d.wicket) return t === 0 ? 'W' : t + 'W';
    switch (d.extra) {
      case 'none': return d.batRuns === 0 ? '•' : String(d.batRuns);
      case 'wide': return d.extraRuns === 1 ? 'Wd' : d.extraRuns + 'Wd';
      case 'noBall': return t === 1 ? 'Nb' : t + 'Nb';
      case 'bye': return d.extraRuns + 'B';
      default: return d.extraRuns + 'Lb';
    }
  }

  // Innings helpers (single-pass loops to avoid intermediate array allocations on hot scoring paths)
  function runs(i) { let n = 0; for (let k = 0; k < i.events.length; k++) n += total(i.events[k].delivery); return n; }
  function wickets(i) {
    let n = 0;
    for (let k = 0; k < i.events.length; k++) if (i.events[k].delivery.wicket) n++;
    for (let k = 0; k < i.retirements.length; k++) if (!i.retirements[k].hurt) n++;
    return n;
  }
  function legalBalls(i) { let n = 0; for (let k = 0; k < i.events.length; k++) if (isLegal(i.events[k].delivery.extra)) n++; return n; }
  const overs = balls => Math.floor(balls / 6) + '.' + (balls % 6);
  function extras(i) { let n = 0; for (let k = 0; k < i.events.length; k++) { const d = i.events[k].delivery; n += d.extraRuns + d.noBallByes; } return n; }
  function runRate(i) {
    let r = 0, b = 0;
    for (let k = 0; k < i.events.length; k++) { const d = i.events[k].delivery; r += total(d); if (isLegal(d.extra)) b++; }
    return b ? r * 6 / b : 0;
  }
  function dismissedIDs(i) {
    const out = new Set();
    for (let k = 0; k < i.events.length; k++) { const id = i.events[k].delivery.dismissedPlayerID; if (id) out.add(id); }
    for (let k = 0; k < i.retirements.length; k++) if (!i.retirements[k].hurt) out.add(i.retirements[k].playerID);
    return out;
  }
  const keeperID = i => i.keeperChanges.length ? i.keeperChanges[i.keeperChanges.length - 1].playerID : null;
  function freeHit(i) {
    for (let n = i.events.length - 1; n >= 0; n--) {
      const extra = i.events[n].delivery.extra;
      if (extra === 'noBall') return true;
      if (isLegal(extra)) return false;
    }
    return false;
  }
  function lastOverBowlerID(i) {
    const b = legalBalls(i);
    if (b === 0 || b % 6 !== 0) return null;
    return i.events[i.events.length - 1].bowlerID;
  }
  function currentOver(i) {
    let start = 0, balls = 0;
    for (let index = 0; index < i.events.length; index++) {
      if (isLegal(i.events[index].delivery.extra) && ++balls % 6 === 0) start = index + 1;
    }
    return start === i.events.length ? i.events.slice(-6) : i.events.slice(start);
  }
  function batting(i, id) {
    let r = 0, balls = 0, fours = 0, sixes = 0;
    for (let k = 0; k < i.events.length; k++) {
      const e = i.events[k];
      if (e.strikerID !== id) continue;
      const d = e.delivery;
      r += d.batRuns;
      if (d.extra !== 'wide') balls++;
      if (d.batRuns === 4) fours++;
      else if (d.batRuns === 6) sixes++;
    }
    return { runs: r, balls, fours, sixes, strikeRate: balls ? r * 100 / balls : 0 };
  }
  function bowling(i, id) {
    let r = 0, balls = 0, w = 0;
    for (let k = 0; k < i.events.length; k++) {
      const e = i.events[k];
      if (e.bowlerID !== id) continue;
      const d = e.delivery;
      const leg = isLegal(d.extra);
      r += d.batRuns + (leg ? 0 : d.extraRuns);
      if (leg) balls++;
      if (d.wicket && creditsBowler(d.wicket)) w++;
    }
    return { balls, runs: r, wickets: w, overs: overs(balls), economy: balls ? r * 6 / balls : 0 };
  }
  // Single-pass scorecard breakdown: batters, bowlers (with maidens), extras by type, fall of wickets, partnerships.
  function inningsBreakdown(i) {
    const batMap = new Map(), batOrder = [];
    const ensureBat = id => {
      if (!id) return null;
      let b = batMap.get(id);
      if (!b) { b = { id, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, dismissal: null, retirement: null }; batMap.set(id, b); batOrder.push(b); }
      return b;
    };
    const bowlMap = new Map(), bowlOrder = [];
    const ensureBowl = id => {
      if (!id) return null;
      let w = bowlMap.get(id);
      if (!w) { w = { id, balls: 0, runs: 0, wickets: 0, maidens: 0, overs: '0.0', economy: 0 }; bowlMap.set(id, w); bowlOrder.push(w); }
      return w;
    };
    const ext = { total: 0, wd: 0, nb: 0, b: 0, lb: 0 };
    const fow = [], partnerships = [];
    let totalRuns = 0, totalWkts = 0, legal = 0;
    let curOver = -1, overBowler = null, overRuns = 0, overBalls = 0;
    let part = null;

    const flushOver = () => {
      if (overBowler && overBalls === 6 && overRuns === 0) {
        const w = bowlMap.get(overBowler);
        if (w) w.maidens++;
      }
    };

    for (let k = 0; k < i.events.length; k++) {
      const e = i.events[k], d = e.delivery, leg = isLegal(d.extra);
      const sb = ensureBat(e.strikerID); ensureBat(e.nonStrikerID);
      const bw = ensureBowl(e.bowlerID);
      const t = total(d);
      totalRuns += t;

      // Batting
      if (sb) {
        sb.runs += d.batRuns;
        if (d.extra !== 'wide') sb.balls++;
        if (d.batRuns === 4) sb.fours++;
        else if (d.batRuns === 6) sb.sixes++;
      }

      // Bowling & maidens
      const oIdx = Math.floor(legal / 6);
      if (oIdx !== curOver) { flushOver(); curOver = oIdx; overBowler = e.bowlerID; overRuns = 0; overBalls = 0; }
      else if (overBowler !== e.bowlerID) overBowler = null;
      const bwRuns = d.batRuns + (leg ? 0 : d.extraRuns);
      if (bw) {
        bw.runs += bwRuns;
        if (leg) bw.balls++;
        if (d.wicket && creditsBowler(d.wicket)) bw.wickets++;
      }
      overRuns += bwRuns;
      if (leg) { overBalls++; legal++; }

      // Extras breakdown
      if (d.extra === 'wide') { ext.wd += d.extraRuns; ext.total += d.extraRuns; }
      else if (d.extra === 'noBall') {
        ext.nb += d.extraRuns; ext.total += d.extraRuns;
        if (d.noBallByes) { if (d.noBallLegByes) ext.lb += d.noBallByes; else ext.b += d.noBallByes; ext.total += d.noBallByes; }
      } else if (d.extra === 'bye') { ext.b += d.extraRuns; ext.total += d.extraRuns; }
      else if (d.extra === 'legBye') { ext.lb += d.extraRuns; ext.total += d.extraRuns; }

      // Partnerships
      const pairKey = [e.strikerID, e.nonStrikerID].sort().join('|');
      if (!part || part.key !== pairKey) {
        part = { key: pairKey, batters: [e.strikerID, e.nonStrikerID], runs: 0, balls: 0, broken: false };
        partnerships.push(part);
      }
      part.runs += t;
      if (d.extra !== 'wide') part.balls++;

      // Wickets & FoW
      if (d.wicket) {
        totalWkts++;
        const outBat = ensureBat(d.dismissedPlayerID);
        if (outBat) outBat.dismissal = { wicket: d.wicket, bowlerID: e.bowlerID, fielderID: d.fielding ? d.fielding.playerID : null };
        fow.push({ wicket: totalWkts, runs: totalRuns, over: overs(legal), batterID: d.dismissedPlayerID });
        part.broken = true;
        part = null;
      }
    }
    flushOver();

    for (let k = 0; k < i.retirements.length; k++) {
      const r = i.retirements[k];
      if (!r.hurt) totalWkts++;
      const rb = ensureBat(r.playerID);
      if (rb) rb.retirement = r;
    }
    ensureBat(i.strikerID); ensureBat(i.nonStrikerID);

    for (let k = 0; k < batOrder.length; k++) {
      const b = batOrder[k];
      b.strikeRate = b.balls ? b.runs * 100 / b.balls : 0;
    }
    for (let k = 0; k < bowlOrder.length; k++) {
      const w = bowlOrder[k];
      w.overs = overs(w.balls);
      w.economy = w.balls ? w.runs * 6 / w.balls : 0;
    }
    return { batters: batOrder, bowlers: bowlOrder, extras: ext, fow, partnerships, runs: totalRuns, wickets: totalWkts, legalBalls: legal };
  }

  // Match helpers
  const currentInnings = m => m.innings.length ? m.innings[m.innings.length - 1] : null;
  const roster = (m, teamID) => teamID === m.teamAID ? m.teamAPlayers : m.teamBPlayers;
  const captain = (m, teamID) => (teamID === m.teamAID ? m.teamACaptainID : m.teamBCaptainID) || null;
  const target = m => m.innings.length === 2 ? runs(m.innings[0]) + 1 : null;
  const maxWickets = m => { const c = currentInnings(m); return Math.max(1, roster(m, c ? c.battingTeamID : m.battingFirstTeamID).length - 1); };
  const ballsRemaining = m => { const c = currentInnings(m); return Math.max(0, m.oversLimit * 6 - (c ? legalBalls(c) : 0)); };
  const runsRequired = m => { const t = target(m), c = currentInnings(m); return t === null ? null : Math.max(0, t - (c ? runs(c) : 0)); };
  const requiredRate = m => { const r = runsRequired(m), b = ballsRemaining(m); return r === null || b <= 0 ? null : r * 6 / b; };
  const otherTeam = (m, id) => id === m.teamAID ? m.teamBID : m.teamAID;
  const result = (m, teamName) => summaryResult(summary(m), teamName);
  // ---------- Match summaries ----------
  // What the match list needs without the balls: the setup, and each innings as [batting team, runs, wickets, legal
  // balls]. The server keeps one beside every match and sends only these until a match is opened; the app makes its
  // own for a match it changes.
  const SUMMARY_FIELDS = ['id', 'title', 'date', 'venue', 'pitchNumber', 'oversLimit', 'teamAID', 'teamBID', 'teamAPlayers', 'teamBPlayers', 'teamACaptainID', 'teamBCaptainID', 'battingFirstTeamID', 'tossNote', 'status'];
  function summary(m) {
    const s = {};
    SUMMARY_FIELDS.forEach(k => { if (m[k] !== undefined && m[k] !== null) s[k] = m[k]; });
    s.score = m.innings.map(i => [i.battingTeamID, runs(i), wickets(i), legalBalls(i)]);
    return s;
  }
  function summaryResult(s, teamName) {
    const sc = s.score;
    if (s.status !== 'completed' || sc.length !== 2) return s.status === 'inningsBreak' ? 'Innings break' : 'Match in progress';
    const a = sc[0][1], b = sc[1][1];
    // At least 1: a run out on the ball that brings the winning run can't leave a side winning "by 0 wickets".
    if (b > a) { const left = Math.max(1, Math.max(1, roster(s, sc[1][0]).length - 1) - sc[1][2]); return teamName(sc[1][0]) + ' won by ' + left + ' wicket' + (left === 1 ? '' : 's'); }
    if (a === b) return 'Match tied';
    return teamName(sc[0][0]) + ' won by ' + (a - b) + ' run' + (a - b === 1 ? '' : 's');
  }
  const summaryWinner = s => s.status !== 'completed' || s.score.length !== 2 ? null : s.score[1][1] > s.score[0][1] ? s.score[1][0] : s.score[0][1] > s.score[1][1] ? s.score[0][0] : null;
  // A chase under way: runs still needed and legal balls left.
  const summaryNeed = s => s.status === 'live' && s.score.length === 2 ? { runs: Math.max(0, s.score[0][1] + 1 - s.score[1][1]), balls: Math.max(0, s.oversLimit * 6 - s.score[1][3]) } : null;
  function newMatch({ title, venue, oversLimit, teamA, teamB, battingFirstTeamID, tossNote = '', pitchNumber = '', groundAddress = '', mapsURL = '', teamAPlayers, teamBPlayers, teamACaptainID, teamBCaptainID }) {
    const m = { id: uuid(), shareToken: uuid() + uuid(), title, venue, pitchNumber, groundAddress, mapsURL, date: Date.now() / 1000, oversLimit,
      teamAID: teamA.id, teamBID: teamB.id, teamAPlayers: teamAPlayers || teamA.playerIDs.slice(), teamBPlayers: teamBPlayers || teamB.playerIDs.slice(),
      battingFirstTeamID, tossNote, status: 'scheduled', innings: [] };
    if (teamACaptainID) m.teamACaptainID = teamACaptainID;
    if (teamBCaptainID) m.teamBCaptainID = teamBCaptainID;
    return m;
  }
  function mapsLink(m) {
    try { const u = new URL(m.mapsURL); if (u.protocol === 'https:' && ['google.com', 'www.google.com', 'maps.google.com', 'maps.app.goo.gl', 'goo.gl', 'share.google'].includes(u.host)) return u.href; } catch (e) { /* fall through */ }
    const q = [m.venue, m.groundAddress].filter(Boolean).join(', ');
    return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : null;
  }

  // A match is often set up the day before, with the XIs picked from a poll. The toss is only known on the day, so
  // it can be set until the first innings starts. Captains are chosen when the match is created and stay fixed.
  function setToss(m, winnerID, decision, teamName) {
    if (m.status !== 'scheduled') fail('The toss can only be changed before the match starts.');
    if (![m.teamAID, m.teamBID].includes(winnerID) || !['bat', 'field'].includes(decision)) fail('Choose who won the toss and whether they bat or field.');
    m.battingFirstTeamID = decision === 'bat' ? winnerID : otherTeam(m, winnerID);
    m.tossNote = teamName(winnerID) + ' won the toss and chose to ' + decision;
  }
  // What the toss note says, or null if the toss hasn't been recorded: { winnerID, decision }.
  function toss(m, teamName) {
    const x = /^(.*) won the toss and chose to (bat|field)$/.exec(m.tossNote || '');
    if (!x) return null;
    const winnerID = [m.teamAID, m.teamBID].find(id => teamName(id) === x[1]);
    return winnerID ? { winnerID, decision: x[2] } : null;
  }
  // The playing squads can be changed after the match is created: someone drops out, turns up late, or was put on
  // the wrong side. Anyone who has already batted, bowled or fielded stays where they are, and so do the captains.
  function setSquads(m, aIDs, bIDs) {
    const distinct = x => new Set(x).size === x.length;
    if (![aIDs, bIDs].every(x => Array.isArray(x) && x.length >= 2 && x.length <= 30 && distinct(x))) fail('Each side needs between 2 and 30 different players.');
    if (aIDs.some(id => bIDs.includes(id))) fail('A player cannot play for both sides.');
    const squad = teamID => teamID === m.teamAID ? aIDs : bIDs;
    m.innings.forEach(i => {
      const batters = battersSoFar(i), fielders = new Set();
      i.events.forEach(e => { fielders.add(e.bowlerID); if (e.delivery.fielding) fielders.add(e.delivery.fielding.playerID); });
      i.keeperChanges.forEach(k => fielders.add(k.playerID)); (i.bowlerChanges || []).forEach(c => { fielders.add(c.playerID); fielders.add(c.replacedID); });
      if (i.bowlerID) fielders.add(i.bowlerID);
      if (batters.some(id => !squad(i.battingTeamID).includes(id)) || [...fielders].some(id => !squad(i.bowlingTeamID).includes(id)))
        fail('A player who has already batted, bowled or fielded in this match has to stay in their side.');
    });
    if ((m.teamACaptainID && !aIDs.includes(m.teamACaptainID)) || (m.teamBCaptainID && !bIDs.includes(m.teamBCaptainID))) fail('A captain has to stay in their side.');
    m.teamAPlayers = aIDs.slice(); m.teamBPlayers = bIDs.slice();
    const i = currentInnings(m);
    if (m.status === 'live' && i && wickets(i) >= maxWickets(m)) fail('That would leave the batting side all out. Keep a batter to come in, or end the innings first.');
    // A small squad shares the overs by its size, so changing the size can change the limit under overs already bowled.
    m.innings.forEach(x => { const limit = overLimitText(m, x); if (limit) fail('With that many players the bowling limit changes, and someone has already bowled more than it would allow. ' + limit); });
  }
  // Mutations. Each throws ScoringError and leaves the match unchanged on failure (callers pass a clone).
  function beginInnings(m, striker, nonStriker, bowler) {
    if (m.status !== 'scheduled' && m.status !== 'inningsBreak') fail('This match is already underway.');
    const bat = m.innings.length === 0 ? m.battingFirstTeamID : otherTeam(m, m.battingFirstTeamID), bowl = otherTeam(m, bat);
    if (!striker || striker === nonStriker || !roster(m, bat).includes(striker) || !roster(m, bat).includes(nonStriker) || !roster(m, bowl).includes(bowler))
      fail('Choose two different batters and a bowler from the opposing team.');
    m.innings.push({ battingTeamID: bat, bowlingTeamID: bowl, strikerID: striker, nonStrikerID: nonStriker, bowlerID: bowler, events: [], retirements: [], keeperChanges: [] });
    m.status = 'live';
  }
  function live(m) { const i = currentInnings(m); if (m.status !== 'live' || !i) fail('Start the innings first.'); return i; }
  function selectBatter(m, playerID, atStrikerEnd) {
    const i = live(m);
    if (!roster(m, i.battingTeamID).includes(playerID) || dismissedIDs(i).has(playerID) || playerID === i.strikerID || playerID === i.nonStrikerID || (atStrikerEnd ? i.strikerID : i.nonStrikerID))
      fail('Choose an available batter for the empty end.');
    i.retirements.forEach(r => { if (r.playerID === playerID && r.hurt) r.returned = true; });
    if (atStrikerEnd) i.strikerID = playerID; else i.nonStrikerID = playerID;
  }
  function overBowlers(i) {
    const out = []; let legal = 0;
    i.events.forEach(e => { const o = Math.floor(legal / 6); if (out[o] === undefined) out[o] = e.bowlerID; if (isLegal(e.delivery.extra)) legal++; });
    return out;
  }
  function isBowlingChange(i, playerID) {
    const o = Math.floor(legalBalls(i) / 6);
    return o >= 2 && overBowlers(i)[o - 2] !== playerID;
  }
  // Bowling limit (cricket's standard rule): a fifth of the overs each. When the overs don't divide by 5, the
  // remainder goes one extra over to that many bowlers: 20 overs → 4 each; 22 overs → two bowlers may bowl 5, the rest 4.
  // Every over a bowler bowls in counts, including part of one finished for an injured bowler.
  // A small squad can't meet that (five-a-side, 5 overs: four bowlers at 1 over each is only 4 overs), so when the
  // fielding side's bowlers (everyone but a keeper, at least 2) couldn't bowl all the overs at a fifth each, the overs
  // are shared evenly among them instead: 5 overs, 4 bowlers → 1 each and one bowler may bowl 2.
  function bowlerOvers(i) { const out = {}; let legal = 0, seen = {}; i.events.forEach(e => { const o = Math.floor(legal / 6), k = o + ':' + e.bowlerID; if (!seen[k]) { seen[k] = 1; out[e.bowlerID] = (out[e.bowlerID] || 0) + 1; } if (isLegal(e.delivery.extra)) legal++; }); return out; }
  // Do the balls still fall into overs correctly? Returns what is wrong, or null: a bowler changing mid-over without
  // a recorded injury replacement, or the same bowler finishing one over and starting the next.
  function overProblem(i) {
    let legal = 0, problem = null; const changes = i.bowlerChanges || [];
    i.events.forEach((e, k) => {
      const prev = i.events[k - 1];
      if (prev && !problem) {
        if (prev.bowlerID !== e.bowlerID && legal % 6 !== 0 && !changes.some(c => c.afterBallCount === k && c.playerID === e.bowlerID)) problem = 'midOver';
        else if (prev.bowlerID === e.bowlerID && legal % 6 === 0 && isLegal(prev.delivery.extra)) problem = 'consecutive';
      }
      if (isLegal(e.delivery.extra)) legal++;
    });
    // The bowler picked for an over not yet started counts too.
    const last = i.events[i.events.length - 1];
    if (!problem && last && i.bowlerID === last.bowlerID && legal % 6 === 0 && isLegal(last.delivery.extra)) problem = 'consecutive';
    return problem;
  }
  // Under 5 overs a fifth is less than one over, so it is simply one over each (for as many bowlers as it takes:
  // an injury replacement can then always finish an over).
  // An over finished for an injured bowler counts for two bowlers, so a small squad needs one more over's worth for
  // each replacement: when overs are shared, each one lets one more bowler go an over past their share.
  function limitFor(overs, fielders, replacements) {
    const short = overs < 5, base = short ? 1 : Math.floor(overs / 5), extra = short ? 0 : overs % 5, bowlers = Math.max(2, fielders - 1), n = replacements || 0;
    if (bowlers * base + Math.min(extra, bowlers) >= overs + n) return { base, extra };
    // Never below the standard share, and only the number of extra overs grows with replacements, so a bowler who
    // was within the limit stays within it.
    const share = Math.max(base, Math.floor(overs / bowlers));
    return { base: share, extra: Math.max(0, overs + n - bowlers * share) };
  }
  function bowlingLimit(m, i) {
    const inn = i || currentInnings(m), side = inn ? inn.bowlingTeamID : otherTeam(m, m.battingFirstTeamID);
    return limitFor(m.oversLimit, roster(m, side).length, inn ? (inn.bowlerChanges || []).length : 0);
  }
  function overLimitText(m, i) {
    const { base, extra } = bowlingLimit(m, i), done = bowlerOvers(i);
    // A bowler picked for the over (or standing in for an injured bowler) who hasn't bowled a ball of it yet is about to use one of their overs.
    if (i.bowlerID && legalBalls(i) < m.oversLimit * 6 && !i.events.slice(overStart(i)).some(e => e.bowlerID === i.bowlerID)) done[i.bowlerID] = (done[i.bowlerID] || 0) + 1;
    const counts = Object.values(done);
    return counts.every(n => n <= base + 1) && counts.filter(n => n > base).length <= extra ? null : limitText(base, extra) + '.';
  }
  // Why a bowler can't take another over, or null if they can.
  function bowlingLimitReason(m, i, playerID) {
    const { base, extra } = bowlingLimit(m, i), done = bowlerOvers(i), n = done[playerID] || 0;
    if (n < base) return null;
    if (n === base && extra > 0 && Object.entries(done).filter(([id, x]) => id !== playerID && x > base).length < extra) return null;
    if (n > base || extra === 0) return limitText(base, extra) + ' (' + (n === base ? 'already bowled ' + n : n + ' bowled') + ').';
    return 'Only ' + extra + ' bowler' + (extra === 1 ? '' : 's') + ' may bowl ' + plural(base + 1) + ', and that’s used up.';
  }
  const plural = n => n + ' over' + (n === 1 ? '' : 's');
  // "Maximum 4 overs per bowler (2 bowlers may bowl 5)"
  function limitText(base, extra) {
    return 'Maximum ' + plural(base) + ' per bowler' + (extra ? ' (' + extra + ' bowler' + (extra === 1 ? '' : 's') + ' may bowl ' + (base + 1) + ')' : '');
  }
  function bowlingLimitText(m, i) { const { base, extra } = bowlingLimit(m, i); return limitText(base, extra); }
  function selectBowler(m, playerID, tactical) {
    const i = live(m);
    if (!roster(m, i.bowlingTeamID).includes(playerID) || lastOverBowlerID(i) === playerID || keeperID(i) === playerID) fail('Choose a different bowler for the next over.');
    if (legalBalls(i) % 6 !== 0) fail('Change bowlers at the end of an over.');
    const last = i.events[i.events.length - 1];
    if (last && !isLegal(last.delivery.extra)) fail('The current bowler has already started this over.');
    const limit = bowlingLimitReason(m, i, playerID); if (limit) fail(limit);
    // A bowling change is automatic: from the 3rd over on, any bowler who did not bowl the over two back (same end) starts a new spell.
    if (tactical === undefined ? isBowlingChange(i, playerID) : tactical) i.tacticalBowlingStarts = (i.tacticalBowlingStarts || []).concat([i.events.length]);
    i.bowlerID = playerID;
  }
  // Where the over in progress began (events index). Balls from here on belong to the current over.
  function overStart(i) { let start = 0, legal = 0; i.events.forEach((e, k) => { if (isLegal(e.delivery.extra) && ++legal % 6 === 0) start = k + 1; }); return start; }
  // Bowlers change only between overs, except when a bowler is injured and can't finish one: another bowler
  // completes it (not the bowler of the previous over, nor the keeper). Recorded so undo and the validator know it was deliberate.
  function injuredBowler(m, playerID) {
    const i = live(m), start = overStart(i), injured = i.bowlerID;
    if (!injured || start === i.events.length) fail('No ball of this over has been bowled yet. Pick a different bowler for the over instead.');
    if (!roster(m, i.bowlingTeamID).includes(playerID) || playerID === injured) fail('Choose another bowler from the fielding side.');
    if (start > 0 && i.events[start - 1].bowlerID === playerID) fail('That player bowled the previous over, so they can’t finish this one.');
    if (keeperID(i) === playerID) fail('That player is keeping wicket. Change the keeper first.');
    if ((i.bowlerChanges || []).some(c => c.afterBallCount >= start && c.replacedID === playerID)) fail('That bowler went off injured in this over. To put them back, undo the replacement instead.');
    if (!i.events.slice(start).some(e => e.bowlerID === playerID)) { const limit = bowlingLimitReason(m, i, playerID); if (limit) fail(limit); }
    i.bowlerChanges = (i.bowlerChanges || []).concat([{ playerID, replacedID: injured, afterBallCount: i.events.length }]);
    i.bowlerID = playerID;
  }
  function swapStrike(m) { const i = live(m); [i.strikerID, i.nonStrikerID] = [i.nonStrikerID, i.strikerID]; }
  function validate(d, i) {
    const between = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
    if (!between(d.batRuns, 0, 6) || !between(d.extraRuns, 0, 10) || !between(d.noBallByes, 0, 6)) fail('Runs are outside the supported range.');
    if (d.extra === 'none' ? d.extraRuns !== 0 : d.extraRuns < 1) fail('Include the extra run or choose a regular delivery.');
    if (!(d.extra === 'none' || d.extra === 'noBall' || d.batRuns === 0)) fail('Wides, byes and leg byes cannot include bat runs.');
    if (!((d.extra === 'noBall' || d.noBallByes === 0) && (d.extra !== 'noBall' || d.extraRuns === 1) && (d.noBallByes === 0 || d.batRuns === 0))) fail('A no ball has one penalty run, plus bat runs or byes.');
    if (Boolean(d.wicket) !== Boolean(d.dismissedPlayerID)) fail('Choose the dismissed batter.');
    if (d.wicket) {
      const out = d.dismissedPlayerID;
      if (out !== i.strikerID && out !== i.nonStrikerID) fail('Only a batter on the field can be dismissed.');
      if (d.wicket !== 'runOut' && out !== i.strikerID) fail('Only a run out can dismiss the non-striker.');
      if ((d.extra === 'noBall' || freeHit(i)) && d.wicket !== 'runOut') fail('Only a run out is supported on a no ball or free hit.');
      if (d.extra === 'wide' && !['runOut', 'stumped', 'hitWicket'].includes(d.wicket)) fail('That dismissal is not valid on a wide.');
      if (d.wicket !== 'runOut' && (d.batRuns > 0 || d.noBallByes > 0 || (d.extra !== 'wide' && d.extraRuns > 0))) fail('Only a run out can include completed runs.');
      if (d.wicket !== 'runOut' && d.extra === 'wide' && d.extraRuns !== 1) fail('Use a single wide for this dismissal.');
    }
  }
  function score(m, input) {
    const d = delivery(input), i = currentInnings(m);
    if (m.status !== 'live' || !i) fail('This innings is not live.');
    const striker = i.strikerID, nonStriker = i.nonStrikerID, bowler = i.bowlerID;
    if (!striker || !nonStriker || !bowler) fail('Select the next batter or bowler before scoring.');
    const starts = i.tacticalBowlingStarts, start = starts && starts.length ? starts[starts.length - 1] : null;
    if (start !== null && start <= i.events.length) {
      const spell = i.events.slice(start);
      if (spell.every(e => e.bowlerID === bowler) && spell.filter(e => isLegal(e.delivery.extra)).length < 6)
        d.captainCredit = { fieldPlacement: d.captainCredit ? d.captainCredit.fieldPlacement : false, bowlingChange: true };
    }
    validate(d, i);
    const f = d.fielding;
    if (f) {
      const between = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
      if (!roster(m, i.bowlingTeamID).includes(f.playerID) || !(f.playerID !== bowler || f.kind !== 'stumping') || !between(f.runsSaved, 0, 6) || !between(f.runsCost, 0, 6) || !(f.runsSaved === 0 || f.runsCost === 0))
        fail('Choose a valid fielder and 0–6 runs saved or cost.');
      if (f.kind === 'stumping' && f.playerID !== keeperID(i)) fail('Credit the current wicketkeeper for a stumping. Change the keeper first if needed.');
      if (['catchTaken', 'brilliantCatch'].includes(f.kind) && d.wicket !== 'caught') fail('A catch credit needs a caught dismissal.');
      if (f.kind === 'runOut' && d.wicket !== 'runOut') fail('A run-out credit needs a run-out dismissal.');
      if (f.kind === 'stumping' && d.wicket !== 'stumped') fail('A stumping credit needs a stumped dismissal.');
      if (f.kind === 'droppedCatch' && d.wicket) fail('Record a dropped catch on a delivery without a wicket.');
      if (['droppedCatch', 'misfield'].includes(f.kind) && f.runsSaved > 0) fail('Use runs cost for a drop or misfield.');
      if (!['droppedCatch', 'misfield'].includes(f.kind) && f.runsCost > 0) fail('Use runs saved for successful fielding.');
    }
    if (d.captainCredit && d.captainCredit.fieldPlacement && !f) fail('Record the fielding action that supports this field-placement credit.');
    if (d.captainCredit && d.captainCredit.bowlingChange) {
      let spellBalls = 0;
      for (let n = i.events.length - 1; n >= 0 && i.events[n].bowlerID === bowler; n--) if (isLegal(i.events[n].delivery.extra)) spellBalls++;
      if (spellBalls >= 6) fail('Bowling-change credit applies only during the first over of a spell.');
    }
    i.events.push({ id: uuid(), strikerID: striker, nonStrikerID: nonStriker, bowlerID: bowler, delivery: d, timestamp: Date.now() / 1000 });
    if (completedRuns(d) % 2 === 1) { i.strikerID = nonStriker; i.nonStrikerID = striker; }
    if (d.dismissedPlayerID) {
      if (i.strikerID === d.dismissedPlayerID) i.strikerID = null;
      if (i.nonStrikerID === d.dismissedPlayerID) i.nonStrikerID = null;
    }
    if (isLegal(d.extra) && legalBalls(i) % 6 === 0) { [i.strikerID, i.nonStrikerID] = [i.nonStrikerID, i.strikerID]; i.bowlerID = null; }
    const t = target(m);
    if (wickets(i) >= maxWickets(m) || legalBalls(i) >= m.oversLimit * 6 || (t !== null && runs(i) >= t)) m.status = m.innings.length === 1 ? 'inningsBreak' : 'completed';
  }
  function changeKeeper(m, playerID) {
    const i = currentInnings(m);
    if (m.status !== 'live' || !i || !roster(m, i.bowlingTeamID).includes(playerID) || playerID === i.bowlerID) fail('Choose a keeper from the fielding team, different from the current bowler.');
    i.keeperChanges.push({ playerID, afterBallCount: i.events.length });
  }
  function retire(m, playerID, hurt) {
    const i = currentInnings(m);
    if (m.status !== 'live' || !i || !playerID || (playerID !== i.strikerID && playerID !== i.nonStrikerID)) fail('Choose a batter currently at the crease.');
    const r = { id: uuid(), playerID, hurt: Boolean(hurt), afterBallCount: i.events.length, returned: false };
    if (i.strikerID) r.previousStrikerID = i.strikerID;
    if (i.nonStrikerID) r.previousNonStrikerID = i.nonStrikerID;
    if (i.bowlerID) r.previousBowlerID = i.bowlerID;
    i.retirements.push(r);
    if (i.strikerID === playerID) i.strikerID = null; else i.nonStrikerID = null;
    if (wickets(i) >= maxWickets(m)) m.status = m.innings.length === 1 ? 'inningsBreak' : 'completed';
  }
  // ---------- Awards ----------
  function winnerID(m) {
    if (m.status !== 'completed' || m.innings.length !== 2) return null;
    const a = runs(m.innings[0]), b = runs(m.innings[1]);
    return b > a ? m.innings[1].battingTeamID : a > b ? m.innings[0].battingTeamID : null;
  }
  // Short line like "25(16) 3×4s 1×6s · 1-0-2-1 · 1 ct".
  function statLine(m, id) {
    const parts = [];
    m.innings.forEach(i => {
      const faced = i.events.some(e => e.strikerID === id) || i.strikerID === id || i.nonStrikerID === id || i.events.some(e => e.nonStrikerID === id);
      if (faced) {
        const b = batting(i, id), out = dismissedIDs(i).has(id);
        parts.push(b.runs + (out ? '' : '*') + '(' + b.balls + ')' + (b.fours ? ' ' + b.fours + '×4s' : '') + (b.sixes ? ' ' + b.sixes + '×6s' : ''));
      }
      if (i.events.some(e => e.bowlerID === id)) {
        // Maiden: a complete over by this bowler conceding nothing off the bat, wides or no balls (byes don't count against them).
        const w = bowling(i, id), perOver = {}; let maidens = 0, legal = 0;
        i.events.forEach(e => { const o = Math.floor(legal / 6); const x = perOver[o] = perOver[o] || { b: e.bowlerID, r: 0, n: 0 }; if (x.b !== e.bowlerID) x.b = null; x.r += e.delivery.batRuns + (isLegal(e.delivery.extra) ? 0 : e.delivery.extraRuns); if (isLegal(e.delivery.extra)) { x.n++; legal++; } });
        Object.values(perOver).forEach(x => { if (x.b === id && x.n === 6 && x.r === 0) maidens++; });
        parts.push(w.overs.replace(/\.0$/, '') + '-' + maidens + '-' + w.runs + '-' + w.wickets);
      }
      const f = { catchTaken: 0, runOut: 0, stumping: 0 }; let saved = 0, stops = 0, drops = 0;
      i.events.forEach(e => { const x = e.delivery.fielding; if (x && x.playerID === id) { if (x.kind === 'brilliantCatch') f.catchTaken++; else if (f[x.kind] !== undefined) f[x.kind]++; if (x.kind === 'stop' || x.kind === 'brilliantStop') { stops++; saved += x.runsSaved; } if (x.kind === 'droppedCatch') drops++; } });
      // Stops show as runs saved ("3 saved"), or as a count when the scorer didn't put a number on them.
      const fp = [f.catchTaken && f.catchTaken + ' ct', f.runOut && f.runOut + ' ro', f.stumping && f.stumping + ' st', saved ? saved + ' saved' : stops && stops + ' stop' + (stops === 1 ? '' : 's'), drops && drops + ' dropped'].filter(Boolean);
      if (fp.length) parts.push(fp.join(' '));
    });
    return parts.join(' · ');
  }
  const AWARD_TITLES = { mom: 'Man of the Match', batter: 'Batter of the Match', bowler: 'Bowler of the Match', fighter: 'Fighter of the Match', striker: 'Striker of the Match', top: 'Top performer' };
  // impacts: [{id, total, batting, bowling, fielding, captaincy, ...}] sorted by total (from the analytics model).
  function awards(m, impacts) {
    if (!impacts || !impacts.length) return [];
    const win = winnerID(m), lose = win ? otherTeam(m, win) : null, side = id => roster(m, m.teamAID).includes(id) ? m.teamAID : m.teamBID;
    const best = (list, score) => list.slice().sort((a, b) => score(b) - score(a) || b.total - a.total || (a.id < b.id ? -1 : 1))[0] || null;
    const faced = id => m.innings.reduce((n, i) => n + batting(i, id).balls, 0), bowled = id => m.innings.some(i => i.events.some(e => e.bowlerID === id));
    const out = [], add = (key, x, why) => { if (x) out.push({ key, title: AWARD_TITLES[key], id: x.id, why, stats: statLine(m, x.id) }); };
    // Only players who did something can win: impact is measured against expectation, so on a beaten side everyone
    // involved can be below zero, and a player who neither batted, bowled nor fielded must not win on a 0.
    const involved = x => faced(x.id) > 0 || bowled(x.id) || x.fieldingChances > 0 || m.innings.some(i => i.retirements.some(r => r.playerID === x.id));
    // Man of the Match and Fighter go by match score (impact plus what award voters weigh; see Analytics.gs), when present.
    const award = x => x.matchScore === undefined ? x.total : x.matchScore;
    add('mom', best((win ? impacts.filter(x => side(x.id) === win) : impacts).filter(involved), award));
    add('batter', best(impacts.filter(x => faced(x.id) > 0), x => x.batting));
    add('bowler', best(impacts.filter(x => bowled(x.id)), x => x.bowling));
    if (lose) add('fighter', best(impacts.filter(x => side(x.id) === lose && involved(x)), award), 'Best on the losing side');
    const sr = id => { let r = 0, b = 0; m.innings.forEach(i => { const x = batting(i, id); r += x.runs; b += x.balls; }); return { r, b, sr: b ? r * 100 / b : 0 }; };
    const strikers = impacts.filter(x => sr(x.id).b >= 5).sort((a, b) => sr(b.id).sr - sr(a.id).sr || sr(b.id).r - sr(a.id).r);
    if (strikers.length) add('striker', strikers[0], 'Strike rate ' + Math.round(sr(strikers[0].id).sr) + ' (min 5 balls)');
    const taken = new Set(out.map(a => a.id));
    // Up to four more, by what they did with bat, ball and in the field: captaincy credit doesn't count here, and a
    // negative is not a top performance.
    const played = x => x.total - (x.captaincy || 0);
    impacts.filter(x => !taken.has(x.id) && played(x) > 0 && (faced(x.id) || bowled(x.id) || x.fielding)).sort((a, b) => played(b) - played(a) || (a.id < b.id ? -1 : 1)).slice(0, 4).forEach(x => add('top', x));
    return out;
  }
  // Career numbers for one player across matches (any status; callers pick which matches count). careerAdd adds one
  // match to a running count (the server keeps one per player, so a finished match is added on its own) and
  // careerTotals adds the averages and rates.
  const careerCount = () => ({ matches: 0, won: 0, lost: 0, innings: 0, notOuts: 0, runs: 0, balls: 0, fours: 0, sixes: 0, high: null, thirties: 0, fifties: 0, ducks: 0,
    legalBalls: 0, conceded: 0, wickets: 0, maidens: 0, best: null, catches: 0, runOuts: 0, stumpings: 0 });
  function careerStats(matches, id) { const c = careerCount(); matches.forEach(m => careerAdd(c, m, id)); return careerTotals(c); }
  function careerAdd(c, m, id) {
    if (!m.teamAPlayers.includes(id) && !m.teamBPlayers.includes(id)) return c;
    c.matches++;
    const w = winnerID(m), mine = m.teamAPlayers.includes(id) ? m.teamAID : m.teamBID;
    if (w) { if (w === mine) c.won++; else c.lost++; }
    m.innings.forEach(i => {
      const batted = i.events.some(e => e.strikerID === id || e.nonStrikerID === id) || i.strikerID === id || i.nonStrikerID === id;
      if (batted) {
        const b = batting(i, id), out = dismissedIDs(i).has(id);
        c.innings++; if (!out) c.notOuts++; c.runs += b.runs; c.balls += b.balls; c.fours += b.fours; c.sixes += b.sixes;
        if (!c.high || b.runs > c.high.runs || (b.runs === c.high.runs && !out && c.high.out)) c.high = { runs: b.runs, out };
        if (b.runs >= 50) c.fifties++; else if (b.runs >= 30) c.thirties++;
        if (out && b.runs === 0) c.ducks++;
      }
      if (i.events.some(e => e.bowlerID === id)) {
        const x = bowling(i, id), perOver = {}; let legal = 0;
        i.events.forEach(e => { const o = Math.floor(legal / 6), y = perOver[o] = perOver[o] || { b: e.bowlerID, r: 0, n: 0 }; if (y.b !== e.bowlerID) y.b = null; y.r += e.delivery.batRuns + (isLegal(e.delivery.extra) ? 0 : e.delivery.extraRuns); if (isLegal(e.delivery.extra)) { y.n++; legal++; } });
        c.maidens += Object.values(perOver).filter(y => y.b === id && y.n === 6 && y.r === 0).length;
        c.legalBalls += x.balls; c.conceded += x.runs; c.wickets += x.wickets;
        if (!c.best || x.wickets > c.best.w || (x.wickets === c.best.w && x.runs < c.best.r)) c.best = { w: x.wickets, r: x.runs };
      }
      i.events.forEach(e => { const f = e.delivery.fielding; if (!f || f.playerID !== id) return; if (f.kind === 'catchTaken' || f.kind === 'brilliantCatch') c.catches++; if (f.kind === 'runOut') c.runOuts++; if (f.kind === 'stumping') c.stumpings++; });
    });
    return c;
  }
  function careerTotals(count) {
    const c = Object.assign({}, count), outs = c.innings - c.notOuts;
    return Object.assign(c, { average: outs ? c.runs / outs : null, strikeRate: c.balls ? c.runs * 100 / c.balls : null, overs: overs(c.legalBalls),
      economy: c.legalBalls ? c.conceded * 6 / c.legalBalls : null, bowlingAverage: c.wickets ? c.conceded / c.wickets : null,
      highScore: c.high ? c.high.runs + (c.high.out ? '' : '*') : '–', bestBowling: c.best ? c.best.w + '/' + c.best.r : '–' });
  }
  // ---------- Mistake fixes: whole-innings player swaps ----------
  // Batters who have appeared in this innings (in order), and the bowler of each over.
  function battersSoFar(i) {
    const out = [], add = id => { if (id && !out.includes(id)) out.push(id); };
    i.events.forEach(e => { add(e.strikerID); add(e.nonStrikerID); }); i.retirements.forEach(r => add(r.playerID)); add(i.strikerID); add(i.nonStrikerID);
    return out;
  }
  function overList(i) {
    const out = []; let legal = 0;
    i.events.forEach((e, k) => { const o = Math.floor(legal / 6); if (!out[o]) out[o] = { over: o, bowlerID: e.bowlerID, first: k, balls: 0 }; out[o].balls++; if (isLegal(e.delivery.extra)) legal++; });
    const o = Math.floor(legal / 6);
    if (i.bowlerID && !out[o]) out[o] = { over: o, bowlerID: i.bowlerID, first: i.events.length, balls: 0 };
    return out.filter(Boolean);
  }
  function replaceBatter(m, oldID, newID, n) {
    const i = n === undefined ? currentInnings(m) : m.innings[n];
    if (!i) fail('There is no innings to fix.');
    if (!battersSoFar(i).includes(oldID)) fail('That player has not batted in this innings.');
    if (!roster(m, i.battingTeamID).includes(newID)) fail('Choose a player from the batting side.');
    if (battersSoFar(i).includes(newID)) fail(newID === oldID ? 'Choose a different player.' : 'That player has already batted in this innings. Replace them first, or pick someone else.');
    const sw = id => id === oldID ? newID : id;
    i.events.forEach(e => { e.strikerID = sw(e.strikerID); e.nonStrikerID = sw(e.nonStrikerID); if (e.delivery.dismissedPlayerID) e.delivery.dismissedPlayerID = sw(e.delivery.dismissedPlayerID); });
    i.retirements.forEach(r => { r.playerID = sw(r.playerID); if (r.previousStrikerID) r.previousStrikerID = sw(r.previousStrikerID); if (r.previousNonStrikerID) r.previousNonStrikerID = sw(r.previousNonStrikerID); });
    if (i.strikerID) i.strikerID = sw(i.strikerID); if (i.nonStrikerID) i.nonStrikerID = sw(i.nonStrikerID);
  }
  function keeperAt(i, k) { let id = null; i.keeperChanges.forEach(c => { if (c.afterBallCount <= k) id = c.playerID; }); return id; }
  // Bowling-change credit is automatic: recompute who started a new spell from the 3rd over on.
  function recomputeSpells(i) {
    const overs = overList(i), starts = [];
    overs.forEach(x => {
      const change = x.over >= 2 && overs[x.over - 2] && overs[x.over - 2].bowlerID !== x.bowlerID;
      if (change) starts.push(x.first);
      i.events.slice(x.first, x.first + x.balls).forEach(e => {
        const placement = Boolean(e.delivery.captainCredit && e.delivery.captainCredit.fieldPlacement);
        if (change || placement) e.delivery.captainCredit = { fieldPlacement: placement, bowlingChange: change }; else delete e.delivery.captainCredit;
      });
    });
    if (starts.length) i.tacticalBowlingStarts = starts; else delete i.tacticalBowlingStarts;
  }
  // Everyone who has batted, bowled, fielded or kept wicket in the match so far.
  function participants(m) {
    const out = new Set();
    m.innings.forEach(i => {
      battersSoFar(i).forEach(id => out.add(id));
      i.events.forEach(e => { out.add(e.bowlerID); if (e.delivery.fielding) out.add(e.delivery.fielding.playerID); });
      i.keeperChanges.forEach(k => out.add(k.playerID)); (i.bowlerChanges || []).forEach(c => { out.add(c.playerID); out.add(c.replacedID); });
      if (i.bowlerID) out.add(i.bowlerID);
    });
    return out;
  }
  // The scorer credited the wrong person: move everything recorded for one player in this match (batting, bowling,
  // fielding, keeping) to another player in the same side's squad. Works at any time, including after the match.
  // Refused when the two records can't be one player's: both batted in the same innings, or the bowling would break
  // the rules (two overs in a row, over the limit, bowling while keeping). Callers pass a clone.
  function transferRecord(m, fromID, toID) {
    const side = m.teamAPlayers.includes(fromID) ? m.teamAID : m.teamBPlayers.includes(fromID) ? m.teamBID : null;
    if (!side) fail('That player is not in this match.');
    if (fromID === toID || !roster(m, side).includes(toID)) fail('Choose a different player from the same side’s squad.');
    if (!participants(m).has(fromID)) fail('Nothing has been recorded for that player in this match.');
    const sw = id => id === fromID ? toID : id;
    m.innings.forEach((i, n) => {
      const label = n === 0 ? 'the first innings' : 'the second innings';
      if (i.battingTeamID === side) {
        if (!battersSoFar(i).includes(fromID)) return;
        if (battersSoFar(i).includes(toID)) fail('Both players batted in ' + label + ', so their batting can’t be combined.');
        replaceBatter(m, fromID, toID, n); return;
      }
      i.events.forEach(e => { e.bowlerID = sw(e.bowlerID); if (e.delivery.fielding) e.delivery.fielding.playerID = sw(e.delivery.fielding.playerID); });
      i.keeperChanges.forEach(k => { k.playerID = sw(k.playerID); });
      (i.bowlerChanges || []).forEach(c => { c.playerID = sw(c.playerID); c.replacedID = sw(c.replacedID); });
      i.retirements.forEach(r => { if (r.previousBowlerID) r.previousBowlerID = sw(r.previousBowlerID); });
      if (i.bowlerID) i.bowlerID = sw(i.bowlerID);
      if ((i.bowlerChanges || []).some(c => c.playerID === c.replacedID)) fail('One of them replaced the other mid-over in ' + label + ', so their bowling can’t be combined.');
      if (i.events.some((e, k) => keeperAt(i, k) === e.bowlerID) || (i.bowlerID && i.bowlerID === keeperID(i))) fail('That would have one player bowling and keeping wicket at the same time in ' + label + '.');
      if (i.events.some(e => e.delivery.fielding && e.delivery.fielding.kind === 'stumping' && e.delivery.fielding.playerID === e.bowlerID)) fail('That would credit a bowler with a stumping off their own bowling in ' + label + '.');
      const problem = overProblem(i);
      if (problem) fail(problem === 'consecutive' ? 'That would have one player bowling two overs in a row in ' + label + '.' : 'That would leave a bowler changing in the middle of an over in ' + label + '.');
      const limit = overLimitText(m, i); if (limit) fail('That would put a bowler over the limit in ' + label + '. ' + limit);
      recomputeSpells(i);
    });
  }
  function replaceOverBowler(m, over, newID, n) {
    const i = n === undefined ? currentInnings(m) : m.innings[n];
    if (!i) fail('There is no innings to fix.');
    const list = overList(i), o = list.find(x => x.over === over);
    if (!o) fail('That over has not been bowled.');
    if (!roster(m, i.bowlingTeamID).includes(newID)) fail('Choose a player from the bowling side.');
    if (newID === o.bowlerID) fail('Choose a different bowler.');
    const near = list.filter(x => Math.abs(x.over - over) === 1).map(x => x.bowlerID);
    if (near.includes(newID)) fail('A bowler cannot bowl two overs in a row. ' + 'They bowled the over before or after this one.');
    const last = o.first + o.balls, current = last === i.events.length && list[list.length - 1].over === over;
    if (keeperAt(i, o.first) === newID || i.keeperChanges.some(c => c.playerID === newID && c.afterBallCount > o.first && (c.afterBallCount < last || (current && c.afterBallCount === last))))
      fail('That player was keeping wicket during this over. Change the keeper first.');
    const oldID = o.bowlerID, ids = new Set(i.events.filter((e, k) => k >= o.first && k < o.first + o.balls).map(e => e.id));
    if (i.events.some(e => ids.has(e.id) && e.bowlerID === newID)) fail('That player already bowled part of this over.');
    (i.bowlerChanges || []).forEach(c => { if (c.afterBallCount > o.first && c.afterBallCount <= o.first + o.balls) { if (c.playerID === oldID) c.playerID = newID; if (c.replacedID === oldID) c.replacedID = newID; } });
    // A replacement that now replaces themselves (they stood in for the player being swapped out) is no change at all.
    if (i.bowlerChanges) { i.bowlerChanges = i.bowlerChanges.filter(c => c.playerID !== c.replacedID); if (!i.bowlerChanges.length) delete i.bowlerChanges; }
    // A retirement during this over remembers who was bowling, so that undoing it puts the right bowler back.
    i.retirements.forEach(r => { if (r.previousBowlerID === oldID && r.afterBallCount >= o.first && r.afterBallCount <= o.first + o.balls) r.previousBowlerID = newID; });
    i.events.forEach(e => {
      if (!ids.has(e.id) || e.bowlerID !== oldID) return;
      e.bowlerID = newID;
      const f = e.delivery.fielding;
      if (f && f.playerID === oldID) f.playerID = newID; // caught & bowled follows the bowler
      if (f && f.kind === 'stumping' && f.playerID === newID) fail('That player is credited with a stumping in this over.');
    });
    if (o.first + o.balls === i.events.length && i.bowlerID === oldID && list[list.length - 1].over === over) i.bowlerID = newID;
    recomputeSpells(i);
    // Neighbouring overs can be shared (an injury replacement), so check who actually finished and started them.
    const problem = overProblem(i);
    if (problem === 'consecutive') fail('A bowler cannot bowl two overs in a row. They bowled the end of the over before, or the start of the over after.');
    if (problem) fail('That would leave a bowler changing in the middle of an over.');
    const limit = overLimitText(m, i); if (limit) fail('That would put a bowler over the limit. ' + limit);
  }
  function endInnings(m) {
    if (m.status !== 'live') fail('This innings is not live.');
    m.status = m.innings.length === 1 ? 'inningsBreak' : 'completed';
  }
  // Did the rules end this innings (all out, overs bowled, target reached), or did the scorer end it by hand?
  function endedByRule(m, i) { const t = target(m); return wickets(i) >= maxWickets(m) || legalBalls(i) >= m.oversLimit * 6 || (t !== null && runs(i) >= t); }
  // What Undo takes back, newest first: an innings ended by hand, a mid-over bowler change, a retirement, a ball, or
  // (with nothing recorded yet) the start of the innings. One undo never reaches past the thing it names.
  function undoTarget(m) {
    const i = currentInnings(m);
    if (!i) return null;
    if (m.status !== 'live' && !endedByRule(m, i)) return { kind: 'end' };
    const bc = (i.bowlerChanges || [])[(i.bowlerChanges || []).length - 1], r = i.retirements[i.retirements.length - 1], last = i.events[i.events.length - 1];
    const bcNow = Boolean(bc && bc.afterBallCount === i.events.length), rNow = Boolean(r && r.afterBallCount === i.events.length);
    // Both since the last ball: the retirement recorded who was bowling, so it came second if that was the replacement.
    if (rNow && (!bcNow || r.previousBowlerID === bc.playerID)) return { kind: 'retirement', retirement: r };
    if (bcNow) return { kind: 'bowlerChange', change: bc };
    if (last) return { kind: 'ball', event: last };
    return { kind: 'start' };
  }
  function canUndo(m) { return Boolean(undoTarget(m)); }
  function undo(m) {
    const t = undoTarget(m), i = currentInnings(m);
    if (!t) fail('There are no scoring actions to undo.');
    if (t.kind === 'end') { m.status = 'live'; return; }
    if (t.kind === 'start') { m.innings.pop(); m.status = m.innings.length ? 'inningsBreak' : 'scheduled'; return; }
    if (t.kind === 'bowlerChange') {
      i.bowlerChanges.pop(); if (!i.bowlerChanges.length) delete i.bowlerChanges;
      // If the replaced bowler was then given the gloves, that goes too: they are bowling again.
      while (i.keeperChanges.length && i.keeperChanges[i.keeperChanges.length - 1].afterBallCount === i.events.length && i.keeperChanges[i.keeperChanges.length - 1].playerID === t.change.replacedID) i.keeperChanges.pop();
      i.bowlerID = t.change.replacedID; m.status = 'live'; return;
    }
    if (t.kind === 'retirement') {
      const r = i.retirements.pop();
      i.strikerID = r.previousStrikerID || null; i.nonStrikerID = r.previousNonStrikerID || null; i.bowlerID = r.previousBowlerID || null;
      m.status = 'live'; return;
    }
    const last = i.events.pop();
    if (i.tacticalBowlingStarts) i.tacticalBowlingStarts = i.tacticalBowlingStarts.filter(n => n <= i.events.length);
    i.keeperChanges = i.keeperChanges.filter(k => k.afterBallCount <= i.events.length);
    if (i.bowlerChanges) { i.bowlerChanges = i.bowlerChanges.filter(c => c.afterBallCount <= i.events.length); if (!i.bowlerChanges.length) delete i.bowlerChanges; }
    i.strikerID = last.strikerID; i.nonStrikerID = last.nonStrikerID; i.bowlerID = last.bowlerID;
    m.status = 'live';
  }

  // ---------- Correct an earlier ball and replay everything after it ----------
  // Who faced each later ball is recomputed (a 1 corrected to a 2 keeps the strike), as are free hits and over ends.
  // What the scorer actually did between balls is preserved: new batters, bowlers, keeper changes, retirements and
  // manual end swaps. A non-run-out dismissal anchors the strike to the batter who was out, since that was observed.
  function crease(i) { return { s: i.strikerID || null, n: i.nonStrikerID || null, b: i.bowlerID || null }; }
  function advance(c, d, legalAfter) {
    let { s, n, b } = c;
    if (completedRuns(d) % 2 === 1) [s, n] = [n, s];
    if (d.dismissedPlayerID) { if (s === d.dismissedPlayerID) s = null; if (n === d.dismissedPlayerID) n = null; }
    if (isLegal(d.extra) && legalAfter % 6 === 0) { [s, n] = [n, s]; b = null; }
    return { s, n, b };
  }
  // How the recorded crease differs from what the rules predicted: incoming batters and a manual swap.
  function creaseDelta(pred, rec) {
    const survivors = [pred.s, pred.n].filter(Boolean), stayed = survivors.find(p => p === rec.s || p === rec.n);
    return { entrants: [rec.s, rec.n].filter(p => p && !survivors.includes(p)), swapped: stayed ? (pred.s === stayed) !== (rec.s === stayed) : false, exact: survivors.length === 0 ? rec : null };
  }
  function applyDelta(c, delta) {
    if (delta.exact) return { s: delta.exact.s, n: delta.exact.n, b: c.b };
    let { s, n } = c;
    delta.entrants.forEach(p => { if (p === s || p === n) return; if (!s) s = p; else if (!n) n = p; });
    if (delta.swapped) [s, n] = [n, s];
    return { s, n, b: c.b };
  }
  function ballNumber(i, index) {
    const legal = i.events.slice(0, index).filter(e => isLegal(e.delivery.extra)).length;
    return Math.floor(legal / 6) + '.' + (legal % 6 + 1);
  }
  // Only balls since the last wicket or retirement can be fixed: the batters at the crease have not changed since,
  // so replaying later balls can only move the strike, never change who batted. The wicket ball itself can be fixed
  // (for example caught → bowled), keeping the same batter out.
  function firstFixable(i) {
    let start = 0;
    i.events.forEach((e, k) => { if (e.delivery.wicket) start = k; });
    i.retirements.forEach(r => { start = Math.max(start, r.afterBallCount); });
    return start;
  }
  function canFix(i, index) { return index >= firstFixable(i) && index < i.events.length; }
  const deepClone = v => typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
  // All-or-nothing: the replay runs on a copy, so a refused correction leaves the match exactly as it was.
  function rescore(m, eventID, input) {
    const work = deepClone(m), result = replayFrom(work, eventID, input);
    Object.keys(m).forEach(k => delete m[k]); Object.assign(m, work);
    return result;
  }
  function replayFrom(m, eventID, input) {
    const inn = currentInnings(m);
    if (!inn) fail('There is no innings to correct.');
    const index = inn.events.findIndex(e => e.id === eventID);
    if (index < 0) fail('Only balls in the current innings can be corrected.');
    if (!canFix(inn, index)) fail('A wicket or retirement came after this ball, so it can’t be fixed in place. Undo back to it instead.');
    const original = deepClone(inn), originalStatus = m.status, old = original.events[index], edited = delivery(input);
    if (Boolean(edited.wicket) !== Boolean(old.delivery.wicket) || (edited.wicket && edited.dismissedPlayerID !== old.delivery.dismissedPlayerID))
      fail('To add or remove a wicket, undo back to that ball instead.');
    const len = original.events.length;
    const legalThrough = k => original.events.slice(0, k).filter(e => isLegal(e.delivery.extra)).length;
    const retirementsAt = k => original.retirements.filter(r => r.afterBallCount === k);
    const predicted = k => {
      const e = original.events[k - 1], c = advance({ s: e.strikerID, n: e.nonStrikerID, b: e.bowlerID }, e.delivery, legalThrough(k));
      retirementsAt(k).forEach(r => { if (c.s === r.playerID) c.s = null; if (c.n === r.playerID) c.n = null; });
      return c;
    };
    inn.events = original.events.slice(0, index);
    inn.retirements = original.retirements.filter(r => r.afterBallCount <= index);
    let c = { s: old.strikerID, n: old.nonStrikerID, b: old.bowlerID }, restrike = 0;
    for (let k = index; k < len; k++) {
      const e = original.events[k], d = k === index ? edited : e.delivery;
      if (k > index) c = applyDelta(crease(inn), creaseDelta(predicted(k), { s: e.strikerID, n: e.nonStrikerID }));
      if (d.wicket && d.wicket !== 'runOut' && c.n === d.dismissedPlayerID) [c.s, c.n] = [c.n, c.s];
      inn.strikerID = c.s; inn.nonStrikerID = c.n; inn.bowlerID = e.bowlerID;
      inn.keeperChanges = original.keeperChanges.filter(x => x.afterBallCount <= k);
      if (original.bowlerChanges) inn.bowlerChanges = original.bowlerChanges.filter(x => x.afterBallCount <= k);
      if (original.tacticalBowlingStarts) inn.tacticalBowlingStarts = original.tacticalBowlingStarts.filter(x => x <= k);
      m.status = 'live';
      try { score(m, d); } catch (err) { fail('Ball ' + ballNumber(original, k) + ' no longer fits after this correction: ' + err.message); }
      const added = inn.events[inn.events.length - 1];
      added.id = e.id; added.timestamp = e.timestamp;
      if (k > index && added.strikerID !== e.strikerID) restrike++;
      if (m.status !== 'live' && k < len - 1) fail('After this correction the innings would end at ball ' + ballNumber(original, k) + '. Undo the later balls first.');
      retirementsAt(k + 1).forEach(r => {
        const copy = Object.assign({}, r);
        delete copy.previousStrikerID; delete copy.previousNonStrikerID; delete copy.previousBowlerID;
        if (inn.strikerID) copy.previousStrikerID = inn.strikerID;
        if (inn.nonStrikerID) copy.previousNonStrikerID = inn.nonStrikerID;
        if (inn.bowlerID) copy.previousBowlerID = inn.bowlerID;
        inn.retirements.push(copy);
        if (inn.strikerID === r.playerID) inn.strikerID = null; else if (inn.nonStrikerID === r.playerID) inn.nonStrikerID = null;
      });
    }
    // Carry over what happened after the last ball: the next batter, a swap, or the next over's bowler.
    const after = applyDelta(crease(inn), creaseDelta(predicted(len), { s: original.strikerID || null, n: original.nonStrikerID || null }));
    inn.strikerID = after.s; inn.nonStrikerID = after.n;
    if (legalBalls(inn) === legalBalls(original)) inn.bowlerID = original.bowlerID || null; // same over as before: whoever was set to bowl still is (the next over's bowler, or an injury replacement)
    else if ((original.bowlerChanges || []).some(x => x.afterBallCount === len)) fail('A bowler was replaced after the last ball. Undo that replacement first, then make this correction.');
    else if (original.bowlerID && !inn.bowlerID && original.bowlerID !== lastOverBowlerID(inn)) inn.bowlerID = original.bowlerID;
    else if (!original.bowlerID && legalBalls(inn) % 6 === 0 && legalBalls(inn) > 0) inn.bowlerID = null;
    inn.keeperChanges = original.keeperChanges;
    if (original.bowlerChanges) inn.bowlerChanges = original.bowlerChanges;
    if (original.tacticalBowlingStarts) inn.tacticalBowlingStarts = original.tacticalBowlingStarts; else delete inn.tacticalBowlingStarts;
    if (m.status === 'live' && originalStatus !== 'live') m.status = originalStatus;
    else if (m.status === 'live' && wickets(inn) >= maxWickets(m)) m.status = m.innings.length === 1 ? 'inningsBreak' : 'completed';
    // Turning a legal ball into a wide or no ball (or back) moves the end of its over. Once later overs have been
    // bowled, their balls would land in the wrong overs: bowlers changing mid-over, or bowling two overs in a row.
    const problem = overProblem(inn);
    if (problem === 'midOver') fail('This correction moves the end of an over, so the overs bowled after it would no longer line up with their bowlers. Undo back to this ball instead.');
    if (problem) fail('This correction moves the end of an over, so a bowler would bowl two overs in a row. Undo back to this ball instead.');
    // It can also reopen the over just finished. Its bowler carries on, so a bowling change noted for the next over
    // no longer starts there, and that bowler can't have taken the gloves in the meantime.
    if (inn.tacticalBowlingStarts && legalBalls(inn) % 6 !== 0 && inn.tacticalBowlingStarts.some(n => n >= inn.events.length)) inn.tacticalBowlingStarts = inn.tacticalBowlingStarts.filter(n => n < inn.events.length);
    if (inn.bowlerID && inn.bowlerID === keeperID(inn)) fail('This correction reopens the over, but its bowler is now keeping wicket. Change the keeper first.');
    const limit = overLimitText(m, inn); if (limit) fail('This correction moves the end of an over, which would put a bowler over the limit. ' + limit);
    return { ball: ballNumber(original, index), restrike };
  }

  const api = { ScoringError, rescore, ballNumber, canFix, firstFixable, EXTRAS, DISMISSALS, FIELDING, uuid, isLegal, delivery, total, completedRuns, label,
    runs, wickets, legalBalls, overs, extras, runRate, dismissedIDs, keeperID, freeHit, lastOverBowlerID, currentOver, batting, bowling, inningsBreakdown,
    currentInnings, roster, captain, setToss, toss, setSquads, participants, transferRecord, target, maxWickets, ballsRemaining, runsRequired, requiredRate, otherTeam, result, newMatch, mapsLink,
    bowlerOvers, bowlingLimit, bowlingLimitText, bowlingLimitReason, beginInnings, selectBatter, selectBowler, injuredBowler, overStart, swapStrike, score, changeKeeper, retire, endInnings, canUndo, undo, undoTarget, battersSoFar, overList, replaceBatter, replaceOverBowler, winnerID, statLine, awards, AWARD_TITLES, careerStats, careerCount, careerAdd, careerTotals, summary, summaryResult, summaryWinner, summaryNeed };
  if (typeof module === 'object' && module.exports) module.exports = api; else root.BCCEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

export default module.exports;
