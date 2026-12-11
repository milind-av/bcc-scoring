import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {gunzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import worker,{readState,handleAPI,publicPayload,establishGoogleSession} from '../worker/index.mjs';
import {impacts_,explanation_,winCurve_,publicMatch_,season_} from '../worker/shared.mjs';
import {migrationSQL} from '../../scripts/migrate-multi-club.mjs';
const require=createRequire(import.meta.url),fixture=require('../../scripts/fixture.cjs'),E=require('../web/engine.js'),S=require('../web/sync.js');
const clone=v=>structuredClone(v);
const SCHEMA=readFileSync(new URL('../worker/schema.sql',import.meta.url),'utf8'),OLD_SCHEMA=readFileSync(new URL('./fixtures/schema-single-club.sql',import.meta.url),'utf8');
// D1 on SQLite: a batch is one transaction and returns each statement's rows; BLOBs come back as arrays of bytes.
// log keeps every query run, to check what a request reads.
function database(schema=SCHEMA){
  const sql=new DatabaseSync(':memory:'),log=[];sql.exec(schema);
  const rows=list=>list.map(r=>Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v instanceof Uint8Array?Array.from(v):v])));
  const reads=q=>/^\s*(SELECT|WITH)\b/i.test(q);
  return {sql,log,prepare(query){let args=[];const statement=sql.prepare(query);return {
    bind(...values){args=values;return this;},
    async all(){log.push(query);return {results:rows(statement.all(...args))};},
    async first(){log.push(query);const r=statement.get(...args);return r?rows([r])[0]:null;},
    async run(){log.push(query);const r=statement.run(...args);return {meta:{changes:Number(r.changes)}};},
    _run(){log.push(query);if(reads(query))return {results:rows(statement.all(...args)),meta:{changes:0}};const r=statement.run(...args);return {results:[],meta:{changes:Number(r.changes)}};}};},
  async batch(statements){sql.exec('BEGIN IMMEDIATE');try{const result=statements.map(s=>s._run());sql.exec('COMMIT');return result;}catch(e){sql.exec('ROLLBACK');throw e;}}};
}
const sha=async v=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v)))].map(n=>n.toString(16).padStart(2,'0')).join('');
const APP_OWNER='appowner@gmail.com';
const environment=()=>({DB:database(),OWNER_EMAIL:APP_OWNER});
const signIn=async(env,sub,email)=>(await establishGoogleSession({sub,email},env)).key;
const code=c=>e=>e.bccCode===c;
const PHONE_A='a'.repeat(32),PHONE_B='b'.repeat(32),PHONE_C='c'.repeat(32);
// A club with the fixture's players and match, started by a Google account that owns it. call(key, action, extra)
// sends a request for that club.
async function setup(){
  const env=environment(),owner=await signIn(env,'1','captain@gmail.com');
  const club=(await handleAPI({action:'createClub',key:owner,name:'Riverside Cricket Club'},env)).club;
  await handleAPI({action:'save',key:owner,club:club.id,state:clone(fixture),expectedRevision:0},env);
  return {env,owner,club,call:(key,action,extra)=>handleAPI({action,key,club:club.id,...extra},env)};
}
// One ball, choosing the next bowler (and batter) when needed; and a whole match played out.
function ball(m,runs){
  const i=E.currentInnings(m);
  if(!i.bowlerID)E.selectBowler(m,E.roster(m,i.bowlingTeamID).find(p=>p!==E.lastOverBowlerID(i)&&p!==E.keeperID(i)&&!E.bowlingLimitReason(m,i,p)),false);
  E.score(m,{batRuns:runs});
}
const begin=m=>{const bat=m.innings.length?E.otherTeam(m,m.innings[0].battingTeamID):m.battingFirstTeamID,b=E.roster(m,bat),w=E.roster(m,E.otherTeam(m,bat));E.beginInnings(m,b[0],b[1],w[0]);};
function newLive(){const [A,B]=fixture.teams,m=E.newMatch({title:'Friday',venue:'Ground',oversLimit:3,teamA:A,teamB:B,battingFirstTeamID:A.id});return m;}
function playOut(m){for(let n=0;n<200&&m.status!=='completed';n++){if(m.status!=='live')begin(m);else ball(m,1);}}

