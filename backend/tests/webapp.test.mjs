import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {validateState_} from '../worker/shared.mjs';
import worker from '../worker/index.mjs';
const require=createRequire(import.meta.url);
const E=require('../web/engine.js');
const clone=v=>JSON.parse(JSON.stringify(v));

function club(players=5,overs=3){
  const ps=[...Array(players*2)].map((_,n)=>({id:'P'+n,name:'Player '+n,phone:'',specialty:'All-rounder'}));
  const A={id:'TA',name:'Alpha',shortName:'ALP',color:'167D62',playerIDs:ps.slice(0,players).map(p=>p.id)};
  const B={id:'TB',name:'Bravo',shortName:'BRV',color:'167D62',playerIDs:ps.slice(players).map(p=>p.id)};
  const m=E.newMatch({title:'Test',venue:'Ground',oversLimit:overs,teamA:A,teamB:B,battingFirstTeamID:'TA',tossNote:'Alpha chose to bat'});
  return {state:{revision:0,players:ps,teams:[A,B],matches:[m]},m};
}
const inn=m=>E.currentInnings(m);
function rng(seed){return()=>{seed=(seed*1103515245+12345)&0x7fffffff;return seed/0x7fffffff;};}
// Plays a random but valid match through the engine, using every kind of scorer action.
function randomMatch(seed){
  const r=rng(seed),{state,m}=club(5,3),pick=a=>a[Math.floor(r()*a.length)];
  const begin=()=>{const i=m.innings.length,bat=i?'TB':'TA',bowl=i?'TA':'TB',b=E.roster(m,bat),w=E.roster(m,bowl);E.beginInnings(m,b[0],b[1],w[0]);E.changeKeeper(m,w[1]);};
  begin();
  for(let step=0;step<400&&m.status!=='completed';step++){
    if(m.status==='inningsBreak'||m.status==='scheduled'){begin();continue;} // undo can take back the start of an innings
    const i=inn(m);
    if(!i.strikerID||!i.nonStrikerID){const out=E.dismissedIDs(i),c=E.roster(m,i.battingTeamID).filter(p=>!out.has(p)&&p!==i.strikerID&&p!==i.nonStrikerID);if(!c.length){E.endInnings(m);continue;}E.selectBatter(m,pick(c),!i.strikerID);continue;}
    if(!i.bowlerID){const c=E.roster(m,i.bowlingTeamID).filter(p=>p!==E.lastOverBowlerID(i)&&p!==E.keeperID(i)&&!E.bowlingLimitReason(m,i,p));if(!c.length){E.endInnings(m);continue;}E.selectBowler(m,pick(c),r()<0.2);continue;}
    const x=r();
    try{
      if(x<0.5)E.score(m,{batRuns:pick([0,0,1,1,2,3,4,6])});
      else if(x<0.58)E.score(m,{extra:'wide',extraRuns:pick([1,1,2,5])});
      else if(x<0.64)E.score(m,{extra:'noBall',extraRuns:1,batRuns:pick([0,1,4])});
      else if(x<0.70)E.score(m,{extra:pick(['bye','legBye']),extraRuns:pick([1,2,4])});
      else if(x<0.78)E.score(m,{wicket:E.freeHit(i)?'runOut':pick(['bowled','caught','lbw']),dismissedPlayerID:i.strikerID,...(E.freeHit(i)?{batRuns:pick([0,1])}:{})});
      else if(x<0.82)E.score(m,{wicket:'runOut',dismissedPlayerID:pick([i.strikerID,i.nonStrikerID]),batRuns:pick([0,1,2])});
      else if(x<0.86)E.score(m,{batRuns:1,fielding:{playerID:pick(E.roster(m,i.bowlingTeamID)),kind:'stop',runsSaved:2}});
      else if(x<0.89)E.swapStrike(m);
      else if(x<0.91)E.retire(m,pick([i.strikerID,i.nonStrikerID]),r()<0.6);
      else if(x<0.93){const k=E.roster(m,i.bowlingTeamID).filter(p=>p!==i.bowlerID);E.changeKeeper(m,pick(k));}
      else if(x<0.96&&E.canUndo(m))E.undo(m);
      else E.score(m,{batRuns:0});
    }catch(e){if(!(e instanceof E.ScoringError))throw e;}
  }
  return {state,m};
}

