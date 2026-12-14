import page from './page.mjs';
import engine from './engine.mjs';
import * as webapp from './webapp.mjs';
import {verifyGoogleIDToken} from './google-auth.mjs';
import {vapidPublicKey, validSubscription, cleanPrefs, deliver, liveMessages, sendPush} from './push.mjs';
import {BCC, validateState_, validatePlayer_, validateTeam_, validateMatch_, publicMatch_, forRole_, constantEqual_, validID_, validToken_, fail_, impacts_, explanation_, winCurve_} from './shared.mjs';
import BCCSync from './delta.mjs';
import {KINDS, LISTS, scoring, packText, unpack, unpackText, base64, readClub, recordQueries, writeRecords} from './store.mjs';
import {statsFresh, ensureStats, computeStats, statRows} from './stats.mjs';

const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','Strict-Transport-Security':'max-age=31536000; includeSubDomains'};
const json = (body,status=200) => new Response(JSON.stringify(body),{status,headers});
const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');
const secret = () => crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');
const now_ = () => Math.floor(Date.now()/1000);

// ---------- Club data ----------
// One row per player, team and match: see store.mjs. readState returns the whole club as one object.
export async function readState(db,clubID){return (await readClub(db,clubID)).state;}

// ---------- Clubs ----------
// Who can open what: the app owner (OWNER_EMAIL) runs Crease and sees every club's name, owners and size, but opens a
// club's data only as one of its members. A club's owners (one person can own several clubs) manage it, its members
// and its keys; its admins, scorers and players use it. Nobody can open a club they are not a member of.
// Anyone signed in with Google can start a club and becomes its owner, up to CLUBS_PER_ACCOUNT_ clubs each; the app
// owner can also set up a club for someone else and decide who owns any club. MAX_CLUBS in all keeps one database
// within its size.
const CLUBS_PER_ACCOUNT_=3,MAX_CLUBS_DEFAULT_=500,MAX_MEMBERS_=500,MAX_KEYS_=50;
const EMAIL_PATTERN_=/^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const cleanEmail=v=>{const e=typeof v==='string'?v.trim().toLowerCase():'';if(!EMAIL_PATTERN_.test(e)||e.length>254)fail_('Enter a valid email.','INVALID');return e;};
const RESERVED_SLUGS_=['app','api','public','admin','www','crease','new','clubs','club','help','support'];
const SUSPENDED_='This club is suspended. Contact the app owner.';
const clubInfo=c=>({id:c.id,slug:c.slug,name:c.name,shortName:c.short_name,status:c.status});
const isPlatform=(env,email)=>Boolean(email)&&email===(env.OWNER_EMAIL||'').trim().toLowerCase();
function cleanClubName(name){
  const n=typeof name==='string'?name.trim().replace(/\s+/g,' '):'';
  if(n.length<2||n.length>60)fail_('Enter a club name of 2 to 60 characters.','INVALID');
  return n;
}
function cleanShortName(short,name){
  const given=typeof short==='string'&&short.trim()?short:name.split(/[^A-Za-z0-9]+/).filter(Boolean).map(w=>w[0]).join('').slice(0,5);
  const s=String(given||'').trim().toUpperCase();
  if(!/^[A-Z0-9]{1,5}$/.test(s))fail_('Short name: up to 5 letters or digits, like BCC.','INVALID');
  return s;
}
// The club's address in score links: from its name, made unique. It never changes, so shared links keep working.
async function uniqueSlug(db,name){
  let base=name.normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,32).replace(/-+$/,'')||'club';
  if(RESERVED_SLUGS_.includes(base))base+='-club';
  for(let n=1;n<50;n++){const slug=n===1?base:base+'-'+n;if(!await db.prepare('SELECT 1 AS x FROM clubs WHERE slug = ?').bind(slug).first())return slug;}
  return base+'-'+crypto.randomUUID().slice(0,8);
}
async function findClub(db,ref){
  if(typeof ref!=='string'||!ref||ref.length>64)return null;
  return db.prepare('SELECT * FROM clubs WHERE id = ? OR slug = ?').bind(ref,ref.toLowerCase()).first();
}
// How many owners a club has besides the given membership or key. A club must always keep one.
async function otherOwners(db,clubID,{memberID='',keyID=''}={}){
  const r=await db.prepare("SELECT (SELECT COUNT(*) FROM memberships WHERE club_id = ? AND role = 'owner' AND disabled = 0 AND id <> ?) + (SELECT COUNT(*) FROM access_keys WHERE club_id = ? AND role = 'owner' AND revoked = 0 AND id <> ?) AS n").bind(clubID,memberID,clubID,keyID).first();
  return r.n;
}
async function deleteClubData(env,clubID){
  await env.DB.batch(['club_records','club_stats','match_scorers','access_keys','memberships','push_subscriptions','device_visits'].map(t=>env.DB.prepare('DELETE FROM '+t+' WHERE club_id = ?').bind(clubID)).concat([env.DB.prepare('DELETE FROM clubs WHERE id = ?').bind(clubID)]));
}

// ---------- Sign-in ----------
// A Google sign-in stays valid while it is used: it expires only after SESSION_DAYS_ days without opening the app.
const SESSION_DAYS_=30;
// An access key opens one club with one role. A Google session belongs to a person; each request names the club.
async function authenticate(env,key){
  if(typeof key!=='string'||key.length<20||key.length>200)fail_('Enter a valid access key.','UNAUTHORIZED');
  const digest=await hash(key);
  const found=await env.DB.prepare('SELECT id, club_id AS clubID, role FROM access_keys WHERE hash = ? AND revoked = 0').bind(digest).first();
  if(found)return {kind:'key',role:found.role,clubID:found.clubID,keyID:found.id,source:'key:'+found.id};
  const now=now_(),account=await env.DB.prepare('SELECT a.id, a.email, s.expires_at AS expiresAt FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.hash = ? AND s.expires_at > ?').bind(digest,now).first();
  if(!account)fail_('Access key or sign-in session is invalid, expired, or revoked.','UNAUTHORIZED');
  // Rolling session: using the app pushes the expiry back to a full SESSION_DAYS_ (written at most once a day per device).
  if(account.expiresAt-now<(SESSION_DAYS_-1)*86400)await env.DB.prepare('UPDATE sessions SET expires_at = ? WHERE hash = ?').bind(now+SESSION_DAYS_*86400,digest).run();
  return {kind:'account',accountID:account.id,email:account.email,sessionHash:digest,platform:isPlatform(env,account.email)};
}
// The club a request is for and the caller's role in it. An invitation (a membership by email) is claimed by the
// first Google account that signs in with that email; after that only that account can use it.
async function clubAccess(env,auth,ref){
  if(auth.kind==='key'){
    const club=await env.DB.prepare('SELECT * FROM clubs WHERE id = ?').bind(auth.clubID).first();
    if(!club)fail_('This key’s club no longer exists.','UNAUTHORIZED');
    if(club.status!=='active')fail_(SUSPENDED_,'SUSPENDED');
    return {club,role:auth.role,source:auth.source};
  }
  if(!ref)fail_('Choose a club first.','NO_CLUB');
  // A club that doesn't exist and one you aren't in give the same answer, so nobody can probe which clubs exist.
  const club=await findClub(env.DB,ref),notMember='You can’t open this club. If you play for it, ask its owner to add '+auth.email+'.';
  const m=club&&await env.DB.prepare('SELECT id, role, account_id AS accountID FROM memberships WHERE club_id = ? AND disabled = 0 AND (account_id = ? OR (account_id IS NULL AND email = ?))').bind(club.id,auth.accountID,auth.email).first();
  if(!m)fail_(notMember,'NOT_MEMBER');
  if(club.status!=='active')fail_(SUSPENDED_,'SUSPENDED');
  if(!m.accountID)await env.DB.prepare('UPDATE memberships SET account_id = ? WHERE id = ? AND account_id IS NULL').bind(auth.accountID,m.id).run();
  return {club,role:m.role,source:'member:'+m.id,memberID:m.id};
}

