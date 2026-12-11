// Scoring rules against the official award: top-k agreement, a conditional-logit fit of extra award credits,
// McNemar's paired test and a bootstrap interval. A "group" is one match's candidate rows (see features.mjs).

// Does the rule's top k contain an official Player of the Match? Returns per-match 0/1 for k = 1, 2, 3.
export function hits(groups, score) {
  return groups.map(g => { const o = [...g].sort((a, b) => score(b) - score(a)); return [1, 2, 3].map(k => (o.slice(0, k).some(p => p.pom) ? 1 : 0)); });
}
export const rate = (h, k = 1) => (100 * h.reduce((n, x) => n + x[k - 1], 0)) / h.length;

function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]]; const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) { if (r === c) continue; const f = M[r][c] / d; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}

// Conditional logit (one award per match), fitted exactly by Newton's method on standardised features with a ridge
// penalty lam. Returns a scoring function over rows, plus the weights in the features' own units.
export function fitLogit(groups, names, lam) {
  const K = names.length, X = groups.map(g => g.map(p => names.map(k => p[k])));
  const mu = new Array(K).fill(0), sd = new Array(K).fill(0); let n = 0;
  X.forEach(g => g.forEach(r => { n++; r.forEach((v, k) => (mu[k] += v)); })); mu.forEach((v, k) => (mu[k] = v / n));
  X.forEach(g => g.forEach(r => r.forEach((v, k) => (sd[k] += (v - mu[k]) ** 2)))); sd.forEach((v, k) => (sd[k] = Math.sqrt(v / n) || 1));
  const Z = X.map(g => g.map(r => r.map((v, k) => (v - mu[k]) / sd[k]))), Y = groups.map(g => g.map(p => (p.pom ? 1 : 0)));
  let w = new Array(K).fill(0);
  for (let it = 0; it < 30; it++) {
    const gr = w.map(x => -lam * x), H = w.map((_, i) => w.map((_, j) => (i === j ? -lam : 0)));
    Z.forEach((g, gi) => {
      const y = Y[gi], ny = y.reduce((a, b) => a + b, 0); if (!ny) return;
      const z = g.map(r => r.reduce((s, v, k) => s + w[k] * v, 0)), mx = Math.max(...z), ex = z.map(v => Math.exp(v - mx)), su = ex.reduce((a, b) => a + b, 0), pr = ex.map(e => e / su);
      const xbar = new Array(K).fill(0); g.forEach((r, j) => r.forEach((v, k) => (xbar[k] += pr[j] * v)));
      g.forEach((r, j) => { if (y[j]) r.forEach((v, k) => (gr[k] += (v - xbar[k]) / ny)); });   // a few matches name two
      g.forEach((r, j) => { for (let a = 0; a < K; a++) { const da = r[a] - xbar[a]; for (let c = 0; c < K; c++) H[a][c] -= pr[j] * da * (r[c] - xbar[c]); } });
    });
    const step = solve(H, gr.map(x => -x)); w = w.map((x, k) => x + step[k]);
    if (Math.max(...step.map(Math.abs)) < 1e-8) break;
  }
  const score = p => names.reduce((s, k, j) => s + (w[j] * (p[k] - mu[j])) / sd[j], 0);
  score.weights = Object.fromEntries(names.map((k, j) => [k, w[j] / sd[j]]));
  return score;
}

// Every season held out in turn while the rest set the weights. bySeason: { season: groups }.
export function leaveOneSeasonOut(bySeason, names, lam) {
  const out = [];
  for (const s of Object.keys(bySeason)) { const f = fitLogit(Object.keys(bySeason).filter(x => x !== s).flatMap(x => bySeason[x]), names, lam); out.push(...hits(bySeason[s], f)); }
  return out;
}

// McNemar's test on paired top-1 hits, exact two-sided binomial p. b = matches only the first rule got right.
export function mcnemar(h1, h2) {
  let b = 0, c = 0; h1.forEach((x, i) => { if (x[0] && !h2[i][0]) b++; if (!x[0] && h2[i][0]) c++; });
  const n = b + c, k = Math.min(b, c);
  if (!n) return { b, c, p: 1 };
  let lp = -n * Math.LN2, acc = -Infinity;   // log P(X = j) under Binomial(n, 1/2), summed for j <= k
  for (let j = 0; j <= k; j++) { acc = Math.max(acc, lp) + Math.log1p(Math.exp(-Math.abs(acc - lp))); lp += Math.log(n - j) - Math.log(j + 1); }
  return { b, c, p: Math.min(1, 2 * Math.exp(acc)) };
}

// 95% bootstrap interval (matches resampled) for the gap in top-1 agreement, in percentage points.
export function bootstrapGap(h1, h2, reps = 4000, seed = 7) {
  let s = seed; const rnd = () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648, gaps = [], n = h1.length;
  for (let r = 0; r < reps; r++) { let d = 0; for (let i = 0; i < n; i++) { const j = Math.floor(rnd() * n); d += h1[j][0] - h2[j][0]; } gaps.push((100 * d) / n); }
  gaps.sort((a, b) => a - b);
  return [gaps[Math.floor(0.025 * reps)], gaps[Math.floor(0.975 * reps) - 1]];
}

// Two-sided p for a standard normal z (erfc approximation, Numerical Recipes erfcc, error < 1.2e-7).
export function normalP(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.5 * x);
  return t * Math.exp(-x * x - 1.26551223 + t * (1.00002368 + t * (0.37409196 + t * (0.09678418 + t * (-0.18628806 + t * (0.27886807 + t * (-1.13520398 + t * (1.48851587 + t * (-0.82215223 + t * 0.17087277)))))))));
}

export const fmtP = p => (p < 0.001 ? p.toExponential(0) : p.toFixed(3));
