import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import worker from '../worker/index.mjs';
import { winCurve_ } from '../worker/shared.mjs';

const require = createRequire(import.meta.url);
const E = require('../web/engine.js');
const Charts = require('../web/charts.js');
const fixture = require('../../scripts/fixture.cjs');

function rng(seed) {
  return () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
}

function playSampleMatch(seed, overs = 5) {
  const r = rng(seed), pick = a => a[Math.floor(r() * a.length)];
  const ps = [...Array(12)].map((_, n) => ({ id: 'P' + n, name: 'Player ' + n, phone: '', specialty: 'All-rounder' }));
  const A = { id: 'TA', name: 'Alpha XI', shortName: 'ALP', color: '147A5E', playerIDs: ps.slice(0, 6).map(p => p.id) };
  const B = { id: 'TB', name: 'Bravo XI', shortName: 'BRV', color: 'C13F2D', playerIDs: ps.slice(6).map(p => p.id) };
  const m = E.newMatch({ title: 'Test ' + seed, venue: 'Ground', oversLimit: overs, teamA: A, teamB: B, battingFirstTeamID: 'TA', tossNote: 'Alpha XI won the toss and chose to bat' });
  for (let innIdx = 0; innIdx < 2; innIdx++) {
    const bat = innIdx ? 'TB' : 'TA', bowl = innIdx ? 'TA' : 'TB';
    const bs = E.roster(m, bat), ws = E.roster(m, bowl);
    E.beginInnings(m, bs[0], bs[1], ws[0]);
    for (let step = 0; step < 80 && m.status === 'live'; step++) {
      const i = E.currentInnings(m);
      if (!i.strikerID || !i.nonStrikerID) {
        const out = E.dismissedIDs(i), avail = bs.filter(id => !out.has(id) && id !== i.strikerID && id !== i.nonStrikerID);
        if (!avail.length) { E.endInnings(m); break; }
        E.selectBatter(m, avail[0], !i.strikerID); continue;
      }
      if (!i.bowlerID) {
        const avail = ws.filter(id => id !== E.lastOverBowlerID(i) && !E.bowlingLimitReason(m, i, id));
        if (!avail.length) { E.endInnings(m); break; }
        E.selectBowler(m, pick(avail)); continue;
      }
      const x = r();
      try {
        if (x < 0.55) E.score(m, { batRuns: pick([0, 0, 1, 1, 2, 4, 6]) });
        else if (x < 0.65) E.score(m, { extra: 'wide', extraRuns: pick([1, 2]) });
        else if (x < 0.72) E.score(m, { extra: 'noBall', extraRuns: 1, batRuns: pick([0, 1, 4]) });
        else if (x < 0.78) E.score(m, { extra: pick(['bye', 'legBye']), extraRuns: pick([1, 2]) });
        else if (x < 0.88) E.score(m, { wicket: E.freeHit(i) ? 'runOut' : pick(['bowled', 'caught', 'lbw']), dismissedPlayerID: i.strikerID });
        else if (x < 0.92) E.retire(m, i.strikerID, r() < 0.5);
        else E.score(m, { batRuns: 0 });
      } catch (e) { if (!(e instanceof E.ScoringError)) throw e; }
    }
    if (m.status === 'live') E.endInnings(m);
  }
  return { m, teams: { TA: A, TB: B }, players: Object.fromEntries(ps.map(p => [p.id, p.name])) };
}

