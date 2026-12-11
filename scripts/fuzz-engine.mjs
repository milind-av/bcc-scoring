// Engine fuzzer: random matches driven the way the UI drives the engine, with invariants after every step.
//   node scripts/fuzz-engine.mjs [matches=2000] [seed=1]      (TRACE=1 prints the actions that led to each finding)
// Run `node scripts/build-worker.cjs` first: the server-side checks come from the built worker.
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');
const E = createRequire(import.meta.url)(root + '/backend/web/engine.js');
const S = await import(root + '/backend/worker/shared.mjs');
const N = +(process.argv[2] || 2000), SEED = +(process.argv[3] || 1);
let seed = SEED; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1)), pick = a => a[Math.floor(rnd() * a.length)], chance = p => rnd() < p;
const clone = v => JSON.parse(JSON.stringify(v)), same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const findings = new Map(), stats = { matches: 0, steps: 0, completed: 0, undo: 0, rescoreOK: 0, rescoreRefused: 0, repBat: 0, repBowl: 0, injured: 0, retire: 0, deadlock: 0, ties: 0, stuckBatters: 0 };
let trace = [], bad = false;
function report(kind, detail, ctx) { const f = findings.get(kind) || { n: 0, first: detail, ctx, trace: trace.slice(-28) }; f.n++; findings.set(kind, f); if (!/^NOTE|^DEADLOCK/.test(kind)) bad = true; }

const players = Array.from({ length: 40 }, (_, k) => ({ id: 'P' + String(k).padStart(2, '0'), name: 'Player ' + k, phone: '', specialty: 'All-rounder' }));
const base = () => ({ revision: 0, players, teams: [{ id: 'TA', name: 'Alpha', shortName: 'ALP', color: '167D62', playerIDs: players.slice(0, 20).map(p => p.id) }, { id: 'TB', name: 'Beta', shortName: 'BET', color: 'D98C35', playerIDs: players.slice(20).map(p => p.id) }], matches: [] });
const teamName = id => id === 'TA' ? 'Alpha' : 'Beta';

function randomDelivery(m, i) {
  const kind = rnd(), d = {};
  if (kind < 0.62) d.batRuns = pick([0, 0, 0, 1, 1, 1, 2, 3, 4, 4, 6]);
  else if (kind < 0.72) { d.extra = 'wide'; d.extraRuns = pick([1, 1, 1, 2, 3, 5]); }
  else if (kind < 0.80) { d.extra = 'noBall'; d.extraRuns = 1; if (chance(0.5)) d.batRuns = pick([1, 2, 4, 6]); else if (chance(0.3)) { d.noBallByes = pick([1, 2, 4]); d.noBallLegByes = chance(0.5); } }
  else if (kind < 0.86) { d.extra = pick(['bye', 'legBye']); d.extraRuns = pick([1, 1, 2, 4]); }
  else { // wicket
    const w = pick(['bowled', 'caught', 'caught', 'lbw', 'runOut', 'runOut', 'stumped', 'hitWicket']);
    d.wicket = w; d.dismissedPlayerID = w === 'runOut' && chance(0.4) ? i.nonStrikerID : i.strikerID;
    const field = E.roster(m, i.bowlingTeamID);
    if (w === 'runOut') { if (chance(0.5)) d.batRuns = pick([1, 2]); if (chance(0.2)) { d.extra = 'wide'; d.extraRuns = pick([1, 2]); d.batRuns = 0; } if (chance(0.7)) d.fielding = { playerID: pick(field), kind: 'runOut' }; }
    if (w === 'caught' && chance(0.85)) d.fielding = { playerID: pick(field), kind: pick(['catchTaken', 'catchTaken', 'brilliantCatch']) };
    if (w === 'stumped') { if (chance(0.3)) { d.extra = 'wide'; d.extraRuns = 1; } const k = E.keeperID(i); if (k && chance(0.8)) d.fielding = { playerID: k, kind: 'stumping' }; }
    if (w === 'hitWicket' && chance(0.2)) { d.extra = 'wide'; d.extraRuns = 1; }
  }
  if (!d.wicket && !d.fielding && chance(0.22)) { const k = pick(['droppedCatch', 'stop', 'brilliantStop', 'misfield']), bad = k === 'droppedCatch' || k === 'misfield'; d.fielding = { playerID: pick(E.roster(m, i.bowlingTeamID)), kind: k, runsSaved: bad ? 0 : int(0, 6), runsCost: bad ? int(0, 6) : 0 }; if (chance(0.3)) d.captainCredit = { fieldPlacement: true }; stats.fielding = (stats.fielding || 0) + 1; }
  if (d.wicket && d.fielding && chance(0.4)) d.captainCredit = { fieldPlacement: true };
  return d;
}

