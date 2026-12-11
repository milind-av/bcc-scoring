// Player of the Match agreement: the app's impact and match score against Lewis (2005) net contribution with
// Duckworth-Lewis resources, on every league prepare.mjs saved.
//   Training set: IPL 2018–2026, the seasons the app's award credits (CONSENSUS_ in backend/Analytics.gs) were fitted on.
//   Test sets: IPL 2008–2017 and every other league, which nothing in the app was tuned on, scored unchanged.
// "+ credits" fits the same nine award credits the match score uses (lib/features.mjs) on top of Lewis, and on top of
// impact, by conditional logit on the training set (ridge strength picked by leave-one-season-out), then applies them.
// Usage: node research/player-of-match.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CREDITS } from './lib/features.mjs';
import { hits, rate, fitLogit, leaveOneSeasonOut, mcnemar, bootstrapGap, fmtP } from './lib/stats.mjs';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));
const NAMES = { ipl: 'IPL', bbl: 'Big Bash League', psl: 'Pakistan Super League', cpl: 'Caribbean Premier League', sat: 'SA20', bpl: 'Bangladesh Premier League', lpl: 'Lanka Premier League', ilt: 'International League T20', mlc: 'Major League Cricket', ssm: 'Super Smash', ntb: 'T20 Blast' };
const load = l => JSON.parse(fs.readFileSync(DATA + 'features/' + l + '.json', 'utf8'));
const leagues = Object.keys(NAMES).filter(l => fs.existsSync(DATA + 'features/' + l + '.json'));
const ipl = load('ipl'), recent = m => m.season >= '2018';   // Cricsheet seasons: '2007/08', '2009', … '2020/21', '2021', …
const winSide = ms => ms.map(m => m.rows.filter(r => r.win));

// Training: IPL 2018–2026, by season.
const train = {}; ipl.matches.filter(recent).forEach(m => (train[m.season] = train[m.season] || []).push(m.rows.filter(r => r.win)));
const lines = [];
const out = s => { lines.push(s); console.log(s); };
out('## Training set: IPL 2018–2026 (' + Object.values(train).flat().length + ' matches), winning side, every season held out in turn\n');
out('| Rule | Top 1 |\n| --- | --- |');
const pick = {};
for (const [label, base] of [['Lewis', 'lnc'], ['Impact', 'imp']]) {
  let best = null;
  for (const lam of [1, 10]) { const h = leaveOneSeasonOut(train, [base, ...CREDITS], lam), r = rate(h); out('| ' + label + ' + credits (ridge ' + lam + ') | ' + r.toFixed(1) + '% |'); if (!best || r > best.r) best = { lam, r }; }
  pick[base] = fitLogit(Object.values(train).flat(), [base, ...CREDITS], best.lam);
}
const fitted = { 'Lewis (DL)': p => p.lnc, 'Lewis + credits': pick.lnc, 'BCC impact': p => p.imp, 'BCC match score (app)': p => p.ms, 'BCC impact + credits (refit)': pick.imp };
out('\nCredit weights fitted for Lewis + credits (per unit, Lewis in tens of runs): ' + Object.entries(pick.lnc.weights).map(([k, v]) => k + ' ' + v.toFixed(2)).join(', '));

// Test sets.
const tests = [['IPL 2008–2017', ipl.matches.filter(m => !recent(m))], ...leagues.filter(l => l !== 'ipl').map(l => [NAMES[l], load(l).matches])];
const result = {};
out('\n## Test sets: nothing tuned on them. Winning side top 1 / 2 / 3, and all 22 top 1\n');
out('| League | Matches | ' + Object.keys(fitted).join(' | ') + ' |\n| --- | --- |' + ' --- |'.repeat(Object.keys(fitted).length));
for (const [name, ms] of [...tests, ['All test sets', tests.flatMap(t => t[1])]]) {
  const W = winSide(ms), A = ms.map(m => m.rows), row = {};
  for (const [rule, f] of Object.entries(fitted)) row[rule] = { win: hits(W, f), all: hits(A, f) };
  result[name] = row;
  out('| ' + name + ' | ' + ms.length + ' | ' + Object.values(row).map(r => [1, 2, 3].map(k => rate(r.win, k).toFixed(1)).join(' / ') + ' · ' + rate(r.all, 1).toFixed(1)).join(' | ') + ' |');
}

out('\n## Paired tests, winning side top 1 (McNemar, exact): matches only the first rule got right v only the second\n');
out('| League | Match score v Lewis + credits | p | Match score v Lewis | p | Impact v Lewis | p | Match score v impact | p |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const [name, r] of Object.entries(result)) {
  const t = (a, b) => { const x = mcnemar(r[a].win, r[b].win); return x.b + ' v ' + x.c + ' | ' + fmtP(x.p); };
  out('| ' + name + ' | ' + t('BCC match score (app)', 'Lewis + credits') + ' | ' + t('BCC match score (app)', 'Lewis (DL)') + ' | ' + t('BCC impact', 'Lewis (DL)') + ' | ' + t('BCC match score (app)', 'BCC impact') + ' |');
}
const all = result['All test sets'], [lo, hi] = bootstrapGap(all['BCC match score (app)'].win, all['Lewis + credits'].win);
out('\nAll test sets: match score minus Lewis + credits, top 1 winning side, 95% bootstrap interval ' + lo.toFixed(1) + ' to ' + hi.toFixed(1) + ' points.');
fs.mkdirSync(DATA + 'results', { recursive: true });
fs.writeFileSync(DATA + 'results/player-of-match.md', lines.join('\n') + '\n');