test('inningsBreakdown matches all individual engine stats across 50 random matches', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const { m } = playSampleMatch(seed, 4);
    for (const inn of m.innings) {
      const bd = E.inningsBreakdown(inn);
      assert.equal(bd.runs, E.runs(inn), 'runs seed ' + seed);
      assert.equal(bd.wickets, E.wickets(inn), 'wickets seed ' + seed);
      assert.equal(bd.legalBalls, E.legalBalls(inn), 'legalBalls seed ' + seed);
      assert.equal(bd.extras.total, E.extras(inn), 'extras seed ' + seed);
      assert.equal(bd.extras.wd + bd.extras.nb + bd.extras.b + bd.extras.lb, bd.extras.total, 'extras sum seed ' + seed);
      for (const b of bd.batters) {
        const ref = E.batting(inn, b.id);
        assert.equal(b.runs, ref.runs);
        assert.equal(b.balls, ref.balls);
        assert.equal(b.fours, ref.fours);
        assert.equal(b.sixes, ref.sixes);
      }
      for (const w of bd.bowlers) {
        const ref = E.bowling(inn, w.id);
        assert.equal(w.balls, ref.balls);
        assert.equal(w.runs, ref.runs);
        assert.equal(w.wickets, ref.wickets);
        assert.equal(w.overs, ref.overs);
      }
      // Partnerships total runs must equal innings runs.
      const partRuns = bd.partnerships.reduce((n, p) => n + p.runs, 0);
      assert.equal(partRuns, bd.runs, 'partnerships sum seed ' + seed);
      // Fall of wickets count matches wicket deliveries.
      const wktDeliveries = inn.events.filter(e => e.delivery.wicket).length;
      assert.equal(bd.fow.length, wktDeliveries, 'fow count seed ' + seed);
    }
  }
});

test('BCCCharts renders all 4 match charts, D/L par, career chart, and caches hover metadata', () => {
  const { m, teams, players } = playSampleMatch(7, 5);
  const ctx = {
    team: id => teams[id],
    teamName: id => teams[id].name,
    name: id => players[id] || id,
    winCurve: x => winCurve_(x, {}),
    preMatch: () => 0.54
  };
  const html = Charts.view(m, ctx);
  assert.ok(html.includes('Win % · both innings'), 'win chart present');
  assert.ok(html.includes('Worm · runs by over'), 'worm chart present');
  assert.ok(html.includes('Manhattan · runs in each over'), 'manhattan chart present');
  assert.ok(html.includes('Phase by phase'), 'phase comparison present');
  assert.ok(html.includes('D/L par'), 'D/L par overlay present on 2-innings match');

  const par = Charts.parNow(m);
  assert.ok(par && Number.isInteger(par.par) && typeof par.gap === 'string', 'parNow returns par and gap');

  const careerHtml = Charts.career([
    { date: 1700000000, match: 'ALP v BRV', res: 'Won', before: 35, after: 41.2, impact: 12.4, line: '38(22)' },
    { date: 1700100000, match: 'ALP v BRV', res: 'Lost', before: 41.2, after: 38.5, impact: -2.7, line: '11(14)' }
  ], { title: 'Rating progression', label: 'Career', start: 35 });
  assert.ok(careerHtml.includes('Rating progression') && careerHtml.includes('Peak 41'), 'career chart renders peak');

  // Test WeakMap-cached hover scrubbing on a mock SVG element.
  const wormMatch = html.match(/data-worm="([^"]+)"\s+data-geo="([^"]+)"/);
  assert.ok(wormMatch, 'worm data attributes present');
  const unesc = s => s.replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  let crossSets = 0;
  const cross = { attrs: {}, setAttribute(k, v) { this.attrs[k] = v; crossSets++; } };
  const readout = { textContent: '' };
  const svg = {
    dataset: { worm: unesc(wormMatch[1]), geo: wormMatch[2] },
    getBoundingClientRect: () => ({ left: 0, width: 340 }),
    querySelector: () => cross,
    parentNode: { querySelector: () => readout },
    closest() { return this; }
  };

  Charts.hover({ target: svg, clientX: 90 });
  assert.match(readout.textContent, /^After over \d+:/);
  const setsAfterFirst = crossSets;

  // Hovering within the exact same over short-circuits without touching the DOM.
  Charts.hover({ target: svg, clientX: 91 });
  assert.equal(crossSets, setsAfterFirst, 'redundant hover in same over skips DOM updates');

  // Clear dataset to prove subsequent moves read from the WeakMap cache instead of re-parsing JSON.
  svg.dataset.worm = 'INVALID_JSON';
  Charts.hover({ target: svg, clientX: 220 });
  assert.ok(crossSets > setsAfterFirst, 'moving to another over updates crosshair from WeakMap cache');
  assert.match(readout.textContent, /^After over \d+:/);
});