test('engine output passes the server validator through random complete matches',()=>{
  for(let seed=1;seed<=150;seed++){const {state}=randomMatch(seed);assert.doesNotThrow(()=>validateState_(clone(state)),'seed '+seed);}
});
test('runs, strike rotation, over end, free hit and undo follow the iPhone rules',()=>{
  const {m}=club();E.beginInnings(m,'P0','P1','P5');
  E.score(m,{batRuns:1});assert.equal(inn(m).strikerID,'P1');
  E.score(m,{extra:'noBall',extraRuns:1});assert.ok(E.freeHit(inn(m)));
  assert.throws(()=>E.score(m,{wicket:'bowled',dismissedPlayerID:'P1'}),/free hit/);
  for(let n=0;n<5;n++)E.score(m,{batRuns:0});
  assert.equal(E.legalBalls(inn(m)),6);assert.equal(inn(m).bowlerID,null);assert.equal(inn(m).strikerID,'P0');
  assert.throws(()=>E.selectBowler(m,'P5'),/different bowler/);
  E.undo(m);assert.equal(inn(m).bowlerID,'P5');assert.equal(E.legalBalls(inn(m)),5);assert.equal(E.runs(inn(m)),2);
});
test('correcting a ball with the same delivery changes nothing, across random matches',()=>{
  let checked=0;
  for(let seed=1;seed<=200;seed++){
    const {m}=randomMatch(seed),i=inn(m);if(!i.events.length)continue;
    const first=E.firstFixable(i);
    for(let k=0;k<first;k++)assert.throws(()=>E.rescore(clone(m),i.events[k].id,clone(i.events[k].delivery)),/wicket or retirement came after/);
    for(const k of new Set([first,Math.floor((first+i.events.length)/2),i.events.length-1].filter(k=>k>=first&&k<i.events.length))){
      const copy=clone(m),e=copy.innings.at(-1).events[k];
      E.rescore(copy,e.id,clone(e.delivery));
      // Tactical credits are re-derived identically, so the whole match must be unchanged.
      assert.deepEqual(copy,m,'seed '+seed+' ball '+k);checked++;
    }
  }
  assert.ok(checked>250,'checked '+checked);
});
test('a 1 corrected to a 2 keeps the strike and fixes every later ball',()=>{
  const {state,m}=club();E.beginInnings(m,'P0','P1','P5');
  E.score(m,{batRuns:1});           // P0 takes a single (really a two)
  E.score(m,{batRuns:4});           // credited to P1 — really hit by P0
  E.score(m,{batRuns:0});
  const first=inn(m).events[0].id,ids=inn(m).events.map(e=>e.id),result=E.rescore(m,first,{batRuns:2});
  assert.equal(result.ball,'0.1');assert.equal(result.restrike,2);
  assert.deepEqual(inn(m).events.map(e=>e.strikerID),['P0','P0','P0']);
  assert.equal(E.batting(inn(m),'P0').runs,6);assert.equal(E.batting(inn(m),'P1').runs,0);assert.equal(E.runs(inn(m)),6);
  assert.deepEqual(inn(m).events.map(e=>e.id),ids);assert.equal(inn(m).strikerID,'P0');
  validateState_(clone(state));
});
test('corrections keep new batters, manual swaps, bowler changes and over boundaries',()=>{
  const {state,m}=club();E.beginInnings(m,'P0','P1','P5');
  E.score(m,{batRuns:0});E.score(m,{wicket:'bowled',dismissedPlayerID:'P0'});
  E.selectBatter(m,'P2',true);E.swapStrike(m);
  for(let n=0;n<4;n++)E.score(m,{batRuns:0});
  assert.equal(inn(m).bowlerID,null,'the over is complete');
  assert.throws(()=>E.rescore(clone(m),inn(m).events[0].id,{batRuns:1}),/wicket or retirement came after/);
  const before=clone(m),ball=inn(m).events[2].id;
  E.rescore(m,ball,{extra:'wide',extraRuns:1}); // a dot becomes a wide: the over now needs one more legal ball
  let i=inn(m);
  assert.equal(i.events[2].strikerID,'P1','manual swap after the new batter is kept');
  assert.equal(E.legalBalls(i),5);assert.equal(i.bowlerID,'P5','the same bowler finishes the reopened over');
  assert.equal(E.runs(i),E.runs(before.innings[0])+1);
  E.score(m,{batRuns:0});E.selectBowler(m,'P6');E.score(m,{batRuns:1});
  E.rescore(m,inn(m).events[1].id,{wicket:'lbw',dismissedPlayerID:'P0'});assert.equal(inn(m).events[1].delivery.wicket,'lbw','the wicket ball itself can be fixed');
  i=inn(m);assert.equal(E.legalBalls(i),7);assert.equal(i.events.at(-1).bowlerID,'P6');
  assert.ok(i.events.every(e=>e.strikerID!=='P0'||i.events.indexOf(e)<2));
  assert.doesNotThrow(()=>validateState_(clone(state)));
});
test('a correction that would move the end of an over already bowled past is refused, so the server never rejects the save',()=>{
  const {state,m}=club();E.beginInnings(m,'P0','P1','P5');
  for(let n=0;n<6;n++)E.score(m,{batRuns:0});
  E.selectBowler(m,'P6');for(let n=0;n<3;n++)E.score(m,{batRuns:0});
  const before=clone(m);
  // Dot → wide in over 1 would make P6's first ball the sixth ball of P5's over.
  assert.throws(()=>E.rescore(m,inn(m).events[2].id,{extra:'wide',extraRuns:1}),/moves the end of an over/);
  assert.deepEqual(m,before,'a refused correction changes nothing');
  // The same change in the over still being bowled is fine, and so is changing runs in an earlier over.
  E.rescore(m,inn(m).events[7].id,{extra:'wide',extraRuns:1});assert.equal(E.legalBalls(inn(m)),8);
  E.rescore(m,inn(m).events[2].id,{batRuns:4});assert.equal(E.runs(inn(m)),5);
  assert.doesNotThrow(()=>validateState_(clone(state)));
  // Wide → legal in an earlier over is refused too (the over would end one ball early).
  const {m:n}=club();E.beginInnings(n,'P0','P1','P5');
  E.score(n,{extra:'wide',extraRuns:1});for(let k=0;k<6;k++)E.score(n,{batRuns:0});
  E.selectBowler(n,'P6');E.score(n,{batRuns:0});
  assert.throws(()=>E.rescore(n,inn(n).events[0].id,{batRuns:0}),/moves the end of an over/);
});
test('undo takes back exactly the last thing: a ball, a retirement, a bowler change, a manual end, or the start of an innings',()=>{
  // Ended by hand: undo resumes the innings and keeps every ball.
  let {m}=club(5,3);E.beginInnings(m,'P0','P1','P5');
  for(let n=0;n<4;n++)E.score(m,{batRuns:1});
  E.endInnings(m);assert.equal(m.status,'inningsBreak');assert.equal(E.undoTarget(m).kind,'end');
  E.undo(m);assert.equal(m.status,'live');assert.equal(inn(m).events.length,4);
  // Ended by the rules (overs bowled): undo takes back the last ball.
  ({m}=club(5,1));E.beginInnings(m,'P0','P1','P5');for(let n=0;n<6;n++)E.score(m,{batRuns:1});
  assert.equal(m.status,'inningsBreak');assert.equal(E.undoTarget(m).kind,'ball');
  E.undo(m);assert.equal(m.status,'live');assert.equal(inn(m).events.length,5);E.score(m,{batRuns:1});
  // The start of the chase can be undone (wrong openers), without touching the first innings.
  E.beginInnings(m,'P5','P6','P0');assert.equal(E.undoTarget(m).kind,'start');
  const chase=clone(m);E.retire(m,'P5',true);assert.equal(E.undoTarget(m).kind,'retirement');
  E.undo(m);assert.deepEqual(m,chase,'undoing a retirement before the first ball of the chase leaves the rest alone');
  E.undo(m);assert.equal(m.status,'inningsBreak');assert.equal(m.innings.length,1);assert.equal(m.innings[0].events.length,6);
  // The start of the first innings too.
  ({m}=club());E.beginInnings(m,'P0','P1','P5');E.undo(m);assert.equal(m.status,'scheduled');assert.equal(m.innings.length,0);assert.equal(E.canUndo(m),false);
  // An injury replacement followed by a retirement: undo takes back the retirement first, then the replacement.
  ({m}=club());E.beginInnings(m,'P0','P1','P5');E.score(m,{batRuns:0});
  E.injuredBowler(m,'P6');const replaced=clone(m);E.retire(m,'P0',true);
  E.undo(m);assert.deepEqual(m,replaced);assert.equal(inn(m).bowlerID,'P6');
  E.undo(m);assert.equal(inn(m).bowlerID,'P5');assert.equal(inn(m).bowlerChanges,undefined);
  // And the other way round: retirement first, then the replacement.
  E.retire(m,'P0',true);const retired=clone(m);E.injuredBowler(m,'P6');
  E.undo(m);assert.deepEqual(m,retired);E.undo(m);assert.equal(inn(m).retirements.length,0);assert.equal(inn(m).strikerID,'P0');
});
test('fixing an over’s bowler respects the bowling limit and whoever kept wicket during that over',()=>{
  const {state,m}=club(11,20);E.beginInnings(m,'P0','P1','P11');
  const order=['P11','P12','P11','P12','P11','P12','P11','P12','P13'];
  order.forEach((b,o)=>{if(o)E.selectBowler(m,b);for(let n=0;n<6;n++)E.score(m,{batRuns:0});});
  const before=clone(m);
  assert.throws(()=>E.replaceOverBowler(clone(m),8,'P11'),/over the limit.*Maximum 4 overs/);
  E.replaceOverBowler(m,8,'P14');assert.doesNotThrow(()=>validateState_(clone(state)));
  assert.equal(E.bowling(inn(m),'P14').balls,6);assert.equal(E.bowling(before.innings[0],'P13').balls,6);
  // The keeper changed during the current over: the new keeper can't be given that over.
  const {m:k}=club();E.beginInnings(k,'P0','P1','P5');E.score(k,{batRuns:0});E.changeKeeper(k,'P7');E.score(k,{batRuns:0});
  assert.throws(()=>E.replaceOverBowler(clone(k),0,'P7'),/keeping wicket during this over/);
  E.replaceOverBowler(k,0,'P8');assert.equal(inn(k).bowlerID,'P8');
});
test('a small squad shares the overs so there is always someone to bowl; a full side keeps a fifth each',()=>{
  // Five-a-side, 5 overs: a fifth each (1 over) would leave nobody for the fifth over with one player keeping.
  const {state,m}=club(5,5);E.beginInnings(m,'P0','P1','P5');E.changeKeeper(m,'P9');
  assert.deepEqual(E.bowlingLimit(m),{base:1,extra:1});
  const can=()=>E.roster(m,'TB').filter(p=>{try{E.selectBowler(clone(m),p);return true;}catch(e){return false;}});
  for(let o=1;o<5;o++){for(let n=0;n<6;n++)E.score(m,{batRuns:0});const next=can();assert.ok(next.length,'someone can bowl over '+(o+1));E.selectBowler(m,next[0]);}
  for(let n=0;n<6;n++)E.score(m,{batRuns:0});assert.equal(m.status,'inningsBreak');
  assert.ok(Object.values(E.bowlerOvers(m.innings[0])).every(n=>n<=2));assert.doesNotThrow(()=>validateState_(clone(state)));
  // Eleven-a-side keeps cricket's rule exactly.
  assert.deepEqual(E.bowlingLimit(club(11,20).m),{base:4,extra:0});
  assert.deepEqual(E.bowlingLimit(club(11,22).m),{base:4,extra:2});
  assert.deepEqual(E.bowlingLimit(club(8,10).m),{base:2,extra:0});
  // Two-a-side, 4 overs: the two share them, two each.
  assert.deepEqual(E.bowlingLimit(club(2,4).m),{base:2,extra:0});
  // Under 5 overs it is one over each, for as many bowlers as it takes: an injured bowler can be replaced in the last over.
  const short=club(11,3).m;assert.deepEqual(E.bowlingLimit(short),{base:1,extra:0});
  E.beginInnings(short,'P0','P1','P11');for(let n=0;n<6;n++)E.score(short,{batRuns:0});E.selectBowler(short,'P12');for(let n=0;n<6;n++)E.score(short,{batRuns:0});
  E.selectBowler(short,'P13');E.score(short,{batRuns:0});E.injuredBowler(short,'P14');assert.equal(E.currentInnings(short).bowlerID,'P14');
  assert.throws(()=>E.injuredBowler(clone(short),'P11'),/Maximum 1 over per bowler/);
});
test('a correction that makes a later ball impossible is refused and changes nothing',()=>{
  const {m}=club(5,1);E.beginInnings(m,'P0','P1','P5');
  E.score(m,{extra:'wide',extraRuns:1});for(let n=0;n<5;n++)E.score(m,{batRuns:0});
  E.score(m,{wicket:'bowled',dismissedPlayerID:inn(m).strikerID});
  assert.equal(m.status,'inningsBreak');const before=clone(m);
  assert.throws(()=>E.rescore(m,inn(m).events[6].id,{extra:'noBall',extraRuns:1,wicket:'bowled',dismissedPlayerID:inn(m).events[6].strikerID}),/no longer fits.*no ball or free hit/);
  assert.deepEqual(m,before);
  // Wides before the last wicket are locked; after it, a wide turned legal would end the 1-over innings early.
  assert.throws(()=>E.rescore(clone(m),inn(m).events[0].id,{batRuns:0}),/wicket or retirement came after/);
  const {m:n}=club(5,1);E.beginInnings(n,'P0','P1','P5');
  E.score(n,{extra:'wide',extraRuns:1});for(let k=0;k<6;k++)E.score(n,{batRuns:0});
  assert.throws(()=>E.rescore(n,inn(n).events[0].id,{batRuns:0}),/innings would end at ball/);
  assert.throws(()=>E.rescore(clone(m),inn(m).events[2].id,{batRuns:2}),/wicket or retirement came after/);
});
test('the worker serves the web app with a strict policy beside the API',async()=>{
  const env={GOOGLE_WEB_CLIENT_ID:'123-abc.apps.googleusercontent.com"><script>'};
  const redirect=await worker.fetch(new Request('https://bcc.example/app'),env);assert.equal(redirect.status,301);
  const page=await worker.fetch(new Request('https://bcc.example/app/'),env),html=await page.text(),csp=page.headers.get('content-security-policy');
  assert.equal(page.status,200);assert.ok(csp.includes("script-src 'self' https://accounts.google.com/gsi/client"));assert.ok(csp.includes("frame-ancestors 'none'"));
  assert.ok(html.includes('content="123-abc.apps.googleusercontent.comscript"'),'client ID is reduced to safe characters');assert.ok(!html.includes('<script>alert'));
  const js=await worker.fetch(new Request('https://bcc.example/app/app.js'),env),body=await js.text();
  assert.match(js.headers.get('content-type'),/javascript/);assert.ok(body.includes('function season_(')&&body.includes('BCCEngine')&&body.includes('rescore'));
  for(const [path,type] of [['/app/sw.js',/javascript/],['/app/manifest.webmanifest',/manifest/],['/app/icon.png',/png/]]){const r=await worker.fetch(new Request('https://bcc.example'+path),env);assert.equal(r.status,200,path);assert.match(r.headers.get('content-type'),type);}
  assert.equal((await worker.fetch(new Request('https://bcc.example/app/missing'),env)).status,404);
});

