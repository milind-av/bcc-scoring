#!/usr/bin/env node
// Rebuilds one innings ball by ball from a CricHeroes scorecard when its commentary page isn't available.
// The scorecard fixes each batter's runs/balls/4s/6s, each bowler's overs/runs/wickets/4s/6s/wides/no-balls,
// the byes, and the score at every fall of wicket. The bowler of each over and who faced which balls come
// from the spec (worked out from the dismissals); runs are then placed by a seeded search until every figure
// matches exactly. Only the order of balls inside those limits is a reconstruction.
//
//   node scripts/reconstruct-innings.cjs <spec.json> <out.json>
const fs = require('node:fs');
const [specPath, outPath] = process.argv.slice(2);
const spec = JSON.parse(fs.readFileSync(specPath, 'utf8'));

// Deterministic RNG so the same scorecard always produces the same innings.
let seed = Number(process.env.SEED) || spec.seed || 20261129;
const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
const pick = a => a[Math.floor(rnd() * a.length)];

// ---- Legal balls: bowler by over, striker by the spec's faced-ball plan ----
const balls = []; // legal balls, index 0..N-1
spec.overs.forEach((bowler, o) => { for (let b = 0; b < 6; b++) balls.push({ n: balls.length + 1, over: o + 1, bowler, striker: null, runs: 0, bye: 0, wicket: null }); });
// segments: [{to: legal ball number (inclusive), facing: {name: balls}, wicket?: {name, kind, fielder}, retireAfter?: [names]}]
let start = 1;
const segOf = [];
spec.segments.forEach((sg, si) => {
  const idx = []; for (let n = start; n <= sg.to; n++) idx.push(n - 1);
  idx.forEach(i => { segOf[i] = si; });
  // The dismissed batter faces the segment's last ball; the rest of the faced balls are dealt out in short runs.
  const pool = []; Object.entries(sg.facing).forEach(([name, k]) => { for (let j = 0; j < k; j++) pool.push(name); });
  if (pool.length !== idx.length + (sg.extraFaced || 0)) throw new Error('Segment ' + si + ': ' + pool.length + ' faced balls for ' + idx.length + ' legal balls');
  let last = null;
  if (sg.wicket) { last = idx[idx.length - 1]; pool.splice(pool.indexOf(sg.wicket.batter), 1); balls[last].striker = sg.wicket.batter; balls[last].wicket = sg.wicket; }
  const free = idx.filter(i => i !== last);
  // Shuffle in runs of 1–3 so strike looks natural.
  const order = []; const left = { ...sg.facing }; if (sg.wicket) left[sg.wicket.batter]--;
  if (sg.extraFaced) left[sg.noBallBatter]--; // the no-ball is faced separately
  let cur = Object.keys(left).find(k => left[k] > 0);
  while (order.length < free.length) { const run = 1 + Math.floor(rnd() * 3); for (let j = 0; j < run && left[cur] > 0 && order.length < free.length; j++) { order.push(cur); left[cur]--; } const others = Object.keys(left).filter(k => k !== cur && left[k] > 0); if (others.length) cur = others[0]; else if (!(left[cur] > 0)) cur = Object.keys(left).find(k => left[k] > 0); }
  free.forEach((i, j) => { balls[i].striker = order[j]; });
  start = sg.to + 1;
});
if (start - 1 !== balls.length) throw new Error('Segments cover ' + (start - 1) + ' balls, overs give ' + balls.length);

// ---- Extras: wides per bowler (one may be worth 2), byes, the no-ball ----
const extras = []; // non-legal deliveries, each placed before legal ball index `before`
Object.entries(spec.wides).forEach(([bowler, k]) => { const slots = balls.map((b, i) => b.bowler === bowler ? i : -1).filter(i => i >= 0); for (let j = 0; j < k; j++) extras.push({ type: 'wide', bowler, before: pick(slots), runs: 1 }); });
if (spec.doubleWide) extras.find(e => e.bowler === spec.doubleWide).runs = 2;
const nb = spec.noBall ? { type: 'noBall', bowler: spec.noBall.bowler, before: balls.findIndex(b => b.over === spec.noBall.over), runs: 1, batRuns: 0, striker: spec.noBall.batter } : null;
const byeBalls = []; let byesLeft = spec.byes || 0; while (byesLeft > 0) { const i = pick(balls.map((b, i) => (!b.wicket ? i : -1)).filter(i => i >= 0 && !byeBalls.includes(i))); const r = Math.min(byesLeft, 1 + Math.floor(rnd() * 2)); balls[i].bye = r; byeBalls.push(i); byesLeft -= r; }

