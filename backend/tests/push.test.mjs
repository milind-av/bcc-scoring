import test from 'node:test';
import assert from 'node:assert/strict';
import {encryptPayload, liveMessages, validSubscription, cleanPrefs} from '../worker/push.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const E=require('../web/engine.js');
const unb64u=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-s.length%4)%4)),c=>c.charCodeAt(0));
const b64u=b=>btoa(String.fromCharCode(...b)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

test('push encryption matches the RFC 8291 worked example byte for byte',async()=>{
  const asPublic=unb64u('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
  const jwk={kty:'EC',crv:'P-256',x:b64u(asPublic.slice(1,33)),y:b64u(asPublic.slice(33)),d:'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'};
  const privateKey=await crypto.subtle.importKey('jwk',jwk,{name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const publicKey=await crypto.subtle.importKey('raw',asPublic,{name:'ECDH',namedCurve:'P-256'},true,[]);
  const body=await encryptPayload('BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4','BTBZMqHH6r4Tts7J_aSIgg','When I grow up, I want to be a watermelon',{serverKeys:{privateKey,publicKey},salt:unb64u('DGv6ra1nlYgDCS1FRnbzlw')});
  assert.equal(b64u(body),'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

function club(overs=2){
  const ps=[...Array(12)].map((_,n)=>({id:'P'+n,name:'Player '+n,phone:'',specialty:'All-rounder'}));
  const A={id:'TA',name:'Alpha',shortName:'ALP',color:'C62828',playerIDs:ps.slice(0,6).map(p=>p.id)},B={id:'TB',name:'Bravo',shortName:'BRV',color:'FBFF00',playerIDs:ps.slice(6).map(p=>p.id)};
  const m=E.newMatch({title:'Weekly',venue:'Ground',oversLimit:overs,teamA:A,teamB:B,battingFirstTeamID:'TA',tossNote:'Alpha chose to bat'});
  return {state:{revision:0,players:ps,teams:[A,B],matches:[m]},m};
}
const snap=s=>JSON.parse(JSON.stringify(s));

test('notifications: start, wicket with batters and bowler figures, over summary, milestones, innings break, result',()=>{
  const {state,m}=club(2);
  let before=snap(state);E.beginInnings(m,'P0','P1','P6');
  let msgs=liveMessages(before,state);
  assert.deepEqual(msgs.map(x=>x.kind),['results']);assert.match(msgs[0].title,/Match started/);
  before=snap(state);E.score(m,{batRuns:4});E.score(m,{wicket:'caught',dismissedPlayerID:'P0',fielding:{playerID:'P7',kind:'catchTaken',runsSaved:0,runsCost:0}});
  msgs=liveMessages(before,state);
  const w=msgs.find(x=>x.kind==='wickets');
  assert.equal(w.title,'WICKET · ALP 4/1 (0.2 ov)');
  assert.match(w.body,/^Player 0 c Player 7 b Player 6 · 4\(2\)\nAt the crease: Player 1 0\*\(0\)\nPlayer 6 0.2-0-4-1$/);
  before=snap(state);E.selectBatter(m,'P2',true);[6,6,6,6].forEach(r=>E.score(m,{batRuns:r}));
  msgs=liveMessages(before,state);
  const over=msgs.find(x=>x.kind==='overs');
  assert.equal(over.title,'ALP 28/1 (1.0 ov)');
  assert.match(over.body,/^Over 1: 28 runs, 1 wkt · Player 6 1-0-28-1\n/);assert.match(over.body,/Player 2 24\*\(4\)/);
  assert.equal(over.tag,'bcc-'+m.id);assert.ok(over.topic&&over.topic.length<=32);
  // 50 for Player 2 in the next over
  before=snap(state);E.selectBowler(m,'P7');E.swapStrike(m);[6,6,6,6,6].forEach(r=>E.score(m,{batRuns:r}));
  msgs=liveMessages(before,state);
  assert.ok(msgs.some(x=>x.kind==='milestones'&&/Fifty for Player 2/.test(x.title)),JSON.stringify(msgs.map(x=>x.title)));
  before=snap(state);E.score(m,{batRuns:0});
  msgs=liveMessages(before,state);
  assert.ok(msgs.some(x=>x.kind==='results'&&/Innings break/.test(x.title)&&/need 59 to win/.test(x.body)),JSON.stringify(msgs));
  assert.ok(!msgs.some(x=>x.kind==='overs'),'no over update for the innings-ending over');
  before=snap(state);E.beginInnings(m,'P6','P7','P0');for(let n=0;n<6;n++)E.score(m,{batRuns:1});
  msgs=liveMessages(before,state);
  assert.match(msgs.find(x=>x.kind==='overs').body,/Need 53 off 6 balls$/);
  before=snap(state);E.selectBowler(m,'P1');for(let n=0;n<6;n++)E.score(m,{batRuns:0});
  msgs=liveMessages(before,state,()=>({id:'P2',stats:'50*(7)'}));
  const r=msgs.find(x=>x.kind==='results');
  assert.equal(r.title,'Alpha won by 52 runs');assert.match(r.body,/Player of the match: Player 2 \(50\*\(7\)\)/);
});

test('notifications stay quiet for imports, bulk uploads and corrections',()=>{
  const {state,m}=club(3);E.beginInnings(m,'P0','P1','P6');E.score(m,{batRuns:1});
  assert.equal(liveMessages({...snap(state),matches:[]},state).length,0,'a match that did not exist before');
  const before=snap(state);for(let n=0;n<14;n++){if(!E.currentInnings(m).bowlerID)E.selectBowler(m,n%12<6?'P7':'P8');E.score(m,{batRuns:0});}
  assert.equal(liveMessages(before,state).filter(x=>x.kind!=='overs').length,0);
  assert.equal(liveMessages(before,state).length,0,'more than 12 new balls at once');
  const fixed=snap(state);fixed.matches[0].innings[0].events[0].delivery.batRuns=4;
  assert.equal(liveMessages(state,fixed).length,0,'changing a ball already scored');
});

test('subscriptions must come from a browser push service, with well-formed keys',()=>{
  const keys={p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg'};
  assert.ok(validSubscription({endpoint:'https://fcm.googleapis.com/fcm/send/abc',keys},{}));
  assert.ok(validSubscription({endpoint:'https://web.push.apple.com/QGx',keys},{}));
  assert.ok(!validSubscription({endpoint:'https://evil.example.com/x',keys},{}));
  assert.ok(!validSubscription({endpoint:'http://fcm.googleapis.com/x',keys},{}));
  assert.ok(!validSubscription({endpoint:'https://fcm.googleapis.com/x',keys:{p256dh:'x',auth:'y'}},{}));
  assert.deepEqual(cleanPrefs({overs:false}),{overs:false,wickets:true,milestones:true,results:true});
});