test('bowling change is credited automatically from the 3rd over to a bowler starting a new spell',()=>{
  const {m}=club(6,20);E.beginInnings(m,'P0','P1','P6');
  const over=()=>{for(let n=0;n<6;n++)E.score(m,{batRuns:0});};
  over();E.selectBowler(m,'P7');over();
  assert.equal((inn(m).tacticalBowlingStarts||[]).length,0,'opening bowlers are not a change');
  E.selectBowler(m,'P6');over();
  assert.equal((inn(m).tacticalBowlingStarts||[]).length,0,'continuing a spell is not a change');
  E.selectBowler(m,'P8');E.score(m,{batRuns:1});
  assert.deepEqual(inn(m).tacticalBowlingStarts,[18]);
  assert.equal(inn(m).events[18].delivery.captainCredit.bowlingChange,true);
  for(let n=0;n<5;n++)E.score(m,{batRuns:0});
  E.selectBowler(m,'P6');E.score(m,{batRuns:0});
  assert.equal(inn(m).events[24].delivery.captainCredit,undefined,'P6 continues from the other end');
});

test('replace a wrong batter across the innings, and a wrong bowler for one over',()=>{
  const {state,m}=club(6,10);E.beginInnings(m,'P0','P1','P6');E.changeKeeper(m,'P11');
  const over=()=>{for(let n=0;n<6;n++)E.score(m,{batRuns:n%2});};
  over();E.selectBowler(m,'P7');E.score(m,{wicket:'bowled',dismissedPlayerID:inn(m).strikerID});E.selectBatter(m,'P2',true);
  for(let n=0;n<5;n++)E.score(m,{batRuns:0});
  const out=inn(m).events[6].delivery.dismissedPlayerID;
  E.replaceBatter(m,out,'P5');
  assert.ok(!E.battersSoFar(inn(m)).includes(out));assert.equal(inn(m).events[6].delivery.dismissedPlayerID,'P5');
  assert.throws(()=>E.replaceBatter(m,'P5','P2'),/already batted/);
  assert.throws(()=>E.replaceBatter(m,'P5','P7'),/batting side/);
  E.selectBowler(m,'P6');over();E.selectBowler(m,'P8');E.score(m,{batRuns:0});
  assert.throws(()=>E.replaceOverBowler(m,1,'P6'),/two overs in a row/);
  assert.throws(()=>E.replaceOverBowler(m,1,'P11'),/keeping/);
  E.replaceOverBowler(m,2,'P9');
  assert.ok(inn(m).events.slice(12,18).every(e=>e.bowlerID==='P9'));
  assert.deepEqual(inn(m).tacticalBowlingStarts,[12,18],'over 3 by P9 is now a change; over 4 by P8 still is');
  assert.ok(inn(m).events.slice(12,18).every(e=>e.delivery.captainCredit&&e.delivery.captainCredit.bowlingChange));
  E.replaceOverBowler(m,3,'P10');assert.equal(inn(m).bowlerID,'P10','current over bowler follows');
  E.score(m,{batRuns:1});
  validateState_(state);
});

