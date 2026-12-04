#!/usr/bin/env node
// Writes an import config (for scripts/import-cricheroes.cjs) from the two commentary pages of one match
// that the user saved from CricHeroes. Squads, batting order and keepers are read from the commentary:
//   batters   — who faced, the over-end summaries, dismissal cards and "NEXT" batter cards (in the order they came in)
//   fielders  — bowlers, catchers, run-out throwers and keepers (marked † in CricHeroes' dismissal lines)
// Name fixes (CricHeroes → club) come from --names <file.json>; check them for every match.
//
//   node scripts/cricheroes-config.cjs "docs/Old Matches/match-3.html" "docs/Old Matches/match-3a.html" \
//        --names names.json --out "docs/Old Matches/match 3.json"
const fs = require('node:fs'), path = require('node:path');
const { pageLines, parseCommentary } = require('./import-cricheroes.cjs');

const TEAMS = { 'HCC A': 'BCC RED', 'Frisco Desis (HCC)': 'BCC YELLOW', 'HCC B': 'BCC YELLOW' };   // the club has two teams; CricHeroes "HCC A" is always BCC RED
const norm = s => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

function header(file) {
  const t = pageLines(file), toss = t.findIndex(l => /^Toss: /.test(l)), info = t[toss - 1];
  const fc = t.indexOf('Full Commentary');
  const m = /(\d+) Ov\., (\d\d)-(\w{3})-(\d\d) (\d\d):(\d\d) (AM|PM)/.exec(info);
  if (!m) throw new Error(file + ': no match date/overs line');
  const tossM = /^Toss: (.+) opt to (bat|field)$/.exec(t[toss]);
  return { title: t[0].replace(/ - individual Scorecard.*$/, ''), overs: +m[1], when: m.slice(2), toss: tossM, listed: [t[toss + 1], t[toss + 3]], result: t[toss + 5], batting: t[fc - 1] };
}
// CricHeroes shows local (Plano, Texas) time. Daylight saving ended at 2am on 1 Nov 2026.
function isoDate([dd, mon, yy, hh, mm, ap]) {
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(mon);
  const h = (+hh % 12) + (ap === 'PM' ? 12 : 0), local = Date.UTC(2000 + +yy, month, +dd, h, +mm);
  const cdt = local < Date.UTC(2026, 10, 1, 2) && local >= Date.UTC(2026, 2, 8, 2);
  return new Date(local + (cdt ? 5 : 6) * 3600e3).toISOString().replace('.000', '');
}
// Incoming batters from "NEXT" cards (a batter card is followed by RHB/LHB), oldest first.
function nextBatters(file) {
  const t = pageLines(file), out = [];
  t.forEach((l, k) => { if (l === 'NEXT' && /^(RHB|LHB)$/.test(t[k + 2] || '')) out.push(t[k + 1]); });
  return out.reverse();
}
function keepersOf(file) {
  // "X c †Keeper b Bowler (…" or "X st †Keeper b Bowler (…", with the ball number of that wicket.
  const p = parseCommentary(file), t = pageLines(file), seen = [];
  p.balls.filter(b => b.wicket).forEach(b => {
    const k = t.findIndex((l, j) => l === b.ball && /^.+ to .+, /.test(t[j + 1] || '') && t[j + 1].includes('OUT'));
    const card = k >= 0 ? t.slice(k + 2, k + 6).find(x => !/^(AI:|#)/.test(x)) || '' : '';
    const m = /^.+? (?:c|st) (?:\(sub\) )?†(.+?) b /.exec(card) || (b.wicket === 'stumped' && b.fielder ? [0, b.fielder] : null);
    if (m) seen.push({ over: +b.ball.split('.')[0] + 1, keeper: m[1].trim() });
  });
  return seen;
}

function build(files, names) {
  const H = files.map(header), h = H[0];
  const sides = h.listed;
  sides.forEach(s => { if (!TEAMS[s]) throw new Error('Unknown CricHeroes team "' + s + '"'); });
  const first = h.toss[2] === 'bat' ? h.toss[1] : sides.find(s => s !== h.toss[1]), second = sides.find(s => s !== first);
  const fileFor = side => files[H.findIndex(x => x.batting === side)];
  if (!fileFor(first) || !fileFor(second)) throw new Error('Need one commentary page per innings (got ' + H.map(x => x.batting).join(', ') + ')');
  const P = { [first]: parseCommentary(fileFor(first)), [second]: parseCommentary(fileFor(second)) };
  const battersOf = side => {
    const p = P[side], b = p.balls, s0 = b[0].striker, s1 = (p.summaries.find(x => x.over === 1) || p.summaries[p.summaries.length - 1] || { bat: [] }).bat.map(x => x.name).find(n => n !== s0);
    const order = [s0];
    // The other opener: the first summary's other batter, unless that is a new batter after an early wicket.
    const early = b.filter(x => x.wicket && +x.ball.split('.')[0] === 0);
    const firstNon = s1 && !nextBatters(fileFor(side)).slice(0, early.length).includes(s1) ? s1 : b.map(x => x.striker).find(n => n !== s0);
    if (firstNon) order.push(firstNon);
    nextBatters(fileFor(side)).forEach(n => { if (!order.includes(n)) order.push(n); });
    const all = [...b.map(x => x.striker), ...b.filter(x => x.out).map(x => x.out), ...p.summaries.flatMap(x => x.bat.map(y => y.name)), ...p.cards.map(x => x.name)];
    all.forEach(n => { if (!order.includes(n)) order.push(n); });
    return order;
  };
  const bat = { [first]: battersOf(first), [second]: battersOf(second) };
  const squads = {}, keepers = {}, keeperChanges = {}, subs = [];
  [first, second].forEach(side => {
    const other = side === first ? second : first, p = P[other], ks = keepersOf(fileFor(other));
    const fielders = [...p.balls.map(x => x.bowler), ...p.balls.filter(x => x.fielder).map(x => x.fielder), ...ks.map(x => x.keeper)];
    const squad = bat[side].slice();
    fielders.forEach(n => {
      if (squad.includes(n)) return;
      if (bat[other].includes(n)) { if (!subs.includes(n)) subs.push(n + ' (batted for ' + other + ', fielded as a substitute for ' + side + ')'); return; }
      squad.push(n);
    });
    squads[side] = squad;
    if (ks.length) {
      keepers[side] = ks[0].keeper;
      const ch = []; let cur = ks[0].keeper;
      ks.forEach(x => { if (x.keeper !== cur) { ch.push({ fromOver: x.over, keeper: x.keeper }); cur = x.keeper; } });
      if (ch.length) keeperChanges[side] = ch;
    }
  });
  const result = h.result.replace(/^(HCC A|HCC B|Frisco Desis \(HCC\))/, x => TEAMS[x]);
  const cfg = {
    title: sides.map(s => s).join(' vs '), date: isoDate(h.when), venue: 'Independence', groundAddress: 'Plano, TX', overs: h.overs,
    toss: h.toss[1] + ' won the toss and chose to ' + h.toss[2], teams: Object.fromEntries(sides.map(s => [s, TEAMS[s]])), battingFirst: first,
    commentary: [path.basename(fileFor(first)), path.basename(fileFor(second))], names, squads, keepers, keeperChanges, battingOrder: bat, result
  };
  // Title in CricHeroes' own order ("bcc a vs frisco desis bcc").
  if (norm(h.title).startsWith(norm(sides[1]))) cfg.title = sides[1] + ' vs ' + sides[0];
  return { cfg, subs };
}

if (require.main === module) {
  const a = process.argv.slice(2), opt = k => { const i = a.indexOf(k); return i >= 0 ? a.splice(i, 2)[1] : null; };
  const namesFile = opt('--names'), out = opt('--out');
  const { cfg, subs } = build(a, namesFile ? JSON.parse(fs.readFileSync(namesFile, 'utf8')) : {});
  subs.forEach(s => console.error('substitute: ' + s));
  const json = JSON.stringify(cfg, null, 2);
  if (out) { fs.writeFileSync(out, json + '\n'); console.error('wrote ' + out); } else console.log(json);
}
module.exports = { build };
