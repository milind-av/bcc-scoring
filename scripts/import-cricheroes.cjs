#!/usr/bin/env node
// Imports an old match from CricHeroes pages the user saved themselves (CricHeroes blocks automated
// fetching). Each innings' commentary page is replayed ball by ball through the web app's own scoring
// engine, so the result is an ordinary BCC match: same strike, free-hit and validation rules as live
// scoring. The result is checked against the scorecard figures in the match config before anything is saved.
//
//   node scripts/import-cricheroes.cjs "docs/Old Matches/match 1.json"          # dry run: summary + checks
//   node scripts/import-cricheroes.cjs "docs/Old Matches/match 1.json" --save   # add it to the live club
//   node scripts/import-cricheroes.cjs "docs/Old Matches/match 1.json" --save --update   # replace it after a config fix
//
// The config names the commentary files, teams, squads, batting orders, keepers, captains, CricHeroes →
// club name fixes, and the scorecard figures to verify against. Credentials come from .env.
const fs = require('node:fs'), path = require('node:path');
const root = path.join(__dirname, '..');
const E = require(root + '/backend/web/engine.js');

// ---------- Commentary parsing ----------
function pageLines(file) {
  let s = fs.readFileSync(file, 'utf8');
  s = s.replace(/<(script|style|svg|noscript)[^>]*>[\s\S]*?<\/\1>/g, '');
  s = s.replace(/<(br|\/div|\/tr|\/p|\/li|\/h\d|\/td|\/th|\/span)[^>]*>/g, '\n').replace(/<[^>]+>/g, '');
  const txt = s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ');
  return txt.split('\n').map(l => l.trim()).filter(Boolean);
}
const KINDS = { 'Bowled': 'bowled', 'Caught out': 'caught', 'Caught behind': 'caught', 'Caught and bowled': 'caught', 'LBW': 'lbw', 'Run out': 'runOut', 'Stumped': 'stumped', 'Hit wicket': 'hitWicket',
  'Caught out by sub': 'caught', 'Caught behind by sub': 'caught', 'Run out by sub': 'runOut' };   // "by sub": a substitute fielder