test('match awards: each award has a player and a short stat line',async()=>{
  const {season_}=await import('../worker/shared.mjs');
  for(let seed=1;seed<=30;seed++){
    const {state,m}=randomMatch(seed);if(m.status!=='completed')continue;
    const s=season_(state),list=E.awards(m,s.matches[m.id].impacts),keys=list.map(a=>a.key);
    assert.ok(keys.includes('mom')&&keys.includes('batter')&&keys.includes('bowler'),keys.join());
    if(E.winnerID(m))assert.ok(keys.includes('fighter'));
    const loser=E.winnerID(m)&&E.otherTeam(m,E.winnerID(m)),side=id=>E.roster(m,m.teamAID).includes(id)?m.teamAID:m.teamBID;
    for(const a of list){assert.ok(a.id&&typeof a.stats==='string');if(a.key==='fighter')assert.equal(side(a.id),loser);if(a.key==='mom'&&loser)assert.notEqual(side(a.id),loser);}
    assert.ok(list.filter(a=>a.key==='top').length<=4);
  }
  const {m}=club(6,2);E.beginInnings(m,'P0','P1','P6');
  [4,1,6,0,2,1].forEach(r=>E.score(m,{batRuns:r}));
  assert.equal(E.statLine(m,'P0'),'5*(2) 1×4s');assert.equal(E.statLine(m,'P1'),'9*(4) 1×6s');assert.equal(E.statLine(m,'P6'),'1-0-14-0');
  E.selectBowler(m,'P7');for(let n=0;n<6;n++)E.score(m,{batRuns:0});assert.equal(E.statLine(m,'P7'),'1-1-0-0');
});

test('impact follows the game situation: the same maiden counts clearly more in a close chase than once the chase is won, but a decided game still counts',async()=>{
  const {impacts_}=await import('../worker/shared.mjs');
  // 5 overs a side. First innings: 40. Chase: 2 overs, then P8 bowls a maiden (over 3).
  const play=chaseRuns=>{
    const {m}=club(6,5);E.beginInnings(m,'P0','P1','P6');
    for(let o=0;o<5;o++){if(o)E.selectBowler(m,['P6','P7','P8','P9','P10'][o]);[2,1,2,1,1,1].forEach(r=>E.score(m,{batRuns:r}));}
    if(m.status==='live')E.endInnings(m);
    E.beginInnings(m,'P6','P7','P0');
    for(let o=0;o<2;o++){if(o)E.selectBowler(m,'P1');chaseRuns.forEach(r=>E.score(m,{batRuns:r}));}
    E.selectBowler(m,'P2');for(let n=0;n<6;n++)E.score(m,{batRuns:0});
    return impacts_(m,{}).find(i=>i.id==='P2').bowling;
  };
  const close=play([1,1,1,1,1,1]), settled=play([6,6,6,1,0,0]);  // 12/0 vs 38/0 after 2 overs, chasing 41
  // Balls are weighted 0.5×–2× by the situation, so the gap is real but can never exceed 4×.
  assert.ok(close>1.5*settled&&settled>close/4&&settled>0,'close '+close+' settled '+settled);
});
test('an injured bowler is replaced mid-over; any other mid-over change is refused',()=>{
  const {state,m}=club(5,3),dot={batRuns:0,extra:'none',extraRuns:0,noBallByes:0};
  E.beginInnings(m,'P0','P1','P5');E.changeKeeper(m,'P9');
  assert.throws(()=>E.injuredBowler(m,'P6'),/No ball of this over/);
  E.score(m,dot);
  assert.throws(()=>E.selectBowler(m,'P6'),/end of an over/);
  assert.throws(()=>E.injuredBowler(m,'P9'),/keeping/);
  E.injuredBowler(m,'P6');E.undo(m);assert.equal(inn(m).bowlerID,'P5');assert.equal(inn(m).events.length,1);
  E.injuredBowler(m,'P6');for(let k=0;k<5;k++)E.score(m,dot);
  assert.equal(E.bowling(inn(m),'P5').overs,'0.1');assert.equal(E.bowling(inn(m),'P6').overs,'0.5');
  assert.match(E.statLine(m,'P6'),/0\.5-0-0-0/);assert.match(E.statLine(m,'P5'),/0\.1-0-0-0/);   // a shared over is nobody's maiden
  assert.equal(E.lastOverBowlerID(inn(m)),'P6');
  E.selectBowler(m,'P7');E.score(m,dot);
  assert.throws(()=>E.injuredBowler(m,'P6'),/previous over/);
  validateState_(clone(state));
  const forged=clone(state);forged.matches[0].innings[0].bowlerChanges=[];
  assert.throws(()=>validateState_(forged),/mid-over/);
  const sneaky=clone(state),ev=sneaky.matches[0].innings[0].events;ev[3].bowlerID='P8';
  assert.throws(()=>validateState_(sneaky),/mid-over/);
  // Fixing the wrong bowler of a shared over moves only that bowler's balls.
  E.replaceOverBowler(m,0,'P8');assert.equal(E.bowling(inn(m),'P8').overs,'0.1');assert.equal(E.bowling(inn(m),'P6').overs,'0.5');
  validateState_(clone(state));
});
test('bowling limit: a fifth of the overs each, the remainder as one extra over for that many bowlers',()=>{
  const over=(m,b)=>{E.selectBowler(m,b);for(let k=0;k<6;k++)E.score(m,{batRuns:0,extra:'none',extraRuns:0,noBallByes:0});};
  // 22 overs: two bowlers may bowl 5, everyone else 4.
  const {state,m}=club(6,22);E.beginInnings(m,'P0','P1','P6');E.changeKeeper(m,'P11');inn(m).bowlerID=null;
  for(let k=0;k<4;k++){over(m,'P6');over(m,'P7');}
  over(m,'P6');over(m,'P7');                       // the two 5-over spells
  for(let k=0;k<4;k++){over(m,'P8');over(m,'P9');}
  assert.throws(()=>E.selectBowler(m,'P6'),/Maximum 4 overs/);
  assert.throws(()=>E.selectBowler(m,'P8'),/Only 2 bowlers may bowl 5/);
  E.selectBowler(m,'P10');validateState_(clone(state));
  // 20 overs: 4 each, and the validator refuses a 5th.
  const t=club(6,20);E.beginInnings(t.m,'P0','P1','P6');E.changeKeeper(t.m,'P11');inn(t.m).bowlerID=null;
  for(let k=0;k<4;k++){over(t.m,'P6');over(t.m,'P7');}
  assert.throws(()=>E.selectBowler(t.m,'P6'),/Maximum 4 overs per bowler/);
  over(t.m,'P8');const forged=clone(t.state),ev=forged.matches[0].innings[0].events;ev.slice(-6).forEach(e=>e.bowlerID='P6');
  assert.throws(()=>validateState_(forged),/bowling limit/);
});
test('bowling is judged against expectation, and fielding counts only what was recorded',async()=>{
  const {impacts_,season_,seasonStart_}=await import('../worker/shared.mjs');
  // Across many 20-over matches, bowling impact nets to about zero per ball: wickets are paid against expectation
  // and the dot-ball bonus against how often dots came (before, bowlers gained on average every match).
  let bowl=0,balls=0,bowlRep=0,batRep=0;
  for(let seed=1;seed<=30;seed++){
    const r=rng(seed),pick=a=>a[Math.floor(r()*a.length)],{m}=club(11,20);
    [['TA','TB'],['TB','TA']].forEach(([bat,bw])=>{
      const b=E.roster(m,bat),w=E.roster(m,bw);E.beginInnings(m,b[0],b[1],w[0]);
      for(let o=0;o<20&&m.status==='live';o++){
        const i=inn(m);if(o)E.selectBowler(m,w[o%5]);
        for(let k=0;k<6&&m.status==='live';k++){
          if(!i.strikerID||!i.nonStrikerID){const out=E.dismissedIDs(i);E.selectBatter(m,b.find(p=>!out.has(p)&&p!==i.strikerID&&p!==i.nonStrikerID),!i.strikerID);}
          if(r()<0.05)E.score(m,{wicket:pick(['bowled','caught','lbw']),dismissedPlayerID:i.strikerID});else E.score(m,{batRuns:pick([0,0,0,0,1,1,1,1,2,4,6,0])});
        }
      }
      if(m.status==='live')E.endInnings(m);
    });
    impacts_(m,{}).forEach(i=>{bowl+=i.bowlingVsAverage;balls+=i.ballsBowled;bowlRep+=i.bowling;batRep+=i.batting;});
  }
  assert.ok(Math.abs(bowl/balls)<0.08,'bowling per ball against the average '+(bowl/balls).toFixed(3));
  // Against a replacement player both skills gain, by similar margins, so neither is favoured.
  assert.ok(bowlRep>0&&batRep>0&&Math.abs(batRep-bowlRep)<0.25*(batRep+bowlRep)/2,'over replacement: batting '+batRep.toFixed(0)+' bowling '+bowlRep.toFixed(0));
  // Fielding: a held catch lifts the rating, a drop lowers it, and a fielder with nothing recorded stays where they were.
  const play=kind=>{
    const {state,m}=club(6,5),dot={batRuns:0};E.beginInnings(m,'P0','P1','P6');
    E.score(m,kind==='drop'?{batRuns:0,fielding:{playerID:'P9',kind:'droppedCatch',runsSaved:0,runsCost:0}}:{wicket:'caught',dismissedPlayerID:'P0',fielding:{playerID:'P9',kind:'catchTaken',runsSaved:0,runsCost:0}});
    E.endInnings(m);E.beginInnings(m,'P6','P7','P0');E.score(m,dot);E.endInnings(m);
    const r=season_(state).ratings,start=seasonStart_([{id:'x'}]).ratings.x.fielding;
    assert.equal(r.P8.fielding,start,'no chance recorded leaves fielding alone');
    return r.P9.fielding-start;
  };
  const up=play('catch'),down=play('drop');
  assert.ok(up>0&&down<0,'catch '+up.toFixed(2)+' drop '+down.toFixed(2));
});