// ---------- Device counts ----------
// The app checks in every 15 seconds while it is on screen; a device's last visit is written at most every
// VISIT_WRITE_SECONDS_, so "on now" means seen in the last ON_NOW_SECONDS_. Counting never delays or fails the request.
const ON_NOW_SECONDS_=600,VISIT_WRITE_SECONDS_=300,DEVICE_PATTERN_=/^[A-Za-z0-9_-]{16,64}$/;
function noteDevice(env,ctx,clubID,source,device){
  if(!source||typeof device!=='string'||!DEVICE_PATTERN_.test(device))return;
  const now=now_(),job=(async()=>{try{await env.DB.prepare('INSERT INTO device_visits (club_id,source,device,first_seen,last_seen) VALUES (?,?,?,?,?) ON CONFLICT(source,device) DO UPDATE SET last_seen = excluded.last_seen WHERE excluded.last_seen - device_visits.last_seen >= ?').bind(clubID,source,device,now,now,VISIT_WRITE_SECONDS_).run();}catch(e){}})();
  if(ctx&&ctx.waitUntil)ctx.waitUntil(job);else return job;
}
async function forgetDevices(env,source){try{await env.DB.prepare('DELETE FROM device_visits WHERE source = ?').bind(source).run();}catch(e){}}
// { by: { source: { devices, onNow, lastSeen } }, onNow, devices, since } for one club, or null if the table isn't there.
async function deviceUsage(env,clubID){
  try{
    const {results}=await env.DB.prepare('SELECT source, COUNT(*) AS devices, SUM(last_seen > ?) AS onNow, MAX(last_seen) AS lastSeen, MIN(first_seen) AS since FROM device_visits WHERE club_id = ? GROUP BY source').bind(now_()-ON_NOW_SECONDS_,clubID).all();
    const by=Object.fromEntries(results.map(r=>[r.source,{devices:r.devices,onNow:r.onNow||0,lastSeen:r.lastSeen}]));
    return {by,onNow:results.reduce((n,r)=>n+(r.onNow||0),0),devices:results.reduce((n,r)=>n+r.devices,0),since:results.length?Math.min(...results.map(r=>r.since)):null};
  }catch(e){return null;}
}
const usageOf=(usage,source)=>usage?(usage.by[source]||{devices:0,onNow:0,lastSeen:null}):{};

// What a scorer may not change in a match: everything but the play itself.
const SETUP_FIELDS_=['id','shareToken','title','venue','pitchNumber','groundAddress','mapsURL','date','oversLimit','teamAID','teamBID','teamAPlayers','teamBPlayers','battingFirstTeamID','tossNote','teamACaptainID','teamBCaptainID'];
function checkScorer(state,old){
  const safe=old.players.map(p=>({...p,phone:''}));
  if(JSON.stringify(state.players)!==JSON.stringify(safe)||JSON.stringify(state.teams)!==JSON.stringify(old.teams))fail_('Scorers cannot change players or teams.','FORBIDDEN');
  if(state.matches.length!==old.matches.length)fail_('Scorers cannot create or remove matches.','FORBIDDEN');
  for(const m of state.matches){const previous=old.matches.find(p=>p.id===m.id);if(!previous||SETUP_FIELDS_.some(f=>JSON.stringify(m[f])!==JSON.stringify(previous[f])))fail_('Scorers cannot change match setup.','FORBIDDEN');}
  state.players=old.players;
}