// Deliveries oldest first, plus CricHeroes' own runs per over (to cross-check the parse).
function parseCommentary(file) {
  const t = pageLines(file), balls = [], overs = {}, summaries = [], cards = [];
  t.forEach((l, k) => {
    const o = /^END OF OVER (\d+)$/.exec(l);
    if (o) {
      overs[+o[1]] = +/^(\d+) Runs/.exec(t[k + 1])[1];
      // Then up to two batters ("Name*" / "R (B)") and two bowlers ("Name" / "O - M - R - W") as CricHeroes counts them.
      const sum = { over: +o[1], bat: [], bowl: [] };
      for (let j = k + 2; j < k + 12 && j + 1 < t.length; j += 2) {
        const v = t[j + 1], bm = /^(\d+) \((\d+)\)$/.exec(v), wm = /^([\d.]+) - (\d+) - (\d+) - (\d+)$/.exec(v);
        if (bm) sum.bat.push({ name: t[j].replace(/\*$/, ''), runs: +bm[1], balls: +bm[2] });
        else if (wm) sum.bowl.push({ name: t[j], fig: wm[1].replace(/\.0$/, '') + '-' + wm[2] + '-' + wm[3] + '-' + wm[4] });
        else break;
      }
      summaries.push(sum);
    }
    const m = /^(.+?) to (.+?), (.+)$/.exec(l);
    if (!m || !/^\d+\.\d$/.test(t[k - 1] || '')) return;
    const [, bowler, striker, r] = m, d = { ball: t[k - 1], bowler, striker, raw: r, extra: 'none', batRuns: 0, extraRuns: 0, noBallByes: 0, wicket: null, fielder: null, out: null };
    // "no run, RETIRED HURT" is not a delivery: CricHeroes logs a retirement as its own row, numbered like the
    // ball that follows it. The row names the striker, not always the batter who left (see buildMatch).
    if (/^no run, RETIRED (HURT|OUT)\b/i.test(r)) { balls.push({ ball: t[k - 1], retireMark: true, named: striker, hurt: /HURT/i.test(r) }); return; }
    const nb = r.includes('(no ball)'), runs = (/(\d+) runs?/.exec(r) || [])[1];
    if (nb) { d.extra = 'noBall'; d.extraRuns = 1; }
    if (/\bwide\b/.test(r)) { d.extra = 'wide'; const w = /(\d+) wides?/.exec(r); d.extraRuns = w ? +w[1] : 1; const x = /wide, (\d+) runs?/.exec(r); if (x) d.extraRuns += +x[1]; }
    else if (/leg bye/.test(r) && !nb) { d.extra = 'legBye'; d.extraRuns = runs ? +runs : 1; }
    else if (/\bbye\b/.test(r)) { if (nb) d.noBallByes = runs ? +runs : 1; else { d.extra = 'bye'; d.extraRuns = runs ? +runs : 1; } }
    else if (r.includes('FOUR')) d.batRuns = 4;
    else if (r.includes('SIX')) d.batRuns = 6;
    else if (runs) d.batRuns = +runs;
    const w = /OUT ([A-Za-z ]+?)(?:,|$)/.exec(r);
    if (w) {
      d.wicket = KINDS[w[1].trim()];
      if (!d.wicket) throw new Error('Unknown dismissal "' + w[1] + '" at ' + d.ball);
      // "Caught by X", "Caught at Fine leg by X", "Throw from Deep cover by X"; a bare "Stumped" names the keeper only in the scorecard line.
      const f = /(?:Caught|Caught Behind|Throw|Stumped|Run Out)(?: (?:at|from) [^,]*?)? by ([^,]+)/.exec(r); if (f) d.fielder = f[1].trim();
      const card = t.slice(k + 1, k + 5).find(x => !/^(AI:|#)/.test(x)) || '';
      if (!d.fielder) { const c = /^.+? (?:c|st) (?:\(sub\) )?†?(.+?) b /.exec(card) || /^.+? run out (?:\(sub\) )?(.+?)(?: \/ .+?)? \(/.exec(card); if (c) d.fielder = c[1].trim(); }
      if (w[1].trim() === 'Caught and bowled') d.fielder = bowler;
      if (/by sub$/.test(w[1].trim())) d.sub = true;
      const line = t.slice(k + 1, k + 5).find(x => !/^(AI:|#)/.test(x)) || '', ro = /^(.+?) run out\b/.exec(line); d.out = d.wicket === 'runOut' && ro ? ro[1].trim() : striker;
      // The dismissal card: the batter's runs and balls at the moment they were out.
      const cd = /^(.+?) (?:c |st |b |lbw |run out|hit wicket).*\((\d+)r (\d+)b /.exec(line); if (cd) cards.push({ ball: d.ball, name: cd[1].trim(), runs: +cd[2], balls: +cd[3] });
    }
    const ret = /^(.+?) retired (hurt|out)/i.exec(r); if (ret) d.retired = { name: ret[1].trim(), hurt: /hurt/i.test(ret[2]) };
    balls.push(d);
  });
  balls.reverse();
  // Fold retirement rows into the delivery after them (a row logged twice counts once).
  for (let k = balls.length - 1; k >= 0; k--) {
    const r = balls[k]; if (!r.retireMark) continue;
    balls.splice(k, 1);
    const next = balls.slice(k).find(b => !b.retireMark); if (!next) continue;
    next.retireHere = next.retireHere || [];
    if (!next.retireHere.some(x => x.named === r.named && x.ball === r.ball)) next.retireHere.unshift({ named: r.named, hurt: r.hurt, ball: r.ball });
  }
  // CricHeroes' runs per over count only the bowler who finished the over (it matters when a bowler is changed mid-over).
  const per = {}, finisher = {};
  balls.forEach(b => { const [a, c] = b.ball.split('.').map(Number), o = c === 0 ? a : a + 1; finisher[o] = b.bowler; });
  balls.forEach(b => { const [a, c] = b.ball.split('.').map(Number), o = c === 0 ? a : a + 1; if (b.bowler === finisher[o]) per[o] = (per[o] || 0) + b.batRuns + b.extraRuns + b.noBallByes; });
  const bad = Object.entries(overs).filter(([o, v]) => per[o] !== v).map(([o, v]) => 'over ' + o + ': parsed ' + per[o] + ', CricHeroes ' + v);
  return { balls, overCheck: bad, summaries, cards };
}

// ---------- Replay ----------
function buildMatch(cfg, state, dir) {
  const fix = n => (cfg.names && cfg.names[n]) || n;
  const byName = Object.fromEntries(state.players.map(p => [p.name.toLowerCase(), p.id]));
  const id = n => { const v = byName[fix(n).toLowerCase()]; if (!v) throw new Error('No club player named "' + fix(n) + '" (CricHeroes: "' + n + '"). Add a name fix to the config.'); return v; };
  const team = n => { const t = state.teams.find(x => x.name === cfg.teams[n]); if (!t) throw new Error('No team "' + cfg.teams[n] + '"'); return t; };
  const cap = side => cfg.captains && cfg.captains[side] ? id(cfg.captains[side]) : null;   // CricHeroes pages don't always say who captained
  const sides = Object.keys(cfg.teams), [first, second] = cfg.battingFirst === sides[0] ? sides : [sides[1], sides[0]];
  const A = team(first), B = team(second);
  const m = E.newMatch({ title: cfg.title, venue: cfg.venue, oversLimit: cfg.overs, teamA: A, teamB: B, battingFirstTeamID: A.id, tossNote: cfg.toss,
    groundAddress: cfg.groundAddress || '', teamAPlayers: cfg.squads[first].map(id), teamBPlayers: cfg.squads[second].map(id),
    teamACaptainID: cap(first), teamBCaptainID: cap(second) });
  m.date = Date.parse(cfg.date) / 1000;
  const notes = [], parsed = [];
  [first, second].forEach((bat, n) => {
    const file = cfg.commentary[n];
    if (!file) { if (cfg.partial) return; throw new Error('Missing commentary for ' + bat + ' innings.'); }
    const full = path.resolve(dir, file);
    // A .json file is a ball list rebuilt from the scorecard (scripts/reconstruct-innings.cjs).
    const p = full.endsWith('.json') ? { balls: JSON.parse(fs.readFileSync(full, 'utf8')).balls, overCheck: [], summaries: [], cards: [] } : parseCommentary(full), { balls, overCheck } = p;
    parsed[n] = p;
    // Scorer slips confirmed with the club, e.g. the wrong bowler picked for one ball: { "0.1": "Player Name" }.
    Object.entries((cfg.bowlerFixes || {})[bat] || {}).forEach(([ball, who]) => {
      const hit = balls.filter(b => b.ball === ball); if (!hit.length) throw new Error('bowlerFixes: no ball ' + ball + ' in the ' + bat + ' innings');
      hit.forEach(b => { notes.push(bat + ' ball ' + ball + ': bowler corrected from ' + fix(b.bowler) + ' to ' + fix(who) + ' (CricHeroes scorer slip)'); b.fixedFrom = b.bowler; b.bowler = who; });
    });
    // The scorer put a batter under the wrong name for a whole innings (confirmed with the club):
    // { "<batting side>": { "Name on CricHeroes": "Who it really was" } }. Applies to that innings' batting only.
    Object.entries((cfg.batterFixes || {})[bat] || {}).forEach(([shown, who]) => {
      const sw = x => x === shown ? who : x; let n = 0;
      balls.forEach(b => { if (b.striker === shown) { b.striker = who; n++; } if (b.out) b.out = sw(b.out); (b.retireHere || []).forEach((x, j, arr) => { if (typeof x === 'string') arr[j] = sw(x); else if (x && x.name) x.name = sw(x.name); }); if (b.retireBefore) b.retireBefore = b.retireBefore.map(sw); });
      (p.summaries || []).forEach(x => x.bat.forEach(y => { y.name = sw(y.name); })); (p.cards || []).forEach(c => { c.name = sw(c.name); });
      if (!n) throw new Error('batterFixes: "' + shown + '" does not face a ball in the ' + bat + ' innings');
      notes.push(bat + ' innings: the ' + n + ' balls CricHeroes shows faced by ' + fix(shown) + ' were faced by ' + fix(who) + ' (confirmed with the club)');
    });
    if (full.endsWith('.json')) notes.push(bat + ' innings rebuilt from the scorecard: figures exact, ball order reconstructed');
    if (overCheck.length) throw new Error(bat + ' innings parse disagrees with CricHeroes over totals: ' + overCheck.join('; '));
    const order = cfg.battingOrder[bat].map(id), retire = (cfg.retiredHurt && cfg.retiredHurt[bat] || []).map(id), bowlSide = n === 0 ? second : first;
    // Who comes in next is read from what happens later: the first batter not yet in who faces a ball, is dismissed,
    // or is at the crease in an over-end summary. The batting order is only the fallback.
    const overOf = b => { const [a, c] = b.split('.').map(Number); return c === 0 ? a : a + 1; };
    const sumAt = Object.fromEntries((p.summaries || []).map(x => [x.over, x.bat.map(y => y.name)]));
    const finalSum = (p.summaries || []).reduce((a, x) => !a || x.over > a.over ? x : a, null);
    const confirmed = new Set(balls.flatMap(b => [b.striker].concat(b.out ? [b.out] : [])).concat((p.cards || []).map(c => c.name), finalSum ? finalSum.bat.map(y => y.name) : []));
    // Ball lines first (CricHeroes' summaries sometimes carry the wrong name), up to the next wicket; then the
    // summaries over that stretch; then anything later.
    const nextNew = (k, skip) => {
      let end = balls.findIndex((b, j) => j >= k && b.wicket); if (end < 0) end = balls.length - 1;
      const pick = names => { for (const n of names) { const x = id(n); if (!skip(x)) return x; } return null; };
      const inBalls = (a, z) => pick(balls.slice(a, z + 1).flatMap(b => [b.striker].concat(b.out ? [b.out] : [])));
      // A name only a summary shows is trusted only if the ball lines or the final summary confirm it (CricHeroes keeps
      // a replaced player's old name in earlier summaries).
      const inSums = (a, z) => pick(balls.slice(a, z + 1).flatMap((b, j) => a + j === balls.length - 1 || overOf(balls[a + j + 1].ball) !== overOf(b.ball) ? sumAt[overOf(b.ball)] || [] : []).filter(n => confirmed.has(n)));
      // Past the next wicket, the batter facing straight after it is most likely that wicket's replacement, not ours.
      const later = () => { const names = []; balls.slice(end + 1).forEach(b => [b.striker].concat(b.out ? [b.out] : []).forEach(n => { const x = id(n); if (!skip(x) && !names.includes(x)) names.push(x); })); return names.length > 1 && balls[end + 1] && id(balls[end + 1].striker) === names[0] ? names[1] : names[0] || null; };
      return inBalls(k, end) || inSums(k, end) || later() || inSums(end + 1, balls.length - 1) || order.find(x => !skip(x));
    };
    const b0 = balls[0], s0 = id(b0.striker), ns0 = nextNew(0, x => x === s0);
    E.beginInnings(m, s0, ns0, id(b0.bowler));
    const keeper = (cfg.keepers || {})[bowlSide] ? id(cfg.keepers[bowlSide]) : null;
    const bowlSquad = cfg.squads[bowlSide].map(id), captain = cap(bowlSide);
    if (keeper && keeper === id(b0.bowler)) {
      const sub = [captain].concat(bowlSquad).find(x => x && x !== keeper); E.changeKeeper(m, sub);
      notes.push(fix(cfg.keepers[bowlSide]) + ' bowled over 1 while keeping; ' + state.players.find(p => p.id === sub).name + ' stood in as keeper for that over');
    } else if (keeper) E.changeKeeper(m, keeper);
    const batted = new Set([s0, ns0]), canReturn = new Set();   // retired hurt, may come back
    balls.forEach((d, k) => {
      if (m.status !== 'live') throw new Error(bat + ': ball ' + d.ball + ' comes after the innings ended.');
      const i = E.currentInnings(m), striker = id(d.striker);
      // Fill any empty end: the batter facing this ball if they are new, otherwise the next in the batting order.
      const fill = () => {
        while (m.status === 'live' && (!i.strikerID || !i.nonStrikerID)) {
          const atCrease = [i.strikerID, i.nonStrikerID].filter(Boolean);
          const incoming = atCrease.includes(striker) ? nextNew(k, x => (batted.has(x) && !canReturn.has(x)) || atCrease.includes(x)) : striker;
          if (!incoming) throw new Error(bat + ': no batter left to come in before ball ' + d.ball);
          E.selectBatter(m, incoming, !i.strikerID); batted.add(incoming);
          if (canReturn.delete(incoming)) notes.push(state.players.find(p => p.id === incoming).name + ' came back in before ' + bat + ' ball ' + d.ball);
        }
      };
      // A wicket just before a retirement row: the new batter is in before the other one leaves.
      if (d.retireHere) fill();
      (d.retireBefore || []).forEach(n => { E.retire(m, id(n), true); notes.push(fix(n) + ' retired hurt before ' + bat + ' ball ' + d.ball); });
      // A retirement row: the batter who left is the one who never faces again; if that doesn't decide it, the one the row names.
      (d.retireHere || []).forEach(x => {
        // Whoever faces this very ball can't be the one who just retired.
        const later = new Set(balls.slice(k).map(b => id(b.striker))), named = id(x.named), atCrease = [i.strikerID, i.nonStrikerID].filter(Boolean);
        const cands = atCrease.filter(c => c !== striker).length === 1 ? atCrease.filter(c => c !== striker) : atCrease;
        const gone = cands.filter(c => !later.has(c)), r = cands.includes(named) && !later.has(named) ? named : gone.length === 1 ? gone[0] : cands.includes(named) ? named : cands.length === 1 ? cands[0] : null;
        if (!r) throw new Error(bat + ': cannot tell who retired before ball ' + d.ball);
        E.retire(m, r, x.hurt); if (x.hurt) canReturn.add(r); notes.push(state.players.find(p => p.id === r).name + ' retired ' + (x.hurt ? 'hurt' : 'out') + ' before ' + bat + ' ball ' + d.ball);
      });
      // A batter we have not seen walks in with no wicket: the scorecard says who retired hurt.
      if (i.strikerID && i.nonStrikerID && ![i.strikerID, i.nonStrikerID].includes(striker)) {
        // If both batters at the crease are on the retired list, the one who leaves is the one who never faces again.
        const later = new Set(balls.slice(k).map(b => id(b.striker))), cands = retire.filter(x => x === i.strikerID || x === i.nonStrikerID);
        const r = cands.find(x => !later.has(x)) || cands[0];
        if (!r) throw new Error(bat + ': ' + d.striker + ' faces ball ' + d.ball + ' but is not at the crease and nobody retired.');
        E.retire(m, r, true); canReturn.add(r); notes.push(state.players.find(p => p.id === r).name + ' retired hurt before ' + bat + ' ball ' + d.ball);
      }
      fill();
      if (!i.bowlerID) {
        // The app won't let the current keeper bowl. If the keeper bowls an over, someone stands in behind the stumps for it.
        // Keeper for this over: the config's keeper changes ("from over N, X keeps"), else the regular keeper.
        // If that player is the one bowling, someone else has to stand in for the over.
        const next = id(d.bowler), over = +d.ball.split('.')[0] + 1, cur = E.keeperID(i);
        const change = ((cfg.keeperChanges || {})[bowlSide] || []).filter(c => c.fromOver <= over).pop();
        let want = change ? id(change.keeper) : keeper;
        if (want && want === next) { const sub = [captain].concat(bowlSquad).find(x => x && x !== next); notes.push(state.players.find(p => p.id === want).name + ' bowled over ' + over + ' while keeping; ' + state.players.find(p => p.id === sub).name + ' stood in as keeper for that over'); want = sub; }
        if (want && want !== cur) { E.changeKeeper(m, want); if (change && want === id(change.keeper) && change.fromOver === over) notes.push(fix(change.keeper) + ' keeps from over ' + over); }
        E.selectBowler(m, next);
      }
      // A different bowler mid-over: the only reason the club allows it is injury, so it goes in as an injury replacement.
      if (i.bowlerID !== id(d.bowler)) {
        try { E.injuredBowler(m, id(d.bowler)); } catch (e) { throw new Error(bat + ': ball ' + d.ball + ' bowled by ' + d.bowler + ' mid-over: ' + e.message); }
        notes.push(fix(d.bowler) + ' finished over ' + (+d.ball.split('.')[0] + 1) + ' of the ' + bat + ' innings for ' + fix(balls[k - 1].bowler) + ' (from ball ' + d.ball + '; CricHeroes shows a mid-over change, recorded as an injury replacement)');
      }
      if (i.nonStrikerID === striker) E.swapStrike(m);
      const input = { batRuns: d.batRuns, extra: d.extra, extraRuns: d.extra === 'none' ? 0 : d.extraRuns, noBallByes: d.noBallByes };
      if (d.wicket) {
        input.wicket = d.wicket; input.dismissedPlayerID = id(d.out);
        const kind = { caught: 'catchTaken', runOut: 'runOut', stumped: 'stumping' }[d.wicket];
        // BCC squads can be bigger than 11 with unlimited substitutes, so a "sub" fielder from the fielding squad gets the credit.
        // Only a fielder lent by the batting side (not in the fielding squad) goes without: the wicket stands, nobody is credited.
        const fielder = d.fielder && byName[fix(d.fielder).toLowerCase()];
        if (kind && d.fielder && !bowlSquad.includes(fielder)) notes.push(bat + ' ball ' + d.ball + ': ' + d.wicket + ' by ' + fix(d.fielder) + ', a substitute lent by the batting side (no fielding credit)');
        else if (kind && d.fielder) input.fielding = { playerID: id(d.fielder), kind, runsSaved: 0, runsCost: 0 };
      }
      try { E.score(m, input); } catch (e) { throw new Error(bat + ' ball ' + d.ball + ' (' + d.raw + '): ' + e.message); }
    });
    if (m.status === 'live' && n === 0) E.endInnings(m);
  });
  if (m.status === 'live') E.endInnings(m);
  return { m, notes, parsed };
}

// ---------- Verification against the scorecard ----------
function verify(cfg, m, state, parsed) {
  const fix = n => (cfg.names && cfg.names[n]) || n, problems = [], checks = [], notes = [];
  const pid = n => { const p = state.players.find(p => p.name.toLowerCase() === fix(n).toLowerCase()); if (!p) throw new Error('No club player named "' + fix(n) + '"'); return p.id; };
  const sides = Object.keys(cfg.teams), firstName = cfg.battingFirst, secondName = sides.find(s => s !== firstName);
  [firstName, secondName].forEach((side, n) => {
    const inn = m.innings[n], want = (cfg.scorecard || {})[side] || {};
    if (!inn) { if (!cfg.partial) problems.push(side + ': innings missing'); return; }
    // Every over end: both batters' R(B) and both bowlers' O-M-R-W as CricHeroes showed them at that moment.
    const p = parsed[n], overOf = b => { const [a, c] = b.split('.').map(Number); return c === 0 ? a : a + 1; };
    const upTo = k => ({ events: inn.events.slice(0, k + 1) });
    const fig = (part, id) => {
      const w = E.bowling(part, id), per = {}; let legal = 0;
      part.events.forEach(e => { const o = Math.floor(legal / 6), x = per[o] = per[o] || { b: e.bowlerID, r: 0, n: 0 }; if (x.b !== e.bowlerID) x.b = null; x.r += e.delivery.batRuns + (E.isLegal(e.delivery.extra) ? 0 : e.delivery.extraRuns); if (E.isLegal(e.delivery.extra)) { x.n++; legal++; } });
      return w.overs.replace(/\.0$/, '') + '-' + Object.values(per).filter(x => x.b === id && x.n === 6 && x.r === 0).length + '-' + w.runs + '-' + w.wickets;
    };
    let checked = 0, stale = 0;
    // cfg.staleSummaries: CricHeroes kept over-end summaries from before the scorer's later edits (impossible figures such as
    // 19 runs off 1 ball). Then only dismissal cards and per-over runs are held to account; summary differences are counted.
    const flag = msg => { if (cfg.staleSummaries) stale++; else problems.push(msg); };
    (p.summaries || []).forEach(sum => {
      let k = -1; p.balls.forEach((b, j) => { if (overOf(b.ball) === sum.over) k = j; });
      if (k < 0) return problems.push(side + ' over ' + sum.over + ': no balls parsed');
      const part = upTo(k);
      const last = part.events[part.events.length - 1], crease = [last.strikerID, last.nonStrikerID, inn.events[k + 1] && inn.events[k + 1].strikerID, inn.events[k + 1] && inn.events[k + 1].nonStrikerID].filter(Boolean);
      sum.bat.forEach(b => {
        const g = E.batting(part, pid(b.name)); checked++;
        if (g.runs === b.runs && g.balls === b.balls) return;
        // CricHeroes sometimes labels a summary with the wrong batter's name; the ball lines and dismissal cards decide.
        const other = crease.find(x => x !== pid(b.name) && E.batting(part, x).runs === b.runs && E.batting(part, x).balls === b.balls);
        if (other) notes.push(side + ' end of over ' + sum.over + ': CricHeroes summary names ' + fix(b.name) + ' for ' + state.players.find(p => p.id === other).name + '’s ' + b.runs + '(' + b.balls + ') (ball lines followed)');
        else flag(side + ' end of over ' + sum.over + ': ' + fix(b.name) + ' ' + g.runs + '(' + g.balls + '), CricHeroes ' + b.runs + '(' + b.balls + ')');
      });
      sum.bowl.forEach(b => {
        const who = pid(b.name);
        if (!part.events.some(e => e.bowlerID === who)) return;   // a bowler from the previous innings shown at the start of this one
        if (p.balls.some(x => x.fixedFrom && (pid(x.fixedFrom) === who || pid(x.bowler) === who) && overOf(x.ball) <= sum.over)) return;   // figures changed by a bowler correction
        const g = fig(part, who); checked++; if (g !== b.fig) flag(side + ' end of over ' + sum.over + ': ' + fix(b.name) + ' ' + g + ', CricHeroes ' + b.fig);
      });
    });
    (p.cards || []).forEach(c => {
      const k = p.balls.findIndex(b => b.ball === c.ball && b.wicket); if (k < 0) return problems.push(side + ' dismissal card at ' + c.ball + ' has no wicket ball');
      const g = E.batting(upTo(k), pid(c.name)); checked++;
      if (g.runs !== c.runs || g.balls !== c.balls) problems.push(side + ' ' + fix(c.name) + ' out at ' + c.ball + ': ' + g.runs + '(' + g.balls + '), CricHeroes ' + c.runs + '(' + c.balls + ')');
    });
    if (stale) notes.push(side + ': ' + stale + ' of ' + checked + ' figures differ from CricHeroes’ stale over-end summaries (' + cfg.staleSummaries + ')');
    checks.push(side + ': ' + (p.summaries || []).length + ' over-end summaries and ' + (p.cards || []).length + ' dismissal cards, ' + checked + ' figures compared');
    const got = E.runs(inn) + '/' + E.wickets(inn) + ' (' + E.overs(E.legalBalls(inn)) + ')';
    if (want.total && got !== want.total) problems.push(side + ' total ' + got + ', scorecard ' + want.total);
    Object.entries(want.batting || {}).forEach(([n, rb]) => { const b = E.batting(inn, pid(n)), g = b.runs + '(' + b.balls + ')'; if (g !== rb) problems.push(side + ' ' + n + ' batting ' + g + ', scorecard ' + rb); });
    Object.entries(want.bowling || {}).forEach(([n, orw]) => { const w = E.bowling(inn, pid(n)), g = w.overs.replace(/\.0$/, '') + '-' + w.runs + '-' + w.wickets; if (g !== orw) problems.push(side + ' ' + n + ' bowling ' + g + ', scorecard ' + orw); });
  });
  return { problems, checks, notes };
}

// ---------- Live club ----------
function env() { return Object.fromEntries(fs.readFileSync(root + '/.env', 'utf8').split('\n').filter(l => l.includes('=') && !l.startsWith('#')).map(l => { const k = l.indexOf('='); return [l.slice(0, k).trim(), l.slice(k + 1).trim().replace(/^"|"$/g, '')]; })); }
async function api(body) {
  const e = env(), url = e.BCC_API_URL.replace(/\/$/, '').replace(/(?<!\/api)$/, '/api');
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: e.BCC_OWNER_KEY, ...body }) });
  return r.json();
}

if (require.main !== module) { module.exports = { pageLines, parseCommentary }; return; }
(async () => {
  const cfgPath = process.argv[2], save = process.argv.includes('--save'), update = process.argv.includes('--update');
  if (!cfgPath) { console.error('Usage: node scripts/import-cricheroes.cjs <match config.json> [--save]'); process.exit(2); }
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8')), live = await api({ action: 'state' });
  if (!live.state) throw new Error('Could not read the live club: ' + JSON.stringify(live));
  const state = live.state;
  // Players new to the club (e.g. a guest who played that day) are added as invitees.
  (cfg.newPlayers || []).forEach(n => { if (!state.players.some(p => p.name.toLowerCase() === n.toLowerCase())) { state.players.push({ id: E.uuid(), name: n, phone: '', specialty: 'All-rounder', invitee: true }); console.log('  new invitee: ' + n); } });
  // "replaceMatch": the title of a match already set up in the app (squads picked the day before). The import
  // fills that match in, keeping its id, public link and name, instead of adding a second one.
  // --update replaces a match imported before (after a fix to its config), keeping its id, link and name.
  const target = cfg.replaceMatch ? state.matches.find(x => x.title === cfg.replaceMatch && Math.abs(x.date - Date.parse(cfg.date) / 1000) < 2 * 86400)
    : update ? state.matches.find(x => x.title === cfg.title && Math.abs(x.date - Date.parse(cfg.date) / 1000) < 86400) : null;
  if ((cfg.replaceMatch || update) && !target) throw new Error('No match named "' + (cfg.replaceMatch || cfg.title) + '" around ' + cfg.date + ' to update.');
  const already = target ? target.status === 'completed' : state.matches.some(x => x.title === cfg.title && Math.abs(x.date - Date.parse(cfg.date) / 1000) < 86400);
  if (already && save && !update) { console.log('Already imported: ' + (target ? target.title : cfg.title) + ' (add --update to replace it)'); return; }
  if (already && !(save && update)) console.log('(Already in the club: checking only.)');
  const { m, notes, parsed } = buildMatch(cfg, state, path.dirname(cfgPath));
  if (target) { Object.assign(m, { id: target.id, shareToken: target.shareToken, title: target.title }); notes.push('updates the match already in the app: "' + target.title + '" (was ' + target.status + ')'); }
  const { problems, checks, notes: vnotes } = verify(cfg, m, state, parsed); notes.push(...vnotes);
  const nm = id => (state.players.find(p => p.id === id) || {}).name || id;
  console.log(cfg.title + ' · ' + new Date(m.date * 1000).toDateString());
  m.innings.forEach(i => console.log('  ' + state.teams.find(t => t.id === i.battingTeamID).name + ' ' + E.runs(i) + '/' + E.wickets(i) + ' (' + E.overs(E.legalBalls(i)) + ' ov, ' + i.events.length + ' deliveries)'));
  const res = E.result(m, tid => state.teams.find(t => t.id === tid).name); console.log('  ' + res);
  // A different wicket margin with the same winner only means the squads differ in size: BCC squads can be bigger than 11,
  // and the commentary can't show players who neither batted, bowled nor fielded.
  const marg = x => /^(.+) won by \d+ wickets?$/.exec(x || '');
  if (cfg.result && cfg.result !== res) {
    if (marg(res) && marg(cfg.result) && marg(res)[1] === marg(cfg.result)[1]) notes.push('margin "' + res + '" vs CricHeroes "' + cfg.result + '": squad sizes differ (players who did nothing in the commentary are missing, or CricHeroes left one out of its XI)');
    else problems.push('result "' + res + '", CricHeroes "' + cfg.result + '"');
  }
  notes.forEach(n => console.log('  note: ' + n));
  const next = JSON.parse(JSON.stringify(state));
  if (target) next.matches[next.matches.findIndex(x => x.id === target.id)] = m; else next.matches.push(m);
  const { validateState_, season_ } = await import(root + '/backend/worker/shared.mjs');
  validateState_(next);
  const s = season_(next), done = s.matches[m.id];
  if (done) console.log('  awards: ' + E.awards(m, done.impacts).filter(a => a.key !== 'top').map(a => a.title + ' ' + nm(a.id) + ' (' + a.stats + ')').join('; '));
  checks.forEach(c => console.log('  checked ' + c));
  console.log(problems.length ? 'MISMATCHES vs CricHeroes:\n  ' + problems.join('\n  ') : '  matches CricHeroes: ' + (cfg.scorecard ? 'scorecard totals and figures, ' : '') + (cfg.staleSummaries ? 'every dismissal card and over total (summaries stale, see notes)' : 'every over-end summary and dismissal card'));
  if (!save) { console.log('Dry run. Add --save to add it to the live club.'); return; }
  if (problems.length) throw new Error('Not saving: fix the mismatches first.');
  const r = await api({ action: 'save', state: next, expectedRevision: state.revision });
  if (!r.ok) throw new Error('Save failed: ' + JSON.stringify(r));
  console.log('Saved to the live club · revision ' + r.revision);
})().catch(e => { console.error('Import failed: ' + e.message); process.exit(1); });
