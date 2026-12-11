/* BCC Scoring APP — Google Sheets backend. Keep the spreadsheet PRIVATE.
 * Add Code.gs + Public.html to a bound Apps Script project. Run setup_() once.
 * Deploy as web app: Execute as Me, Who has access Anyone. See docs/SETUP.md.
 */
const BCC = { maxPlayers: 500, maxTeams: 80, maxMatches: 1000, maxBytes: 4000000, chunk: 35000 };

function setup_() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('OWNER_HASH')) throw new Error('Already configured. Use rotateOwnerKey_() to replace the owner key.');
  const sheet = SpreadsheetApp.getActiveSpreadsheet();
  if (!sheet) throw new Error('Open this script from your Google Sheet: Extensions → Apps Script.');
  props.setProperty('SHEET_ID', sheet.getId());
  const key = secret_();
  props.setProperty('OWNER_HASH', hash_(key));
  ensureSheet_('State', ['generation', 'chunk', 'json']);
  ensureSheet_('Keys', ['id', 'label', 'role', 'hash', 'createdAt', 'revoked']);
  writeState_({ revision: 0, players: [], teams: [], matches: [] });
  console.log('OWNER KEY (copy now, do not share publicly): ' + key);
  console.log('Sheet ready. Deploy as web app, then enter the /exec URL and this key in BCC Scoring APP.');
}
function rotateOwnerKey_() {
  const key = secret_();
  PropertiesService.getScriptProperties().setProperty('OWNER_HASH', hash_(key));
  console.log('New owner key (old key revoked): ' + key);
}
function doGet(e) {
  try {
    const p = e && e.parameter || {};
    if (!validID_(p.match) || !validToken_(p.token)) return HtmlService.createHtmlOutput('<h2>BCC Scoring APP</h2><p>Open the live score link shared by your club.</p>');
    const template = HtmlService.createTemplateFromFile('Public');
    template.matchID = p.match; template.token = p.token;
    return template.evaluate().setTitle('BCC · Live cricket').addMetaTag('viewport', 'width=device-width, initial-scale=1');
  } catch (_) { return HtmlService.createHtmlOutput('<h2>Score unavailable</h2><p>Please try again shortly.</p>'); }
}
function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    if (!e || !e.postData || e.postData.contents.length > BCC.maxBytes) fail_('Invalid or oversized request.', 'INVALID');
    const body = JSON.parse(e.postData.contents);
    if (!lock.tryLock(15000)) fail_('Another update is in progress. Retry shortly.', 'BUSY');
    const auth = authenticate_(body.key);
    const state = readState_();
    if (body.action === 'state') return json_({ ok: true, state: forRole_(state, auth.role), role: auth.role });
    if (body.action === 'save') {
      if (auth.role === 'player') fail_('Player keys cannot edit the club.', 'FORBIDDEN');
      if (body.expectedRevision !== state.revision) fail_('Another device has saved newer data. Export your local copy, then reload the server copy in Club settings.', 'CONFLICT');
      validateState_(body.state);
      if (auth.role === 'scorer') {
        // Scorer clients never receive private phone data; merge it from the authoritative roster.
        const safeOldPlayers = state.players.map(p => Object.assign({}, p, { phone: '' }));
        if (JSON.stringify(body.state.players) !== JSON.stringify(safeOldPlayers) || JSON.stringify(body.state.teams) !== JSON.stringify(state.teams)) fail_('Scorers cannot change players or teams.', 'FORBIDDEN');
        const oldByID = Object.fromEntries(state.matches.map(m => [m.id, m]));
        if (body.state.matches.length !== state.matches.length) fail_('Scorers cannot add or remove matches.', 'FORBIDDEN');
        body.state.matches.forEach(m => {
          const old = oldByID[m.id];
          if (!old) fail_('Scorers cannot create matches.', 'FORBIDDEN');
          ['id', 'shareToken', 'title', 'venue', 'pitchNumber', 'groundAddress', 'mapsURL', 'date', 'oversLimit', 'teamAID', 'teamBID', 'teamAPlayers', 'teamBPlayers', 'battingFirstTeamID', 'tossNote', 'teamACaptainID', 'teamBCaptainID'].forEach(k => {
            if (JSON.stringify(m[k]) !== JSON.stringify(old[k])) fail_('Scorers cannot change match setup.', 'FORBIDDEN');
          });
        });
        body.state.players = state.players;
      }
      body.state.revision = state.revision + 1;
      writeState_(body.state);
      return json_({ ok: true, revision: body.state.revision, role: auth.role });
    }
    if (auth.role !== 'owner') fail_('Only the owner can manage access keys.', 'FORBIDDEN');
    if (body.action === 'keys') return json_({ ok: true, keys: keyRows_().filter(k => !k.revoked).map(k => ({ id: k.id, label: k.label, role: k.role, createdAt: k.createdAt })) });
    if (body.action === 'createKey') {
      if (!['admin', 'scorer', 'player'].includes(body.role) || typeof body.label !== 'string' || !body.label.trim() || body.label.length > 80) fail_('Enter a label and valid role.', 'INVALID');
      if (keyRows_().filter(k => !k.revoked).length >= 50) fail_('Revoke unused keys before creating more.', 'LIMIT');
      const key = secret_();
      ensureSheet_('Keys').appendRow([Utilities.getUuid(), safeCell_(body.label.trim()), body.role, hash_(key), Date.now() / 1000, false]);
      return json_({ ok: true, key: key });
    }
    if (body.action === 'revokeKey') {
      const row = keyRows_().find(k => k.id === body.keyID);
      if (!row) fail_('Key not found.', 'NOT_FOUND');
      ensureSheet_('Keys').getRange(row.row, 6).setValue(true);
      return json_({ ok: true });
    }
    fail_('Unknown action.', 'INVALID');
  } catch (err) { return json_({ ok: false, error: err.bccCode ? err.message : 'Server error. Check the script setup and try again.', code: err.bccCode || 'SERVER' }); }
  finally { if (lock.hasLock()) lock.releaseLock(); }
}