// ---------- Saving ----------
// A device sends only the records it changed: { k: 'p' | 't' | 'm', id, base, pos } with data (the whole record),
// d (a match as a delta on the copy the device has, see web/sync.js) or del: 1. base is the record's revision that
// device last had (0 for a new one). If the record changed since, nothing is saved and the device is told which
// records to fetch again (CONFLICT).
//
// One device scores a match at a time. The first device to change a match's balls holds the match until it ends
// (match_scorers); while it does, no other device can change that match (SCORING_ELSEWHERE) unless someone with
// scoring rights chooses to take over (takeScoring).
const MAX_CHANGES_=2000,MAX_RECORD_CHARS_=1500000;
const deviceOf=(body,access)=>typeof body.device==='string'&&DEVICE_PATTERN_.test(body.device)?body.device:'unknown:'+access.source;
const refsOf=m=>JSON.stringify([m.teamAID,m.teamBID,m.teamAPlayers,m.teamBPlayers]);
const scoringView=(rows,access,device)=>Object.fromEntries(rows.map(l=>[l.match_id,{here:l.device===device,you:l.source===access.source,since:l.since,seen:l.seen}]));
const LOCKS_SQL_='SELECT match_id, device, source, since, seen FROM match_scorers WHERE club_id = ?';
function cleanChanges(list){
  if(!Array.isArray(list)||list.length>MAX_CHANGES_)fail_('Invalid changes.','INVALID');
  const seen=new Set();
  return list.map(c=>{
    const kind=c&&typeof c==='object'?KINDS.indexOf(c.k):-1;
    if(kind<0||!validID_(c.id)||!Number.isInteger(c.base)||c.base<0||!Number.isInteger(c.pos)||Math.abs(c.pos)>1e9)fail_('Invalid change.','INVALID');
    const key=kind+':'+c.id;
    if(seen.has(key)||!(c.del||(c.data&&typeof c.data==='object')||(kind===2&&c.d&&typeof c.d==='object')))fail_('Invalid change.','INVALID');
    seen.add(key);
    return {kind,id:c.id,key,base:c.base,pos:c.pos,del:Boolean(c.del),data:c.del?null:c.data||null,d:c.del?null:c.d||null};
  });
}
function cleanRefs(list){
  if(list===undefined||list===null)return [];
  if(!Array.isArray(list)||list.length>200)fail_('Invalid request.','INVALID');
  return list.map(r=>{const kind=r&&typeof r==='object'?KINDS.indexOf(r.k):-1;if(kind<0||!validID_(r.id))fail_('Invalid request.','INVALID');return {kind,id:r.id};});
}
// Applies changes for one club. Returns { ok: true, revision, previous } or { ok: false, code, … } for a conflict
// or a match scored elsewhere. known: for a whole-club save, the player and team IDs it was validated against.
async function saveChanges(env,ctx,access,changes,{device,known=null}={}){
  const db=env.DB,clubID=access.club.id,role=access.role;
  if(role==='player')fail_('Player keys cannot edit the club.','FORBIDDEN');
  if(!known&&changes.some(c=>c.kind<2&&c.del))fail_('Players and teams are not deleted. Edit them instead.','FORBIDDEN');
  // A lost compare-and-swap (another save landed in between) reads again and retries.
  for(let attempt=0;attempt<4;attempt++){
    const now=now_(),results=await db.batch([db.prepare('SELECT revision FROM clubs WHERE id = ?').bind(clubID),db.prepare(LOCKS_SQL_).bind(clubID),...recordQueries(db,clubID,changes)]);
    if(!results[0].results.length)fail_('Club not found.','NOT_FOUND');
    const revision=results[0].results[0].revision,locks=new Map(results[1].results.map(l=>[l.match_id,l])),stored=new Map();
    for(const r of results.slice(2))for(const row of r.results)stored.set(row.kind+':'+row.id,row);
    const hold=(matchID,since)=>(guard,values)=>db.prepare('INSERT INTO match_scorers (club_id, match_id, device, source, since, seen) SELECT ?, ?, ?, ?, ?, ? WHERE '+guard+' ON CONFLICT (club_id, match_id) DO UPDATE SET device = excluded.device, source = excluded.source, since = excluded.since, seen = excluded.seen').bind(clubID,matchID,device,access.source,since,now,...values);
    const release=matchID=>(guard,values)=>db.prepare('DELETE FROM match_scorers WHERE club_id = ? AND match_id = ? AND '+guard).bind(clubID,matchID,...values);
    const rows=[],extra=[],conflicts=[],elsewhere=[],notes=[],needed=[new Set(),new Set()],creating=[0,0,0];
    let derived=false,resultsChanged=false;
    for(const c of changes){
      const old=stored.get(c.key),had=Boolean(old&&!old.deleted),lock=c.kind===2?locks.get(c.id):null;
      if(lock&&lock.device!==device){elsewhere.push(c.id);continue;}
      // A deleted record can be brought back from any copy (base 0); otherwise the copy must be current.
      if(!(old?old.revision===c.base:c.base===0)&&!(old&&old.deleted&&c.base===0)){conflicts.push({k:KINDS[c.kind],id:c.id});continue;}
      if(role==='scorer'&&(c.kind!==2||!had||c.del))fail_(c.kind!==2?'Scorers cannot change players or teams.':'Scorers cannot create or remove matches.','FORBIDDEN');
      if(!had&&c.del)continue;
      const before=had?await unpack(old.data):null;
      let value=null,text='';
      if(!c.del){
        value=c.d?BCCSync.apply(before,c.d):c.data;
        if(!value){conflicts.push({k:KINDS[c.kind],id:c.id});continue;}
        if(value.id!==c.id)fail_('Invalid change.','INVALID');
        if(role==='scorer'&&SETUP_FIELDS_.some(f=>JSON.stringify(value[f])!==JSON.stringify(before[f])))fail_('Scorers cannot change match setup.','FORBIDDEN');
        // Who a team or match names is checked only when that changes: a new ball doesn't need the player list.
        const look=kind=>known?id=>known[kind].has(id):id=>{needed[kind].add(id);return true;},trusted=()=>true;
        if(c.kind===0)validatePlayer_(value);
        else if(c.kind===1)validateTeam_(value,before&&JSON.stringify(before.playerIDs)===JSON.stringify(value.playerIDs)?trusted:look(0));
        else{const same=before&&refsOf(before)===refsOf(value);validateMatch_(value,same?trusted:look(0),same?trusted:look(1));}
        text=JSON.stringify(value);
        if(text.length>MAX_RECORD_CHARS_)fail_(c.kind===2?'This match is too large to save.':'This record is too large to save.','LIMIT');
        if(!had)creating[c.kind]++;
      }
      if(c.kind===2){
        const playing=scoring(value),moved=JSON.stringify(before?before.innings:[])!==JSON.stringify(value?value.innings:[]);
        // Scoring a ball (or taking one back) holds the match for this device until it ends.
        if(!playing){if(lock)extra.push(release(c.id));}
        else if(lock||moved)extra.push(hold(c.id,lock?lock.since:now));
        if(value&&before&&(moved||value.status!==before.status))notes.push({before,after:value});
      }
      // Stats come from finished matches; a public page also shows player and team names.
      const finished=c.kind===2&&((before&&before.status==='completed')||(value&&value.status==='completed'));
      if(finished)resultsChanged=true;
      if(c.kind!==2||c.del||finished)derived=true;
      rows.push({kind:c.kind,id:c.id,position:c.pos,deleted:c.del,summary:c.kind===2&&value?JSON.stringify(engine.summary(value)):'',data:c.del?'':await packText(text,!(c.kind===2&&scoring(value)))});
    }
    if(elsewhere.length)return {ok:false,code:'SCORING_ELSEWHERE',error:'This match is being scored on another device. Take over from the match to score it here.',matches:elsewhere,scoring:scoringView(results[1].results,access,device)};
    if(conflicts.length)return {ok:false,code:'CONFLICT',error:'Another device changed this first. The latest copy has been loaded.',conflicts};
    for(const kind of [0,1]){
      if(!needed[kind].size)continue;
      const mine=new Map(changes.filter(c=>c.kind===kind).map(c=>[c.id,!c.del])),ids=[...needed[kind]].filter(id=>!mine.has(id)),found=new Set();
      if([...needed[kind]].some(id=>mine.get(id)===false))fail_('That names a player or team that was removed.','INVALID');
      if(ids.length)for(const r of await db.batch(recordQueries(db,clubID,ids.map(id=>({kind,id})),'id, deleted')))for(const row of r.results)if(!row.deleted)found.add(row.id);
      if(ids.some(id=>!found.has(id)))fail_(kind?'A match names a team that is not in the club.':'A team or match names a player who is not in the club.','INVALID');
    }
    if(creating.some(n=>n)){
      const {results:counts}=await db.prepare('SELECT kind, COUNT(*) AS n FROM club_records WHERE club_id = ? AND deleted = 0 GROUP BY kind').bind(clubID).all();
      [BCC.maxPlayers,BCC.maxTeams,BCC.maxMatches].forEach((max,kind)=>{if(creating[kind]&&((counts.find(r=>r.kind===kind)||{n:0}).n+creating[kind]>max))fail_('Club limits exceeded.','LIMIT');});
    }
    if(!rows.length)return {ok:true,revision,previous:revision};
    const next=await writeRecords(db,clubID,revision,rows,{derived,results:resultsChanged,extra});
    if(next===null)continue;
    // A changed result is worked into the stats straight away, once. Live-score notifications go out after the save
    // is committed and never delay or fail it.
    const stats=resultsChanged?computeStats(db,clubID).catch(()=>null):null;
    if(notes.length){const job=notify(env,access.club,notes,stats).catch(()=>{});if(ctx&&ctx.waitUntil)ctx.waitUntil(job);else await job;}
    return {ok:true,revision:next,previous:revision,stats};
  }
  fail_('The club is busy saving. Try again in a moment.','CONFLICT');
}
async function notify(env,club,notes,stats){
  const db=env.DB;
  if(!await db.prepare('SELECT 1 AS x FROM push_subscriptions WHERE club_id = ? LIMIT 1').bind(club.id).first())return;
  // Names come from the club's players and teams; a finished match's player of the match from its saved stats.
  const people={players:[],teams:[]},mom={},finished=notes.filter(n=>n.after.status==='completed'&&n.before.status!=='completed').map(n=>'m:'+n.after.id);
  const {results}=await db.prepare('SELECT kind, data FROM club_records WHERE club_id = ? AND kind IN (0, 1) AND deleted = 0 ORDER BY kind, position').bind(club.id).all();
  for(const r of results)people[LISTS[r.kind]].push(await unpack(r.data));
  if(finished.length){await stats;for(const r of await statRows(db,club.id,finished))mom[r.key.slice(2)]=(await unpack(r.data)).awards.find(a=>a.key==='mom')||null;}
  const awardsFor=m=>mom[m.id]||null;
  const messages=liveMessages({...people,matches:notes.map(n=>n.before)},{...people,matches:notes.map(n=>n.after)},awardsFor,{base:appLink(club)});
  if(messages.length)await deliver(env,messages,club.id);
}
// The 15-second check, and saving. Sends what changed since the device's revision (since), apart from its own
// changes: players and teams whole; a match as its summary, unless the device holds it (have: { matchID: shape }:
// only the balls it lacks) or asks for it (want: whole). stats: { key: hash } for the stats rows the device shows
// (see stats.mjs); a row comes back only when its hash differs. When nothing changed, the answer comes from the
// club row already read to check access.
async function syncClub(body,env,ctx,access,auth){
  const db=env.DB,club=access.club,clubID=club.id,device=deviceOf(body,access),role=access.role;
  const out={ok:true,role,club:clubInfo(club),accountEmail:auth.email||null,revision:club.revision};
  let upto=club.revision,saved=null,fresh=statsFresh(club),clubHash=club.stats_hash;
  if(Array.isArray(body.changes)&&body.changes.length){
    saved=await saveChanges(env,ctx,access,cleanChanges(body.changes),{device});
    if(!saved.ok)return saved;
    out.revision=out.saved=saved.revision;upto=saved.previous;
    if(saved.stats){const h=await saved.stats;fresh=Boolean(h);if(h)clubHash=h;}
  }
  const want=cleanRefs(body.want),since=Number.isInteger(body.since)&&body.since>=0&&body.since<=upto?body.since:-1,ask=cleanStatKeys(body.stats);
  const have=Object.fromEntries(Object.entries(body.have&&typeof body.have==='object'?body.have:{}).filter(([id,shape])=>validID_(id)&&typeof shape==='string').slice(0,50));
  const quiet=!ask||(fresh&&Object.entries(ask).every(([k,h])=>k===''&&h===clubHash));
  if(since===upto&&!want.length&&quiet){if(saved)out.scoring=scoringView((await db.prepare(LOCKS_SQL_).bind(clubID).all()).results,access,device);return out;}
  if(ask&&!fresh)clubHash=await computeStats(db,clubID);
  const ids=Object.keys(have),full=since<0;
  // Balls are read only for the matches that go whole or as new balls.
  const results=await db.batch([
    db.prepare('SELECT kind, id, position, revision, deleted, summary, CASE WHEN kind < 2'+(ids.length?' OR id IN ('+ids.map(()=>'?').join(',')+')':'')+' THEN data END AS data FROM club_records WHERE club_id = ? AND '+(full?'deleted = 0 ORDER BY kind, position, id':'revision > ? AND revision <= ?')).bind(...ids,clubID,...(full?[]:[since,upto])),
    db.prepare(LOCKS_SQL_).bind(clubID),...recordQueries(db,clubID,want)]);
  const rows=new Map(),blank=!['owner','admin'].includes(role),records=[],wanted=new Set(want.map(r=>r.kind+':'+r.id));
  for(const r of [results[0],...results.slice(2)])for(const row of r.results)rows.set(row.kind+':'+row.id,row);
  for(const [key,r] of rows){
    const x={k:KINDS[r.kind],id:r.id,rev:r.revision,pos:r.position};
    if(r.deleted)x.del=1;
    else if(r.kind===2&&!wanted.has(key))Object.assign(x,have[r.id]&&r.data!==null?{d:BCCSync.delta(await unpack(r.data),have[r.id])}:{s:r.summary});
    else if(r.kind===0&&blank)x.j=JSON.stringify({...await unpack(r.data),phone:''});
    else Object.assign(x,await wire(r.data,body.plain));
    records.push(x);
  }
  if(ask){
    const keys=Object.keys(ask).filter(k=>k!==''||ask[k]!==clubHash),found=new Map((await statRows(db,clubID,keys,'key, hash, data')).map(r=>[r.key,r]));
    out.stats={};
    for(const k of keys){const r=found.get(k);out.stats[k]=!r?{h:''}:r.hash===ask[k]?{h:r.hash}:{h:r.hash,...await wire(r.data,body.plain)};}
  }
  return {...out,full,records,scoring:scoringView(results[1].results,access,device)};
}
// A stored record or stats row as sent: JSON text, or gzip in base64 for the browser to unpack (text for a browser
// that can't, plain).
const wire=async(data,plain)=>typeof data==='string'?{j:data}:plain?{j:await unpackText(data)}:{z:base64(data)};
function cleanStatKeys(list){
  if(list===undefined||list===null)return null;
  if(typeof list!=='object'||Array.isArray(list)||Object.keys(list).length>50)fail_('Invalid request.','INVALID');
  for(const [k,h] of Object.entries(list))if((k!==''&&!(/^[mp]:/.test(k)&&validID_(k.slice(2))))||typeof h!=='string'||h.length>40)fail_('Invalid request.','INVALID');
  return list;
}
// Saves from app versions before per-record sync, which send the whole club. Turned into record changes.
async function legacySave(body,env,ctx,access){
  if(access.role==='player')fail_('Player keys cannot edit the club.','FORBIDDEN');
  const {state:old,meta}=await readClub(env.DB,access.club.id),s=body.state;
  if(!Number.isInteger(body.expectedRevision)||body.expectedRevision!==old.revision)fail_('Another device saved first. Reload the server copy.','CONFLICT');
  validateState_(s);if(access.role==='scorer')checkScorer(s,old);
  const changes=[];
  LISTS.forEach((list,kind)=>{
    const before=new Map(old[list].map(x=>[x.id,x])),ids=new Set(s[list].map(x=>x.id)),positions=old[list].map(x=>meta.get(kind+':'+x.id).position);
    let low=positions.length?Math.min(...positions):0,high=positions.length?Math.max(...positions):-1;
    s[list].forEach((x,i)=>{
      const m=meta.get(kind+':'+x.id);
      if(m&&JSON.stringify(before.get(x.id))===JSON.stringify(x))return;
      changes.push({kind,id:x.id,key:kind+':'+x.id,base:m?m.revision:0,pos:m?m.position:i===0&&s[list].length>1?--low:++high,del:false,data:x,d:null});
    });
    old[list].forEach(x=>{if(!ids.has(x.id)){const m=meta.get(kind+':'+x.id);changes.push({kind,id:x.id,key:kind+':'+x.id,base:m.revision,pos:m.position,del:true,data:null,d:null});}});
  });
  const saved=await saveChanges(env,ctx,access,changes,{device:deviceOf(body,access),known:[new Set(s.players.map(p=>p.id)),new Set(s.teams.map(t=>t.id))]});
  if(saved.stats)await saved.stats;
  if(!saved.ok)fail_(saved.code==='CONFLICT'?'Another device saved first. Reload the server copy.':saved.error,saved.code);
  return {ok:true,revision:saved.revision,role:access.role};
}
// Moves a match's scoring to this device. The device that had it can no longer change the match; it is told so on
// its next check, and balls it had not sent are not saved.
async function takeScoring(body,env,access){
  if(access.role==='player')fail_('Player keys cannot score.','FORBIDDEN');
  if(!validID_(body.match))fail_('Match not found.','NOT_FOUND');
  const db=env.DB,clubID=access.club.id,device=deviceOf(body,access),now=now_();
  const rec=await db.prepare('SELECT deleted FROM club_records WHERE club_id = ? AND kind = 2 AND id = ?').bind(clubID,body.match).first();
  if(!rec||rec.deleted)fail_('Match not found.','NOT_FOUND');
  // The revision goes up so every device's next check hears who is scoring now.
  await db.batch([
    db.prepare('INSERT INTO match_scorers (club_id, match_id, device, source, since, seen) VALUES (?,?,?,?,?,?) ON CONFLICT (club_id, match_id) DO UPDATE SET device = excluded.device, source = excluded.source, since = excluded.since, seen = excluded.seen').bind(clubID,body.match,device,access.source,now,now),
    db.prepare('UPDATE clubs SET revision = revision + 1 WHERE id = ?').bind(clubID)]);
  return {ok:true,scoring:scoringView((await db.prepare(LOCKS_SQL_).bind(clubID).all()).results,access,device)};
}