// ---- Runs: start from a valid split of each batter's runs, then search ----
const batters = spec.batting; // {name: {runs, fours, sixes}}
// Stage 1: boundaries. Each batter's 4s and 6s go to balls they faced from bowlers who conceded that many,
// so every boundary count is exact before the search starts (randomised greedy with retries).
for (let attempt = 0; ; attempt++) {
  if (attempt > 5000) throw new Error('No way to match the boundaries to bowlers: check who faced whom in the spec.');
  balls.forEach(b => { b.runs = 0; });
  const need = {}; Object.entries(spec.bowling).forEach(([n, w]) => { need[n] = { 4: w.fours, 6: w.sixes }; });
  const tokens = []; Object.entries(batters).forEach(([name, b]) => { for (let j = 0; j < b.fours; j++) tokens.push([name, 4]); for (let j = 0; j < b.sixes; j++) tokens.push([name, 6]); });
  tokens.sort(() => rnd() - 0.5);
  let ok = true;
  for (const [name, v] of tokens) {
    const opts = balls.map((x, i) => (x.striker === name && !x.wicket && !x.bye && !x.runs && need[x.bowler][v] > 0 ? i : -1)).filter(i => i >= 0);
    if (!opts.length) { ok = false; break; }
    const i = pick(opts); balls[i].runs = v; need[balls[i].bowler][v]--;
  }
  if (ok) break;
}
// Stage 2 starts from any valid split of each batter's other runs into 1s, 2s and 3s.
Object.entries(batters).forEach(([name, b]) => {
  const slots = balls.map((x, i) => (x.striker === name && !x.wicket && !x.bye && !x.runs ? i : -1)).filter(i => i >= 0);
  let rest = b.runs - 4 * b.fours - 6 * b.sixes;
  while (rest > 0) { if (!slots.length) throw new Error(name + ': not enough balls for ' + b.runs + ' runs'); const i = slots.splice(Math.floor(rnd() * slots.length), 1)[0], r = Math.min(rest, pick([1, 1, 1, 2, 2, 3])); balls[i].runs = r; rest -= r; }
});
const bowlerNames = Object.keys(spec.bowling);
function cost() {
  let c = 0; const bw = {}; bowlerNames.forEach(n => { bw[n] = { bat: 0, f: 0, s: 0, dots: 0 }; });
  balls.forEach(b => { const x = bw[b.bowler]; x.bat += b.runs; if (b.runs === 4) x.f++; if (b.runs === 6) x.s++; if (b.runs === 0) x.dots++; });
  if (nb) bw[nb.bowler].bat += nb.batRuns;
  bowlerNames.forEach(n => { const want = spec.bowling[n], wideRuns = extras.filter(e => e.bowler === n).reduce((a, e) => a + e.runs, 0) + (nb && nb.bowler === n ? 1 : 0);
    c += 10 * Math.abs(bw[n].bat + wideRuns - want.runs) + 10 * Math.abs(bw[n].f - want.fours) + 10 * Math.abs(bw[n].s - want.sixes) ; });
  // Score at each fall of wicket / retirement.
  let total = 0; const at = [];
  balls.forEach((b, i) => { extras.filter(e => e.before === i).forEach(e => { total += e.runs; }); if (nb && nb.before === i) total += 1 + nb.batRuns; total += b.runs + b.bye; at[i] = total; });
  spec.segments.forEach(sg => { if (sg.score !== undefined) c += 10 * Math.abs(at[sg.to - 1] - sg.score); });
  return c;
}
let best = cost(), T = 25;
for (let it = 0; it < 400000 && best > 0; it++) {
  const move = rnd();
  let undo;
  if (move < 0.55) { // swap two balls of the same batter (keeps batter figures)
    const a = Math.floor(rnd() * balls.length), A = balls[a]; if (A.wicket || A.bye || A.runs >= 4) continue;
    const same = balls.map((x, i) => (x.striker === A.striker && !x.wicket && !x.bye && x.runs < 4 && i !== a ? i : -1)).filter(i => i >= 0); if (!same.length) continue;
    const b = pick(same), B = balls[b]; [A.runs, B.runs] = [B.runs, A.runs]; undo = () => { [A.runs, B.runs] = [B.runs, A.runs]; };
  } else if (move < 0.75) { // move a run between two non-boundary balls of the same batter
    const a = Math.floor(rnd() * balls.length), A = balls[a]; if (A.wicket || A.bye || A.runs === 0 || A.runs >= 4) continue;
    const same = balls.map((x, i) => (x.striker === A.striker && !x.wicket && !x.bye && x.runs < 3 && i !== a ? i : -1)).filter(i => i >= 0); if (!same.length) continue;
    const b = pick(same), B = balls[b]; A.runs--; B.runs++; undo = () => { A.runs++; B.runs--; };
  } else if (move < 0.92) { // move a wide within its bowler's overs
    const e = pick(extras), old = e.before, slots = balls.map((b, i) => (b.bowler === e.bowler ? i : -1)).filter(i => i >= 0); e.before = pick(slots); undo = () => { e.before = old; };
  } else { // move a bye to another ball
    const i = pick(byeBalls), j = Math.floor(rnd() * balls.length); if (balls[j].wicket || balls[j].bye || balls[j].runs) continue;
    const r = balls[i].bye; balls[i].bye = 0; balls[j].bye = r; byeBalls[byeBalls.indexOf(i)] = j; undo = () => { balls[j].bye = 0; balls[i].bye = r; byeBalls[byeBalls.indexOf(j)] = i; };
  }
  const c = cost();
  if (c <= best || rnd() < Math.exp((best - c) / T)) best = c; else undo();
  T = Math.max(0.05, T * 0.99996);
}
if (best >= 10) {
  // Explain what is still off, so the spec can be fixed.
  const bw = {}; bowlerNames.forEach(n => { bw[n] = { bat: 0, f: 0, s: 0 }; }); balls.forEach(b => { bw[b.bowler].bat += b.runs; if (b.runs === 4) bw[b.bowler].f++; if (b.runs === 6) bw[b.bowler].s++; });
  bowlerNames.forEach(n => { const w = spec.bowling[n], wr = extras.filter(e => e.bowler === n).reduce((a, e) => a + e.runs, 0) + (nb && nb.bowler === n ? 1 : 0); if (bw[n].bat + wr !== w.runs || bw[n].f !== w.fours || bw[n].s !== w.sixes) console.error('  ' + n + ': runs ' + (bw[n].bat + wr) + '/' + w.runs + ' 4s ' + bw[n].f + '/' + w.fours + ' 6s ' + bw[n].s + '/' + w.sixes); });
  let t = 0; balls.forEach((b, i) => { extras.filter(e => e.before === i).forEach(e => { t += e.runs; }); if (nb && nb.before === i) t += 1; t += b.runs + b.bye; const sg = spec.segments.find(s => s.to === i + 1); if (sg && sg.score !== t) console.error('  score after ball ' + (i + 1) + ': ' + t + ', scorecard ' + sg.score); });
  throw new Error('Could not match the scorecard exactly (cost ' + best + '). Adjust the spec.');
}

