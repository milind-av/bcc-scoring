// Man of the Match agreement on the ODI match set of CAMP (Ayub et al., "CAMP: A Context-Aware Cricket Players
// Performance Metric", JORS 2024, arXiv 2307.13700), against Lewis (2005) net contribution and CAMP's published figures.
// Matches: CAMP's own match IDs (data/camp-ids.txt) with ball-by-ball data and the award from Cricsheet, filtered as
// CAMP describes: Jan 2001 – Oct 2019, the ten full members minus Bangladesh and Zimbabwe, complete 50-over games with
// a winner, both innings totals within two standard deviations of the mean. The app's model is tuned on T20 only and
// runs here unchanged.
// Usage: node research/camp-odi.mjs
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDir, usable, toState, inningsTotals } from './lib/cricsheet.mjs';
import { fitResources } from './lib/dl.mjs';
import { matchRows, firstInningsAverage } from './lib/features.mjs';
import { hits, rate, mcnemar, fmtP, normalP } from './lib/stats.mjs';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));
const S = await import('../backend/worker/shared.mjs'), E = (await import('../backend/worker/engine.mjs')).default;
const ids = new Set(fs.readFileSync(DATA + 'camp-ids.txt', 'utf8').split('\n').filter(Boolean));
const TEAMS = new Set(['Australia', 'England', 'India', 'New Zealand', 'Pakistan', 'South Africa', 'Sri Lanka', 'West Indies']);
const odis = readDir(DATA + 'odis'), found = odis.filter(x => ids.has(x.id));
const cand = found.filter(x => x.j.info.dates[0] >= '2001-01-01' && x.j.info.dates[0] <= '2019-10-31' && x.j.info.teams.every(t => TEAMS.has(t)) && usable(x, 50)).map(x => ({ ...x, t: inningsTotals(x) }));
const ms = k => { const v = cand.map(c => c.t[k]), m = v.reduce((a, b) => a + b, 0) / v.length; return [m, Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length)]; };
const [m1, s1] = ms(0), [m2, s2] = ms(1);
const keep = cand.filter(c => Math.abs(c.t[0] - m1) <= 2 * s1 && Math.abs(c.t[1] - m2) <= 2 * s2);
console.log('CAMP match IDs', ids.size, '· on Cricsheet', found.length, '· after CAMP\'s filters', keep.length, '· first innings', m1.toFixed(0), '±', s1.toFixed(0), '· second', m2.toFixed(0), '±', s2.toFixed(0));

const st = toState(keep), { R } = fitResources(st.matches, 50), a = S.season_(st), firstAvg = firstInningsAverage(st.matches);
console.log('Duckworth-Lewis resources fitted to these first innings, against the published Standard Edition table:',
  [[20, 0, 0.589], [30, 4, 0.549], [10, 2, 0.325]].map(([u, w, t]) => 'R(' + u + ' overs, ' + w + ' down) ' + R(u, w).toFixed(3) + ' (table ' + t + ')').join(', '));
const groups = st.matches.map(m => { const w = E.winnerID(m); return w && a.matches[m.id] ? matchRows(m, a.matches[m.id], w, R, firstAvg, 235) : null; }).filter(Boolean);
const rules = {
  'Lewis (DL), Z = this set\'s average first innings': p => p.lnc,
  'Lewis (DL), Z = 235 as in Lewis 2005': p => p.lncZ,
  'Lewis, bowling × 0.2 (CAMP\'s weights)': p => p.lncBat + 0.2 * p.lncBowl,
  'BCC impact (T20-tuned, unchanged)': p => p.imp,
  'BCC match score (T20-tuned, unchanged)': p => p.ms,
};
const H = {};
console.log('\n| Rule | Winning side top 1 / 2 / 3 | All 22 top 1 / 2 / 3 |\n| --- | --- | --- |');
console.log('| CAMP, as published (961 matches, weights tuned on the same awards) | 66.3 / 83.1 / 90.2 | 47.6 / 71.3 / 82.1 |');
console.log('| Lewis, as published by CAMP | 60.8 / 81.5 / 89.9 | 47.9 / 67.6 / 80.4 |');
for (const [name, f] of Object.entries(rules)) {
  const w = hits(groups.map(g => g.filter(r => r.win)), f), all = hits(groups, f); H[name] = w;
  console.log('| ' + name + ' | ' + [1, 2, 3].map(k => rate(w, k).toFixed(1)).join(' / ') + ' | ' + [1, 2, 3].map(k => rate(all, k).toFixed(1)).join(' / ') + ' |');
}
console.log('\nPaired tests, winning side top 1 (McNemar, exact):');
for (const other of ['Lewis (DL), Z = 235 as in Lewis 2005', 'Lewis, bowling × 0.2 (CAMP\'s weights)']) {
  const x = mcnemar(H['BCC match score (T20-tuned, unchanged)'], H[other]);
  console.log('  match score v ' + other + ': only match score right ' + x.b + ', only the other right ' + x.c + ', p ' + fmtP(x.p));
}
// Against CAMP's published 66.3% on 961 matches: a two-proportion z test. Only approximate: the match sets overlap
// heavily rather than being independent, and CAMP's weights were tuned on those same awards.
const n1 = groups.length, p1 = rate(H['BCC match score (T20-tuned, unchanged)']) / 100, n2 = 961, p2 = 0.663, p = (p1 * n1 + p2 * n2) / (n1 + n2), z = (p1 - p2) / Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
console.log('  match score ' + (100 * p1).toFixed(1) + '% (' + n1 + ' matches) v CAMP published 66.3%: z ' + z.toFixed(2) + ', p ≈ ' + fmtP(normalP(z)) + ' (approximate)');