// ---------- API ----------
export async function handleAPI(body,env,ctx){
  if(body.action==='googleSignIn')return googleSignIn(body,env);
  const auth=await authenticate(env,body.key),db=env.DB;
  // Actions for the person (or key), not one club.
  if(body.action==='signOut'){
    if(auth.sessionHash)await db.prepare('DELETE FROM sessions WHERE hash = ?').bind(auth.sessionHash).run();
    return {ok:true};
  }
  if(body.action==='pushKey')return {ok:true,publicKey:env.VAPID_JWK?vapidPublicKey(env):null};
  if(body.action==='clubs')return listClubs(env,auth);
  if(body.action==='createClub')return createClub(body,env,auth);
  if(body.action==='deleteAccount')return deleteAccount(env,auth);
  if(['allClubs','setClubStatus','setClubOwner'].includes(body.action)||(body.action==='deleteClub'&&auth.platform))return platformAction(body,env,auth);
  // Everything else is for one club.
  const access=await clubAccess(env,auth,body.club),{club,role}=access,clubID=club.id;
  if(['state','save','sync'].includes(body.action))await noteDevice(env,ctx,clubID,access.source,body.device);
  if(body.action==='sync')return syncClub(body,env,ctx,access,auth);
  if(body.action==='state')return {ok:true,state:forRole_(await readState(db,clubID),role),role,club:clubInfo(club),accountEmail:auth.email||null};
  if(body.action==='save')return legacySave(body,env,ctx,access);
  if(body.action==='takeScoring')return takeScoring(body,env,access);
  if(body.action==='pushSubscribe'){
    if(!env.VAPID_JWK)fail_('Notifications are not set up on this server yet.','UNAVAILABLE');
    if(!validSubscription(body.subscription,env))fail_('This browser gave an invalid notification subscription.','INVALID');
    const s=body.subscription,prefs=JSON.stringify(cleanPrefs(body.prefs));
    await db.prepare('INSERT INTO push_subscriptions (club_id,endpoint,p256dh,auth,prefs,member,updated_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(club_id,endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, prefs=excluded.prefs, member=excluded.member, updated_at=excluded.updated_at').bind(clubID,s.endpoint,s.keys.p256dh,s.keys.auth,prefs,access.memberID||role,now_()).run();
    if(body.test){const r=await sendPush(env,{endpoint:s.endpoint,p256dh:s.keys.p256dh,auth:s.keys.auth},{kind:'results',title:club.name+' notifications are on 🏏',body:'You will get live scores, wickets and results here.',tag:'crease-test',url:appLink(club),ttl:600});return {ok:true,test:r};}
    return {ok:true};
  }
  if(body.action==='pushUnsubscribe'){
    if(typeof body.endpoint!=='string'||body.endpoint.length>1000)fail_('Invalid subscription.','INVALID');
    await db.prepare('DELETE FROM push_subscriptions WHERE club_id = ? AND endpoint = ?').bind(clubID,body.endpoint).run();
    return {ok:true};
  }
  if(role!=='owner')fail_('Only the club owner can manage the club.','FORBIDDEN');
  if(body.action==='updateClub'){
    const name=cleanClubName(body.name),shortName=cleanShortName(body.shortName,name);
    await db.prepare('UPDATE clubs SET name = ?, short_name = ? WHERE id = ?').bind(name,shortName,clubID).run();
    return {ok:true,club:{...clubInfo(club),name,shortName}};
  }
  if(body.action==='deleteClub'){
    if(body.confirm!==club.slug)fail_('Confirm with the club’s address to delete it.','INVALID');
    await deleteClubData(env,clubID);return {ok:true};
  }
  if(body.action==='members'){
    const {results}=await db.prepare('SELECT id, email, role, disabled, account_id IS NOT NULL AS registered FROM memberships WHERE club_id = ? ORDER BY created_at').bind(clubID).all(),usage=await deviceUsage(env,clubID);
    return {ok:true,members:results.map(m=>({...m,disabled:Boolean(m.disabled),registered:Boolean(m.registered),you:m.id===access.memberID,...usageOf(usage,'member:'+m.id)}))};
  }
  if(body.action==='saveMember'){
    const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
    if(!EMAIL_PATTERN_.test(email)||email.length>254||!['owner','admin','scorer','player'].includes(body.role))fail_('Enter a valid email and member role.','INVALID');
    const existing=await db.prepare('SELECT id, role FROM memberships WHERE club_id = ? AND email = ?').bind(clubID,email).first();
    if(existing){
      if(existing.role==='owner'&&(body.role!=='owner'||body.disabled)&&!await otherOwners(db,clubID,{memberID:existing.id}))fail_('A club needs an owner. Make someone else an owner first.','FORBIDDEN');
      await db.prepare('UPDATE memberships SET role = ?, disabled = ? WHERE id = ?').bind(body.role,body.disabled?1:0,existing.id).run();
    }else{
      const count=await db.prepare('SELECT COUNT(*) AS n FROM memberships WHERE club_id = ?').bind(clubID).first();if(count.n>=MAX_MEMBERS_)fail_('Remove unused members before adding more.','LIMIT');
      await db.prepare('INSERT INTO memberships (id,club_id,email,role,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),clubID,email,body.role,now_()).run();
    }
    return {ok:true};
  }
  if(body.action==='removeMember'){
    const member=await db.prepare('SELECT id, role FROM memberships WHERE id = ? AND club_id = ?').bind(body.memberID||'',clubID).first();
    if(!member)fail_('Member not found.','NOT_FOUND');
    if(member.role==='owner'&&!await otherOwners(db,clubID,{memberID:member.id}))fail_('A club needs an owner. Make someone else an owner first.','FORBIDDEN');
    await db.prepare('DELETE FROM memberships WHERE id = ?').bind(member.id).run();
    await forgetDevices(env,'member:'+member.id);return {ok:true};
  }
  if(body.action==='keys'){
    const {results}=await db.prepare('SELECT id, label, role, created_at AS createdAt FROM access_keys WHERE club_id = ? AND revoked = 0 ORDER BY created_at').bind(clubID).all(),usage=await deviceUsage(env,clubID);
    const devices=usage&&{onNow:usage.onNow,devices:usage.devices,since:usage.since};
    return {ok:true,keys:results.map(k=>({...k,you:k.id===auth.keyID,...usageOf(usage,'key:'+k.id)})),devices};
  }
  if(body.action==='createKey'){
    if(!['admin','scorer','player'].includes(body.role)||typeof body.label!=='string'||!body.label.trim()||body.label.length>80)fail_('Enter a label and valid role.','INVALID');
    const count=await db.prepare('SELECT COUNT(*) AS n FROM access_keys WHERE club_id = ? AND revoked = 0').bind(clubID).first();if(count.n>=MAX_KEYS_)fail_('Revoke unused keys before creating more.','LIMIT');
    const key=secret();await db.prepare('INSERT INTO access_keys (id,club_id,label,role,hash,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),clubID,body.label.trim(),body.role,await hash(key),now_()).run();return {ok:true,key};
  }
  if(body.action==='revokeKey'){
    const k=await db.prepare('SELECT id, role FROM access_keys WHERE id = ? AND club_id = ? AND revoked = 0').bind(body.keyID||'',clubID).first();
    if(!k)fail_('Key not found.','NOT_FOUND');
    if(k.id===auth.keyID)fail_('You are signed in with this key. Revoke it from another sign-in.','FORBIDDEN');
    if(k.role==='owner'&&!await otherOwners(db,clubID,{keyID:k.id}))fail_('A club needs an owner. Make someone else an owner first.','FORBIDDEN');
    await db.prepare('UPDATE access_keys SET revoked = 1 WHERE id = ?').bind(k.id).run();
    await forgetDevices(env,'key:'+k.id);return {ok:true};
  }
  fail_('Unknown action.','INVALID');
}
// Where the app opens a club: notification taps and links land in the right club.
const appLink=club=>'/app/?club='+encodeURIComponent(club.slug);

// The clubs this sign-in can open. A key opens only its own club.
async function listClubs(env,auth){
  const db=env.DB,limit=Number(env.CLUBS_PER_ACCOUNT||CLUBS_PER_ACCOUNT_);
  if(auth.kind==='key'){
    const c=await db.prepare('SELECT * FROM clubs WHERE id = ?').bind(auth.clubID).first();
    return {ok:true,clubs:c?[{...clubInfo(c),role:auth.role}]:[],accountEmail:null,canCreate:false,platform:false};
  }
  const {results}=await db.prepare('SELECT c.*, m.role FROM memberships m JOIN clubs c ON c.id = m.club_id WHERE m.disabled = 0 AND (m.account_id = ? OR (m.account_id IS NULL AND m.email = ?)) ORDER BY c.name').bind(auth.accountID,auth.email).all();
  const created=(await db.prepare('SELECT COUNT(*) AS n FROM clubs WHERE created_by = ?').bind(auth.accountID).first()).n;
  return {ok:true,clubs:results.map(c=>({...clubInfo(c),role:c.role})),accountEmail:auth.email,canCreate:auth.platform||created<limit,clubLimit:limit,platform:auth.platform};
}
// Starts a club owned by the person signed in, or (app owner only) by ownerEmail: that person becomes its owner when
// they next sign in with Google, and the app owner is not made a member.
async function createClub(body,env,auth){
  if(auth.kind!=='account')fail_('Sign in with Google to start a club.','FORBIDDEN');
  const db=env.DB,name=cleanClubName(body.name),shortName=cleanShortName(body.shortName,name);
  const forOther=body.ownerEmail!=null&&body.ownerEmail!==''&&body.ownerEmail!==auth.email;
  if(forOther&&!auth.platform)fail_('Only the app owner can start a club for someone else.','FORBIDDEN');
  const ownerEmail=forOther?cleanEmail(body.ownerEmail):auth.email;
  if(!auth.platform){
    const created=(await db.prepare('SELECT COUNT(*) AS n FROM clubs WHERE created_by = ?').bind(auth.accountID).first()).n,limit=Number(env.CLUBS_PER_ACCOUNT||CLUBS_PER_ACCOUNT_);
    if(created>=limit)fail_('You can start up to '+limit+' clubs.','LIMIT');
    const total=(await db.prepare('SELECT COUNT(*) AS n FROM clubs').first()).n;
    if(total>=Number(env.MAX_CLUBS||MAX_CLUBS_DEFAULT_))fail_('No new clubs can start right now. Try again later.','LIMIT');
  }
  const id=crypto.randomUUID(),slug=await uniqueSlug(db,name),now=now_();
  await db.batch([
    db.prepare('INSERT INTO clubs (id,slug,name,short_name,status,created_by,created_at,revision,derived_revision) VALUES (?,?,?,?,?,?,?,0,0)').bind(id,slug,name,shortName,'active',auth.accountID,now),
    db.prepare('INSERT INTO memberships (id,club_id,email,account_id,role,created_at) VALUES (?,?,?,?,?,?)').bind(crypto.randomUUID(),id,ownerEmail,forOther?null:auth.accountID,'owner',now)]);
  return {ok:true,club:{id,slug,name,shortName,status:'active',role:forOther?null:'owner'},ownerEmail};
}
async function deleteAccount(env,auth){
  if(auth.kind!=='account')fail_('Sign in with Google to delete your account.','FORBIDDEN');
  const db=env.DB,{results:mine}=await db.prepare('SELECT m.id, m.role, m.club_id AS clubID, c.name FROM memberships m JOIN clubs c ON c.id = m.club_id WHERE m.account_id = ?').bind(auth.accountID).all();
  const sole=[];for(const m of mine)if(m.role==='owner'&&!await otherOwners(db,m.clubID,{memberID:m.id}))sole.push(m.name);
  if(sole.length)fail_('You are the only owner of '+sole.join(', ')+'. Make someone else an owner, or delete the club, first.','FORBIDDEN');
  await db.batch([db.prepare('DELETE FROM sessions WHERE account_id = ?').bind(auth.accountID),db.prepare('DELETE FROM memberships WHERE account_id = ?').bind(auth.accountID),db.prepare('DELETE FROM accounts WHERE id = ?').bind(auth.accountID)]);
  for(const m of mine)await forgetDevices(env,'member:'+m.id);
  return {ok:true};
}
// The app owner (OWNER_EMAIL) sees every club's name, owners, size and activity, and can suspend or delete a club.
// Club data itself (players, phone numbers, scores) opens only to the club's own members and keys.
async function platformAction(body,env,auth){
  if(!auth.platform)fail_('Only the app owner can do that.','FORBIDDEN');
  const db=env.DB;
  if(body.action==='allClubs'){
    const {results}=await db.prepare("SELECT c.id, c.slug, c.name, c.short_name, c.status, c.created_at AS createdAt, c.revision, (SELECT COUNT(*) FROM memberships m WHERE m.club_id = c.id) AS members, (SELECT COUNT(*) FROM access_keys k WHERE k.club_id = c.id AND k.revoked = 0) AS keys, (SELECT GROUP_CONCAT(email, ', ') FROM memberships m WHERE m.club_id = c.id AND m.role = 'owner') AS owners, (SELECT MAX(last_seen) FROM device_visits d WHERE d.club_id = c.id) AS lastSeen, (SELECT COALESCE(SUM(LENGTH(data)), 0) FROM club_records r WHERE r.club_id = c.id) AS bytes FROM clubs c ORDER BY c.created_at").all();
    return {ok:true,clubs:results.map(c=>({...clubInfo(c),createdAt:c.createdAt,revision:c.revision,members:c.members,keys:c.keys,owners:c.owners||'',lastSeen:c.lastSeen,bytes:c.bytes}))};
  }
  const club=await findClub(db,body.club);if(!club)fail_('Club not found.','NOT_FOUND');
  if(body.action==='setClubStatus'){
    if(!['active','suspended'].includes(body.status))fail_('Invalid status.','INVALID');
    await db.prepare('UPDATE clubs SET status = ? WHERE id = ?').bind(body.status,club.id).run();return {ok:true};
  }
  // Make someone an owner of a club; with only, they become its sole owner and the other owners become admins.
  if(body.action==='setClubOwner'){
    const email=cleanEmail(body.email),now=now_(),statements=[];
    // Not a way into a club's data: the app owner joins a club only when its own owners invite them.
    if(email===auth.email)fail_('You can’t make yourself an owner of a club. Ask one of its owners to add you.','FORBIDDEN');
    if(body.only)statements.push(db.prepare("UPDATE memberships SET role = 'admin' WHERE club_id = ? AND role = 'owner' AND email <> ?").bind(club.id,email));
    statements.push(db.prepare("INSERT INTO memberships (id,club_id,email,role,created_at) VALUES (?,?,?,'owner',?) ON CONFLICT(club_id,email) DO UPDATE SET role = 'owner', disabled = 0").bind(crypto.randomUUID(),club.id,email,now));
    await db.batch(statements);return {ok:true};
  }
  if(body.confirm!==club.slug)fail_('Confirm with the club’s address to delete it.','INVALID');
  await deleteClubData(env,club.id);return {ok:true};
}
export async function googleSignIn(body,env){
  const identity=await verifyGoogleIDToken(body.idToken,env);
  return establishGoogleSession(identity,env);
}
// Anyone with a verified Google account can sign in; what they can open depends on their club memberships.
export async function establishGoogleSession(identity,env){
  const db=env.DB,now=now_();identity={sub:identity.sub,email:String(identity.email).trim().toLowerCase()};
  let account=await db.prepare('SELECT id FROM accounts WHERE google_sub = ?').bind(identity.sub).first();
  if(!account){account={id:crypto.randomUUID()};await db.prepare('INSERT INTO accounts (id,google_sub,email,created_at) VALUES (?,?,?,?)').bind(account.id,identity.sub,identity.email,now).run();}
  else await db.prepare('UPDATE accounts SET email = ? WHERE id = ?').bind(identity.email,account.id).run();
  const key=secret();
  await db.batch([
    db.prepare('UPDATE memberships SET account_id = ? WHERE account_id IS NULL AND email = ?').bind(account.id,identity.email),
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
    db.prepare('INSERT INTO sessions (hash,account_id,expires_at) VALUES (?,?,?)').bind(await hash(key),account.id,now+SESSION_DAYS_*86400)]);
  return {ok:true,key,accountEmail:identity.email};
}
// ---------- Public score pages ----------
// Spectator view of one match. Links made before clubs existed have no club; LEGACY_CLUB names the club they belong to.
//
// A page that already has the match sends rev (from its last answer) and have (its shape, see web/sync.js):
//  - nothing changed: { unchanged: true } after reading two rows (the club and the match);
//  - only the match changed: the balls the page doesn't have (delta);
//  - otherwise the whole match, with what the page needs besides it: names, team colours, the squads' ratings and,
//    once the match is finished, its analysis and awards (from the saved stats).
// Pages that say v=2 work out live impact and the win chart themselves; older pages get them from the server.
export async function publicPayload(env,clubRef,id,token,opts={}){
  if(!validID_(id)||!validToken_(token))fail_('Invalid score link.','NOT_FOUND');
  const ref=clubRef||env.LEGACY_CLUB||'';
  if(typeof ref!=='string'||!ref||ref.length>64)fail_('This score link is unavailable.','NOT_FOUND');
  const row=await env.DB.prepare('SELECT c.id, c.name, c.short_name AS shortName, c.status, c.derived_revision AS derived, c.results_revision, c.stats_revision, c.stats_hash, r.revision, r.deleted, r.data FROM clubs c LEFT JOIN club_records r ON r.club_id = c.id AND r.kind = 2 AND r.id = ? WHERE c.id = ? OR c.slug = ?').bind(id,ref,ref.toLowerCase()).first();
  if(!row||row.status!=='active'||row.revision===null||row.revision===undefined||row.deleted)fail_('This score link is unavailable.','NOT_FOUND');
  const m=await unpack(row.data);
  if(!constantEqual_(m.shareToken,token))fail_('This score link is unavailable.','NOT_FOUND');
  const version=row.derived+'.'+BCCSync.hash(refsOf(m)+await ensureStats(env.DB,row)),rev=row.revision+'.'+version,updatedAt=now_();
  if(opts.rev===rev)return {rev,updatedAt,unchanged:true};
  const pm=publicMatch_(m);
  if(typeof opts.rev==='string'&&typeof opts.have==='string'&&opts.rev.slice(opts.rev.indexOf('.')+1)===version)return {rev,updatedAt,delta:BCCSync.delta(pm,opts.have)};
  const c=await matchContext(env.DB,row,m);
  const out={rev,updatedAt,club:{name:row.name,shortName:row.shortName},players:c.players,teams:c.teams,ratings:c.ratings,before:c.before||null,match:pm,analysis:c.analysis||null,awards:c.awards||[]};
  if(!opts.v2){
    if(!out.analysis){const names=Object.fromEntries(c.players.map(p=>[p.id,p.name]));out.analysis={impacts:impacts_(m,c.ratings),changes:[]};out.analysis.impacts.forEach(i=>{i.explanation=explanation_(i,m,names,c.ratings);});}
    out.winCurve=winCurve_(m,c.before||c.ratings);
  }
  return out;
}
// Names and team colours (public fields only), the squads' ratings, and a finished match's analysis and awards, from
// stats already brought up to date.
async function matchContext(db,club,m){
  const ids=[...new Set([...m.teamAPlayers,...m.teamBPlayers])],refs=[...ids.map(id=>({kind:0,id})),{kind:1,id:m.teamAID},{kind:1,id:m.teamBID}];
  const [people,stats]=await Promise.all([db.batch(recordQueries(db,club.id,refs,'kind, deleted, data')),statRows(db,club.id,m.status==='completed'?['','m:'+m.id]:[''])]);
  const c={players:[],teams:[]},file=new Map();
  for(const r of people)for(const x of r.results)if(!x.deleted){const v=await unpack(x.data);if(x.kind)c.teams.push({id:v.id,name:v.name,shortName:v.shortName,color:v.color});else c.players.push({id:v.id,name:v.name,specialty:v.specialty});}
  for(const r of stats)file.set(r.key,await unpack(r.data));
  const all=(file.get('')||{}).ratings||{},a=file.get('m:'+m.id);
  c.ratings=Object.fromEntries(ids.filter(id=>all[id]).map(id=>[id,all[id]]));
  if(a){const names=Object.fromEntries(c.players.map(p=>[p.id,p.name]));c.analysis={impacts:a.impacts.map(i=>({...i,explanation:explanation_(i,m,names,c.ratings)})),changes:[]};c.awards=a.awards;c.before=a.before;}
  return c;
}

// Browser scoring app. Same origin as /api, so it uses the same keys, roles and revision checks with no CORS.
const appCSP="default-src 'none'; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; connect-src 'self' https://accounts.google.com/gsi/; frame-src https://accounts.google.com/gsi/; img-src 'self' data: https://*.googleusercontent.com; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
const iconBytes=Uint8Array.from(atob(webapp.icon),c=>c.charCodeAt(0));
const escapeAttr=v=>String(v||'').replace(/[^A-Za-z0-9._-]/g,'');
export function serveApp(request,env){
  const {pathname}=new URL(request.url);
  if(pathname==='/app')return Response.redirect(new URL('/app/',request.url).href,301);
  const base={'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','Strict-Transport-Security':'max-age=31536000; includeSubDomains'};
  const send=(body,type,extra)=>new Response(request.method==='HEAD'?null:body,{headers:{...base,'Content-Type':type,'Cache-Control':'no-cache',...extra}});
  if(pathname==='/app/'||pathname==='/app/index.html')return send(webapp.html.replace('__GOOGLE_WEB_CLIENT_ID__',escapeAttr(env.GOOGLE_WEB_CLIENT_ID)),'text/html; charset=utf-8',{'Cache-Control':'no-store','Content-Security-Policy':appCSP,'Cross-Origin-Opener-Policy':'same-origin-allow-popups','Permissions-Policy':'geolocation=(), camera=(), microphone=()'});
  if(pathname==='/app/app.js')return send(webapp.js,'text/javascript; charset=utf-8',{ETag:'"'+webapp.version+'"',...(new URL(request.url).searchParams.get('v')===webapp.version?{'Cache-Control':'public, max-age=31536000, immutable'}:{})});
  if(pathname==='/app/sw.js')return send(webapp.sw,'text/javascript; charset=utf-8',{'Service-Worker-Allowed':'/app/'});
  if(pathname==='/app/manifest.webmanifest')return send(webapp.manifest,'application/manifest+json');
  if(pathname==='/app/icon.png')return send(iconBytes,'image/png',{'Cache-Control':'public, max-age=86400'});
  return null;
}
export default {async fetch(request,env,ctx){
  const url=new URL(request.url);
  try{
    if(['GET','HEAD'].includes(request.method)&&(url.pathname==='/app'||url.pathname.startsWith('/app/'))){const app=serveApp(request,env);if(app)return app;}
    if(request.method==='GET'&&url.pathname==='/public'){const q=url.searchParams;return json(await publicPayload(env,q.get('club'),q.get('match'),q.get('token'),{rev:q.get('rev'),have:q.get('have'),v2:q.get('v')==='2'}));}
    // The bare address opens the app; a score link (with ?match=) opens the spectator page.
    if(['GET','HEAD'].includes(request.method)&&url.pathname==='/'&&!url.searchParams.has('match'))return Response.redirect(new URL('/app/',request.url).href,302);
    if(['GET','HEAD'].includes(request.method)&&['/','/api'].includes(url.pathname))return new Response(request.method==='HEAD'?null:page,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','Strict-Transport-Security':'max-age=31536000; includeSubDomains','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'"}});
    if(request.method==='POST'&&url.pathname==='/api'){
      if(Number(request.headers.get('content-length'))>4000000)return json({ok:false,error:'Request too large.',code:'LIMIT'},413);
      const raw=await request.text();if(new TextEncoder().encode(raw).length>4000000)return json({ok:false,error:'Request too large.',code:'LIMIT'},413);
      return json(await handleAPI(JSON.parse(raw),env,ctx));
    }
    return json({ok:false,error:'Not found.',code:'NOT_FOUND'},404);
  }catch(e){const known=Boolean(e.bccCode);return json({ok:false,error:known?e.message:'Server error. Check your database setup and try again.',code:e.bccCode||'SERVER'},url.pathname==='/public'?404:200);}
}};
