/* Crease web app: club cricket scoring for many clubs. A sign-in (Google or an access key) opens one club at a time;
 * every request names that club. Every change is applied to a local copy first (saved in this browser), then sent
 * with an optimistic revision check. */
(function () {
  'use strict';
  const E = BCCEngine;
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const clone = v => JSON.parse(JSON.stringify(v));
  // Storage names predate the multi-club app; they stay so nobody is signed out by the upgrade.
  const STORE = 'bcc.web.v1', KEYSTORE = 'bcc.web.key', LASTCLUB = 'bcc.web.club';
  const APP_NAME = 'Crease';
  // A random code this browser makes for itself, so the owner can count devices per key. Nothing about the device is in it.
  const DEVICE = (() => {
    try {
      let d = localStorage.getItem('bcc.web.device');
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(d || '')) { d = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('bcc.web.device', d); }
      return d;
    } catch (e) { return ''; }
  })();
  const SPECIALTIES = ['Batter', 'Bowler', 'All-rounder', 'Wicketkeeper'];
  const GOOGLE_CLIENT_ID = (document.querySelector('meta[name="bcc-google-client-id"]') || {}).content || '';
  const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" aria-hidden="true"><g fill="#D5F478"><rect x="280" y="300" width="172" height="38" rx="19"/><rect x="476" y="300" width="172" height="38" rx="19"/><rect x="300" y="360" width="48" height="330" rx="24"/><rect x="440" y="360" width="48" height="330" rx="24"/><rect x="580" y="360" width="48" height="330" rx="24"/><rect x="230" y="724" width="564" height="32" rx="16"/></g><circle cx="722" cy="264" r="64" fill="#D5F478"/><path d="M692 209 Q670 264 708 323 M717 202 Q694 259 733 327" fill="none" stroke="#103C32" stroke-width="6" stroke-linecap="round"/></svg>';

  // ---------- Local state ----------
  // S.club is the open club ({ id, slug, name, shortName }); null until one is chosen. S.state.revision is the club
  // revision this copy is up to date with. S.state.matches holds each match's summary (engine.summary): the setup and
  // the score, without the balls.
  // S.full: the whole matches on this device (opened, scored or created here), by ID. Each gets only its new balls.
  // S.recs: for each record this copy has ('p:id', 't:id', 'm:id'), [revision, fingerprint of its JSON (a match's
  //   whole JSON, if it is here), position, deleted]. A record whose JSON no longer matches its fingerprint was
  //   changed here and goes up on the next sync. null until the club is first loaded this way.
  // S.shapes: for each whole match here, the shape of the server's copy (see sync.js), so only new balls travel.
  // S.scoring: which device scores each live match: { here, you, since, seen }.
  // S.want: records to fetch whole on the next sync (a match being opened, after a conflict, or a delta this copy
  //   couldn't use).
  // S.stats: the server's stats rows this device shows, { key: { h: hash, d: data, at: the club file's hash then } }:
  //   '' the club's ratings and career numbers, 'm:id' a finished match, 'p:id' a player's history (see stats.mjs).
  const blank = () => ({ state: { revision: 0, players: [], teams: [], matches: [] }, full: {}, stats: {}, role: 'player', email: null, club: null, pending: false, conflict: false, recs: null, shapes: {}, scoring: {}, want: [] });
  let S = blank(), loaded = false;
  const clubName = () => S.club ? S.club.name : APP_NAME, clubShort = () => S.club ? S.club.shortName : 'Club';
  let key = localStorage.getItem(KEYSTORE) || sessionStorage.getItem(KEYSTORE) || '';
  const ui = { syncing: false, issue: null, lastSynced: null, generation: 0, statKeys: new Set(), form: {}, sheet: null, tab: {}, keys: null, members: null, devices: null, newKey: null, busy: false, redo: {}, clubs: null, clubsMeta: {}, allClubs: null };
  // The club copy lives in IndexedDB, which has room for many seasons (localStorage stops at about 5 MB). A copy
  // saved in localStorage by an earlier version moves over once.
  const IDB = (() => {
    let opened = null;
    const open = () => opened || (opened = new Promise((resolve, reject) => { const r = indexedDB.open('crease', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }));
    const run = (mode, fn) => open().then(db => new Promise((resolve, reject) => { const t = db.transaction('kv', mode), req = fn(t.objectStore('kv')); t.oncomplete = () => resolve(req.result); t.onerror = t.onabort = () => reject(t.error); }));
    return { get: k => run('readonly', s => s.get(k)), set: (k, v) => run('readwrite', s => s.put(v, k)), del: k => run('readwrite', s => s.delete(k)) };
  })();
  async function loadStored() {
    let text = null;
    try { text = await IDB.get(STORE); } catch (e) { /* no IndexedDB here: localStorage below */ }
    const old = localStorage.getItem(STORE);
    if (!text && old) { text = old; try { await IDB.set(STORE, old); localStorage.removeItem(STORE); } catch (e) { /* stays in localStorage */ } }
    try {
      const saved = JSON.parse(text || 'null');
      // A copy from before summaries holds every match whole.
      if (saved && saved.state && !saved.full) { saved.full = Object.fromEntries(saved.state.matches.map(m => [m.id, m])); saved.state.matches = saved.state.matches.map(E.summary); }
      if (saved && saved.state) S = Object.assign(blank(), saved);
    } catch (e) { /* start fresh */ }
    loaded = true;
  }
  // Writes one at a time; a change made while one is being written is written straight after it.
  let writing = null, writeAgain = false;
  function persist() {
    if (writing) { writeAgain = true; return; }
    const text = JSON.stringify(S);
    writing = IDB.set(STORE, text).catch(() => {
      try { localStorage.setItem(STORE, text); } catch (e) { toast('This browser could not save the club copy. Free some storage, or export a backup from Club.'); }
    }).then(() => { writing = null; if (writeAgain) { writeAgain = false; persist(); } });
  }
  const canManage = () => S.role === 'owner' || S.role === 'admin';
  const canScore = () => S.role !== 'player';
  const players = () => S.state.players, teams = () => S.state.teams, matches = () => S.state.matches;
  const player = id => players().find(p => p.id === id);
  const team = id => teams().find(t => t.id === id);
  const name = id => (player(id) || {}).name || 'Select player';
  const teamName = id => (team(id) || {}).name || 'Team';
  const summaryOf = id => matches().find(m => m.id === id);
  const match = id => S.full[id] || null;
  // Opening a match that isn't here fetches it whole on the next sync.
  function fetchMatch(id) { if (!S.want.some(w => w.k === 'm' && w.id === id)) { S.want.push({ k: 'm', id }); sync(); } }
  const loadingMatch = id => summaryOf(id) ? (fetchMatch(id), matchCard(summaryOf(id)) + '<div class="tiny">' + (navigator.onLine ? 'Loading the match…' : 'This match isn’t on this device yet. Connect to load it.') + '</div>') : empty('Match unavailable', 'It may have been removed.');
  // Ratings, career numbers and analysis come from the server (S.stats). A row a screen shows is asked for on the
  // next sync until it is up to date with the club's stats file; until then the screen shows what this device has.
  const STATS0 = { ratings: {}, career: {}, impact: {}, awards: {} };
  const stats = () => (S.stats[''] && S.stats[''].d) || STATS0;
  function statRow(key) {
    const x = S.stats[key];
    if ((!x || x.at !== (S.stats[''] || {}).h) && !ui.statKeys.has(key)) { ui.statKeys.add(key); setTimeout(sync); }
    return x ? x.d : null;
  }
  const rating = id => stats().ratings[id] || freshRatings_();
  // A finished match's impact, awards and the squads' strength before it, from the server; for a match under way (or
  // until the server's arrive) worked out here.
  function analysisOf(m) {
    const a = m.status === 'completed' && statRow('m:' + m.id);
    if (a) return a;
    const impacts = impacts_(m, stats().ratings);
    return { impacts, before: null, awards: m.status === 'completed' ? E.awards(m, impacts) : [] };
  }
  const ratingsBefore = m => { const a = m.status === 'completed' && statRow('m:' + m.id); return a ? Object.assign({}, stats().ratings, a.before) : stats().ratings; };
  // Regular = played in at least half of the club's last 8 matches, unless an admin pinned the player
  // (player.regular true/false). Attendance alone decides when nothing is pinned.
  function attendance() {
    if (!ui.attendance) {
      const recent = matches().slice().sort((a, b) => b.date - a.date).slice(0, 8), counts = {};
      recent.forEach(m => m.teamAPlayers.concat(m.teamBPlayers).forEach(id => { counts[id] = (counts[id] || 0) + 1; }));
      ui.attendance = { counts, total: recent.length };
    }
    return ui.attendance;
  }
  function autoRegular(id) { const a = attendance(); return a.total > 0 && (a.counts[id] || 0) * 2 >= a.total; }
  // Invitees (guests the club asks along) are their own list and never count as regulars.
  function isRegular(p) { return !p.invitee && (typeof p.regular === 'boolean' ? p.regular : autoRegular(p.id)); }
  const category = p => p.invitee ? 'invitee' : isRegular(p) ? 'regular' : 'occasional';
  // Moves a player into a list: sets the pin and clears the other flag.
  function setCategory(x, to) { if (to === 'invitee') { x.invitee = true; delete x.regular; } else { delete x.invitee; x.regular = to === 'regular'; } }
  const CATEGORY_NAMES = { regular: 'regular', occasional: 'occasional', invitee: 'invitee' };

  // ---------- Server ----------
  async function call(action, extra) {
    let response;
    try { response = await fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', body: JSON.stringify(Object.assign({ action, key, device: DEVICE, club: S.club ? S.club.id : undefined }, extra || {})) }); }
    catch (e) { const err = new Error('You are offline. Changes stay saved in this browser and sync when you reconnect.'); err.code = 'OFFLINE'; throw err; }
    let body;
    try { body = await response.json(); } catch (e) { throw new Error('The server returned an unexpected response.'); }
    if (!body.ok) { const err = new Error(body.error || 'Request failed.'); err.code = body.code || 'SERVER'; err.body = body; throw err; }
    return body;
  }
  // ---------- Sync ----------
  // Every 15 seconds and after every change: send the records changed here (a match being scored as just its new
  // balls), and get the records other devices changed since S.state.revision (a match this copy follows, again as
  // just the balls it lacks). When nothing changed anywhere, the answer is a few bytes.
  const LIVE = ['live', 'inningsBreak'], LISTS = { p: 'players', t: 'teams', m: 'matches' };
  const recKey = (k, id) => k + ':' + id;
  const gunzips = typeof DecompressionStream !== 'undefined';
  function outgoing() {
    const changes = [], sent = {}, here = new Set(), skip = new Set(S.want.map(r => recKey(r.k, r.id)));
    for (const k of ['p', 't', 'm']) {
      const list = S.state[LISTS[k]], known = Object.keys(S.recs).filter(x => x[0] === k).map(x => S.recs[x][2]);
      let low = known.length ? Math.min(...known) : 0, high = known.length ? Math.max(...known) : -1;
      list.forEach((item, i) => {
        // A match changes only through its whole copy here.
        const key = recKey(k, item.id), rec = S.recs[key], x = k === 'm' ? S.full[item.id] : item;
        here.add(key);
        if (skip.has(key) || !x) return;
        const h = BCCSync.hash(JSON.stringify(x));
        if (rec && !rec[3] && rec[1] === h) return;
        // A new match goes first (as the app shows it), a new player or team last.
        const pos = rec ? rec[2] : i === 0 && list.length > 1 ? --low : ++high, c = { k, id: x.id, base: rec ? rec[0] : 0, pos };
        if (k === 'm' && rec && !rec[3] && S.shapes[x.id]) c.d = BCCSync.delta(x, S.shapes[x.id]); else c.data = x;
        changes.push(c); sent[key] = { h, pos, match: k === 'm' ? x : null };
      });
    }
    for (const key in S.recs) if (!here.has(key) && !S.recs[key][3] && !skip.has(key)) { changes.push({ k: key[0], id: key.slice(2), base: S.recs[key][0], pos: S.recs[key][2], del: 1 }); sent[key] = { del: true, pos: S.recs[key][2] }; }
    return { changes, sent };
  }
  function markSent(sent, revision) {
    for (const key in sent) {
      const x = sent[key], id = key.slice(2);
      S.recs[key] = x.del ? [revision, '', x.pos, 1] : [revision, x.h, x.pos, 0];
      if (key[0] === 'm') { if (x.match) S.shapes[id] = BCCSync.shape(x.match); else delete S.shapes[id]; }
    }
  }
  // Records and stats rows as received: JSON text, gzip (base64), or for a match its summary or a delta on the copy
  // here. Unpacking may wait, so it happens before anything in S changes.
  const unwire = x => x.j !== undefined ? x.j : x.z === undefined ? null : new Response(new Blob([Uint8Array.from(atob(x.z), c => c.charCodeAt(0))]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  async function decode(res) {
    const records = [], stats = {};
    for (const r of res.records || []) records.push({ r, text: await unwire(r) });
    for (const k in res.stats || {}) { const text = await unwire(res.stats[k]); stats[k] = text === null ? null : JSON.parse(text); }
    return { records, stats };
  }
  // Applies received records to this copy, without waiting, so no tap lands half way. A record changed here that
  // another device changed first is replaced by theirs (and this copy of it downloads as a backup), unless it was
  // asked for (wanted), which means that already happened.
  function applyRecords(res, { records, stats }, wanted) {
    const lists = res.full ? { p: [], t: [], m: [] } : { p: S.state.players.slice(), t: S.state.teams.slice(), m: S.state.matches.slice() };
    if (res.full) { S.recs = {}; S.shapes = {}; S.full = {}; }
    const replaced = [];
    let added = false;
    for (const { r, text } of records) {
      const key = recKey(r.k, r.id), list = lists[r.k], at = list.findIndex(x => x.id === r.id), rec = S.recs[key];
      // What this device has of it: for a match, its whole copy (a summary alone can't have been changed here).
      const local = r.k === 'm' ? at >= 0 && S.full[r.id] || null : at >= 0 ? list[at] : null;
      const dirty = !res.full && !wanted.has(key) && (local ? !rec || rec[3] || BCCSync.hash(JSON.stringify(local)) !== rec[1] : at < 0 && Boolean(rec && !rec[3]));
      let value = null, json = '';
      if (r.d) { value = BCCSync.apply(local, r.d); if (!value || dirty) { S.want.push({ k: r.k, id: r.id }); continue; } json = JSON.stringify(value); }
      else if (text !== null) { json = text; value = JSON.parse(text); }
      if (dirty && local) replaced.push(local);
      const item = r.k !== 'm' ? value : value ? E.summary(value) : r.s ? JSON.parse(r.s) : null;
      if (item) { if (at >= 0) list[at] = item; else { list.push(item); added = true; } } else if (at >= 0) list.splice(at, 1);
      if (r.k === 'm') { if (value) { S.full[r.id] = value; S.shapes[r.id] = BCCSync.shape(value); } else { delete S.full[r.id]; delete S.shapes[r.id]; } }
      S.recs[key] = [r.rev, value ? BCCSync.hash(json) : '', r.pos, r.del ? 1 : 0];
    }
    // Stats rows: a hash alone means the copy here is still right.
    const file = stats[''] ? res.stats[''].h : (S.stats[''] || {}).h;
    for (const k in res.stats || {}) {
      const x = S.stats[k] || {}, h = res.stats[k].h;
      delete S.stats[k];   // re-added last, so the oldest rows are the ones dropped below
      S.stats[k] = { h, d: stats[k] !== null ? stats[k] : h ? x.d : null, at: file };
      ui.statKeys.delete(k);
    }
    const rows = Object.keys(S.stats).filter(k => k);
    rows.slice(0, Math.max(0, rows.length - 30)).forEach(k => delete S.stats[k]);
    // Keep each list in the club's order; records added here and not yet sent stay where they were put.
    if (added || res.full) for (const k of ['p', 't', 'm']) {
      const list = lists[k], order = new Map(list.map((x, i) => { const rec = S.recs[recKey(k, x.id)]; return [x.id, rec ? rec[2] : i === 0 ? -1e12 : 1e12 + i]; }));
      list.sort((a, b) => order.get(a.id) - order.get(b.id));
    }
    S.state = { revision: res.revision, players: lists.p, teams: lists.t, matches: lists.m };
    if (replaced.length) { exportBackup('replaced', replaced); toast('Another device changed this first. Its version is shown; yours downloaded as a backup.'); }
    trimFull();
    return records.length > 0 || Object.keys(stats).length > 0;
  }
  // Whole matches kept here: live ones, ones with changes not yet sent, the one on screen, and the 8 opened last.
  function trimFull() {
    const ids = Object.keys(S.full), open = route().name === 'm' || route().name === 'squads' ? route().id : null;
    ids.slice(0, Math.max(0, ids.length - 8)).forEach(id => {
      const m = S.full[id], rec = S.recs && S.recs[recKey('m', id)];
      if (LIVE.includes(m.status) || id === open || !rec || BCCSync.hash(JSON.stringify(m)) !== rec[1]) return;
      delete S.full[id]; delete S.shapes[id];
    });
  }
  // Records the server refused because another device changed them first (or is scoring that match): fetch its copy.
  function refetch(list) { list.forEach(r => { if (!S.want.some(w => w.k === r.k && w.id === r.id)) S.want.push({ k: r.k, id: r.id }); }); }
  async function sync() {
    if (!loaded || !key || !S.club || ui.syncing || S.conflict) return;
    ui.syncing = true; renderTop();
    try {
      for (let round = 0; round < 6; round++) {
        const gen = ui.generation;
        // Changes saved by an earlier version of the app (one copy of the whole club) go up the old way, once.
        if (!S.recs && S.pending) {
          const res = await call('save', { state: localCopy(), expectedRevision: S.state.revision });
          if (res.role) S.role = res.role;
          if (gen === ui.generation) S.pending = false;
          persist(); continue;
        }
        const out = S.recs && S.pending ? outgoing() : { changes: [], sent: {} }, have = {};
        if (S.recs) for (const id in S.full) if (S.shapes[id] && !out.sent[recKey('m', id)]) have[id] = S.shapes[id];
        const want = S.want.slice(), wanted = new Set(want.map(r => recKey(r.k, r.id))), stats = { '': (S.stats[''] || {}).h || '' };
        ui.statKeys.forEach(k => { stats[k] = (S.stats[k] || {}).h || ''; });
        let res;
        try { res = await call('sync', { since: S.recs ? S.state.revision : -1, have, changes: out.changes, want, stats, plain: !gunzips }); }
        catch (e) {
          // Theirs wins: this copy downloads as a backup, and the server's copy comes on the next round.
          const mine = ids => ids.map(r => r.k === 'm' ? S.full[r.id] : S.state[LISTS[r.k]].find(x => x.id === r.id)).filter(Boolean);
          if (e.code === 'CONFLICT' && e.body && e.body.conflicts) { const m = mine(e.body.conflicts); if (m.length) exportBackup('replaced', m); refetch(e.body.conflicts); toast(e.message); continue; }
          if (e.code === 'SCORING_ELSEWHERE' && e.body) {
            const list = e.body.matches.map(id => ({ k: 'm', id })), m = mine(list);
            if (m.length) exportBackup('not-saved', m);
            S.scoring = e.body.scoring || S.scoring; refetch(list); ui.changed = true; toast(e.message); continue;
          }
          throw e;
        }
        const decoded = await decode(res);
        // Nothing below waits.
        if (res.role) S.role = res.role;
        if (res.accountEmail !== undefined) S.email = res.accountEmail;
        if (res.club) S.club = res.club;
        if (res.saved) markSent(out.sent, res.saved);
        S.want = S.want.filter(r => !wanted.has(recKey(r.k, r.id)));
        if (applyRecords(res, decoded, wanted)) { ui.attendance = null; ui.changed = true; }
        if (res.scoring && JSON.stringify(res.scoring) !== JSON.stringify(S.scoring)) { S.scoring = res.scoring; ui.changed = true; }
        if (gen === ui.generation) S.pending = false;
        persist(); ui.lastSynced = Date.now(); ui.issue = null;
        if (!S.pending && !S.want.length && !ui.statKeys.size) break;
      }
    } catch (e) {
      ui.issue = e.message;
      // Both need the scorer to act, so show the warning card now, not at the next tap.
      if (e.code === 'CONFLICT') { S.conflict = true; ui.changed = true; }
      if (e.code === 'UNAUTHORIZED') { ui.expired = true; ui.changed = true; }
      if (['NOT_MEMBER', 'SUSPENDED', 'NO_CLUB'].includes(e.code)) { leaveClub(e.message); ui.changed = true; }
      persist();
    } finally {
      ui.syncing = false;
      // Background refreshes must not wipe a form someone is filling in.
      if (ui.changed && !editing()) { ui.changed = false; render(); } else renderTop();
    }
  }
  // A change to players or teams, made on a copy so a failed change leaves nothing half done.
  function commit(change) {
    const next = { revision: S.state.revision, players: clone(S.state.players), teams: clone(S.state.teams), matches: S.state.matches };
    try { change(next); } catch (e) { toast(e.message || 'That change could not be saved.'); return false; }
    S.state = next; changed();
    return true;
  }
  // A whole match changed here (or added, first in the list): kept, with its summary in the match list.
  function putMatch(m, first) {
    const list = S.state.matches.slice(), at = list.findIndex(x => x.id === m.id), s = E.summary(m);
    if (at >= 0) list[at] = s; else if (first) list.unshift(s); else list.push(s);
    S.full[m.id] = m; S.state = Object.assign({}, S.state, { matches: list });
  }
  function removeMatch(id) { delete S.full[id]; S.state = Object.assign({}, S.state, { matches: S.state.matches.filter(x => x.id !== id) }); changed(); }
  function changed() { S.pending = true; ui.generation++; ui.attendance = null; persist(); render(); sync(); }
  function updateMatch(id, change, keepRedo) {
    if (!canScore()) return false;
    const now = match(id);
    if (!now) { toast('Match not found.'); return false; }
    if (elsewhereOf(now)) { toast('This match is being scored on another device. Take over to score it here.'); render(); return false; }
    if (!keepRedo) delete ui.redo[id];
    const m = clone(now);
    try { change(m); } catch (e) { toast(e.message || 'That change could not be saved.'); return false; }
    putMatch(m); changed();
    return true;
  }
  // Sign in, then open a club: the one in the link (?club=), the only one, or the last one used; otherwise choose.
  async function connect(newKey, remember) {
    key = newKey.trim();
    const res = await call('clubs', { club: undefined });
    (remember ? localStorage : sessionStorage).setItem(KEYSTORE, key);
    (remember ? sessionStorage : localStorage).removeItem(KEYSTORE);
    if (!S.pending) S = blank();
    ui.expired = false; ui.issue = null; setClubs(res);
    const pick = choiceOf(res.clubs);
    if (pick) return openClub(pick);
    persist(); location.hash = '#/clubs'; render();
  }
  const linkClub = () => new URLSearchParams(location.search).get('club');
  function choiceOf(list) {
    const active = list.filter(c => c.status === 'active'), wanted = linkClub(), last = localStorage.getItem(LASTCLUB);
    return active.find(c => wanted && (c.slug === wanted || c.id === wanted)) || (active.length === 1 ? active[0] : null) || active.find(c => c.id === last) || null;
  }
  function setClubs(res) {
    ui.clubs = res.clubs || []; ui.clubsMeta = { canCreate: res.canCreate, limit: res.clubLimit, platform: res.platform };
    if (res.accountEmail !== undefined) S.email = res.accountEmail;
  }
  async function openClub(c) {
    const switching = S.club && S.club.id !== c.id;
    if (switching && S.pending) {
      if (!confirm('Some changes in ' + S.club.name + ' have not reached the server. A backup file will download before you switch. Continue?')) return;
      exportBackup('unsynced');
    }
    const res = await call('sync', { club: c.id, since: -1, stats: { '': '' }, plain: !gunzips });
    if (!res.records || !res.role || !res.club) throw new Error('The server returned no club data.');
    // Unsynced changes made before the club was known (the upgrade from the one-club app) stay and sync now.
    const keep = S.pending && !switching;
    if (keep) Object.assign(S, { role: res.role, email: res.accountEmail || null, club: res.club });
    else { const decoded = await decode(res); S = Object.assign(blank(), { role: res.role, email: res.accountEmail || null, club: res.club, scoring: res.scoring || {} }); applyRecords(res, decoded, new Set()); }
    localStorage.setItem(LASTCLUB, res.club.id);
    ui.attendance = null; ui.issue = null; ui.expired = false; ui.lastSynced = Date.now(); ui.keys = ui.members = null; ui.redo = {}; ui.form = {}; ui.generation++;
    if (linkClub()) history.replaceState(null, '', location.pathname + location.hash);
    persist(); location.hash = '#/'; render();
    if (keep) sync();
    pushCheck(true).then(() => { if (['club', 'm'].includes(route().name)) render(); });
  }
  // The club can no longer be opened (removed, suspended or deleted): keep a backup of unsynced work, then choose again.
  function leaveClub(message) {
    if (S.pending) exportBackup('unsynced');
    const email = S.email; S = blank(); S.email = email; ui.clubs = null; ui.allClubs = null;
    persist(); location.hash = '#/clubs'; if (message) toast(message);
  }
  async function signOut() {
    if (S.pending && !confirm('Some changes have not reached the server. A backup file will download before you sign out. Continue?')) return;
    if (S.pending) exportBackup('unsynced');
    await pushOff(true, true);
    if (S.email) { try { await call('signOut'); } catch (e) { /* session is discarded locally regardless */ } }
    if (window.google && google.accounts && google.accounts.id) google.accounts.id.disableAutoSelect();
    key = ''; localStorage.removeItem(KEYSTORE); sessionStorage.removeItem(KEYSTORE); localStorage.removeItem(STORE); IDB.del(STORE).catch(() => {});
    S = blank();
    ui.attendance = null; ui.issue = null; ui.keys = ui.members = null; ui.clubs = null; ui.allClubs = null; location.hash = '#/'; render();
  }
  async function reloadServer() {
    exportBackup('before-reload');
    Object.assign(S, { recs: null, shapes: {}, want: [], pending: false, conflict: false }); ui.generation++; ui.attendance = null; ui.issue = null;
    persist(); await sync();
    if (!ui.issue) toast('Server copy loaded. Your previous copy was downloaded as a backup.', true);
  }
  // This device's copy: players, teams and the whole matches here (every match changed here is one of them).
  const localCopy = () => Object.assign({}, S.state, { matches: S.state.matches.map(x => S.full[x.id]).filter(Boolean) });
  // The whole club, from the server.
  async function downloadClub(tag) { try { exportBackup(tag, (await call('state')).state); } catch (e) { toast(e.message); } }
  function exportBackup(tag, data) {
    const blob = new Blob([JSON.stringify(data || localCopy(), null, 2)], { type: 'application/json' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = (S.club ? S.club.slug : 'crease') + '-' + (tag || 'backup') + '-' + new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-') + '.json';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  function shareURL(m) {
    // The token is fixed when the match is created, so the link is stable; it starts working as soon as the match first reaches the server.
    if (!m.shareToken) return null;
    return location.origin + '/?club=' + encodeURIComponent(S.club ? S.club.slug : '') + '&match=' + encodeURIComponent(m.id) + '&token=' + encodeURIComponent(m.shareToken);
  }

  // ---------- Routing ----------
  function route() {
    const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
    return { name: parts[0] || 'matches', id: parts[1], sub: parts[2] };
  }
  function editing() {
    const r = route();
    return ['new', 'edit-player', 'edit-team', 'squads'].includes(r.name) || (r.name === 'club' && Boolean(ui.form.clubName || ui.form.clubShort)) || Boolean(document.activeElement && document.activeElement.closest && document.activeElement.closest('main [data-form]')) || $('sheet').open;
  }
  window.addEventListener('hashchange', () => {
    // An opened match moves to the end of S.full, so it is among the last opened (see trimFull).
    const r = route(), m = r.name === 'm' && S.full[r.id];
    if (m) { delete S.full[r.id]; S.full[r.id] = m; }
    ui.form = {}; render(); window.scrollTo(0, 0);
  });

  // ---------- Rendering ----------
  function syncLabel() {
    if (ui.syncing) return ['Syncing…', ''];
    if (S.conflict) return ['Sync conflict · action needed', 'bad'];
    if (ui.expired) return ['Sign in again', 'bad'];
    if (S.pending) return ['Saved here · awaiting sync', 'warn'];
    if (ui.issue) return ['Unable to refresh', 'warn'];
    return ['Live · Cloudflare', ''];
  }
  function renderTop() {
    const r = route(), choosing = key && (!S.club || r.name === 'clubs'), nested = key && (['m', 'p', 'new', 'edit-player', 'edit-team', 'squads'].includes(r.name) || (choosing && S.club));
    const titles = { matches: clubName(), players: 'Players', teams: 'Teams', club: 'Club', new: 'New match', squads: 'Edit squads', 'edit-player': r.id ? 'Edit player' : 'New player', 'edit-team': r.id ? 'Edit team' : 'New team' };
    let title = choosing ? 'Your clubs' : titles[r.name] || clubName();
    if (r.name === 'm' && summaryOf(r.id)) title = summaryOf(r.id).title;
    if (r.name === 'p' && player(r.id)) title = player(r.id).name;
    const back = choosing ? '#/club' : { m: '#/', new: '#/', squads: '#/m/' + r.id, p: '#/players', 'edit-player': r.id ? '#/p/' + r.id : '#/players', 'edit-team': '#/teams' }[r.name];
    const [label, tone] = syncLabel();
    $('top').innerHTML = (nested ? '<a class="back" href="' + back + '">‹ Back</a>' : '<div class="logo">' + LOGO + '</div>') +
      '<h1>' + esc(key ? title : APP_NAME) + '</h1>' +
      (key && !choosing ? '<button class="sync ' + tone + '" data-act="sync-status"><i></i>' + esc(label) + '</button>' : '');
  }
  function renderTabs() {
    const r = route().name, on = { matches: 'matches', m: 'matches', new: 'matches', players: 'players', p: 'players', 'edit-player': 'players', teams: 'teams', 'edit-team': 'teams', club: 'club' }[r];
    $('tabs').hidden = !key || !S.club || r === 'clubs';
    $('tabs').innerHTML = [['matches', '#/', '🏏', 'Matches'], ['players', '#/players', '👤', 'Players'], ['teams', '#/teams', '🛡️', 'Teams'], ['club', '#/club', '⚙️', 'Club']]
      .map(([k, href, icon, text]) => '<a href="' + href + '" class="' + (on === k ? 'on' : '') + '"><b>' + icon + '</b>' + text + '</a>').join('');
  }
  function render() {
    renderTop(); renderTabs();
    const r = route(), view = $('view');
    if (!key) { view.innerHTML = signInView(); mountGoogle(); return; }
    if (!S.club || r.name === 'clubs') { view.innerHTML = alerts() + clubsView(); loadClubs(); return; }
    const views = { matches: matchesView, m: matchView, new: newMatchView, players: playersView, p: playerView, 'edit-player': editPlayerView, teams: teamsView, 'edit-team': editTeamView, club: clubView, squads: editSquadsView };
    view.innerHTML = alerts() + (views[r.name] || matchesView)(r);
    if (r.name === 'players') filterPlayers();
    if (r.name === 'club') loadOwnerData();
  }
  function alerts() {
    if (S.conflict) return '<div class="alert"><b>Another device saved first.</b> Your copy is safe in this browser. Load the server copy (your copy downloads as a backup first), then re-enter any missing balls.<div class="row" style="margin-top:10px"><button class="btn small" data-act="reload-server">Load server copy</button><button class="btn small plain" data-act="export">Download my copy</button></div></div>';
    if (ui.expired) return '<div class="alert">Your sign-in has expired or was revoked. ' + (S.club ? '<a href="#/club">Sign in again</a> from Club.' : '<a href="#" data-act="sign-out">Sign in again</a>.') + ' Unsynced changes are kept in this browser.</div>';
    return '';
  }
  // Team colour on light backgrounds; lime text in dark mode so dark colours (e.g. black) stay readable.
  const badge = (t, size) => { const color = '#' + ((t && t.color) || '167D62'); return '<span class="badge team" style="--team:' + color + (size ? ';width:' + size + 'px;height:' + size + 'px' : '') + '">' + esc((t && t.shortName) || 'XI') + '</span>'; };
  const pill = status => '<span class="pill ' + (status === 'live' ? 'live' : '') + '">' + ({ live: 'LIVE', completed: 'RESULT', inningsBreak: 'BREAK', scheduled: 'UPCOMING' }[status] || '') + '</span>';
  const fmt = (n, d) => (Math.round(n * Math.pow(10, d || 0)) / Math.pow(10, d || 0)).toFixed(d || 0);
  const empty = (title, text, action) => '<div class="card empty"><b>' + esc(title) + '</b>' + esc(text) + (action || '') + '</div>';

  // ---------- Sign in ----------
  const CREDIT = '<div class="credit">A project by Milind Patel</div>';
  function signInView() {
    return '<div class="hero"><div class="row"><div class="logo" style="width:52px;height:52px">' + LOGO + '</div><div><div class="eyebrow">Club cricket scoring</div><h2 style="color:#fff">' + APP_NAME + '</h2></div></div>' +
      '<div class="small" style="color:var(--soft-ink)">Score live matches ball by ball, rate every player, and share live scorecards, for your club, free from any browser.</div></div>' +
      (GOOGLE_CLIENT_ID ? '<div class="card"><div class="eyebrow">Sign in</div><div id="google-button" style="min-height:44px"></div><div class="tiny">Sign in with Google to open your club, or to start a new one.</div></div>' : '') +
      '<form class="card" data-form id="key-form"><div class="eyebrow">Access key</div><label class="field">Personal access key<input type="password" name="key" autocomplete="current-password" required minlength="20" placeholder="Paste the key from your club owner"></label>' +
      '<label class="check"><input type="checkbox" name="remember" checked> Keep me signed in on this device</label>' +
      '<button class="btn full" type="submit">Connect to club</button><div class="tiny">The key is sent only to the ' + APP_NAME + ' server over HTTPS. Do not use “Keep me signed in” on a shared computer.</div></form>' +
      '<div class="tiny" style="text-align:center">Spectators don’t need to sign in. Open the match link the club shares.</div>' + CREDIT;
  }
  let googleLoading = false;
  function mountGoogle() {
    if (!GOOGLE_CLIENT_ID || !$('google-button')) return;
    const draw = () => {
      google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: googleCredential, auto_select: false, cancel_on_tap_outside: true, ux_mode: 'popup' });
      google.accounts.id.renderButton($('google-button'), { theme: matchMedia('(prefers-color-scheme: dark)').matches ? 'filled_black' : 'outline', size: 'large', shape: 'pill', text: 'signin_with', width: Math.min(360, $('google-button').clientWidth || 320) });
    };
    if (window.google && google.accounts) return draw();
    if (googleLoading) return;
    googleLoading = true;
    const s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true;
    s.onload = () => { googleLoading = false; if ($('google-button')) draw(); };
    s.onerror = () => { googleLoading = false; if ($('google-button')) $('google-button').innerHTML = '<div class="tiny">Google Sign-In could not load. Use an access key, or try again online.</div>'; };
    document.head.appendChild(s);
  }
  async function googleCredential(response) {
    try {
      const r = await fetch('/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'googleSignIn', idToken: response.credential }) });
      const body = await r.json();
      if (!body.ok || !body.key) throw new Error(body.error || 'Google sign-in failed.');
      await connect(body.key, true);
    } catch (e) { toast(e.message); }
  }

  // ---------- Clubs ----------
  const ROLE_NAMES = { owner: 'Owner', admin: 'Admin', scorer: 'Scorer', player: 'Player' };
  const countOf = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
  async function loadClubs() {
    if (ui.clubsLoading || ui.clubs) return;
    ui.clubsLoading = true;
    try {
      setClubs(await call('clubs', { club: undefined }));
      if (ui.clubsMeta.platform) ui.allClubs = (await call('allClubs', { club: undefined })).clubs;
      // Opened from a club's link: go straight in if it is one of yours.
      const wanted = linkClub();
      if (wanted) {
        const hit = ui.clubs.find(c => c.status === 'active' && (c.slug === wanted || c.id === wanted));
        if (hit && (!S.club || S.club.id !== hit.id)) { ui.clubsLoading = false; return openClub(hit); }
        history.replaceState(null, '', location.pathname + location.hash);
        if (!hit) toast('That link is for a club you’re not in.');
      }
      // No club open yet: the only one, or the last one used.
      const pick = S.club ? null : choiceOf(ui.clubs);
      if (pick) { ui.clubsLoading = false; return openClub(pick); }
    } catch (e) { ui.clubs = ui.clubs || []; if (e.code === 'UNAUTHORIZED') ui.expired = true; else toast(e.message); }
    ui.clubsLoading = false;
    if (!S.club || route().name === 'clubs') render();
  }
  function clubsView() {
    const list = ui.clubs, meta = ui.clubsMeta || {};
    if (list === null) return '<div class="card"><div class="tiny">Loading your clubs…</div></div>';
    let html = '<div class="card"><div class="eyebrow">Your clubs</div>' + (list.length
      ? '<div class="list">' + list.map(c => '<a class="item" href="#/" data-act="open-club" data-id="' + esc(c.id) + '">' + badge({ shortName: c.shortName }) + '<div class="grow"><strong>' + esc(c.name) + '</strong><span class="tiny">' + esc(ROLE_NAMES[c.role] || c.role) + (c.status !== 'active' ? ' · suspended' : '') + (S.club && S.club.id === c.id ? ' · open now' : '') + '</span></div><span class="chev">›</span></a>').join('') + '</div>'
      : '<div class="tiny">You’re not in a club yet. If your club already uses ' + APP_NAME + ', ask its owner to add <b>' + esc(S.email || 'your email') + '</b> in Club → Google members. Or start your own club below.</div>') + '</div>';
    if (meta.canCreate) html += '<form class="card" data-form id="club-create"><div class="eyebrow">Start a club</div>' +
      '<label class="field">Club name<input type="text" name="clubName" maxlength="60" required autocomplete="off" placeholder="e.g. Riverside Cricket Club" value="' + esc(ui.form.clubName || '') + '"></label>' +
      '<label class="field">Short name<input type="text" name="clubShort" maxlength="5" autocomplete="off" autocapitalize="characters" placeholder="Up to 5 letters, e.g. RCC" value="' + esc(ui.form.clubShort || '') + '"></label>' +
      '<button class="btn full" type="submit">Start club</button><div class="tiny">You’ll be the club’s owner: add players and teams, then invite members by email or give out access keys. Add only the details your players are happy to share: phone numbers are seen only by the club’s owners and admins, and public score links show names and stats only.' + (meta.platform ? '' : ' Each Google account can start up to ' + countOf(meta.limit || 3, 'club') + '.') + '</div></form>';
    else if (S.email && meta.limit) html += '<div class="card tiny">You’ve started ' + countOf(meta.limit, 'club') + ', the most one account can start. Delete one to start another.</div>';
    if (meta.platform) html += platformCard();
    return html + '<div class="card row between"><span class="tiny">' + esc(S.email || 'Signed in with an access key') + '</span><button class="btn danger small" data-act="sign-out">Sign out</button></div>' + CREDIT;
  }
  // The app owner's view of every club: size, owners and activity, never a club's players or scores.
  function platformCard() {
    const list = ui.allClubs, kb = b => b < 1024 ? b + ' B' : b < 1048576 ? Math.round(b / 1024) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
    return '<div class="card"><div class="eyebrow">All clubs · app owner</div>' + (!list ? '<div class="tiny">Loading…</div>' :
      '<div class="tiny">' + countOf(list.length, 'club') + '. You see each club’s size, owners and activity, not its players or scores.</div><div class="list">' + list.map(c =>
        '<div class="item" style="display:block"><strong>' + esc(c.name) + '</strong><span class="tiny">' + esc(c.slug) + ' · ' + esc(c.owners || 'no owner') + '<br>' + countOf(c.members, 'member') + ' · ' + countOf(c.keys, 'key') + ' · ' + kb(c.bytes) + ' · ' + countOf(c.revision, 'save') + (c.lastSeen ? ' · used ' + ago(c.lastSeen) : '') + ' · started ' + new Date(c.createdAt * 1000).toLocaleDateString() + (c.status !== 'active' ? ' · <b>suspended</b>' : '') + '</span><div class="row wrap" style="margin-top:8px">' +
        '<button class="btn plain small" data-act="owner-form" data-id="' + esc(c.id) + '">Owners</button>' +
        '<button class="btn plain small" data-act="club-status" data-id="' + esc(c.id) + '" data-status="' + (c.status === 'active' ? 'suspended' : 'active') + '">' + (c.status === 'active' ? 'Suspend' : 'Resume') + '</button>' +
        '<button class="btn danger small" data-act="club-delete" data-id="' + esc(c.id) + '" data-slug="' + esc(c.slug) + '" data-name="' + esc(c.name) + '">Delete</button></div></div>' +
        (ui.ownerFor === c.id ? '<form class="card" data-form id="owner-set" data-id="' + esc(c.id) + '"><label class="field">Owner’s Google email<input type="text" inputmode="email" name="ownerEmail" autocomplete="off" placeholder="name@gmail.com" value="' + esc(ui.form.ownerEmail || '') + '"></label>' +
          '<div class="row wrap"><button class="btn small" type="submit" data-only="0">Add as an owner</button><button class="btn soft small" type="submit" data-only="1">Make sole owner</button></div><div class="tiny">Sole owner turns the current owners into admins. They take over when they next sign in with Google.</div></form>' : '')).join('') + '</div>') + '</div>' +
      // Set up a club for someone else: they own it from their first sign-in; you are not made a member.
      '<form class="card" data-form id="club-for"><div class="eyebrow">Set up a club for someone</div>' +
      '<label class="field">Club name<input type="text" name="forName" maxlength="60" autocomplete="off" value="' + esc(ui.form.forName || '') + '"></label>' +
      '<div class="grid2"><label class="field">Short name<input type="text" name="forShort" maxlength="5" autocomplete="off" autocapitalize="characters" value="' + esc(ui.form.forShort || '') + '"></label><label class="field">Owner’s Google email<input type="text" inputmode="email" name="forEmail" autocomplete="off" placeholder="name@gmail.com" value="' + esc(ui.form.forEmail || '') + '"></label></div>' +
      '<button class="btn small" type="submit">Set up club</button><div class="tiny">The owner sees the club when they sign in with that Google account. You see it here, not its players or scores.</div></form>';
  }
  // Deleting a club removes every player, match, member and key. Typing the club's address confirms it.
  function deleteClubSheet(id, slug, cname, own) {
    confirmSheet('Delete ' + cname + '?', 'Every player, team, match, member and access key of ' + cname + ' is deleted for good.' + (own ? ' A backup of the club downloads first.' : '') + ' This cannot be undone.', 'Delete club', async () => {
      const typed = prompt('To confirm, type the club’s address: ' + slug);
      if (typed === null) return;
      if (typed.trim().toLowerCase() !== slug) return toast('Not deleted: the address didn’t match.');
      try {
        if (own) await downloadClub('before-delete');
        await call('deleteClub', { club: id, confirm: slug });
        ui.clubs = null; ui.allClubs = null;
        if (S.club && S.club.id === id) { S.pending = false; leaveClub(); } else render();
        toast(cname + ' deleted.', true); render();
      } catch (e) { toast(e.message); }
    }, true);
  }

  // ---------- Matches ----------
  function matchesView() {
    const eligible = teams().filter(t => t.playerIDs.length >= 2);
    const add = canManage() ? (eligible.length >= 2 ? '<a class="btn full" href="#/new">＋ New match</a>' : '<div class="alert">Create two teams with at least two players each to start a match. <a href="#/teams">Go to Teams</a></div>') : '';
    if (!matches().length) return add + empty('No matches yet', canManage() ? 'Create teams, then start your first match.' : 'Matches the club creates will appear here.');
    const f = ui.matchFilter = ui.matchFilter || {}, sortKey = MATCH_SORTS.some(([k]) => k === ui.matchSort) ? ui.matchSort : 'new';
    const shown = matches().filter(m => matchPasses(m, f)).sort(MATCH_SORTS.find(([k]) => k === sortKey)[2]);
    const open = ui.matchOpen = ui.matchOpen || { active: true, history: true }, filtered = Object.values(f).some(Boolean);
    const section = (key, label, list, none) => '<details class="msection" data-msec="' + key + '"' + (open[key] ? ' open' : '') + '><summary>' + label + ' <span class="count">' + list.length + '</span></summary>' +
      (list.length ? list.map(matchCard).join('') : '<div class="tiny msection-none">' + (filtered ? 'No ' + label.toLowerCase() + ' matches match these filters.' : none) + '</div>') + '</details>';
    return add + matchFilters(f, sortKey, shown.length) +
      section('active', 'Active', shown.filter(m => m.status !== 'completed'), 'No live or upcoming matches.') +
      section('history', 'History', shown.filter(m => m.status === 'completed'), 'No completed matches yet.');
  }
  // Sort orders for the Matches page: [key, label, compare]. Newest first is the default.
  const matchRuns = m => m.score.reduce((n, x) => n + x[1], 0);
  const MATCH_SORTS = [
    ['new', 'Newest first', (a, b) => b.date - a.date],
    ['old', 'Oldest first', (a, b) => a.date - b.date],
    ['runs', 'Highest scoring', (a, b) => matchRuns(b) - matchRuns(a) || b.date - a.date],
    ['title', 'Title A–Z', (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }) || b.date - a.date]];
  const inXI = (m, id) => m.teamAPlayers.includes(id) || m.teamBPlayers.includes(id);
  function matchPasses(m, f) {
    return (!f.team || m.teamAID === f.team || m.teamBID === f.team) &&
      (!f.player || inXI(m, f.player)) && (!f.captain || m.teamACaptainID === f.captain || m.teamBCaptainID === f.captain) &&
      (!f.venue || (m.venue || '') === f.venue);
  }
  // Every filter's choices come from the matches themselves; a filter with fewer than two choices is left out.
  function matchFilterDefs() {
    const all = matches(), byName = (a, b) => a[1].localeCompare(b[1]);
    const teamIDs = [...new Set(all.flatMap(m => [m.teamAID, m.teamBID]))];
    const people = ids => [...new Set(ids)].filter(id => player(id)).map(id => [id, player(id).name]).sort(byName);
    return [
      ['team', 'Team', teamIDs.map(id => [id, teamName(id)]).sort(byName)],
      ['player', 'Player', people(all.flatMap(m => m.teamAPlayers.concat(m.teamBPlayers)))],
      ['captain', 'Captain', people(all.flatMap(m => [m.teamACaptainID, m.teamBCaptainID]).filter(Boolean))],
      ['venue', 'Venue', [...new Set(all.map(m => m.venue || ''))].filter(Boolean).sort().map(v => [v, v])]]
      // Leave out a filter none of whose choices would narrow the list (e.g. Team when the same two teams play every match).
      .filter(([k, , opts]) => opts.length >= 2 && opts.some(([v]) => all.some(m => !matchPasses(m, { [k]: v }))));
  }
  function matchFilters(f, sortKey, count) {
    const filtered = Object.values(f).some(Boolean);
    return '<div class="filters mfilters"><select class="fchip sort' + (sortKey !== 'new' ? ' on' : '') + '" data-msort aria-label="Sort matches">' +
      MATCH_SORTS.map(([k, t]) => '<option value="' + k + '"' + (k === sortKey ? ' selected' : '') + '>Sort: ' + t + '</option>').join('') + '</select>' +
      matchFilterDefs().map(([k, label, opts]) => '<select class="fchip' + (f[k] ? ' on' : '') + '" data-mf="' + k + '" aria-label="Filter by ' + label.toLowerCase() + '"><option value="">' + label + '</option>' +
        opts.map(([v, t]) => '<option value="' + esc(v) + '"' + (f[k] === v ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>').join('') +
      (filtered ? '<div class="filters-meta"><span class="tiny">' + count + ' of ' + matches().length + ' matches</span><button type="button" class="fchip clear" data-act="mf-clear">Clear filters</button></div>' : '') + '</div>';
  }
  // ---------- Win chance ----------
  // Pre-match chance from both squads' ratings (see preMatchChance_), shown only until the first ball: on an upcoming match's
  // card and header and in the squad pickers. It is worked out on every render from the squads as they are now, so it follows
  // any squad change, on this device or synced from another, straight away.
  const matchChance = m => preMatchChance_(m, ratingsBefore(m));
  const squadChance = (aIDs, bIDs) => preMatchChance_({ teamAPlayers: aIDs, teamBPlayers: bIDs }, stats().ratings);
  // One slim line: a two-sided bar in the teams' colours with short names. `label` leads the line in small muted text
  // (match cards, match header); `title` puts a heading above it instead (the squad pickers).
  function chanceBar(aID, bID, p, opts) {
    const o = opts || {}, a = Math.round(p * 100), b = 100 - a, ta = team(aID) || {}, tb = team(bID) || {};
    const label = (t, id) => esc(t.shortName || teamName(id));
    const seg = (t, pct) => '<i style="--team:#' + esc(t.color || '167D62') + ';flex:' + pct + '"></i>';
    const aria = ' role="img" aria-label="' + esc((o.title || o.label || 'Win chance') + ': ' + teamName(aID) + ' ' + a + '%, ' + teamName(bID) + ' ' + b + '%') + '"';
    const head = o.title ? '<div class="eyebrow">' + esc(o.title) + '</div>' : '';
    return '<div class="chance' + (o.title ? '' : ' slim') + '"' + aria + '>' + head + '<div class="chance-row">' + (o.label ? '<span class="chance-label">' + esc(o.label) + '</span>' : '') +
      '<span>' + label(ta, aID) + ' <b>' + a + '%</b></span><div class="chance-bar">' + seg(ta, a) + seg(tb, b) + '</div><span><b>' + b + '%</b> ' + label(tb, bID) + '</span></div></div>';
  }
  // The squad pickers (new match, edit squads): the chance with the ticked players, updated as each box is ticked.
  function squadChanceCard() {
    const f = ui.form, m = f.squadsFor ? match(f.squadsFor) : null, aID = m ? m.teamAID : f.teamA, bID = m ? m.teamBID : f.teamB;
    if (!aID || !bID) return '';
    const body = (f.squadA || []).length && (f.squadB || []).length ? chanceBar(aID, bID, squadChance(f.squadA, f.squadB), { title: 'Win chance with these squads' }) : '<div class="eyebrow">Win chance</div><div class="tiny">Tick players for both sides to see it.</div>';
    const saved = m && (f.squadA.join() !== m.teamAPlayers.join() || f.squadB.join() !== m.teamBPlayers.join()) ? (() => { const p = Math.round(matchChance(m) * 100); return '<div class="tiny">Saved squads: ' + esc(teamName(m.teamAID)) + ' ' + p + '% · ' + esc(teamName(m.teamBID)) + ' ' + (100 - p) + '%</div>'; })() : '';
    return body + saved;
  }
  const refreshSquadChance = () => { const el = $('squad-chance'); if (el) el.innerHTML = squadChanceCard(); };
  // A match in the list, from its summary.
  function matchCard(m) {
    const rows = [m.teamAID, m.teamBID].map(id => {
      const inn = m.score.find(x => x[0] === id), t = team(id);
      return '<div class="row">' + badge(t, 38) + '<div class="grow"><strong>' + esc(teamName(id)) + '</strong></div>' + (inn ? '<strong>' + inn[1] + '/' + inn[2] + '</strong><span class="tiny">&nbsp;' + E.overs(inn[3]) + ' ov</span>' : '') + '</div>';
    }).join('');
    const need = E.summaryNeed(m), foot = m.status === 'completed' ? E.summaryResult(m, teamName) : need ? 'Need ' + need.runs + ' from ' + need.balls + ' balls' : m.tossNote;
    // Only before the first ball: once a match is under way the score says more.
    const chance = m.status === 'scheduled' ? chanceBar(m.teamAID, m.teamBID, matchChance(m), { label: 'Win chance' }) : '';
    return '<a class="card" href="#/m/' + esc(m.id) + '" style="text-decoration:none;color:inherit"><div class="row between"><div class="eyebrow">' + esc(new Date(m.date * 1000).toLocaleDateString()) + ' · ' + m.oversLimit + ' overs</div>' + pill(m.status) + '</div><h3>' + esc(m.title) + '</h3>' + rows + chance + (foot ? '<div class="tiny">' + esc(foot) + '</div>' : '') + '</a>';
  }
  function hero(m) {
    const inn = E.currentInnings(m);
    let body;
    if (!inn) body = '<h2 style="color:#fff">' + esc(teamName(m.teamAID)) + '<br>vs ' + esc(teamName(m.teamBID)) + '</h2>' +
      chanceBar(m.teamAID, m.teamBID, matchChance(m), { label: 'Win chance' });
    else {
      const dl = m.status === 'live' && BCCCharts.parNow(m);   // D/L par after the latest ball of the chase
      body = '<div style="font-weight:650">' + esc(teamName(inn.battingTeamID)) + '</div><div class="big">' + E.runs(inn) + '/' + E.wickets(inn) + '<small>' + E.overs(E.legalBalls(inn)) + ' / ' + m.oversLimit + ' ov</small></div>' +
        '<div class="metrics"><div class="metric"><span>RUN RATE</span><strong>' + fmt(E.runRate(inn), 2) + '</strong></div>' +
        (E.target(m) ? '<div class="metric"><span>TARGET</span><strong>' + E.target(m) + '</strong></div>' : '') +
        (m.status === 'live' && E.requiredRate(m) !== null ? '<div class="metric"><span>REQ. RATE</span><strong>' + fmt(E.requiredRate(m), 2) + '</strong></div>' : '') +
        (dl ? '<div class="metric"><span>D/L PAR</span><strong>' + dl.par + ' <small>' + dl.gap + '</small></strong></div>' : '') +
        (E.freeHit(inn) && m.status === 'live' ? '<div class="metric"><span>NEXT BALL</span><strong style="color:var(--lime)">FREE HIT</strong></div>' : '') + '</div>';
      if (m.status === 'live' && m.innings.length === 2) body += '<div class="need">Need ' + E.runsRequired(m) + ' from ' + E.ballsRemaining(m) + ' balls</div>';
      if (m.status === 'completed') body += '<div class="need">' + esc(E.result(m, teamName)) + '</div>';
      if (m.status === 'inningsBreak') body += '<div class="need">' + esc(teamName(E.otherTeam(m, inn.battingTeamID))) + ' need ' + (E.runs(inn) + 1) + ' to win</div>';
    }
    return '<div class="hero"><div class="row between"><div class="eyebrow">🏏 ' + m.oversLimit + '-over match</div>' + pill(m.status) + '</div>' + body + '</div>';
  }
  // One device scores a match at a time (the server holds it for the first device to score a ball). Elsewhere: this
  // device shows the score as it syncs, and can take over.
  const elsewhereOf = m => { const s = S.scoring && S.scoring[m.id]; return s && !s.here && LIVE.includes(m.status) ? s : null; };
  const canScoreMatch = m => canScore() && !elsewhereOf(m);
  function scoringElsewhere(m) {
    const s = elsewhereOf(m);
    if (!s || !canScore()) return '';
    return '<div class="card"><div class="eyebrow">Scoring</div><b>Being scored on ' + (s.you ? 'your other device' : 'another device') + '</b><div class="tiny">Last ball ' + ago(s.seen) + '. One device scores a match at a time; the score here updates every 15 seconds.</div><button class="btn soft small" data-act="take-scoring" data-id="' + esc(m.id) + '">Take over scoring</button></div>';
  }
  async function takeScoring(id) {
    try {
      const r = await call('takeScoring', { match: id });
      S.scoring = r.scoring || S.scoring; persist(); await sync(); render(); toast('You are scoring this match now.', true);
    } catch (e) { toast(e.message); }
  }
  function matchView(r) {
    const m = match(r.id);
    if (!m) return loadingMatch(r.id);
    const tab = ui.tab[m.id] || 'score', maps = E.mapsLink(m);
    let html = hero(m);
    if (m.pitchNumber || maps) html += '<div class="row between small">' + (m.pitchNumber ? '<b class="pos">Pitch ' + esc(m.pitchNumber) + '</b>' : '<span></span>') + (maps ? '<a href="' + esc(maps) + '" target="_blank" rel="noopener noreferrer">📍 Ground directions</a>' : '') + '</div>';
    html += '<div class="segment">' + [['score', 'Score'], ['card', 'Scorecard'], ['charts', 'Charts'], ['impact', 'Impact']].map(([k, t]) => '<button data-act="tab" data-id="' + esc(m.id) + '" data-tab="' + k + '" class="' + (tab === k ? 'on' : '') + '">' + t + '</button>').join('') + '</div>';
    if (tab === 'card') return html + scorecard(m) + (canScoreMatch(m) && m.innings.length ? '<button class="btn soft full" data-act="replace" data-id="' + esc(m.id) + '">✎ Fix wrong batter or bowler…</button>' : '');
    if (tab === 'impact') return html + awardsCard(m) + impactView(m);
    if (tab === 'charts') return html + chartsView(m);
    const inn = E.currentInnings(m);
    html += awardsCard(m) + pushPrompt(m) + scoringElsewhere(m);
    if (m.status === 'scheduled' || m.status === 'inningsBreak') html += canScoreMatch(m) ? openingPanel(m) : elsewhereOf(m) && canScore() ? '' : '<div class="tiny">Waiting for a scorer to start the innings.</div>';
    else if (m.status === 'live' && canScoreMatch(m) && inn) html += (!inn.strikerID || !inn.nonStrikerID || !inn.bowlerID) ? nextPanel(m, inn) : scoringPanel(m);
    const redo = (ui.redo[m.id] || []).length;
    if (canScoreMatch(m) && inn && (E.canUndo(m) || redo)) {
      const what = undoLabel(m);
      html += '<div class="row" style="gap:10px">' + (E.canUndo(m) ? '<button class="undo grow" data-act="undo" data-id="' + esc(m.id) + '" aria-label="Undo last ball"><span aria-hidden="true">↶</span><span>Undo' + (what ? '<small>' + esc(what) + '</small>' : '') + '</span></button>' : '') +
        (redo ? '<button class="undo redo" data-act="redo" data-id="' + esc(m.id) + '" aria-label="Redo"><span aria-hidden="true">↷</span><span>Redo<small>' + redo + ' ball' + (redo > 1 ? 's' : '') + '</small></span></button>' : '') + '</div>';
    }
    if (inn) html += recentBalls(m, inn) + crease(m, inn) + overComparison(m);
    if (m.tossNote) html += '<div class="tiny">🪙 ' + esc(m.tossNote) + '</div>';
    html += shareCard(m) + deleteMatchButton(m);
    return html;
  }
  // Player name with (c) for either side's captain and 🧤 for anyone who has kept wicket in this match.
  function who(m, id) {
    const capt = m && (E.captain(m, m.teamAID) === id || E.captain(m, m.teamBID) === id);
    const keeper = m && m.innings.some(i => (i.keeperChanges || []).some(k => k.playerID === id));
    return name(id) + (capt ? ' (c)' : '') + (keeper ? ' 🧤' : '');
  }
  function chips(field, ids, selected, disabled, m) {
    return '<div class="chips">' + ids.map(id => '<button class="chip ' + (selected === id ? 'on' : '') + '" data-act="pick" data-field="' + field + '" data-id="' + esc(id) + '"' + ((disabled || []).includes(id) ? ' disabled' : '') + '>' + esc(m ? who(m, id) : name(id)) + '</button>').join('') + '</div>';
  }
  function openingPanel(m) {
    const bat = m.innings.length === 0 ? m.battingFirstTeamID : E.otherTeam(m, m.battingFirstTeamID), bowl = E.otherTeam(m, bat), f = ui.form;
    return (m.innings.length ? '' : tossCard(m)) + '<div class="card"><div class="eyebrow">' + (m.innings.length ? 'Start the chase' : 'Open the innings') + '</div>' +
      '<h3>' + esc(teamName(bat)) + ' · batting</h3><div class="tiny">Striker</div>' + chips('striker', E.roster(m, bat), f.striker, [f.nonStriker], m) +
      '<div class="tiny">Non-striker</div>' + chips('nonStriker', E.roster(m, bat), f.nonStriker, [f.striker], m) +
      '<h3>' + esc(teamName(bowl)) + ' · bowling</h3><div class="tiny">Opening bowler</div>' + chips('bowler', E.roster(m, bowl), f.bowler, [f.keeper], m) +
      '<div class="tiny">Wicketkeeper (optional, needed for stumpings)</div>' + chips('keeper', E.roster(m, bowl), f.keeper, [f.bowler], m) +
      '<button class="btn full" data-act="begin" data-id="' + esc(m.id) + '"' + (f.striker && f.nonStriker && f.bowler ? '' : ' disabled') + '>▶ ' + (m.innings.length ? 'Start the chase' : 'Start first innings') + '</button></div>';
  }
  // Before the first ball: the toss and the captains, which are usually only known on the day.
  function tossCard(m) {
    const saved = E.toss(m, teamName), half = ui.tossPick && ui.tossPick.id === m.id ? ui.tossPick : null, id = esc(m.id), sides = [m.teamAID, m.teamBID];
    const t = half ? { winnerID: half.winner || '', decision: half.decision || '' } : saved;
    const chipsFor = (k, options, value) => '<div class="chips">' + options.map(([v, label]) => '<button class="chip ' + (value === v ? 'on' : '') + '" data-act="toss" data-id="' + id + '" data-k="' + k + '" data-v="' + esc(v) + '">' + esc(label) + '</button>').join('') + '</div>';
    const captains = sides.map(x => E.captain(m, x) ? name(E.captain(m, x)) + ' (' + teamName(x) + ')' : '').filter(Boolean);
    return '<div class="card"><div class="eyebrow">Toss' + (saved ? '' : ' · not recorded yet') + '</div><div class="tiny">Won by</div>' + chipsFor('winner', sides.map(x => [x, teamName(x)]), t ? t.winnerID : '') +
      '<div class="tiny">Chose to</div>' + chipsFor('decision', [['bat', 'Bat'], ['field', 'Field']], t ? t.decision : '') +
      '<div class="tiny">' + (saved && !half ? esc(teamName(m.battingFirstTeamID)) + ' bat first.' : 'Pick who won it and what they chose. The side batting first is then set below.') + '</div>' +
      (captains.length ? '<div class="tiny">Captains: ' + esc(captains.join(' · ')) + '</div>' : '') + '</div>';
  }
  function nextPanel(m, inn) {
    const needsBatter = !inn.strikerID || !inn.nonStrikerID, f = ui.form, out = E.dismissedIDs(inn);
    const ids = needsBatter ? E.roster(m, inn.battingTeamID).filter(id => !out.has(id) && id !== inn.strikerID && id !== inn.nonStrikerID)
      : E.roster(m, inn.bowlingTeamID).filter(id => id !== E.lastOverBowlerID(inn) && id !== E.keeperID(inn) && !E.bowlingLimitReason(m, inn, id));
    const back = inn.retirements.filter(r => r.hurt && !r.returned && r.playerID !== inn.strikerID && r.playerID !== inn.nonStrikerID).map(r => r.playerID);
    return '<div class="card"><div class="eyebrow">' + (needsBatter ? 'Next batter' : 'Over complete · next bowler') + '</div>' +
      (needsBatter && back.length ? '<div class="tiny">↩ Can come back: ' + esc(back.map(name).join(', ')) + '</div>' : '') +
      (needsBatter ? '' : bowlingLimitNote(m, inn)) +
      (ids.length ? chips('next', ids, f.next, null, m) : '<div class="tiny">No eligible players remain. Use More actions to end the innings.</div>') +
      (!needsBatter && E.captain(m, inn.bowlingTeamID) ? '<div class="tiny">A new bowler from the 3rd over on is credited to the captain as a bowling change automatically.</div>' : '') +
      '<button class="btn full" data-act="next" data-id="' + esc(m.id) + '" data-batter="' + (needsBatter ? 1 : 0) + '"' + (f.next ? '' : ' disabled') + '>' + (needsBatter ? 'Send in batter →' : 'Start next over →') + '</button>' +
      '<button class="btn soft small" data-act="actions" data-id="' + esc(m.id) + '">More actions</button></div>';
  }
  function scoringPanel(m) {
    const id = esc(m.id);
    return '<div class="card"><div class="row between"><div class="eyebrow">Score this ball</div><div class="row"><button class="btn soft small" data-act="actions" data-id="' + id + '">⋯ More</button><button class="btn soft small" data-act="swap" data-id="' + id + '">⇄ Swap</button></div></div>' +
      '<div class="runs">' + [0, 1, 2, 3, 4, 6].map(n => '<button class="' + (n >= 4 ? 'four' : '') + '" data-act="runs" data-id="' + id + '" data-runs="' + n + '" aria-label="' + (n ? n + ' runs' : 'Dot ball') + '">' + (n ? n : '•') + '</button>').join('') +
      '<button class="more" data-act="delivery" data-id="' + id + '" data-wicket="0">More<br>options</button><button class="wkt" data-act="delivery" data-id="' + id + '" data-wicket="1">Wicket</button></div>' +
      '<div class="extras">' + [['wide', 'Wd', 'Wide'], ['noBall', 'Nb', 'No ball'], ['bye', 'B', 'Bye']].map(([x, t, l]) => '<button data-act="' + (x === 'wide' ? 'quick-wide' : 'delivery') + '" data-id="' + id + '" data-wicket="0" data-extra="' + x + '" aria-label="' + l + '">' + t + '<small>' + l + '</small></button>').join('') +
        '<button class="ret" data-act="retire-sheet" data-id="' + id + '" aria-label="Retire a batter">Ret<small>Retire</small></button></div>' +
      // Fielding has its own row so stops, misfields and drops get recorded as they happen (catches and run outs go with the wicket).
      '<div class="eyebrow fieldlabel">Fielding on this ball</div><div class="fieldrow">' + [['stop', '🧤 Stop', 'Runs saved'], ['misfield', 'Misfield', 'Runs cost'], ['droppedCatch', 'Drop', 'Dropped catch']].map(([k, t, l]) =>
        '<button data-act="delivery" data-id="' + id + '" data-wicket="0" data-fielding="' + k + '" aria-label="' + l + '">' + t + '<small>' + l + '</small></button>').join('') + '</div>' +
      '<div class="tiny">Every delivery is saved in this browser immediately, then synced.</div></div>';
  }
  function ballChip(m, e) {
    const d = e.delivery, cls = 'ball ' + (d.wicket ? 'w' : d.batRuns >= 4 ? 'b4' : ''), i = E.currentInnings(m);
    return canScoreMatch(m) && E.canFix(i, i.events.indexOf(e)) ? '<button class="' + cls + '" data-act="edit-ball" data-id="' + esc(m.id) + '" data-ball="' + esc(e.id) + '" aria-label="Fix ball ' + esc(E.label(d)) + '">' + esc(E.label(d)) + '</button>' : '<span class="' + cls + '">' + esc(E.label(d)) + '</span>';
  }
  function recentBalls(m, inn) {
    const balls = inn.events.slice(-12).map(e => ballChip(m, e)).join('');
    let overs = '';
    if (canScoreMatch(m) && inn.events.length - E.firstFixable(inn) > 12) {
      const groups = []; let legal = 0;
      inn.events.forEach((e, k) => { if (k < E.firstFixable(inn)) { if (E.isLegal(e.delivery.extra)) legal++; return; } const o = Math.floor(legal / 6); (groups[o] = groups[o] || []).push(e); if (E.isLegal(e.delivery.extra)) legal++; });
      overs = '<details><summary class="small pos" style="cursor:pointer;font-weight:700">Fix an earlier ball…</summary><div class="list">' + groups.map((g, o) => g ? '<div class="item"><span class="tiny" style="width:48px">Over ' + (o + 1) + '</span><div class="balls grow" style="flex-wrap:wrap">' + g.map(e => ballChip(m, e)).join('') + '</div></div>' : '').reverse().join('') + '</div></details>';
    }
    return '<div class="card"><div class="row between"><div class="eyebrow">Recent deliveries</div>' + (canScoreMatch(m) && balls ? '<span class="tiny">Tap a ball since the last wicket to fix it</span>' : '') + '</div>' + (balls ? '<div class="balls">' + balls + '</div>' : '<div class="tiny">Ready for the first ball</div>') + overs + '</div>';
  }
  function crease(m, inn) {
    const bat = [inn.strikerID, inn.nonStrikerID].filter(Boolean).map(id => { const b = E.batting(inn, id); return '<tr><td>' + esc(who(m, id)) + (id === inn.strikerID ? ' <span class="pos">◀</span>' : '') + '</td><td><b>' + b.runs + '</b></td><td>' + b.balls + '</td><td>' + b.fours + '</td><td>' + b.sixes + '</td><td>' + fmt(b.strikeRate, 1) + '</td></tr>'; }).join('');
    const bowlerID = inn.bowlerID || (inn.events.length ? inn.events[inn.events.length - 1].bowlerID : null), w = bowlerID ? E.bowling(inn, bowlerID) : null;
    return '<div class="card"><div class="eyebrow">At the crease</div><table><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>' + (bat || '<tr><td colspan="6" class="tiny">Waiting for batters</td></tr>') + '</table>' +
      (w ? '<table><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr><tr><td>' + esc(who(m, bowlerID)) + '</td><td>' + w.overs + '</td><td>' + w.runs + '</td><td><b>' + w.wickets + '</b></td><td>' + fmt(w.economy, 2) + '</td></tr></table>' : '') +
      (E.keeperID(inn) ? '<div class="tiny">🧤 Keeper: ' + esc(name(E.keeperID(inn))) + '</div>' : '') + '</div>';
  }
  function overTotals(inn) {
    const out = []; let legal = 0, runs = 0, wkts = 0;
    inn.events.forEach(e => { runs += E.total(e.delivery); if (e.delivery.wicket) wkts++; if (E.isLegal(e.delivery.extra) && ++legal % 6 === 0) out.push(runs + '/' + wkts); });
    return out;
  }
  function overComparison(m) {
    if (m.innings.length < 1) return '';
    const cols = m.innings.map(overTotals), n = Math.max(...cols.map(c => c.length));
    if (!n) return '';
    let rows = '';
    for (let o = n - 1; o >= Math.max(0, n - 6); o--) rows += '<tr><td>Over ' + (o + 1) + '</td>' + m.innings.map((_, k) => '<td>' + (cols[k][o] || '–') + '</td>').join('') + '</tr>';
    return '<div class="card"><div class="eyebrow">End-of-over comparison</div><table><tr><th></th>' + m.innings.map(i => '<th>' + esc((team(i.battingTeamID) || {}).shortName || teamName(i.battingTeamID)) + '</th>').join('') + '</tr>' + rows + '</table></div>';
  }
  // Charts live in charts.js, shared with the public live-score page.
  function chartsView(m) { return BCCCharts.view(m, { team, teamName, name, winCurve: x => winCurve_(x, ratingsBefore(x)), preMatch: matchChance }); }
  function shareCard(m) {
    const url = shareURL(m);
    return '<div class="card"><div class="eyebrow">Public live score</div><div class="tiny">Anyone with the link can view this match’s scorecard. Phone numbers and member emails are never shown.</div>' +
      (url ? '<button class="btn soft full" data-act="share" data-id="' + esc(m.id) + '">↗ Share live score link</button>' : '') +
      (canManage() ? '<button class="btn plain small" data-act="rotate" data-id="' + esc(m.id) + '">🔒 Revoke & replace link</button>' : '') + '</div>';
  }
  function howOut(inn, id) {
    const ev = inn.events.find(e => e.delivery.dismissedPlayerID === id);
    if (ev) {
      const d = ev.delivery, b = name(ev.bowlerID), f = d.fielding ? name(d.fielding.playerID) : '';
      return { bowled: 'b ' + b, caught: (f ? 'c ' + f + ' ' : 'c ') + 'b ' + b, lbw: 'lbw b ' + b, stumped: 'st ' + (f || '') + ' b ' + b, hitWicket: 'hit wicket b ' + b, runOut: 'run out' + (f ? ' (' + f + ')' : '') }[d.wicket];
    }
    const r = inn.retirements.filter(x => x.playerID === id).pop();
    if (r && !(r.hurt && r.returned)) return r.hurt ? 'retired not out' : 'retired out';
    return 'not out';
  }
  function scorecard(m) {
    if (!m.innings.length) return empty('No innings yet', 'The scorecard appears once the first ball is bowled.');
    return m.innings.map(inn => {
      const order = [];
      const add = id => { if (id && !order.includes(id)) order.push(id); };
      inn.events.forEach(e => { add(e.strikerID); add(e.nonStrikerID); });
      inn.retirements.forEach(r => add(r.playerID)); add(inn.strikerID); add(inn.nonStrikerID);
      const bowlers = []; inn.events.forEach(e => { if (!bowlers.includes(e.bowlerID)) bowlers.push(e.bowlerID); });
      const bat = order.map(id => { const b = E.batting(inn, id); return '<tr><td>' + esc(who(m, id)) + '<span class="sub">' + esc(howOut(inn, id)) + '</span></td><td><b>' + b.runs + '</b></td><td>' + b.balls + '</td><td>' + b.fours + '</td><td>' + b.sixes + '</td><td>' + fmt(b.strikeRate, 1) + '</td></tr>'; }).join('');
      const bowl = bowlers.map(id => { const w = E.bowling(inn, id); return '<tr><td>' + esc(who(m, id)) + '</td><td>' + w.overs + '</td><td>' + w.runs + '</td><td><b>' + w.wickets + '</b></td><td>' + fmt(w.economy, 2) + '</td></tr>'; }).join('');
      return '<div class="card"><div class="row between"><h3>' + esc(teamName(inn.battingTeamID)) + '</h3><b>' + E.runs(inn) + '/' + E.wickets(inn) + ' <span class="tiny">(' + E.overs(E.legalBalls(inn)) + ' ov)</span></b></div>' +
        '<table><tr><th>Batter</th><th>R</th><th>B</th><th>4s</th><th>6s</th><th>SR</th></tr>' + bat + '</table><div class="tiny">Extras: ' + E.extras(inn) + '</div>' +
        '<table><tr><th>Bowler</th><th>O</th><th>R</th><th>W</th><th>Econ</th></tr>' + bowl + '</table></div>';
    }).join('');
  }
  const AWARD_ICONS = { mom: '🏆', batter: '🏏', bowler: '🎯', fighter: '🛡️', striker: '🚀', top: '⭐' };
  function awardsCard(m) {
    if (m.status !== 'completed') return '';
    const list = analysisOf(m).awards;
    if (!list.length) return '';
    const main = list.filter(a => a.key !== 'top'), top = list.filter(a => a.key === 'top');
    const row = a => '<a class="award" href="#/p/' + esc(a.id) + '"><span class="award-icon" aria-hidden="true">' + AWARD_ICONS[a.key] + '</span><span class="grow"><span class="award-title">' + esc(a.title) + (a.why ? ' · ' + esc(a.why) : '') + '</span><b>' + esc(name(a.id)) + '</b><span class="tiny">' + esc(a.stats || '') + '</span></span></a>';
    return '<div class="card"><div class="eyebrow">Match awards</div>' + main.map(row).join('') + (top.length ? '<div class="eyebrow" style="margin-top:8px">Top performers</div>' + top.map(row).join('') : '') + '</div>';
  }
  function impactView(m) {
    if (!m.innings.length || !m.innings[0].events.length) return empty('No impact yet', 'MVP and impact scores appear once play begins.');
    const analysis = analysisOf(m), names = Object.fromEntries(players().map(p => [p.id, p.name]));
    const signed = n => (n >= 0 ? '+' : '') + fmt(n, 1);
    return '<div class="tiny">' + (m.status === 'completed' ? 'Final impact. Ratings updated from this match.' : 'Live estimate. Ratings update when the match completes.') + ' <a href="#/" data-act="noop"></a></div>' +
      analysis.impacts.slice(0, 22).map((i, k) => {
        let why = ''; try { why = explanation_(i, m, names, stats().ratings); } catch (e) { /* explanation is optional */ }
        return '<div class="card"' + (k === 0 ? ' style="background:var(--deep);color:#fff"' : '') + '><div class="row between"><strong>' + (k === 0 ? '🏆 MVP · ' : '') + esc(name(i.id)) + '</strong><b class="' + (i.total >= 0 ? 'pos' : 'neg') + '"' + (k === 0 ? ' style="color:var(--lime)"' : '') + '>' + signed(i.total) + '</b></div>' +
          '<div class="row small" style="gap:14px;flex-wrap:wrap"><span>Bat ' + signed(i.batting) + '</span><span>Bowl ' + signed(i.bowling) + '</span><span>Field ' + signed(i.fielding) + '</span><span>Capt ' + signed(i.captaincy) + '</span></div>' +
          (why ? '<div class="tiny"' + (k === 0 ? ' style="color:var(--soft-ink)"' : '') + '>' + esc(why) + '</div>' : '') + '</div>';
      }).join('');
  }

  // ---------- New match ----------
  function newMatchView() {
    if (!canManage()) return empty('Admins only', 'Ask an admin to create matches.');
    const f = ui.form, eligible = teams().filter(t => t.playerIDs.length >= 2);
    if (f.overs === undefined) Object.assign(f, { overs: '20', decision: 'Bat', squadA: [], squadB: [] });
    const opt = (list, sel, blank) => '<option value="">' + blank + '</option>' + list.map(t => '<option value="' + esc(t.id) + '"' + (sel === t.id ? ' selected' : '') + '>' + esc(t.name) + '</option>').join('');
    const a = team(f.teamA), b = team(f.teamB);
    return '<form class="card" data-form id="match-form"><div class="eyebrow">Match details</div>' +
      '<label class="field">Match name<input type="text" name="title" maxlength="150" value="' + esc(f.title || '') + '" placeholder="Leave blank for Captain v Captain"></label>' +
      '<label class="field">Overs per innings<input type="number" name="overs" min="1" max="50" inputmode="numeric" value="' + esc(f.overs) + '"></label>' +
      '<div class="eyebrow">Teams</div><div class="grid2"><label class="field">Home<select name="teamA" data-rerender>' + opt(eligible, f.teamA, 'Select team') + '</select></label>' +
      '<label class="field">Away<select name="teamB" data-rerender>' + opt(eligible.filter(t => t.id !== f.teamA), f.teamB, 'Select team') + '</select></label></div></form>' +
      (a && b ? '<div class="card sticky-chance" id="squad-chance">' + squadChanceCard() + '</div>' : '') +
      (a ? squadCard(a, 'squadA', 'captainA', b) : '') + (b ? squadCard(b, 'squadB', 'captainB', a) : '') +
      '<form class="card" data-form id="match-form-2"><div class="eyebrow">Toss</div><div class="grid2"><label class="field">Won by<select name="toss">' + opt([a, b].filter(Boolean), f.toss, 'Select team') + '</select></label>' +
      '<label class="field">Elected to<select name="decision"><option' + (f.decision === 'Bat' ? ' selected' : '') + '>Bat</option><option' + (f.decision === 'Bowl' ? ' selected' : '') + '>Bowl</option></select></label></div>' +
      '<div class="eyebrow">Ground · entered manually</div><label class="field">Stadium / ground name<input type="text" name="venue" maxlength="200" value="' + esc(f.venue || '') + '"></label>' +
      '<div class="grid2"><label class="field">Pitch number<input type="text" name="pitch" maxlength="40" value="' + esc(f.pitch || '') + '" placeholder="e.g. 3"></label><label class="field">Address / city<input type="text" name="address" maxlength="300" value="' + esc(f.address || '') + '"></label></div>' +
      '<label class="field">Google Maps link (optional)<input type="url" name="maps" maxlength="1000" value="' + esc(f.maps || '') + '" placeholder="https://maps.app.goo.gl/… or share.google/…"></label>' +
      '<button class="btn full" type="submit">Create match</button></form>';
  }
  // One side's playing XI, picked from that team's roster. Players already picked by the other side are disabled.
  function squadCard(t, list, captField, other) {
    const f = ui.form, otherList = list === 'squadA' ? 'squadB' : 'squadA', last = lastSquad(t.id);
    return '<div class="card" data-form><div class="row between"><div class="row">' + badge(t, 36) + '<h3>' + esc(t.name) + ' · playing XI</h3></div><b class="pos" id="count-' + list + '">' + f[list].length + ' selected</b></div>' +
      '<div class="row wrap">' + (last.length ? '<button type="button" class="btn soft small" data-act="squad-last" data-list="' + list + '" data-team="' + esc(t.id) + '">Last match’s XI (' + last.length + ')</button>' : '') + '<button type="button" class="btn plain small" data-act="squad-clear" data-list="' + list + '">Clear</button></div>' +
      playerChecklist({ list, ids: t.playerIDs, selected: f[list], blocked: f[otherList], blockedTag: other ? other.shortName : '' }) +
      (captField ? '<label class="field">Captain<select name="' + captField + '" id="capt-' + list + '">' + captainOptions(f[list], f[captField]) + '</select></label>' : '') + '</div>';
  }
  // Change a match's squads after it was created. Uses the same picker as New match. Captains stay as chosen.
  function editSquadsView(r) {
    const m = match(r.id);
    if (!m) return loadingMatch(r.id);
    if (!canScore()) return empty('Scorers only', 'Ask a scorer or admin to change the squads.');
    if (elsewhereOf(m)) return empty('Being scored on another device', 'Take over scoring from the match to change its squads here.');
    if (ui.form.squadsFor !== m.id) ui.form = { squadsFor: m.id, squadA: m.teamAPlayers.slice(), squadB: m.teamBPlayers.slice() };
    // Everyone in the squad shows up in the picker, even if they have since left the team's pool.
    const withSquad = (t, ids) => Object.assign({}, t, { playerIDs: [...new Set((t ? t.playerIDs : []).concat(ids))] });
    const a = withSquad(team(m.teamAID), m.teamAPlayers), b = withSquad(team(m.teamBID), m.teamBPlayers), started = m.innings.length > 0;
    return '<div class="card"><div class="eyebrow">' + esc(m.title) + '</div><div class="tiny">Tick who is playing for each side. A player ticked for one side is unavailable for the other, so untick them there first to move them across.' +
      (started ? ' The match has started: anyone who has already batted, bowled or fielded has to stay in their side.' : '') +
      ([m.teamACaptainID, m.teamBCaptainID].some(Boolean) ? ' Captains (' + esc([m.teamACaptainID, m.teamBCaptainID].filter(Boolean).map(name).join(' and ')) + ') stay in their sides.' : '') + '</div></div>' +
      transferCard(m) + (started ? '' : '<div class="card sticky-chance" id="squad-chance">' + squadChanceCard() + '</div>') + squadCard(a, 'squadA', null, b) + squadCard(b, 'squadB', null, a) +
      '<button class="btn full" data-act="squads-save" data-id="' + esc(m.id) + '">Save squads</button><a class="btn plain full" href="#/m/' + esc(m.id) + '">Cancel</a>';
  }
  // Credited to the wrong person: move one player's whole record in this match to a squad-mate.
  function transferCard(m) {
    const took = [...E.participants(m)].filter(id => player(id)).sort((a, b) => name(a).localeCompare(name(b)));
    if (!took.length) return '';
    const f = ui.form, from = took.includes(f.transferFrom) ? f.transferFrom : '', side = from ? (m.teamAPlayers.includes(from) ? m.teamAID : m.teamBID) : null;
    const mates = from ? E.roster(m, side).filter(id => id !== from && player(id)).sort((a, b) => name(a).localeCompare(name(b))) : [], to = mates.includes(f.transferTo) ? f.transferTo : '';
    const opt = (id, sel) => '<option value="' + esc(id) + '"' + (id === sel ? ' selected' : '') + '>' + esc(name(id)) + ' · ' + esc(E.statLine(m, id) || 'fielded') + '</option>';
    return '<div class="card" data-form><div class="eyebrow">Credited to the wrong player?</div><div class="tiny">Move everything recorded for one player in this match (batting, bowling, fielding, keeping) to a squad-mate. Afterwards the first player can be unticked below.</div>' +
      '<label class="field">Recorded for<select name="transferFrom" data-rerender><option value="">Choose a player</option>' + took.map(id => opt(id, from)).join('') + '</select></label>' +
      (from ? '<label class="field">Should have been<select name="transferTo" data-rerender><option value="">Choose from ' + esc(teamName(side)) + '</option>' + mates.map(id => opt(id, to)).join('') + '</select></label>' : '') +
      '<button type="button" class="btn soft full" data-act="transfer" data-id="' + esc(m.id) + '"' + (from && to ? '' : ' disabled') + '>Move the record' + (from && to ? ' to ' + esc(name(to)) : '') + '</button></div>';
  }
  function captainOptions(ids, sel) { return '<option value="">Select captain (from the XI)</option>' + ids.slice().sort((x, y) => name(x).localeCompare(name(y))).map(id => '<option value="' + esc(id) + '"' + (sel === id ? ' selected' : '') + '>' + esc(name(id)) + '</option>').join(''); }
  function lastSquad(teamID) {
    const m = matches().slice().sort((x, y) => y.date - x.date).find(x => x.teamAID === teamID || x.teamBID === teamID);
    return m ? E.roster(m, teamID).filter(id => (team(teamID) || { playerIDs: [] }).playerIDs.includes(id)) : [];
  }
  // Update counts, the other side's availability and the captain list in place, without re-rendering the long lists.
  function squadChanged(list, id, checked) {
    const f = ui.form, count = $('count-' + list);
    if (count) count.textContent = f[list].length + ' selected';
    document.querySelectorAll('details.group').forEach(g => { const c = g.querySelector('[data-count]'); if (c) c.textContent = g.querySelectorAll('input:checked').length; });
    if (list === 'roster') return;
    refreshSquadChance();
    const other = list === 'squadA' ? 'squadB' : 'squadA', t = team(list === 'squadA' ? f.teamA : f.teamB);
    const box = document.querySelector('input[data-list="' + other + '"][data-id="' + CSS.escape(id) + '"]');
    if (box) { box.disabled = checked; box.closest('label').classList.toggle('taken', checked); box.closest('label').querySelector('[data-tag]').textContent = checked ? 'in ' + (t ? t.shortName : 'other side') : ''; }
    const capt = list === 'squadA' ? 'captainA' : 'captainB';
    if (!f[list].includes(f[capt])) f[capt] = '';
    if ($('capt-' + list)) $('capt-' + list).innerHTML = captainOptions(f[list], f[capt]);
  }
  function createMatch() {
    const f = ui.form, a = team(f.teamA), b = team(f.teamB), overs = Number(f.overs), maps = (f.maps || '').trim();
    // Left blank, a match is named after its captains ("A. Captain v B. Captain"), or by date if they aren't both chosen.
    const captains = [f.squadA.includes(f.captainA) ? f.captainA : '', f.squadB.includes(f.captainB) ? f.captainB : ''];
    const title = (f.title || '').trim() || (captains.every(Boolean) ? captains.map(name).join(' v ') : clubShort() + ' match · ' + new Date().toLocaleDateString());
    if (!a || !b || a.id === b.id) return toast('Select two teams.');
    if (f.squadA.length < 2 || f.squadB.length < 2) return toast('Pick at least two players for each side.');
    if (f.squadA.length > 30 || f.squadB.length > 30) return toast('Each side can have at most 30 players.');
    if (f.squadA.some(id => f.squadB.includes(id))) return toast('A player is picked for both sides.');
    if (![a.id, b.id].includes(f.toss)) return toast('Record who won the toss.');
    if (!Number.isInteger(overs) || overs < 1 || overs > 50) return toast('Choose 1 to 50 overs per innings.');
    if (maps && !/^https:\/\/(www\.)?(google\.com|maps\.google\.com|maps\.app\.goo\.gl|goo\.gl|share\.google)(\/|$)/.test(maps)) return toast('Paste an HTTPS Google Maps link, or enter the address.');
    const battingFirst = f.decision === 'Bat' ? f.toss : (f.toss === a.id ? b.id : a.id);
    const m = E.newMatch({ title, venue: (f.venue || '').trim(), oversLimit: overs, teamA: a, teamB: b, battingFirstTeamID: battingFirst, tossNote: teamName(f.toss) + ' won the toss and chose to ' + f.decision.toLowerCase(),
      pitchNumber: (f.pitch || '').trim(), groundAddress: (f.address || '').trim(), mapsURL: maps, teamAPlayers: f.squadA.slice(), teamBPlayers: f.squadB.slice(),
      teamACaptainID: f.squadA.includes(f.captainA) ? f.captainA : null, teamBCaptainID: f.squadB.includes(f.captainB) ? f.captainB : null });
    putMatch(m, true); changed(); ui.form = {}; location.hash = '#/m/' + m.id;
  }

  function initials(n) { return n.replace(/\(.*?\)/g, '').split(' ').filter(Boolean).slice(0, 3).map(w => w[0]).join('').toUpperCase(); }

  // ---------- Players ----------
  // A–Z list with a search box (filters in place, so typing keeps focus) and a letter strip to drag down the alphabet.
  const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ#'.split('');
  const letterOf = n => { const c = (n.trim()[0] || '#').toUpperCase(); return /[A-Z]/.test(c) ? c : '#'; };
  function playersView() {
    const add = canManage() ? '<a class="btn full" href="#/edit-player">＋ Add player</a>' : '';
    if (!players().length) return add + empty('No players yet', canManage() ? 'Add players with just their names. Mobile numbers are optional and private.' : 'Players the club adds will appear here.');
    const sortKey = PLAYER_SORTS.some(([k]) => k === ui.playerSort) ? ui.playerSort : '', value = sortKey ? sortValues(sortKey) : {};
    const byName = (x, y) => x.name.localeCompare(y.name);
    // Sorted by a rating: one ranked list, best first; players with no matches yet go last, A–Z.
    const list = players().filter(p => !sortKey || value[p.id] != null).sort(sortKey ? (x, y) => value[y.id] - value[x.id] || byName(x, y) : byName), groups = {};
    list.forEach(p => (groups[letterOf(p.name)] = groups[letterOf(p.name)] || []).push(p));
    const stats = ui.statTable = playerStatTable();
    const shown = v => v == null ? '–' : sortKey === 'impact' ? (v > 0 ? '+' : '') + fmt(v, 1) : fmt(v, 0);
    const row = p => { const r = rating(p.id), c = stats.rows[p.id]; return '<a class="item' + (sortKey ? ' ranked' : '') + '" data-name="' + esc(p.name.toLowerCase()) + '" data-letter="' + letterOf(p.name) + '" data-cat="' + category(p) + '" data-role="' + esc(p.specialty) + '" data-played="' + r.matches + '" data-teams="' + esc(teams().filter(t => t.playerIDs.includes(p.id)).map(t => t.id).join(' ')) + '"' +
      Object.entries(c.data).map(([k, v]) => ' data-' + k + '="' + v + '"').join('') + ' href="#/p/' + esc(p.id) + '"><span class="badge' + (sortKey ? ' rank' : '') + '" style="background:color-mix(in srgb,var(--green) 12%,transparent);color:var(--green)">' + (sortKey ? '' : esc(initials(p.name))) + '</span><div class="grow"><strong>' + esc(p.name) + '</strong><span class="tiny">' + ((p.invitee ? 'Invitee · ' : isRegular(p) ? 'Regular · ' : '')) + esc(p.specialty) + (sortKey === 'captaincy' ? '' : ' · ' + r.matches + ' match' + (r.matches === 1 ? '' : 'es')) + '</span>' +
      (sortKey === 'captaincy' ? '<span class="tiny"><b>' + r.captained + '/' + r.matches + ' matches as captain</b></span>' : '') +
      '<span class="tiny statline bat" hidden>' + esc(c.batText) + '</span><span class="tiny statline bowl" hidden>' + esc(c.bowlText) + '</span></div>' +
      (sortKey ? '<span class="metric"><b>' + shown(value[p.id]) + '</b><small>' + PLAYER_SORTS.find(([k]) => k === sortKey)[2] + '</small></span>' : '') + '<span class="chev">›</span></a>'; };
    const strip = !sortKey && list.length > 12;
    return add + '<div data-form class="searchbar' + (strip ? ' with-az' : '') + '"><input type="search" id="player-search" placeholder="Search ' + list.length + ' players" autocomplete="off" enterkeyhint="go" aria-label="Search players by name" value="' + esc(ui.playerSearch || '') + '"></div>' +
      playerFilters(strip) + (sortKey ? '<div class="card tiny" id="rank-note">' + esc(SORT_NOTES[sortKey]) + ' Invitees are left out unless you choose Squad list → Everyone.</div>' : '') +
      '<div class="card list' + (strip ? ' with-az' : '') + '" id="player-list">' + (sortKey ? list.map(row).join('') : ALPHABET.filter(L => groups[L]).map(L => '<div class="letter" id="letter-' + L + '" data-letter="' + L + '">' + L + '</div>' + groups[L].map(row).join('')).join('')) +
      '<div class="tiny" id="player-none" hidden>No players match that search.</div></div>' +
      (strip ? '<nav class="az" id="az" aria-label="Jump to a letter">' + ALPHABET.map(L => '<span data-az="' + L + '">' + L + '</span>').join('') + '</nav><div class="az-bubble" id="az-bubble" hidden></div>' : '');
  }
  // Sort orders for the Players list: [key, menu label, short label shown beside each player]. A ranked list leaves out
  // invitees (unless Squad list → Everyone) and players with nothing to rank yet.
  const PLAYER_SORTS = [['impact', 'Impact per match', 'impact/match'], ['career', 'Career', 'career'], ['batting', 'Best batters', 'batting'], ['bowling', 'Best bowlers', 'bowling'], ['captaincy', 'Best captains', 'captaincy']];
  const SORT_NOTES = {
    impact: 'Average impact per completed match played: every game counts the same, however many they have played.',
    career: 'Career builds up over many matches. Everyone starts at ' + freshRatings_().career + ': a match better than the field raises it and a worse one lowers it, so regulars who play and perform week after week climb toward 99, and nobody gets there from a few big games.',
    batting: 'Batting rating, built up innings by innings like career (everyone starts at ' + freshRatings_().batting + '). Players who haven’t batted aren’t listed.',
    bowling: 'Bowling rating, built up spell by spell like career (everyone starts at ' + freshRatings_().bowling + '). Players who haven’t bowled aren’t listed.',
    captaincy: 'Captaincy rating from the matches they led (everyone starts at ' + freshRatings_().captaincy + '): the result against the pre-match chance, plus field placings and bowling changes. Only players who have captained.' };
  // Impact per match = mean of the player's match impact over every completed match they played, so each game counts
  // equally. The ratings count only once there is something to rate: a match, an innings, a spell, a match as captain.
  const RATED = { career: r => r.matches, batting: r => r.battingInnings, bowling: r => r.bowlingSpells, fielding: r => r.matches, captaincy: r => r.captained };
  // Where a player stands in one rating: rank and percentile among the players the ranked lists show (regulars and
  // occasionals who have done it), plus the player himself if he is an invitee. Percentile = share of that pool he is
  // ahead of, ties counting half (1–99). Null if he hasn't done it yet.
  const ordinal = n => n + ((n % 100 >= 11 && n % 100 <= 13) ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  function standing(id, key) {
    const me = rating(id); if (!RATED[key](me)) return null;
    const pool = players().filter(p => (!p.invitee || p.id === id) && RATED[key](rating(p.id))).map(p => rating(p.id)[key]), v = me[key];
    const above = pool.filter(x => x > v).length, below = pool.filter(x => x < v).length, n = pool.length;
    return { rank: above + 1, n, pct: Math.max(1, Math.min(99, Math.round(100 * (below + 0.5 * (n - above - below)) / n))) };
  }
  const standingText = st => st ? ordinal(st.rank) + ' of ' + st.n + ' · ' + ordinal(st.pct) + ' percentile' : '';
  function sortValues(key) {
    const out = {};
    if (RATED[key]) { players().forEach(p => { const r = rating(p.id); if (RATED[key](r)) out[p.id] = r[key]; }); return out; }
    Object.entries(stats().impact).forEach(([id, [sum, n]]) => { out[id] = sum / n; });
    return out;
  }
  // Filters: squad list, team, matches played and role. Each is a pill-shaped dropdown; "Clear" resets them.
  const PLAYER_FILTERS = () => [
    ['cat', 'Squad list', [['regular', 'Regulars'], ['occasional', 'Occasional'], ['invitee', 'Invitees'], ['all', 'Everyone']]],
    ['team', 'Team', teams().map(t => [t.id, t.name])],
    ['played', 'Matches', playedOptions()],
    ['role', 'Role', SPECIALTIES.map(x => [x, x + 's'])]];
  // "N+ matches" choices from the club's completed matches: every count up to 12, then 1+ and ten even steps, ending at all of them.
  function playedOptions() {
    const total = matches().filter(m => m.status === 'completed').length;
    if (!total) return [];
    const steps = total <= 12 ? Array.from({ length: total }, (_, k) => k + 1) : [...new Set([1].concat(Array.from({ length: 10 }, (_, k) => Math.round(total * (k + 1) / 10))))];
    return steps.map(n => [String(n), n === total ? (total === 1 ? 'Played the match' : 'All ' + total + ' matches') : n + '+ matches']).concat([['0', 'No matches yet']]);
  }
  // Career batting and bowling numbers for every player, for the stat filters. Nothing here is a fixed number: the
  // qualifying samples and the filter steps all come from the season so far.
  //  - Strike rate and economy count only for players with at least the median sample (balls faced among players who
  //    have batted; balls bowled among players who have bowled), so half of them qualify and a few lucky balls can't
  //    top a list. Average needs a dismissal.
  //  - Each filter offers the levels reached by the top 10%, 25% and 50% of qualifying players, rounded to a readable
  //    number; counts also offer "any".
  const median = a => { const x = a.slice().sort((p, q) => p - q); return x.length ? x[Math.floor((x.length - 1) / 2)] : 0; };
  const quantile = (a, q) => { const x = a.slice().sort((p, r) => p - r); return x.length ? x[Math.min(x.length - 1, Math.max(0, Math.floor(q * (x.length - 1))))] : 0; };
  // Readable rounding on a 1–1.2–1.5–2–2.5–3–4–5–6–7.5–8 grid per power of ten: down for "N+", up for "under N".
  const NICE = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 7.5, 8, 9, 10];
  const nice = (x, up) => { if (!(x > 0)) return 0; const k = Math.pow(10, Math.floor(Math.log10(x))), m = x / k; const c = up ? NICE.find(n => n >= m - 1e-9) : NICE.slice().reverse().find(n => n <= m + 1e-9); return +(c * k).toPrecision(3); };
  function playerStatTable() {
    const raw = players().map(p => [p, stats().career[p.id] || E.careerTotals(E.careerCount())]);
    const min = { balls: median(raw.map(([, c]) => c.balls).filter(Boolean)), bowled: median(raw.map(([, c]) => c.legalBalls).filter(Boolean)) };
    const out = { min, rows: {} };
    raw.forEach(([p, c]) => {
      const outs = c.innings - c.notOuts;
      const avg = outs > 0 ? c.runs / outs : null, sr = c.balls && c.balls >= min.balls ? c.runs * 100 / c.balls : null, econ = c.legalBalls && c.legalBalls >= min.bowled ? c.conceded * 6 / c.legalBalls : null;
      out.rows[p.id] = {
        c, data: { runs: c.runs, avg: avg === null ? '' : avg.toFixed(2), sr: sr === null ? '' : sr.toFixed(1), wkts: c.wickets, econ: econ === null ? '' : econ.toFixed(2) },
        batText: c.innings ? c.runs + ' runs in ' + c.innings + ' inns' + (avg !== null ? ' · avg ' + avg.toFixed(1) : '') + (c.balls ? ' · SR ' + (c.runs * 100 / c.balls).toFixed(0) : '') : 'Has not batted',
        bowlText: c.legalBalls ? c.wickets + ' wkt' + (c.wickets === 1 ? '' : 's') + ' in ' + c.overs + ' ov · econ ' + (c.conceded * 6 / c.legalBalls).toFixed(1) : 'Has not bowled'
      };
    });
    return out;
  }
  const TOP_SHARES = [0.1, 0.25, 0.5], plural = n => n + ' player' + (n === 1 ? '' : 's');
  // "N+" steps for a measure where more is better: the level the top 10/25/50% reached, rounded down so they're included.
  function upSteps(values, label, any) {
    const v = values.filter(x => x > 0), steps = [];
    if (any && v.length) steps.push([String(Math.min(...v)), any]);
    TOP_SHARES.slice().reverse().forEach(share => { const n = nice(quantile(v, 1 - share)); if (n > 0 && !steps.some(s => +s[0] === n)) steps.push([String(n), label(n)]); });
    return steps.sort((a, b) => +a[0] - +b[0]).map(([n, t]) => [n, t + ' · ' + plural(v.filter(x => x >= +n).length)]);
  }
  // "Under N" steps where less is better (economy): the level the best 10/25/50% reached, rounded up so they're included.
  function downSteps(values, label) {
    const steps = [];
    TOP_SHARES.forEach(share => { const n = nice(quantile(values, share), true); if (n > 0 && !steps.some(s => +s[0] === n)) steps.push([String(n), label(n)]); });
    return steps.sort((a, b) => +b[0] - +a[0]).map(([n, t]) => [n, t + ' · ' + plural(values.filter(x => x < +n).length)]);
  }
  const STAT_FILTERS = table => {
    const rows = Object.values(table.rows), col = k => rows.map(x => x.data[k]).filter(x => x !== '').map(Number);
    return [
      ['runs', 'Runs', 'bat', upSteps(col('runs'), n => n + '+ runs', 'Scored runs')],
      ['avg', 'Batting avg', 'bat', upSteps(col('avg'), n => 'Avg ' + n + '+')],
      ['sr', 'Strike rate', 'bat', upSteps(col('sr'), n => 'SR ' + n + '+')],
      ['wkts', 'Wickets', 'bowl', upSteps(col('wkts'), n => n + '+ wickets', 'Took a wicket')],
      ['econ', 'Economy', 'bowl', downSteps(col('econ'), n => 'Econ under ' + n)]];
  };
  function playerFilters(strip) {
    const f = ui.playerFilter = ui.playerFilter || {};
    return '<div class="filters' + (strip ? ' with-az' : '') + '">' +
      '<select class="fchip sort' + (ui.playerSort ? ' on' : '') + '" data-psort aria-label="Sort players"><option value="">Sort: A–Z</option>' + PLAYER_SORTS.map(([k, t]) => '<option value="' + k + '"' + (ui.playerSort === k ? ' selected' : '') + '>Sort: ' + t + '</option>').join('') + '</select>' +
      PLAYER_FILTERS().filter(([, , opts]) => opts.length).map(([k, label, opts]) =>
      '<select class="fchip' + (f[k] ? ' on' : '') + '" data-pf="' + k + '" aria-label="Filter by ' + label.toLowerCase() + '"><option value="">' + label + '</option>' + opts.map(([v, t]) => '<option value="' + esc(v) + '"' + (f[k] === v ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>').join('') +
      statFilters(f) +
      '<div class="filters-meta" id="pf-meta" hidden><span class="tiny" id="player-count"></span><button type="button" class="fchip clear" data-act="pf-clear" id="pf-clear">Clear filters</button></div></div>';
  }
  function statFilters(f) {
    const defs = STAT_FILTERS(ui.statTable || (ui.statTable = playerStatTable())), on = defs.some(([k]) => f[k]);
    const sel = ([k, label, , opts]) => '<select class="fchip' + (f[k] ? ' on' : '') + '" data-pf="' + k + '" aria-label="Filter by ' + label.toLowerCase() + '"><option value="">' + label + '</option>' + opts.map(([v, t]) => '<option value="' + esc(v) + '"' + (f[k] === v ? ' selected' : '') + '>' + esc(t) + '</option>').join('') + '</select>';
    return '<details class="morefilters" id="pf-stats"' + (on || ui.pfStatsOpen ? ' open' : '') + '><summary>Batting &amp; bowling stats</summary><div class="filters">' +
      defs.filter(d => d[3].length).map(sel).join('') + '</div><div class="tiny">Steps follow the season: roughly the levels the top 10%, 25% and 50% have reached. Strike rate counts from ' + ui.statTable.min.balls + ' balls faced and economy from ' + E.overs(ui.statTable.min.bowled) + ' overs (the median, so half qualify); average needs a dismissal.</div></details>';
  }
  // Fuzzy search: a word matches if the name contains it, or if some part of the name is at least 80% similar
  // (edit distance with swapped letters counting as one edit). "vikrm" finds Vikram, "rohn" finds Rohan.
  function editDistance(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i].concat(Array(b.length).fill(0)));
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
    return d[a.length][b.length];
  }
  const FUZZY = 0.8;
  function nameMatches(name, words) {
    const parts = name.split(/[^a-z0-9]+/).filter(Boolean); parts.push(parts.join(''));
    return words.every(w => name.includes(w) || (w.length >= 3 && parts.some(p => [p, p.slice(0, w.length - 1), p.slice(0, w.length), p.slice(0, w.length + 1)]
      .some(x => x.length >= w.length - 1 && 1 - editDistance(w, x) / Math.max(w.length, x.length) >= FUZZY))));
  }
  function filterPlayers() {
    const box = $('player-list'); if (!box) return;
    const words = (ui.playerSearch || '').trim().toLowerCase().split(/\s+/).filter(Boolean), present = {}, f = ui.playerFilter || {};
    // Ranked lists leave invitees out unless asked for (Squad list → Invitees or Everyone).
    const catOK = a => f.cat === 'all' || (f.cat ? a.dataset.cat === f.cat : !(a.classList.contains('ranked') && a.dataset.cat === 'invitee'));
    const passes = a => catOK(a) && (!f.role || a.dataset.role === f.role) && (!f.team || a.dataset.teams.split(' ').includes(f.team)) &&
      (!f.played || (f.played === '0' ? +a.dataset.played === 0 : +a.dataset.played >= +f.played)) &&
      (!f.runs || +a.dataset.runs >= +f.runs) && (!f.wkts || +a.dataset.wkts >= +f.wkts) &&
      (!f.avg || (a.dataset.avg !== '' && +a.dataset.avg >= +f.avg)) && (!f.sr || (a.dataset.sr !== '' && +a.dataset.sr >= +f.sr)) &&
      (!f.econ || (a.dataset.econ !== '' && +a.dataset.econ < +f.econ));
    const batOn = ['runs', 'avg', 'sr'].some(k => f[k]), bowlOn = ['wkts', 'econ'].some(k => f[k]);
    box.querySelectorAll('.statline.bat').forEach(x => { x.hidden = !batOn; });
    box.querySelectorAll('.statline.bowl').forEach(x => { x.hidden = !bowlOn; });
    const all = box.querySelectorAll('a.item');
    let shown = 0;
    all.forEach(a => { const ok = passes(a) && nameMatches(a.dataset.name, words); a.hidden = !ok; if (ok) { shown++; present[a.dataset.letter] = true; if (a.classList.contains('ranked')) a.querySelector('.badge').textContent = shown; } });
    box.querySelectorAll('.letter').forEach(h => { h.hidden = !present[h.dataset.letter]; });
    $('player-none').hidden = shown > 0;
    $('player-none').textContent = Object.values(f).some(Boolean) ? 'No players match these filters.' : 'No players match that search.';
    const filtered = words.length || Object.values(f).some(Boolean);
    $('player-count').textContent = filtered ? shown + ' of ' + all.length : '';
    $('pf-clear').hidden = !Object.values(f).some(Boolean); $('pf-meta').hidden = !filtered;
    document.querySelectorAll('.fchip[data-pf]').forEach(x => x.classList.toggle('on', Boolean(f[x.dataset.pf])));
    document.querySelectorAll('#az span').forEach(x => x.classList.toggle('off', !present[x.dataset.az]));
  }
  // Drag (or tap) the letter strip: jumps to the nearest letter that has players, showing it large while you drag.
  let azActive = false, azLast = '';
  function azJump(y) {
    const spans = [...document.querySelectorAll('#az span')]; if (!spans.length) return;
    let k = spans.findIndex(x => { const b = x.getBoundingClientRect(); return y < b.bottom; }); if (k < 0) k = spans.length - 1;
    const on = i => spans[i] && !spans[i].classList.contains('off');
    let pick = -1; for (let d = 0; d < spans.length && pick < 0; d++) { if (on(k + d)) pick = k + d; else if (on(k - d)) pick = k - d; }
    if (pick < 0) return;
    const L = spans[pick].dataset.az, head = $('letter-' + L), bubble = $('az-bubble');
    if (bubble) { bubble.textContent = L; bubble.hidden = false; }
    if (!head || L === azLast) return;
    azLast = L;
    const top = document.querySelector('header.top'), bar = document.querySelector('.searchbar'), offset = (top ? top.offsetHeight : 0) + (bar ? bar.offsetHeight : 0) + 4;
    window.scrollTo(0, head.getBoundingClientRect().top + window.scrollY - offset);
    if (navigator.vibrate) navigator.vibrate(4);
  }
  document.addEventListener('pointerdown', e => { const az = e.target.closest && e.target.closest('#az'); if (!az) return; e.preventDefault(); azActive = true; azLast = ''; az.classList.add('active'); try { az.setPointerCapture(e.pointerId); } catch (_) {} azJump(e.clientY); });
  document.addEventListener('pointermove', e => { if (azActive) { e.preventDefault(); azJump(e.clientY); } }, { passive: false });
  const azEnd = () => { if (!azActive) return; azActive = false; const az = $('az'), bubble = $('az-bubble'); if (az) az.classList.remove('active'); if (bubble) bubble.hidden = true; };
  document.addEventListener('pointerup', azEnd); document.addEventListener('pointercancel', azEnd);
  document.addEventListener('input', e => { if (e.target.id === 'player-search') { ui.playerSearch = e.target.value; filterPlayers(); window.scrollTo(0, 0); } });
  document.addEventListener('toggle', e => { if (e.target.id === 'pf-stats') ui.pfStatsOpen = e.target.open; }, true);
  document.addEventListener('change', e => { if (e.target.dataset && 'psort' in e.target.dataset) { ui.playerSort = e.target.value; render(); return; } });
  document.addEventListener('change', e => {
    const d = e.target.dataset || {};
    if ('msort' in d) { ui.matchSort = e.target.value; render(); }
    else if (d.mf) { ui.matchFilter = ui.matchFilter || {}; ui.matchFilter[d.mf] = e.target.value; render(); }
  });
  // Remember which Matches sections are collapsed ('toggle' doesn't bubble, so listen while capturing).
  document.addEventListener('toggle', e => { const k = e.target.dataset && e.target.dataset.msec; if (k) { ui.matchOpen = ui.matchOpen || { active: true, history: true }; ui.matchOpen[k] = e.target.open; } }, true);
  document.addEventListener('change', e => { const k = e.target.dataset && e.target.dataset.pf; if (k) { ui.playerFilter = ui.playerFilter || {}; ui.playerFilter[k] = e.target.value; filterPlayers(); } });
  document.addEventListener('keydown', e => { if (e.target.id === 'player-search' && e.key === 'Enter') { const first = document.querySelector('#player-list a.item:not([hidden])'); if (first) location.hash = first.getAttribute('href'); } });
  function playerView(r) {
    const p = player(r.id);
    if (!p) return empty('Player unavailable', 'This player is not in the club copy.');
    const rt = rating(p.id), history = historyOf(p.id);
    // A rating bar; '–' and an empty bar for a discipline the player hasn't done yet.
    const bar = (label, v, none, key) => '<div><div class="row between small"><span>' + label + (none ? '' : ' <span class="tiny">· ' + standingText(standing(p.id, key)) + '</span>') + '</span><b>' + (none ? '–' : fmt(v, 0)) + '</b></div><div class="bar"><i style="width:' + (none ? 0 : Math.max(0, Math.min(100, v))) + '%"></i></div></div>';
    const chart = careerChart(p.id, history);
    // Where the career number comes from: the start plus points from batting, bowling and fielding, in whole numbers that
    // add up to the career shown (largest remainders take the leftover points).
    const start = rt.careerStart === undefined ? freshRatings_().career : rt.careerStart, shownCareer = Math.round(rt.career);
    const raw = [rt.careerBatting || 0, rt.careerBowling || 0, rt.careerFielding || 0], floors = raw.map(Math.floor);
    let left = shownCareer - start - floors.reduce((n, x) => n + x, 0);
    raw.map((v, k) => [v - floors[k], k]).sort((a, b) => b[0] - a[0]).forEach(([, k]) => { if (left > 0) { floors[k]++; left--; } });
    const part = (v, what) => (v < 0 ? ' − ' : ' + ') + Math.abs(v) + ' ' + what;
    // The role is worked out from the record (how much of their cricket is bowling), and sets how much each discipline counts.
    const share = rt.bowlingShare === undefined ? 0.5 : rt.bowlingShare, pct = v => Math.round(100 * v) + '%';
    const roleName = share < 0.1 ? 'Batter' : share < 0.45 ? 'Batting all-rounder' : share <= 0.55 ? 'All-rounder' : share <= 0.9 ? 'Bowling all-rounder' : 'Bowler';
    const counts = rt.bowlingWeight === undefined ? '' : rt.bowlingWeight === 0 ? ' · bowling not counted' : rt.battingWeight === 0 ? ' · batting not counted' : rt.bowlingWeight < 1 ? ' · bowling counts ' + pct(rt.bowlingWeight) : rt.battingWeight < 1 ? ' · batting counts ' + pct(rt.battingWeight) : ' · both count in full';
    const careerParts = rt.matches ? '<div class="tiny"><b>' + roleName + '</b> · bowls ' + pct(share) + ' of the time' + counts + '</div><div class="tiny">Career ' + shownCareer + ' = ' + start + ' start' + part(floors[0], 'batting') + part(floors[1], 'bowling') + part(floors[2], 'fielding') + '</div>' : '';
    return '<div class="card"><div class="row"><span class="badge" style="width:58px;height:58px;font-size:18px;background:color-mix(in srgb,var(--green) 12%,transparent);color:var(--green)">' + esc(initials(p.name)) + '</span><div class="grow"><h2>' + esc(p.name) + '</h2><div class="tiny">' + esc(p.specialty) + (canManage() && p.phone ? ' · ' + esc(p.phone) : '') + '</div></div>' + (canManage() ? '<a class="btn soft small" href="#/edit-player/' + esc(p.id) + '">Edit</a>' : '') + '</div>' +
      '<div class="row" style="gap:24px;align-items:flex-start"><div><div class="eyebrow">Career</div><div style="font-size:34px;font-weight:800">' + fmt(rt.career, 0) + '</div>' + (rt.matches ? '<div class="tiny">' + standingText(standing(p.id, 'career')).replace(' · ', '<br>') + '</div>' : '') + '</div><div><div class="eyebrow">Form</div><div style="font-size:34px;font-weight:800">' + fmt(rt.form, 0) + '</div></div><div><div class="eyebrow">MVP</div><div style="font-size:34px;font-weight:800">' + rt.mvpAwards + '</div></div></div>' + careerParts +
      bar('Batting', rt.batting, !rt.battingInnings, 'batting') + bar('Bowling', rt.bowling, !rt.bowlingSpells, 'bowling') + bar('Fielding', rt.fielding, !rt.matches, 'fielding') + (rt.captained ? bar('Captaincy · ' + rt.captained + ' match' + (rt.captained === 1 ? '' : 'es') + ' as captain', rt.captaincy, false, 'captaincy') : '') +
      '<div class="tiny">Every rating starts at ' + start + ' and builds up over many matches. Each innings, spell and match is judged against everyone who played that match: one better than the field raises the rating and one worse lowers it, and beating the player’s own usual level counts a little extra. So regulars who play and perform week after week climb toward 99, and nobody gets there from a few big games. Career weighs batting and bowling by the player’s role from their record; captaincy is rated on its own. Form follows the last few matches (' + start + ' is an ordinary match). Ranks and percentiles compare the player with the club’s regulars and occasionals who have done the same; invitees aren’t counted.</div></div>' + chart +
      careerCard(p.id) + matchHistory(p.id, history);
  }
  // A player's finished matches, oldest first, from the server's history: the match's summary, their ratings before and
  // after it, impact, figures and awards.
  function historyOf(id) {
    let before = freshRatings_();
    return (statRow('p:' + id) || []).map(x => {
      const after = { career: x.r[0], batting: x.r[1], bowling: x.r[2], fielding: x.r[3], captaincy: x.r[4], captained: x.c }, out = { m: summaryOf(x.m), before, after, impact: x.i, line: x.s, won: x.w };
      before = after; return out;
    }).filter(x => x.m);
  }
  // Rating after every completed match, with a Career / Batting / Bowling / Fielding switch.
  // [key, switch label, full name]; the switch uses short labels so five fit on a phone.
  const RATING_KINDS = [['career', 'Career', 'Career'], ['batting', 'Bat', 'Batting'], ['bowling', 'Bowl', 'Bowling'], ['fielding', 'Field', 'Fielding'], ['captaincy', 'Captain', 'Captaincy']];
  function careerChart(id, history) {
    if (!history.length) return '';
    const kinds = RATING_KINDS.filter(k => k[0] !== 'captaincy' || rating(id).captained);   // Captain only for players who have captained
    const kind = kinds.some(k => k[0] === ui.ratingKind) ? ui.ratingKind : 'career', label = kinds.find(k => k[0] === kind)[2];
    // The captaincy rating only moves in matches the player captained, so plot just those.
    if (kind === 'captaincy') history = history.filter(x => x.after.captained > (x.before.captained || 0));
    const short = tid => { const t = team(tid); return t ? t.shortName || t.name : '?'; }, start = freshRatings_()[kind];
    const pts = history.map(x => {
      const m = x.m, mine = m.teamAPlayers.includes(id) ? m.teamAID : m.teamBID, other = mine === m.teamAID ? m.teamBID : m.teamAID, w = E.summaryWinner(m);
      return { date: m.date, match: short(mine) + ' v ' + short(other), res: !w ? 'Tied' : w === mine ? 'Won' : 'Lost', before: x.before[kind], after: x.after[kind], impact: x.impact, line: x.line };
    });
    const switcher = '<div class="segment" role="tablist" aria-label="Which rating">' + kinds.map(([k, t]) => '<button role="tab" aria-selected="' + (k === kind) + '" class="' + (k === kind ? 'on' : '') + '" data-act="rating-kind" data-k="' + k + '">' + t + '</button>').join('') + '</div>';
    return BCCCharts.career(pts, { title: 'Rating progression', label, switcher, start });
  }
  function careerCard(id) {
    const c = stats().career[id];
    if (!c || !c.matches) return '<div class="card"><div class="eyebrow">Career stats</div><div class="tiny">Stats appear after their first completed match.</div></div>';
    const cell = (label, v) => '<div class="stat"><b>' + esc(v === null || v === undefined ? '–' : String(v)) + '</b><span>' + label + '</span></div>';
    const n = (v, d) => v === null ? '–' : fmt(v, d);
    const aw = Object.entries(stats().awards[id] || {}).map(([k, n]) => [E.AWARD_TITLES[k], n]);
    return '<div class="card"><div class="eyebrow">Career stats · ' + c.matches + ' match' + (c.matches === 1 ? '' : 'es') + ' · ' + c.won + ' won · ' + c.lost + ' lost</div>' +
      '<div class="tiny strong">Batting</div><div class="stats">' + cell('Inns', c.innings) + cell('Runs', c.runs) + cell('HS', c.highScore) + cell('Avg', n(c.average, 1)) + cell('SR', n(c.strikeRate, 0)) + cell('4s', c.fours) + cell('6s', c.sixes) + cell('30s / 50s', c.thirties + ' / ' + c.fifties) + '</div>' +
      (c.legalBalls ? '<div class="tiny strong">Bowling</div><div class="stats">' + cell('Overs', c.overs) + cell('Wkts', c.wickets) + cell('Best', c.bestBowling) + cell('Econ', n(c.economy, 2)) + cell('Avg', n(c.bowlingAverage, 1)) + cell('Maidens', c.maidens) + '</div>' : '') +
      '<div class="tiny strong">Fielding</div><div class="stats">' + cell('Catches', c.catches) + cell('Run outs', c.runOuts) + cell('Stumpings', c.stumpings) + '</div>' +
      (aw.length ? '<div class="tiny strong">Awards</div><div class="chips">' + aw.map(([t, k]) => '<span class="chip on">' + esc(t) + (k > 1 ? ' ×' + k : '') + '</span>').join('') + '</div>' : '') + '</div>';
  }
  // Finished matches from the player's history; matches under way from their summaries.
  function matchHistory(id, history) {
    const live = matches().filter(m => m.status !== 'completed' && m.score.length && (m.teamAPlayers.includes(id) || m.teamBPlayers.includes(id)))
      .map(m => ({ m, line: match(m.id) ? E.statLine(match(m.id), id) || 'Did not bat or bowl' : 'In progress' }));
    const list = live.concat(history).sort((a, b) => b.m.date - a.m.date);
    if (!list.length) return '<div class="card"><div class="eyebrow">Match history</div><div class="tiny">No matches yet.</div></div>';
    return '<div class="card"><div class="eyebrow">Match history</div><div class="list">' + list.map(x => {
      const m = x.m, d = x.after ? x.after.career - x.before.career : null, w = E.summaryWinner(m), mine = m.teamAPlayers.includes(id) ? m.teamAID : m.teamBID;
      const res = m.status !== 'completed' ? 'Live' : !w ? 'Tied' : w === mine ? 'Won' : 'Lost', won = (x.won || []).map(k => AWARD_ICONS[k] + ' ' + E.AWARD_TITLES[k]);
      return '<a class="item" href="#/m/' + esc(m.id) + '"><div class="grow"><strong>' + esc(m.title) + '</strong><span class="tiny">' + new Date(m.date * 1000).toLocaleDateString() + ' · ' + esc(teamName(mine)) + ' · ' + res + '</span><span class="small">' + esc(x.line || 'Did not bat or bowl') + '</span>' + (won.length ? '<span class="tiny">' + esc(won.join(' · ')) + '</span>' : '') + '</div>' +
        (d === null ? '' : '<span class="metric"><b class="' + (d >= 0 ? 'pos' : 'neg') + '">' + (d >= 0 ? '+' : '') + fmt(d, 1) + '</b><small>impact ' + fmt(x.impact, 1) + '</small></span>') + '</a>';
    }).join('') + '</div></div>';
  }
  function editPlayerView(r) {
    if (!canManage()) return empty('Admins only', 'Ask an admin to edit players.');
    const p = r.id ? player(r.id) : null, f = ui.form;
    if (f.name === undefined) Object.assign(f, { name: p ? p.name : '', phone: p ? p.phone : '', specialty: p ? p.specialty : 'All-rounder', regular: p && p.invitee ? 'invitee' : p && typeof p.regular === 'boolean' ? String(p.regular) : 'auto', addToTeams: true });
    return '<form class="card" data-form id="player-form"><label class="field">Full name<input type="text" name="name" maxlength="100" autocomplete="off" value="' + esc(f.name) + '" required></label>' +
      '<label class="field">Mobile number (optional, private)<input type="tel" name="phone" maxlength="50" value="' + esc(f.phone) + '"></label>' +
      '<label class="field">Role<select name="specialty">' + SPECIALTIES.map(s => '<option' + (f.specialty === s ? ' selected' : '') + '>' + s + '</option>').join('') + '</select></label>' +
      '<label class="field">Squad list<select name="regular"><option value="auto"' + (f.regular === 'auto' ? ' selected' : '') + '>Automatic · ' + (p && autoRegular(p.id) ? 'currently regular' : 'currently occasional') + '</option><option value="true"' + (f.regular === 'true' ? ' selected' : '') + '>Always regular</option><option value="false"' + (f.regular === 'false' ? ' selected' : '') + '>Always occasional</option><option value="invitee"' + (f.regular === 'invitee' ? ' selected' : '') + '>Invitee</option></select></label>' +
      '<div class="tiny">Automatic: regular after playing at least half of the last 8 matches. Invitees are guests the club invites; they get their own list when picking teams.</div>' +
      '<div class="tiny">Only the owner and admins can see mobile numbers. They are never shown on public scorecards.</div>' +
      (!p && teams().length ? '<label class="check"><input type="checkbox" name="addToTeams"' + (f.addToTeams !== false ? ' checked' : '') + '> Add to ' + (teams().length === 2 ? 'both teams' : teams().length === 1 ? 'the team' : 'every team') + ' (' + teams().map(t => esc(t.name)).join(', ') + ')</label><div class="tiny">They can then be picked for either side. Untick to choose their team later in Teams.</div>' : '') +
      '<button class="btn full" type="submit">' + (p ? 'Save player' : 'Add player') + '</button>' +
      (p ? '<button class="btn danger full" type="button" data-act="scrub" data-id="' + esc(p.id) + '">Remove personal details</button><div class="tiny">Keeps anonymous score history as “Former player”.</div>' : '') + '</form>';
  }
  function savePlayer(id) {
    const f = ui.form, n = (f.name || '').trim();
    if (!n) return toast('Enter a player name.');
    const ok = commit(state => {
      const p = id && state.players.find(x => x.id === id);
      let target = p;
      if (p) { p.name = n; p.phone = (f.phone || '').trim(); p.specialty = f.specialty; }
      else {
        target = { id: E.uuid(), name: n, phone: (f.phone || '').trim(), specialty: f.specialty || 'All-rounder' }; state.players.push(target);
        if (f.addToTeams !== false) state.teams.forEach(t => { if (!t.playerIDs.includes(target.id)) t.playerIDs.push(target.id); });
      }
      if (f.regular === 'invitee') setCategory(target, 'invitee');
      else { delete target.invitee; if (f.regular === 'true' || f.regular === 'false') target.regular = f.regular === 'true'; else delete target.regular; }
    });
    if (ok) { ui.form = {}; location.hash = id ? '#/p/' + id : '#/players'; }
  }

  // ---------- Teams ----------
  function teamsView() {
    const add = canManage() ? '<a class="btn full" href="#/edit-team">＋ New team</a>' : '';
    if (!teams().length) return add + empty('No teams yet', canManage() ? 'Create a team and choose its roster from your players.' : 'Teams the club creates will appear here.');
    return add + teams().map(t => '<' + (canManage() ? 'a href="#/edit-team/' + esc(t.id) + '"' : 'div') + ' class="card" style="text-decoration:none;color:inherit"><div class="row">' + badge(t) + '<div class="grow"><h3>' + esc(t.name) + '</h3><div class="tiny">' + t.playerIDs.length + ' players</div></div>' + (canManage() ? '<span class="chev">›</span>' : '') + '</div><div class="tiny">' + t.playerIDs.map(id => esc(name(id))).join(' · ') + '</div></' + (canManage() ? 'a' : 'div') + '>').join('');
  }
  function editTeamView(r) {
    if (!canManage()) return empty('Admins only', 'Ask an admin to edit teams.');
    const t = r.id ? team(r.id) : null, f = ui.form;
    if (f.name === undefined) Object.assign(f, { teamID: t ? t.id : null, name: t ? t.name : '', shortName: t ? t.shortName : '', color: '#' + (t ? t.color : '167D62'), roster: t ? t.playerIDs.slice() : [] });
    return '<form class="card" data-form id="team-form"><label class="field">Team name<input type="text" name="name" maxlength="100" value="' + esc(f.name) + '" required></label>' +
      '<div class="grid2"><label class="field">Short name (2–5 letters)<input type="text" name="shortName" maxlength="5" value="' + esc(f.shortName) + '" style="text-transform:uppercase"></label><label class="field">Colour<input type="color" name="color" value="' + esc(f.color) + '" style="height:48px;padding:4px"></label></div>' +
      '<div class="row between"><div class="eyebrow">Roster · the pool each match’s XI is picked from</div><b id="count-roster" class="pos">' + f.roster.length + ' selected</b></div><div class="tiny">Tick players in this team’s pool. Tap ☆ to mark a regular, or ★ to move them to occasional. Drag ⠿ to move a player between Regular, Occasional and Invitee.</div>' +
      (players().length ? playerChecklist({ list: 'roster', ids: players().map(p => p.id), selected: f.roster }) : '<div class="tiny">Add players first in Players.</div>') +
      '<button class="btn full" type="submit">' + (t ? 'Save team' : 'Create team') + '</button></form>';
  }
  // Regular players first, then occasional; each list alphabetical with a checkbox, and collapsible.
  // Used for a team's roster (all club players, with a ☆/★ to mark regulars) and each side's playing XI.
  function playerChecklist({ list, ids, selected, blocked, blockedTag }) {
    const f = ui.form, pool = ids.map(player).filter(p => p && (p.specialty !== 'Former player' || selected.includes(p.id))).sort((x, y) => x.name.localeCompare(y.name));
    const groups = [['regular', 'Regular players'], ['occasional', 'Occasional players'], ['invitee', 'Invitee players']].map(([k, t]) => [k, t, pool.filter(p => category(p) === k)])
      .filter(([k, , g]) => k !== 'invitee' || g.length || list === 'roster'), a = attendance();
    const star = p => list === 'roster' ? '<span class="handle" data-drag="' + esc(p.id) + '" title="Drag to another list" aria-hidden="true">⠿</span><button type="button" class="star' + (isRegular(p) ? ' on' : '') + '" data-act="pin-regular" data-id="' + esc(p.id) + '" aria-label="' + (isRegular(p) ? 'Move ' + esc(p.name) + ' to occasional' : 'Mark ' + esc(p.name) + ' as regular') + '">' + (isRegular(p) ? '★' : '☆') + '</button>' : '';
    return groups.map(([k, title, group]) => {
      const key = list + '-' + k, picked = group.filter(p => selected.includes(p.id)).length, open = f['open_' + key] !== undefined ? f['open_' + key] : (k === 'regular' || (k === 'occasional' && !pool.some(isRegular)));
      return '<details class="group" data-group="' + key + '"' + (open ? ' open' : '') + '><summary><span>' + title + '</span><span class="tiny"><b data-count>' + picked + '</b> of ' + group.length + ' selected</span></summary>' +
        (group.length ? group.map(p => { const taken = (blocked || []).includes(p.id);
          return '<div class="pickrow"><label class="check pick' + (taken ? ' taken' : '') + '"><input type="checkbox" data-act="roster" data-list="' + list + '" data-id="' + esc(p.id) + '"' + (selected.includes(p.id) ? ' checked' : '') + (taken ? ' disabled' : '') + '><span class="grow">' + esc(p.name) + '</span><span class="tiny" data-tag>' + (taken ? 'in ' + esc(blockedTag) : a.total ? (a.counts[p.id] || 0) + '/' + a.total + ' played' : '') + '</span></label>' + star(p) + '</div>'; }).join('')
          : '<div class="tiny" style="padding:8px 0 14px">' + (k === 'regular' ? (list === 'roster' ? 'No regulars yet. Tap ☆ next to a player to mark them regular.' : 'No regulars yet. Mark regulars with ☆ in Teams → edit team.') : k === 'invitee' ? 'No invitees yet. Drag a player here, or choose Invitee under Squad list in Edit player.' : 'No occasional players.') + '</div>') + '</details>';
    }).join('');
  }
  function saveTeam(id) {
    const f = ui.form, n = (f.name || '').trim(), short = (f.shortName || '').trim().toUpperCase(), color = (f.color || '#167D62').replace('#', '').toUpperCase();
    if (!n) return toast('Enter a team name.');
    if (short.length < 2 || short.length > 5) return toast('Use a 2–5 letter short name.');
    const ok = commit(state => {
      const t = id && state.teams.find(x => x.id === id);
      if (t) Object.assign(t, { name: n, shortName: short, color, playerIDs: f.roster.slice() });
      else state.teams.push({ id: E.uuid(), name: n, shortName: short, color, playerIDs: f.roster.slice() });
    });
    if (ok) { ui.form = {}; location.hash = '#/teams'; }
  }

  // ---------- Club ----------
  function clubCard() {
    const c = S.club, switcher = S.email ? '<a class="btn plain small" href="#/clubs">Switch or start a club</a>' : '';
    if (S.role !== 'owner') return '<div class="card"><div class="eyebrow">Club</div><div class="row between"><div><h3>' + esc(c.name) + '</h3><div class="tiny">' + esc(c.shortName) + '</div></div>' + switcher + '</div></div>';
    const v = (k, d) => esc(ui.form[k] != null ? ui.form[k] : d);
    return '<form class="card" data-form id="club-settings"><div class="eyebrow">Club</div><div class="grid2"><label class="field">Club name<input type="text" name="clubName" maxlength="60" required value="' + v('clubName', c.name) + '"></label><label class="field">Short name<input type="text" name="clubShort" maxlength="5" required autocapitalize="characters" value="' + v('clubShort', c.shortName) + '"></label></div>' +
      '<div class="tiny">Score links use the club’s address, <b>' + esc(c.slug) + '</b>, which stays the same when you rename the club.</div>' +
      '<div class="row wrap"><button class="btn small" type="submit">Save</button>' + switcher + '<button class="btn danger small" type="button" data-act="delete-club">Delete club</button></div></form>';
  }
  function clubView() {
    const [label] = syncLabel();
    let html = clubCard() + '<div class="card"><div class="eyebrow">Your access</div><div class="row between"><div><h3>' + esc(ROLE_NAMES[S.role] || S.role) + '</h3><div class="tiny">' + esc(S.email || 'Signed in with an access key') + '</div></div><span class="pill">' + esc(label) + '</span></div>' +
      (ui.issue ? '<div class="alert">' + esc(ui.issue) + '</div>' : '') +
      '<div class="tiny">Server: ' + esc(location.host) + ' · revision ' + S.state.revision + (ui.lastSynced ? ' · checked ' + new Date(ui.lastSynced).toLocaleTimeString() : '') + '</div>' +
      '<div class="row wrap"><button class="btn soft small" data-act="sync-now">↻ Sync now</button><button class="btn plain small" data-act="export">Download backup</button><button class="btn plain small" data-act="reload-server">Load server copy</button></div>' +
      (ui.expired ? '<button class="btn full" data-act="sign-out">Sign in again</button>' : '<button class="btn danger small" data-act="sign-out">Sign out</button>') +
      (S.email ? '<button class="btn plain small" data-act="delete-account">Delete my account</button>' : '') + '</div>';
    html += notifyCard();
    html += '<div class="card"><div class="eyebrow">Install on your phone</div><div class="tiny">iPhone: open this page in Safari → Share → <b>Add to Home Screen</b>. Android: browser menu → <b>Install app</b>. It opens full screen and keeps working offline; scores sync when you reconnect.</div></div>';
    if (S.role === 'owner') html += keysCard() + membersCard();
    html += '<div class="card"><div class="eyebrow">Privacy</div><div class="tiny">Phone numbers are visible only to the club’s owners and admins. Public score links show names and match stats only. This browser keeps a copy of the club data for offline scoring, and a random device code so the club owner can see how many devices use each key (no location or device details). Sign out on shared computers.</div></div>';
    return html + CREDIT;
  }
  // Device counts from the server: how many browsers have used a key or member sign-in, and how many have the app open.
  function ago(t) {
    const s = Date.now() / 1000 - t;
    return s < 3600 ? Math.max(1, Math.round(s / 60)) + ' min ago' : s < 86400 ? Math.round(s / 3600) + ' h ago' : new Date(t * 1000).toLocaleDateString();
  }
  function deviceText(u) {
    if (u.devices === undefined) return '';
    if (!u.devices) return ' · no devices yet';
    return ' · ' + u.devices + ' device' + (u.devices === 1 ? '' : 's') + (u.onNow ? ' · <b>' + u.onNow + ' on now</b>' : ' · last used ' + ago(u.lastSeen));
  }
  function devicesSummary() {
    const d = ui.devices;
    if (!d || ui.keys === null) return '';
    return '<div class="row between"><div><strong>' + d.onNow + ' device' + (d.onNow === 1 ? '' : 's') + ' on now</strong><div class="tiny">' + d.devices + ' device' + (d.devices === 1 ? '' : 's') + ' signed in' + (d.since ? ' since ' + new Date(d.since * 1000).toLocaleDateString() : '') + ', yours included. On now means the app was open in the last 10 minutes; each browser counts once per key.</div></div><button class="btn plain small" data-act="refresh-devices">↻ Refresh</button></div>';
  }
  function keysCard() {
    const list = ui.keys === null ? '<div class="tiny">Loading…</div>' : ui.keys.length ? '<div class="list">' + ui.keys.map(k => '<div class="item"><div class="grow"><strong>' + esc(k.label) + '</strong><span class="tiny">' + esc(k.role) + ' · created ' + new Date(k.createdAt * 1000).toLocaleDateString() + deviceText(k) + '</span></div>' + (k.you ? '<span class="tiny">you</span>' : '<button class="btn danger small" data-act="revoke-key" data-id="' + esc(k.id) + '">Revoke</button>') + '</div>').join('') + '</div>' : '<div class="tiny">No member keys yet.</div>';
    return '<div class="card"><div class="eyebrow">Access keys</div>' + devicesSummary() + (ui.newKey ? '<div class="alert"><b>Copy this key now.</b> It is shown only once. Send it privately.<code class="key">' + esc(ui.newKey) + '</code><button class="btn small" data-act="copy-key">Copy key</button></div>' : '') + list +
      '<form data-form id="key-create" class="grid2"><input type="text" name="keyLabel" maxlength="80" placeholder="Label, e.g. Raj (scorer)" value="' + esc(ui.form.keyLabel || '') + '"><select name="keyRole">' + ['scorer', 'player', 'admin'].map(r => '<option' + (ui.form.keyRole === r ? ' selected' : '') + '>' + r + '</option>').join('') + '</select><button class="btn small" type="submit" style="grid-column:1/-1">Create key</button></form></div>';
  }
  function membersCard() {
    const list = ui.members === null ? '<div class="tiny">Loading…</div>' : ui.members.length ? '<div class="list">' + ui.members.map(m => '<div class="item"><div class="grow"><strong>' + esc(m.email) + '</strong><span class="tiny">' + esc(m.role) + (m.disabled ? ' · disabled' : '') + (m.registered ? ' · signed in before' : ' · invited') + deviceText(m) + '</span></div>' + (m.you ? '<span class="tiny">you</span>' : '<button class="btn plain small" data-act="toggle-member" data-email="' + esc(m.email) + '" data-role="' + esc(m.role) + '" data-disabled="' + (m.disabled ? 1 : 0) + '">' + (m.disabled ? 'Enable' : 'Disable') + '</button><button class="btn danger small" data-act="remove-member" data-id="' + esc(m.id) + '">Remove</button>') + '</div>').join('') + '</div>' : '<div class="tiny">No Google members yet.</div>';
    return '<div class="card"><div class="eyebrow">Google members</div>' + list + '<form data-form id="member-create" class="grid2"><input type="text" inputmode="email" name="memberEmail" placeholder="name@gmail.com" value="' + esc(ui.form.memberEmail || '') + '"><select name="memberRole">' + ['player', 'scorer', 'admin', 'owner'].map(r => '<option' + (ui.form.memberRole === r ? ' selected' : '') + '>' + r + '</option>').join('') + '</select><button class="btn small" type="submit" style="grid-column:1/-1">Approve member</button></form><div class="tiny">Approving an email again updates its role. Owners manage the club, its keys and its members; a club always keeps at least one.</div></div>';
  }
  async function loadOwnerData() {
    if (S.role !== 'owner' || ui.busy || (ui.keys !== null && ui.members !== null)) return;
    ui.busy = true;
    try { const [k, m] = await Promise.all([call('keys'), call('members')]); ui.keys = k.keys || []; ui.members = m.members || []; ui.devices = k.devices || null; }
    catch (e) { ui.keys = ui.keys || []; ui.members = ui.members || []; ui.issue = e.message; }
    ui.busy = false; if (route().name === 'club') render();
  }
  async function ownerAction(fn, success) {
    try { await fn(); ui.keys = ui.members = null; if (success) toast(success, true); render(); } catch (e) { toast(e.message); }
  }

  // ---------- Sheets (dialogs) ----------
  function openSheet(state) { ui.sheet = state; renderSheet(); if (!$('sheet').open) $('sheet').showModal(); }
  function closeSheet() { ui.sheet = null; if ($('toast').parentNode === $('sheet')) document.body.appendChild($('toast')); if ($('sheet').open) $('sheet').close(); }
  // The close event arrives after the dialog may already have been reopened with the next sheet (e.g. a confirm step).
  $('sheet').addEventListener('close', () => { if (!$('sheet').open) ui.sheet = null; });
  function renderSheet() {
    const s = ui.sheet; if (!s) return;
    const box = $('sheet').querySelector('.sheet'), top = box ? box.scrollTop : 0;
    const head = t => '<div class="sheet-head"><h3>' + esc(t) + '</h3><button class="btn plain small" data-act="close">Close</button></div>';
    let html = '';
    if (s.kind === 'retire') html = retireSheet(s);
    if (s.kind === 'replace') html = replaceSheet(s);
    if (s.kind === 'confirm') html = head(s.title) + '<div class="small">' + esc(s.text) + '</div><button class="btn full ' + (s.danger ? 'danger' : '') + '" data-act="confirm-ok">' + esc(s.ok) + '</button><button class="btn plain full" data-act="close">Cancel</button>';
    if (s.kind === 'delivery') html = deliverySheet(s);
    if (s.kind === 'actions') html = actionsSheet(s);
    const t = $('toast'), keep = t.parentNode === $('sheet');
    $('sheet').innerHTML = '<div class="sheet" data-form>' + html + '</div>';
    if (keep) $('sheet').appendChild(t);
    $('sheet').querySelector('.sheet').scrollTop = top;
  }
  function confirmSheet(title, text, ok, run, danger) { openSheet({ kind: 'confirm', title, text, ok, run, danger }); }
  // Tap-only delivery entry: every choice is a button, so extras and fielding take a couple of taps.
  function btns(k, options, value, opts) {
    opts = opts || {};
    return '<div class="chips' + (opts.big ? ' big' : '') + '">' + options.map(([v, t]) => '<button type="button" class="chip ' + (String(v) === String(value) ? 'on' : '') + '" data-act="set" data-k="' + k + '" data-v="' + esc(v) + '" data-num="' + (typeof v === 'number' ? 1 : 0) + '"' + ((opts.disabled || []).includes(v) ? ' disabled' : '') + '>' + esc(t) + '</button>').join('') + '</div>';
  }
  const range = (a, b, fmtFn) => Array.from({ length: b - a + 1 }, (_, n) => [a + n, fmtFn ? fmtFn(a + n) : String(a + n)]);
  function deliverySheet(s) {
    const m = match(s.matchID), inn = m && E.currentInnings(m), f = s.f;
    if (!inn) return '';
    const capt = E.captain(m, inn.bowlingTeamID), costKind = ['droppedCatch', 'misfield'].includes(f.fieldingKind), d = buildDelivery(s);
    let html = '<div class="sheet-head"><h3>' + (s.edit ? 'Fix ball ' + esc(s.ballNo) : s.wicket ? 'Record wicket' : s.fieldFirst ? 'Fielding' : 'More options') + '</h3><button class="btn plain small" data-act="close">Cancel</button></div>';
    if (s.edit) html += '<div class="tiny">' + esc(name(s.bowler)) + ' to ' + esc(name(s.striker)) + '. Later balls are replayed: strike, free hits and over ends update automatically.' + (s.wicket ? '' : ' To add a wicket, undo back to this ball.') + '</div>';
    // On a no ball, or the free hit after one, the only way out is a run out.
    const onlyRunOut = s.freeHit || f.extra === 'noBall', outKinds = onlyRunOut ? [['runOut', E.DISMISSALS.runOut]] : Object.entries(E.DISMISSALS);
    const outNote = onlyRunOut ? '<div class="tiny">' + (s.freeHit ? 'Free hit' : 'No ball') + ': only a run out can get a batter out.</div>' : '';
    if (s.wicket && s.edit) html += '<div class="card"><div class="eyebrow">How out · ' + esc(name(s.f.out)) + '</div>' + btns('wicketKind', outKinds, f.wicketKind, { big: true }) + outNote + '</div>';
    else if (s.wicket) {
      const outs = [[inn.strikerID, name(inn.strikerID) + ' (striker)']].concat(f.wicketKind === 'runOut' ? [[inn.nonStrikerID, name(inn.nonStrikerID) + ' (non-striker)']] : []);
      html += '<div class="card"><div class="eyebrow">How out</div>' + btns('wicketKind', outKinds, f.wicketKind, { big: true }) + outNote +
        '<div class="eyebrow">Batter out</div>' + btns('out', outs, f.out) + '</div>';
    }
    const head = html; html = '';   // the delivery card and the fielding card are built separately: fielding goes first when the scorer came for it
    const runsPossible = !s.wicket || f.wicketKind === 'runOut', widePossible = runsPossible || ['stumped', 'hitWicket'].includes(f.wicketKind);
    if (!widePossible) html += '<div class="card" hidden>';
    else if (!runsPossible) html += '<div class="card"><div class="eyebrow">Delivery</div>' + btns('extra', [['none', 'Legal ball'], ['wide', 'Wide']], f.extra, { big: true }) + '<div hidden>';
    else html += '<div class="card"><div class="eyebrow">' + (s.fieldFirst ? 'Runs on this ball' : 'Delivery') + '</div>' + btns('extra', [['none', 'Off the bat'], ['wide', 'Wide'], ['noBall', 'No ball'], ['bye', 'Bye']].concat(f.extra === 'legBye' ? [['legBye', 'Leg bye']] : []), f.extra, { big: true });
    if (!runsPossible && widePossible) html += '</div>';
    if (runsPossible && f.extra === 'none') html += '<div class="eyebrow">Runs off the bat</div>' + btns('batRuns', range(0, 6, n => n ? String(n) : '•'), f.batRuns, { big: true });
    if (runsPossible && f.extra === 'wide') html += '<div class="eyebrow">Total wides · includes the 1 penalty</div>' + btns('extraRuns', range(1, 6, n => n + ' Wd'), f.extraRuns, { big: true });
    if (runsPossible && (f.extra === 'bye' || f.extra === 'legBye')) html += '<div class="eyebrow">' + (f.extra === 'bye' ? 'Byes' : 'Leg byes') + ' run</div>' + btns('extraRuns', range(1, 6), f.extraRuns, { big: true });
    if (runsPossible && f.extra === 'noBall') {
      html += '<div class="tiny">1 no-ball penalty is added automatically. Next ball is a free hit.</div><div class="eyebrow">Runs off the bat</div>' + btns('batRuns', range(0, 6, n => n ? String(n) : '•'), f.batRuns, { big: true });
      if (f.batRuns === 0) html += '<div class="eyebrow">Or byes on the no ball</div>' + btns('noBallByes', range(0, 6, n => n ? n + (f.legByes ? ' Lb' : ' B') : 'None'), f.noBallByes);
    }
    // A wicket only takes the fielding credit that matches it (caught / run out / stumped); bowled, LBW and hit wicket have none.
    // A non-wicket ball offers only drops, stops and misfields.
    const kinds = fieldingKinds(s), required = s.wicket && kinds.length > 0;
    html += '</div>';
    const deliveryCard = html; html = '';
    // Opened from the Fielding row: fielding is what the scorer came for, so it isn't "optional" and there is no "None".
    const mustField = required || s.fieldFirst;
    if (kinds.length) html += '<div class="card"><div class="eyebrow">' + (required ? 'Fielding' : s.fieldFirst ? 'What happened' : 'Fielding · optional') + '</div>' + btns('fieldingKind', (mustField ? [] : [['', 'None']]).concat(kinds.map(k => [k, E.FIELDING[k]])), f.recordFielding ? f.fieldingKind : '', { big: true });
    if (kinds.length && f.recordFielding) {
      const pool = f.fieldingKind === 'stumping' && E.keeperID(inn) ? [E.keeperID(inn)] : E.roster(m, inn.bowlingTeamID);
      html += '<div class="eyebrow">' + ({ catchTaken: 'Caught by', brilliantCatch: 'Caught by', runOut: 'Run out by', stumping: 'Stumped by' }[f.fieldingKind] || 'Fielder') + '</div>' + btns('fielder', pool.map(id => [id, who(m, id) + (id === inn.bowlerID ? ' · bowler' : '')]), f.fielder) +
        '<div class="eyebrow">' + (costKind ? 'Runs cost' : 'Runs saved') + '</div>' + btns(costKind ? 'runsCost' : 'runsSaved', range(0, 6), costKind ? f.runsCost : f.runsSaved) +
        '<div class="tiny">Runs saved or cost are impact stats only. They do not change the score.</div>';
    }
    if (kinds.length) html += '</div>';
    html = head + (s.fieldFirst ? html + deliveryCard : deliveryCard + html);
    // Field-placement credit only makes sense when the field produced a dismissal: caught or run out. Bowling-change credit is automatic.
    if (capt && s.wicket && ['caught', 'runOut'].includes(f.wicketKind) && f.recordFielding) html += '<div class="card"><div class="eyebrow">Captaincy · ' + esc(name(capt)) + '</div><div class="chips">' +
      '<button type="button" class="chip ' + (f.fieldPlacement ? 'on' : '') + '" data-act="set" data-k="fieldPlacement" data-v="' + (f.fieldPlacement ? 0 : 1) + '" data-num="1">Field placement worked</button></div><div class="tiny">Every catch already gives the captain a little credit. Tap if the captain set this fielder there for this, and it counts more.</div></div>';
    if (s.wicket) html += '<div class="tiny">For a run out, record completed runs only. Strike rotates automatically; use Swap if the batters’ actual ends differ.</div>';
    if (required && !f.fielder) return html + '<button class="btn full record" disabled>Pick who ' + ({ caught: 'took the catch', runOut: 'ran them out', stumped: 'stumped them' }[f.wicketKind]) + '</button>';
    if (!s.wicket && f.recordFielding && !f.fielder) return html + '<button class="btn full record" disabled>Pick the fielder</button>';
    if (s.edit) return html + '<button class="btn full record" data-act="record">Save correction · ' + esc(E.label(d)) + '</button>';
    return html + '<button class="btn full record" data-act="record">Record ' + esc(E.label(d)) + ' · +' + E.total(d) + (s.wicket ? ' & wicket' : '') + '</button>';
  }
  function fieldingKinds(s) {
    if (!s.wicket) return ['droppedCatch', 'stop', 'brilliantStop', 'misfield'];
    return { caught: ['catchTaken', 'brilliantCatch'], runOut: ['runOut'], stumped: ['stumping'] }[s.f.wicketKind] || [];
  }
  function buildDelivery(s) {
    const f = s.f, cost = ['droppedCatch', 'misfield'].includes(f.fieldingKind);
    const placement = Boolean(f.fieldPlacement && f.recordFielding && s.wicket && ['caught', 'runOut'].includes(f.wicketKind));
    return E.delivery({ batRuns: (f.extra === 'none' || f.extra === 'noBall') ? f.batRuns : 0, extra: f.extra, extraRuns: f.extra === 'none' ? 0 : f.extra === 'noBall' ? 1 : f.extraRuns,
      wicket: s.wicket ? f.wicketKind : null, dismissedPlayerID: s.wicket ? f.out : null, noBallByes: f.extra === 'noBall' ? f.noBallByes : 0, noBallLegByes: f.legByes,
      fielding: f.recordFielding ? { playerID: f.fielder, kind: f.fieldingKind, runsSaved: cost ? 0 : f.runsSaved, runsCost: cost ? f.runsCost : 0 } : null,
      captainCredit: placement ? { fieldPlacement: true, bowlingChange: false } : null });
  }
  function deliveryChanged(s, field, old) {
    const f = s.f, m = match(s.matchID), inn = m && E.currentInnings(m);
    if (field === 'extra') { f.batRuns = 0; f.extraRuns = 1; f.noBallByes = 0; }
    if (field === 'batRuns' && f.batRuns > 0) f.noBallByes = 0;
    if (field === 'wicketKind' && f.wicketKind !== old) {
      const k = f.wicketKind;
      if (k === 'caught') Object.assign(f, { recordFielding: true, fieldingKind: 'catchTaken', fielder: '' });
      else if (k === 'stumped') Object.assign(f, { recordFielding: true, fieldingKind: 'stumping', fielder: (inn && E.keeperID(inn)) || '' });
      else if (k === 'runOut') Object.assign(f, { recordFielding: true, fieldingKind: 'runOut', fielder: '' });
      else f.recordFielding = false;
      if (k !== 'runOut' && !s.edit) f.out = inn ? inn.strikerID : '';
      if (k !== 'runOut') { f.batRuns = 0; f.noBallByes = 0; f.extraRuns = 1; if (!['stumped', 'hitWicket'].includes(k) || !['none', 'wide'].includes(f.extra)) f.extra = 'none'; }
    }
  }
  // Retiring is common in club games: one tap retires a batter who can come back later; "Retired out" counts as a wicket.
  function retireSheet(s) {
    const m = match(s.matchID), inn = m && E.currentInnings(m), id = esc(s.matchID);
    const crease = inn && m.status === 'live' ? [inn.strikerID, inn.nonStrikerID].filter(Boolean) : [];
    return '<div class="sheet-head"><h3>Retire a batter</h3><button class="btn plain small" data-act="close">Cancel</button></div>' +
      (crease.length ? crease.map(p => { const b = E.batting(inn, p); return '<div class="card"><div class="row between"><b>' + esc(who(m, p)) + '</b><span class="tiny">' + b.runs + ' (' + b.balls + ')' + (p === inn.strikerID ? ' · on strike' : '') + '</span></div>' +
        '<div class="row"><button class="btn grow" data-act="retire" data-id="' + id + '" data-player="' + esc(p) + '" data-hurt="1">Retire · can return</button><button class="btn danger small" data-act="retire" data-id="' + id + '" data-player="' + esc(p) + '" data-hurt="0">Retired out</button></div></div>'; }).join('') : '<div class="tiny">No batter at the crease.</div>') +
      '<div class="tiny">A retired batter comes back by being picked as the next batter later. Undo reverses a retirement.</div>';
  }
  // Fix a wrong batter (whole innings) or the wrong bowler of one over. Two steps: choose, then confirm.
  function replaceSheet(s) {
    const m = match(s.matchID), inn = m && m.innings[s.n];
    const head = '<div class="sheet-head"><h3>Fix a player mistake</h3><button class="btn plain small" data-act="close">Cancel</button></div>';
    if (!inn) return head + '<div class="tiny">This innings is no longer available.</div>';
    const pick = (k, opts, value) => '<div class="chips">' + opts.map(([v, t, off]) => '<button type="button" class="chip ' + (String(v) === String(value) ? 'on' : '') + '" data-act="rep-set" data-k="' + k + '" data-v="' + esc(v) + '"' + (off ? ' disabled' : '') + '>' + esc(t) + '</button>').join('') + '</div>';
    let html = head + (m.innings.length > 1 ? '<div class="segment">' + m.innings.map((x, k) => '<button data-act="rep-set" data-k="n" data-v="' + k + '" class="' + (k === s.n ? 'on' : '') + '">' + esc(teamName(x.battingTeamID)) + ' batting</button>').join('') + '</div>' : '') +
      '<div class="segment"><button data-act="rep-set" data-k="mode" data-v="batter" class="' + (s.mode === 'batter' ? 'on' : '') + '">Wrong batter</button><button data-act="rep-set" data-k="mode" data-v="bowler" class="' + (s.mode === 'bowler' ? 'on' : '') + '">Wrong bowler</button></div>';
    let ready = false;
    if (s.mode === 'batter') {
      const batted = E.battersSoFar(inn), free = E.roster(m, inn.battingTeamID).filter(id => !batted.includes(id));
      html += '<div class="card"><div class="eyebrow">Who was entered by mistake</div>' + (batted.length ? pick('from', batted.map(id => [id, who(m, id)]), s.from) : '<div class="tiny">No one has batted yet.</div>') +
        (s.from ? '<div class="eyebrow">Who actually batted</div>' + (free.length ? pick('to', free.map(id => [id, who(m, id)]), s.to) : '<div class="tiny">Everyone in the XI has already batted.</div>') : '') + '</div>' +
        '<div class="tiny">Every ball, run, dismissal and retirement of the wrong player moves to the right one.</div>';
      ready = s.from && s.to;
    } else {
      const list = E.overList(inn), o = list.find(x => x.over === Number(s.over));
      html += '<div class="card"><div class="eyebrow">Which over</div>' + (list.length ? pick('over', list.map(x => [x.over, 'Over ' + (x.over + 1) + ' · ' + overBowlersText(inn, x)]), s.over) : '<div class="tiny">No overs yet.</div>');
      if (o) {
        const near = list.filter(x => Math.abs(x.over - o.over) === 1).map(x => x.bowlerID), keeper = inn.keeperChanges.filter(c => c.afterBallCount <= o.first).map(c => c.playerID).pop();
        html += '<div class="eyebrow">Who actually bowled over ' + (o.over + 1) + '</div>' + pick('to', E.roster(m, inn.bowlingTeamID).filter(id => id !== o.bowlerID).map(id => [id, who(m, id) + (near.includes(id) ? ' · bowled next to it' : id === keeper ? ' · keeping' : ''), near.includes(id) || id === keeper]), s.to);
      }
      html += '</div><div class="tiny">Only that over’s balls change. Bowling-change credit is recalculated.</div>';
      ready = o && s.to;
    }
    return html + '<button class="btn full" data-act="rep-go"' + (ready ? '' : ' disabled') + '>Review change…</button>';
  }
  function deleteMatchButton(m) {
    return (canScoreMatch(m) && (m.status !== 'completed' || canManage()) ? '<a class="btn soft full" href="#/squads/' + esc(m.id) + '">✎ Edit squads</a>' : '') + (canManage() && !elsewhereOf(m) ? '<button class="btn full danger-text" data-act="delete-match" data-id="' + esc(m.id) + '">🗑 Delete this match</button>' : '');
  }
  function deleteMatch(id) {
    const m = match(id); if (!m) return;
    const balls = m.innings.reduce((n, i) => n + i.events.length, 0);
    confirmSheet('Delete “' + m.title + '”?', 'This removes the match, its ' + balls + ' ball' + (balls === 1 ? '' : 's') + ', scorecard and public link. Every player’s career stats and impact ratings are recalculated as if it was never played.', 'Delete match', () => {
      const snapshot = clone(m);
      removeMatch(id); delete ui.redo[id]; location.hash = '#/'; toast('Match deleted.', true, 'Undo', () => restoreMatch(snapshot));
    }, true);
  }
  function replaceGo() {
    const s = ui.sheet, m = match(s.matchID), inn = m && m.innings[s.n]; if (!inn) return;
    const id = s.matchID, n = s.n, before = clone(m);
    let title, text, run;
    if (s.mode === 'batter') {
      const balls = inn.events.filter(e => e.strikerID === s.from).length;
      title = 'Replace ' + name(s.from) + ' with ' + name(s.to) + '?';
      text = name(s.to) + ' takes over everything ' + name(s.from) + ' did in this innings (' + balls + ' ball' + (balls === 1 ? '' : 's') + ' faced). Career and impact stats update for both players.';
      run = () => updateMatch(id, x => E.replaceBatter(x, s.from, s.to, n));
    } else {
      const o = E.overList(inn).find(x => x.over === Number(s.over));
      const mine = inn.events.slice(o.first, o.first + o.balls).filter(e => e.bowlerID === o.bowlerID).length, shared = mine < o.balls;
      title = 'Over ' + (o.over + 1) + ': ' + name(o.bowlerID) + ' → ' + name(s.to) + '?';
      text = (shared ? 'The ' + mine + ' ball' + (mine === 1 ? '' : 's') + ' ' + name(o.bowlerID) + ' bowled' : 'All ' + o.balls + ' ball' + (o.balls === 1 ? '' : 's')) + ' of over ' + (o.over + 1) + ' will be credited to ' + name(s.to) + ' instead of ' + name(o.bowlerID) + '. Bowling figures, careers and impact update.';
      run = () => updateMatch(id, x => E.replaceOverBowler(x, o.over, s.to, n));
    }
    confirmSheet(title, text, 'Yes, replace', () => { if (run()) { const after = JSON.stringify(match(id)); toast('Fixed. ' + title.replace(/\?$/, ''), true, 'Undo', () => restoreMatch(before, after)); } }, true);
  }
  // Puts a match back as it was. With `after`, only if nothing has changed since (so no later balls are lost).
  function restoreMatch(snapshot, after) {
    const now = match(snapshot.id);
    if (after && JSON.stringify(now) !== after) return toast('The match has changed since, so this can’t be undone here. Use Fix again instead.');
    putMatch(clone(snapshot)); changed(); toast('Restored.', true);
  }
  function actionsSheet(s) {
    const m = match(s.matchID), inn = m && E.currentInnings(m);
    if (!inn || m.status !== 'live') return '<div class="sheet-head"><h3>Match actions</h3><button class="btn plain small" data-act="close">Close</button></div><div class="tiny">The innings is not live.</div>';
    const id = esc(m.id), crease = [inn.strikerID, inn.nonStrikerID].filter(Boolean);
    const keepers = E.roster(m, inn.bowlingTeamID).filter(p => p !== inn.bowlerID);
    return '<div class="sheet-head"><h3>Match actions</h3><button class="btn plain small" data-act="close">Close</button></div>' +
      '<div class="card"><div class="eyebrow">Retire a batter</div>' + (crease.length ? crease.map(p => '<div class="row between"><span>' + esc(name(p)) + '</span><div class="row"><button class="btn soft small" data-act="retire" data-id="' + id + '" data-player="' + esc(p) + '" data-hurt="1">Retire · can return</button><button class="btn danger small" data-act="retire" data-id="' + id + '" data-player="' + esc(p) + '" data-hurt="0">Retired out</button></div></div>').join('') : '<div class="tiny">No batter at the crease.</div>') + '<div class="tiny">A retired-hurt batter can return later from Next batter.</div></div>' +
      '<div class="card"><div class="eyebrow">Wicketkeeper · now ' + esc(E.keeperID(inn) ? name(E.keeperID(inn)) : 'not set') + '</div><div class="chips">' + keepers.map(p => '<button class="chip ' + (E.keeperID(inn) === p ? 'on' : '') + '" data-act="keeper" data-id="' + id + '" data-player="' + esc(p) + '">' + esc(name(p)) + '</button>').join('') + '</div></div>' +
      injuredCard(m, inn) +
      '<button class="btn soft full" data-act="replace" data-id="' + id + '">✎ Fix wrong batter or bowler…</button>' +
      '<button class="btn soft full" data-act="swap" data-id="' + id + '">⇄ Swap batters’ ends</button>' +
      '<button class="btn danger full" data-act="end-innings" data-id="' + id + '">' + (m.innings.length === 1 ? 'End first innings' : 'End match') + '</button>';
  }

  // Bowlers change only between overs. The one exception: the bowler is hurt mid-over and someone else finishes it.
  function injuredCard(m, inn) {
    const start = E.overStart(inn);
    if (!inn.bowlerID || start === inn.events.length) return '';
    const prev = start > 0 ? inn.events[start - 1].bowlerID : null, keeper = E.keeperID(inn);
    const thisOver = inn.events.slice(start).map(e => e.bowlerID);
    const wentOff = (inn.bowlerChanges || []).filter(c => c.afterBallCount >= start).map(c => c.replacedID);
    const pool = E.roster(m, inn.bowlingTeamID).filter(p => p !== inn.bowlerID && p !== prev && p !== keeper && !wentOff.includes(p) && (thisOver.includes(p) || !E.bowlingLimitReason(m, inn, p)));
    return '<div class="card"><div class="eyebrow">Bowler injured · ' + esc(name(inn.bowlerID)) + '</div><div class="tiny">Only if ' + esc(name(inn.bowlerID)) + ' can’t finish this over. Pick who bowls the rest of it:</div>' +
      '<div class="chips">' + pool.map(p => '<button class="chip" data-act="injured" data-id="' + esc(m.id) + '" data-player="' + esc(p) + '">' + esc(name(p)) + '</button>').join('') + '</div>' +
      '<div class="tiny">The bowler of the previous over and the keeper can’t take over. Undo reverses it.</div></div>';
  }
  // "Max 4 overs each (2 may bowl 5) · Done: A 4, B 4"
  function bowlingLimitNote(m, inn) {
    const done = E.bowlerOvers(inn);
    const out = Object.keys(done).filter(id => E.bowlingLimitReason(m, inn, id)).map(id => name(id) + ' ' + done[id]);
    return '<div class="tiny">' + esc(E.bowlingLimitText(m, inn)) + (out.length ? ' · Bowled out: ' + esc(out.join(', ')) : '') + '</div>';
  }
  function overBowlersText(inn, o) {
    const ids = []; inn.events.slice(o.first, o.first + o.balls).forEach(e => { if (!ids.includes(e.bowlerID)) ids.push(e.bowlerID); });
    if (!ids.length) ids.push(o.bowlerID);
    return ids.map(name).join(' → ');
  }

  // ---------- Fast scoring & quick corrections ----------
  // A ball records on one tap and confirms with a toast that can undo it. Undo is instant (no dialog) and
  // can be redone, so a mis-tap costs one more tap instead of a correction flow.
  function scored(id, input) {
    if (!updateMatch(id, m => E.score(m, input))) return false;
    if (navigator.vibrate) navigator.vibrate(12);
    const m = match(id), inn = m && E.currentInnings(m), last = inn && inn.events[inn.events.length - 1];
    if (last) toast('Recorded ' + E.label(last.delivery) + ' · ' + name(last.strikerID) + (m.status !== 'live' ? ' · ' + (m.status === 'completed' ? 'match complete' : 'innings over') : ''), true, 'Undo', () => undoBall(id));
    return true;
  }
  function corrected(s) {
    const before = clone(match(s.matchID)); let result;
    if (!updateMatch(s.matchID, m => { result = E.rescore(m, s.edit, buildDelivery(s)); })) return false;
    toast('Ball ' + result.ball + ' fixed' + (result.restrike ? ' · strike updated on ' + result.restrike + ' later ball' + (result.restrike > 1 ? 's' : '') : ''), true, 'Undo fix', () => {
      updateMatch(s.matchID, m => { Object.keys(m).forEach(k => delete m[k]); Object.assign(m, clone(before)); }); toast('Correction undone.', true);
    });
    return true;
  }
  // What the Undo button will take back (the engine decides; this only words it).
  function undoLabel(m) {
    const t = E.undoTarget(m); if (!t) return '';
    if (t.kind === 'end') return m.status === 'completed' ? 'end of match' : 'end of innings';
    if (t.kind === 'start') return m.innings.length === 2 ? 'start of the chase' : 'start of the innings';
    if (t.kind === 'bowlerChange') return 'bowler change · ' + name(t.change.playerID);
    if (t.kind === 'retirement') return (t.retirement.hurt ? 'retired' : 'retired out') + ' · ' + name(t.retirement.playerID);
    return E.label(t.event.delivery) + ' · ' + name(t.event.strikerID);
  }
  function undoBall(id, confirmed) {
    const before = match(id); if (!before) return;
    const t = E.undoTarget(before); if (!t) return;
    // A finished match goes live again: ask first, so a stray tap on an old match can't change its result.
    if (before.status === 'completed' && !confirmed) return confirmSheet('Reopen this match?', 'Undo takes back the ' + (t.kind === 'ball' ? 'last ball' : undoLabel(before)) + ' and the match goes live again. The result, awards and ratings change until it is finished.', 'Yes, undo', () => undoBall(id, true), true);
    const isBall = t.kind === 'ball', label = undoLabel(before);
    if (!updateMatch(id, E.undo, true)) return;
    if (isBall) (ui.redo[id] = ui.redo[id] || []).push(t.event.delivery); else delete ui.redo[id];
    if (navigator.vibrate) navigator.vibrate([8, 40, 8]);
    render();
    toast('Undone ' + (t.kind === 'bowlerChange' ? 'bowler change · ' + name(t.change.replacedID) + ' bowling again' : t.kind === 'end' ? label + ' · scoring is open again' : label), true, isBall ? 'Redo' : null, isBall ? () => redoBall(id) : null);
  }
  function redoBall(id) {
    const stack = ui.redo[id]; if (!stack || !stack.length) return;
    const d = stack[stack.length - 1];
    if (!updateMatch(id, m => E.score(m, d), true)) { delete ui.redo[id]; render(); return; }
    stack.pop(); if (!stack.length) delete ui.redo[id];
    render(); toast('Redone ' + E.label(d), true);
  }

  // ---------- Events ----------
  const actions = {
    'sync-status': () => { if (S.conflict || ui.expired || ui.issue) location.hash = '#/club'; else sync(); },
    'sync-now': () => { ui.issue = null; sync(); },
    'refresh-devices': () => { ui.keys = ui.members = null; render(); },
    'push-on': () => pushOn(),
    'push-off': () => pushOff(),
    'push-test': () => pushTest(),
    'push-pref': d => pushPref(d.id),
    export: () => downloadClub('backup'),
    'reload-server': () => confirmSheet('Load server copy?', 'Your current copy downloads as a backup first. Any balls that never reached the server will need to be re-entered.', 'Load server copy', reloadServer, true),
    'sign-out': () => signOut(),
    'open-club': async d => { const c = (ui.clubs || []).find(x => x.id === d.id); if (!c) return; if (c.status !== 'active') return toast('This club is suspended. Contact the app owner.'); try { await openClub(c); } catch (e) { toast(e.message); } },
    'club-status': async d => { try { await call('setClubStatus', { club: d.id, status: d.status }); ui.clubs = null; ui.allClubs = null; render(); toast(d.status === 'active' ? 'Club resumed.' : 'Club suspended.', true); } catch (e) { toast(e.message); } },
    'owner-form': d => { ui.ownerFor = ui.ownerFor === d.id ? null : d.id; ui.form.ownerEmail = ''; render(); },
    'club-delete': d => deleteClubSheet(d.id, d.slug, d.name, S.club && S.club.id === d.id),
    'delete-club': () => deleteClubSheet(S.club.id, S.club.slug, S.club.name, true),
    'delete-account': () => confirmSheet('Delete your account?', 'This removes your Google sign-in and every club membership, and signs you out everywhere. Clubs can invite you again.', 'Delete my account', async () => { try { await call('deleteAccount'); S.email = null; await signOut(); } catch (e) { toast(e.message); } }, true),
    tab: d => { ui.tab[d.id] = d.tab; render(); },
    'pf-clear': () => { ui.playerFilter = {}; render(); },
    'mf-clear': () => { ui.matchFilter = {}; render(); },
    transfer: d => {
      const f = ui.form, from = f.transferFrom, to = f.transferTo, m = match(d.id); if (!m || !from || !to) return;
      confirmSheet('Move ' + name(from) + '’s record to ' + name(to) + '?', 'Everything recorded for ' + name(from) + ' in this match (' + (E.statLine(m, from) || 'fielding') + ') will be credited to ' + name(to) + '. Scorecards, careers and ratings update for both.', 'Move the record', () => {
        const before = clone(m);
        if (updateMatch(d.id, x => E.transferRecord(x, from, to))) { ui.form.transferFrom = ''; ui.form.transferTo = ''; const after = JSON.stringify(match(d.id)); render(); toast(name(from) + '’s record moved to ' + name(to) + '.', true, 'Undo', () => restoreMatch(before, after)); }
      }, true);
    },
    'squads-save': d => {
      const f = ui.form;
      if (updateMatch(d.id, m => E.setSquads(m, f.squadA, f.squadB))) { location.hash = '#/m/' + d.id; toast('Squads updated.', true); }
    },
    // The toss needs both answers; the first tap is remembered until the second arrives.
    toss: d => {
      const m = match(d.id); if (!m) return;
      const cur = E.toss(m, teamName) || {}, pick = ui.tossPick = Object.assign(ui.tossPick && ui.tossPick.id === d.id ? ui.tossPick : { id: d.id, winner: cur.winnerID, decision: cur.decision }, { [d.k]: d.v });
      if (pick.winner && pick.decision) { if (updateMatch(d.id, x => E.setToss(x, pick.winner, pick.decision, teamName))) { ui.tossPick = null; ui.form = {}; } }
      render();
    },
    pick: d => { ui.form[d.field] = ui.form[d.field] === d.id ? '' : d.id; render(); },
    toggle: (d, el) => { ui.form[d.field] = el.checked; },
    begin: d => { const f = ui.form; if (updateMatch(d.id, m => { E.beginInnings(m, f.striker, f.nonStriker, f.bowler); if (f.keeper) E.changeKeeper(m, f.keeper); })) ui.form = {}; render(); },
    next: d => { const f = ui.form; if (updateMatch(d.id, m => { const i = E.currentInnings(m); if (d.batter === '1') E.selectBatter(m, f.next, !i.strikerID); else E.selectBowler(m, f.next); })) ui.form = {}; render(); },
    runs: d => scored(d.id, { batRuns: Number(d.runs) }),
    swap: d => { closeSheet(); confirmSheet('Swap the batters’ ends?', 'Use this to correct the strike after a run out.', 'Swap ends', () => updateMatch(d.id, E.swapStrike)); },
    undo: d => undoBall(d.id),
    redo: d => redoBall(d.id),
    delivery: d => {
      const m = match(d.id), inn = m && E.currentInnings(m), wicket = d.wicket === '1';
      const freeHit = Boolean(inn && E.freeHit(inn));
      if (wicket && freeHit) { openSheet({ kind: 'delivery', matchID: d.id, wicket, freeHit, f: { extra: 'none', batRuns: 0, extraRuns: 1, noBallByes: 0, legByes: false, wicketKind: 'runOut', out: inn.strikerID, recordFielding: true, fielder: '', fieldingKind: 'runOut', runsSaved: 0, runsCost: 0, fieldPlacement: false, bowlingChange: false } }); return; }
      openSheet({ kind: 'delivery', matchID: d.id, wicket, freeHit, fieldFirst: Boolean(d.fielding), f: { extra: d.extra || 'none', batRuns: 0, extraRuns: 1, noBallByes: 0, legByes: false, wicketKind: 'bowled', out: inn ? inn.strikerID : '', recordFielding: Boolean(d.fielding), fielder: '', fieldingKind: d.fielding || 'stop', runsSaved: 0, runsCost: 0, fieldPlacement: false, bowlingChange: false } });
    },
    set: d => {
      const s = ui.sheet; if (!s || s.kind !== 'delivery') return;
      const f = s.f, v = d.num === '1' ? Number(d.v) : d.v, old = f[d.k];
      if (d.k === 'fieldingKind') { f.recordFielding = v !== ''; if (v) { f.fieldingKind = v; if (v === 'stumping') { const i = E.currentInnings(match(s.matchID)); f.fielder = (i && E.keeperID(i)) || f.fielder; } } }
      else if (['legByes', 'fieldPlacement', 'bowlingChange'].includes(d.k)) f[d.k] = Boolean(v);
      else f[d.k] = v;
      deliveryChanged(s, d.k, old); renderSheet();
    },
    'quick-wide': d => scored(d.id, { extra: 'wide', extraRuns: 1 }),
    record: () => { const s = ui.sheet; if (s.edit ? corrected(s) : scored(s.matchID, buildDelivery(s))) closeSheet(); },
    'edit-ball': d => {
      const m = match(d.id), inn = m && E.currentInnings(m), index = inn ? inn.events.findIndex(e => e.id === d.ball) : -1;
      if (index < 0) return;
      const e = inn.events[index], x = e.delivery, f = x.fielding;
      openSheet({ kind: 'delivery', matchID: d.id, edit: e.id, wicket: Boolean(x.wicket), freeHit: E.freeHit({ events: inn.events.slice(0, index) }), ballNo: E.ballNumber(inn, index), bowler: e.bowlerID, striker: e.strikerID,
        f: { extra: x.extra, batRuns: x.batRuns, extraRuns: x.extra === 'none' ? 1 : x.extraRuns, noBallByes: x.noBallByes, legByes: Boolean(x.noBallLegByes), wicketKind: x.wicket || 'bowled', out: x.dismissedPlayerID || '',
          recordFielding: Boolean(f), fielder: f ? f.playerID : '', fieldingKind: f ? f.kind : 'stop', runsSaved: f ? f.runsSaved : 0, runsCost: f ? f.runsCost : 0,
          fieldPlacement: Boolean(x.captainCredit && x.captainCredit.fieldPlacement), bowlingChange: Boolean(x.captainCredit && x.captainCredit.bowlingChange) } });
    },
    'rating-kind': d => { ui.ratingKind = d.k; render(); },
    'toast-act': () => { const a = ui.toastAction; $('toast').hidden = true; if (a) a(); },
    actions: d => openSheet({ kind: 'actions', matchID: d.id }),
    replace: d => { const m = match(d.id); if (m && m.innings.length) openSheet({ kind: 'replace', matchID: d.id, n: m.innings.length - 1, mode: 'batter' }); },
    'rep-set': d => { const s = ui.sheet; if (!s || s.kind !== 'replace') return; if (d.k === 'n') { s.n = Number(d.v); s.from = s.to = s.over = null; } else if (d.k === 'mode') { s.mode = d.v; s.from = s.to = s.over = null; } else { s[d.k] = d.v; if (d.k !== 'to') s.to = null; } renderSheet(); },
    'rep-go': () => replaceGo(),
    'delete-match': d => deleteMatch(d.id),
    'take-scoring': d => {
      const m = match(d.id), s = m && elsewhereOf(m);
      if (!s) return render();
      confirmSheet('Take over scoring?', (s.you ? 'Your other device' : 'The other device') + ' recorded its last ball ' + ago(s.seen) + '. Once you take over it can no longer score this match, and any balls it has not sent yet are not saved.', 'Take over', () => takeScoring(m.id), true);
    },
    'retire-sheet': d => openSheet({ kind: 'retire', matchID: d.id }),
    retire: d => { const hurt = d.hurt === '1'; if (updateMatch(d.id, m => E.retire(m, d.player, hurt))) { closeSheet(); toast(name(d.player) + (hurt ? ' retired · can come back later' : ' retired out'), true, 'Undo', () => undoBall(d.id)); } },
    keeper: d => { if (updateMatch(d.id, m => E.changeKeeper(m, d.player))) renderSheet(); },
    injured: d => {
      const m = match(d.id), inn = m && E.currentInnings(m), hurt = inn && inn.bowlerID; if (!hurt) return;
      if (updateMatch(d.id, x => E.injuredBowler(x, d.player))) { closeSheet(); toast(name(d.player) + ' finishes the over for ' + name(hurt), true, 'Undo', () => undoBall(d.id)); }
    },
    'end-innings': d => { closeSheet(); confirmSheet('End this innings?', 'Use this when the batting side is all out early or the innings is closed. Undo can reopen it.', 'End innings', () => updateMatch(d.id, E.endInnings), true); },
    close: () => closeSheet(),
    'confirm-ok': () => { const run = ui.sheet && ui.sheet.run; closeSheet(); if (run) run(); },
    share: async d => {
      const m = match(d.id), url = m && shareURL(m); if (!url) return;
      try { if (navigator.share) await navigator.share({ title: m.title + ' · ' + clubName() + ' live score', url }); else { await navigator.clipboard.writeText(url); toast('Live score link copied.', true); } }
      catch (e) { if (e.name !== 'AbortError') prompt('Copy this live score link:', url); }
    },
    rotate: d => confirmSheet('Revoke the public link?', 'A new link will work after sync. Anyone with the old link will lose access to future updates.', 'Revoke & replace link', () => updateMatch(d.id, m => { m.shareToken = E.uuid() + E.uuid(); }), true),
    roster: (d, el) => {
      const f = ui.form, r = f[d.list], k = r.indexOf(d.id); if (el.checked) { if (k < 0) r.push(d.id); } else if (k >= 0) r.splice(k, 1);
      squadChanged(d.list, d.id, el.checked);
    },
    'squad-last': d => { const f = ui.form, other = d.list === 'squadA' ? 'squadB' : 'squadA'; f[d.list] = lastSquad(d.team).filter(id => !f[other].includes(id)); render(); },
    'squad-clear': d => { ui.form[d.list] = []; render(); },
    'pin-regular': d => { const p = player(d.id); if (!p) return; const to = !isRegular(p); if (commit(state => { const x = state.players.find(q => q.id === d.id); if (x) setCategory(x, to ? 'regular' : 'occasional'); })) toast(p.name + (to ? ' marked regular.' : ' moved to occasional.'), true); },
    scrub: d => confirmSheet('Remove personal details?', 'The name becomes “Former player” and the phone number is deleted. Score history stays anonymous.', 'Remove details', () => { if (commit(state => { const p = state.players.find(x => x.id === d.id); if (p) Object.assign(p, { name: 'Former player', phone: '', specialty: 'Former player' }); })) { ui.form = {}; location.hash = '#/players'; } }, true),
    'revoke-key': d => confirmSheet('Revoke this key?', 'Anyone using it loses access immediately.', 'Revoke key', () => ownerAction(() => call('revokeKey', { keyID: d.id }), 'Key revoked.'), true),
    'copy-key': async () => { try { await navigator.clipboard.writeText(ui.newKey); toast('Key copied.', true); } catch (e) { prompt('Copy this key:', ui.newKey); } },
    'toggle-member': d => ownerAction(() => call('saveMember', { email: d.email, role: d.role, disabled: d.disabled !== '1' }), d.disabled === '1' ? 'Member enabled.' : 'Member disabled and signed out.'),
    'remove-member': d => confirmSheet('Remove this member?', 'Their sessions end immediately.', 'Remove member', () => ownerAction(() => call('removeMember', { memberID: d.id }), 'Member removed.'), true),
    noop: () => {}
  };
  document.addEventListener('click', e => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (el.dataset.act !== 'toggle' && el.dataset.act !== 'roster') e.preventDefault();
    const fn = actions[el.dataset.act]; if (fn) fn(el.dataset, el);
  });
  function fieldChanged(e) {
    const el = e.target; if (!el.name || !el.closest('[data-form]')) return;
    const value = el.type === 'checkbox' ? el.checked : el.value;
    if (ui.sheet && ui.sheet.kind === 'delivery' && el.closest('#sheet')) {
      const old = ui.sheet.f[el.name]; ui.sheet.f[el.name] = value; deliveryChanged(ui.sheet, el.name, old);
      if (e.type === 'change') renderSheet();
      return;
    }
    ui.form[el.name] = value;
    if (el.name === 'teamA' && e.type === 'change') { ui.form.squadA = []; ui.form.captainA = ''; if (ui.form.teamB === value) { ui.form.teamB = ''; ui.form.squadB = []; } }
    if (el.name === 'teamB' && e.type === 'change') { ui.form.squadB = []; ui.form.captainB = ''; }
    if (e.type === 'change' && el.dataset.rerender !== undefined) render();
  }
  // Drag a player's ⠿ handle between the Regular and Occasional lists (touch and mouse). ☆/★ does the same in one tap.
  let drag = null;
  document.addEventListener('pointerdown', e => {
    const h = e.target.closest('[data-drag]'); if (!h) return;
    e.preventDefault(); h.setPointerCapture(e.pointerId);
    const row = h.closest('.pickrow'), from = h.closest('details.group'), ghost = document.createElement('div');
    ghost.className = 'drag-ghost'; ghost.textContent = row.querySelector('.grow').textContent;
    document.body.appendChild(ghost); row.classList.add('dragging');
    drag = { id: h.dataset.drag, row, from: from.dataset.group, ghost, target: null, x: e.clientX, y: e.clientY };
    moveDrag(e); requestAnimationFrame(autoScroll);
  });
  // Long lists: holding a dragged player near the top or bottom edge scrolls the page so any list can be reached.
  function autoScroll() {
    if (!drag) return;
    const top = 110, bottom = innerHeight - 150, speed = drag.y < top ? -Math.ceil((top - drag.y) / 6) : drag.y > bottom ? Math.ceil((drag.y - bottom) / 6) : 0;
    if (speed) { scrollBy(0, Math.max(-24, Math.min(24, speed))); moveDrag({ clientX: drag.x, clientY: drag.y }); }
    requestAnimationFrame(autoScroll);
  }
  function moveDrag(e) {
    if (!drag) return;
    drag.x = e.clientX; drag.y = e.clientY;
    drag.ghost.style.transform = 'translate(' + (e.clientX - 20) + 'px,' + (e.clientY - 24) + 'px)';
    drag.ghost.style.visibility = 'hidden';
    const over = document.elementFromPoint(e.clientX, e.clientY), g = over && over.closest('details.group');
    drag.ghost.style.visibility = '';
    document.querySelectorAll('details.group.drop').forEach(x => x.classList.remove('drop'));
    drag.target = g && g.dataset.group !== drag.from && g.dataset.group.startsWith('roster-') ? g.dataset.group : null;
    if (drag.target) g.classList.add('drop');
  }
  document.addEventListener('pointermove', moveDrag);
  document.addEventListener('pointermove', BCCCharts.hover);
  document.addEventListener('pointerdown', BCCCharts.hover);
  function endDrag(apply) {
    if (!drag) return;
    const d = drag; drag = null;
    d.ghost.remove(); d.row.classList.remove('dragging');
    document.querySelectorAll('details.group.drop').forEach(x => x.classList.remove('drop'));
    if (apply && d.target) { const to = d.target.replace('roster-', ''), p = player(d.id); if (p && commit(state => { const x = state.players.find(q => q.id === d.id); if (x) setCategory(x, to); })) toast(p.name + ' moved to ' + CATEGORY_NAMES[to] + 's.', true); }
  }
  document.addEventListener('pointerup', () => endDrag(true));
  document.addEventListener('pointercancel', () => endDrag(false));
  document.addEventListener('toggle', e => { const g = e.target.dataset && e.target.dataset.group; if (g) ui.form['open_' + g] = e.target.open; }, true);
  document.addEventListener('input', fieldChanged);
  document.addEventListener('change', fieldChanged);
  document.addEventListener('submit', async e => {
    e.preventDefault();
    const form = e.target, r = route();
    if (form.id === 'key-form') {
      const data = new FormData(form), btn = form.querySelector('button[type=submit]');
      btn.disabled = true; btn.textContent = 'Connecting…';
      try { await connect(String(data.get('key')), data.get('remember') === 'on'); }
      catch (err) { key = ''; toast(err.code === 'UNAUTHORIZED' ? 'That key is invalid, expired or revoked.' : err.message); btn.disabled = false; btn.textContent = 'Connect to club'; }
    }
    if (form.id === 'match-form' || form.id === 'match-form-2') createMatch();
    if (form.id === 'player-form') savePlayer(r.id);
    if (form.id === 'team-form') saveTeam(r.id);
    if (form.id === 'club-create') {
      const btn = form.querySelector('button[type=submit]'); btn.disabled = true;
      try { const r = await call('createClub', { club: undefined, name: (ui.form.clubName || '').trim(), shortName: (ui.form.clubShort || '').trim() }); ui.form = {}; ui.clubs = null; await openClub(r.club); toast(r.club.name + ' is ready. Add your players next.', true); }
      catch (err) { toast(err.message); btn.disabled = false; }
    }
    if (form.id === 'club-for') {
      try {
        const r = await call('createClub', { club: undefined, name: (ui.form.forName || '').trim(), shortName: (ui.form.forShort || '').trim(), ownerEmail: (ui.form.forEmail || '').trim() });
        ui.form = {}; ui.clubs = null; ui.allClubs = null; render(); toast(r.club.name + ' is set up. ' + r.ownerEmail + ' owns it from their next Google sign-in.', true);
      } catch (err) { toast(err.message); }
    }
    if (form.id === 'owner-set') {
      const only = e.submitter && e.submitter.dataset.only === '1', email = (ui.form.ownerEmail || '').trim();
      try { await call('setClubOwner', { club: form.dataset.id, email, only }); ui.ownerFor = null; ui.form = {}; ui.clubs = null; ui.allClubs = null; render(); toast(email + (only ? ' is now the sole owner.' : ' is now an owner.'), true); }
      catch (err) { toast(err.message); }
    }
    if (form.id === 'club-settings') {
      try {
        const r = await call('updateClub', { name: ui.form.clubName != null ? ui.form.clubName : S.club.name, shortName: ui.form.clubShort != null ? ui.form.clubShort : S.club.shortName });
        S.club = Object.assign({}, S.club, r.club); ui.form = {}; ui.clubs = null; persist(); render(); toast('Club updated.', true);
      } catch (err) { toast(err.message); }
    }
    if (form.id === 'key-create') {
      const label = (ui.form.keyLabel || '').trim(), role = ui.form.keyRole || 'scorer';
      if (!label) return toast('Enter a label for the key.');
      ownerAction(async () => { ui.newKey = (await call('createKey', { label, role })).key; ui.form.keyLabel = ''; }, 'Key created. Copy it now.');
    }
    if (form.id === 'member-create') {
      const email = (ui.form.memberEmail || '').trim(), role = ui.form.memberRole || 'player';
      ownerAction(async () => { await call('saveMember', { email, role }); ui.form.memberEmail = ''; }, 'Member approved. They can now sign in with Google.');
    }
  });
  let toastTimer;
  function toast(text, ok, actionLabel, action) {
    const t = $('toast'); ui.toastAction = action || null;
    // A modal sheet sits in the top layer; show the toast inside it so errors are never hidden behind it.
    const host = $('sheet').open ? $('sheet') : document.body; if (t.parentNode !== host) host.appendChild(t);
    t.innerHTML = '<span>' + esc(text) + '</span>' + (actionLabel ? '<button data-act="toast-act">' + esc(actionLabel) + '</button>' : '');
    t.className = 'toast' + (ok ? ' ok' : ''); t.hidden = false;
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; ui.toastAction = null; }, action ? 4000 : ok ? 2600 : 5000);
  }

  // ---------- Live-score notifications (Web Push) ----------
  // One browser subscription serves every club; PUSH_CLUBS lists the clubs this browser turned notifications on for.
  const PUSH_PREFS = 'bcc-push-prefs', PUSH_CLUBS = 'bcc-push-clubs';
  const pushClubs = () => { try { return JSON.parse(localStorage.getItem(PUSH_CLUBS) || 'null'); } catch (e) { return null; } };
  const setPushClubs = list => localStorage.setItem(PUSH_CLUBS, JSON.stringify(list));
  const PUSH_KINDS = [['overs', 'Score after every over', 'Both batters and the bowler’s figures'], ['wickets', 'Wickets', 'How out, who’s at the crease, bowler figures'], ['milestones', 'Milestones', '50s, 100s, 3 and 5 wicket hauls'], ['results', 'Start, innings break & result', 'Target to chase, result and player of the match']];
  ui.push = { state: 'checking', subscribed: false, busy: false, prefs: (() => { try { return Object.assign({ overs: true, wickets: true, milestones: true, results: true }, JSON.parse(localStorage.getItem(PUSH_PREFS) || '{}')); } catch (e) { return { overs: true, wickets: true, milestones: true, results: true }; } })() };
  const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  function pushSupport() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return isIOS() && !standalone() ? 'ios-install' : 'unsupported';
    if (isIOS() && !standalone()) return 'ios-install';
    if (Notification.permission === 'denied') return 'blocked';
    return 'ok';
  }
  const b64ToBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
  async function pushCheck(resync) {
    ui.push.state = pushSupport();
    if (ui.push.state !== 'ok') { ui.push.subscribed = false; return; }
    try {
      const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
      // A browser that turned notifications on before clubs existed had them for the club it was signed in to.
      let list = pushClubs();
      if (list === null && sub && S.club) { list = [S.club.id]; setPushClubs(list); }
      ui.push.subscribed = Boolean(sub) && Notification.permission === 'granted' && Boolean(S.club) && (list || []).includes(S.club.id);
      // Keep the server's copy current (the browser can rotate a subscription); quietly, once per app start.
      if (resync && ui.push.subscribed && key) call('pushSubscribe', { subscription: sub.toJSON(), prefs: ui.push.prefs }).catch(() => {});
    } catch (e) { ui.push.subscribed = false; }
  }
  async function pushOn() {
    if (ui.push.busy) return;
    ui.push.busy = true; render();
    try {
      if (pushSupport() !== 'ok') throw new Error(pushHelp(pushSupport()));
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') throw new Error(permission === 'denied' ? 'Notifications are blocked for this site. Allow them in your browser’s site settings, then try again.' : 'Notifications were not allowed.');
      const { publicKey } = await call('pushKey');
      if (!publicKey) throw new Error('Notifications are not set up on the club server yet.');
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        try { sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }); }
        catch (e) { throw new Error(/brave/i.test(navigator.userAgent) || navigator.brave ? 'Brave blocked it. In Brave settings → Privacy and security, turn on “Use Google services for push messaging”, then try again.' : 'This browser could not turn on notifications (' + e.message + ').'); }
      }
      const r = await call('pushSubscribe', { subscription: sub.toJSON(), prefs: ui.push.prefs, test: true });
      ui.push.subscribed = true; setPushClubs(Array.from(new Set((pushClubs() || []).concat(S.club.id))));
      toast(r.test === 'ok' ? 'Notifications on. A test notification is on its way.' : 'Notifications on.', true);
    } catch (e) { toast(e.message); }
    ui.push.busy = false; render();
  }
  // Off for the open club; the browser subscription itself goes when no club is left (or on sign-out, all).
  async function pushOff(quiet, all) {
    const rest = all ? [] : (pushClubs() || []).filter(id => !S.club || id !== S.club.id);
    try {
      const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription();
      if (sub) { if (key && S.club) await call('pushUnsubscribe', { endpoint: sub.endpoint }).catch(() => {}); if (!rest.length) await sub.unsubscribe(); }
    } catch (e) { /* nothing to turn off */ }
    setPushClubs(rest);
    ui.push.subscribed = false; if (!quiet) { toast('Notifications off on this device.', true); render(); }
  }
  async function pushPref(kind) {
    ui.push.prefs[kind] = !ui.push.prefs[kind]; localStorage.setItem(PUSH_PREFS, JSON.stringify(ui.push.prefs)); render();
    if (!ui.push.subscribed) return;
    try { const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (sub) await call('pushSubscribe', { subscription: sub.toJSON(), prefs: ui.push.prefs }); }
    catch (e) { toast(e.message); }
  }
  function pushHelp(state) {
    return { 'ios-install': 'On iPhone, notifications work from the Home Screen app: open this page in Safari → Share → Add to Home Screen, then open ' + APP_NAME + ' from your Home Screen and turn them on there.',
      blocked: 'Notifications are blocked for this site. Allow them in your browser’s site settings (the icon next to the address), then come back.',
      unsupported: 'This browser can’t receive notifications. Try Chrome, Safari (from the Home Screen on iPhone) or Firefox.' }[state] || '';
  }
  function notifyCard() {
    const p = ui.push, st = p.state;
    let body;
    if (st === 'checking') body = '<div class="tiny">Checking this device…</div>';
    else if (st !== 'ok') body = '<div class="tiny">' + esc(pushHelp(st)) + '</div>';
    else body = (p.subscribed ? '<div class="row between"><b class="pos">On for this device</b><button class="btn plain small" data-act="push-off">Turn off</button></div>' : '<button class="btn full" data-act="push-on"' + (p.busy ? ' disabled' : '') + '>🔔 Turn on live notifications</button>') +
      '<div class="list">' + PUSH_KINDS.map(([k, t, d]) => '<label class="item check"><input type="checkbox" data-act="push-pref" data-id="' + k + '"' + (p.prefs[k] ? ' checked' : '') + '><div class="grow"><strong>' + t + '</strong><span class="tiny">' + d + '</span></div></label>').join('') + '</div>' +
      (p.subscribed ? '<button class="btn soft small" data-act="push-test">Send a test notification</button>' : '');
    return '<div class="card"><div class="eyebrow">Notifications</div><div class="tiny">Live scores for every ' + esc(clubName()) + ' match, with the batters’ runs and the bowler’s figures, sent to this phone as they happen.</div>' + body + '</div>';
  }
  // On a live match: a one-tap way in, until this device has notifications on.
  function pushPrompt(m) {
    if (!['scheduled', 'live', 'inningsBreak'].includes(m.status) || ui.push.subscribed || ['unsupported', 'checking'].includes(ui.push.state)) return '';
    return ui.push.state === 'ok' ? '<button class="btn soft full" data-act="push-on">🔔 Get live notifications for this match</button>' : '<div class="tiny">🔔 ' + esc(pushHelp(ui.push.state)) + '</div>';
  }
  async function pushTest() {
    try { const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription(); if (!sub) throw new Error('Turn notifications on first.'); const r = await call('pushSubscribe', { subscription: sub.toJSON(), prefs: ui.push.prefs, test: true }); toast(r.test === 'ok' ? 'Test sent. It should arrive in a few seconds.' : 'The push service did not accept the test. Turn notifications off and on again.', r.test === 'ok'); }
    catch (e) { toast(e.message); }
  }

  // ---------- Live refresh & offline ----------
  setInterval(() => { if (key && document.visibilityState === 'visible' && !S.pending && !editing()) sync(); }, 15000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync(); });
  window.addEventListener('online', () => { ui.issue = null; sync(); });
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch(() => { /* offline install is optional */ });
  loadStored().then(() => {
    render();
    if (key) sync();
    // A link to a club (?club=): open it if it is yours, or tidy the address if it is already open.
    if (key && linkClub()) { if (S.club && (S.club.slug === linkClub() || S.club.id === linkClub())) history.replaceState(null, '', location.pathname + location.hash); else loadClubs(); }
    pushCheck(true).then(() => { if (['club', 'm'].includes(route().name)) render(); });
  });
})();
