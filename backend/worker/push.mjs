// Live-score push notifications (Web Push: RFC 8030 delivery, RFC 8291 encryption, RFC 8292 VAPID).
// Everything runs on the Worker's Web Crypto; no third-party service beyond each browser's own push service.
import E from './engine.mjs';

const enc = new TextEncoder();
const b64u = bytes => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - String(s).length % 4) % 4)), c => c.charCodeAt(0));
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; parts.forEach(p => { out.set(p, o); o += p.length; }); return out; };
const hmac = async (key, data) => new Uint8Array(await crypto.subtle.sign('HMAC', await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), data));

// ---------- Keys ----------
// VAPID_JWK is a Worker secret: the server's P-256 signing key as a JWK (generated once, see scripts/vapid-keys.mjs).
export function vapidPublicKey(env) {
  const jwk = JSON.parse(env.VAPID_JWK);
  return b64u(concat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
}
async function vapidHeader(env, endpoint) {
  const jwk = JSON.parse(env.VAPID_JWK), key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUBJECT || 'https://bcc-scoring.bcc-scoring-club.workers.dev' })));
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc.encode(head + '.' + body));
  return 'vapid t=' + head + '.' + body + '.' + b64u(sig) + ', k=' + vapidPublicKey(env);
}

// ---------- Encryption (RFC 8291, aes128gcm) ----------
export async function encryptPayload(p256dh, auth, text, fixed = {}) {
  const uaPublic = unb64u(p256dh), authSecret = unb64u(auth);
  const pair = fixed.serverKeys || await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const peer = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: peer }, pair.privateKey, 256));
  const ikm = await hmac(await hmac(authSecret, ecdh), concat(enc.encode('WebPush: info\0'), uaPublic, asPublic, new Uint8Array([1])));
  const salt = fixed.salt || crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(enc.encode('Content-Encoding: aes128gcm\0'), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(enc.encode('Content-Encoding: nonce\0'), new Uint8Array([1])))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, concat(enc.encode(text), new Uint8Array([2]))));
  const header = concat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPublic.length]), asPublic);   // record size 4096
  return concat(header, cipher);
}

// ---------- Delivery ----------
// Returns 'ok', 'gone' (the browser dropped the subscription: delete it) or 'failed'.
export async function sendPush(env, sub, message) {
  const body = await encryptPayload(sub.p256dh, sub.auth, JSON.stringify(message));
  const headers = { 'Content-Type': 'application/octet-stream', 'Content-Encoding': 'aes128gcm', TTL: String(message.ttl || 900), Urgency: 'high', Authorization: await vapidHeader(env, sub.endpoint) };
  if (message.topic) headers.Topic = message.topic;
  try {
    const r = await fetch(sub.endpoint, { method: 'POST', headers, body });
    if (r.status === 404 || r.status === 410) return 'gone';
    return r.ok ? 'ok' : 'failed';
  } catch (e) { return 'failed'; }
}
// Push endpoints must belong to a browser push service (never an arbitrary URL the server would POST to).
const PUSH_HOSTS = ['.googleapis.com', '.push.apple.com', '.mozilla.com', '.mozaws.net', '.notify.windows.com'];
export function validSubscription(s, env) {
  if (!s || typeof s.endpoint !== 'string' || s.endpoint.length > 1000) return false;
  let url; try { url = new URL(s.endpoint); } catch (e) { return false; }
  const hostOK = PUSH_HOSTS.some(h => url.hostname.endsWith(h)) || (env.PUSH_ALLOW_ANY_ENDPOINT === '1');
  return hostOK && (url.protocol === 'https:' || env.PUSH_ALLOW_ANY_ENDPOINT === '1') && /^[A-Za-z0-9_-]{80,100}$/.test(s.keys?.p256dh || '') && /^[A-Za-z0-9_-]{16,30}$/.test(s.keys?.auth || '');
}
export const KINDS = ['overs', 'wickets', 'milestones', 'results'];
export function cleanPrefs(p) { return Object.fromEntries(KINDS.map(k => [k, !p || p[k] !== false])); }

// Sends each message to every subscription that wants its kind. Capped per save (Worker subrequest limit).
// Only browsers following this club get its messages.
export async function deliver(env, messages, clubID) {
  if (!messages.length || !env.VAPID_JWK) return { sent: 0 };
  const { results } = await env.DB.prepare('SELECT endpoint, p256dh, auth, prefs FROM push_subscriptions WHERE club_id = ? ORDER BY updated_at DESC LIMIT 200').bind(clubID).all();
  let sent = 0, budget = Number(env.PUSH_BUDGET || 40);
  const gone = [];
  for (const m of messages) for (const s of results) {
    if (budget <= 0) break;
    const prefs = cleanPrefs(JSON.parse(s.prefs || '{}'));
    if (!prefs[m.kind] || gone.includes(s.endpoint)) continue;
    budget--;
    const r = await sendPush(env, s, m);
    if (r === 'gone') gone.push(s.endpoint); else if (r === 'ok') sent++;
  }
  // A browser that dropped its subscription dropped it for every club.
  if (gone.length) await env.DB.batch(gone.map(e => env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(e)));
  return { sent, gone: gone.length };
}