// Public RPC: only an explicit allowlisted projection crosses the public boundary.
function getPublicMatch(matchID, token) {
  if (!validID_(matchID) || !validToken_(token)) throw new Error('Invalid score link.');
  const readLock = LockService.getScriptLock();
  if (!readLock.tryLock(10000)) throw new Error('Score updating. Try again shortly.');
  let state;
  try { state = readState_(); } finally { readLock.releaseLock(); }
  const match = state.matches.find(m => m.id === matchID && constantEqual_(m.shareToken, token));
  if (!match) throw new Error('This score link is unavailable. Ask the club for the current link.');
  const ids = new Set(match.teamAPlayers.concat(match.teamBPlayers));
  const season = season_(state);
  const analysis = season.matches[match.id] || { impacts: impacts_(match, season.ratings), changes: [] };
  const names = Object.fromEntries(state.players.map(p => [p.id, p.name]));
  analysis.impacts.forEach(i => { i.explanation = explanation_(i, match, names, season.ratings); });
  return {
    updatedAt: Date.now() / 1000,
    players: state.players.filter(p => ids.has(p.id)).map(p => ({ id: p.id, name: p.name, specialty: p.specialty })),
    teams: state.teams.filter(t => t.id === match.teamAID || t.id === match.teamBID).map(t => ({ id: t.id, name: t.name, shortName: t.shortName, color: t.color })),
    match: publicMatch_(match),
    analysis: analysis
  };
}
function publicMatch_(m) {
  const result = {};
  ['id', 'title', 'venue', 'pitchNumber', 'groundAddress', 'mapsURL', 'date', 'oversLimit', 'teamAID', 'teamBID', 'teamAPlayers', 'teamBPlayers', 'battingFirstTeamID', 'tossNote', 'status', 'teamACaptainID', 'teamBCaptainID'].forEach(k => { if (m[k] !== undefined) result[k] = m[k]; });
  result.innings = m.innings.map(i => ({
    battingTeamID: i.battingTeamID, bowlingTeamID: i.bowlingTeamID,
    strikerID: i.strikerID || null, nonStrikerID: i.nonStrikerID || null, bowlerID: i.bowlerID || null,
    keeperChanges: (i.keeperChanges || []).map(k => ({ playerID: k.playerID, afterBallCount: k.afterBallCount })),
    bowlerChanges: (i.bowlerChanges || []).map(c => ({ playerID: c.playerID, replacedID: c.replacedID, afterBallCount: c.afterBallCount })),
    retirements: (i.retirements || []).map(r => ({ id: r.id, playerID: r.playerID, hurt: r.hurt, returned: r.returned, afterBallCount: r.afterBallCount })),
    events: i.events.map(e => ({ id: e.id, strikerID: e.strikerID, nonStrikerID: e.nonStrikerID, bowlerID: e.bowlerID, delivery: publicDelivery_(e.delivery) }))
  }));
  return result;
}
function publicDelivery_(d) {
  const result = {};
  ['batRuns', 'extra', 'extraRuns', 'wicket', 'dismissedPlayerID', 'noBallByes', 'noBallLegByes'].forEach(k => { if (d[k] !== undefined) result[k] = d[k]; });
  if (d.fielding) result.fielding = { playerID: d.fielding.playerID, kind: d.fielding.kind, runsSaved: d.fielding.runsSaved, runsCost: d.fielding.runsCost };
  if (d.captainCredit) result.captainCredit = { fieldPlacement: d.captainCredit.fieldPlacement, bowlingChange: d.captainCredit.bowlingChange };
  return result;
}
function authenticate_(key) {
  if (typeof key !== 'string' || key.length < 20 || key.length > 200) fail_('Enter a valid access key.', 'UNAUTHORIZED');
  const digest = hash_(key), owner = PropertiesService.getScriptProperties().getProperty('OWNER_HASH');
  if (owner && constantEqual_(owner, digest)) return { role: 'owner' };
  const found = keyRows_().find(k => !k.revoked && constantEqual_(k.hash, digest));
  if (!found) fail_('Access key is invalid or has been revoked.', 'UNAUTHORIZED');
  return { role: found.role };
}
function forRole_(state, role) {
  if (role === 'owner' || role === 'admin') return state;
  return Object.assign({}, state, { players: state.players.map(p => Object.assign({}, p, { phone: '' })) });
}
function keyRows_() {
  const rows = ensureSheet_('Keys').getDataRange().getValues();
  return rows.slice(1).filter(r => r[0]).map((r, i) => ({ id: r[0], label: String(r[1]), role: r[2], hash: r[3], createdAt: Number(r[4]), revoked: r[5] === true || r[5] === 'true', row: i + 2 }));
}
function readState_() {
  const generation = PropertiesService.getScriptProperties().getProperty('STATE_GENERATION');
  if (!generation) throw new Error('Run setup_() first.');
  const rows = ensureSheet_('State').getDataRange().getValues().slice(1).filter(r => String(r[0]) === generation).sort((a, b) => a[1] - b[1]);
  if (!rows.length) throw new Error('Missing state generation.');
  return JSON.parse(rows.map(r => r[2]).join(''));
}
function writeState_(state) {
  const json = JSON.stringify(state);
  if (json.length > BCC.maxBytes) fail_('Club archive is full. Export and archive old matches before adding more.', 'LIMIT');
  const props = PropertiesService.getScriptProperties(), generation = Utilities.getUuid(), rows = [];
  for (let i = 0; i < json.length; i += BCC.chunk) rows.push([generation, i / BCC.chunk, json.slice(i, i + BCC.chunk)]);
  const sheet = ensureSheet_('State');
  // Write new chunks before switching the pointer: spectators never see a half-written match.
  const start = sheet.getLastRow() + 1;
  if (start + rows.length - 1 > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), start + rows.length - 1 - sheet.getMaxRows());
  sheet.getRange(start, 1, rows.length, 3).setValues(rows);
  SpreadsheetApp.flush();
  props.setProperty('STATE_GENERATION', generation);
  // Retain the previous committed generation too, so an in-flight reader stays consistent.
  const previous = props.getProperty('PREVIOUS_GENERATION');
  if (previous) {
    const oldRows = sheet.getDataRange().getValues();
    for (let i = oldRows.length - 1; i >= 1; i--) if (String(oldRows[i][0]) === previous) sheet.deleteRow(i + 1);
  }
  props.setProperty('PREVIOUS_GENERATION', props.getProperty('LAST_GENERATION') || generation);
  props.setProperty('LAST_GENERATION', generation);
}
function ensureSheet_(name, headers) {
  const id = PropertiesService.getScriptProperties().getProperty('SHEET_ID');
  if (!id) throw new Error('Run setup_() first.');
  const book = SpreadsheetApp.openById(id);
  let sheet = book.getSheetByName(name);
  if (!sheet) { sheet = book.insertSheet(name); sheet.appendRow(headers || (name === 'State' ? ['generation', 'chunk', 'json'] : ['id', 'label', 'role', 'hash', 'createdAt', 'revoked'])); sheet.setFrozenRows(1); }
  return sheet;
}
function hash_(value) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8).map(b => ('0' + ((b + 256) % 256).toString(16)).slice(-2)).join(''); }
function secret_() { return Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); }
function constantEqual_(a, b) { if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false; let diff = 0; for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i); return diff === 0; }
function validID_(v) { return typeof v === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(v); }
function validToken_(v) { return typeof v === 'string' && /^[A-Za-z0-9-]{40,100}$/.test(v); }
function safeCell_(v) { return /^[=+@-]/.test(v) ? "'" + v : v; }
function fail_(message, code) { const e = new Error(message); e.bccCode = code; throw e; }
function json_(v) { return ContentService.createTextOutput(JSON.stringify(v)).setMimeType(ContentService.MimeType.JSON); }

