import page from './page.mjs';
import engine from './engine.mjs';
import * as webapp from './webapp.mjs';
import {verifyGoogleIDToken} from './google-auth.mjs';
import {vapidPublicKey, validSubscription, cleanPrefs, deliver, liveMessages, sendPush} from './push.mjs';
import {validateState_, publicMatch_, forRole_, constantEqual_, validID_, validToken_, fail_, season_, impacts_, explanation_, winCurve_, ratingsBefore_} from './shared.mjs';

const headers = {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','Strict-Transport-Security':'max-age=31536000; includeSubDomains'};
const json = (body,status=200) => new Response(JSON.stringify(body),{status,headers});
const hash = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))].map(n=>n.toString(16).padStart(2,'0')).join('');
const secret = () => crypto.randomUUID().replaceAll('-','')+crypto.randomUUID().replaceAll('-','');

export async function readState(db) {
  // One query returns one committed generation, even while another request writes new chunks.
  const {results}=await db.prepare('SELECT m.revision, c.data FROM club_meta m JOIN state_chunks c ON c.generation = m.generation WHERE m.id = 1 ORDER BY c.position').all();
  if(!results.length)throw new Error('Run schema.sql against the database before deploying.');
  const state=JSON.parse(results.map(r=>r.data).join(''));state.revision=results[0].revision;return state;
}
export async function writeState(db,state,expectedRevision) {
  const generation=crypto.randomUUID(),data=JSON.stringify({...state,revision:expectedRevision+1}),chunkSize=35000;
  if(new TextEncoder().encode(data).length>4000000)fail_('Club archive is full. Export and archive old matches.','LIMIT');
  const statements=[db.prepare('UPDATE club_meta SET revision = revision + 1, previous_generation = generation, generation = ? WHERE id = 1 AND revision = ?').bind(generation,expectedRevision)];
  for(let n=0;n<data.length;n+=chunkSize)statements.push(db.prepare('INSERT INTO state_chunks (generation, position, data) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM club_meta WHERE id = 1 AND generation = ?)').bind(generation,n/chunkSize,data.slice(n,n+chunkSize),generation));
  statements.push(db.prepare('DELETE FROM state_chunks WHERE generation NOT IN (SELECT generation FROM club_meta UNION SELECT previous_generation FROM club_meta WHERE previous_generation IS NOT NULL) AND EXISTS (SELECT 1 FROM club_meta WHERE id = 1 AND generation = ?)').bind(generation));
  // D1 batch is transactional. The compare-and-swap and chunk inserts commit together.
  const result=await db.batch(statements);
  if(!result[0].meta.changes)fail_('Another device saved first. Export your local score and reload the server copy.','CONFLICT');
  return expectedRevision+1;
}
// A Google sign-in stays valid while it is used: it expires only after SESSION_DAYS_ days without opening the app.
const SESSION_DAYS_=30;
async function authenticate(env,key){
  if(typeof key!=='string'||key.length<20||key.length>200)fail_('Enter a valid access key.','UNAUTHORIZED');
  if(!env.OWNER_KEY_HASH)throw new Error('Set OWNER_KEY_HASH before connecting.');
  const digest=await hash(key);
  if(constantEqual_(digest,env.OWNER_KEY_HASH))return {role:'owner',source:'owner'};
  const found=await env.DB.prepare('SELECT id, role FROM access_keys WHERE hash = ? AND revoked = 0').bind(digest).first();
  if(found)return {role:found.role,source:'key:'+found.id};
  const now=Date.now()/1000,member=await env.DB.prepare('SELECT m.id, m.email, m.role, s.expires_at AS expiresAt FROM google_sessions s JOIN google_members m ON m.id = s.member_id WHERE s.hash = ? AND s.expires_at > ? AND m.disabled = 0').bind(digest,now).first();
  if(!member)fail_('Access key or sign-in session is invalid, expired, or revoked.','UNAUTHORIZED');
  // Rolling session: using the app pushes the expiry back to a full SESSION_DAYS_ (written at most once a day per device).
  if(member.expiresAt-now<(SESSION_DAYS_-1)*86400)await env.DB.prepare('UPDATE google_sessions SET expires_at = ? WHERE hash = ?').bind(now+SESSION_DAYS_*86400,digest).run();
  return {role:member.role,email:member.email,memberID:member.id,sessionHash:digest,source:'member:'+member.id};
}
// Device counts. The app checks in every 15 seconds while it is on screen; a device's last visit is written at most
// once a minute, so "on now" means seen in the last ON_NOW_SECONDS_. Counting never delays or fails the request.
const ON_NOW_SECONDS_=120,DEVICE_PATTERN_=/^[A-Za-z0-9_-]{16,64}$/;
function noteDevice(env,ctx,auth,device){
  if(!auth.source||typeof device!=='string'||!DEVICE_PATTERN_.test(device))return;
  const now=Date.now()/1000,job=(async()=>{try{await env.DB.prepare('INSERT INTO device_visits (source,device,first_seen,last_seen) VALUES (?,?,?,?) ON CONFLICT(source,device) DO UPDATE SET last_seen = excluded.last_seen WHERE excluded.last_seen - device_visits.last_seen >= 60').bind(auth.source,device,now,now).run();}catch(e){}})();
  if(ctx&&ctx.waitUntil)ctx.waitUntil(job);else return job;
}
async function forgetDevices(env,source){try{await env.DB.prepare('DELETE FROM device_visits WHERE source = ?').bind(source).run();}catch(e){}}
// { by: { source: { devices, onNow, lastSeen } }, onNow, devices, since }, or null if the table isn't there yet.
async function deviceUsage(env){
  try{
    const now=Date.now()/1000,{results}=await env.DB.prepare('SELECT source, COUNT(*) AS devices, SUM(last_seen > ?) AS onNow, MAX(last_seen) AS lastSeen, MIN(first_seen) AS since FROM device_visits GROUP BY source').bind(now-ON_NOW_SECONDS_).all();
    const by=Object.fromEntries(results.map(r=>[r.source,{devices:r.devices,onNow:r.onNow||0,lastSeen:r.lastSeen}]));
    return {by,onNow:results.reduce((n,r)=>n+(r.onNow||0),0),devices:results.reduce((n,r)=>n+r.devices,0),since:results.length?Math.min(...results.map(r=>r.since)):null};
  }catch(e){return null;}
}
const usageOf=(usage,source)=>usage?(usage.by[source]||{devices:0,onNow:0,lastSeen:null}):{};
function checkScorer(state,old){
  const safe=old.players.map(p=>({...p,phone:''}));
  if(JSON.stringify(state.players)!==JSON.stringify(safe)||JSON.stringify(state.teams)!==JSON.stringify(old.teams))fail_('Scorers cannot change players or teams.','FORBIDDEN');
  if(state.matches.length!==old.matches.length)fail_('Scorers cannot create or remove matches.','FORBIDDEN');
  const fields=['id','shareToken','title','venue','pitchNumber','groundAddress','mapsURL','date','oversLimit','teamAID','teamBID','teamAPlayers','teamBPlayers','battingFirstTeamID','tossNote','teamACaptainID','teamBCaptainID'];
  for(const m of state.matches){const previous=old.matches.find(p=>p.id===m.id);if(!previous||fields.some(f=>JSON.stringify(m[f])!==JSON.stringify(previous[f])))fail_('Scorers cannot change match setup.','FORBIDDEN');}
  state.players=old.players;
}
export async function handleAPI(body,env,ctx){
  if(body.action==='googleSignIn')return googleSignIn(body,env);
  const auth=await authenticate(env,body.key),role=auth.role;
  if(body.action==='signOut'){
    if(auth.sessionHash)await env.DB.prepare('DELETE FROM google_sessions WHERE hash = ?').bind(auth.sessionHash).run();
    return {ok:true};
  }
  if(body.action==='deleteAccount'){
    if(!auth.memberID)fail_('Sign in with Google to delete your member account.','FORBIDDEN');
    await env.DB.batch([env.DB.prepare('DELETE FROM google_sessions WHERE member_id = ?').bind(auth.memberID),env.DB.prepare('DELETE FROM google_members WHERE id = ?').bind(auth.memberID)]);
    await forgetDevices(env,'member:'+auth.memberID);
    return {ok:true};
  }
  if(body.action==='pushKey')return {ok:true,publicKey:env.VAPID_JWK?vapidPublicKey(env):null};
  if(body.action==='pushSubscribe'){
    if(!env.VAPID_JWK)fail_('Notifications are not set up on this server yet.','UNAVAILABLE');
    if(!validSubscription(body.subscription,env))fail_('This browser gave an invalid notification subscription.','INVALID');
    const s=body.subscription,prefs=JSON.stringify(cleanPrefs(body.prefs));
    await env.DB.prepare('INSERT INTO push_subscriptions (endpoint,p256dh,auth,prefs,member,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth, prefs=excluded.prefs, member=excluded.member, updated_at=excluded.updated_at').bind(s.endpoint,s.keys.p256dh,s.keys.auth,prefs,auth.memberID||role,Date.now()/1000).run();
    if(body.test){const r=await sendPush(env,{endpoint:s.endpoint,p256dh:s.keys.p256dh,auth:s.keys.auth},{kind:'results',title:'BCC notifications are on 🏏',body:'You will get live scores, wickets and results here.',tag:'bcc-test',url:'/app/',ttl:600});return {ok:true,test:r};}
    return {ok:true};
  }
  if(body.action==='pushUnsubscribe'){
    if(typeof body.endpoint!=='string'||body.endpoint.length>1000)fail_('Invalid subscription.','INVALID');
    await env.DB.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?').bind(body.endpoint).run();
    return {ok:true};
  }
  if(body.action==='state'||body.action==='save')await noteDevice(env,ctx,auth,body.device);
  if(body.action==='state')return {ok:true,state:forRole_(await readState(env.DB),role),role,accountEmail:auth.email||null};
  if(body.action==='save'){
    if(role==='player')fail_('Player keys cannot edit the club.','FORBIDDEN');
    const old=await readState(env.DB);
    if(!Number.isInteger(body.expectedRevision)||body.expectedRevision!==old.revision)fail_('Another device saved first. Reload the server copy.','CONFLICT');
    validateState_(body.state);if(role==='scorer')checkScorer(body.state,old);
    const revision=await writeState(env.DB,body.state,body.expectedRevision);
    // Live-score notifications go out after the save is committed and never delay or fail it.
    try{
      const messages=liveMessages(old,body.state,m=>{const s=season_(body.state),done=s.matches[m.id];return done?engine.awards(m,done.impacts).find(a=>a.key==='mom')||null:null;});
      if(messages.length){const job=deliver(env,messages).catch(()=>{});if(ctx&&ctx.waitUntil)ctx.waitUntil(job);else await job;}
    }catch(e){}
    return {ok:true,revision,role};
  }
  if(role!=='owner')fail_('Only the app owner can manage access keys.','FORBIDDEN');
  if(body.action==='members'){
    const {results}=await env.DB.prepare('SELECT id, email, role, disabled, google_sub IS NOT NULL AS registered FROM google_members ORDER BY created_at').all(),usage=await deviceUsage(env);
    return {ok:true,members:results.map(m=>({...m,disabled:Boolean(m.disabled),registered:Boolean(m.registered),...usageOf(usage,'member:'+m.id)}))};
  }
  if(body.action==='saveMember'){
    const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!['admin','scorer','player'].includes(body.role))fail_('Enter a valid email and member role.','INVALID');
    const existing=await env.DB.prepare('SELECT id, role FROM google_members WHERE email = ?').bind(email).first();
    if(existing?.role==='owner'||email===(env.OWNER_EMAIL||'').trim().toLowerCase())fail_('The configured owner cannot be changed here.','FORBIDDEN');
    if(existing){await env.DB.prepare('UPDATE google_members SET role = ?, disabled = ? WHERE id = ?').bind(body.role,body.disabled?1:0,existing.id).run();if(body.disabled)await env.DB.prepare('DELETE FROM google_sessions WHERE member_id = ?').bind(existing.id).run();}
    else await env.DB.prepare('INSERT INTO google_members (id,email,role,created_at) VALUES (?,?,?,?)').bind(crypto.randomUUID(),email,body.role,Date.now()/1000).run();
    return {ok:true};
  }
  if(body.action==='removeMember'){
    const member=await env.DB.prepare('SELECT id, role FROM google_members WHERE id = ?').bind(body.memberID||'').first();
    if(!member||member.role==='owner')fail_('This member cannot be removed here.','FORBIDDEN');
    await env.DB.batch([env.DB.prepare('DELETE FROM google_sessions WHERE member_id = ?').bind(member.id),env.DB.prepare('DELETE FROM google_members WHERE id = ?').bind(member.id)]);
    await forgetDevices(env,'member:'+member.id);return {ok:true};
  }
  if(body.action==='keys'){
    const {results}=await env.DB.prepare('SELECT id, label, role, created_at AS createdAt FROM access_keys WHERE revoked = 0 ORDER BY created_at').all(),usage=await deviceUsage(env);
    const devices=usage&&{onNow:usage.onNow,devices:usage.devices,since:usage.since,owner:usageOf(usage,'owner')};
    return {ok:true,keys:results.map(k=>({...k,...usageOf(usage,'key:'+k.id)})),devices};
  }
  if(body.action==='createKey'){
    if(!['admin','scorer','player'].includes(body.role)||typeof body.label!=='string'||!body.label.trim()||body.label.length>80)fail_('Enter a label and valid role.','INVALID');
    const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM access_keys WHERE revoked = 0').first();if(count.n>=50)fail_('Revoke unused keys before creating more.','LIMIT');
    const key=secret();await env.DB.prepare('INSERT INTO access_keys (id,label,role,hash,created_at) VALUES (?,?,?,?,?)').bind(crypto.randomUUID(),body.label.trim(),body.role,await hash(key),Date.now()/1000).run();return {ok:true,key};
  }
  if(body.action==='revokeKey'){
    const result=await env.DB.prepare('UPDATE access_keys SET revoked = 1 WHERE id = ?').bind(body.keyID||'').run();if(!result.meta.changes)fail_('Key not found.','NOT_FOUND');
    await forgetDevices(env,'key:'+body.keyID);return {ok:true};
  }
  fail_('Unknown action.','INVALID');
}
export async function googleSignIn(body,env){
  const identity=await verifyGoogleIDToken(body.idToken,env);
  return establishGoogleSession(identity,env);
}
export async function establishGoogleSession(identity,env){
  let member=await env.DB.prepare('SELECT id, email, google_sub, role, disabled FROM google_members WHERE google_sub = ? OR email = ? ORDER BY google_sub DESC LIMIT 1').bind(identity.sub,identity.email).first();
  if(!member&&identity.email===(env.OWNER_EMAIL||'').trim().toLowerCase()){
    const id=crypto.randomUUID();
    await env.DB.prepare('INSERT INTO google_members (id,email,google_sub,role,created_at) VALUES (?,?,?,?,?)').bind(id,identity.email,identity.sub,'owner',Date.now()/1000).run();
    member={id,email:identity.email,google_sub:identity.sub,role:'owner',disabled:0};
  }
  if(!member||member.disabled)fail_('This Google account is not an approved club member. Ask the app owner to add your email.','FORBIDDEN');
  if(member.google_sub&&member.google_sub!==identity.sub)fail_('This invitation belongs to a different Google account.','FORBIDDEN');
  await env.DB.prepare('UPDATE google_members SET google_sub = ?, email = ? WHERE id = ?').bind(identity.sub,identity.email,member.id).run();
  const key=secret(),now=Date.now()/1000;
  await env.DB.batch([env.DB.prepare('DELETE FROM google_sessions WHERE expires_at <= ?').bind(now),env.DB.prepare('INSERT INTO google_sessions (hash,member_id,expires_at) VALUES (?,?,?)').bind(await hash(key),member.id,now+SESSION_DAYS_*86400)]);
  return {ok:true,key,role:member.role,accountEmail:identity.email};
}
export async function publicPayload(db,id,token){
  if(!validID_(id)||!validToken_(token))fail_('Invalid score link.','NOT_FOUND');
  const state=await readState(db),m=state.matches.find(m=>m.id===id&&constantEqual_(m.shareToken,token));
  if(!m)fail_('This score link is unavailable.','NOT_FOUND');
  const ids=new Set([...m.teamAPlayers,...m.teamBPlayers]),season=season_(state);
  const analysis=season.matches[m.id]||{impacts:impacts_(m,season.ratings),changes:[]},names=Object.fromEntries(state.players.map(p=>[p.id,p.name]));
  analysis.impacts.forEach(i=>{i.explanation=explanation_(i,m,names,season.ratings)});
  return {updatedAt:Date.now()/1000,players:state.players.filter(p=>ids.has(p.id)).map(({id,name,specialty})=>({id,name,specialty})),teams:state.teams.filter(t=>t.id===m.teamAID||t.id===m.teamBID).map(({id,name,shortName,color})=>({id,name,shortName,color})),match:publicMatch_(m),analysis,awards:m.status==='completed'?engine.awards(m,analysis.impacts):[],winCurve:winCurve_(m,ratingsBefore_(season,m))};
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
  if(pathname==='/app/'||pathname==='/app/index.html')return send(webapp.html.replace('__GOOGLE_WEB_CLIENT_ID__',escapeAttr(env.GOOGLE_WEB_CLIENT_ID)),'text/html; charset=utf-8',{'Content-Security-Policy':appCSP,'Cross-Origin-Opener-Policy':'same-origin-allow-popups','Permissions-Policy':'geolocation=(), camera=(), microphone=()'});
  if(pathname==='/app/app.js')return send(webapp.js,'text/javascript; charset=utf-8',{ETag:'"'+webapp.version+'"'});
  if(pathname==='/app/sw.js')return send(webapp.sw,'text/javascript; charset=utf-8',{'Service-Worker-Allowed':'/app/'});
  if(pathname==='/app/manifest.webmanifest')return send(webapp.manifest,'application/manifest+json');
  if(pathname==='/app/icon.png')return send(iconBytes,'image/png',{'Cache-Control':'public, max-age=86400'});
  return null;
}
export default {async fetch(request,env,ctx){
  const url=new URL(request.url);
  try{
    if(['GET','HEAD'].includes(request.method)&&(url.pathname==='/app'||url.pathname.startsWith('/app/'))){const app=serveApp(request,env);if(app)return app;}
    if(request.method==='GET'&&url.pathname==='/public')return json(await publicPayload(env.DB,url.searchParams.get('match'),url.searchParams.get('token')));
    if(['GET','HEAD'].includes(request.method)&&['/','/api'].includes(url.pathname))return new Response(request.method==='HEAD'?null:page,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Robots-Tag':'noindex, nofollow, noarchive','Strict-Transport-Security':'max-age=31536000; includeSubDomains','Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'"}});
    if(request.method==='POST'&&url.pathname==='/api'){
      if(Number(request.headers.get('content-length'))>4000000)return json({ok:false,error:'Request too large.',code:'LIMIT'},413);
      const raw=await request.text();if(new TextEncoder().encode(raw).length>4000000)return json({ok:false,error:'Request too large.',code:'LIMIT'},413);
      return json(await handleAPI(JSON.parse(raw),env,ctx));
    }
    return json({ok:false,error:'Not found.',code:'NOT_FOUND'},404);
  }catch(e){const known=Boolean(e.bccCode);return json({ok:false,error:known?e.message:'Server error. Check your database setup and try again.',code:e.bccCode||'SERVER'},url.pathname==='/public'?404:200);}
}};