function invariants(m, state, where) {
  const ctx = where;
  try { S.validateState_(state); } catch (e) { report('SERVER REJECTS: ' + e.message, where, ctx); }
  // The match list shows summaries: their score and "need X from Y" must agree with the whole match.
  const sum = E.summary(m), need = E.summaryNeed(sum), cur = E.currentInnings(m);
  if (JSON.stringify(sum.score) !== JSON.stringify(m.innings.map(i => [i.battingTeamID, E.runs(i), E.wickets(i), E.legalBalls(i)]))) report('summary score differs', JSON.stringify(sum.score), ctx);
  if (need && (need.runs !== E.runsRequired(m) || need.balls !== E.ballsRemaining(m))) report('summary need differs', JSON.stringify(need) + ' vs ' + E.runsRequired(m) + '/' + E.ballsRemaining(m), ctx);
  if (E.summaryWinner(sum) !== E.winnerID(m)) report('summary winner differs', String(E.summaryWinner(sum)), ctx);
  m.innings.forEach((i, n) => {
    const bat = E.roster(m, i.battingTeamID), bowl = E.roster(m, i.bowlingTeamID), R = E.runs(i), legal = E.legalBalls(i);
    const batSum = bat.reduce((s, id) => s + E.batting(i, id).runs, 0);
    if (batSum + E.extras(i) !== R) report('runs != batters + extras', `${batSum}+${E.extras(i)} vs ${R}`, ctx);
    const bw = bowl.map(id => E.bowling(i, id)), unch = i.events.reduce((s, e) => s + (['bye', 'legBye'].includes(e.delivery.extra) ? e.delivery.extraRuns : 0) + e.delivery.noBallByes, 0);
    if (bw.reduce((s, x) => s + x.balls, 0) !== legal) report('bowler balls != legal balls', where, ctx);
    if (bw.reduce((s, x) => s + x.runs, 0) + unch !== R) report('bowler runs + byes != total', where, ctx);
    if (legal > m.oversLimit * 6) report('more balls than the overs limit', where, ctx);
    const wk = E.wickets(i), cur = n === m.innings.length - 1;
    const maxW = Math.max(1, bat.length - 1);
    if (wk > maxW) report('more wickets than batters allow', `${wk}>${maxW}`, ctx);
    if (cur && m.status === 'live') {
      if (wk >= maxW) report('live with all wickets down', where, ctx);
      if (legal >= m.oversLimit * 6) report('live with overs finished', where, ctx);
      if (n === 1 && R > E.runs(m.innings[0])) report('live after target reached', where, ctx);
      const out = E.dismissedIDs(i);
      for (const [end, id] of [['striker', i.strikerID], ['non-striker', i.nonStrikerID]]) {
        if (!id) continue;
        if (!bat.includes(id)) report(end + ' not in batting side', where, ctx);
        if (out.has(id)) report(end + ' is already out', where, ctx);
        const last = i.retirements.filter(r => r.playerID === id).pop();
        if (last && last.hurt && !last.returned) report(end + ' is retired hurt but at the crease', where, ctx);
      }
      if (i.strikerID && i.strikerID === i.nonStrikerID) report('same batter at both ends', where, ctx);
      if (i.bowlerID && !bowl.includes(i.bowlerID)) report('bowler not in fielding side', where, ctx);
      if (i.bowlerID && i.bowlerID === E.keeperID(i)) report('bowler is the keeper', where, ctx);
    }
    // No bowler starts an over straight after finishing the previous one.
    const ol = E.overList(i);
    ol.forEach(o => { if (o.over > 0 && o.first > 0 && o.balls && i.events[o.first].bowlerID === i.events[o.first - 1].bowlerID) report('bowler bowled consecutive overs', 'over ' + (o.over + 1) + ' ' + where, ctx); });
    try { bat.concat(bowl).forEach(id => E.statLine(m, id)); i.events.forEach(e => E.label(e.delivery)); E.currentOver(i); } catch (e) { report('display helper threw: ' + e.message, where, ctx); }
    if (n === 1 && m.status === 'completed') {
      const a = E.runs(m.innings[0]), w = E.winnerID(m), res = E.result(m, teamName);
      if ((R > a) !== (w === i.battingTeamID) || (a > R) !== (w === m.innings[0].battingTeamID)) report('winner disagrees with scores', res, ctx);
      if (!/won by ([2-9]|[1-9]\d+) (runs|wickets)$|won by 1 (run|wicket)$|Match tied/.test(res)) report('odd result text', res, ctx);
    }
  });
}