test('built web app and public scorecard bundles are valid, complete, and match UI contracts', async () => {
  const env = { GOOGLE_WEB_CLIENT_ID: '' };
  const appHtmlRes = await worker.fetch(new Request('https://crease.example/app/'), env);
  assert.equal(appHtmlRes.status, 200);
  const appHtml = await appHtmlRes.text();
  assert.ok(!appHtml.includes('/*__CHARTS_CSS__*/'), 'charts CSS inlined into app.html');
  assert.ok(!appHtml.includes('__VERSION__'), 'version placeholder replaced in app.html');
  const scriptVer = appHtml.match(/<script src="\/app\/app\.js\?v=([a-f0-9]{12})"><\/script>/);
  assert.ok(scriptVer, 'app.html version-pins app.js to prevent HTML/JS cache mismatch');
  assert.equal(appHtmlRes.headers.get('cache-control'), 'no-store', 'app.html is never served stale');
  assert.ok(appHtml.includes('data-theme="dark"') && appHtml.includes('data-theme="light"'), 'light/dark theme selectors present');
  assert.ok(appHtml.includes('.crease-strip') && appHtml.includes('.hero-kpis') && appHtml.includes('.sortpill'), 'simplified UI CSS classes present');
  assert.ok(appHtml.includes('.mcard-row .tscore{margin-left:auto'), 'match card score stays pinned to right');
  assert.ok(appHtml.includes('.searchwrap{display:flex;align-items:center'), 'search box uses flex layout so icon never overlaps input');
  assert.ok(appHtml.indexOf('input[type=text],input[type=search]') < appHtml.indexOf('.searchwrap input[type=search]'), 'base input styles precede searchwrap override');

  const appJsRes = await worker.fetch(new Request('https://crease.example/app/app.js?v=' + scriptVer[1]), env);
  assert.equal(appJsRes.status, 200);
  assert.match(appJsRes.headers.get('cache-control') || '', /immutable/, 'versioned app.js is immutably cached');
  const appJs = await appJsRes.text();
  assert.doesNotThrow(() => new Function(appJs), 'bundled /app/app.js parses cleanly as valid JS');
  assert.ok(appJs.includes('inningsBreakdown') && appJs.includes('creaseStrip') && appJs.includes('matchOptionsCard') && appJs.includes('standingPools') && appJs.includes('shortPerson'), 'new UI & performance helpers bundled');

  const pubRes = await worker.fetch(new Request('https://crease.example/?match=1&token=abc'), env);
  assert.equal(pubRes.status, 200);
  const pubHtml = await pubRes.text();
  assert.ok(!pubHtml.includes('/*__CHARTS_CSS__*/') && !pubHtml.includes('/*__CHARTS_JS__*/') && !pubHtml.includes('<?='), 'no unreplaced placeholders in public page');
  assert.ok(!pubHtml.includes('starts at 50 / 50 / 50'), 'stale 50/50/50 rating text removed');
  assert.ok(pubHtml.includes('start at 35') && pubHtml.includes('fow-list') && pubHtml.includes('inningsBreakdown'), 'updated public scorecard features present');

  // Verify Public.html source itself also passes build-worker invariants.
  const srcPublic = readFileSync(new URL('../Public.html', import.meta.url), 'utf8');
  assert.ok(srcPublic.includes('function refresh(){') && srcPublic.includes('\ndocument.querySelectorAll'), 'build-worker splice markers preserved');
  assert.ok(fixture.players.length > 0 && fixture.matches.length > 0, 'fixture remains intact');
});