// ---------- What to say ----------
const short = (state, id) => { const t = state.teams.find(x => x.id === id); return t ? t.shortName || t.name : 'Team'; };
const teamName = (state, id) => (state.teams.find(x => x.id === id) || {}).name || 'Team';
const nameOf = (state, id) => (state.players.find(p => p.id === id) || {}).name || 'Player';
const legal = e => !['wide', 'noBall'].includes(e.delivery.extra);
const upTo = (inn, k) => ({ ...inn, events: inn.events.slice(0, k + 1), retirements: (inn.retirements || []).filter(r => r.afterBallCount <= k + 1) });
function figures(inn, id) {
  const w = E.bowling(inn, id), perOver = {}; let n = 0, maidens = 0;
  inn.events.forEach(e => { const o = Math.floor(n / 6), x = perOver[o] = perOver[o] || { b: e.bowlerID, r: 0, c: 0 }; if (x.b !== e.bowlerID) x.b = null; x.r += e.delivery.batRuns + (legal(e) ? 0 : e.delivery.extraRuns); if (legal(e)) { x.c++; n++; } });
  Object.values(perOver).forEach(x => { if (x.b === id && x.c === 6 && !x.r) maidens++; });
  return w.overs.replace(/\.0$/, '') + '-' + maidens + '-' + w.runs + '-' + w.wickets;
}
const batLine = (state, inn, id) => { const b = E.batting(inn, id); return nameOf(state, id) + ' ' + b.runs + '*(' + b.balls + ')'; };
function scoreTitle(state, m, inn) { return short(state, inn.battingTeamID) + ' ' + E.runs(inn) + '/' + E.wickets(inn) + ' (' + E.overs(E.legalBalls(inn)) + ' ov)'; }
function chaseLine(m, inn) {
  if (m.innings.indexOf(inn) !== 1) return '';
  const need = E.runs(m.innings[0]) + 1 - E.runs(inn), left = m.oversLimit * 6 - E.legalBalls(inn);
  return need > 0 && left > 0 ? 'Need ' + need + ' off ' + left + ' ball' + (left === 1 ? '' : 's') : '';
}
function howOut(state, e) {
  const d = e.delivery, b = nameOf(state, e.bowlerID), f = d.fielding ? nameOf(state, d.fielding.playerID) : '';
  return { bowled: 'b ' + b, caught: (f ? 'c ' + f + ' ' : 'c ') + 'b ' + b, lbw: 'lbw b ' + b, stumped: 'st ' + f + ' b ' + b, hitWicket: 'hit wicket b ' + b, runOut: 'run out' + (f ? ' (' + f + ')' : '') }[d.wicket] || d.wicket;
}
const tagFor = (m, s) => 'bcc-' + m.id + (s ? '-' + s : '');
const topicFor = m => ('s' + String(m.id).replace(/[^A-Za-z0-9]/g, '')).slice(0, 32);