function playMatch(k) {
  const state = base(), sizeA = pick([2, 3, 5, 8, 11, 11, 11, 13, 15]), sizeB = pick([2, 3, 5, 8, 11, 11, 11, 13, 15]), overs = pick([1, 2, 3, 4, 5, 6, 8, 10, 15, 20, 20, 22, 25]);
  const A = state.teams[0].playerIDs.slice(0, sizeA), B = state.teams[1].playerIDs.slice(0, sizeB);
  let m = E.newMatch({ title: 'Fuzz ' + k, venue: 'Ground', oversLimit: overs, teamA: state.teams[0], teamB: state.teams[1], battingFirstTeamID: pick(['TA', 'TB']), teamAPlayers: A, teamBPlayers: B, teamACaptainID: chance(0.7) ? pick(A) : undefined, teamBCaptainID: chance(0.7) ? pick(B) : undefined });
  m.date = 1700000000 + k * 86400; state.matches.push(m);
  const tag = what => `match ${k} seed ${SEED} [${m.teamAPlayers.length}v${m.teamBPlayers.length}, ${overs} ov] ${what}`;
  const check = what => { state.matches[0] = m; invariants(m, state, tag(what)); };
  // Apply a mutation the way the app does: on a clone, replacing the match only when it succeeds.
  const apply = (what, fn, expectOK) => { const work = clone(m); const ci = E.currentInnings(m); trace.push(what + (ci ? ` [${E.overs(E.legalBalls(ci))} ov, ev ${ci.events.length}, bowler ${ci.bowlerID}, keeper ${E.keeperID(ci)}]` : '')); try { fn(work); } catch (e) { if (!(e instanceof E.ScoringError)) report('CRASH in ' + what + ': ' + e.message, tag(what)); else if (expectOK) report('unexpected refusal in ' + what + ': ' + e.message, tag(what)); return false; } m = work; stats.steps++; check(what); return true; };
  let guard = 0; trace = []; bad = false;
  while (m.status !== 'completed' && guard++ < 4000 && !bad) {
    const i = E.currentInnings(m);
    if (m.status === 'scheduled' || m.status === 'inningsBreak') {
      const bat = m.innings.length === 0 ? m.battingFirstTeamID : E.otherTeam(m, m.battingFirstTeamID), br = E.roster(m, bat), fr = E.roster(m, E.otherTeam(m, bat));
      if (m.status === 'scheduled' && chance(0.6)) { const w = pick(['TA', 'TB']), d = pick(['bat', 'field']); apply('setToss ' + w + ' ' + d, x => E.setToss(x, w, d, teamName), true); continue; }
      const s = pick(br), n = pick(br.filter(x => x !== s));
      if (!apply('beginInnings', w => E.beginInnings(w, s, n, pick(fr)), true)) break;
      // Probe: undo right after a retirement at the very start of the second innings must not touch the first innings.
      if (m.innings.length === 2 && chance(0.15)) {
        const snap = clone(m), w = clone(m);
        try { E.retire(w, w.innings[1].strikerID, true); E.undo(w); if (!same(w, snap)) report('undo of a retirement before the first ball of innings 2 changes more than the retirement', `innings ${w.innings.length} (was 2), first-innings balls ${w.innings[0].events.length} (was ${snap.innings[0].events.length})`, tag('retire+undo')); } catch (e) { report('retire+undo at start of innings 2 threw: ' + e.message, tag('retire+undo')); }
      }
      if (chance(0.5)) { const kp = pick(fr.filter(x => x !== E.currentInnings(m).bowlerID)); if (kp) apply('changeKeeper', w => E.changeKeeper(w, kp), true); }
      continue;
    }
    // Fill the crease.
    if (!i.strikerID || !i.nonStrikerID) {
      const out = E.dismissedIDs(i), avail = E.roster(m, i.battingTeamID).filter(id => !out.has(id) && id !== i.strikerID && id !== i.nonStrikerID);
      if (!avail.length) { stats.stuckBatters++; report('NOTE innings needs a manual end: no batter left but not all out', `wickets ${E.wickets(i)}/${E.maxWickets(m)}`, tag('no batter')); apply('endInnings', w => E.endInnings(w), true); continue; }
      apply('selectBatter', w => E.selectBatter(w, pick(avail), !i.strikerID), true); continue;
    }
    if (!i.bowlerID) {
      const fr = E.roster(m, i.bowlingTeamID), ok = fr.filter(id => { try { E.selectBowler(clone(m), id); return true; } catch (e) { return false; } });
      if (!ok.length) {
        // Would changing the keeper free someone up? (the UI lets the scorer do that)
        const kp = E.keeperID(i); let freed = false;
        if (kp) { const other = fr.find(id => id !== kp); if (other) { const w = clone(m); try { E.changeKeeper(w, other); E.selectBowler(w, kp); freed = true; m = w; stats.steps++; check('keeper swap to free a bowler'); } catch (e) { /* still stuck */ } } }
        if (!freed) { stats.deadlock++; report('DEADLOCK no bowler may bowl the next over' + ((i.bowlerChanges || []).length ? ' (after an injury replacement)' : fr.length <= 2 ? ' (two fielders)' : ' (PLAIN)'), `${fr.length} fielders, ${overs} overs, over ${Math.floor(E.legalBalls(i) / 6) + 1}, bowled ${JSON.stringify(E.bowlerOvers(i))}, limit ${JSON.stringify(E.bowlingLimit(m, i))}`, tag('no bowler')); apply('endInnings', w => E.endInnings(w), true); }
        continue;
      }
      { const nb = pick(ok); apply('selectBowler ' + nb, w => E.selectBowler(w, nb), true); } continue;
    }
    const r = rnd();
    if (r < 0.80) {
      const d = randomDelivery(m, i), before = clone(m);
      if (apply('score ' + JSON.stringify(d), w => E.score(w, d))) {
        const w = clone(m); try { E.undo(w); stats.undo++; if (!same(w, before)) report('undo does not restore the state before the ball', JSON.stringify(d), tag('score+undo')); } catch (e) { report('undo threw: ' + e.message, tag('undo')); }
      }
    } else if (r < 0.83) apply('swapStrike', w => E.swapStrike(w), true);
    else if (r < 0.85) { const c = E.roster(m, i.bowlingTeamID).filter(x => x !== i.bowlerID); if (c.length) { const kp = pick(c); apply('changeKeeper ' + kp, w => E.changeKeeper(w, kp), true); } }
    else if (r < 0.87) {
      const before = clone(m), who = chance(0.5) ? i.strikerID : i.nonStrikerID;
      if (apply('retire', w => E.retire(w, who, chance(0.6)), true)) { stats.retire++; const w = clone(m); try { E.undo(w); if (!same(w, before)) report('undo does not restore the state before a retirement', '', tag('retire+undo')); } catch (e) { report('undo of retirement threw: ' + e.message, tag('undo')); } }
    } else if (r < 0.89) {
      const before = clone(m), c = E.roster(m, i.bowlingTeamID).filter(x => x !== i.bowlerID);
      const nb = c.length ? pick(c) : null; if (nb && apply('injuredBowler ' + nb, w => E.injuredBowler(w, nb))) { stats.injured++; const w = clone(m); try { E.undo(w); if (!same(w, before)) report('undo does not restore the state before an injury replacement', '', tag('injured+undo')); } catch (e) { report('undo of injury replacement threw: ' + e.message, tag('undo')); } }
    } else if (r < 0.93) { if (E.canUndo(m)) apply('undo', w => E.undo(w), true); }
    else if (r < 0.962 && i.events.length && E.firstFixable(i) < i.events.length) {
      const from = E.firstFixable(i), idx = int(from, i.events.length - 1), old = i.events[idx], nd = randomDelivery(m, { strikerID: old.strikerID, nonStrikerID: old.nonStrikerID, bowlingTeamID: i.bowlingTeamID, keeperChanges: i.keeperChanges });
      if (old.delivery.wicket) { nd.wicket = nd.wicket || old.delivery.wicket; nd.dismissedPlayerID = old.delivery.dismissedPlayerID; } else { delete nd.wicket; delete nd.dismissedPlayerID; if (nd.fielding && ['catchTaken', 'brilliantCatch', 'runOut', 'stumping'].includes(nd.fielding.kind)) delete nd.fielding; }
      const work = clone(m), snap = clone(m);
      trace.push('rescore ev ' + idx + ' ' + JSON.stringify(old.delivery) + ' => ' + JSON.stringify(nd)); try { E.rescore(work, old.id, nd); m = work; stats.rescoreOK++; stats.steps++; check('rescore ball ' + idx); if (m.innings[m.innings.length - 1].events.length !== snap.innings[snap.innings.length - 1].events.length) report('rescore changed the number of balls', '', tag('rescore')); }
      catch (e) { if (!(e instanceof E.ScoringError)) report('CRASH in rescore: ' + e.message, tag('rescore')); else { stats.rescoreRefused++; if (!same(work, snap)) report('refused rescore still changed the match', e.message, tag('rescore')); } }
    } else if (r < 0.974) {
      const used = E.battersSoFar(i), free = E.roster(m, i.battingTeamID).filter(x => !used.includes(x));
      if (free.length && apply('replaceBatter', w => E.replaceBatter(w, pick(used), pick(free)), true)) stats.repBat++;
    } else if (r < 0.984) {
      const ol = E.overList(i); if (ol.length) { const o = pick(ol); const nb = pick(E.roster(m, i.bowlingTeamID)); if (apply('replaceOverBowler over ' + o.over + ' (' + o.bowlerID + ') -> ' + nb, w => E.replaceOverBowler(w, o.over, nb))) stats.repBowl++; }
    } else if (r < 0.991) {
      // Someone turns up late, or an unused player drops out.
      const pool = state.teams.flatMap(t => t.playerIDs).filter(id => !m.teamAPlayers.includes(id) && !m.teamBPlayers.includes(id)), took = E.participants(m), sideA = chance(0.5), cur = sideA ? m.teamAPlayers : m.teamBPlayers;
      const mine = pool.filter(id => state.teams[sideA ? 0 : 1].playerIDs.includes(id)), idle = cur.filter(id => !took.has(id) && id !== m.teamACaptainID && id !== m.teamBCaptainID);
      const next = chance(0.6) && mine.length && cur.length < 30 ? cur.concat([pick(mine)]) : idle.length && cur.length > 2 ? cur.filter(id => id !== idle[0]) : cur;
      if (next !== cur && apply('setSquads ' + (sideA ? 'A' : 'B') + ' ' + cur.length + '→' + next.length, w => E.setSquads(w, sideA ? next : w.teamAPlayers, sideA ? w.teamBPlayers : next))) stats.squads = (stats.squads || 0) + 1;
    } else if (r < 0.9985) {
      const took = [...E.participants(m)]; if (took.length) { const from = pick(took), side = m.teamAPlayers.includes(from) ? m.teamAPlayers : m.teamBPlayers, to = pick(side.filter(id => id !== from));
        const runsBefore = m.innings.map(x => E.runs(x) + '/' + E.wickets(x)).join(' ');
        if (to && apply('transferRecord ' + from + ' -> ' + to, w => E.transferRecord(w, from, to))) { stats.transfers = (stats.transfers || 0) + 1; if (E.participants(m).has(from)) report('transfer left something recorded for the old player', '', tag('transfer')); if (m.innings.map(x => E.runs(x) + '/' + E.wickets(x)).join(' ') !== runsBefore) report('transfer changed the score', '', tag('transfer')); } }
    } else apply('endInnings', w => E.endInnings(w), true);
  }
  if (bad) return;
  if (m.status !== 'completed') { report('match never finished', '', tag('loop')); return; }
  stats.completed++; if (!E.winnerID(m)) stats.ties++;
  // Analytics must cope with anything the engine can produce.
  try {
    const season = S.season_(state), a = season.matches[m.id];
    if (!a) report('season has no analysis for a completed match', '', tag('season'));
    else {
      a.impacts.forEach(x => ['total', 'batting', 'bowling', 'fielding', 'captaincy'].forEach(f => { if (!Number.isFinite(x[f])) report('impact not a number: ' + f, String(x[f]), tag('impacts')); }));
      Object.values(season.ratings).forEach(x => ['batting', 'bowling', 'fielding', 'captaincy', 'career', 'form'].forEach(f => { if (!Number.isFinite(x[f]) || x[f] < 1 || x[f] > 99) report('rating out of range (1–99): ' + f, String(x[f]), tag('ratings')); }));
      // Ratings are running totals: each moves the way the match went for that player.
      const sgn = v => Math.abs(v) < 1e-12 ? 0 : Math.sign(v);
      a.changes.forEach(c => [['career', 'careerTotal'], ['batting', 'battingCredit'], ['bowling', 'bowlingCredit'], ['captaincy', 'captaincyCredit']].forEach(([r, t]) => { if (sgn(c.after[r] - c.before[r]) !== sgn(c.after[t] - c.before[t])) report('RATINGS ' + r + ' moved against the match', c.id, tag('ratings')); }));
      const names = Object.fromEntries(players.map(p => [p.id, p.name]));
      a.impacts.forEach(x => { const t = S.explanation_(x, m, names, season.ratings); if (/NaN|undefined|Infinity/.test(JSON.stringify(t))) report('explanation contains NaN/undefined', JSON.stringify(t).slice(0, 200), tag('explanation')); });
      const curve = S.winCurve_(m, S.ratingsBefore_(season, m)); if (/NaN|null/.test(JSON.stringify(curve)) && JSON.stringify(curve).includes('NaN')) report('win curve has NaN', '', tag('winCurve'));
      const pm = S.preMatchChance_(m, S.ratingsBefore_(season, m)); if (!(pm >= 0.1 && pm <= 0.9)) report('pre-match chance out of range', String(pm), tag('preMatch'));
      players.slice(0, 3).forEach(p => E.careerStats(state.matches, p.id));
      // Awards: each goes to someone who earned it by the award's own rule.
      const aw = E.awards(m, a.impacts), win = E.winnerID(m), sideOf = id => m.teamAPlayers.includes(id) ? m.teamAID : m.teamBID, I = id => a.impacts.find(x => x.id === id);
      const faced = id => m.innings.reduce((n, i) => n + E.batting(i, id).balls, 0), bowled = id => m.innings.some(i => i.events.some(e => e.bowlerID === id));
      const involved = x => faced(x.id) > 0 || bowled(x.id) || x.fieldingChances > 0 || m.innings.some(i => i.retirements.some(r => r.playerID === x.id));
      const squad = new Set([...m.teamAPlayers, ...m.teamBPlayers]), get = k => aw.find(w => w.key === k);
      a.impacts.forEach(x => { if (Math.abs(x.total - (x.batting + x.bowling + x.fielding + x.captaincy)) > 1e-6) report('AWARDS impact total != batting + bowling + fielding + captaincy', '', tag('impacts')); if (!squad.has(x.id)) report('AWARDS impact for someone not in the match', x.id, tag('impacts')); });
      if (a.impacts.some((x, k) => k && x.total > a.impacts[k - 1].total + 1e-9)) report('AWARDS impacts not sorted best first', '', tag('impacts'));
      aw.forEach(w => { if (!squad.has(w.id) || !I(w.id)) report('AWARDS award to someone not in the match', w.title, tag('awards')); else if (!involved(I(w.id))) report('AWARDS award to a player who did nothing', w.title + ' ' + w.id, tag('awards')); });
      const mom = get('mom'), bt = get('batter'), bw = get('bowler'), fi = get('fighter'), sk = get('striker');
      if (a.impacts.some(involved) && !mom && (!win || a.impacts.some(x => involved(x) && sideOf(x.id) === win))) report('AWARDS no Man of the Match', '', tag('awards'));
      if (mom && win && sideOf(mom.id) !== win) report('AWARDS Man of the Match from the losing side', '', tag('awards'));
      // Man of the Match goes by match score (impact plus the counts award voters weigh), which must be finite.
      const awardScore = x => x.matchScore === undefined ? x.total : x.matchScore;
      if (a.impacts.some(x => !Number.isFinite(awardScore(x)))) report('AWARDS match score is not a number', '', tag('impacts'));
      if (mom && a.impacts.some(x => involved(x) && (!win || sideOf(x.id) === win) && awardScore(x) > awardScore(I(mom.id)) + 1e-9)) report('AWARDS Man of the Match is not the top involved player of the winning side', '', tag('awards'));
      if (bt && (!faced(bt.id) || a.impacts.some(x => faced(x.id) && x.batting > I(bt.id).batting + 1e-9))) report('AWARDS Batter of the Match is not the best batting impact among those who batted', '', tag('awards'));
      if (bw && (!bowled(bw.id) || a.impacts.some(x => bowled(x.id) && x.bowling > I(bw.id).bowling + 1e-9))) report('AWARDS Bowler of the Match is not the best bowling impact among those who bowled', '', tag('awards'));
      if (fi && (!win || sideOf(fi.id) === win)) report('AWARDS Fighter is not from the losing side', '', tag('awards'));
      if (!fi && win && a.impacts.some(x => involved(x) && sideOf(x.id) !== win)) report('AWARDS no Fighter though the losing side had players involved', '', tag('awards'));
      if (sk && faced(sk.id) < 5) report('AWARDS Striker faced fewer than 5 balls', '', tag('awards'));
      const named = aw.filter(w => w.key !== 'top').map(w => w.id); if (aw.filter(w => w.key === 'top').some(w => named.includes(w.id))) report('AWARDS a Top performer already holds another award', '', tag('awards'));
      [mom, bt, bw].forEach(w => { if (w && !w.stats && (faced(w.id) || bowled(w.id) || m.innings.some(i => i.events.some(e => e.delivery.fielding && e.delivery.fielding.playerID === w.id && e.delivery.fielding.kind !== 'misfield')))) report('AWARDS award with an empty stat line', w.title, tag('awards')); });
      aw.filter(w => w.key === 'top').forEach(w => { if (!(I(w.id).total > 0)) report('AWARDS Top performer with zero or negative impact', '', tag('awards')); });
      stats.awards = (stats.awards || 0) + aw.length;
      const pub = S.publicMatch_(m); pub.innings.forEach((pi, n) => { if (E.runs(pi) !== E.runs(m.innings[n]) || E.wickets(pi) !== E.wickets(m.innings[n])) report('public scorecard total differs', '', tag('public')); });
    }
  } catch (e) { report('ANALYTICS CRASH: ' + e.message, (e.stack || '').split('\n')[1] || '', tag('analytics')); }
}
for (let k = 0; k < N; k++) { stats.matches++; try { playMatch(k); } catch (e) { report('FUZZER CRASH: ' + e.message, (e.stack || '').split('\n').slice(1, 3).join(' | '), 'match ' + k); } }
console.log(JSON.stringify(stats));
if (!findings.size) console.log('no findings');
[...findings].sort((a, b) => b[1].n - a[1].n).forEach(([kind, f]) => console.log(`\n[${f.n}×] ${kind}\n     first: ${f.ctx}\n     detail: ${f.first}` + (process.env.TRACE && !/^NOTE|^DEADLOCK/.test(kind) ? '\n       ' + f.trace.join('\n       ') : '')));
