/* Match charts for the scoring app and the public live-score page: win %, run worm, Manhattan and phases.
 * One copy of the code for both. Each page passes a context with its own lookups:
 * { team(id) -> {name, shortName, color}, teamName(id), name(playerID), winCurve(match) }. */
const BCCCharts = (() => {
  let ctx;
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = v => String(v === undefined || v === null ? '' : v).replace(/[&<>"']/g, c => ESC_MAP[c]);
  const fmt = (n, d) => Number.isFinite(n) ? n.toFixed(d) : '–';
  const oversText = legal => Math.floor(legal / 6) + '.' + legal % 6;
  const otherTeam = (m, id) => id === m.teamAID ? m.teamBID : m.teamAID;
  const current = m => m.innings[m.innings.length - 1];
  // Team colours are chosen by members, so each is adjusted to read on the chart surface:
  // darker on the light theme (>= 3:1 against white), lighter on the dark theme.
  function seriesColors(m) {
    const rgb = h => [0, 2, 4].map(k => parseInt(String(h || '167D62').replace('#', '').padEnd(6, '0').slice(k, k + 2), 16) || 0);
    const lum = c => c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }).reduce((n, v, k) => n + v * [0.2126, 0.7152, 0.0722][k], 0);
    const mix = (c, to, t) => c.map((v, k) => Math.round(v + (to[k] - v) * t));
    const hex = c => '#' + c.map(v => v.toString(16).padStart(2, '0')).join('');
    const fit = (c, ok, to) => { let t = 0, x = c; while (!ok(lum(x)) && t < 1) { t += 0.05; x = mix(c, to, t); } return x; };
    const cols = m.innings.map(i => { const c = rgb((ctx.team(i.battingTeamID) || {}).color); return { light: fit(c, l => l <= 0.30, [0, 0, 0]), dark: fit(fit(c, l => l >= 0.14, [255, 255, 255]), l => l <= 0.5, [0, 0, 0]) }; });
    // Two teams with near-identical colours: the second line goes neutral grey so the lines stay apart.
    if (cols[1] && cols[0].light.reduce((n, v, k) => n + Math.abs(v - cols[1].light[k]), 0) < 120) cols[1] = { light: [108, 114, 112], dark: [154, 159, 162] };
    return cols.map(c => ({ light: hex(c.light), dark: hex(c.dark) }));
  }
  function inningsTrace(inn) {
    let legal = 0, runs = 0, wk = 0;
    const pts = [[0, 0]], wickets = [], overs = [{ runs: 0, wk: 0 }];
    inn.events.forEach(e => {
      const d = e.delivery, isLegal = !['wide', 'noBall'].includes(d.extra);
      runs += d.batRuns + d.extraRuns + d.noBallByes; if (isLegal) legal++;
      if (d.wicket) { wk++; wickets.push({ x: legal / 6, y: runs, id: d.dismissedPlayerID, over: Math.ceil(legal / 6) || 1, ball: oversText(legal), score: runs + '/' + wk }); }
      pts.push([legal / 6, runs]);
      if (isLegal && legal % 6 === 0) overs[legal / 6] = { runs, wk };
    });
    return { pts, wickets, overs, legal, runs, wk };
  }
  // Duckworth–Lewis Standard Edition, as in the ICC playing conditions: resources remaining, in % of a 50-over innings,
  // with 0–30 overs left (rows; the club plays 20 to 25 overs, 30 at most) and 0–9 wickets lost (columns). Between whole
  // overs it goes in proportion. A match of N overs measures against the resources at N overs left, so the table serves any
  // length up to 30.
  const DL = '0 0 0 0 0 0 0 0 0 0|3.6 3.6 3.6 3.6 3.6 3.5 3.5 3.4 3.2 2.5|7.2 7.1 7.1 7 7 6.8 6.6 6.2 5.5 3.7|10.6 10.5 10.4 10.3 10.2 9.9 9.5 8.7 7.2 4.2|13.9 13.8 13.7 13.5 13.2 12.7 12 10.7 8.4 4.5|17.2 17 16.8 16.5 16.1 15.4 14.3 12.5 9.4 4.6|20.3 20.1 19.8 19.4 18.8 17.8 16.4 13.9 10.1 4.6|23.4 23.1 22.7 22.2 21.4 20.1 18.2 15.2 10.5 4.7|26.4 26 25.5 24.8 23.8 22.3 19.9 16.2 10.9 4.7|29.3 28.9 28.2 27.4 26.1 24.2 21.4 17.1 11.2 4.7|32.1 31.6 30.8 29.8 28.3 26.1 22.8 17.9 11.4 4.7|34.9 34.2 33.4 32.1 30.4 27.8 24 18.5 11.5 4.7|37.6 36.8 35.8 34.3 32.3 29.4 25.1 19 11.6 4.7|40.2 39.3 38.1 36.5 34.2 30.8 26.1 19.5 11.7 4.7|42.7 41.7 40.4 38.5 35.9 32.2 27 19.9 11.8 4.7|45.2 44.1 42.6 40.5 37.6 33.5 27.8 20.2 11.8 4.7|47.6 46.3 44.7 42.3 39.1 34.7 28.5 20.5 11.8 4.7|49.9 48.5 46.7 44.1 40.6 35.8 29.2 20.7 11.9 4.7|52.2 50.7 48.6 45.9 42 36.8 29.8 20.9 11.9 4.7|54.4 52.8 50.5 47.5 43.4 37.7 30.3 21.1 11.9 4.7|56.6 54.8 52.4 49.1 44.6 38.6 30.8 21.2 11.9 4.7|58.7 56.7 54.1 50.6 45.8 39.4 31.2 21.3 11.9 4.7|60.7 58.6 55.8 52 47 40.2 31.6 21.4 11.9 4.7|62.7 60.4 57.4 53.4 48 40.9 32 21.5 11.9 4.7|64.6 62.2 59 54.7 49 41.6 32.3 21.6 11.9 4.7|66.5 63.9 60.5 56 50 42.2 32.6 21.6 11.9 4.7|68.3 65.6 62 57.2 50.9 42.8 32.8 21.7 11.9 4.7|70.1 67.2 63.4 58.4 51.8 43.3 33 21.7 11.9 4.7|71.8 68.8 64.8 59.5 52.6 43.8 33.2 21.8 11.9 4.7|73.5 70.3 66.1 60.5 53.4 44.2 33.4 21.8 11.9 4.7|75.1 71.8 67.3 61.6 54.1 44.7 33.6 21.8 11.9 4.7'.split('|').map(r => r.split(' ').map(Number));
  const resources = (u, w) => { u = Math.max(0, u); const a = Math.floor(u); return w > 9 ? 0 : DL[a][w] + (u > a ? (DL[a + 1][w] - DL[a][w]) * (u - a) : 0); };
  // D/L par through a chase: the score that would tie if play stopped there, first innings × resources used ÷ resources
  // at the start (both sides having had the full overs). Each over's par is in .overs, as the whole runs that would tie.
  function dlPar(inn, N, first) {
    const full = resources(N, 0), pts = [[0, 0]], overs = [0];
    let legal = 0, wk = 0;
    inn.events.forEach(e => {
      const d = e.delivery, isLegal = !['wide', 'noBall'].includes(d.extra);
      if (d.wicket) wk++; if (isLegal) legal++;
      const par = first * (1 - resources(N - legal / 6, wk) / full);
      pts.push([legal / 6, par]); if (isLegal && legal % 6 === 0) overs[legal / 6] = Math.floor(par);
    });
    return { pts, overs };
  }
  const parGap = (runs, par) => runs === par ? 'level' : Math.abs(runs - par) + (runs > par ? ' ahead' : ' behind');
  // For the live score: the par after the latest ball of a chase, and how far the chasing side is from it.
  function parNow(m) {
    const i = m.innings;
    if (i.length !== 2 || !i[1].events.length || m.oversLimit >= DL.length) return null;
    const p = dlPar(i[1], m.oversLimit, inningsTrace(i[0]).runs).pts, par = Math.floor(p[p.length - 1][1]);
    return { par, gap: parGap(inningsTrace(i[1]).runs, par) };
  }
  function wormCard(m) {
    const inns = m.innings.filter(i => i.events.length);
    if (!inns.length) return '';
    const N = m.oversLimit, traces = inns.map(inningsTrace), cols = seriesColors(m);
    const top = Math.max(20, ...traces.map(t => t.runs)), step = top > 150 ? 50 : top > 60 ? 20 : 10, yMax = Math.ceil(top / step) * step;
    const W = 340, H = 200, L = 30, R = 58, T = 10, B = 24, pw = W - L - R, ph = H - T - B;
    const X = o => L + o / N * pw, Y = r => T + ph - r / yMax * ph, f1 = v => v.toFixed(1);
    let g = '';
    for (let r = 0; r <= yMax; r += step) g += '<line class="grid" x1="' + L + '" x2="' + (L + pw) + '" y1="' + f1(Y(r)) + '" y2="' + f1(Y(r)) + '"/><text class="axis" x="' + (L - 6) + '" y="' + f1(Y(r) + 3.5) + '" text-anchor="end">' + r + '</text>';
    const xs = N <= 10 ? 2 : 5;
    for (let o = 0; o <= N; o += xs) g += '<text class="axis" x="' + f1(X(o)) + '" y="' + (H - 6) + '" text-anchor="middle">' + o + '</text>';
    const short = i => (ctx.team(i.battingTeamID) || {}).shortName || ctx.teamName(i.battingTeamID);
    // End labels only where they don't collide; the legend always names both lines.
    const ends = traces.map(t => ({ x: X(t.legal / 6), y: Y(t.runs) })), clash = ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 14 && Math.abs(ends[0].x - ends[1].x) < 50;
    const par = inns.length === 2 && N < DL.length ? dlPar(inns[1], N, traces[0].runs) : null;
    const lines = traces.map((t, k) => '<polyline class="s' + k + '" points="' + t.pts.map(p => f1(X(p[0])) + ',' + f1(Y(p[1]))).join(' ') + '"/>').join('') +
      (par ? '<polyline class="par" points="' + par.pts.map(p => f1(X(p[0])) + ',' + f1(Y(p[1]))).join(' ') + '"/>' : '');
    const dots = traces.map((t, k) => t.wickets.map(w => '<circle class="w s' + k + '" cx="' + f1(X(w.x)) + '" cy="' + f1(Y(w.y)) + '" r="4.5"><title>' + esc(ctx.name(w.id) + ' out · ' + w.score + ' (' + w.ball + ' ov)') + '</title></circle>').join('')).join('');
    const labels = clash ? '' : traces.map((t, k) => '<text class="end" x="' + f1(ends[k].x + 6) + '" y="' + f1(ends[k].y + 4) + '">' + esc(short(inns[k])) + ' ' + t.runs + '/' + t.wk + '</text>').join('');
    const vars = cols.map((c, k) => '--c' + k + ':' + c.light + ';--d' + k + ':' + c.dark).join(';');
    const legend = inns.map((i, k) => '<span class="ckey"><i class="s' + k + '"></i>' + esc(ctx.teamName(i.battingTeamID)) + ' <b>' + traces[k].runs + '/' + traces[k].wk + '</b> <span class="tiny">(' + oversText(traces[k].legal) + ' ov)</span></span>').join('') + '<span class="ckey"><i class="dot"></i>wicket</span>' + (par ? '<span class="ckey"><i class="par"></i>D/L par</span>' : '');
    const data = { N, inns: traces.map((t, k) => ({ name: short(inns[k]), live: m.status === 'live' && inns[k] === current(m), overs: t.overs, legal: t.legal, runs: t.runs, wk: t.wk, wickets: t.wickets.map(w => ({ over: w.over, who: ctx.name(w.id), score: w.score })) })), par: par && par.overs };
    return '<div class="card worm" style="' + vars + '"><div class="eyebrow">Worm · runs by over</div><div class="clegend">' + legend + '</div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Cumulative runs by over for each innings, with wickets marked and the Duckworth–Lewis par for the chase" data-worm="' + esc(JSON.stringify(data)) + '" data-geo="' + [L, pw, N].join(',') + '">' + g + lines + dots + labels + '<line class="cross" x1="0" x2="0" y1="' + T + '" y2="' + (T + ph) + '" visibility="hidden"/></svg>' +
      '<div class="readout tiny" aria-live="polite">Tap or hover the chart for the score after any over.</div>' + overTable(m, inns, traces) + '</div>';
  }
  function overTable(m, inns, traces) {
    const n = Math.max(...traces.map(t => Math.ceil(t.legal / 6)));
    let rows = '';
    for (let o = 1; o <= n; o++) rows += '<tr><td>' + o + '</td>' + traces.map(t => { const a = t.overs[o], p = t.overs[o - 1]; if (!a && Math.ceil(t.legal / 6) !== o) return '<td>–</td><td></td>'; const end = a || { runs: t.runs, wk: t.wk }; return '<td>' + (end.runs - (p ? p.runs : 0)) + '</td><td>' + end.runs + '/' + end.wk + '</td>'; }).join('') + '</tr>';
    return '<details><summary class="tiny">Show as table</summary><table><tr><th>Over</th>' + inns.map(i => '<th colspan="2">' + esc((ctx.team(i.battingTeamID) || {}).shortName || ctx.teamName(i.battingTeamID)) + '</th>').join('') + '</tr>' + rows + '</table></details>';
  }
  // Phases: powerplay (first ~30% of overs), middle, death (last ~25%). A phase goes to the side with more runs
  // per ball after charging each wicket at a fixed runs value; within a quarter-run per over it is even.
  function phases(m) {
    const N = m.oversLimit, pp = Math.max(1, Math.round(N * 0.3)), death = Math.max(1, Math.round(N * 0.25));
    return [['Powerplay', 1, pp], ['Middle overs', pp + 1, N - death], ['Death overs', N - death + 1, N]].filter(p => p[2] >= p[1]);
  }
  function phaseCard(m) {
    const inns = m.innings.filter(i => i.events.length);
    if (!inns.length) return '';
    const wicketRuns = m.oversLimit <= 10 ? 5 : m.oversLimit <= 25 ? 6 : 8, cols = seriesColors(m);
    const stat = (inn, a, b) => { let legal = 0, runs = 0, wk = 0, balls = 0; inn.events.forEach(e => { const d = e.delivery, over = Math.floor(legal / 6) + 1, isLegal = !['wide', 'noBall'].includes(d.extra); if (over >= a && over <= b) { runs += d.batRuns + d.extraRuns + d.noBallByes; if (d.wicket) wk++; if (isLegal) balls++; } if (isLegal) legal++; }); return { runs, wk, balls }; };
    const won = {};
    const rows = phases(m).map(([label, a, b]) => {
      const st = inns.map(i => stat(i, a, b)), played = st.filter(x => x.balls);
      let verdict = '<span class="tiny">–</span>';
      if (played.length === 2 && inns.length === 2) {
        const v = st.map(x => (x.runs - wicketRuns * x.wk) / x.balls * 6), d = v[0] - v[1];
        if (Math.abs(d) < 0.25) verdict = '<span class="tiny">Even</span>';
        else { const k = d > 0 ? 0 : 1; won[k] = (won[k] || 0) + 1; verdict = '<span class="ckey"><i class="s' + k + '"></i><b>' + esc((ctx.team(inns[k].battingTeamID) || {}).shortName || ctx.teamName(inns[k].battingTeamID)) + '</b></span>'; }
      }
      const cell = x => x.balls ? '<b>' + x.runs + '/' + x.wk + '</b> <span class="tiny">' + oversText(x.balls) + ' ov · RR ' + fmt(x.runs / x.balls * 6, 1) + '</span>' : '<span class="tiny">not reached</span>';
      return '<tr><td>' + label + '<span class="sub">overs ' + a + (b > a ? '–' + b : '') + '</span></td>' + st.map(cell).map(c => '<td>' + c + '</td>').join('') + '<td>' + verdict + '</td></tr>';
    }).join('');
    const summary = inns.length === 2 && Object.keys(won).length ? Object.entries(won).sort((x, y) => y[1] - x[1]).map(([k, n]) => esc(ctx.teamName(inns[k].battingTeamID)) + ' won ' + n + ' phase' + (n === 1 ? '' : 's')).join(' · ') : '';
    return '<div class="card worm" style="' + cols.map((c, k) => '--c' + k + ':' + c.light + ';--d' + k + ':' + c.dark).join(';') + '"><div class="eyebrow">Phase by phase</div>' + (summary ? '<div><b>' + summary + '</b></div>' : '') +
      '<table class="phases"><tr><th>Phase</th>' + inns.map(i => '<th>' + esc((ctx.team(i.battingTeamID) || {}).shortName || ctx.teamName(i.battingTeamID)) + '</th>').join('') + '<th>Won</th></tr>' + rows + '</table>' +
      '<div class="tiny">Compared per ball, with each wicket counted as ' + wicketRuns + ' runs.' + (inns.length < 2 ? ' The comparison appears once both sides have batted.' : '') + '</div></div>';
  }
  // Win %: chance the side batting first wins, after every ball, across both innings. Above the middle line that
  // side is ahead (washed in its colour), below it the chasing side is.
  function winCard(m) {
    let curve; try { curve = ctx.winCurve(m); } catch (e) { return ''; }
    if (curve.length < 2) return '';
    const N = m.oversLimit, cols = seriesColors(m), first = m.innings[0], second = m.innings[1];
    const short = i => i ? (ctx.team(i.battingTeamID) || {}).shortName || ctx.teamName(i.battingTeamID) : 'Chasers';
    const chaserTeam = second ? second.battingTeamID : otherTeam(m, first.battingTeamID), chaserShort = (ctx.team(chaserTeam) || {}).shortName || ctx.teamName(chaserTeam);
    const W = 340, H = 204, L = 34, R = 8, T = 10, B = 38, pw = W - L - R, ph = H - T - B;
    const X = x => L + x / (2 * N) * pw, Y = p => T + (1 - p) * ph, f1 = v => v.toFixed(1), mid = Y(0.5);
    const line = curve.map(c => f1(X(c.x)) + ',' + f1(Y(c.p))).join(' ');
    const area = 'M' + f1(X(curve[0].x)) + ',' + f1(mid) + ' L' + line.split(' ').join(' L') + ' L' + f1(X(curve[curve.length - 1].x)) + ',' + f1(mid) + ' Z';
    let g = [1, 0.75, 0.5, 0.25, 0].map(p => '<line class="grid" x1="' + L + '" x2="' + (L + pw) + '" y1="' + f1(Y(p)) + '" y2="' + f1(Y(p)) + '"' + (p === 0.5 ? ' style="stroke:var(--muted)"' : '') + '/><text class="axis" x="' + (L - 6) + '" y="' + f1(Y(p) + 3.5) + '" text-anchor="end">' + Math.round(Math.abs(p - 0.5) * 200 / 2 + 50) + '%</text>').join('');
    g += '<line class="grid" x1="' + f1(X(N)) + '" x2="' + f1(X(N)) + '" y1="' + T + '" y2="' + (T + ph) + '"/>';
    const xs = N <= 10 ? 2 : 5;
    for (let o = 0; o <= N; o += xs) { g += '<text class="axis" x="' + f1(X(o)) + '" y="' + (H - 20) + '" text-anchor="middle">' + o + '</text>'; if (o) g += '<text class="axis" x="' + f1(X(N + o)) + '" y="' + (H - 20) + '" text-anchor="middle">' + o + '</text>'; }
    const id = 'w' + String(m.id).replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
    const wash = '<defs><clipPath id="' + id + 'a"><rect x="' + L + '" y="' + T + '" width="' + pw + '" height="' + f1(mid - T) + '"/></clipPath><clipPath id="' + id + 'b"><rect x="' + L + '" y="' + f1(mid) + '" width="' + pw + '" height="' + f1(T + ph - mid) + '"/></clipPath></defs>' +
      '<path class="wash s0" clip-path="url(#' + id + 'a)" d="' + area + '"/><path class="wash s1" clip-path="url(#' + id + 'b)" d="' + area + '"/>';
    const dots = curve.filter(c => c.wicket).map(c => '<circle class="w s' + c.innings + '" cx="' + f1(X(c.x)) + '" cy="' + f1(Y(c.p)) + '" r="4.5"/>').join('');
    const perOver = [];
    curve.forEach(c => { const k = Math.round(c.x * 6) % 6 === 0 && c.x > c.innings * N ? Math.round(c.x) : null; if (k !== null) perOver[k] = c; });
    const lastC = curve[curve.length - 1]; perOver[Math.ceil(lastC.x)] = lastC;
    const data = { kind: 'win', N, done: m.status === 'completed', first: short(first), chaser: chaserShort, overs: perOver.map(c => c ? { p: c.p, inn: c.innings, score: c.score } : null) };
    const now = lastC.p, lead = now >= 0.5 ? short(first) : chaserShort, pct = Math.round(Math.max(now, 1 - now) * 100);
    const head = m.status === 'completed' ? beforeMatch(m, lastC.p === 1 ? first.battingTeamID : lastC.p === 0 ? chaserTeam : null) : '<div><b>' + esc(lead) + ' ' + pct + '%</b> <span class="tiny">to win right now</span></div>';
    const legend = '<span class="ckey"><i class="s0"></i>above the line: ' + esc(ctx.teamName(first.battingTeamID)) + ' ahead</span><span class="ckey"><i class="s1"></i>below: ' + esc(ctx.teamName(chaserTeam)) + ' ahead</span><span class="ckey"><i class="dot"></i>wicket</span>';
    return '<div class="card worm" style="' + cols.map((c, k) => '--c' + k + ':' + c.light + ';--d' + k + ':' + c.dark).join(';') + (cols.length < 2 ? ';--c1:#6c7270;--d1:#9a9fa2' : '') + '"><div class="eyebrow">Win % · both innings</div>' + head + '<div class="clegend">' + legend + '</div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Chance of each side winning after every ball" data-chart="' + esc(JSON.stringify(data)) + '" data-geo="' + [L, pw, 2 * N].join(',') + '">' + wash + g + '<polyline class="ink" points="' + line + '"/>' + dots +
      '<text class="axis strong" x="' + f1(X(N / 2)) + '" y="' + (H - 3) + '" text-anchor="middle">' + esc(short(first)) + ' batting · overs</text><text class="axis strong" x="' + f1(X(N * 1.5)) + '" y="' + (H - 3) + '" text-anchor="middle">' + esc(chaserShort) + ' chasing · overs</text>' +
      '<line class="cross" x1="0" x2="0" y1="' + T + '" y2="' + (T + ph) + '" visibility="hidden"/></svg>' +
      '<div class="readout tiny" aria-live="polite">Tap or hover for the win chances after any over.</div><div class="tiny">From the same model that sets impact leverage: this match’s scoring rate, balls and wickets left, and the target.</div></div>';
  }
  // A finished match: what the pre-match chance said, and whether the favourites won. Only where the caller can work the
  // chance out (ctx.preMatch, the app); the public score page leaves it out.
  function beforeMatch(m, winnerID) {
    if (!ctx.preMatch) return '';
    const a = Math.round(ctx.preMatch(m) * 100), b = 100 - a, s = id => esc((ctx.team(id) || {}).shortName || ctx.teamName(id));
    const odds = a === 50 ? 'an even contest, 50–50' : s(m.teamAID) + ' ' + a + '% · ' + s(m.teamBID) + ' ' + b + '%';
    const fav = a === 50 ? null : a > 50 ? m.teamAID : m.teamBID;
    const verdict = !winnerID ? 'It ended in a tie.' : !fav ? '' : winnerID === fav ? 'The favourites won.' : s(winnerID) + ' won as the underdogs.';
    return '<div class="tiny">Before the match: <b>' + odds + '</b>.' + (verdict ? ' ' + verdict : '') + '</div>';
  }
  // Manhattan: runs in each over as columns, both innings side by side, with a dot above for each wicket.
  function manhattanCard(m) {
    const inns = m.innings.filter(i => i.events.length);
    if (!inns.length) return '';
    const N = m.oversLimit, cols = seriesColors(m);
    const per = inns.map(inn => { const o = []; let legal = 0; inn.events.forEach(e => { const d = e.delivery, k = Math.floor(legal / 6); o[k] = o[k] || { runs: 0, wk: 0 }; o[k].runs += d.batRuns + d.extraRuns + d.noBallByes; if (d.wicket) o[k].wk++; if (!['wide', 'noBall'].includes(d.extra)) legal++; }); return o; });
    const top = Math.max(6, ...per.flat().filter(Boolean).map(o => o.runs)), step = top > 20 ? 10 : 5, yMax = Math.ceil(top / step) * step;
    const W = 340, H = 180, L = 26, R = 6, T = 14, B = 24, pw = W - L - R, ph = H - T - B, slot = pw / N, bw = Math.min(24, Math.max(2, (slot - 3) / inns.length - 1));
    const Y = r => T + ph - r / yMax * ph, f1 = v => v.toFixed(1);
    let g = '';
    for (let r = 0; r <= yMax; r += step) g += '<line class="grid" x1="' + L + '" x2="' + (L + pw) + '" y1="' + f1(Y(r)) + '" y2="' + f1(Y(r)) + '"/><text class="axis" x="' + (L - 5) + '" y="' + f1(Y(r) + 3.5) + '" text-anchor="end">' + r + '</text>';
    const xs = N <= 10 ? 2 : 5;
    for (let o = xs; o <= N; o += xs) g += '<text class="axis" x="' + f1(L + (o - 0.5) * slot) + '" y="' + (H - 6) + '" text-anchor="middle">' + o + '</text>';
    const rad = Math.min(2, bw / 2);
    const bars = per.map((o, k) => o.map((v, i) => { if (!v) return ''; const x = L + i * slot + (slot - inns.length * (bw + 1)) / 2 + k * (bw + 1), y = Y(v.runs), h = T + ph - y;
      const bar = h > 0 ? '<path class="bar s' + k + '" d="M' + f1(x) + ',' + f1(T + ph) + 'V' + f1(y + rad) + 'Q' + f1(x) + ',' + f1(y) + ' ' + f1(x + rad) + ',' + f1(y) + 'H' + f1(x + bw - rad) + 'Q' + f1(x + bw) + ',' + f1(y) + ' ' + f1(x + bw) + ',' + f1(y + rad) + 'V' + f1(T + ph) + 'Z"/>' : '';
      let w = ''; for (let n = 0; n < v.wk; n++) w += '<circle class="w s' + k + '" cx="' + f1(x + bw / 2) + '" cy="' + f1(y - 5 - n * 7) + '" r="' + Math.max(2.5, Math.min(4, bw / 2 + 1)) + '"/>';
      return bar + w; }).join('')).join('');
    const legend = inns.map((i, k) => '<span class="ckey"><i class="s' + k + '"></i>' + esc(ctx.teamName(i.battingTeamID)) + '</span>').join('') + '<span class="ckey"><i class="dot"></i>wicket</span>';
    const data = { kind: 'manhattan', N, inns: per.map((o, k) => ({ name: (ctx.team(inns[k].battingTeamID) || {}).shortName || ctx.teamName(inns[k].battingTeamID), overs: o })) };
    return '<div class="card worm" style="' + cols.map((c, k) => '--c' + k + ':' + c.light + ';--d' + k + ':' + c.dark).join(';') + '"><div class="eyebrow">Manhattan · runs in each over</div><div class="clegend">' + legend + '</div>' +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Runs scored in each over by each side, with wickets marked" data-chart="' + esc(JSON.stringify(data)) + '" data-geo="' + [L, pw, N].join(',') + '">' + g + bars + '<line class="cross" x1="0" x2="0" y1="' + T + '" y2="' + (T + ph) + '" visibility="hidden"/></svg>' +
      '<div class="readout tiny" aria-live="polite">Tap or hover any over for its runs and wickets.</div></div>';
  }
  function view(m, c) {
    ctx = c;
    if (!m.innings.length || !m.innings[0].events.length) return '<div class="card worm"><div class="eyebrow">Charts</div><div class="tiny">The win %, worm, Manhattan and phase comparison appear once the first ball is bowled.</div></div>';
    return winCard(m) + wormCard(m) + manhattanCard(m) + phaseCard(m);
  }
  // Career progression: one rating across a player's completed matches, from where everyone starts (o.start, 35).
  // Ratings show as whole numbers (two digits); changes keep one decimal so a small move still shows.
  // pts: [{date, match, side, res: 'Won'|'Lost'|'Tied', before, after, impact, line}], oldest first.
  function careerCard(pts, o) {
    const n = pts.length; if (!n) return '';
    const base = o.start === undefined ? 35 : o.start, r0 = v => String(Math.round(v));
    const vals = [pts[0].before].concat(pts.map(p => p.after)), N = n, now = vals[N], start = vals[0];
    const lo0 = Math.min(...vals), hi0 = Math.max(...vals), step = hi0 - lo0 > 24 ? 10 : 5;
    const lo = Math.floor(Math.min(lo0 - 1, base) / step) * step, hi = Math.ceil(Math.max(hi0 + 1, base) / step) * step;
    const W = 340, H = 204, L = 30, R = 40, T = 26, B = 26, pw = W - L - R, ph = H - T - B;
    const X = k => L + (N ? k / N * pw : pw / 2), Y = v => T + ph - (v - lo) / (hi - lo) * ph, f1 = v => v.toFixed(1);
    const day = d => new Date(d * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    let g = '<text class="axis strong" x="0" y="10">' + esc(o.label) + ' rating</text>';
    for (let v = lo; v <= hi; v += step) g += '<line class="grid" x1="' + L + '" x2="' + (L + pw) + '" y1="' + f1(Y(v)) + '" y2="' + f1(Y(v)) + '"/><text class="axis' + (v === base ? ' strong' : '') + '" x="' + (L - 6) + '" y="' + f1(Y(v) + 3.5) + '" text-anchor="end">' + v + '</text>';
    g += '<line class="base" x1="' + L + '" x2="' + (L + pw) + '" y1="' + f1(Y(base)) + '" y2="' + f1(Y(base)) + '"/>';
    // Date under every match if they fit ("Oct 11", or the shorter "10/11"); otherwise thinned so labels never touch.
    // The start and the latest match are always labelled.
    const md = d => { const t = new Date(d * 1000); return (t.getMonth() + 1) + '/' + t.getDate(); };
    const gapFor = { long: 40, short: 28 }, every = pw / Math.max(N, 1), style = every >= gapFor.long ? 'long' : every >= gapFor.short ? 'short' : 'long', gap = gapFor[style];
    const tick = k => k === 0 ? 'Start' : style === 'long' ? day(pts[k - 1].date) : md(pts[k - 1].date);
    const xl = [0]; for (let k = 1; k <= N; k++) if (X(k) - X(xl[xl.length - 1]) >= gap) xl.push(k);
    if (xl[xl.length - 1] !== N) { if (X(N) - X(xl[xl.length - 1]) < gap && xl.length > 1) xl.pop(); xl.push(N); }
    g += xl.map(k => '<text class="axis' + (k === N ? ' strong' : '') + '" x="' + f1(X(k)) + '" y="' + (H - 8) + '" text-anchor="middle">' + esc(tick(k)) + '</text>').join('');
    const line = '<polyline class="rating" points="' + vals.map((v, k) => f1(X(k)) + ',' + f1(Y(v))).join(' ') + '"/>';
    const dots = '<circle class="pt start" cx="' + f1(X(0)) + '" cy="' + f1(Y(start)) + '" r="3"/>' + pts.map((p, k) => '<circle class="pt ' + p.res.toLowerCase() + '" cx="' + f1(X(k + 1)) + '" cy="' + f1(Y(p.after)) + '" r="4.5"/>').join('');
    // Direct labels: the current rating at the end, and the peak if it isn't the latest match.
    const peak = vals.indexOf(hi0);
    let labels = '<text class="end" x="' + f1(X(N) + 7) + '" y="' + f1(Y(now) + 4) + '">' + r0(now) + '</text>';
    if (peak > 0 && peak < N && hi0 - now >= 1 && X(N) - X(peak) > 34) labels += '<text class="axis strong" x="' + f1(X(peak)) + '" y="' + f1(Y(hi0) - 9) + '" text-anchor="middle">Peak ' + r0(hi0) + '</text>';
    const d = now - start, sign = v => (v >= 0 ? '+' : '−') + Math.abs(v).toFixed(1);
    const head = '<div class="eyebrow">' + esc(o.title) + '</div>' + (o.switcher || '') +
      '<div class="headline"><b>' + r0(now) + '</b> <span class="' + (d >= 0 ? 'pos' : 'neg') + '">' + sign(d) + '</span> <span class="tiny">since the start · ' + n + ' match' + (n === 1 ? '' : 'es') + '</span></div>';
    const legend = '<div class="clegend"><span class="ckey"><i class="line"></i>' + esc(o.label) + ' rating after each match</span><span class="ckey"><i class="dot won"></i>Won</span><span class="ckey"><i class="dot lost"></i>Lost</span><span class="ckey"><i class="dash"></i>Start (' + base + ')</span></div>';
    const data = { kind: 'career', label: o.label, start, pts: pts.map(p => ({ day: new Date(p.date * 1000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }), match: p.match, res: p.res, before: p.before, after: p.after, impact: p.impact, line: p.line })) };
    const table = '<details><summary class="tiny">Show as table</summary><table><tr><th>Date</th><th>Match</th><th>Result</th><th>' + esc(o.label) + '</th><th>Change</th></tr>' +
      pts.slice().reverse().map(p => '<tr><td>' + esc(day(p.date)) + '</td><td>' + esc(p.match) + '</td><td>' + esc(p.res) + '</td><td>' + r0(p.after) + '</td><td class="' + (p.after - p.before >= 0 ? 'pos' : 'neg') + '">' + sign(p.after - p.before) + '</td></tr>').join('') +
      '<tr><td>Start</td><td colspan="2" class="tiny">Every player starts at ' + base + '</td><td>' + r0(start) + '</td><td></td></tr></table></details>';
    return '<div class="card worm career">' + head + legend +
      '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.label + ' rating after each of ' + n + ' matches: now ' + r0(now) + ', started at ' + r0(start)) + '" data-chart="' + esc(JSON.stringify(data)) + '" data-geo="' + [L, pw, Math.max(N, 1)].join(',') + '">' + g + line + dots + labels + '<line class="cross" x1="0" x2="0" y1="' + T + '" y2="' + (T + ph) + '" visibility="hidden"/></svg>' +
      '<div class="readout tiny" aria-live="polite">Tap or hover a match to see how it changed the rating.</div>' + table + '</div>';
  }
  // Worm & chart hover readout with WeakMap-cached parsed datasets (avoids JSON.parse on every pointermove pixel).
  const hoverCache = new WeakMap();
  function getHoverMeta(svg) {
    let m = hoverCache.get(svg);
    if (!m) {
      const [L, pw, N] = svg.dataset.geo.split(',').map(Number);
      m = { data: JSON.parse(svg.dataset.worm || svg.dataset.chart), L, pw, N, cross: svg.querySelector('.cross'), readout: svg.parentNode.querySelector('.readout'), lastKey: null };
      hoverCache.set(svg, m);
    }
    return m;
  }
  function wormHover(e) {
    const svg = e.target.closest && e.target.closest('svg[data-worm],svg[data-chart]');
    if (!svg) return;
    const meta = getHoverMeta(svg), { data, L, pw, N, cross, readout } = meta;
    const box = svg.getBoundingClientRect(), vx = (e.clientX - box.left) / box.width * 340;
    const at = x => { const px = L + x / N * pw; cross.setAttribute('x1', px); cross.setAttribute('x2', px); cross.setAttribute('visibility', 'visible'); };
    if (data.kind === 'career') {
      const k = Math.max(0, Math.min(data.pts.length, Math.round((vx - L) / pw * N)));
      if (meta.lastKey === k) return; meta.lastKey = k; at(k);
      if (!k) { readout.textContent = 'Start: every player begins at ' + Math.round(data.start) + '.'; return; }
      const p = data.pts[k - 1], d = p.after - p.before;
      readout.textContent = p.day + ' · ' + p.match + ' · ' + p.res + ' — ' + data.label + ' ' + Math.round(p.before) + ' → ' + Math.round(p.after) + ' (' + (d >= 0 ? '+' : '−') + Math.abs(d).toFixed(1) + ') · impact ' + p.impact.toFixed(1) + (p.line ? ' · ' + p.line : '');
      return;
    }
    if (data.kind === 'manhattan') {
      const i = Math.max(0, Math.min(N - 1, Math.floor((vx - L) / pw * N)));
      if (meta.lastKey === i) return; meta.lastKey = i; at(i + 0.5);
      readout.textContent = 'Over ' + (i + 1) + ': ' + data.inns.map(t => { const v = t.overs[i]; return t.name + ' ' + (v ? v.runs + (v.wk ? ' (' + v.wk + ' wkt' + (v.wk > 1 ? 's' : '') + ')' : '') : '–'); }).join(' · ');
      return;
    }
    if (data.kind === 'win') {
      const x = Math.max(1, Math.min(N, Math.round((vx - L) / pw * N))), lastX = data.overs.length - 1;
      if (meta.lastKey === x) return; meta.lastKey = x; at(x);
      if (x > lastX && !data.done) { readout.textContent = 'Not bowled yet'; return; }
      const c = data.overs[Math.min(x, lastX)] || data.overs.slice(0, x + 1).filter(Boolean).pop();
      if (!c) { readout.textContent = 'Not bowled yet'; return; }
      if (x > lastX) { readout.textContent = 'Match over: ' + data.first + ' ' + Math.round(c.p * 100) + '% · ' + data.chaser + ' ' + Math.round((1 - c.p) * 100) + '%'; return; }
      const half = data.N, label = x <= half ? data.first + ' after over ' + x : data.chaser + ' after over ' + (x - half);
      readout.textContent = label + ' (' + c.score + '): ' + data.first + ' ' + Math.round(c.p * 100) + '% · ' + data.chaser + ' ' + Math.round((1 - c.p) * 100) + '%';
      return;
    }
    const o = Math.max(1, Math.min(N, Math.round((vx - L) / pw * N)));
    if (meta.lastKey === o) return; meta.lastKey = o; at(o);
    const parts = data.inns.map(t => {
      const end = t.overs[o], done = !end && Math.ceil(t.legal / 6) <= o;
      if (!end && (!done || (t.live && Math.ceil(t.legal / 6) < o))) return '';
      const score = end ? end.runs + '/' + end.wk : t.runs + '/' + t.wk + (t.live ? ' (now)' : ' (final)'), out = t.wickets.filter(w => w.over === o).map(w => w.who);
      return t.name + ' ' + score + (out.length ? ' · out: ' + out.join(', ') : '');
    }).filter(Boolean);
    const p = data.par && data.par[o], chase = data.inns[1] && data.inns[1].overs[o];
    if (p !== undefined && p !== null && chase) parts.push('D/L par ' + p + ' (' + parGap(chase.runs, p) + ')');
    readout.textContent = 'After over ' + o + ': ' + (parts.join(' — ') || 'not reached');
  }
  return { view, career: careerCard, hover: wormHover, parNow };
})();
if (typeof module !== 'undefined') module.exports = BCCCharts;