// The whole club, as the Apps Script backend and the legacy full saves send it.
function validateState_(s) {
  validCheck_(s && Array.isArray(s.players) && Array.isArray(s.teams) && Array.isArray(s.matches), 'Invalid club data.');
  validCheck_(s.players.length <= BCC.maxPlayers && s.teams.length <= BCC.maxTeams && s.matches.length <= BCC.maxMatches, 'Club limits exceeded.');
  for (const list of [s.players, s.teams, s.matches]) validCheck_(list.every(x => x && validID_(x.id)) && validUnique_(list.map(x => x.id)), 'Invalid or duplicate IDs.');
  const players = new Set(s.players.map(p => p.id)), teams = new Set(s.teams.map(t => t.id)), hasPlayer = id => players.has(id);
  s.players.forEach(validatePlayer_);
  s.teams.forEach(t => validateTeam_(t, hasPlayer));
  s.matches.forEach(m => validateMatch_(m, hasPlayer, id => teams.has(id)));
}
function validCheck_(condition, message) { if (!condition) fail_(message, 'INVALID'); }
function validText_(v, max) { return typeof v === 'string' && v.length <= max; }
function validInteger_(v, min, max) { return Number.isInteger(v) && v >= min && v <= max; }
function validUnique_(arr) { return new Set(arr).size === arr.length; }
// One record at a time, so a save checks only what changed. hasPlayer / hasTeam say whether an ID is in the club.
function validatePlayer_(p) {
  const text = validText_;
  validCheck_(p && validID_(p.id), 'Invalid or duplicate IDs.');
  validCheck_(text(p.name, 100) && p.name.trim() && text(p.phone, 50) && text(p.specialty, 50) && (p.regular === undefined || p.regular === null || typeof p.regular === 'boolean') && (p.invitee === undefined || p.invitee === null || typeof p.invitee === 'boolean'), 'Invalid player.');
}
function validateTeam_(t, hasPlayer) {
  const text = validText_;
  validCheck_(t && validID_(t.id), 'Invalid or duplicate IDs.');
  validCheck_(text(t.name, 100) && t.name.trim() && text(t.shortName, 5) && t.shortName.length >= 2 && /^[0-9A-Fa-f]{6}$/.test(t.color) && Array.isArray(t.playerIDs) && t.playerIDs.length <= BCC.maxPlayers && validUnique_(t.playerIDs) && t.playerIDs.every(id => hasPlayer(id)), 'Invalid team roster.');
}
function validateMatch_(m, hasPlayer, hasTeam) {
  const check = validCheck_, text = validText_, integer = validInteger_, unique = validUnique_;
  check(m && validID_(m.id), 'Invalid or duplicate IDs.');
  check(text(m.pitchNumber, 40) && text(m.groundAddress, 300) && text(m.mapsURL, 1000) && (!m.mapsURL || /^https:\/\/(www\.)?(google\.com|maps\.google\.com|maps\.app\.goo\.gl|goo\.gl|share\.google)(\/|$)/.test(m.mapsURL)), 'Invalid ground details.');
  check(text(m.title, 150) && m.title.trim() && text(m.venue, 200) && text(m.tossNote, 300) && Number.isFinite(m.date) && validToken_(m.shareToken) && integer(m.oversLimit, 1, 50), 'Invalid match details.');
  check(hasTeam(m.teamAID) && hasTeam(m.teamBID) && m.teamAID !== m.teamBID && [m.teamAID, m.teamBID].includes(m.battingFirstTeamID), 'Invalid match teams.');
  for (const roster of [m.teamAPlayers, m.teamBPlayers]) check(Array.isArray(roster) && roster.length >= 2 && roster.length <= 30 && unique(roster) && roster.every(id => hasPlayer(id)), 'Invalid playing squad.');
  check(!m.teamAPlayers.some(id => m.teamBPlayers.includes(id)), 'A player cannot play for both sides.');
  check(!m.teamACaptainID || m.teamAPlayers.includes(m.teamACaptainID), 'Invalid home captain.');
  check(!m.teamBCaptainID || m.teamBPlayers.includes(m.teamBCaptainID), 'Invalid away captain.');
  check(['scheduled', 'live', 'inningsBreak', 'completed'].includes(m.status) && Array.isArray(m.innings) && m.innings.length <= 2, 'Invalid match status.');
  check(m.status === 'scheduled' ? m.innings.length === 0 : m.status === 'completed' ? m.innings.length === 2 : m.innings.length >= 1, 'Status and innings disagree.');
  const roster = id => id === m.teamAID ? m.teamAPlayers : m.teamBPlayers;
  m.innings.forEach((inn, index) => {
    const expected = index === 0 ? m.battingFirstTeamID : (m.battingFirstTeamID === m.teamAID ? m.teamBID : m.teamAID);
    check(inn.battingTeamID === expected && inn.bowlingTeamID === (expected === m.teamAID ? m.teamBID : m.teamAID), 'Invalid innings teams.');
    check(Array.isArray(inn.events) && inn.events.length <= 1500 && Array.isArray(inn.retirements) && Array.isArray(inn.keeperChanges), 'Invalid innings events.');
    check(!inn.strikerID || roster(expected).includes(inn.strikerID), 'Invalid striker.');
    check(!inn.nonStrikerID || roster(expected).includes(inn.nonStrikerID), 'Invalid non-striker.');
    check(!inn.strikerID || inn.strikerID !== inn.nonStrikerID, 'Batters must differ.');
    check(!inn.bowlerID || roster(inn.bowlingTeamID).includes(inn.bowlerID), 'Invalid bowler.');
    let legal = 0, freeHit = false; const dismissed = new Set();
    inn.events.forEach(e => {
      const d = e.delivery;
      check(validID_(e.id) && roster(expected).includes(e.strikerID) && roster(expected).includes(e.nonStrikerID) && e.strikerID !== e.nonStrikerID && roster(inn.bowlingTeamID).includes(e.bowlerID) && !dismissed.has(e.strikerID) && !dismissed.has(e.nonStrikerID), 'Invalid delivery players.');
      check(d && integer(d.batRuns, 0, 6) && integer(d.extraRuns, 0, 10) && integer(d.noBallByes, 0, 6) && ['none', 'wide', 'noBall', 'bye', 'legBye'].includes(d.extra), 'Invalid runs.');
      check(d.extra === 'none' ? d.extraRuns === 0 : d.extraRuns >= 1, 'Invalid extra penalty.');
      check(['none', 'noBall'].includes(d.extra) || d.batRuns === 0, 'Invalid bat runs on extras.');
      check(d.extra === 'noBall' ? d.extraRuns === 1 && !(d.batRuns && d.noBallByes) : d.noBallByes === 0, 'Invalid no-ball runs.');
      check(Boolean(d.wicket) === Boolean(d.dismissedPlayerID), 'Invalid dismissal.');
      if (d.wicket) {
        check(['bowled', 'caught', 'lbw', 'runOut', 'stumped', 'hitWicket'].includes(d.wicket) && [e.strikerID, e.nonStrikerID].includes(d.dismissedPlayerID), 'Invalid wicket.');
        check(d.wicket === 'runOut' || d.dismissedPlayerID === e.strikerID, 'Invalid dismissed batter.');
        check(!(freeHit || d.extra === 'noBall') || d.wicket === 'runOut', 'Invalid free-hit dismissal.');
        check(d.extra !== 'wide' || ['runOut', 'stumped', 'hitWicket'].includes(d.wicket), 'Invalid wide dismissal.');
        check(d.wicket === 'runOut' || (d.batRuns === 0 && d.noBallByes === 0 && (d.extra === 'wide' ? d.extraRuns === 1 : d.extraRuns === 0)), 'Invalid runs on wicket.');
        dismissed.add(d.dismissedPlayerID);
      }
      if (d.fielding) {
        const f = d.fielding;
        check(roster(inn.bowlingTeamID).includes(f.playerID) && ['catchTaken', 'brilliantCatch', 'droppedCatch', 'runOut', 'stumping', 'stop', 'brilliantStop', 'misfield'].includes(f.kind) && integer(f.runsSaved, 0, 6) && integer(f.runsCost, 0, 6) && !(f.runsSaved && f.runsCost), 'Invalid fielding credit.');
        check(!['catchTaken', 'brilliantCatch'].includes(f.kind) || d.wicket === 'caught', 'Catch credit requires caught wicket.');
        check(f.kind !== 'runOut' || d.wicket === 'runOut', 'Run-out credit requires run-out wicket.');
        check(f.kind !== 'stumping' || d.wicket === 'stumped', 'Stumping credit requires stumped wicket.');
        check(f.kind !== 'droppedCatch' || !d.wicket, 'A dropped catch cannot be a wicket.');
        check(['droppedCatch', 'misfield'].includes(f.kind) ? f.runsSaved === 0 : f.runsCost === 0, 'Invalid fielding runs.');
      }
      if (d.captainCredit) check(typeof d.captainCredit.fieldPlacement === 'boolean' && typeof d.captainCredit.bowlingChange === 'boolean' && (!d.captainCredit.fieldPlacement || d.fielding), 'Invalid captaincy credit.');
      if (d.extra === 'noBall') freeHit = true; else if (!['wide', 'noBall'].includes(d.extra)) { legal++; freeHit = false; }
    });
    check(legal <= m.oversLimit * 6, 'Too many legal deliveries.');
    inn.retirements.forEach(r => check(validID_(r.id) && roster(expected).includes(r.playerID) && typeof r.hurt === 'boolean' && typeof r.returned === 'boolean' && integer(r.afterBallCount, 0, inn.events.length), 'Invalid retirement.'));
    check(!inn.tacticalBowlingStarts || Array.isArray(inn.tacticalBowlingStarts) && inn.tacticalBowlingStarts.every(n => integer(n, 0, inn.events.length)), 'Invalid bowling decision.');
    inn.keeperChanges.forEach(k => check(roster(inn.bowlingTeamID).includes(k.playerID) && integer(k.afterBallCount, 0, inn.events.length), 'Invalid keeper change.'));
    // A bowler changes mid-over only when injured, and that change is recorded.
    const changes = inn.bowlerChanges || [];
    check(Array.isArray(changes) && changes.length <= 40 && changes.every(c => c && roster(inn.bowlingTeamID).includes(c.playerID) && roster(inn.bowlingTeamID).includes(c.replacedID) && c.playerID !== c.replacedID && integer(c.afterBallCount, 1, inn.events.length)), 'Invalid bowler change.');
    let overLegal = 0;
    inn.events.forEach((e, k) => {
      if (k > 0 && overLegal % 6 !== 0 && e.bowlerID !== inn.events[k - 1].bowlerID) check(changes.some(c => c.afterBallCount === k && c.playerID === e.bowlerID), 'A bowler changed mid-over without an injury replacement.');
      if (!['wide', 'noBall'].includes(e.delivery.extra)) overLegal++;
    });
    // Bowling limit: a fifth of the overs each; the remainder (overs % 5) lets that many bowlers bowl one more.
    const oversBy = {}, seenOver = {}; let ol = 0;
    inn.events.forEach(e => { const k = Math.floor(ol / 6) + ':' + e.bowlerID; if (!seenOver[k]) { seenOver[k] = true; oversBy[e.bowlerID] = (oversBy[e.bowlerID] || 0) + 1; } if (!['wide', 'noBall'].includes(e.delivery.extra)) ol++; });
    // A small squad shares the overs evenly instead (see bowlingLimit in the web engine).
    // Under 5 overs it is one over each.
    const short = m.oversLimit < 5, fifth = short ? 1 : Math.floor(m.oversLimit / 5), rest = short ? 0 : m.oversLimit % 5;
    const bowlers = Math.max(2, roster(inn.bowlingTeamID).length - 1), standard = bowlers * fifth + Math.min(rest, bowlers) >= m.oversLimit + changes.length;
    const base = standard ? fifth : Math.max(fifth, Math.floor(m.oversLimit / bowlers)), extra = standard ? rest : Math.max(0, m.oversLimit + changes.length - bowlers * base), counts = Object.values(oversBy);
    check(counts.every(n => n <= base + 1) && counts.filter(n => n > base).length <= extra, 'A bowler is over the bowling limit.');
  });
}