// Compares the club before and after a save and returns the notifications it calls for. A match that did not
// exist before (an import, or one created ready-made) is silent; so are corrections to balls already scored.
// opts.base is where a tap opens the app for this club (e.g. /app/?club=bcc); the match page is added to it.
export function liveMessages(before, after, awardsFor, opts = {}) {
  const out = [];
  for (const m of after.matches) {
    const prev = before.matches.find(x => x.id === m.id);
    if (!prev || !['live', 'inningsBreak', 'completed'].includes(m.status)) continue;
    const url = (opts.base || '/app/') + '#/m/' + m.id;
    if (prev.status === 'scheduled' && m.status === 'live' && m.innings.length) {
      const inn = m.innings[0];
      out.push({ kind: 'results', title: 'Match started: ' + m.title, body: teamName(after, inn.battingTeamID) + ' batting' + (m.tossNote ? ' · ' + m.tossNote : '') + '\n' + m.oversLimit + ' overs a side', tag: tagFor(m), url, ttl: 3600 });
    }
    m.innings.forEach((inn, n) => {
      const old = prev.innings[n], seen = new Set(old ? old.events.map(e => e.id) : []), from = old ? old.events.length : 0;
      const fresh = inn.events.slice(from).filter(e => !seen.has(e.id));
      if (!fresh.length || fresh.length > 12) return;   // nothing new, or a bulk upload: stay quiet
      const firstNew = inn.events.length - fresh.length;
      fresh.forEach((e, j) => {
        const k = firstNew + j, now = upTo(inn, k), before = upTo(inn, k - 1), d = e.delivery;
        if (d.wicket) {
          const gone = d.dismissedPlayerID, b = E.batting(now, gone), stay = [e.strikerID, e.nonStrikerID].find(x => x && x !== gone);
          out.push({ kind: 'wickets', title: 'WICKET · ' + scoreTitle(after, m, now), body: nameOf(after, gone) + ' ' + howOut(after, e) + ' · ' + b.runs + '(' + b.balls + ')' + (stay ? '\nAt the crease: ' + batLine(after, now, stay) : '') + '\n' + nameOf(after, e.bowlerID) + ' ' + figures(now, e.bowlerID) + (chaseLine(m, now) ? '\n' + chaseLine(m, now) : ''), tag: tagFor(m, 'w' + k), url, ttl: 3600, renotify: true });
        }
        const ran = E.batting(now, e.strikerID).runs, had = E.batting(before, e.strikerID).runs;
        [50, 100].forEach(x => { if (had < x && ran >= x) out.push({ kind: 'milestones', title: (x === 100 ? '💯 Hundred' : '🏏 Fifty') + ' for ' + nameOf(after, e.strikerID) + '!', body: batLine(after, now, e.strikerID).replace('*', d.dismissedPlayerID === e.strikerID ? '' : '*') + ' · ' + E.batting(now, e.strikerID).fours + '×4 ' + E.batting(now, e.strikerID).sixes + '×6\n' + scoreTitle(after, m, now), tag: tagFor(m, 'm' + k), url, ttl: 3600 }); });
        const wk = E.bowling(now, e.bowlerID).wickets, wkBefore = E.bowling(before, e.bowlerID).wickets;
        [3, 5].forEach(x => { if (wkBefore < x && wk >= x) out.push({ kind: 'milestones', title: '🎯 ' + x + ' wickets for ' + nameOf(after, e.bowlerID) + '!', body: nameOf(after, e.bowlerID) + ' ' + figures(now, e.bowlerID) + '\n' + scoreTitle(after, m, now), tag: tagFor(m, 'b' + k), url, ttl: 3600 }); });
      });
      // End of an over among the new balls: one score update with both batters and the bowler's figures.
      const lb = E.legalBalls(inn), lbBefore = E.legalBalls({ events: inn.events.slice(0, firstNew) });
      if (Math.floor(lb / 6) > Math.floor(lbBefore / 6) && lb % 6 === 0 && lb < m.oversLimit * 6 && m.status === 'live') {
        let c = 0, start = 0; inn.events.forEach((e, i) => { if (legal(e)) { c++; if (c === lb - 6) start = i + 1; } });
        const overEvents = inn.events.slice(lb === 6 ? 0 : start), overRuns = overEvents.reduce((s, e) => s + e.delivery.batRuns + e.delivery.extraRuns + (e.delivery.noBallByes || 0), 0), overWk = overEvents.filter(e => e.delivery.wicket).length;
        const bowler = inn.events[inn.events.length - 1].bowlerID, crease = [inn.strikerID, inn.nonStrikerID].filter(Boolean);
        out.push({ kind: 'overs', title: scoreTitle(after, m, inn), body: 'Over ' + lb / 6 + ': ' + overRuns + ' run' + (overRuns === 1 ? '' : 's') + (overWk ? ', ' + overWk + ' wkt' + (overWk > 1 ? 's' : '') : '') + ' · ' + nameOf(after, bowler) + ' ' + figures(inn, bowler) + (crease.length ? '\n' + crease.map(id => batLine(after, inn, id)).join(' · ') : '') + (chaseLine(m, inn) ? '\n' + chaseLine(m, inn) : ''), tag: tagFor(m), topic: topicFor(m), url, ttl: 900 });
      }
    });
    if (prev.status === 'live' && m.status === 'inningsBreak' && m.innings[0]) {
      const inn = m.innings[0];
      out.push({ kind: 'results', title: 'Innings break · ' + scoreTitle(after, m, inn), body: teamName(after, E.otherTeam(m, inn.battingTeamID)) + ' need ' + (E.runs(inn) + 1) + ' to win from ' + m.oversLimit + ' overs', tag: tagFor(m), url, ttl: 3600 });
    }
    if (prev.status !== 'completed' && m.status === 'completed' && m.innings.length) {
      const award = awardsFor ? awardsFor(m) : null;
      out.push({ kind: 'results', title: E.result(m, id => teamName(after, id)), body: m.innings.map(i => scoreTitle(after, m, i)).join(' · ') + (award ? '\n🏆 Player of the match: ' + nameOf(after, award.id) + ' (' + award.stats + ')' : ''), tag: tagFor(m, 'result'), url, ttl: 86400, renotify: true });
    }
  }
  return out;
}