test('a catch credits the fielding captain automatically, and a brilliant catch counts for more',async()=>{
  const {impacts_,season_}=await import('../worker/shared.mjs');
  const play=kind=>{
    const {state,m}=club(6,5);m.teamBCaptainID='P7';E.beginInnings(m,'P0','P1','P6');
    E.score(m,{wicket:'caught',dismissedPlayerID:'P0',fielding:{playerID:'P9',kind,runsSaved:0,runsCost:0}});
    E.endInnings(m);E.beginInnings(m,'P6','P7','P0');E.score(m,{batRuns:0});E.endInnings(m);
    const imp=Object.fromEntries(impacts_(m,{}).map(i=>[i.id,i]));
    return {captain:imp.P7.captaincy,fielding:imp.P9.fielding,rating:season_(state).ratings.P9.fielding-50};
  };
  const normal=play('catchTaken'),brilliant=play('brilliantCatch');
  assert.ok(normal.captain>0&&brilliant.captain>0,'captain credit '+normal.captain.toFixed(2));
  assert.ok(brilliant.fielding>normal.fielding+2,'impact '+normal.fielding.toFixed(2)+' vs '+brilliant.fielding.toFixed(2));
  assert.ok(brilliant.rating>2*normal.rating,'rating '+normal.rating.toFixed(2)+' vs '+brilliant.rating.toFixed(2));
});

test('a bowling change credits the captain for its first two overs, wickets included',async()=>{
  const {impacts_}=await import('../worker/shared.mjs');
  const play=wicketInOver5=>{
    const {m}=club(6,6);m.teamBCaptainID='P11';E.beginInnings(m,'P0','P1','P6');
    ['P6','P7','P8','P9','P8'].forEach((b,o)=>{
      if(o)E.selectBowler(m,b);
      for(let k=0;k<6;k++){
        const i=inn(m);
        if(o===4&&k===0&&wicketInOver5)E.score(m,{wicket:'bowled',dismissedPlayerID:i.strikerID});else E.score(m,{batRuns:1});
        if(!inn(m).strikerID||!inn(m).nonStrikerID){const out=E.dismissedIDs(inn(m));E.selectBatter(m,['P2','P3','P4','P5'].find(p=>!out.has(p)&&p!==inn(m).strikerID&&p!==inn(m).nonStrikerID),!inn(m).strikerID);}
      }
    });
    return impacts_(m,{}).find(i=>i.id==='P11').captaincy;
  };
  const withWicket=play(true),without=play(false);
  assert.ok(withWicket>without+0.3,'captaincy '+without.toFixed(2)+' → '+withWicket.toFixed(2));
});

test('captaining moves the captaincy rating, not the career rating',async()=>{
  const {season_}=await import('../worker/shared.mjs');
  const {state,m}=club(6,6);m.teamBCaptainID='P11';m.teamACaptainID='P5';E.beginInnings(m,'P0','P1','P6');
  ['P6','P7','P8','P9','P8'].forEach((b,o)=>{
    if(m.status!=='live')return;
    if(o)E.selectBowler(m,b);
    for(let k=0;k<6;k++){
      const i=inn(m);
      if(o>=2&&k<2)E.score(m,{wicket:'caught',dismissedPlayerID:i.strikerID,fielding:{playerID:'P10',kind:'catchTaken',runsSaved:0,runsCost:0}});else E.score(m,{batRuns:0});
      if(m.status!=='live')break;
      if(!inn(m).strikerID||!inn(m).nonStrikerID){const out=E.dismissedIDs(inn(m)),next=['P2','P3','P4','P5'].find(p=>!out.has(p)&&p!==inn(m).strikerID&&p!==inn(m).nonStrikerID);if(!next){E.endInnings(m);break;}E.selectBatter(m,next,!inn(m).strikerID);}
    }
  });
  if(m.status==='live')E.endInnings(m);
  E.beginInnings(m,'P6','P7','P0');E.score(m,{batRuns:4});if(m.status==='live')E.endInnings(m);
  const S=season_(state),r=S.ratings,cap=S.matches[m.id].impacts.find(i=>i.id==='P11');
  assert.ok(r.P11.captained===1&&r.P11.captaincy>r.P11.careerStart,'captaincy '+r.P11.captaincy.toFixed(2));
  // Career leaves captaincy out: it is exactly what it would be had nobody captained.
  const plain=clone(state);delete plain.matches[0].teamACaptainID;delete plain.matches[0].teamBCaptainID;
  assert.ok(cap.captaincy>0&&Math.abs(r.P11.career-season_(plain).ratings.P11.career)<1e-9,'career with and without captaincy: '+r.P11.career.toFixed(3)+' v '+season_(plain).ratings.P11.career.toFixed(3));
  assert.ok(r.P10.captained===0&&r.P10.captaincy===35&&r.P10.careerStart===35,'non-captain unchanged at the start');
  // The career rating is one number that splits into batting, bowling and fielding parts that add back up to it.
  for(const[id,x] of Object.entries(r))if(x.matches)assert.ok(Math.abs(x.careerStart+x.careerBatting+x.careerBowling+x.careerFielding-x.career)<1e-9,id+' career parts add up');
  assert.ok(r.P10.careerFielding>0,'the catcher gains from fielding');
  assert.ok(r.P1.careerBowling===0&&r.P1.careerBatting!==0,'a batter who didn’t bowl gets nothing from bowling, good or bad');
  // Everyone starts as a 50/50 all-rounder; batting without bowling moves the player toward a batter, and vice versa.
  assert.ok(r.P1.bowlingShare<0.5&&r.P1.battingWeight===1&&r.P1.bowlingWeight<1,'batter: '+r.P1.bowlingShare.toFixed(2));
  assert.ok(r.P6.bowlingShare>0.5&&r.P6.bowlingWeight===1,'bowler: '+r.P6.bowlingShare.toFixed(2));
  // Play the same match again a day later. Ratings are running totals: a match better than the field never lowers one,
  // and a worse one never raises one, whatever the player did before.
  const twice=clone(state),again=clone(m);again.id=m.id+'-again';again.date=m.date+86400;twice.matches.push(again);
  const T=season_(twice),sign=v=>Math.abs(v)<1e-12?0:Math.sign(v);
  for(const mid of [m.id,again.id])for(const c of T.matches[mid].changes){
    const d=k=>c.after[k]-c.before[k];
    assert.ok(sign(d('career'))===sign(d('careerTotal')),c.id+' career moves with the match');
    assert.ok(sign(d('batting'))===sign(d('battingCredit'))&&sign(d('bowling'))===sign(d('bowlingCredit')),c.id+' batting and bowling move with the match');
    for(const k of ['career','batting','bowling','fielding','captaincy','form'])assert.ok(c.after[k]>=1&&c.after[k]<=99,c.id+' '+k+' two digits');
  }
  // The same innings again earns less extra: it is no longer above the player's own average. It still counts as good.
  const first=S.matches[m.id].impacts,second=T.matches[again.id].impacts;
  assert.ok(first.some(i=>i.battingStandout>0.05),'someone batted well');
  for(const i of first.filter(i=>i.battingStandout>0.05)){const j=second.find(x=>x.id===i.id);
    assert.ok(Math.abs(j.battingStandout-i.battingStandout)<1e-9&&j.battingCredit<i.battingCredit&&j.battingCredit>0,i.id+' credit '+i.battingCredit.toFixed(3)+' then '+j.battingCredit.toFixed(3));}
});

