const BCC = { maxPlayers: 500, maxTeams: 80, maxMatches: 1000, maxBytes: 4000000, chunk: 35000 };
function validateState_(s) {
  validCheck_(s && Array.isArray(s.players) && Array.isArray(s.teams) && Array.isArray(s.matches), 'Invalid club data.');
  validCheck_(s.players.length <= BCC.maxPlayers && s.teams.length <= BCC.maxTeams && s.matches.length <= BCC.maxMatches, 'Club limits exceeded.');
  for (const list of [s.players, s.teams, s.matches]) validCheck_(list.every(x => x && validID_(x.id)) && validUnique_(list.map(x => x.id)), 'Invalid or duplicate IDs.');
  const players = new Set(s.players.map(p => p.id)), teams = new Set(s.teams.map(t => t.id)), hasPlayer = id => players.has(id);
  s.players.forEach(validatePlayer_);
  s.teams.forEach(t => validateTeam_(t, hasPlayer));
  s.matches.forEach(m => validateMatch_(m, hasPlayer, id => teams.has(id)));
}
function validCheck_(condition, message) { if (!condition) fail_(message, 'INVALID'); }
function validText_(v, max) { return typeof v === 'string' && v.length <= max; }
function validInteger_(v, min, max) { return Number.isInteger(v) && v >= min && v <= max; }
function validUnique_(arr) { return new Set(arr).size === arr.length; }
// One record at a time, so a save checks only what changed. hasPlayer / hasTeam say whether an ID is in the club.
function validatePlayer_(p) {
  const text = validText_;
  validCheck_(p && validID_(p.id), 'Invalid or duplicate IDs.');
  validCheck_(text(p.name, 100) && p.name.trim() && text(p.phone, 50) && text(p.specialty, 50) && (p.regular === undefined || p.regular === null || typeof p.regular === 'boolean') && (p.invitee === undefined || p.invitee === null || typeof p.invitee === 'boolean'), 'Invalid player.');
}
function validateTeam_(t, hasPlayer) {
  const text = validText_;
  validCheck_(t && validID_(t.id), 'Invalid or duplicate IDs.');
  validCheck_(text(t.name, 100) && t.name.trim() && text(t.shortName, 5) && t.shortName.length >= 2 && /^[0-9A-Fa-f]{6}$/.test(t.color) && Array.isArray(t.playerIDs) && t.playerIDs.length <= BCC.maxPlayers && validUnique_(t.playerIDs) && t.playerIDs.every(id => hasPlayer(id)), 'Invalid team roster.');
}
function validateMatch_(m, hasPlayer, hasTeam) {
  const check = validCheck_, text = validText_, integer = validInteger_, unique = validUnique_;
  check(m && validID_(m.id), 'Invalid or duplicate IDs.');
  check(text(m.pitchNumber, 40) && text(m.groundAddress, 300) && text(m.mapsURL, 1000) && (!m.mapsURL || /^https:\/\/(www\.)?(google\.com|maps\.google\.com|maps\.app\.goo\.gl|goo\.gl|share\.google)(\/|$)/.test(m.mapsURL)), 'Invalid ground details.');
  check(text(m.title, 150) && m.title.trim() && text(m.venue, 200) && text(m.tossNote, 300) && Number.isFinite(m.date) && validToken_(m.shareToken) && integer(m.oversLimit, 1, 50), 'Invalid match details.');
  check(hasTeam(m.teamAID) && hasTeam(m.teamBID) && m.teamAID !== m.teamBID && [m.teamAID, m.teamBID].includes(m.battingFirstTeamID), 'Invalid match teams.');
  for (const roster of [m.teamAPlayers, m.teamBPlayers]) check(Array.isArray(roster) && roster.length >= 2 && roster.length <= 30 && unique(roster) && roster.every(id => hasPlayer(id)), 'Invalid playing squad.');
  check(!m.teamAPlayers.some(id => m.teamBPlayers.includes(id)), 'A player cannot play for both sides.');
  check(!m.teamACaptainID || m.teamAPlayers.includes(m.teamACaptainID), 'Invalid home captain.');
  check(!m.teamBCaptainID || m.teamBPlayers.includes(m.teamBCaptainID), 'Invalid away captain.');
  check(['scheduled', 'live', 'inningsBreak', 'completed'].includes(m.status) && Array.isArray(m.innings) && m.innings.length <= 2, 'Invalid match status.');
  check(m.status === 'scheduled' ? m.innings.length === 0 : m.status === 'completed' ? m.innings.length === 2 : m.innings.length >= 1, 'Status and innings disagree.');
  const roster = id => id === m.teamAID ? m.teamAPlayers : m.teamBPlayers;
  m.innings.forEach((inn, index) => {
    const expected = index === 0 ? m.battingFirstTeamID : (m.battingFirstTeamID === m.teamAID ? m.teamBID : m.teamAID);
    check(inn.battingTeamID === expected && inn.bowlingTeamID === (expected === m.teamAID ? m.teamBID : m.teamAID), 'Invalid innings teams.');
    check(Array.isArray(inn.events) && inn.events.length <= 1500 && Array.isArray(inn.retirements) && Array.isArray(inn.keeperChanges), 'Invalid innings events.');
    check(!inn.strikerID || roster(expected).includes(inn.strikerID), 'Invalid striker.');
    check(!inn.nonStrikerID || roster(expected).includes(inn.nonStrikerID), 'Invalid non-striker.');
    check(!inn.strikerID || inn.strikerID !== inn.nonStrikerID, 'Batters must differ.');
    check(!inn.bowlerID || roster(inn.bowlingTeamID).includes(inn.bowlerID), 'Invalid bowler.');
    let legal = 0, freeHit = false; const dismissed = new Set();
    inn.events.forEach(e => {
      const d = e.delivery;
      check(validID_(e.id) && roster(expected).includes(e.strikerID) && roster(expected).includes(e.nonStrikerID) && e.strikerID !== e.nonStrikerID && roster(inn.bowlingTeamID).includes(e.bowlerID) && !dismissed.has(e.strikerID) && !dismissed.has(e.nonStrikerID), 'Invalid delivery players.');
      check(d && integer(d.batRuns, 0, 6) && integer(d.extraRuns, 0, 10) && integer(d.noBallByes, 0, 6) && ['none', 'wide', 'noBall', 'bye', 'legBye'].includes(d.extra), 'Invalid runs.');
      check(d.extra === 'none' ? d.extraRuns === 0 : d.extraRuns >= 1, 'Invalid extra penalty.');
      check(['none', 'noBall'].includes(d.extra) || d.batRuns === 0, 'Invalid bat runs on extras.');
      check(d.extra === 'noBall' ? d.extraRuns === 1 && !(d.batRuns && d.noBallByes) : d.noBallByes === 0, 'Invalid no-ball runs.');
      check(Boolean(d.wicket) === Boolean(d.dismissedPlayerID), 'Invalid dismissal.');
      if (d.wicket) {
        check(['bowled', 'caught', 'lbw', 'runOut', 'stumped', 'hitWicket'].includes(d.wicket) && [e.strikerID, e.nonStrikerID].includes(d.dismissedPlayerID), 'Invalid wicket.');
        check(d.wicket === 'runOut' || d.dismissedPlayerID === e.strikerID, 'Invalid dismissed batter.');
        check(!(freeHit || d.extra === 'noBall') || d.wicket === 'runOut', 'Invalid free-hit dismissal.');
        check(d.extra !== 'wide' || ['runOut', 'stumped', 'hitWicket'].includes(d.wicket), 'Invalid wide dismissal.');
        check(d.wicket === 'runOut' || (d.batRuns === 0 && d.noBallByes === 0 && (d.extra === 'wide' ? d.extraRuns === 1 : d.extraRuns === 0)), 'Invalid runs on wicket.');
        dismissed.add(d.dismissedPlayerID);
      }
      if (d.fielding) {
        const f = d.fielding;
        check(roster(inn.bowlingTeamID).includes(f.playerID) && ['catchTaken', 'brilliantCatch', 'droppedCatch', 'runOut', 'stumping', 'stop', 'brilliantStop', 'misfield'].includes(f.kind) && integer(f.runsSaved, 0, 6) && integer(f.runsCost, 0, 6) && !(f.runsSaved && f.runsCost), 'Invalid fielding credit.');
        check(!['catchTaken', 'brilliantCatch'].includes(f.kind) || d.wicket === 'caught', 'Catch credit requires caught wicket.');
        check(f.kind !== 'runOut' || d.wicket === 'runOut', 'Run-out credit requires run-out wicket.');
        check(f.kind !== 'stumping' || d.wicket === 'stumped', 'Stumping credit requires stumped wicket.');
        check(f.kind !== 'droppedCatch' || !d.wicket, 'A dropped catch cannot be a wicket.');
        check(['droppedCatch', 'misfield'].includes(f.kind) ? f.runsSaved === 0 : f.runsCost === 0, 'Invalid fielding runs.');
      }
      if (d.captainCredit) check(typeof d.captainCredit.fieldPlacement === 'boolean' && typeof d.captainCredit.bowlingChange === 'boolean' && (!d.captainCredit.fieldPlacement || d.fielding), 'Invalid captaincy credit.');
      if (d.extra === 'noBall') freeHit = true; else if (!['wide', 'noBall'].includes(d.extra)) { legal++; freeHit = false; }
    });
    check(legal <= m.oversLimit * 6, 'Too many legal deliveries.');
    inn.retirements.forEach(r => check(validID_(r.id) && roster(expected).includes(r.playerID) && typeof r.hurt === 'boolean' && typeof r.returned === 'boolean' && integer(r.afterBallCount, 0, inn.events.length), 'Invalid retirement.'));
    check(!inn.tacticalBowlingStarts || Array.isArray(inn.tacticalBowlingStarts) && inn.tacticalBowlingStarts.every(n => integer(n, 0, inn.events.length)), 'Invalid bowling decision.');
    inn.keeperChanges.forEach(k => check(roster(inn.bowlingTeamID).includes(k.playerID) && integer(k.afterBallCount, 0, inn.events.length), 'Invalid keeper change.'));
    // A bowler changes mid-over only when injured, and that change is recorded.
    const changes = inn.bowlerChanges || [];
    check(Array.isArray(changes) && changes.length <= 40 && changes.every(c => c && roster(inn.bowlingTeamID).includes(c.playerID) && roster(inn.bowlingTeamID).includes(c.replacedID) && c.playerID !== c.replacedID && integer(c.afterBallCount, 1, inn.events.length)), 'Invalid bowler change.');
    let overLegal = 0;
    inn.events.forEach((e, k) => {
      if (k > 0 && overLegal % 6 !== 0 && e.bowlerID !== inn.events[k - 1].bowlerID) check(changes.some(c => c.afterBallCount === k && c.playerID === e.bowlerID), 'A bowler changed mid-over without an injury replacement.');
      if (!['wide', 'noBall'].includes(e.delivery.extra)) overLegal++;
    });
    // Bowling limit: a fifth of the overs each; the remainder (overs % 5) lets that many bowlers bowl one more.
    const oversBy = {}, seenOver = {}; let ol = 0;
    inn.events.forEach(e => { const k = Math.floor(ol / 6) + ':' + e.bowlerID; if (!seenOver[k]) { seenOver[k] = true; oversBy[e.bowlerID] = (oversBy[e.bowlerID] || 0) + 1; } if (!['wide', 'noBall'].includes(e.delivery.extra)) ol++; });
    // A small squad shares the overs evenly instead (see bowlingLimit in the web engine).
    // Under 5 overs it is one over each.
    const short = m.oversLimit < 5, fifth = short ? 1 : Math.floor(m.oversLimit / 5), rest = short ? 0 : m.oversLimit % 5;
    const bowlers = Math.max(2, roster(inn.bowlingTeamID).length - 1), standard = bowlers * fifth + Math.min(rest, bowlers) >= m.oversLimit + changes.length;
    const base = standard ? fifth : Math.max(fifth, Math.floor(m.oversLimit / bowlers)), extra = standard ? rest : Math.max(0, m.oversLimit + changes.length - bowlers * base), counts = Object.values(oversBy);
    check(counts.every(n => n <= base + 1) && counts.filter(n => n > base).length <= extra, 'A bowler is over the bowling limit.');
  });
}

