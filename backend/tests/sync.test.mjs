import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const S=require('../web/sync.js'),E=require('../web/engine.js'),fixture=require('../../scripts/fixture.cjs');
const clone=v=>structuredClone(v);
// One ball, choosing the next bowler at the start of an over.
function ball(m,runs){
  const i=E.currentInnings(m);
  if(!i.bowlerID)E.selectBowler(m,E.roster(m,i.bowlingTeamID).find(p=>p!==E.lastOverBowlerID(i)&&p!==E.keeperID(i)&&!E.bowlingLimitReason(m,i,p)),false);
  E.score(m,{batRuns:runs});
}
// A match being scored: the fixture's teams, a few balls in.
function live(balls=6){
  const [A,B]=fixture.teams,m=E.newMatch({title:'Friday',venue:'Ground',oversLimit:5,teamA:A,teamB:B,battingFirstTeamID:A.id});
  const bat=E.roster(m,A.id),bowl=E.roster(m,B.id);E.beginInnings(m,bat[0],bat[1],bowl[0]);
  for(let n=0;n<balls;n++)ball(m,n%4);
  return m;
}
// The receiving side rebuilds exactly the sender's match: same values and the same field order.
const same=(a,b)=>{assert.deepEqual(a,b);assert.equal(JSON.stringify(a),JSON.stringify(b));};

test('new balls: only the balls the other copy lacks are sent',()=>{
  const m=live(26),old=clone(m),have=S.shape(old);
  ball(m,4);ball(m,0);
  const d=S.delta(m,have);
  assert.equal(d.i[0].from,26);assert.equal(d.i[0].e.length,2);assert.equal(d.f.innings,null);assert.equal(d.i[0].f.events,null);
  same(S.apply(old,d),m);
  assert.ok(JSON.stringify(d).length<JSON.stringify(m).length/3,JSON.stringify(d).length+' of '+JSON.stringify(m).length);
});
test('undo of a few balls sends no balls, only where to cut back to; undo then new balls sends just the new ones',()=>{
  const m=live(10),old=clone(m),have=S.shape(old);
  E.undo(m);E.undo(m);E.undo(m);
  let d=S.delta(m,have);assert.equal(d.i[0].from,m.innings[0].events.length);assert.deepEqual(d.i[0].e,[]);same(S.apply(old,d),m);
  ball(m,6);ball(m,1);
  d=S.delta(m,have);assert.equal(d.i[0].from,7);assert.equal(d.i[0].e.length,2);same(S.apply(old,d),m);
});
test('a ball corrected further back resends from the nearest fingerprint before it, not the whole innings',()=>{
  const m=live(30),old=clone(m),have=S.shape(old);
  m.innings[0].events[20].delivery.batRuns=m.innings[0].events[20].delivery.batRuns===1?2:1;
  const d=S.delta(m,have);
  assert.ok(d.i[0].from<=20&&d.i[0].from>=14,'from '+d.i[0].from);assert.equal(d.i[0].e.length,30-d.i[0].from);
  same(S.apply(old,d),m);
});
test('a second innings, a copy with nothing, and a shape that matches nothing all rebuild correctly',()=>{
  const m=live(6),old=clone(m);
  E.endInnings(m);const [A,B]=fixture.teams;E.beginInnings(m,E.roster(m,B.id)[0],E.roster(m,B.id)[1],E.roster(m,A.id)[0]);ball(m,2);
  const d=S.delta(m,S.shape(old));assert.equal(d.i[0].from,6);assert.equal(d.i[0].e.length,0);assert.equal(d.i[1].from,0);same(S.apply(old,d),m);
  same(S.apply(null,S.delta(m,'')),m);
  same(S.apply(old,S.delta(m,'6.x.y.z')),m);
  same(S.apply(old,S.delta(m,'not a shape~~..')),m);
});
test('a delta that builds on balls a copy does not have is refused',()=>{
  const m=live(8),d=S.delta(m,S.shape(m));
  assert.equal(S.apply(live(2),d),null);
  assert.equal(S.apply(m,{f:{},i:[{f:{},from:-1,e:[]}]}),null);
  assert.equal(S.apply(m,null),null);
});
test('a shape is short and safe in a link',()=>{
  const m=live(29),s=S.shape(m);
  assert.match(s,/^[0-9a-z.~]+$/);assert.ok(s.length<300,'length '+s.length);
  assert.deepEqual(S.parse(s)[0].n,29);
});
