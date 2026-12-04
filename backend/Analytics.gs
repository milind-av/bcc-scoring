/* Impact and ratings model. The web app is the reference implementation; Boundary/Core/Analytics.swift
 * (the unmaintained iPhone app) still has the earlier model. See docs/RATINGS.md. */
function freshRatings_() { return { batting: 50, bowling: 50, fielding: 50, captaincy: 50, captained: 0, matches: 0, career: 50, impactTotal: 0, form: 50, mvpAwards: 0 }; }
function expected_(own, opponent) { return 1 / (1 + Math.pow(10, (opponent - own) / 40)); }
// Evidence weight of one ball faced relative to one ball bowled. In the club's first nine matches a typical innings
// was 8 balls and a typical spell 15, so a ball faced counts 15/8 ≈ 1.8: a typical innings and a typical spell then
// move ratings the same amount (before, bowling ratings moved ~1.5× faster just because bowlers see more balls).
const BAT_EVIDENCE_ = 1.8;
const BRILLIANT_HELD_ = 0.35;   // how often a chance the scorer calls brilliant is held
// Captaining a match is evidence like facing or bowling 24 balls (a full 4-over spell): the captain makes decisions for the whole fielding innings.
const CAPTAIN_EVIDENCE_ = 24;
// Career rating = 50 + CAREER_SCALE_ × average match impact, where the average counts every match played equally and
// is shrunk toward 50 by CAREER_PRIOR_ imaginary average (zero-impact) matches: 50 + 1.5 × total ÷ (matches + 3).
// So one big game can't top the table, and moves get smaller as a player's record grows. (Recent form is `form`.)
// On the first nine matches this spreads careers about 44–68.
const CAREER_SCALE_ = 1.5, CAREER_PRIOR_ = 3;
function ratingUpdate_(own, opponent, impact, exposure, scale) {
  if (!exposure) return own;
  const actual = 1 / (1 + Math.exp(-impact / scale));
  return Math.min(100, Math.max(0, own + 14 * exposure / (exposure + 18) * (actual - expected_(own, opponent))));
}
function season_(state) {
  const ratings = Object.fromEntries(state.players.map(p => [p.id, freshRatings_()])), matches = {};
  // The club's catch rate so far: 80% to begin with, updated by catches held and dropped, capped at 85% because
  // imported matches record catches but not drops (so a held catch always counts for something).
  let held = 0, dropped = 0;
  state.matches.filter(m => m.status === 'completed').sort((a, b) => a.date - b.date || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).forEach(m => {
    const catchRate = Math.min(0.85, (held + 8 * 0.8) / (held + dropped + 8));
    const impacts = impacts_(m, ratings, catchRate), changes = [], beforeMatch = structuredClone_(ratings);
    impacts.forEach(i => { held += i.catchesHeld; dropped += i.drops; });
    impacts.forEach(i => {
      const before = Object.assign({}, ratings[i.id] || freshRatings_()), after = Object.assign({}, before, { matches: before.matches + 1 });
      after.batting = ratingUpdate_(before.batting, i.ballsFaced ? i.battingOpponent / i.ballsFaced : 50, i.batting, i.ballsFaced * BAT_EVIDENCE_, 8);
      after.bowling = ratingUpdate_(before.bowling, i.ballsBowled ? i.bowlingOpponent / i.ballsBowled : 50, i.bowling, i.ballsBowled, 8);
      after.fielding = ratingUpdate_(before.fielding, i.fieldingChances ? i.fieldingOpponent / i.fieldingChances : 50, i.fieldingVsExpected, i.fieldingChances * 6, 7);
      // Captaincy rating: only for the match's two captains, judged against the opponent: the opposing captain's
      // captaincy rating and his side's strength (the average career rating of their XI), half each.
      const captainSide = i.id === m.teamACaptainID ? 'A' : i.id === m.teamBCaptainID ? 'B' : null;
      if (captainSide) {
        const rival = captainSide === 'A' ? m.teamBCaptainID : m.teamACaptainID, rivalXI = captainSide === 'A' ? m.teamBPlayers : m.teamAPlayers;
        const rivalCaptain = rival ? ((beforeMatch[rival] || {}).captaincy ?? 50) : null;
        const rivalSide = rivalXI.length ? rivalXI.reduce((n, id) => n + (beforeMatch[id] || freshRatings_()).career, 0) / rivalXI.length : 50;
        const opponent = rivalCaptain === null ? rivalSide : (rivalCaptain + rivalSide) / 2;
        after.captaincy = ratingUpdate_(before.captaincy === undefined ? 50 : before.captaincy, opponent, i.captaincy, CAPTAIN_EVIDENCE_, 8);
        after.captained = (before.captained || 0) + 1;
      }
      after.impactTotal = (before.impactTotal || 0) + (i.total || 0);
      after.career = Math.min(100, Math.max(0, 50 + CAREER_SCALE_ * after.impactTotal / (after.matches + CAREER_PRIOR_)));
      const evidence=i.ballsFaced*BAT_EVIDENCE_+i.ballsBowled+i.fieldingChances*6+(captainSide?CAPTAIN_EVIDENCE_:0);
      if(evidence){const confidence=evidence/(evidence+24),performance=1/(1+Math.exp(-i.total/12));const alpha=0.30*confidence;after.form=before.form*(1-alpha)+performance*100*alpha;}
      if(impacts[0]?.id===i.id&&impacts[0].total>0)after.mvpAwards++;
      ratings[i.id] = after; changes.push({ id: i.id, before: before, after: after });
    });
    matches[m.id] = { impacts: impacts, changes: changes };
  });
  return { ratings: ratings, matches: matches };
}
// Win-probability model, shared by impact leverage and the match's win % chart. Remaining runs are roughly
// normal: mean = this match's scoring rate x balls left, scaled down when few wickets are left; spread
// 1.9 x sqrt(balls left) + 1, wide because club cricket swings a lot. Before the first innings is done the side
// batting first plays against an average total for these conditions; in a chase against the actual target.
// Leverage is the win-probability change per run at that moment relative to the start of the match: a ball in
// a close finish counts up to LEVERAGE_MAX_ (2x), a ball once the result is settled as little as LEVERAGE_MIN_ (0.5x).
// (Until December 2026 the range was 0.1x-3x. That made 34 off 25 in a tight chase worth nearly three times 48 off 39
// in the first innings, and a 3-for-6 in a match already won worth a tenth of its face value.)
const LEVERAGE_MIN_ = 0.5, LEVERAGE_MAX_ = 2;
function winModel_(match) {
  const formatPar = match.oversLimit <= 10 ? 1.15 : match.oversLimit <= 20 ? 1.0 : 0.85, totalBalls = Math.max(1, match.oversLimit * 6);
  const all = match.innings.flatMap(i => i.events), legalAll = all.filter(e => !['wide', 'noBall'].includes(e.delivery.extra));
  const matchRate = legalAll.length >= 60 ? all.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + e.delivery.noBallByes, 0) / legalAll.length : formatPar + 0.15;
  const expectRuns = (balls, wicketsLeft) => balls <= 0 || wicketsLeft <= 0 ? 0 : matchRate * balls * (1 - Math.exp(-6 * wicketsLeft / Math.max(1, balls / 6)));
  const spread = balls => 1.9 * Math.sqrt(Math.max(0, balls)) + 1, density = z => Math.exp(-z * z / 2) / Math.sqrt(2 * Math.PI);
  const cdf = z => { const t = 1 / (1 + 0.2316419 * Math.abs(z)), p = density(z) * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429)))); return z >= 0 ? 1 - p : p; };
  const wicketsIn = inn => Math.max(1, (inn.battingTeamID === match.teamAID ? match.teamAPlayers : match.teamBPlayers).length - 1);
  const avgTotal = expectRuns(totalBalls, 10), startSens = density(0) / (Math.SQRT2 * spread(totalBalls));
  // z-score and spread for the batting side of innings `index`, at a score/legal balls/wickets down.
  const state = (index, score, legalSoFar, down) => {
    const inn = match.innings[index], left = totalBalls - legalSoFar, wl = wicketsIn(inn) - down;
    const mean = left <= 0 || wl <= 0 ? 0 : expectRuns(left, wl), sd = left <= 0 || wl <= 0 ? 0.01 : spread(left);
    if (index === 0) { const sigma = Math.hypot(sd, spread(totalBalls)); return { z: (score + mean - avgTotal) / sigma, sigma }; }
    const need = totalRuns_(match.innings[0]) + 1 - score;
    if (need <= 0) return { z: 99, sigma: sd, done: true };
    if (left <= 0 || wl <= 0) return { z: need === 1 ? 0 : -99, sigma: sd, done: true };
    return { z: (mean - need + 0.5) / sd, sigma: sd };
  };
  return {
    // Chance that the side batting in innings `index` wins.
    winProb: (index, score, legalSoFar, down) => cdf(Math.max(-30, Math.min(30, state(index, score, legalSoFar, down).z))),
    leverageAt: (index, score, legalSoFar, down) => {
      const st = state(index, score, legalSoFar, down);
      if (st.done || totalBalls - legalSoFar <= 0) return LEVERAGE_MIN_;
      return Math.max(LEVERAGE_MIN_, Math.min(LEVERAGE_MAX_, density(st.z) / st.sigma / startSens));
    }
  };
}
// Pre-match chance that team A wins, from both XIs' average career ratings before the match. A whole XI's average sits
// much closer to 50 than individual careers do, so the scale is sharp: a 2-point gap in average career is about 56–44,
// 4 points about 61–39, 8 points about 72–28; capped at 90–10. (Tuned with the career spread from CAREER_SCALE_: if careers spread further, widen this.)
const TEAM_STRENGTH_SCALE_ = 20;
function teamStrength_(ids, ratings) { return ids.length ? ids.reduce((n, id) => n + ((ratings || {})[id] || freshRatings_()).career, 0) / ids.length : 50; }
function preMatchChance_(match, ratings) {
  if (!ratings) return 0.5;
  const gap = teamStrength_(match.teamBPlayers, ratings) - teamStrength_(match.teamAPlayers, ratings);
  return Math.min(0.9, Math.max(0.1, 1 / (1 + Math.pow(10, gap / TEAM_STRENGTH_SCALE_))));
}
// Ratings as they stood before a match: from the season's replay for a completed match, the current ratings otherwise.
function ratingsBefore_(season, match) {
  const a = season && season.matches[match.id];
  return a && a.changes.length ? Object.assign({}, season.ratings, Object.fromEntries(a.changes.map(c => [c.id, c.before]))) : season ? season.ratings : null;
}
// Win % for the side batting first after every ball: [{ innings, x (overs from the start of the match), p, wicket }].
// With pre-match ratings the curve starts at the pre-match chance, and team strength fades as the match goes on
// (half its weight at the start of the chase, none at the end), so the score takes over.
function winCurve_(match, ratings) {
  const model = winModel_(match), N = match.oversLimit, out = [], totalBalls = Math.max(1, 2 * N * 6);
  const firstID = match.innings.length ? match.innings[0].battingTeamID : match.battingFirstTeamID, chanceA = preMatchChance_(match, ratings);
  const prior = Math.log((firstID === match.teamAID ? chanceA : 1 - chanceA) / (firstID === match.teamAID ? 1 - chanceA : chanceA));
  const blend = (p, ballsSoFar) => { const q = Math.min(1 - 1e-9, Math.max(1e-9, p)), w = Math.max(0, 1 - ballsSoFar / totalBalls); return 1 / (1 + Math.exp(-(Math.log(q / (1 - q)) + w * prior))); };
  match.innings.forEach((inn, index) => {
    let legal = 0, score = 0, down = 0;
    const firstSide = p => index === 0 ? p : 1 - p;
    out.push({ innings: index, x: index * N, p: blend(firstSide(model.winProb(index, 0, 0, 0)), index * N * 6) });
    inn.events.forEach(e => {
      const d = e.delivery; score += d.batRuns + d.extraRuns + d.noBallByes;
      if (!['wide', 'noBall'].includes(d.extra)) legal++; if (d.wicket) down++;
      out.push({ innings: index, x: index * N + legal / 6, p: blend(firstSide(model.winProb(index, score, legal, down)), index * N * 6 + legal), wicket: Boolean(d.wicket), over: Math.ceil(legal / 6) || 1, score: score + '/' + down, ballsLabel: Math.floor(legal / 6) + '.' + legal % 6 });
    });
  });
  if (match.status === 'completed' && match.innings.length === 2 && out.length) {
    const a = totalRuns_(match.innings[0]), b = totalRuns_(match.innings[1]), last = out[out.length - 1];
    last.p = a > b ? 1 : a < b ? 0 : 0.5;
  }
  return out;
}
// catchRate: how often the club holds a catch (from season_); a taken catch is measured against it for the fielding rating.
function impacts_(match, ratings, catchRate) {
  ratings = ratings || {}; const held = catchRate === undefined ? 0.8 : catchRate;
  const ledger = Object.fromEntries([...new Set(match.teamAPlayers.concat(match.teamBPlayers))].sort().map(id => [id, { id: id, batting: 0, bowling: 0, fielding: 0, captaincy: 0, captainOpportunities: 0, ballsFaced: 0, ballsBowled: 0, fieldingChances: 0, fieldingVsExpected: 0, catchesHeld: 0, runsSaved: 0, drops: 0, battingOpponent: 0, bowlingOpponent: 0, fieldingOpponent: 0, peerStrikeRate: null }]));
  // Version 3 (December 2026), calibrated on the club's first nine matches. Every skill is measured against what
  // was expected in this match, so none of them gains just by being used:
  //  - runs against this match's own scoring rate (blended towards a format par only while the sample is small);
  //  - one wicket value per dismissal: the bowler and fielder share it; the batter loses it, less once they have made runs;
  //  - per-ball expectations (a batter's survival credit, a bowler's wicket charge, the dot-ball bonus) set from
  //    what actually happened in this match, so an ordinary performance nets to zero.
  const formatPar = match.oversLimit <= 10 ? 1.15 : match.oversLimit <= 20 ? 1.0 : 0.85, totalBalls = Math.max(1, match.oversLimit * 6);
  const all = match.innings.flatMap(i => i.events), faced = all.filter(e => e.delivery.extra !== 'wide'), legalAll = all.filter(e => !['wide', 'noBall'].includes(e.delivery.extra));
  const blend = (sum, n, prior) => (sum + prior * 24) / (n + 24);   // a format par worth 4 overs of evidence: matters only in very short games
  // Par is this match's own scoring rate, so the pitch sets the standard: on a 160-a-side pitch a strike rate of 100 is below par.
  const par = blend(faced.reduce((n, e) => n + e.delivery.batRuns, 0), faced.length, formatPar);
  const concedePar = blend(all.reduce((n, e) => n + e.delivery.batRuns + (['wide', 'noBall'].includes(e.delivery.extra) ? e.delivery.extraRuns : 0), 0), legalAll.length, formatPar + 0.1);
  const dotRate = legalAll.length ? legalAll.filter(e => !(e.delivery.batRuns + e.delivery.extraRuns + e.delivery.noBallByes)).length / legalAll.length : 0.4;
  // A wicket's value in runs: 6/8/12 by format at the start of an innings, shrinking as balls run out and the tail comes in.
  const wicketValue = match.oversLimit <= 10 ? 6 : match.oversLimit <= 20 ? 8 : 12;
  const resource = (legalSoFar, down) => (0.35 + 0.65 * Math.max(0, totalBalls - legalSoFar) / totalBalls) * (1 - Math.min(0.3, down * 0.03));
  // Who earns a wicket's value: bowled/LBW/hit wicket all to the bowler; caught or stumped 70% bowler, 30% fielder;
  // a run out 85% to the fielder (the rest is the batters' mix-up, so nobody gets it).
  const bowlerShare = w => w === 'runOut' ? 0 : ['caught', 'stumped'].includes(w) ? 0.70 : 1;
  // A dropped catch still means the bowler created a chance: half his share of a caught wicket.
  const DROP_BOWLER_SHARE = 0.35, dropped = d => Boolean(d.fielding && d.fielding.kind === 'droppedCatch');
  const walk = fn => match.innings.forEach((inn, index) => { let legal = 0, score = 0, wickets = 0; inn.events.forEach(e => { const d = e.delivery; fn(e, d, index, legal, score, wickets); score += d.batRuns + d.extraRuns + d.noBallByes; if (d.wicket) wickets++; if (!['wide', 'noBall'].includes(d.extra)) legal++; }); });
  // A dismissal costs the batter less the more runs they had already made (an early duck wastes the most; out for 30+
  // costs 30% of the wicket).
  const outCost = (v, made) => v * Math.max(0.3, 1 - made / 30);
  // Expectations from this match: what dismissals cost batters per ball faced, and what wickets paid bowlers per legal ball.
  let dismissalCost = 0, bowlerCredit = 0; const madeSoFar = {};
  walk((e, d, index, legal, score, wickets) => {
    const key = index + ':', made = id => madeSoFar[key + id] || 0;
    if (d.dismissedPlayerID) { const v = wicketValue * resource(legal, wickets); dismissalCost += outCost(v, made(d.dismissedPlayerID) + (d.dismissedPlayerID === e.strikerID ? d.batRuns : 0)); bowlerCredit += v * bowlerShare(d.wicket); }
    if (dropped(d)) bowlerCredit += wicketValue * resource(legal, wickets) * DROP_BOWLER_SHARE;
    madeSoFar[key + e.strikerID] = made(e.strikerID) + d.batRuns;
  });
  match.innings.forEach(inn => (inn.retirements || []).filter(r => !r.hurt).forEach(r => { const before = inn.events.slice(0, r.afterBallCount), legalBefore = before.filter(x => !['wide', 'noBall'].includes(x.delivery.extra)).length; dismissalCost += outCost(wicketValue * resource(legalBefore, 0), before.filter(x => x.strikerID === r.playerID).reduce((n, x) => n + x.delivery.batRuns, 0)); }));
  const survival = faced.length ? dismissalCost / faced.length : 0, wicketCharge = legalAll.length ? bowlerCredit / legalAll.length : 0;
  const leverageAt = winModel_(match).leverageAt;
  // Bowling changes, worked out from the ball-by-ball record: from the 3rd over on, a bowler who did not bowl the over
  // before last starts a new spell. The captain shares in how the first two overs of that spell go (wickets, dots, runs).
  const changeBalls = new Set();
  match.innings.forEach(inn => {
    const overs = []; let legal = 0;
    inn.events.forEach(e => { const k = Math.floor(legal / 6); (overs[k] = overs[k] || []).push(e); if (!['wide', 'noBall'].includes(e.delivery.extra)) legal++; });
    overs.forEach((o, k) => {
      const b = o[0].bowlerID;
      if (k < 2 || !overs[k - 2] || overs[k - 2][0].bowlerID === b) return;
      const next = overs[k + 2] && overs[k + 2][0].bowlerID === b ? overs[k + 2] : [];
      o.concat(next).forEach(e => { if (e.bowlerID === b) changeBalls.add(e); });
    });
  });
  const runsSoFar = {}, teamBowling = [], changeLog = [];
  walk((e, d, index, legal, score, wickets) => {
    const made = id => runsSoFar[index + ':' + id] || 0;
    const inn = match.innings[index], leverage = leverageAt(index, score, legal, wickets);
    const batRating = (ratings[e.strikerID] || freshRatings_()).batting, bowlRating = (ratings[e.bowlerID] || freshRatings_()).bowling;
    const isFaced = d.extra !== 'wide', isLegal = !['wide', 'noBall'].includes(d.extra), total = d.batRuns + d.extraRuns + d.noBallByes;
    const v = wicketValue * resource(legal, wickets);
    ledger[e.strikerID].peerStrikeRate = par * 100;
    // Batting: runs against par, plus the expected cost of getting out on every ball faced, minus the wicket's value when out.
    let batting = d.batRuns - (isFaced ? par : 0) + (isFaced ? survival : 0);
    if (d.dismissedPlayerID === e.strikerID) batting -= outCost(v, made(e.strikerID) + d.batRuns);
    // Bowling: runs conceded against par, dot-ball pressure against this match's dot rate, and wickets against expectation.
    let bowling = (isLegal ? concedePar : 0) - d.batRuns - (['wide', 'noBall'].includes(d.extra) ? d.extraRuns : 0);
    if (isLegal) bowling += 0.18 * (1 + wickets / 10) * ((total ? 0 : 1) - dotRate) - wicketCharge;
    if (dropped(d)) bowling += v * DROP_BOWLER_SHARE;
    if (d.dismissedPlayerID) {
      bowling += v * bowlerShare(d.wicket);
      // A non-striker run out costs that batter, not the striker.
      if (d.dismissedPlayerID !== e.strikerID && ledger[d.dismissedPlayerID]) ledger[d.dismissedPlayerID].batting -= outCost(v, made(d.dismissedPlayerID)) * leverage;
    }
    runsSoFar[index + ':' + e.strikerID] = made(e.strikerID) + d.batRuns;
    ledger[e.strikerID].batting += batting * leverage * (0.75 + 0.5 * bowlRating / 100);
    if (isFaced) { ledger[e.strikerID].ballsFaced++; ledger[e.strikerID].battingOpponent += bowlRating; }
    ledger[e.bowlerID].bowling += bowling * leverage * (0.75 + 0.5 * batRating / 100);
    ledger[e.bowlerID].ballsBowled++; ledger[e.bowlerID].bowlingOpponent += batRating;
    let fieldValue = 0;
    if (d.fielding) {
      const f = d.fielding;
      // Fielding impact: runs saved or lost, plus the fielder's share of a wicket (worth the same v as the batter lost).
      fieldValue = f.runsSaved - f.runsCost;
      if (f.kind === 'catchTaken' || f.kind === 'stumping') fieldValue += v * 0.3;
      if (f.kind === 'brilliantCatch') fieldValue += v * 0.5 + 2;   // a catch most fielders would drop: a bigger share, plus a bonus
      if (f.kind === 'runOut') fieldValue += v * 0.85;
      if (f.kind === 'brilliantStop') fieldValue += 0.6;
      if (f.kind === 'stop') fieldValue += 0.2;
      if (f.kind === 'droppedCatch') { fieldValue -= v * 0.4; ledger[f.playerID].drops++; }
      // For the fielding rating, a chance is judged against its expected outcome: most catches are held, so holding one
      // earns a little (1 − catch rate of the gap between holding and dropping it) and a drop costs a lot (catch rate × the gap).
      // Run outs count like a catch. Stops and misfields are runs saved or lost, so they count as they are.
      const gap = v * 0.7, base = f.runsSaved - f.runsCost;
      let vsExpected = base + ({ stop: 0.2, brilliantStop: 0.6 }[f.kind] || 0);
      // A brilliant chance is one usually dropped (held about 35% of the time), so holding it is worth far more than par.
      if (['catchTaken', 'stumping'].includes(f.kind)) { vsExpected += gap * (1 - held); ledger[f.playerID].catchesHeld++; }
      if (f.kind === 'brilliantCatch') { vsExpected += gap * (1 - BRILLIANT_HELD_) + 2; ledger[f.playerID].catchesHeld++; }
      if (f.kind === 'runOut') vsExpected += v * 0.85 * (1 - held);
      if (f.kind === 'droppedCatch') vsExpected -= gap * held;
      ledger[f.playerID].fieldingVsExpected += vsExpected * leverage;
      ledger[f.playerID].fielding += fieldValue * leverage; ledger[f.playerID].fieldingChances++;
      ledger[f.playerID].fieldingOpponent += batRating; ledger[f.playerID].runsSaved += f.runsSaved;
    }
    const captain = inn.bowlingTeamID === match.teamAID ? match.teamACaptainID : match.teamBCaptainID;
    // Every catch, held or dropped, credits the fielding side's captain automatically (10% of the wicket), for having a fielder there.
    // When the scorer marks "Field placement worked" on a catch, that doubles to 20%; on a run out (which earns the
    // captain nothing automatically) it is 30% of the fielder's credit, capped at 2.
    // A dropped catch credits the captain too: the fielder was in the right place.
    const caught = d.fielding && ['catchTaken', 'brilliantCatch', 'droppedCatch'].includes(d.fielding.kind);
    const marked = Boolean(d.captainCredit && d.captainCredit.fieldPlacement);
    // Bowling changes are judged after the innings, against the side's own bowling (see below).
    // The side's average ball leaves out the bonus for a dropped chance, so a drop can only help the captain (his own
    // credit for it), never cost him by making his bowling changes look worse against a raised average.
    const tb = teamBowling[index] = teamBowling[index] || { sum: 0, n: 0 }; tb.sum += bowling - (dropped(d) ? v * DROP_BOWLER_SHARE : 0); tb.n++;
    // Captain credit is weighed by the opponent, like bowling: the batter on strike's rating sets the difficulty.
    const captainDifficulty = 0.75 + 0.5 * batRating / 100;
    if (captain && ledger[captain] && changeBalls.has(e)) changeLog.push({ index, captain, bowling, leverage, difficulty: captainDifficulty });
    if (captain && ledger[captain] && (caught || marked)) {
      const placed = marked ? Math.max(-2, Math.min(2, fieldValue * 0.3)) : 0;
      const value = caught ? Math.max(v * (marked ? 0.2 : 0.1), placed) : placed;
      ledger[captain].captainOpportunities++;
      // Game situation counts for captains too, but at most 1.5× (not the full 2×): a close finish shouldn't turn one costly
      // over into a heavy penalty for a captain who kept the game tight.
      ledger[captain].captaincy += value * Math.min(1.5, leverage) * captainDifficulty;
    }
  });
  // A bowling change is judged against the side's own bowling in that innings, not the match's expectations: a captain
  // only has the bowlers he has. A change that does better than the side's average ball earns credit; worse costs.
  // So a captain with a weak attack isn't penalised for its weakness, only for how he used it.
  changeLog.forEach(c => {
    const tb = teamBowling[c.index], average = tb.n ? tb.sum / tb.n : 0;
    ledger[c.captain].captainOpportunities++;
    ledger[c.captain].captaincy += Math.max(-1.2, Math.min(1.8, (c.bowling - average) * 0.2)) * Math.min(1.5, c.leverage) * c.difficulty;
  });
  // The result counts for captains, weighed by the opponent: the chance of winning is the pre-match chance
  // (preMatchChance_, from both XIs' average career ratings). A win earns 5 × (1 − chance): about +2.5 against an even side, more as the
  // underdog. A loss costs only 2 × chance: about −1 against an even side, next to nothing as the underdog.
  if (match.status === 'completed' && match.innings.length === 2) {
    const first = totalRuns_(match.innings[0]), second = totalRuns_(match.innings[1]);
    const winner = second > first ? match.innings[1].battingTeamID : first > second ? match.innings[0].battingTeamID : null;
    const chanceA = preMatchChance_(match, ratings);
    [[match.teamACaptainID, match.teamAID, chanceA], [match.teamBCaptainID, match.teamBID, 1 - chanceA]].forEach(([captain, teamID, chance]) => {
      if (!captain || !ledger[captain] || !winner) return;
      ledger[captain].captaincy += winner === teamID ? 5 * (1 - chance) : -2 * chance;
    });
  }
  // Retired out counts as a dismissal (at that moment's wicket value); retired hurt costs nothing.
  match.innings.forEach((inn, index) => (inn.retirements || []).filter(r => !r.hurt && ledger[r.playerID]).forEach(r => {
    const before = inn.events.slice(0, r.afterBallCount), legalBefore = before.filter(x => !['wide', 'noBall'].includes(x.delivery.extra)).length;
    const score = before.reduce((n, x) => n + x.delivery.batRuns + x.delivery.extraRuns + x.delivery.noBallByes, 0), down = before.filter(x => x.delivery.wicket).length;
    ledger[r.playerID].batting -= outCost(wicketValue * resource(legalBefore, 0), before.filter(x => x.strikerID === r.playerID).reduce((n, x) => n + x.delivery.batRuns, 0)) * leverageAt(index, score, legalBefore, down); ledger[r.playerID].ballsFaced++; ledger[r.playerID].battingOpponent += 50;
  }));
  return Object.values(ledger).map(i => Object.assign(i, { total: i.batting + i.bowling + i.fielding + i.captaincy })).sort((a, b) => b.total - a.total || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
function totalRuns_(i) { return i.events.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + e.delivery.noBallByes, 0); }
function explanation_(impact, match, names, ratings) {
  const parts = [], innings = match.innings;
  if (impact.ballsFaced) {
    const inn = innings.find(i => (i.battingTeamID === match.teamAID ? match.teamAPlayers : match.teamBPlayers).includes(impact.id));
    if (inn) { const e = inn.events.filter(e => e.strikerID === impact.id); parts.push((impact.batting > 1.5 ? 'above-par batting' : impact.batting < -1.5 ? 'below-par batting' : 'steady batting') + ' (' + e.reduce((n,e)=>n+e.delivery.batRuns,0) + ' off ' + e.filter(e=>e.delivery.extra!=='wide').length + ', SR ' + (100*e.reduce((n,e)=>n+e.delivery.batRuns,0)/Math.max(1,e.filter(e=>e.delivery.extra!=='wide').length)).toFixed(1) + ')'); }
  }
  if (impact.ballsBowled) {
    const inn = innings.find(i => (i.bowlingTeamID === match.teamAID ? match.teamAPlayers : match.teamBPlayers).includes(impact.id));
    if (inn) {
      const e = inn.events.filter(e=>e.bowlerID===impact.id), wk = e.filter(e=>e.delivery.wicket&&e.delivery.wicket!=='runOut');
      let text = (impact.bowling > 1.5 ? 'strong bowling' : impact.bowling < -1.5 ? 'expensive bowling' : 'steady bowling') + ' (' + wk.length + '/' + e.reduce((n,e)=>n+e.delivery.batRuns+(['wide','noBall'].includes(e.delivery.extra)?e.delivery.extraRuns:0),0) + ')';
      const runs = id => inn.events.filter(e=>e.strikerID===id).reduce((n,e)=>n+e.delivery.batRuns,0);
      wk.sort((a,b)=>((ratings[b.delivery.dismissedPlayerID]||freshRatings_()).batting+runs(b.delivery.dismissedPlayerID)*0.25)-((ratings[a.delivery.dismissedPlayerID]||freshRatings_()).batting+runs(a.delivery.dismissedPlayerID)*0.25));
      if(wk.length){const id=wk[0].delivery.dismissedPlayerID;text+=', dismissing '+(names[id]||'a batter')+' ('+runs(id)+')';}parts.push(text);
    }
  }
  if (impact.fieldingChances) {
    const e=innings.flatMap(i=>i.events).map(e=>e.delivery.fielding).filter(f=>f&&f.playerID===impact.id),details=[];
    const catches=e.filter(f=>['catchTaken','brilliantCatch'].includes(f.kind)).length,cost=e.reduce((n,f)=>n+f.runsCost,0),dismissals=e.filter(f=>['runOut','stumping'].includes(f.kind)).length;
    if(catches)details.push(catches+' catch'+(catches===1?'':'es'));if(impact.runsSaved)details.push(impact.runsSaved+' runs saved');if(impact.drops)details.push(impact.drops+' dropped catch'+(impact.drops===1?'':'es'));if(cost)details.push(cost+' runs cost');if(dismissals)details.push(dismissals+' fielding dismissal'+(dismissals===1?'':'s'));parts.push(details.length?details.join(', '):'recorded fielding impact');
  }
  if(Math.abs(impact.captaincy)>0.05)parts.push('captain decisions '+(impact.captaincy>=0?'+':'')+impact.captaincy.toFixed(1));
  if(!parts.length)return 'No batting, bowling or fielding evidence recorded; impact 0.0.';
  const line=parts.join('; ');return line[0].toUpperCase()+line.slice(1)+' — impact '+(impact.total>=0?'+':'')+impact.total.toFixed(1)+'.';
}

function structuredClone_(value) { return JSON.parse(JSON.stringify(value)); }