function publicMatch_(m) {
  const result = {};
  ['id', 'title', 'venue', 'pitchNumber', 'groundAddress', 'mapsURL', 'date', 'oversLimit', 'teamAID', 'teamBID', 'teamAPlayers', 'teamBPlayers', 'battingFirstTeamID', 'tossNote', 'status', 'teamACaptainID', 'teamBCaptainID'].forEach(k => { if (m[k] !== undefined) result[k] = m[k]; });
  result.innings = m.innings.map(i => ({
    battingTeamID: i.battingTeamID, bowlingTeamID: i.bowlingTeamID,
    strikerID: i.strikerID || null, nonStrikerID: i.nonStrikerID || null, bowlerID: i.bowlerID || null,
    keeperChanges: (i.keeperChanges || []).map(k => ({ playerID: k.playerID, afterBallCount: k.afterBallCount })),
    bowlerChanges: (i.bowlerChanges || []).map(c => ({ playerID: c.playerID, replacedID: c.replacedID, afterBallCount: c.afterBallCount })),
    retirements: (i.retirements || []).map(r => ({ id: r.id, playerID: r.playerID, hurt: r.hurt, returned: r.returned, afterBallCount: r.afterBallCount })),
    events: i.events.map(e => ({ id: e.id, strikerID: e.strikerID, nonStrikerID: e.nonStrikerID, bowlerID: e.bowlerID, delivery: publicDelivery_(e.delivery) }))
  }));
  return result;
}
function publicDelivery_(d) {
  const result = {};
  ['batRuns', 'extra', 'extraRuns', 'wicket', 'dismissedPlayerID', 'noBallByes', 'noBallLegByes'].forEach(k => { if (d[k] !== undefined) result[k] = d[k]; });
  if (d.fielding) result.fielding = { playerID: d.fielding.playerID, kind: d.fielding.kind, runsSaved: d.fielding.runsSaved, runsCost: d.fielding.runsCost };
  if (d.captainCredit) result.captainCredit = { fieldPlacement: d.captainCredit.fieldPlacement, bowlingChange: d.captainCredit.bowlingChange };
  return result;
}
function forRole_(state, role) {
  if (role === 'owner' || role === 'admin') return state;
  return Object.assign({}, state, { players: state.players.map(p => Object.assign({}, p, { phone: '' })) });
}
function constantEqual_(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i); return diff === 0; }
function validID_(v) { return typeof v === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(v); }
function validToken_(v) { return typeof v === 'string' && /^[A-Za-z0-9-]{40,100}$/.test(v); }
function fail_(message, code) { const e = new Error(message); e.bccCode = code; throw e; }
/* Impact and ratings model. The web app is the reference implementation; Boundary/Core/Analytics.swift
 * (the unmaintained iPhone app) still has the earlier model. See docs/RATINGS.md. */
