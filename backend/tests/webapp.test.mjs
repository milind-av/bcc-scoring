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
    if(m.status==='inningsBreak'){begin();continue;}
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
  const {m}=club();E.beginInnings(m,'P0','P1','P5');
  E.score(m,{batRuns:0});E.score(m,{wicket:'bowled',dismissedPlayerID:'P0'});
  E.selectBatter(m,'P2',true);E.swapStrike(m);
  for(let n=0;n<4;n++)E.score(m,{batRuns:0});
  E.selectBowler(m,'P6');E.score(m,{batRuns:1});
  assert.throws(()=>E.rescore(clone(m),inn(m).events[0].id,{batRuns:1}),/wicket or retirement came after/);
  const before=clone(m),ball=inn(m).events[2].id;
  E.rescore(m,ball,{extra:'wide',extraRuns:1}); // a dot becomes a wide: the over now needs one more legal ball
  const i=inn(m);
  assert.equal(i.events[2].strikerID,'P1','manual swap after the new batter is kept');
  E.rescore(m,i.events[1].id,{wicket:'lbw',dismissedPlayerID:'P0'});assert.equal(inn(m).events[1].delivery.wicket,'lbw','the wicket ball itself can be fixed');
  assert.equal(E.legalBalls(i),6);assert.equal(i.events.at(-1).bowlerID,'P6');
  assert.equal(E.runs(i),E.runs(before.innings[0])+1);
  assert.ok(i.events.every(e=>e.strikerID!=='P0'||i.events.indexOf(e)<2));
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

test('impact follows the game situation: the same maiden counts far more in a close chase than once the chase is won',async()=>{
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
  assert.ok(close>3*settled&&settled>0,'close '+close+' settled '+settled);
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
test('bowling and fielding are judged against expectation, so neither only goes up',async()=>{
  const {impacts_,season_}=await import('../worker/shared.mjs');
  // Across many 20-over matches, bowling impact nets to about zero per ball: wickets are paid against expectation
  // and the dot-ball bonus against how often dots came (before, bowlers gained on average every match).
  let bowl=0,balls=0;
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
    impacts_(m,{}).forEach(i=>{bowl+=i.bowling;balls+=i.ballsBowled;});
  }
  assert.ok(Math.abs(bowl/balls)<0.08,'bowling per ball '+(bowl/balls).toFixed(3));
  // Fielding: a held catch lifts the rating a little, a drop lowers it more.
  const play=kind=>{
    const {state,m}=club(6,5),dot={batRuns:0};E.beginInnings(m,'P0','P1','P6');
    E.score(m,kind==='drop'?{batRuns:0,fielding:{playerID:'P9',kind:'droppedCatch',runsSaved:0,runsCost:0}}:{wicket:'caught',dismissedPlayerID:'P0',fielding:{playerID:'P9',kind:'catchTaken',runsSaved:0,runsCost:0}});
    E.endInnings(m);E.beginInnings(m,'P6','P7','P0');E.score(m,dot);E.endInnings(m);
    return season_(state).ratings.P9.fielding-50;
  };
  const up=play('catch'),down=play('drop');
  assert.ok(up>0&&down<0&&-down>2*up,'catch '+up.toFixed(2)+' drop '+down.toFixed(2));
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

test('captaining counts: a captain who neither bats nor bowls still moves career, and gets a captaincy rating',async()=>{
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
  assert.ok(r.P11.captained===1&&r.P11.captaincy>50,'captaincy '+r.P11.captaincy.toFixed(2));
  // Captaining counts as 24 balls of evidence. At the old weight (6) this small match moved career much less.
  assert.ok(cap.captaincy>0&&r.P11.career-50>0.1,'career move '+(r.P11.career-50).toFixed(2));
  assert.ok(r.P10.captained===0&&r.P10.captaincy===50,'non-captain unchanged');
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

test('captaincy is weighed by the opponent: the same good captaincy counts more against strong batters',async()=>{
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
  const strong=impacts_(m,rated(85)).find(i=>i.id==='P11').captaincy,weak=impacts_(m,rated(15)).find(i=>i.id==='P11').captaincy;
  assert.ok(strong>0&&strong>weak*1.3,'against strong '+strong.toFixed(2)+', weak '+weak.toFixed(2));
});

test('the result counts for captains: a win earns clearly more than a loss costs',async()=>{
  const {impacts_}=await import('../worker/shared.mjs');
  const {m}=club(6,5);m.teamACaptainID='P0';m.teamBCaptainID='P11';E.beginInnings(m,'P0','P1','P6');
  for(let k=0;k<6;k++)E.score(m,{batRuns:1});E.endInnings(m);
  E.beginInnings(m,'P6','P7','P0');for(let k=0;k<6;k++)E.score(m,{batRuns:0});E.endInnings(m);   // Alpha (P0) wins by 6 runs
  const imp=Object.fromEntries(impacts_(m,{}).map(i=>[i.id,i]));
  assert.ok(Math.abs(imp.P0.captaincy-2.5)<0.01&&Math.abs(imp.P11.captaincy+1)<0.01,'win '+imp.P0.captaincy.toFixed(2)+', loss '+imp.P11.captaincy.toFixed(2));
});
