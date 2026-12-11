// Runs the app's scoring engine over each downloaded T20 league, one season at a time (as the app runs a club
// season), and saves every match's candidate rows (lib/features.mjs) to research/data/features/<league>.json.
// Duckworth-Lewis resources for the Lewis baseline are fitted to that league's own first innings, all seasons pooled.
// Usage: node research/prepare.mjs [league ...]   (default: every league folder get-data.sh fetched)
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDir, usable, toState } from './lib/cricsheet.mjs';
import { fitResources } from './lib/dl.mjs';
import { matchRows, firstInningsAverage } from './lib/features.mjs';

const DATA = fileURLToPath(new URL('./data/', import.meta.url));
const S = await import('../backend/worker/shared.mjs'), E = (await import('../backend/worker/engine.mjs')).default;
const LEAGUES = process.argv.slice(2).length ? process.argv.slice(2) : ['ipl', 'bbl', 'psl', 'cpl', 'sat', 'bpl', 'lpl', 'ilt', 'mlc', 'ssm', 'ntb'];
fs.mkdirSync(DATA + 'features', { recursive: true });

for (const league of LEAGUES) {
  const t0 = Date.now(), all = readDir(DATA + league), ok = all.filter(x => usable(x, 20));
  const bySeason = {}; ok.forEach(x => (bySeason[x.j.info.season] = bySeason[x.j.info.season] || []).push(x));
  const states = Object.fromEntries(Object.entries(bySeason).map(([s, list]) => [s, toState(list)]));
  const { R } = fitResources(Object.values(states).flatMap(st => st.matches), 20);
  const matches = []; let ties = 0;
  for (const [season, st] of Object.entries(states).sort()) {
    const a = S.season_(st), firstAvg = firstInningsAverage(st.matches);
    for (const m of st.matches) {
      const winner = E.winnerID(m);
      if (!winner || !a.matches[m.id]) { ties++; continue; }   // tied on runs and settled by a super over
      matches.push({ id: m.id, season, date: m.date, rows: matchRows(m, a.matches[m.id], winner, R, firstAvg) });
    }
  }
  const resources = Object.fromEntries([[20, 0], [10, 0], [10, 3], [20, 5], [5, 8]].map(([u, w]) => [u + ' overs, ' + w + ' down', +R(u, w).toFixed(3)]));
  fs.writeFileSync(DATA + 'features/' + league + '.json', JSON.stringify({ league, files: all.length, usable: ok.length, superOverTies: ties, resources, matches }));
  console.log(league.padEnd(4), String(all.length).padStart(5), 'files ·', String(matches.length).padStart(5), 'matches kept ·', Object.keys(states).length, 'seasons ·', ties, 'super-over ties dropped ·', ((Date.now() - t0) / 1000).toFixed(0) + 's');
}
