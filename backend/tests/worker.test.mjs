import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import worker,{readState,writeState,handleAPI,publicPayload} from '../worker/index.mjs';
const require=createRequire(import.meta.url),fixture=require('../../scripts/fixture.cjs');
const clone=v=>structuredClone(v);
function database(){const sql=new DatabaseSync(':memory:');sql.exec(readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'));return {sql,prepare(query){let args=[];const statement=sql.prepare(query);return {bind(...values){args=values;return this;},async all(){return {results:statement.all(...args)};},async first(){return statement.get(...args)||null;},async run(){const r=statement.run(...args);return {meta:{changes:Number(r.changes)}};},_run(){const r=statement.run(...args);return {meta:{changes:Number(r.changes)}};}};},async batch(statements){sql.exec('BEGIN IMMEDIATE');try{const result=statements.map(s=>s._run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}};}
async function environment(){const key='o'.repeat(64);const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));return {key,DB:database(),OWNER_KEY_HASH:[...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('')};}
test('real SQLite migration and atomic chunked state with stale-write rejection',async()=>{const env=await environment();assert.deepEqual(await readState(env.DB),{revision:0,players:[],teams:[],matches:[]});await writeState(env.DB,clone(fixture),0);assert.equal((await readState(env.DB)).revision,1);await assert.rejects(()=>writeState(env.DB,clone(fixture),0),e=>e.bccCode==='CONFLICT');const s=clone(fixture);s.players[0].name='x'.repeat(80000);await writeState(env.DB,s,1);assert.equal((await readState(env.DB)).players[0].name.length,80000);assert.ok(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM state_chunks').get().n>=4);});
test('database roles and revocation enforce permissions and preserve phones',async()=>{const env=await environment();await writeState(env.DB,clone(fixture),0);const keys={};for(const role of ['admin','scorer','player'])keys[role]=(await handleAPI({action:'createKey',key:env.key,label:role,role},env)).key;const state=(await handleAPI({action:'state',key:keys.scorer},env)).state;assert.equal(state.players[0].phone,'');await assert.rejects(()=>handleAPI({action:'save',key:keys.player,state,expectedRevision:1},env),e=>e.bccCode==='FORBIDDEN');state.matches[0].innings[0].events[0].delivery.batRuns=1;assert.equal((await handleAPI({action:'save',key:keys.scorer,state,expectedRevision:1},env)).revision,2);assert.equal((await readState(env.DB)).players[0].phone,'+1 555 0100');const k=(await handleAPI({action:'keys',key:env.key},env)).keys.find(k=>k.role==='player');await handleAPI({action:'revokeKey',key:env.key,keyID:k.id},env);await assert.rejects(()=>handleAPI({action:'state',key:keys.player},env),e=>e.bccCode==='UNAUTHORIZED');});
test('spectator database payload and routing never expose private fields',async()=>{const env=await environment();await writeState(env.DB,clone(fixture),0);const match=fixture.matches[0],p=await publicPayload(env.DB,match.id,match.shareToken);const body=JSON.stringify(p);assert.ok(!body.includes('phone'));assert.ok(!body.includes('555 0100'));assert.ok(!body.includes('shareToken'));assert.ok(p.analysis.impacts.some(i=>i.explanation.includes('SR')));const response=await worker.fetch(new Request('https://bcc.example/public?match='+match.id+'&token='+match.shareToken),env);assert.equal(response.status,200);assert.equal((await response.json()).match.id,match.id);const forbidden=await worker.fetch(new Request('https://bcc.example/public?match='+match.id+'&token='+'x'.repeat(64)),env);assert.equal(forbidden.status,404);});
test('public HTML is hosted with restrictive headers and only POST accepts admin operations',async()=>{const env=await environment();const html=await worker.fetch(new Request('https://bcc.example/?match=test'),env);assert.equal(html.status,200);assert.ok(html.headers.get('content-security-policy').includes("frame-ancestors 'none'"));const text=await html.text();assert.ok(!text.includes('<?='));assert.ok(text.includes("fetch('/public?match='"));const api=await worker.fetch(new Request('https://bcc.example/api',{method:'POST',body:JSON.stringify({action:'state',key:env.key})}),env);assert.equal((await api.json()).role,'owner');});
test('rotating a public link revokes old access and scrubbing personal details removes them from public projection',async()=>{const env=await environment();await writeState(env.DB,clone(fixture),0);const state=await readState(env.DB),m=state.matches[0],oldToken=m.shareToken;m.shareToken='r'.repeat(64);state.players[0].name='Former BCC player';state.players[0].phone='';await handleAPI({action:'save',key:env.key,state,expectedRevision:1},env);await assert.rejects(()=>publicPayload(env.DB,m.id,oldToken),e=>e.bccCode==='NOT_FOUND');const p=await publicPayload(env.DB,m.id,m.shareToken);assert.ok(JSON.stringify(p).includes('Former BCC player'));assert.ok(!JSON.stringify(p).includes('Arjun Patel'));});

test('Google membership is invite-only, sessions are hashed, match access needs no individual link',async()=>{
  const {establishGoogleSession}=await import('../worker/index.mjs'),env=await environment();env.OWNER_EMAIL='owner@gmail.com';await writeState(env.DB,clone(fixture),0);
  await assert.rejects(()=>establishGoogleSession({sub:'100',email:'outsider@gmail.com'},env),e=>e.bccCode==='FORBIDDEN');
  const owner=await establishGoogleSession({sub:'101',email:env.OWNER_EMAIL},env);assert.equal(owner.role,'owner');
  await handleAPI({action:'saveMember',key:owner.key,email:'player@gmail.com',role:'player'},env);
  const member=await establishGoogleSession({sub:'102',email:'player@gmail.com'},env);
  const club=await handleAPI({action:'state',key:member.key},env);assert.equal(club.state.matches.length,1);assert.equal(club.state.players[0].phone,'');assert.equal(club.accountEmail,'player@gmail.com');
  assert.ok(!JSON.stringify(club.state).includes('owner@gmail.com'));assert.ok(!env.DB.sql.prepare('SELECT hash FROM google_sessions').all().some(s=>s.hash===member.key));
  await assert.rejects(()=>handleAPI({action:'members',key:member.key},env),e=>e.bccCode==='FORBIDDEN');
  const publicJSON=JSON.stringify(await publicPayload(env.DB,fixture.matches[0].id,fixture.matches[0].shareToken));assert.ok(!publicJSON.includes('@gmail.com'));assert.ok(!publicJSON.includes(member.key));
});
test('Google roles update immediately; disabled users, sign-out and deletion revoke sessions',async()=>{
  const {establishGoogleSession}=await import('../worker/index.mjs'),env=await environment();env.OWNER_EMAIL='owner@gmail.com';
  await handleAPI({action:'saveMember',key:env.key,email:'admin@gmail.com',role:'admin'},env);
  const member=await establishGoogleSession({sub:'111',email:'admin@gmail.com'},env);
  await handleAPI({action:'saveMember',key:env.key,email:'admin@gmail.com',role:'scorer'},env);assert.equal((await handleAPI({action:'state',key:member.key},env)).role,'scorer');
  await handleAPI({action:'saveMember',key:env.key,email:'admin@gmail.com',role:'scorer',disabled:true},env);
  await assert.rejects(()=>handleAPI({action:'state',key:member.key},env),e=>e.bccCode==='UNAUTHORIZED');
  await assert.rejects(()=>establishGoogleSession({sub:'111',email:'admin@gmail.com'},env),e=>e.bccCode==='FORBIDDEN');
  await handleAPI({action:'saveMember',key:env.key,email:'admin@gmail.com',role:'player'},env);const session=await establishGoogleSession({sub:'111',email:'admin@gmail.com'},env);
  await handleAPI({action:'signOut',key:session.key},env);await assert.rejects(()=>handleAPI({action:'state',key:session.key},env),e=>e.bccCode==='UNAUTHORIZED');
  const deletion=await establishGoogleSession({sub:'111',email:'admin@gmail.com'},env);await handleAPI({action:'deleteAccount',key:deletion.key},env);
  assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM google_members WHERE email = ?').get('admin@gmail.com').n,0);
  await assert.rejects(()=>handleAPI({action:'state',key:deletion.key},env),e=>e.bccCode==='UNAUTHORIZED');
});
test('Google sessions renew while used and expire only after 30 idle days',async()=>{
  const {establishGoogleSession}=await import('../worker/index.mjs'),env=await environment();env.OWNER_EMAIL='owner@gmail.com';await writeState(env.DB,clone(fixture),0);
  await handleAPI({action:'saveMember',key:env.key,email:'player@gmail.com',role:'player'},env);
  const member=await establishGoogleSession({sub:'121',email:'player@gmail.com'},env),day=86400,now=()=>Date.now()/1000,expiry=()=>env.DB.sql.prepare('SELECT expires_at AS e FROM google_sessions').get().e;
  env.DB.sql.prepare('UPDATE google_sessions SET expires_at = ?').run(now()+2*day);
  assert.equal((await handleAPI({action:'state',key:member.key},env)).ok,true);
  assert.ok(expiry()>now()+29.9*day,'a used session is pushed back to 30 days');
  env.DB.sql.prepare('UPDATE google_sessions SET expires_at = ?').run(now()-1);
  await assert.rejects(handleAPI({action:'state',key:member.key},env),/expired/);
});
test('device counts per key: on now, throttled writes, bad codes ignored, revocation forgets devices',async()=>{
  const env=await environment();await writeState(env.DB,clone(fixture),0);
  const guest=(await handleAPI({action:'createKey',key:env.key,label:'Club mates',role:'player'},env)).key,phoneA='a'.repeat(32),phoneB='b'.repeat(32);
  const fresh=(await handleAPI({action:'keys',key:env.key},env));assert.equal(fresh.keys[0].devices,0);assert.equal(fresh.devices.onNow,0);
  for(const device of [phoneA,phoneA,phoneB,'bad code',undefined])assert.equal((await handleAPI({action:'state',key:guest,device},env)).role,'player');
  await handleAPI({action:'state',key:env.key,device:'c'.repeat(32)},env);
  // A save attempt counts as a visit too, even when the player key is refused.
  await assert.rejects(()=>handleAPI({action:'save',key:guest,device:'d'.repeat(32),state:{},expectedRevision:1},env),e=>e.bccCode==='FORBIDDEN');
  let list=await handleAPI({action:'keys',key:env.key},env),k=list.keys.find(k=>k.label==='Club mates');
  assert.equal(k.devices,3);assert.equal(k.onNow,3);assert.ok(k.lastSeen>Date.now()/1000-5);
  assert.equal(list.devices.onNow,4);assert.equal(list.devices.devices,4);assert.equal(list.devices.owner.devices,1);
  // Within a minute a repeat visit writes nothing; an old visit drops out of "on now" but still counts as a device.
  env.DB.sql.prepare('UPDATE device_visits SET last_seen = last_seen - 30 WHERE device = ?').run(phoneA);
  const before=env.DB.sql.prepare('SELECT last_seen FROM device_visits WHERE device = ?').get(phoneA).last_seen;
  await handleAPI({action:'state',key:guest,device:phoneA},env);
  assert.equal(env.DB.sql.prepare('SELECT last_seen FROM device_visits WHERE device = ?').get(phoneA).last_seen,before);
  env.DB.sql.prepare('UPDATE device_visits SET last_seen = last_seen - 600 WHERE device = ?').run(phoneB);
  list=await handleAPI({action:'keys',key:env.key},env);k=list.keys.find(k=>k.label==='Club mates');assert.equal(k.devices,3);assert.equal(k.onNow,2);
  await handleAPI({action:'state',key:guest,device:phoneB},env);
  list=await handleAPI({action:'keys',key:env.key},env);assert.equal(list.keys.find(k=>k.label==='Club mates').onNow,3);
  // Only the owner sees counts; revoking the key deletes its device records.
  await assert.rejects(()=>handleAPI({action:'keys',key:guest},env),e=>e.bccCode==='FORBIDDEN');
  await handleAPI({action:'revokeKey',key:env.key,keyID:k.id},env);
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM device_visits WHERE source LIKE 'key:%'").get().n,0);
  assert.equal((await handleAPI({action:'keys',key:env.key},env)).devices.devices,1);
});
test('device counting never breaks sign-in when its table is missing',async()=>{
  const env=await environment();await writeState(env.DB,clone(fixture),0);env.DB.sql.exec('DROP TABLE device_visits');
  assert.equal((await handleAPI({action:'state',key:env.key,device:'a'.repeat(32)},env)).role,'owner');
  const list=await handleAPI({action:'keys',key:env.key},env);assert.equal(list.ok,true);assert.equal(list.devices,null);
});