test('club data is one row per player, team and match; finished matches are compressed; a save writes only what changed',async()=>{
  const {env,owner,club,call}=await setup(),sql=env.DB.sql;
  const rows=sql.prepare('SELECT kind, id, revision, typeof(data) AS type FROM club_records WHERE club_id = ? ORDER BY kind, position').all(club.id);
  assert.deepEqual(rows.map(r=>r.kind),[...Array(12).fill(0),1,1,2]);
  assert.equal(rows.find(r=>r.kind===2).type,'blob','a finished match is stored compressed');
  assert.ok(rows.filter(r=>r.kind===0).every(r=>r.type==='text'),'short records stay text');
  assert.deepEqual(await readState(env.DB,club.id),{...clone(fixture),revision:1});
  const s=(await call(owner,'state')).state;s.players[3].name='Renamed';
  assert.equal((await call(owner,'save',{state:s,expectedRevision:1})).revision,2);
  assert.deepEqual(sql.prepare('SELECT id FROM club_records WHERE club_id = ? AND revision = 2').all(club.id).map(r=>r.id),[fixture.players[3].id]);
  await assert.rejects(()=>call(owner,'save',{state:s,expectedRevision:1}),code('CONFLICT'));
  const other=(await handleAPI({action:'createClub',key:owner,name:'Second XI'},env)).club;
  assert.deepEqual(await readState(env.DB,other.id),{revision:0,players:[],teams:[],matches:[]});
  await assert.rejects(()=>readState(env.DB,'no-such-club'),code('NOT_FOUND'));
});
test('the 15-second check: everything once, then only what others changed, and no club data read when nothing did',async()=>{
  const {env,owner,club,call}=await setup(),DB=env.DB;
  DB.log.length=0;const first=await call(owner,'sync',{since:-1});
  assert.equal(first.full,true);assert.equal(first.revision,1);assert.equal(first.records.length,15);
  const m=first.records.find(r=>r.k==='m');assert.deepEqual([m.j,m.z,JSON.parse(m.s)],[undefined,undefined,E.summary(fixture.matches[0])],'a match goes out as its summary');
  assert.ok(!DB.log.some(q=>/SELECT (?!.*CASE WHEN).*\bdata\b.*FROM club_records/.test(q)),'and its balls are not read');
  const whole=(await call(owner,'sync',{since:1,want:[{k:'m',id:m.id}]})).records[0];assert.ok(whole.z,'a match asked for comes whole, compressed as stored');
  assert.deepEqual(JSON.parse(gunzipSync(Buffer.from(whole.z,'base64'))),fixture.matches[0]);
  DB.log.length=0;
  const quiet=await call(owner,'sync',{since:1});
  assert.deepEqual(Object.keys(quiet).sort(),['accountEmail','club','ok','revision','role']);
  assert.ok(!DB.log.some(q=>/club_records|match_scorers|club_stats/.test(q)),'no club data read');
  const admin=(await call(owner,'createKey',{label:'Admin',role:'admin'})).key,p={...fixture.players[2],name:'New name'};
  const saved=await handleAPI({action:'sync',key:admin,device:PHONE_B,since:1,changes:[{k:'p',id:p.id,base:1,pos:2,data:p}]},env);
  assert.equal(saved.revision,2);assert.equal(saved.saved,2);assert.equal(saved.records,undefined,'a device is not sent its own change back');
  const next=await call(owner,'sync',{since:1});
  assert.deepEqual(next.records.map(r=>[r.k,r.id,r.rev]),[['p',p.id,2]]);assert.deepEqual(JSON.parse(next.records[0].j),p);
  // Phone numbers stay with owners and admins.
  const scorer=(await call(owner,'createKey',{label:'Scorer',role:'scorer'})).key,seen=await handleAPI({action:'sync',key:scorer,since:-1},env);
  assert.ok(!JSON.stringify(seen).includes('555 0100'));assert.equal(JSON.parse(seen.records[0].j).phone,'');
  // A record the device asks for comes whole, whatever its revision.
  const want=await call(owner,'sync',{since:2,want:[{k:'t',id:fixture.teams[0].id}]});
  assert.deepEqual(want.records.map(r=>r.id),[fixture.teams[0].id]);
});
test('each record is checked against the copy the device had; a stale one refuses the save and nothing is written',async()=>{
  const {env,owner,club,call}=await setup();
  const p0={...fixture.players[0],name:'One'},p1={...fixture.players[1],name:'Two'};
  assert.equal((await call(owner,'sync',{since:1,changes:[{k:'p',id:p0.id,base:1,pos:0,data:p0}]})).revision,2);
  const stale=await call(owner,'sync',{since:1,changes:[{k:'p',id:p0.id,base:1,pos:0,data:{...p0,name:'Late'}},{k:'p',id:p1.id,base:1,pos:1,data:p1}]});
  assert.equal(stale.ok,false);assert.equal(stale.code,'CONFLICT');assert.deepEqual(stale.conflicts,[{k:'p',id:p0.id}]);
  assert.equal((await readState(env.DB,club.id)).players[1].name,fixture.players[1].name,'nothing from a refused save is written');
  assert.equal((await call(owner,'sync',{since:2,changes:[{k:'p',id:p1.id,base:1,pos:1,data:p1}]})).revision,3,'another device’s change to a different record is no conflict');
  // Each record is validated, and what it names must be in the club.
  await assert.rejects(()=>call(owner,'sync',{since:3,changes:[{k:'p',id:'x1',base:0,pos:20,data:{id:'x1',name:'',phone:'',specialty:'Batter'}}]}),code('INVALID'));
  await assert.rejects(()=>call(owner,'sync',{since:3,changes:[{k:'t',id:'t9',base:0,pos:5,data:{id:'t9',name:'Ghosts',shortName:'GH',color:'167D62',playerIDs:['nobody']}}]}),code('INVALID'));
  const p9={id:'p9',name:'New player',phone:'',specialty:'Batter'};
  assert.equal((await call(owner,'sync',{since:3,changes:[{k:'p',id:p9.id,base:0,pos:12,data:p9},{k:'t',id:'t9',base:0,pos:5,data:{id:'t9',name:'New side',shortName:'NS',color:'167D62',playerIDs:['p9',fixture.players[0].id]}}]})).revision,4,'a player and a team naming them, in one save');
  await assert.rejects(()=>call(owner,'sync',{since:4,changes:[{k:'p',id:p9.id,base:4,pos:12,del:1}]}),code('FORBIDDEN'),'players are edited, not deleted');
  // Scorers change only play.
  const scorer=(await call(owner,'createKey',{label:'Scorer',role:'scorer'})).key,m=fixture.matches[0];
  await assert.rejects(()=>handleAPI({action:'sync',key:scorer,since:4,changes:[{k:'p',id:p9.id,base:4,pos:12,data:{...p9,name:'X'}}]},env),code('FORBIDDEN'));
  await assert.rejects(()=>handleAPI({action:'sync',key:scorer,since:4,changes:[{k:'m',id:m.id,base:1,pos:0,data:{...m,title:'Renamed'}}]},env),code('FORBIDDEN'));
  await assert.rejects(()=>handleAPI({action:'sync',key:scorer,since:4,changes:[{k:'m',id:m.id,base:1,pos:0,del:1}]},env),code('FORBIDDEN'));
  // A deleted match leaves a marker, so other devices learn it is gone, and can be brought back.
  assert.equal((await call(owner,'sync',{since:4,changes:[{k:'m',id:m.id,base:1,pos:0,del:1}]})).revision,5);
  const gone=await call(owner,'sync',{since:4});assert.deepEqual(gone.records,[{k:'m',id:m.id,rev:5,pos:0,del:1}]);
  assert.equal((await call(owner,'sync',{since:5,changes:[{k:'m',id:m.id,base:5,pos:0,data:m}]})).revision,6);
  assert.equal((await readState(env.DB,club.id)).matches.length,1);
});
test('one device scores a match: balls go up as deltas, undo sends only the cut, and another device must take over',async()=>{
  const {env,owner,club,call}=await setup(),sql=env.DB.sql,m=newLive();
  const scorer=(await call(owner,'createKey',{label:'Scorer',role:'scorer'})).key;
  const asA=extra=>handleAPI({action:'sync',key:owner,club:club.id,device:PHONE_A,...extra},env);
  const asB=extra=>handleAPI({action:'sync',key:scorer,device:PHONE_B,...extra},env);
  assert.equal((await asA({since:1,changes:[{k:'m',id:m.id,base:0,pos:-1,data:m}]})).revision,2);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM match_scorers').get().n,0,'creating a match holds nothing');
  // Starting the innings holds the match for this device.
  let server=clone(m);begin(m);
  let r=await asA({since:2,changes:[{k:'m',id:m.id,base:2,pos:-1,d:S.delta(m,S.shape(server))}]});
  assert.equal(r.revision,3);assert.deepEqual(Object.values(r.scoring).map(s=>[s.here,s.you]),[[true,true]]);
  // New balls: only they are sent, and only one record row is written.
  server=clone(m);for(let n=0;n<5;n++)ball(m,n%3);
  const d=S.delta(m,S.shape(server));assert.equal(d.i[0].e.length,5);assert.equal(d.i[0].from,server.innings[0].events.length);
  sql.exec('CREATE TEMP TABLE writes (n INTEGER); CREATE TEMP TRIGGER count_writes AFTER UPDATE ON club_records BEGIN INSERT INTO writes VALUES (1); END;');
  assert.equal((await asA({since:3,changes:[{k:'m',id:m.id,base:3,pos:-1,d}]})).revision,4);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM temp.writes').get().n,1);
  assert.deepEqual((await readState(env.DB,club.id)).matches.find(x=>x.id===m.id),m);
  assert.equal(sql.prepare("SELECT typeof(data) AS t FROM club_records WHERE id = ?").get(m.id).t,'text','a match being scored stays plain text');
  // Undo two balls: no balls go up, only where to cut back to.
  const atFour=clone(m);E.undo(m);E.undo(m);
  const u=S.delta(m,S.shape(atFour));assert.deepEqual(u.i[0].e,[]);
  assert.equal((await asA({since:4,changes:[{k:'m',id:m.id,base:4,pos:-1,d:u}]})).revision,5);
  assert.deepEqual((await readState(env.DB,club.id)).matches.find(x=>x.id===m.id),m);
  // Someone following the match gets only the balls their copy lacks (here: none, just the cut).
  const follow=await handleAPI({action:'sync',key:scorer,device:PHONE_C,since:4,have:{[m.id]:S.shape(atFour)}},env);
  const rec=follow.records.find(x=>x.id===m.id);assert.ok(rec.d);assert.deepEqual(rec.d.i[0].e,[]);
  const rebuilt=S.apply(atFour,rec.d);assert.equal(JSON.stringify(rebuilt),JSON.stringify(m));
  // Another device cannot score it while this one holds it.
  const theirs=clone(m);ball(theirs,4);
  r=await asB({since:5,changes:[{k:'m',id:m.id,base:5,pos:-1,data:theirs}]});
  assert.equal(r.ok,false);assert.equal(r.code,'SCORING_ELSEWHERE');assert.deepEqual(r.matches,[m.id]);assert.deepEqual([r.scoring[m.id].here,r.scoring[m.id].you],[false,false]);
  // Until it takes over: then the first device is the one refused.
  const t=await handleAPI({action:'takeScoring',key:scorer,device:PHONE_B,match:m.id},env);assert.equal(t.scoring[m.id].here,true);
  r=await asB({since:6,changes:[{k:'m',id:m.id,base:5,pos:-1,data:theirs}]});assert.equal(r.revision,7);
  const quiet=await asA({since:5});assert.deepEqual([quiet.scoring[m.id].here,quiet.scoring[m.id].you],[false,false],'the first device hears it on its next check');
  ball(m,6);assert.equal((await asA({since:7,changes:[{k:'m',id:m.id,base:7,pos:-1,data:m}]})).code,'SCORING_ELSEWHERE');
  // When the match ends nobody holds it, and it is compressed.
  playOut(theirs);
  r=await asB({since:7,changes:[{k:'m',id:m.id,base:7,pos:-1,data:theirs}]});assert.equal(r.revision,8);assert.deepEqual(r.scoring,{});
  assert.equal(sql.prepare("SELECT typeof(data) AS t FROM club_records WHERE id = ?").get(m.id).t,'blob');
  const viewer=(await call(owner,'createKey',{label:'P',role:'player'})).key;
  await assert.rejects(()=>handleAPI({action:'takeScoring',key:viewer,match:m.id},env),code('FORBIDDEN'));
});
test('a public score page asks only for what changed, and works out live impact and the win chart from what it was sent',async()=>{
  const {env,owner,club,call}=await setup(),DB=env.DB,m=newLive();begin(m);for(let n=0;n<7;n++)ball(m,n%5);
  const asA=extra=>handleAPI({action:'sync',key:owner,club:club.id,device:PHONE_A,...extra},env);
  await asA({since:1,changes:[{k:'m',id:m.id,base:0,pos:-1,data:m}]});
  const first=await publicPayload(env,club.slug,m.id,m.shareToken,{v2:true});
  assert.ok(first.rev&&first.ratings&&first.players.length);assert.equal(first.winCurve,undefined);assert.equal(first.match.shareToken,undefined);
  // Nothing new: one query, two rows.
  DB.log.length=0;
  assert.deepEqual(Object.keys(await publicPayload(env,club.slug,m.id,m.shareToken,{v2:true,rev:first.rev,have:S.shape(first.match)})).sort(),['rev','unchanged','updatedAt']);
  assert.equal(DB.log.length,1);
  // Two more balls: just those.
  const server=clone(m);ball(m,4);ball(m,1);
  await asA({since:2,changes:[{k:'m',id:m.id,base:2,pos:-1,d:S.delta(m,S.shape(server))}]});
  DB.log.length=0;
  const next=await publicPayload(env,club.slug,m.id,m.shareToken,{v2:true,rev:first.rev,have:S.shape(first.match)});
  assert.equal(next.delta.i[0].e.length,2);assert.ok(!DB.log.some(q=>/club_stats/.test(q)),'the context is not read again');
  const shown=S.apply(first.match,next.delta);assert.equal(JSON.stringify(shown),JSON.stringify(publicMatch_(m)));
  // What the page works out matches what the server works out for older pages.
  const old=await publicPayload(env,club.slug,m.id,m.shareToken),names=Object.fromEntries(first.players.map(p=>[p.id,p.name]));
  const impacts=impacts_(shown,first.ratings);impacts.forEach(i=>{i.explanation=explanation_(i,shown,names,first.ratings);});
  assert.deepEqual(impacts,old.analysis.impacts);assert.deepEqual(winCurve_(shown,first.before||first.ratings),old.winCurve);
  // A renamed player changes the context: the next refresh is whole.
  const p={...fixture.players[0],name:'Renamed'};await call(owner,'sync',{since:3,changes:[{k:'p',id:p.id,base:1,pos:0,data:p}]});
  const whole=await publicPayload(env,club.slug,m.id,m.shareToken,{v2:true,rev:first.rev,have:S.shape(shown)});
  assert.ok(whole.match&&!whole.delta);assert.ok(whole.players.some(x=>x.name==='Renamed'));
});
test('stats are worked out once per result and sent as numbers; a newly finished match is added on its own, as a whole replay would',async()=>{
  const {env,owner,club,call}=await setup(),DB=env.DB,done=fixture.matches[0],pid=fixture.players[0].id;
  const unzip=x=>JSON.parse(x.j||gunzipSync(Buffer.from(x.z,'base64')));
  const ask=async(since,stats,extra)=>{const r=await call(owner,'sync',{since,stats,...extra});return {r,s:r.stats||{}};};
  let {s}=await ask(1,{'':'',['m:'+done.id]:'',['p:'+pid]:''}),file=unzip(s['']);
  const season=season_(await readState(DB,club.id)),close=(a,b)=>Math.abs(a-b)<0.001;
  assert.ok(Object.entries(season.ratings).every(([id,r])=>!file.ratings[id]?!r.matches:close(file.ratings[id].career,r.career)),'the same ratings as the season replay');
  const round=v=>JSON.parse(JSON.stringify(v,(k,x)=>typeof x==='number'&&!Number.isInteger(x)?Math.round(x*1000)/1000:x));
  assert.deepEqual(file.career[pid],round(E.careerStats([done],pid)));
  const a=unzip(s['m:'+done.id]),h=unzip(s['p:'+pid]);
  assert.deepEqual(a.awards.map(x=>x.key),E.awards(done,season.matches[done.id].impacts).map(x=>x.key));
  assert.deepEqual([h.length,h[0].m,h[0].s],[1,done.id,E.statLine(done,pid)]);
  // Asked again with the same hashes: nothing, or just the hash back.
  const hashes={'':s[''].h,['m:'+done.id]:s['m:'+done.id].h,['p:'+pid]:s['p:'+pid].h};
  ({s}=await ask(1,hashes));assert.deepEqual(s,{['m:'+done.id]:{h:hashes['m:'+done.id]},['p:'+pid]:{h:hashes['p:'+pid]}});
  DB.log.length=0;const quiet=await call(owner,'sync',{since:1,stats:{'':hashes['']}});
  assert.equal(quiet.stats,undefined);assert.ok(!DB.log.some(q=>/club_records|club_stats/.test(q)),'nothing read when nothing changed');
  // A match finished later: the save works it in, and only it.
  const m=newLive();m.date=done.date+86400;playOut(m);
  DB.log.length=0;
  const saved=await call(owner,'sync',{since:1,changes:[{k:'m',id:m.id,base:0,pos:-1,data:m}],stats:{'':hashes['']}});
  assert.ok(saved.stats[''].h!==hashes['']);assert.equal(saved.stats['m:'+m.id],undefined,'only rows asked for are sent');
  const ballsRead=DB.log.filter(q=>q.startsWith('SELECT id, data FROM club_records'));
  assert.deepEqual(ballsRead.map(q=>q.match(/IN \((.*)\)/)[1]),['?'],'only the new match is read: the earlier one is not replayed');
  const resumed=unzip(saved.stats['']);
  DB.sql.exec("DELETE FROM club_stats WHERE key = '#'; UPDATE clubs SET stats_revision = -1");
  ({s}=await ask(2,{'':'',['m:'+m.id]:''}));assert.deepEqual(unzip(s['']),resumed,'the same as a whole replay');assert.equal(s[''].h,saved.stats[''].h);
  // Removing it takes it out of the stats again.
  assert.equal((await call(owner,'sync',{since:2,changes:[{k:'m',id:m.id,base:2,pos:-1,del:1}]})).revision,3);
  ({s}=await ask(3,{'':'',['m:'+m.id]:''}));assert.deepEqual(unzip(s['']),file);assert.deepEqual(s['m:'+m.id],{h:''});
});
test('spectator payload and routing never expose private fields; old links without a club still open',async()=>{
  const {env,club}=await setup(),match=fixture.matches[0],p=await publicPayload(env,club.slug,match.id,match.shareToken),body=JSON.stringify(p);
  assert.ok(!body.includes('phone'));assert.ok(!body.includes('555 0100'));assert.ok(!body.includes('shareToken'));assert.ok(!body.includes('captain@gmail.com'));
  assert.equal(p.club.name,'Riverside Cricket Club');assert.ok(p.analysis.impacts.some(i=>i.explanation.includes('SR')));assert.ok(p.awards.length);
  const response=await worker.fetch(new Request('https://crease.example/public?club='+club.slug+'&match='+match.id+'&token='+match.shareToken+'&v=2'),env);
  assert.equal(response.status,200);const fetched=await response.json();assert.equal(fetched.match.id,match.id);
  const again=await worker.fetch(new Request('https://crease.example/public?club='+club.slug+'&match='+match.id+'&token='+match.shareToken+'&v=2&rev='+fetched.rev),env);
  assert.equal((await again.json()).unchanged,true);
  assert.equal((await worker.fetch(new Request('https://crease.example/public?club='+club.slug+'&match='+match.id+'&token='+'x'.repeat(64)+'&rev='+fetched.rev),env)).status,404,'a wrong token never hears "unchanged"');
  const legacy='https://crease.example/public?match='+match.id+'&token='+match.shareToken;
  assert.equal((await worker.fetch(new Request(legacy),env)).status,404,'no club and no LEGACY_CLUB: unavailable');
  env.LEGACY_CLUB=club.slug;assert.equal((await worker.fetch(new Request(legacy),env)).status,200);
  assert.equal((await worker.fetch(new Request('https://crease.example/public?club=another&match='+match.id+'&token='+match.shareToken),env)).status,404);
});
test('public HTML is hosted with restrictive headers, the bare address opens the app, and only POST reaches the API',async()=>{
  const {env,owner,club}=await setup();
  const html=await worker.fetch(new Request('https://crease.example/?club=x&match=test'),env);assert.equal(html.status,200);
  assert.ok(html.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  const text=await html.text();assert.ok(!text.includes('<?='));assert.ok(text.includes("fetch('/public?'"));assert.ok(text.includes("get('club')"));assert.ok(text.includes('BCCSync.apply'));
  const home=await worker.fetch(new Request('https://crease.example/'),env);assert.equal(home.status,302);assert.equal(home.headers.get('location'),'https://crease.example/app/');
  const api=await worker.fetch(new Request('https://crease.example/api',{method:'POST',body:JSON.stringify({action:'state',key:owner,club:club.slug})}),env);
  const answer=await api.json();assert.equal(answer.role,'owner');assert.equal(answer.club.slug,'riverside-cricket-club');
});
test('database roles and revocation enforce permissions and preserve phones',async()=>{
  const {env,owner,call}=await setup(),keys={};
  for(const role of ['admin','scorer','player'])keys[role]=(await call(owner,'createKey',{label:role,role})).key;
  const state=(await handleAPI({action:'state',key:keys.scorer},env)).state;assert.equal(state.players[0].phone,'');
  await assert.rejects(()=>handleAPI({action:'save',key:keys.player,state,expectedRevision:1},env),code('FORBIDDEN'));
  state.matches[0].innings[0].events[0].delivery.batRuns=1;
  assert.equal((await handleAPI({action:'save',key:keys.scorer,state,expectedRevision:1},env)).revision,2);
  assert.equal((await call(owner,'state')).state.players[0].phone,'+1 555 0100');
  for(const role of ['admin','scorer','player'])await assert.rejects(()=>handleAPI({action:'keys',key:keys[role]},env),code('FORBIDDEN'));
  const k=(await call(owner,'keys')).keys.find(k=>k.role==='player');await call(owner,'revokeKey',{keyID:k.id});
  await assert.rejects(()=>handleAPI({action:'state',key:keys.player},env),code('UNAUTHORIZED'));
});
test('rotating a public link revokes old access and scrubbing personal details removes them from public projection',async()=>{
  const {env,owner,club,call}=await setup(),state=(await call(owner,'state')).state,m=state.matches[0],oldToken=m.shareToken;
  m.shareToken='r'.repeat(64);state.players[0].name='Former player';state.players[0].phone='';
  await call(owner,'save',{state,expectedRevision:1});
  await assert.rejects(()=>publicPayload(env,club.slug,m.id,oldToken),code('NOT_FOUND'));
  const p=JSON.stringify(await publicPayload(env,club.slug,m.id,m.shareToken));assert.ok(p.includes('Former player'));assert.ok(!p.includes('Arjun Patel'));
});

test('anyone can sign in with Google, but a club opens only to its own members',async()=>{
  const {env,owner,club,call}=await setup();
  const outsider=await signIn(env,'100','outsider@gmail.com');
  const mine=await handleAPI({action:'clubs',key:outsider},env);assert.deepEqual(mine.clubs,[]);assert.equal(mine.canCreate,true);assert.equal(mine.platform,false);
  await assert.rejects(()=>call(outsider,'state'),code('NOT_MEMBER'));
  await assert.rejects(()=>call(outsider,'sync',{since:-1}),code('NOT_MEMBER'));
  await assert.rejects(()=>handleAPI({action:'state',key:outsider,club:club.slug},env),code('NOT_MEMBER'),'the club’s address does not open it either');
  await assert.rejects(()=>handleAPI({action:'state',key:outsider},env),code('NO_CLUB'));
  // An invitation is claimed by the first Google account that signs in with that email.
  await call(owner,'saveMember',{email:'Player@Gmail.com',role:'player'});
  const member=await signIn(env,'102','player@gmail.com');
  const list=await handleAPI({action:'clubs',key:member},env);assert.deepEqual(list.clubs.map(c=>[c.name,c.role]),[['Riverside Cricket Club','player']]);
  const seen=await call(member,'state');assert.equal(seen.state.matches.length,1);assert.equal(seen.state.players[0].phone,'');assert.equal(seen.accountEmail,'player@gmail.com');
  assert.ok(!JSON.stringify(seen.state).includes('captain@gmail.com'));
  assert.ok(!env.DB.sql.prepare('SELECT hash FROM sessions').all().some(s=>s.hash===member),'only hashes of sessions are stored');
  await assert.rejects(()=>call(member,'members'),code('FORBIDDEN'));
  await assert.rejects(()=>call(member,'sync',{since:1,changes:[{k:'p',id:fixture.players[0].id,base:1,pos:0,data:fixture.players[0]}]}),code('FORBIDDEN'));
  // Someone else who later gets that email address cannot take over the claimed invitation.
  const impostor=await signIn(env,'999','player@gmail.com');await assert.rejects(()=>call(impostor,'state'),code('NOT_MEMBER'));
});
test('clubs stay apart: keys, members and owners of one club can do nothing in another',async()=>{
  const {env,owner,club,call}=await setup();
  const rival=await signIn(env,'200','rival@gmail.com'),theirs=(await handleAPI({action:'createClub',key:rival,name:'Hill Town CC'},env)).club;
  const theirKey=(await handleAPI({action:'createKey',key:rival,club:theirs.id,label:'Scorer',role:'scorer'},env)).key;
  // A key opens its own club whatever club the request names.
  const viaKey=await handleAPI({action:'state',key:theirKey,club:club.id},env);assert.equal(viaKey.club.id,theirs.id);assert.deepEqual(viaKey.state.players,[]);
  assert.deepEqual((await handleAPI({action:'sync',key:theirKey,club:club.id,since:-1},env)).records,[]);
  await assert.rejects(()=>handleAPI({action:'state',key:owner,club:theirs.id},env),code('NOT_MEMBER'));
  await assert.rejects(()=>handleAPI({action:'keys',key:owner,club:theirs.id},env),code('NOT_MEMBER'));
  const ourKey=(await call(owner,'keys')).keys;assert.equal(ourKey.length,0);
  const theirKeyID=(await handleAPI({action:'keys',key:rival,club:theirs.id},env)).keys[0].id;
  await assert.rejects(()=>call(owner,'revokeKey',{keyID:theirKeyID}),code('NOT_FOUND'),'cannot revoke another club’s key');
  // Saving one club leaves the other untouched, even with the same record IDs.
  const s=(await call(owner,'state')).state;s.players[0].name='Renamed';await call(owner,'save',{state:s,expectedRevision:1});
  assert.deepEqual((await readState(env.DB,theirs.id)).players,[]);
  await assert.rejects(()=>handleAPI({action:'takeScoring',key:theirKey,match:fixture.matches[0].id},env),code('NOT_FOUND'));
  assert.deepEqual((await handleAPI({action:'clubs',key:owner},env)).clubs.map(c=>c.name),['Riverside Cricket Club']);
});
test('starting clubs: names, short names, unique addresses and a limit per account',async()=>{
  const env=environment(),a=await signIn(env,'1','a@gmail.com');
  const first=(await handleAPI({action:'createClub',key:a,name:'  Riverside   CC '},env)).club;
  assert.deepEqual([first.name,first.shortName,first.slug,first.role],['Riverside CC','RC','riverside-cc','owner']);
  const second=(await handleAPI({action:'createClub',key:a,name:'Riverside CC',shortName:'rcc2'},env)).club;
  assert.deepEqual([second.slug,second.shortName],['riverside-cc-2','RCC2']);
  assert.equal((await handleAPI({action:'createClub',key:a,name:'App'},env)).club.slug,'app-club','reserved addresses are avoided');
  await assert.rejects(()=>handleAPI({action:'createClub',key:a,name:'Fourth'},env),code('LIMIT'));
  assert.equal((await handleAPI({action:'clubs',key:a},env)).canCreate,false);
  const b=await signIn(env,'2','b@gmail.com');
  await assert.rejects(()=>handleAPI({action:'createClub',key:b,name:'X'},env),code('INVALID'));
  await assert.rejects(()=>handleAPI({action:'createClub',key:b,name:'Good name',shortName:'TOOLONG'},env),code('INVALID'));
  await assert.rejects(()=>handleAPI({action:'createClub',key:b,name:'Someone else’s',ownerEmail:'c@gmail.com'},env),code('FORBIDDEN'),'only the app owner sets up clubs for others');
  env.MAX_CLUBS='3';await assert.rejects(()=>handleAPI({action:'createClub',key:b,name:'Full house'},env),code('LIMIT'));
  // Access keys cannot start clubs.
  const k=(await handleAPI({action:'createKey',key:a,club:first.id,label:'Admin',role:'admin'},env)).key;
  await assert.rejects(()=>handleAPI({action:'createClub',key:k,name:'Via key'},env),code('FORBIDDEN'));
  assert.deepEqual((await handleAPI({action:'clubs',key:k},env)).clubs.map(c=>[c.slug,c.role]),[['riverside-cc','admin']]);
});
test('the app owner sees every club, sets owners, suspends and deletes, but cannot open a club’s data',async()=>{
  const {env,owner,club,call}=await setup(),boss=await signIn(env,'9','AppOwner@gmail.com');
  await assert.rejects(()=>handleAPI({action:'allClubs',key:owner},env),code('FORBIDDEN'));
  const all=(await handleAPI({action:'allClubs',key:boss},env)).clubs;
  assert.equal(all.length,1);assert.equal(all[0].owners,'captain@gmail.com');assert.equal(all[0].revision,1);assert.ok(all[0].bytes>100);
  assert.ok(!JSON.stringify(all).includes('555 0100')&&!JSON.stringify(all).includes('Arjun'),'no players or phone numbers');
  await assert.rejects(()=>handleAPI({action:'state',key:boss,club:club.id},env),code('NOT_MEMBER'));
  // Set up a club for someone: they own it from their first sign-in; the app owner is not a member.
  const made=await handleAPI({action:'createClub',key:boss,name:'Valley CC',ownerEmail:'valley@gmail.com'},env);
  assert.equal(made.club.role,null);await assert.rejects(()=>handleAPI({action:'state',key:boss,club:made.club.id},env),code('NOT_MEMBER'));
  const valley=await signIn(env,'30','valley@gmail.com');assert.equal((await handleAPI({action:'state',key:valley,club:made.club.slug},env)).role,'owner');
  // Make someone the sole owner: the previous owner becomes an admin.
  await handleAPI({action:'setClubOwner',key:boss,club:club.slug,email:'new@gmail.com',only:true},env);
  assert.equal((await call(owner,'state')).role,'admin');
  const fresh=await signIn(env,'31','new@gmail.com');assert.equal((await call(fresh,'state')).role,'owner');
  await assert.rejects(()=>handleAPI({action:'setClubOwner',key:owner,club:club.slug,email:'x@gmail.com'},env),code('FORBIDDEN'));
  await assert.rejects(()=>handleAPI({action:'setClubOwner',key:boss,club:club.slug,email:APP_OWNER},env),code('FORBIDDEN'),'the app owner cannot make themselves an owner');
  await assert.rejects(()=>handleAPI({action:'state',key:boss,club:'no-such-club'},env),e=>e.bccCode==='NOT_MEMBER'&&!/Riverside/.test(e.message),'unknown and other clubs look the same');
  // Suspended: nobody can open it and its score links stop; resuming brings it back.
  const key=(await call(fresh,'createKey',{label:'Players',role:'player'})).key;
  await handleAPI({action:'setClubStatus',key:boss,club:club.id,status:'suspended'},env);
  await assert.rejects(()=>call(fresh,'state'),code('SUSPENDED'));await assert.rejects(()=>handleAPI({action:'state',key},env),code('SUSPENDED'));
  await assert.rejects(()=>publicPayload(env,club.slug,fixture.matches[0].id,fixture.matches[0].shareToken),code('NOT_FOUND'));
  assert.equal((await handleAPI({action:'clubs',key:fresh},env)).clubs[0].status,'suspended');
  await handleAPI({action:'setClubStatus',key:boss,club:club.id,status:'active'},env);assert.equal((await handleAPI({action:'state',key},env)).role,'player');
  await publicPayload(env,club.slug,fixture.matches[0].id,fixture.matches[0].shareToken);
  // Deleting needs the club's address typed back, and removes every trace of the club.
  await assert.rejects(()=>handleAPI({action:'deleteClub',key:boss,club:club.id,confirm:'wrong'},env),code('INVALID'));
  await handleAPI({action:'deleteClub',key:boss,club:club.id,confirm:club.slug},env);
  for(const t of ['clubs','club_records','match_scorers','club_stats','access_keys','memberships','device_visits','push_subscriptions'])assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM '+t+(t==='clubs'?' WHERE id = ?':' WHERE club_id = ?')).get(club.id).n,0,t);
  await assert.rejects(()=>handleAPI({action:'state',key},env),code('UNAUTHORIZED'));
  assert.equal((await handleAPI({action:'allClubs',key:boss},env)).clubs.length,1);
});
test('a club always keeps an owner; owners can hand over and step down',async()=>{
  const {env,owner,call}=await setup(),me=(await call(owner,'members')).members[0];
  assert.equal(me.you,true);
  await assert.rejects(()=>call(owner,'saveMember',{email:'captain@gmail.com',role:'admin'}),code('FORBIDDEN'));
  await assert.rejects(()=>call(owner,'removeMember',{memberID:me.id}),code('FORBIDDEN'));
  await assert.rejects(()=>handleAPI({action:'deleteAccount',key:owner},env),code('FORBIDDEN'),'the only owner cannot delete their account');
  await call(owner,'saveMember',{email:'vice@gmail.com',role:'owner'});
  await call(owner,'saveMember',{email:'captain@gmail.com',role:'admin'});
  assert.equal((await call(owner,'state')).role,'admin');
  await assert.rejects(()=>call(owner,'keys'),code('FORBIDDEN'));
  const vice=await signIn(env,'5','vice@gmail.com');assert.equal((await call(vice,'members')).members.length,2);
  const key=(await call(vice,'createKey',{label:'Mine',role:'player'})).key,id=(await call(vice,'keys')).keys[0].id;
  await assert.rejects(()=>handleAPI({action:'revokeKey',key:key,keyID:id},env),code('FORBIDDEN'));
});
test('Google roles update immediately; disabled members, sign-out and account deletion revoke access',async()=>{
  const {env,owner,call}=await setup();
  await call(owner,'saveMember',{email:'admin@gmail.com',role:'admin'});
  const member=await signIn(env,'111','admin@gmail.com');
  await call(owner,'saveMember',{email:'admin@gmail.com',role:'scorer'});assert.equal((await call(member,'state')).role,'scorer');
  assert.equal((await call(member,'sync',{since:1})).role,'scorer','the quiet check carries the role too');
  await call(owner,'saveMember',{email:'admin@gmail.com',role:'scorer',disabled:true});
  await assert.rejects(()=>call(member,'state'),code('NOT_MEMBER'));assert.deepEqual((await handleAPI({action:'clubs',key:member},env)).clubs,[]);
  await call(owner,'saveMember',{email:'admin@gmail.com',role:'player'});assert.equal((await call(member,'state')).role,'player');
  await handleAPI({action:'signOut',key:member},env);await assert.rejects(()=>call(member,'state'),code('UNAUTHORIZED'));
  const again=await signIn(env,'111','admin@gmail.com');await handleAPI({action:'deleteAccount',key:again},env);
  assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM memberships WHERE email = ?').get('admin@gmail.com').n,0);
  assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM accounts WHERE email = ?').get('admin@gmail.com').n,0);
  await assert.rejects(()=>call(again,'state'),code('UNAUTHORIZED'));
});
test('Google sessions renew while used and expire only after 30 idle days',async()=>{
  const {env,owner,call}=await setup(),day=86400,now=()=>Math.floor(Date.now()/1000),expiry=()=>env.DB.sql.prepare('SELECT expires_at AS e FROM sessions').get().e;
  env.DB.sql.prepare('UPDATE sessions SET expires_at = ?').run(now()+2*day);
  assert.equal((await call(owner,'state')).ok,true);
  assert.ok(expiry()>now()+29.9*day,'a used session is pushed back to 30 days');
  assert.ok(Number.isInteger(expiry()),'times are whole seconds');
  env.DB.sql.prepare('UPDATE sessions SET expires_at = ?').run(now()-1);
  await assert.rejects(call(owner,'state'),/expired/);
});
test('device counts per key: on now, throttled writes, bad codes ignored, revocation forgets devices, one club at a time',async()=>{
  const {env,owner,call}=await setup();
  const guest=(await call(owner,'createKey',{label:'Club mates',role:'player'})).key,phoneA=PHONE_A,phoneB=PHONE_B;
  const fresh=await call(owner,'keys');assert.equal(fresh.keys[0].devices,0);assert.equal(fresh.devices.onNow,0);
  for(const device of [phoneA,phoneA,phoneB,'bad code',undefined])assert.equal((await handleAPI({action:'state',key:guest,device},env)).role,'player');
  await call(owner,'sync',{since:1,device:'c'.repeat(32)});
  // A save attempt counts as a visit too, even when the player key is refused.
  await assert.rejects(()=>handleAPI({action:'save',key:guest,device:'d'.repeat(32),state:{},expectedRevision:1},env),code('FORBIDDEN'));
  let list=await call(owner,'keys'),k=list.keys.find(k=>k.label==='Club mates');
  assert.equal(k.devices,3);assert.equal(k.onNow,3);assert.ok(k.lastSeen>Date.now()/1000-5);
  assert.equal(list.devices.onNow,4);assert.equal(list.devices.devices,4);
  assert.equal((await call(owner,'members')).members[0].devices,1);
  // Within 5 minutes a repeat visit writes nothing; after 10 minutes a device drops out of "on now" but still counts.
  env.DB.sql.prepare('UPDATE device_visits SET last_seen = last_seen - 200 WHERE device = ?').run(phoneA);
  const before=env.DB.sql.prepare('SELECT last_seen FROM device_visits WHERE device = ?').get(phoneA).last_seen;
  await handleAPI({action:'state',key:guest,device:phoneA},env);
  assert.equal(env.DB.sql.prepare('SELECT last_seen FROM device_visits WHERE device = ?').get(phoneA).last_seen,before);
  env.DB.sql.prepare('UPDATE device_visits SET last_seen = last_seen - 700 WHERE device = ?').run(phoneB);
  list=await call(owner,'keys');k=list.keys.find(k=>k.label==='Club mates');assert.equal(k.devices,3);assert.equal(k.onNow,2);
  await handleAPI({action:'state',key:guest,device:phoneB},env);
  list=await call(owner,'keys');assert.equal(list.keys.find(k=>k.label==='Club mates').onNow,3);
  // Another club's owner sees only their own devices.
  const other=(await handleAPI({action:'createClub',key:owner,name:'Second XI'},env)).club;
  assert.equal((await handleAPI({action:'keys',key:owner,club:other.id},env)).devices.devices,0);
  // Revoking the key deletes its device records.
  await call(owner,'revokeKey',{keyID:k.id});
  assert.equal(env.DB.sql.prepare("SELECT COUNT(*) AS n FROM device_visits WHERE source LIKE 'key:%'").get().n,0);
  assert.equal((await call(owner,'keys')).devices.devices,1);
});
test('device counting never breaks sign-in when its table is missing',async()=>{
  const {env,owner,call}=await setup();env.DB.sql.exec('DROP TABLE device_visits');
  assert.equal((await call(owner,'state',{device:'a'.repeat(32)})).role,'owner');
  const list=await call(owner,'keys');assert.equal(list.ok,true);assert.equal(list.devices,null);
});
test('notification subscriptions belong to one club',async()=>{
  const {env,owner,call}=await setup(),other=(await handleAPI({action:'createClub',key:owner,name:'Second XI'},env)).club;
  env.VAPID_JWK='{}';env.PUSH_ALLOW_ANY_ENDPOINT='1';
  const subscription={endpoint:'https://push.example/abc',keys:{p256dh:'B'.repeat(87),auth:'a'.repeat(22)}};
  await call(owner,'pushSubscribe',{subscription});await handleAPI({action:'pushSubscribe',key:owner,club:other.id,subscription},env);
  assert.equal(env.DB.sql.prepare('SELECT COUNT(*) AS n FROM push_subscriptions WHERE endpoint = ?').get(subscription.endpoint).n,2);
  await call(owner,'pushUnsubscribe',{endpoint:subscription.endpoint});
  assert.deepEqual(env.DB.sql.prepare('SELECT club_id FROM push_subscriptions').all().map(r=>r.club_id),[other.id]);
});

test('upgrading a one-club database keeps its data, keys, members, sessions, notifications and devices',async()=>{
  const DB=database(OLD_SCHEMA),sql=DB.sql,now=Date.now()/1000,ownerKey='o'.repeat(64),playerKey='p'.repeat(64),session='s'.repeat(64),ownerHash=await sha(ownerKey);
  sql.prepare("UPDATE club_meta SET revision = 7 WHERE id = 1").run();
  sql.prepare("UPDATE state_chunks SET data = ? WHERE generation = 'initial'").run(JSON.stringify({...fixture,revision:7}));
  sql.prepare('INSERT INTO access_keys (id,label,role,hash,created_at) VALUES (?,?,?,?,?)').run('k1','Club mates','player',await sha(playerKey),now-86400);
  sql.prepare('INSERT INTO google_members (id,email,google_sub,role,created_at) VALUES (?,?,?,?,?)').run('m1','captain@gmail.com','sub-1','owner',now);
  sql.prepare('INSERT INTO google_members (id,email,google_sub,role,created_at) VALUES (?,?,?,?,?)').run('m2','invited@gmail.com',null,'scorer',now);
  sql.prepare('INSERT INTO google_sessions (hash,member_id,expires_at) VALUES (?,?,?)').run(await sha(session),'m1',now+86400);
  sql.prepare('INSERT INTO push_subscriptions (endpoint,p256dh,auth,prefs,member,updated_at) VALUES (?,?,?,?,?,?)').run('https://push.example/1','x','y','{}','m1',now);
  sql.prepare('INSERT INTO device_visits (source,device,first_seen,last_seen) VALUES (?,?,?,?)').run('owner','d'.repeat(32),now,now);
  sql.prepare('INSERT INTO device_visits (source,device,first_seen,last_seen) VALUES (?,?,?,?)').run('key:k1','e'.repeat(32),now,now);
  // The club's data as the upgrade script reads it.
  const meta=sql.prepare('SELECT revision, generation FROM club_meta WHERE id = 1').get();
  const state={...JSON.parse(sql.prepare('SELECT data FROM state_chunks WHERE generation = ? ORDER BY position').all(meta.generation).map(r=>r.data).join('')),revision:meta.revision};
  const options={clubID:'club-1',slug:'bcc',name:'BCC',shortName:'BCC',ownerKeyID:'owner-key',ownerKeyHash:ownerHash};
  // Saved since it was read: the upgrade stops before changing anything.
  assert.throws(()=>sql.exec(migrationSQL({...options,state:{...state,revision:6}})),/malformed JSON/);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'club_meta'").get().n,1);
  sql.exec(migrationSQL({...options,state}));
  // The same tables and columns as a new database.
  const fresh=database().sql,columns=db=>Object.fromEntries(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map(t=>[t.name,db.prepare('PRAGMA table_info('+t.name+')').all().map(c=>[c.name,c.type,c.notnull,c.pk])]));
  assert.deepEqual(columns(sql),columns(fresh));
  assert.equal(sql.prepare("SELECT typeof(data) AS t FROM club_records WHERE kind = 2").get().t,'blob');
  assert.ok(sql.prepare('SELECT created_at AS c FROM access_keys').all().every(r=>Number.isInteger(r.c)));
  const env={DB,OWNER_EMAIL:APP_OWNER};
  const asOwner=await handleAPI({action:'state',key:ownerKey},env);assert.equal(asOwner.role,'owner');assert.equal(asOwner.club.slug,'bcc');assert.equal(asOwner.state.revision,7);assert.equal(asOwner.state.players[0].phone,'+1 555 0100');
  assert.deepEqual(asOwner.state,{...clone(fixture),revision:7});
  assert.equal((await handleAPI({action:'state',key:playerKey},env)).role,'player');
  assert.deepEqual((await handleAPI({action:'clubs',key:session},env)).clubs.map(c=>[c.slug,c.role]),[['bcc','owner']]);
  assert.equal((await handleAPI({action:'state',key:session,club:'bcc'},env)).role,'owner');
  const invited=await signIn(env,'sub-2','invited@gmail.com');assert.equal((await handleAPI({action:'state',key:invited,club:'bcc'},env)).role,'scorer');
  const keys=await handleAPI({action:'keys',key:session,club:'bcc'},env);
  assert.deepEqual(keys.keys.map(k=>[k.label,k.role,k.devices]),[['Club mates','player',1],['Owner key','owner',1]]);
  assert.equal(sql.prepare('SELECT club_id FROM push_subscriptions').get().club_id,'club-1');
  // Saving works on the upgraded club, and old score links open through LEGACY_CLUB.
  const s=asOwner.state;s.players[0].name='Renamed';assert.equal((await handleAPI({action:'save',key:ownerKey,state:s,expectedRevision:7},env)).revision,8);
  assert.equal((await handleAPI({action:'sync',key:ownerKey,since:7},env)).records.length,1);
  env.LEGACY_CLUB='bcc';assert.equal((await publicPayload(env,null,fixture.matches[0].id,fixture.matches[0].shareToken)).club.name,'BCC');
});
