// Duckworth-Lewis resources and Lewis (2005) net contribution, for any limited-overs match in the engine's format.
// Resources follow the Duckworth-Lewis model: expected further runs Z(u, w) = Z0(w) · (1 − exp(−b(w) · u)) with u overs
// left and w wickets lost, fitted to the dataset's own completed first innings (the professional DLS table is not public).
export function fitResources(matches, N) {
  const sum = {}, cnt = {};
  for (const m of matches) { if (m.oversLimit !== N || !m.innings[0]) continue; const inn = m.innings[0], ev = inn.events;
    const total = ev.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + (e.delivery.noBallByes || 0), 0);
    let legal = 0, wk = 0, scored = 0;
    for (const e of ev) { const k = (N * 6 - legal) + ':' + wk; sum[k] = (sum[k] || 0) + (total - scored); cnt[k] = (cnt[k] || 0) + 1;
      const d = e.delivery; scored += d.batRuns + d.extraRuns + (d.noBallByes || 0); if (!['wide', 'noBall'].includes(d.extra)) legal++; if (d.dismissedPlayerID) wk++; } }
  // Fit Z0(w), b(w) per wickets lost by weighted least squares (grid on b, closed form for Z0).
  const par = [];
  for (let w = 0; w <= 9; w++) { const pts = Object.keys(cnt).map(k => k.split(':').map(Number)).filter(([, ww]) => ww === w).map(([balls]) => ({ u: balls / 6, y: sum[balls + ':' + w] / cnt[balls + ':' + w], n: cnt[balls + ':' + w] }));
    let best = null; for (let b = 0.005; b <= 0.6; b += 0.0025) { const f = pts.map(p => 1 - Math.exp(-b * p.u)); const num = pts.reduce((s, p, i) => s + p.n * p.y * f[i], 0), den = pts.reduce((s, p, i) => s + p.n * f[i] * f[i], 0); const Z0 = den ? num / den : 0; const err = pts.reduce((s, p, i) => s + p.n * (p.y - Z0 * f[i]) ** 2, 0); if (!best || err < best.err) best = { Z0, b, err }; }
    par.push(best && pts.length >= 5 ? best : null); }
  for (let w = 1; w <= 9; w++) if (!par[w]) par[w] = { Z0: par[w - 1].Z0 * 0.6, b: par[w - 1].b };   // thin data: scale down from the row above
  const Z = (u, w) => w >= 10 || u <= 0 ? 0 : par[w].Z0 * (1 - Math.exp(-par[w].b * u));
  // Resources can only fall: more wickets lost or fewer overs left never leaves more.
  const R = (u, w) => { let v = Z(u, w); for (let x = w + 1; x <= 9; x++) v = Math.max(v, Z(u, x)); return Math.min(v, ...Array.from({ length: w + 1 }, (_, x) => Z(u, x))) / Z(N, 0); };
  return { R, par };
}
// Lewis net contribution, ball by ball. Z = expected runs with full resources: the average first-innings total (first
// innings), the target (second innings). A ball uses resources ΔR; expected runs = Z·ΔR. Batter: runs − expected, and a
// dismissal costs the resources the wicket took. Bowler: expected − runs conceded (bat runs, wides, no-balls), plus the
// wicket's resources unless it was a run out.
export function lnc(m, R, firstAvg) {
  const N = m.oversLimit, bat = {}, bowl = {}, add = (o, id, v) => { if (id) o[id] = (o[id] || 0) + v; };
  m.innings.slice(0, 2).forEach((inn, k) => {
    const first = m.innings[0].events.reduce((n, e) => n + e.delivery.batRuns + e.delivery.extraRuns + (e.delivery.noBallByes || 0), 0);
    const Z = k === 0 ? firstAvg : first + 1;
    let legal = 0, wk = 0;
    for (const e of inn.events) { const d = e.delivery, isLegal = !['wide', 'noBall'].includes(d.extra), u = (N * 6 - legal) / 6, u2 = (N * 6 - legal - (isLegal ? 1 : 0)) / 6;
      const used = Z * (R(u, wk) - R(u2, wk)), conceded = d.batRuns + (['wide', 'noBall'].includes(d.extra) ? d.extraRuns : 0);
      if (d.extra !== 'wide') add(bat, e.strikerID, d.batRuns - used);
      add(bowl, e.bowlerID, used - conceded);
      if (d.dismissedPlayerID && wk < 10) { const cost = Z * (R(u2, wk) - R(u2, wk + 1)); add(bat, d.dismissedPlayerID, -cost); if (d.wicket !== 'runOut') add(bowl, e.bowlerID, cost); wk++; }
      if (isLegal) legal++; } });
  return { bat, bowl };
}