test('a captain is judged on how he used his bowlers, not on how good they are',async()=>{
  const {impacts_}=await import('../worker/shared.mjs');
  // Every bowler goes for four an over-ball: the attack is weak, but no change did worse than the rest of it.
  const {m}=club(6,6);m.teamBCaptainID='P11';E.beginInnings(m,'P0','P1','P6');
  ['P6','P7','P8','P9','P10','P8'].forEach((b,o)=>{ if(o)E.selectBowler(m,b); for(let k=0;k<6;k++)E.score(m,{batRuns:4}); });
  if(m.status==='live')E.endInnings(m);   // innings break: no result yet, so only the bowling changes count
  const cap=impacts_(m,{}).find(i=>i.id==='P11').captaincy;
  assert.ok(Math.abs(cap)<0.3,'captaincy '+cap.toFixed(2));
});

test('a dropped catch still credits the bowler who made the chance and the captain who set the field',async()=>{
  const {impacts_}=await import('../worker/shared.mjs');
  const play=drop=>{
    const {m}=club(6,5);m.teamBCaptainID='P11';E.beginInnings(m,'P0','P1','P6');
    for(let k=0;k<6;k++)E.score(m,k===2&&drop?{batRuns:0,fielding:{playerID:'P9',kind:'droppedCatch',runsSaved:0,runsCost:0}}:{batRuns:k%2});
    E.selectBowler(m,'P7');for(let k=0;k<6;k++)E.score(m,{batRuns:1});
    E.endInnings(m);E.beginInnings(m,'P6','P7','P0');E.score(m,{batRuns:0});E.endInnings(m);
    return Object.fromEntries(impacts_(m,{}).map(i=>[i.id,i]));
  };
  const withDrop=play(true),without=play(false);
  assert.ok(withDrop.P6.bowling>without.P6.bowling+1,'bowler '+without.P6.bowling.toFixed(2)+' → '+withDrop.P6.bowling.toFixed(2));
  assert.ok(withDrop.P11.captaincy>without.P11.captaincy,'captain '+without.P11.captaincy.toFixed(2)+' → '+withDrop.P11.captaincy.toFixed(2));
  assert.ok(withDrop.P9.fielding<0,'fielder still loses '+withDrop.P9.fielding.toFixed(2));
});

test('each match stands alone: the same captaincy earns the same impact whoever the opponent (the captaincy rating still weighs the opponent)',async()=>{
  const {impacts_}=await import('../worker/shared.mjs');
  const {m}=club(6,6);m.teamBCaptainID='P11';E.beginInnings(m,'P0','P1','P6');
  ['P6','P7','P8','P9','P8'].forEach((b,o)=>{
    if(m.status!=='live')return; if(o)E.selectBowler(m,b);
    for(let k=0;k<6&&m.status==='live';k++){
      const i=inn(m);
      if(o===2&&k===0)E.score(m,{wicket:'bowled',dismissedPlayerID:i.strikerID});else E.score(m,{batRuns:1});
      if(m.status==='live'&&(!inn(m).strikerID||!inn(m).nonStrikerID)){const out=E.dismissedIDs(inn(m));E.selectBatter(m,['P2','P3','P4','P5'].find(p=>!out.has(p)&&p!==inn(m).strikerID&&p!==inn(m).nonStrikerID),!inn(m).strikerID);}
    }
  });
  const rated=batting=>Object.fromEntries([...Array(12)].map((_,n)=>['P'+n,{batting,bowling:50,fielding:50,captaincy:50,captained:0,matches:5,career:50,form:50,mvpAwards:0}]));
  const strong=impacts_(m,rated(85)).find(i=>i.id==='P11'),weak=impacts_(m,rated(15)).find(i=>i.id==='P11');
  assert.ok(strong.captaincy>0&&Math.abs(strong.captaincy-weak.captaincy)<1e-9,'against strong '+strong.captaincy.toFixed(2)+', weak '+weak.captaincy.toFixed(2));
  // Batting and bowling impact don't depend on the players' ratings either.
  impacts_(m,rated(85)).forEach(i=>{const w=impacts_(m,rated(15)).find(x=>x.id===i.id);assert.ok(Math.abs(i.total-w.total)<1e-9,i.id+' total depends on ratings');});
});