// ---- Emit deliveries in the importer's format, labelled like CricHeroes (6th ball of over o is "o.0") ----
const out = [];
const label = (over, k) => k === 6 ? over + '.0' : (over - 1) + '.' + k;
balls.forEach((b, i) => {
  const k = (b.n - 1) % 6 + 1, lab = label(b.over, k), from = out.length;
  extras.filter(e => e.before === i).forEach(e => out.push({ ball: lab, bowler: e.bowler, striker: b.striker, extra: 'wide', batRuns: 0, extraRuns: e.runs, noBallByes: 0, wicket: null, fielder: null, out: null }));
  if (nb && nb.before === i) out.push({ ball: lab, bowler: nb.bowler, striker: nb.striker, extra: 'noBall', batRuns: nb.batRuns, extraRuns: 1, noBallByes: 0, wicket: null, fielder: null, out: null });
  const first = spec.segments.findIndex(s => s.to >= b.n);
  const d = { ball: lab, bowler: b.bowler, striker: b.striker, extra: b.bye ? 'bye' : 'none', batRuns: b.bye ? 0 : b.runs, extraRuns: b.bye || 0, noBallByes: 0, wicket: null, fielder: null, out: null };
  if (b.wicket) Object.assign(d, { wicket: b.wicket.kind, fielder: b.wicket.fielder || null, out: b.wicket.batter });
  out.push(d);
  // Retirements happen before the first delivery of the next stand (including any wide).
  const prev = spec.segments[first - 1]; if (prev && prev.retireAfter && prev.to === b.n - 1) out[from].retireBefore = prev.retireAfter;
});
fs.writeFileSync(outPath, JSON.stringify({ reconstructed: true, balls: out }, null, 1));
console.log('Rebuilt ' + out.length + ' deliveries; every scorecard figure matched (search cost ' + best + ').');