// Every rating starts at CAREER_START_ (35) and builds up from there (see season_).
function freshRatings_() { return { career: CAREER_START_, batting: CAREER_START_, bowling: CAREER_START_, fielding: CAREER_START_, captaincy: CAREER_START_, form: CAREER_START_, strength: CAREER_START_, careerStart: CAREER_START_, captained: 0, matches: 0, impactTotal: 0, careerTotal: 0, careerBatting: 0, careerBowling: 0, careerFielding: 0, careerBattingTotal: 0, careerBowlingTotal: 0, careerFieldingTotal: 0, battingStandoutTotal: 0, bowlingStandoutTotal: 0, fieldingStandoutTotal: 0, battingInnings: 0, bowlingSpells: 0, battingCredit: 0, bowlingCredit: 0, captaincyCredit: 0, battingUnits: 0, bowlingUnits: 0, bowlingShare: 0.5, battingWeight: 1, bowlingWeight: 1, mvpAwards: 0 }; }
// How much a match tells about a player's form. A ball faced counts 1.8 balls bowled (in the club's first nine matches a
// typical innings was 8 balls and a typical spell 15, so a typical innings and a typical spell count the same), a
// fielding chance 6, and captaining a match 24 (like a full 4-over spell: the captain decides for the whole innings).
const BAT_EVIDENCE_ = 1.8;
const BRILLIANT_HELD_ = 0.35;   // how often a chance the scorer calls brilliant is held
const CAPTAIN_EVIDENCE_ = 24;
// Form: a quick-moving average of how each recent match went, on the same scale as the ratings (an ordinary match is 35,
// the start): each match pulls it up to 30% of the way (less when the player did little) toward that match's level,
// buildUp_(standout, FORM_SCALE_).
const FORM_SCALE_ = 2;
// Career rating: one number for how good a player is, built from matches judged on their own terms. Each innings and each
// spell gets a "standout" in its own match (see season_), so one expensive spell is one data point, never pooled with
// the player's other overs; captaincy has its own rating.
// Everyone is treated as an all-rounder, to the degree his record shows. bowlingShare = how much of his cricket is
// bowling: balls bowled against balls faced, each measured against a typical spell or innings in that match, starting
// at 50/50 (one imaginary innings and spell) and updated every match, so it follows a player whose role changes. His main
// discipline counts in full; the other counts in proportion, from nothing at a 10% share to in full at 50%: a genuine
// all-rounder gets full credit for both, and a specialist batter or bowler loses nothing for the discipline he doesn't
// do (a player who doesn't bowl in a match simply gets nothing for bowling in it).
// Career builds up: the top is for regulars who play and perform week after week. It is a running total, so a match
// moves it the way that match went: a match better than the field always raises it, a worse one always lowers it, and a
// good match never costs a player for being below his own best (an average would).
//   credit  = standout + OWN_FORM_WEIGHT_ × |standout| × tanh(standout − his own average standout so far)
//             (per innings and per spell: a median batter's century earns more than the same century from the club's best
//             batter, a good day below a player's usual level earns less, but the standout's sign always decides the direction)
//   total  += battingWeight × batting credit + bowlingWeight × bowling credit + fielding standout   (weights as of that match)
//   career  = 35 + 64 × tanh(total ÷ 20) above the start, 35 + 34 × tanh(total ÷ 10) below it
// Everyone starts at CAREER_START_ (35). Each match's standout is soft-capped at CAREER_MATCH_CAP_ (a blinder counts about
// as much as two very good games), so the top is reached by stacking good matches, not by one; tanh keeps every rating two
// digits (1–99) however long a career gets. Role weights are frozen per match: a role that changes later re-weighs only
// the matches after it, so a past match never changes a player's career.
// careerBatting, careerBowling and careerFielding split career − start in proportion to each part's total, so they add up:
// career = start + batting + bowling + fielding.
// The batting, bowling, fielding and captaincy ratings are built the same way from that discipline alone (batting from
// batting credits, bowling from bowling credits, fielding from fielding standouts, captaincy from the captain's standout
// in the matches he led), each on its own scale: club cricketers split their games between bat and ball, so a
// discipline's total grows about half as fast as career's, and fielding and captaincy standouts are much smaller.
// Tested on 585 IPL matches (careers from the first 55% of each season against the rest): a running total predicts later
// impact as well as an average (Spearman 0.285 against 0.283), and ranks batters (0.38) and bowlers (0.21) for the
// matches to come better than the opposition-adjusted skill ratings it replaces (0.22 and 0.10).
// Pre-match chances need a number that doesn't stretch as careers build up, so they use `strength`: the same total over
// matches + 9 on a fixed scale of 20 (the career rating as first deployed in version 4).
const CAREER_START_ = 35, CAREER_SCALE_ = 25, DISCIPLINE_SCALE_ = 12, FIELDING_SCALE_ = 2, CAPTAINCY_SCALE_ = 2, CAREER_SHORT_BALLS_ = 24, CAREER_MATCH_CAP_ = 2, STRENGTH_SCALE_ = 20, STRENGTH_PRIOR_ = 9;
const OWN_FORM_WEIGHT_ = 0.5, OWN_FORM_PRIOR_ = 3;
// Up from the start toward 99 (scale = the total that gets three quarters of the way to 99's tanh(1)), down toward 1 twice as fast.
const buildUp_ = (total, scale) => total >= 0 ? CAREER_START_ + (99 - CAREER_START_) * Math.tanh(total / scale) : CAREER_START_ + (CAREER_START_ - 1) * Math.tanh(2 * total / scale);
const careerRating_ = total => buildUp_(total, CAREER_SCALE_);
// One innings or spell's credit: its standout, plus a part for how it compares with the player's own average standout in
// that discipline (shrunk toward 0 by OWN_FORM_PRIOR_ imaginary average innings). |credit| ≥ half |standout|, same sign.
const ownFormCredit_ = (standout, total, count) => standout + OWN_FORM_WEIGHT_ * Math.abs(standout) * Math.tanh(standout - total / (count + OWN_FORM_PRIOR_));
const roleWeights_ = share => ({ battingWeight: Math.min(1, Math.max(0, (0.9 - share) / 0.4)), bowlingWeight: Math.min(1, Math.max(0, (share - 0.1) / 0.4)) });
// Version 4 (December 2026), after comparing with CricHeroes MVP, IPL MVP, ESPNcricinfo Smart Stats, the PCA MVP and
// published T20 research (see docs/RATINGS.md):
//  - Impact is measured against a replacement player, not the average one. A batter earns REPLACEMENT_ extra for every
//    run he scores (runs on the board, not balls survived: a quick 25 off 16 beats a slow 30 off 35); a bowler earns it
//    for every ball, since a replacement bowler concedes (1 + REPLACEMENT_) of the rate and takes (1 − REPLACEMENT_) as
//    many wickets. So an ordinary innings or spell is a positive contribution, and batting and bowling gain alike.
//  - Runs are worth more in a low-scoring match: run terms are scaled by √(RUN_REFERENCE_ ÷ this match's scoring rate).
//    Wickets are not scaled, so (as in the PCA's MVP) runs count for more in low-scoring games and wickets in high-scoring ones.
//  - A new batter's wicket is cheaper to lose than a set batter's (SET_START_ of a wicket first ball, a full wicket by
//    SET_BALLS_ balls faced), and each ball survived earns credit on the same scale.
//  - A wicket earns the bowler BOWLER_WICKET_WEIGHT_ times what it costs the batter. Each side is still measured
//    against its own expectation, so neither gains overall; this only makes taking wickets count for more than
//    economy, and a 5-for count for more than a long par innings, without making ducks dearer.
//  - Each match stands alone: impact doesn't depend on anyone's rating from earlier games (no opposition weighting, and
//    a captain's win counts the same against any side).
// Calibrated on the club's first ten matches against the owner's verdicts on four of them (a 5-wicket haul and a 3 for 6
// as the best bowling, a quick 25 off 16 over a slower 30 off 35, an all-round display as Man of the Match), and checked on
// 585 IPL matches (2018–2026, Cricsheet): see HAUL_BONUS_ below.
const REPLACEMENT_ = 0.3, RUN_REFERENCE_ = 0.95, SET_START_ = 0.3, SET_BALLS_ = 12, BOWLER_WICKET_WEIGHT_ = 2;
// The occasion, as players and crowds see it: a wicket keeps WICKET_TIME_FLOOR_ of its value however late it falls,
// a bowler earns HAUL_BONUS_ for each wicket after his second, and a batter MILESTONE_BONUS_ for a fifty (twice that
// for a hundred). These go into impact and awards.
// Tuned to the official Player of the Match in 585 IPL matches (2018–2026, Cricsheet), testing each season with settings
// tuned on the other eight: the haul bonus (9–12) and fifty bonus (9) were chosen in all nine runs, and a new batter's
// wicket at 0.3 in most. Man of the Match then agrees with the official pick 71% of the time (before: 68%; CricHeroes
// MVP 1.0: 63%). A statistical model trained on the awards themselves reaches about 75%, so this is close to what the
// numbers can say; the rest is judgement on the day. A bonus per six was tried and made agreement worse.
// WICKET_SHARE_ 0.36 makes an average T20 wicket (22 runs per wicket) worth 8 runs, as before; it now follows the match.
const WICKET_TIME_FLOOR_ = 0.35, HAUL_BONUS_ = 10, MILESTONE_BONUS_ = 9, WICKET_SHARE_ = 0.36;
const setWeight_ = faced => SET_START_ + (1 - SET_START_) * Math.min(1, faced / SET_BALLS_);
// The season is replayed one completed match at a time, in date order (seasonOrder_): seasonStart_ gives the state
// before the first match and seasonMatch_ adds one match to it. The server keeps that state between saves, so a newly
// finished match is added on its own; season_ replays everything at once.
const seasonOrder_ = (a, b) => a.date - b.date || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
function seasonStart_(players) { return { ratings: Object.fromEntries((players || []).map(p => [p.id, freshRatings_()])), held: 0, dropped: 0 }; }
// The club's catch rate so far: 80% to begin with, updated by catches held and dropped, capped at 85% because
// imported matches record catches but not drops (so a held catch always counts for something).
const catchRate_ = acc => Math.min(0.85, (acc.held + 8 * 0.8) / (acc.held + acc.dropped + 8));
function season_(state) {
  const acc = seasonStart_(state.players), matches = {};
  state.matches.filter(m => m.status === 'completed').sort(seasonOrder_).forEach(m => { matches[m.id] = seasonMatch_(acc, m); });
  return { ratings: acc.ratings, matches: matches };
}
// Adds one completed match to the season so far (acc, changed in place). Returns { impacts, changes }: each player's
// impact, and their ratings before and after it.
function seasonMatch_(acc, m) {
  const ratings = acc.ratings;
  const catchRate = catchRate_(acc);
  const impacts = impacts_(m, ratings, catchRate), changes = [];
  // Career judges each match on its own terms ("standout"). An innings is compared with the batting impact of everyone in
  // the match, a spell with the bowling impact of everyone, each in units of that match's spread (someone who didn't bat
  // or bowl counts as 0 there): so four average overs are worth something, a short spell isn't judged against the big
  // totals of 4-over bowlers, and a standout spell counts the same as a standout innings in a 100-a-side game or a
  // 200-a-side one. A player gets nothing for a discipline he didn't do in that match. A below-average innings or spell
  // is shrunk by how short it was, balls ÷ (balls + CAREER_SHORT_BALLS_): one bad over is little evidence about a bowler
  // (a fifth of its weight), a full 4-over spell about half. Fielding is measured in the spread of everyone's whole-match
  // impact: fielding impacts are small and bunched, so against their own spread one catch would count like a standout innings.
  const meanOf = v => v.length ? v.reduce((n, x) => n + x, 0) / v.length : 0, spreadOf = v => { const m = meanOf(v); return Math.max(1, Math.sqrt(meanOf(v.map(x => (x - m) ** 2)))); };
  const standoutOf = (value, balls) => {
    const v = impacts.map(i => balls(i) > 0 ? value(i) : 0), mean = meanOf(v), spread = spreadOf(v);
    return i => { if (!(balls(i) > 0)) return 0; const z = (value(i) - mean) / spread; return z < 0 ? z * balls(i) / (balls(i) + CAREER_SHORT_BALLS_) : CAREER_MATCH_CAP_ * Math.tanh(z / CAREER_MATCH_CAP_); };
  };
  // A typical innings and spell in this match, for each player's batting/bowling role.
  const typical = balls => { const v = impacts.map(balls).filter(b => b > 0); return v.length ? meanOf(v) : 1; };
  const typicalInnings = typical(i => i.ballsFaced), typicalSpell = typical(i => i.ballsBowled);
  const batZ = standoutOf(i => i.batting, i => i.ballsFaced), bowlZ = standoutOf(i => i.bowling, i => i.ballsBowled);
  const fieldMean = meanOf(impacts.map(i => i.fielding)), fieldSpread = spreadOf(impacts.map(i => i.batting + i.bowling + i.fielding));
  const fieldZ = i => (i.fielding - fieldMean) / fieldSpread;
  impacts.forEach(i => { acc.held += i.catchesHeld; acc.dropped += i.drops; });
  impacts.forEach(i => {
    const before = Object.assign({}, ratings[i.id] || freshRatings_()), after = Object.assign({}, before, { matches: before.matches + 1 });
    // Captaincy counts only for the match's two captains. Their impact already weighs the result against the pre-match
    // chance, so beating a stronger side earns more.
    const captainSide = i.id === m.teamACaptainID ? 'A' : i.id === m.teamBCaptainID ? 'B' : null;
    if (captainSide) after.captained = (before.captained || 0) + 1;
    const sBat = batZ(i), sBowl = bowlZ(i), sField = fieldZ(i), standout = sBat + sBowl + sField;
    // Captaincy standout: the captain's impact in units of the match's spread, soft-capped like the others.
    const sCapt = captainSide ? CAREER_MATCH_CAP_ * Math.tanh(i.captaincy / fieldSpread / CAREER_MATCH_CAP_) : 0;
    const n0 = k => before[k] || 0;
    const cBat = i.ballsFaced > 0 ? ownFormCredit_(sBat, n0('battingStandoutTotal'), n0('battingInnings')) : 0;
    const cBowl = i.ballsBowled > 0 ? ownFormCredit_(sBowl, n0('bowlingStandoutTotal'), n0('bowlingSpells')) : 0;
    Object.assign(i, { standout, battingStandout: sBat, bowlingStandout: sBowl, fieldingStandout: sField, captaincyStandout: sCapt, battingCredit: cBat, bowlingCredit: cBowl });
    after.impactTotal = n0('impactTotal') + standout;
    after.battingStandoutTotal = n0('battingStandoutTotal') + sBat;
    after.bowlingStandoutTotal = n0('bowlingStandoutTotal') + sBowl;
    after.fieldingStandoutTotal = n0('fieldingStandoutTotal') + sField;
    after.battingInnings = n0('battingInnings') + (i.ballsFaced > 0 ? 1 : 0);
    after.bowlingSpells = n0('bowlingSpells') + (i.ballsBowled > 0 ? 1 : 0);
    after.battingCredit = n0('battingCredit') + cBat;
    after.bowlingCredit = n0('bowlingCredit') + cBowl;
    after.captaincyCredit = n0('captaincyCredit') + sCapt;
    after.battingUnits = n0('battingUnits') + i.ballsFaced / typicalInnings;
    after.bowlingUnits = n0('bowlingUnits') + i.ballsBowled / typicalSpell;
    after.bowlingShare = (after.bowlingUnits + 1) / (after.battingUnits + after.bowlingUnits + 2);
    Object.assign(after, roleWeights_(after.bowlingShare));
    // This match's weighted credits join the running totals at this match's role weights, and stay as they were added.
    after.careerBattingTotal = n0('careerBattingTotal') + after.battingWeight * cBat;
    after.careerBowlingTotal = n0('careerBowlingTotal') + after.bowlingWeight * cBowl;
    after.careerFieldingTotal = n0('careerFieldingTotal') + sField;
    const parts = [after.careerBattingTotal, after.careerBowlingTotal, after.careerFieldingTotal], total = parts[0] + parts[1] + parts[2];
    after.careerTotal = total; after.career = careerRating_(total); after.careerStart = CAREER_START_;
    // Rating points per point of total: the curve's average slope from the start (its slope at the start when total is 0).
    const slope = total ? (after.career - CAREER_START_) / total : (99 - CAREER_START_) / CAREER_SCALE_;
    [after.careerBatting, after.careerBowling, after.careerFielding] = parts.map(x => slope * x);
    after.batting = buildUp_(after.battingCredit, DISCIPLINE_SCALE_);
    after.bowling = buildUp_(after.bowlingCredit, DISCIPLINE_SCALE_);
    after.fielding = buildUp_(after.fieldingStandoutTotal, FIELDING_SCALE_);
    after.captaincy = buildUp_(after.captaincyCredit, CAPTAINCY_SCALE_);
    after.strength = Math.min(99, Math.max(1, CAREER_START_ + STRENGTH_SCALE_ * total / (after.matches + STRENGTH_PRIOR_)));
    const evidence = i.ballsFaced * BAT_EVIDENCE_ + i.ballsBowled + i.fieldingChances * 6 + (captainSide ? CAPTAIN_EVIDENCE_ : 0);
    if (evidence) { const alpha = 0.30 * evidence / (evidence + 24); after.form = before.form * (1 - alpha) + buildUp_(standout, FORM_SCALE_) * alpha; }
    if(impacts[0]?.id===i.id&&impacts[0].total>0)after.mvpAwards++;
    ratings[i.id] = after; changes.push({ id: i.id, before: before, after: after });
  });
  return { impacts: impacts, changes: changes };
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
// Pre-match chance that team A wins, from both XIs' average strength before the match. A whole XI's average sits
// much closer to the start than individual strengths do, so the scale is sharp: a 2-point gap in average strength is about
// 56–44, 4 points about 61–39, 8 points about 72–28; capped at 90–10. (`strength` uses a fixed scale, so this stays
// calibrated as careers build up; only the gap matters, not where the scale starts.)
const TEAM_STRENGTH_SCALE_ = 20;
const strengthOf_ = r => !r ? CAREER_START_ : r.strength !== undefined ? r.strength : r.career;
function teamStrength_(ids, ratings) { return ids.length ? ids.reduce((n, id) => n + strengthOf_((ratings || {})[id]), 0) / ids.length : CAREER_START_; }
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
  const ledger = Object.fromEntries([...new Set(match.teamAPlayers.concat(match.teamBPlayers))].sort().map(id => [id, { id: id, batting: 0, bowling: 0, battingVsAverage: 0, bowlingVsAverage: 0, battingOverReplacement: 0, bowlingOverReplacement: 0, fielding: 0, captaincy: 0, captainOpportunities: 0, ballsFaced: 0, ballsBowled: 0, fieldingChances: 0, fieldingVsExpected: 0, catchesHeld: 0, runsSaved: 0, drops: 0, peerStrikeRate: null }]));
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
  // A wicket's value in runs comes from this match: WICKET_SHARE_ of its runs per wicket, blended with the format's
  // historical runs per wicket (worth 4 wickets of evidence), so a wicket in a 220-a-side game is worth more runs than one
  // in a 120-a-side game. It shrinks as balls run out and the tail comes in (resource, below).
  const formatRunsPerWicket = match.oversLimit <= 10 ? 17 : match.oversLimit <= 20 ? 22 : 33;
  const matchRuns = all.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + e.delivery.noBallByes, 0), matchWickets = all.filter(e => e.delivery.wicket).length;
  const wicketValue = WICKET_SHARE_ * (matchRuns + formatRunsPerWicket * 4) / (matchWickets + 4);
  const resource = (legalSoFar, down) => (WICKET_TIME_FLOOR_ + (1 - WICKET_TIME_FLOOR_) * Math.max(0, totalBalls - legalSoFar) / totalBalls) * (1 - Math.min(0.3, down * 0.03));
  // Who earns a wicket's value: bowled/LBW/hit wicket all to the bowler; caught or stumped 70% bowler, 30% fielder;
  // a run out 85% to the fielder (the rest is the batters' mix-up, so nobody gets it).
  const bowlerShare = w => w === 'runOut' ? 0 : ['caught', 'stumped'].includes(w) ? 0.70 : 1;
  // A dropped catch still means the bowler created a chance: half his share of a caught wicket.
  const DROP_BOWLER_SHARE = 0.35, dropped = d => Boolean(d.fielding && d.fielding.kind === 'droppedCatch');
  const walk = fn => match.innings.forEach((inn, index) => { let legal = 0, score = 0, wickets = 0; inn.events.forEach(e => { const d = e.delivery; fn(e, d, index, legal, score, wickets); score += d.batRuns + d.extraRuns + d.noBallByes; if (d.wicket) wickets++; if (!['wide', 'noBall'].includes(d.extra)) legal++; }); });
  // A dismissal costs the batter less the more runs they had already made (an early duck wastes the most; out for 30+
  // costs 30% of the wicket).
  const outCost = (v, faced) => v * setWeight_(faced);
  const runScale = Math.sqrt(RUN_REFERENCE_ / par);
  // Expectations from this match: what dismissals cost batters per ball faced, and what wickets paid bowlers per legal ball.
  // Balls faced so far by each batter decide how set they are; the survival credit is spread over balls faced on that same scale.
  let dismissalCost = 0, bowlerCredit = 0, setSum = 0; const facedSoFar = {};
  walk((e, d, index, legal, score, wickets) => {
    const key = index + ':', faced = id => facedSoFar[key + id] || 0, isFaced = d.extra !== 'wide';
    if (isFaced) setSum += setWeight_(faced(e.strikerID) + 1);
    if (d.dismissedPlayerID) { const v = wicketValue * resource(legal, wickets); dismissalCost += outCost(v, faced(d.dismissedPlayerID) + (d.dismissedPlayerID === e.strikerID && isFaced ? 1 : 0)); bowlerCredit += v * bowlerShare(d.wicket) * BOWLER_WICKET_WEIGHT_; }
    if (dropped(d)) bowlerCredit += wicketValue * resource(legal, wickets) * DROP_BOWLER_SHARE * BOWLER_WICKET_WEIGHT_;
    if (isFaced) facedSoFar[key + e.strikerID] = faced(e.strikerID) + 1;
  });
  match.innings.forEach(inn => (inn.retirements || []).filter(r => !r.hurt).forEach(r => { const before = inn.events.slice(0, r.afterBallCount), legalBefore = before.filter(x => !['wide', 'noBall'].includes(x.delivery.extra)).length; dismissalCost += outCost(wicketValue * resource(legalBefore, 0), before.filter(x => x.strikerID === r.playerID && x.delivery.extra !== 'wide').length); }));
  const survival = setSum ? dismissalCost / setSum : 0, wicketCharge = legalAll.length ? bowlerCredit / legalAll.length : 0;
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
  const ballsSoFar = {}, teamBowling = [], changeLog = [];
  walk((e, d, index, legal, score, wickets) => {
    const made = id => ballsSoFar[index + ':' + id] || 0;
    const inn = match.innings[index], leverage = leverageAt(index, score, legal, wickets);
    const isFaced = d.extra !== 'wide', isLegal = !['wide', 'noBall'].includes(d.extra), total = d.batRuns + d.extraRuns + d.noBallByes;
    const v = wicketValue * resource(legal, wickets);
    ledger[e.strikerID].peerStrikeRate = par * 100;
    // Batting: runs against par, plus the expected cost of getting out on every ball faced, minus the wicket's value when out.
    const setNow = setWeight_(made(e.strikerID) + (isFaced ? 1 : 0));
    let batting = (d.batRuns - (isFaced ? par : 0)) * runScale + (isFaced ? survival * setNow : 0);
    if (d.dismissedPlayerID === e.strikerID) batting -= outCost(v, made(e.strikerID) + (isFaced ? 1 : 0));
    // Against a replacement batter: he would have scored (1 − R) of par off this ball and got out (1 + R) times as often.
    const batOverReplacement = REPLACEMENT_ * d.batRuns * runScale;
    // Bowling: runs conceded against par, dot-ball pressure against this match's dot rate, and wickets against expectation.
    let bowling = ((isLegal ? concedePar : 0) - d.batRuns - (['wide', 'noBall'].includes(d.extra) ? d.extraRuns : 0)) * runScale;
    // Against a replacement bowler: he would have conceded (1 + R) of par and taken (1 − R) of the expected wickets.
    const bowlOverReplacement = isLegal ? REPLACEMENT_ * (concedePar * runScale + wicketCharge) : 0;
    if (isLegal) bowling += 0.18 * (1 + wickets / 10) * ((total ? 0 : 1) - dotRate) - wicketCharge;
    if (dropped(d)) bowling += v * DROP_BOWLER_SHARE * BOWLER_WICKET_WEIGHT_;
    if (d.dismissedPlayerID) {
      bowling += v * bowlerShare(d.wicket) * BOWLER_WICKET_WEIGHT_;
      // A non-striker run out costs that batter, not the striker.
      if (d.dismissedPlayerID !== e.strikerID && ledger[d.dismissedPlayerID]) ledger[d.dismissedPlayerID].battingVsAverage -= outCost(v, made(d.dismissedPlayerID)) * leverage;
    }
    if (isFaced) ballsSoFar[index + ':' + e.strikerID] = made(e.strikerID) + 1;
    // Each match stands alone: the situation weights a ball, the players' ratings don't.
    const batWeight = leverage, bowlWeight = leverage;
    ledger[e.strikerID].battingVsAverage += batting * batWeight; ledger[e.strikerID].battingOverReplacement += batOverReplacement * batWeight;
    if (isFaced) ledger[e.strikerID].ballsFaced++;
    ledger[e.bowlerID].bowlingVsAverage += bowling * bowlWeight; ledger[e.bowlerID].bowlingOverReplacement += bowlOverReplacement * bowlWeight;
    ledger[e.bowlerID].ballsBowled++;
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
      ledger[f.playerID].runsSaved += f.runsSaved;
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
    // Each match stands alone, so captain credit isn't weighted by the batter's rating either.
    const captainDifficulty = 1;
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
  // The result counts for captains. Each match stands alone, so the chance is taken as even: a win earns 5 × (1 − 0.5) = +2.5
  // and a loss costs 2 × 0.5 = −1 whoever the opponent (the captaincy rating still weighs the opponent). Formerly the chance was the
  // underdog. A loss costs only 2 × chance: about −1 against an even side, next to nothing as the underdog.
  if (match.status === 'completed' && match.innings.length === 2) {
    const first = totalRuns_(match.innings[0]), second = totalRuns_(match.innings[1]);
    const winner = second > first ? match.innings[1].battingTeamID : first > second ? match.innings[0].battingTeamID : null;
    const chanceA = 0.5;
    [[match.teamACaptainID, match.teamAID, chanceA], [match.teamBCaptainID, match.teamBID, 1 - chanceA]].forEach(([captain, teamID, chance]) => {
      if (!captain || !ledger[captain] || !winner) return;
      ledger[captain].captaincy += winner === teamID ? 5 * (1 - chance) : -2 * chance;
    });
  }
  // Retired out counts as a dismissal (at that moment's wicket value); retired hurt costs nothing.
  match.innings.forEach((inn, index) => (inn.retirements || []).filter(r => !r.hurt && ledger[r.playerID]).forEach(r => {
    const before = inn.events.slice(0, r.afterBallCount), legalBefore = before.filter(x => !['wide', 'noBall'].includes(x.delivery.extra)).length;
    const score = before.reduce((n, x) => n + x.delivery.batRuns + x.delivery.extraRuns + x.delivery.noBallByes, 0), down = before.filter(x => x.delivery.wicket).length;
    ledger[r.playerID].battingVsAverage -= outCost(wicketValue * resource(legalBefore, 0), before.filter(x => x.strikerID === r.playerID && x.delivery.extra !== 'wide').length) * leverageAt(index, score, legalBefore, down); ledger[r.playerID].ballsFaced++;
  }));
  // Hauls and milestones (see HAUL_BONUS_): counted per innings.
  match.innings.forEach(inn => {
    const wk = {}, made = {};
    inn.events.forEach(e => { const d = e.delivery; if (d.wicket && d.wicket !== 'runOut') wk[e.bowlerID] = (wk[e.bowlerID] || 0) + 1; made[e.strikerID] = (made[e.strikerID] || 0) + d.batRuns; });
    Object.entries(wk).forEach(([id, n]) => { if (ledger[id] && n > 2) ledger[id].bowlingOverReplacement += HAUL_BONUS_ * (n - 2); });
    Object.entries(made).forEach(([id, r]) => { if (ledger[id] && r >= 50) ledger[id].battingOverReplacement += MILESTONE_BONUS_ * (r >= 100 ? 2 : 1); });
  });
  Object.values(ledger).forEach(i => { i.batting = i.battingVsAverage + i.battingOverReplacement; i.bowling = i.bowlingVsAverage + i.bowlingOverReplacement; });
  Object.values(ledger).forEach(i => { i.total = i.batting + i.bowling + i.fielding + i.captaincy; });
  const counts = consensusCounts_(match);
  Object.values(ledger).forEach(i => { const x = counts[i.id] || {}; i.matchScore = i.total + Object.entries(CONSENSUS_).reduce((n, [k, w]) => n + w * (x[k] || 0), 0); });
  return Object.values(ledger).sort((a, b) => b.total - a.total || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
// Match score: what picks Man of the Match (and Fighter of the Match). Impact says what a performance was worth; award
// voters also weigh the visible numbers. So match score = impact + these credits (impact points per unit), learned from
// the official Player of the Match in 585 IPL matches (2018–2026), with every season held out in turn while the others
// set the weights: agreement rose from 71.1% (impact alone) to 73.7–74.4%. Death overs are the last quarter of the
// innings, the top order the first four batters in. Some credits are corrections to impact rather than values of their
// own: impact already lifts runs in low-scoring games and voters lift them less, so share of team runs comes out below
// zero; impact already pays a late wicket less and voters discount it further. Win-probability added, finishing a chase,
// maidens, dot balls and catches were tried and didn't help reliably. Match score is for awards only: ratings and career use impact.
const CONSENSUS_ = { runs: 9.5, sixes: 3.24, fifty: 5.14, wickets: 14.74, economy: 6.77, stumpings: 6.23, deathWickets: -4.91, topOrderWickets: 2.94, shareOfTeamRuns: -7.21 };
function consensusCounts_(match) {
  const illegal = d => d.extra === 'wide' || d.extra === 'noBall', all = match.innings.flatMap(i => i.events);
  const legalN = all.filter(e => !illegal(e.delivery)).length, runsAll = all.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + (e.delivery.noBallByes || 0), 0);
  const matchEconomy = legalN ? runsAll * 6 / legalN : 0, deathFrom = Math.floor(0.75 * (match.oversLimit || 20));
  const c = {}, get = id => c[id] || (c[id] = { runs: 0, sixes: 0, conceded: 0, legal: 0, wickets: 0, stumpings: 0, deathWickets: 0, topOrderWickets: 0, share: 0 });
  match.innings.forEach(inn => {
    const order = [], teamRuns = inn.events.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + (e.delivery.noBallByes || 0), 0);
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
function totalRuns_(i) { return i.events.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + e.delivery.noBallByes, 0); }
function explanation_(impact, match, names, ratings) {
  const parts = [], innings = match.innings;
  if (impact.ballsFaced) {
    const inn = innings.find(i => (i.battingTeamID === match.teamAID ? match.teamAPlayers : match.teamBPlayers).includes(impact.id));
    if (inn) { const e = inn.events.filter(e => e.strikerID === impact.id); const vsAvg = impact.battingVsAverage === undefined ? impact.batting : impact.battingVsAverage; parts.push((vsAvg > 1.5 ? 'above-par batting' : vsAvg < -1.5 ? 'below-par batting' : 'steady batting') + ' (' + e.reduce((n,e)=>n+e.delivery.batRuns,0) + ' off ' + e.filter(e=>e.delivery.extra!=='wide').length + ', SR ' + (100*e.reduce((n,e)=>n+e.delivery.batRuns,0)/Math.max(1,e.filter(e=>e.delivery.extra!=='wide').length)).toFixed(1) + ')'); }
  }
  if (impact.ballsBowled) {
    const inn = innings.find(i => (i.bowlingTeamID === match.teamAID ? match.teamAPlayers : match.teamBPlayers).includes(impact.id));
    if (inn) {
      const e = inn.events.filter(e=>e.bowlerID===impact.id), wk = e.filter(e=>e.delivery.wicket&&e.delivery.wicket!=='runOut');
      const bowlVsAvg = impact.bowlingVsAverage === undefined ? impact.bowling : impact.bowlingVsAverage; let text = (bowlVsAvg > 1.5 ? 'strong bowling' : bowlVsAvg < -1.5 ? 'expensive bowling' : 'steady bowling') + ' (' + wk.length + '/' + e.reduce((n,e)=>n+e.delivery.batRuns+(['wide','noBall'].includes(e.delivery.extra)?e.delivery.extraRuns:0),0) + ')';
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

const ANALYTICS_VERSION = "c3f2aebf";
export { BCC, ANALYTICS_VERSION, validateState_, validCheck_, validText_, validInteger_, validUnique_, validatePlayer_, validateTeam_, validateMatch_, publicMatch_, publicDelivery_, forRole_, constantEqual_, validID_, validToken_, fail_, season_, seasonStart_, seasonMatch_, seasonOrder_, impacts_, explanation_, winCurve_, preMatchChance_, ratingsBefore_ };