test('the result counts for captains: a win earns clearly more than a loss costs',async()=>{
  const {impacts_}=await import('../worker/shared.mjs');
  const {m}=club(6,5);m.teamACaptainID='P0';m.teamBCaptainID='P11';E.beginInnings(m,'P0','P1','P6');
  for(let k=0;k<6;k++)E.score(m,{batRuns:1});E.endInnings(m);
  E.beginInnings(m,'P6','P7','P0');for(let k=0;k<6;k++)E.score(m,{batRuns:0});E.endInnings(m);   // Alpha (P0) wins by 6 runs
  const imp=Object.fromEntries(impacts_(m,{}).map(i=>[i.id,i]));
  assert.ok(Math.abs(imp.P0.captaincy-2.5)<0.01&&Math.abs(imp.P11.captaincy+1)<0.01,'win '+imp.P0.captaincy.toFixed(2)+', loss '+imp.P11.captaincy.toFixed(2));
});
test('fixes and undo stay consistent with injury replacements and retirements around them',()=>{
  const dots=(m,n)=>{for(let k=0;k<n;k++)E.score(m,{batRuns:0});};
  // A retirement, then the over's bowler is fixed: undoing the retirement must bring back the corrected bowler.
  let {state,m}=club(11,20);E.beginInnings(m,'P0','P1','P11');dots(m,2);
  E.retire(m,'P0',true);E.selectBatter(m,'P2',true);E.replaceOverBowler(m,0,'P12');
  E.undo(m);assert.equal(inn(m).bowlerID,'P12');assert.equal(inn(m).strikerID,'P0');dots(m,1);
  assert.doesNotThrow(()=>validateState_(clone(state)));
  // An injury replacement who hasn't bowled yet survives a correction to an earlier ball.
  ({state,m}=club(11,20));E.beginInnings(m,'P0','P1','P11');dots(m,3);
  E.injuredBowler(m,'P13');E.rescore(m,inn(m).events[1].id,{batRuns:4});
  assert.equal(inn(m).bowlerID,'P13');dots(m,3);assert.doesNotThrow(()=>validateState_(clone(state)));
  // ...and a correction that would move the over's end while that replacement is pending is refused.
  ({state,m}=club(11,20));E.beginInnings(m,'P0','P1','P11');dots(m,3);E.injuredBowler(m,'P13');
  assert.throws(()=>E.rescore(m,inn(m).events[1].id,{extra:'wide',extraRuns:1}),/Undo that replacement first/);
  // A replacement about to bowl counts towards the limit when another over is given to them (5 overs: one each).
  ({state,m}=club(11,5));E.beginInnings(m,'P0','P1','P11');dots(m,6);E.selectBowler(m,'P12');dots(m,1);E.injuredBowler(m,'P13');
  assert.throws(()=>E.replaceOverBowler(clone(m),0,'P13'),/over the limit/);
  // The replaced bowler takes the gloves, then the replacement is undone: he bowls again, so he isn't keeping.
  ({state,m}=club(11,20));E.beginInnings(m,'P0','P1','P11');dots(m,2);E.injuredBowler(m,'P13');E.changeKeeper(m,'P11');
  E.undo(m);assert.equal(inn(m).bowlerID,'P11');assert.notEqual(E.keeperID(inn(m)),'P11');
  // A bowler who went off injured can't be the "replacement" later in the same over; undo is how to put him back.
  ({state,m}=club(11,20));E.beginInnings(m,'P0','P1','P11');dots(m,2);E.injuredBowler(m,'P13');
  assert.throws(()=>E.injuredBowler(m,'P11'),/went off injured in this over/);
  // A neighbouring over shared after an injury: the finisher of the over before can't be given this one.
  ({state,m}=club(11,20));E.beginInnings(m,'P0','P1','P11');dots(m,3);E.injuredBowler(m,'P13');dots(m,3);E.selectBowler(m,'P12');dots(m,6);
  assert.throws(()=>E.replaceOverBowler(clone(m),1,'P13'),/two overs in a row/);
  // ...nor the over that has been assigned but not started yet.
  E.selectBowler(m,'P14');E.score(m,{batRuns:0});E.injuredBowler(m,'P15');for(let k=0;k<5;k++)E.score(m,{batRuns:0});E.selectBowler(m,'P16');
  assert.throws(()=>E.replaceOverBowler(clone(m),3,'P15'),/two overs in a row/);E.replaceOverBowler(m,3,'P17');assert.equal(inn(m).bowlerID,'P17');
  // Correcting the last ball of a finished over to a no ball reopens it for the same bowler, with no bowling-change credit.
  ({state,m}=club(11,20));E.beginInnings(m,'P0','P1','P11');dots(m,6);E.selectBowler(m,'P12');dots(m,6);E.selectBowler(m,'P13');
  E.rescore(m,inn(m).events[11].id,{extra:'noBall',extraRuns:1});
  assert.equal(inn(m).bowlerID,'P12');E.score(m,{batRuns:0});
  assert.equal(inn(m).events.at(-1).delivery.captainCredit,undefined);assert.equal(inn(m).bowlerID,null);
  assert.doesNotThrow(()=>validateState_(clone(state)));
  // The winning run and the last wicket on the same ball: still "by 1 wicket", never 0.
  ({state,m}=club(2,1));E.beginInnings(m,'P0','P1','P2');E.score(m,{batRuns:1});dots(m,5);
  E.beginInnings(m,'P2','P3','P0');E.score(m,{batRuns:1});E.score(m,{batRuns:1,wicket:'runOut',dismissedPlayerID:'P2'});
  assert.equal(m.status,'completed');assert.equal(E.result(m,id=>id),'TB won by 1 wicket');
});
test('a fielder’s stat line shows runs saved, so an award for fielding alone is never blank',()=>{
  const {m}=club();E.beginInnings(m,'P0','P1','P5');
  E.score(m,{batRuns:1,fielding:{playerID:'P7',kind:'stop',runsSaved:3}});E.score(m,{batRuns:0,fielding:{playerID:'P7',kind:'brilliantStop',runsSaved:1}});
  E.score(m,{batRuns:0,fielding:{playerID:'P8',kind:'stop',runsSaved:0}});
  E.score(m,{batRuns:0,fielding:{playerID:'P9',kind:'droppedCatch'}});
  assert.equal(E.statLine(m,'P7'),'4 saved');assert.equal(E.statLine(m,'P8'),'1 stop');assert.equal(E.statLine(m,'P9'),'1 dropped');assert.equal(E.statLine(m,'P6'),'');
});
test('Top performers are only players with positive impact',()=>{
  const {m}=club(5,1);E.beginInnings(m,'P0','P1','P5');for(let n=0;n<6;n++)E.score(m,{batRuns:1});
  E.beginInnings(m,'P5','P6','P0');for(let n=0;n<2;n++)E.score(m,{batRuns:4});
  const impacts=[{id:'P5',total:9,batting:9,bowling:0,fielding:0},{id:'P0',total:2,batting:2,bowling:0,fielding:0},{id:'P6',total:1,batting:1,bowling:0,fielding:0},{id:'P1',total:-3,batting:-3,bowling:0,fielding:0}];
  const top=E.awards(m,impacts).filter(a=>a.key==='top').map(a=>a.id);
  assert.ok(!top.includes('P1'),'a negative impact is never a top performance');
  // Captaincy credit neither qualifies a player nor ranks them above someone who did more with bat, ball or in the field.
  // (P6 never faced a ball: a fielding entry makes them eligible.)
  const x=(id,batting,captaincy,fielding=0)=>({id,total:batting+captaincy+fielding,batting,bowling:0,fielding,captaincy}),tops=list=>E.awards(m,list).filter(a=>a.key==='top').map(a=>a.id);
  assert.deepEqual(tops([x('P5',9,0),x('P0',4,0),x('P1',1,2),x('P6',1,0,0.5)]),['P6','P1'],'ranked without captaincy');
  assert.deepEqual(tops([x('P5',9,0),x('P0',4,0),x('P1',1,0),x('P6',-1.5,2,0.5)]),['P1'],'captaincy alone is not a top performance');
});
test('the toss and the squads can be changed after a match is created; captains stay fixed',()=>{
  const {state,m}=club(6,5),nm=id=>id==='TA'?'Alpha':'Bravo';
  m.teamACaptainID='P2';m.teamBCaptainID='P7';
  // Set up the day before: no toss yet. On the day Bravo win it and bat.
  m.tossNote='';assert.equal(E.toss(m,nm),null);
  E.setToss(m,'TB','bat',nm);assert.equal(m.battingFirstTeamID,'TB');assert.deepEqual(E.toss(m,nm),{winnerID:'TB',decision:'bat'});
  E.setToss(m,'TB','field',nm);assert.equal(m.battingFirstTeamID,'TA');assert.equal(m.tossNote,'Bravo won the toss and chose to field');
  assert.equal(E.setCaptain,undefined,'there is no way to change a captain after creation');
  // A player moves across and one drops out; a captain can't be dropped or moved.
  E.setSquads(m,['P0','P1','P2','P3','P4','P6'],['P7','P8','P9','P10','P11']);
  assert.ok(m.teamAPlayers.includes('P6'));assert.ok(!m.teamAPlayers.includes('P5'));assert.doesNotThrow(()=>validateState_(clone(state)));
  assert.throws(()=>E.setSquads(clone(m),['P0','P1','P3','P4'],['P7','P8','P9']),/captain has to stay/);
  assert.throws(()=>E.setSquads(clone(m),['P0','P1','P2'],['P2','P7','P8']),/both sides/);
  assert.throws(()=>E.setSquads(clone(m),['P2'],['P7','P8']),/between 2 and 30/);
  // Once play starts, the toss is fixed and anyone who has taken part stays put; others can still be added or removed.
  E.beginInnings(m,'P0','P1','P7');E.score(m,{batRuns:1});
  assert.throws(()=>E.setToss(m,'TA','bat',nm),/before the match starts/);
  assert.throws(()=>E.setSquads(clone(m),['P1','P2','P3','P4','P6'],['P7','P8','P9','P10','P11']),/has to stay in their side/);
  E.setSquads(m,['P0','P1','P2','P3','P4','P6','P5'],['P7','P8','P9','P10']);assert.equal(E.maxWickets(m),6);
  assert.equal(E.captain(m,'TA'),'P2');assert.doesNotThrow(()=>validateState_(clone(state)));
  // Undo back to before the first ball and the toss can be corrected again.
  E.undo(m);E.undo(m);assert.equal(m.status,'scheduled');E.setToss(m,'TA','bat',nm);assert.equal(m.battingFirstTeamID,'TA');
});
test('a squad change that would put overs already bowled over a small side’s limit is refused',()=>{
  // Three a side, 6 overs: two bowlers (one may keep) share them, 3 each. A fourth player would make it 2 each.
  const {state,m}=club(4,6);E.setSquads(m,['P0','P1','P2'],['P4','P5','P6']);
  E.beginInnings(m,'P0','P1','P4');
  for(let o=0;o<5;o++){if(o)E.selectBowler(m,o%2?'P5':'P4');for(let n=0;n<6;n++)E.score(m,{batRuns:0});}
  assert.equal(E.bowlerOvers(m.innings[0]).P4,3);
  assert.throws(()=>E.setSquads(clone(m),m.teamAPlayers,['P4','P5','P6','P7']),/bowling limit changes/);
  E.setSquads(m,['P0','P1','P2','P3'],m.teamBPlayers);assert.doesNotThrow(()=>validateState_(clone(state)));   // the batting side can still grow
});
test('a player’s whole record in a match can be moved to a squad-mate, at any time',()=>{
  const {state,m}=club(6,2),dots=n=>{for(let k=0;k<n;k++)E.score(m,{batRuns:0});};
  E.beginInnings(m,'P0','P1','P6');E.changeKeeper(m,'P8');
  E.score(m,{batRuns:4});E.score(m,{batRuns:1});E.score(m,{wicket:'caught',dismissedPlayerID:'P1',fielding:{playerID:'P9',kind:'catchTaken'}});
  E.selectBatter(m,'P2',true);dots(3);E.selectBowler(m,'P7');dots(6);
  E.beginInnings(m,'P6','P7','P0');E.score(m,{batRuns:1});E.score(m,{batRuns:6});
  assert.equal(m.status,'completed');const before=clone(m);
  // P0's batting (innings 1) and bowling (innings 2) were really P5's.
  E.transferRecord(m,'P0','P5');
  assert.equal(E.batting(m.innings[0],'P5').runs,5);assert.equal(E.batting(m.innings[0],'P0').balls,0);
  assert.equal(E.bowling(m.innings[1],'P5').balls,2);assert.equal(E.bowling(m.innings[1],'P5').runs,7);assert.equal(E.bowling(m.innings[1],'P0').balls,0);
  assert.ok(!E.participants(m).has('P0'));assert.equal(E.runs(m.innings[0]),E.runs(before.innings[0]));assert.equal(E.result(m,id=>id),E.result(before,id=>id));
  assert.doesNotThrow(()=>validateState_(clone(state)));
  E.setSquads(m,['P1','P2','P3','P4','P5'],m.teamBPlayers);   // now P0 can be taken out of the squad
  // The catch and the keeping move too.
  E.transferRecord(m,'P9','P10');assert.equal(m.innings[0].events[2].delivery.fielding.playerID,'P10');
  E.transferRecord(m,'P8','P11');assert.equal(E.keeperID(m.innings[0]),'P11');
  // Refused: both batted in the same innings; the same player bowling two overs in a row; bowling while keeping; other side.
  assert.throws(()=>E.transferRecord(clone(m),'P1','P2'),/Both players batted in the first innings/);
  assert.throws(()=>E.transferRecord(clone(m),'P6','P7'),/two overs in a row in the first innings/);
  assert.throws(()=>E.transferRecord(clone(m),'P6','P11'),/bowling and keeping wicket at the same time/);
  assert.throws(()=>E.transferRecord(clone(m),'P6','P1'),/same side/);
  assert.throws(()=>E.transferRecord(clone(m),'P3','P4'),/Nothing has been recorded/);
});
test('inningsBreakdown matches individual engine helpers in one pass',()=>{
  const {m}=club(6,2);E.beginInnings(m,'P0','P1','P6');
  // Over 1: 4 (legal 1), wide(2 -> strike swaps to P1), nb+bye(2 -> free hit), 0 (legal 2, clears free hit), bowled P1 (legal 3), 1 (legal 4), 0 (legal 5), 0 (legal 6)
  E.score(m,{batRuns:4});
  E.score(m,{extra:'wide',extraRuns:2});
  E.score(m,{extra:'noBall',extraRuns:1,noBallByes:2});
  E.score(m,{batRuns:0});
  E.score(m,{wicket:'bowled',dismissedPlayerID:'P1'});
  E.selectBatter(m,'P2',true);
  E.score(m,{batRuns:1});E.score(m,{batRuns:0});E.score(m,{batRuns:0});
  // Over 2: P7 bowls a maiden (6 dots)
  E.selectBowler(m,'P7');
  for(let k=0;k<6;k++)E.score(m,{batRuns:0});
  const inn=m.innings[0],bd=E.inningsBreakdown(inn);
  assert.equal(bd.runs,E.runs(inn));
  assert.equal(bd.wickets,E.wickets(inn));
  assert.equal(bd.legalBalls,E.legalBalls(inn));
  assert.equal(bd.extras.total,E.extras(inn));
  assert.deepEqual(bd.extras,{total:5,wd:2,nb:1,b:2,lb:0});
  assert.equal(bd.fow.length,1);assert.equal(bd.fow[0].runs,9);assert.equal(bd.fow[0].batterID,'P1');
  assert.equal(bd.partnerships.length,2);assert.equal(bd.partnerships[0].runs,9);assert.equal(bd.partnerships[1].runs,1);
  for(const b of bd.batters){const ref=E.batting(inn,b.id);assert.equal(b.runs,ref.runs);assert.equal(b.balls,ref.balls);assert.equal(b.fours,ref.fours);assert.equal(b.sixes,ref.sixes);}
  for(const w of bd.bowlers){const ref=E.bowling(inn,w.id);assert.equal(w.balls,ref.balls);assert.equal(w.runs,ref.runs);assert.equal(w.wickets,ref.wickets);}
  assert.equal(bd.bowlers.find(w=>w.id==='P7').maidens,1);
  assert.equal(bd.bowlers.find(w=>w.id==='P6').maidens,0);
});
