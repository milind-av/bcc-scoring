// The public score page as the Worker serves it. Every refresh asks only for what changed since the copy on screen
// (see sync.js): "unchanged", the new balls, or the whole match when something it depends on changed. Live impact and
// the win chart are worked out here, from the squads' ratings the server sent with the match.
let live = null;
function view(l) {
  const c = l.ctx, m = l.match, A = BCCAnalytics, ratings = c.ratings || {}, names = Object.fromEntries(c.players.map(p => [p.id, p.name]));
  let analysis = m.status === 'completed' && c.analysis ? c.analysis : null;
  if (!analysis) { analysis = { impacts: A.impacts_(m, ratings), changes: [] }; analysis.impacts.forEach(i => { i.explanation = A.explanation_(i, m, names, ratings); }); }
  return { club: c.club, players: c.players, teams: c.teams, match: m, analysis, awards: m.status === 'completed' ? c.awards || [] : [], winCurve: A.winCurve_(m, c.before || ratings) };
}
async function refresh(retry) {
  if (!MATCH_ID || !TOKEN) { $('loading').textContent = 'Open the match link shared by your club to view live scores.'; return; }
  if (pending && retry !== true) return;
  pending = true;
  try {
    const q = new URLSearchParams({ match: MATCH_ID, token: TOKEN, v: '2' });
    if (CLUB) q.set('club', CLUB);
    if (live) { q.set('rev', live.rev); q.set('have', BCCSync.shape(live.match)); }
    const r = await fetch('/public?' + q, { cache: 'no-store' }), data = await r.json();
    if (!r.ok || data.error) throw new Error(data.error || 'Unable to refresh');
    if (data.unchanged) {
      pending = false; refreshedAt = Date.now(); $('connection').classList.remove('error');
      $('updated').textContent = 'Updated ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      return;
    }
    if (data.delta) {
      const m = BCCSync.apply(live.match, data.delta);
      if (!m) { live = null; return refresh(true); }   // this copy didn't match: fetch the whole match once
      live = { rev: data.rev, ctx: live.ctx, match: m };
    } else live = { rev: data.rev, ctx: data, match: data.match };
    success(view(live));
  } catch (e) { failure(e); }
}
