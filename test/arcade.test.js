const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
const {PredictionStore}=require('../predictions/store');
const {PointGames}=require('../predictions/games');
const {play,current}=require('../predictions/arcade');
const {pokerHand}=require('../predictions/arcadeRules');
const {recentGames}=require('../activity/history');

function table(t,game,sequence=[]){
 const db=new Database(':memory:');
 t.after(()=>db.close());
 const store=new PredictionStore(db);
 const games=new PointGames(store,{randomInt:()=>sequence.shift()??0});
 const act=(id,body=game==='slots'?{action:'start',stake:10,lines:10,perLine:1}:{action:'start',stake:10})=>play(games,game,'a',body,{operationKey:String(id),actorId:'a',now:id});
 return {store,act};
}
for(const [game,returned] of [['slots',350],['plinko',100]]){
 test(game+' pays once on retry and honors pause',t=>{
 const {store,act}=table(t,game);
 assert.equal(act(1).returned,returned);
 assert.equal(act(1).returned,returned);
 assert.equal(store.account('a').balance,990+returned);
 assert.equal(recentGames(store,game).length,1);
 store.setMetadata('paused','1');
 assert.throws(()=>act(2),/paused/);
 });
}
test('poker holds cards across reopen and rejects stale draws',t=>{
 const {store,act}=table(t,'poker');
 const round=act(1);
 assert.deepEqual(current(store,'poker','a'),round);
 assert.equal(store.assertAccounting(),true);
 assert.equal(store.loanStatus('a').wagered,'0');
 assert.throws(()=>act(2),/current hand/);
 const draw={action:'draw',version:round.version,hold:Array(5).fill(true)};
 assert.equal(act(3,draw).returned,500);
 assert.equal(act(3,draw).returned,500);
 assert.throws(()=>act(4,draw),/current hand/);
 assert.equal(store.account('a').balance,1490);
 assert.equal(store.assertAccounting(),true);
 assert.equal(store.loanStatus('a').wagered,'10');
 assert.equal(recentGames(store,'poker')[0].outcome,'Straight flush');
});
test('high-low pushes ties and locks in a win once',t=>{
 const {act,store}=table(t,'highlow',[6,19,12]);
 const start=act(1);
 const tie=act(2,{action:'higher',version:start.version});
 assert.equal(tie.value,10);
 const win=act(3,{action:'higher',version:tie.version});
 assert.equal(win.value,20);
 assert.equal(store.assertAccounting(),true);
 assert.throws(()=>act(4,{action:'lower',version:tie.version}));
 const collect={action:'collect',version:win.version};
 act(5,collect);act(5,collect);
 assert.equal(store.account('a').balance,1010);
 assert.equal(current(store,'highlow','a'),null);
 assert.equal(store.assertAccounting(),true);
});
test('poker recognizes ace-low straights, royals and qualifying pairs',()=>{
 assert.equal(pokerHand([12,0,1,2,16]),'Straight');
 assert.equal(pokerHand([8,9,10,11,12]),'Royal flush');
 assert.equal(pokerHand([9,22,1,2,3]),'Jacks or better');
 assert.equal(pokerHand([8,21,1,2,3]),'No win');
});

test('slots cover every path and reject invalid or conflicting line counts', t => {
  const {paylines} = require('../predictions/arcadeRules');
  assert.equal(new Set(paylines.map(String)).size, 27);
  assert.ok(paylines.every(path => path.length === 5 && path.every((pos,i) => Math.floor(pos/3) === i)));
  const {act} = table(t, 'slots');
  const spin = lines => act(1, {action:'start', stake:10, perLine:10, lines});
  for (const invalid of [0, 28, 1.5, null, '3']) assert.throws(() => spin(invalid), /lines/);
  assert.equal(spin(1).returned, 350);
  assert.throws(() => spin(2), /conflict/);
});

test('slots score the best left-to-right run, including wilds', () => {
  const {scoreLine} = require('../predictions/arcadeRules');
  const score = grid => scoreLine(grid, [0,1,2,3,4]);
  assert.equal(score([7,1,1,1,1]), null);
  assert.equal(score([0,6,0,1,0]).pay, 4);
  assert.equal(score([0,6,0,0,7]).pay, 13);
  assert.equal(score([6,6,6,0,0]).pay, 42);
  assert.equal(score([5,6,5,6,5]).pay, 575);
});

test('free spins retrigger, carry flags and resume after Sentry Defense', t => {
  const grid = (...rolls) => rolls.concat(Array(15-rolls.length).fill(0));
  const {act,store} = table(t, 'slots', [
    ...grid(99,99,99), ...Array(25).fill(0).map((_,i)=>[9900,9800,0,9900][i]||0),
    9900,...Array(23).fill(0),
    99,0,99,0,99,0,
  ]);
  const body = {action:'start', stake:10, perLine:10, lines:1};
  const result = act(1, body);
  assert.equal(result.frames.length, 8);
  assert.equal(result.frames[1].extra, 2);
  assert.equal(result.frames[0].grid.length,15);
  assert.equal(result.frames[1].grid.length,25);
  assert.deepEqual(result.frames[1].sticky,[]);
  for(const frame of result.frames.slice(2)){
    assert.deepEqual(frame.sticky,[1]);
    assert.equal(frame.grid[1],6);
    assert.equal(frame.boost,3);
  }
  assert.equal(result.frames[2].award, 50);
  assert.equal(result.frames[2].defenses[0].shots.length, 6);
  assert.equal(result.frames[3].boost, 3);
  assert.equal(result.returned, 10 * (70 + 6 * 105 + 50));
  assert.deepEqual(act(1, body), result);
  assert.equal(store.account('a').balance, 990 + result.returned);
});

test('multiple defenses stack even on the final free spin', () => {
  const result = require('../predictions/slots').spinSlots(n => n-1);
  assert.equal(result.frames.length, 16);
  assert.equal(result.frames.at(-1).remaining, 0);
  assert.equal(result.frames.at(-1).defenses.length, 9);
  assert.equal(result.units / result.lines, 125 * 32);
});

test('every denomination pays precisely across all lines', t => {
  const {act} = table(t,'slots');
  const {denominations} = require('../predictions/arcadeRules');
  for (const perLine of denominations) {
    const stake = perLine * 27;
    const result = act(perLine, { action:'start', lines:27, perLine, stake });
    assert.equal(result.returned, 35 * stake);
  }
  for(const [perLine,stake] of [[25,1],[3,81],[0,0],['25',675]]) {
    assert.throws(() => act(2000,{action:'start',lines:27,perLine,stake}), /bet per line/);
  }
});

test('bonus purchase validates price, funds and pause, then settles once', t => {
  const {act,store}=table(t,'slots');
  const body={action:'buy',tier:'Standard',lines:12,perLine:25,stake:15000};
  assert.throws(()=>act(1,{...body,tier:'Fake'}),/tier/);
  assert.throws(()=>act(1,{...body,tier:'Ultimate'}),/total stake/);
  assert.throws(()=>act(1,{...body,stake:1}),/total stake/);
  assert.throws(()=>act(1,body),/Insufficient/);
  store.change('a',14000,{operationKey:'seed',actorId:'a',now:1},{kind:'grant',entryKey:'seed'});
  store.setMetadata('paused','1');
  assert.throws(()=>act(1,body),/paused/);
  store.setMetadata('paused','0');
  const result=act(1,body);
  assert.equal(result.frames.length,10);
  assert.equal(result.frames[0].boost,2);
  assert.equal(result.returned,10 * 35 * 2 * 25 * 12);
  assert.deepEqual(act(1,body),result);
  assert.equal(store.account('a').balance,result.returned);
});

test('bought bonuses include defenses and cap at 15 spins', () => {
  const {spinSlots}=require('../predictions/slots');
  const result=spinSlots(n=>n-1,27,bonusTiers[0]);
  assert.equal(result.frames.length,15);
  assert.equal(result.frames.at(-1).remaining,0);
  assert.equal(result.frames[0].defenses.length,8);
  let first=true;
  assert.equal(spinSlots(()=>{if(first){first=false;return 70;}return 0;},27,bonusTiers[0]).frames.length,9);
});

test('theoretical returns include retriggers, wild boosts and defenses', () => {
  const {regular,buy}=theoreticalRtp();
  assert.equal((regular*100).toFixed(2),'96.57');
  for(const rtp of buy) assert.ok(rtp>=0.96 && rtp<=0.97, String(rtp));
});

const {scoreLine,bonusTiers}=require('../predictions/arcadeRules');
const {stops,freeStops,supplyDrop}=require('../predictions/slots');
function theoreticalRtp() {
  // All lines have the same marginal distribution. Enumerate one line.
  const probs=stops.map((end,i)=>(end-(stops[i-1]||0))/100);
  const line=[0,1,2,3,4];
  function expected(grid) {
    if(grid.length===5) return scoreLine(grid,line)?.pay||0;
    return probs.reduce((sum,p,i)=>sum+p*expected([...grid,i]),0);
  }
  const base=expected([]);
  // Conditional on the final wild count, their positions are uniform.
  // Average each line over all possible wild positions without replacement.
  const weights=freeStops.map((end,i)=>(end-(freeStops[i-1]||0))/freeStops.at(-1));
  const spy=weights[6],flag=weights[7];
  function choose(n,k){
    let v=1;
    for(let i=1;i<=k;i++) v=v*(n-i+1)/i;
    return v;
  }
  const byWild=Array(6).fill(0);
  function enumerate(grid,wilds,prob){
    if(grid.length===5){
      byWild[wilds]+=prob*(scoreLine(grid,line)?.pay||0);
      return;
    }
    weights.forEach((w,i)=>enumerate([...grid,i],wilds+Number(i===6),
      prob*(i===6?1:w/(1-spy))));
  }
  enumerate([],0,1);
  const transitions=Array.from({length:26},(_,locked)=>{
    const paths=[];
    const n=25-locked;
    for(let added=0;added<=n;added++){
      const count=locked+added;
      const pay=byWild.reduce((sum,v,k)=>sum+v*choose(count,k)*choose(25-count,5-k)/
        (choose(25,5)*choose(5,k)),0);
      for(let flags=0;flags<=n-added;flags++){
        const p=choose(n,added)*choose(n-added,flags)*spy**added*flag**flags*
          (1-spy-flag)**(n-added-flags);
        paths.push({count,pay,flags,p});
      }
    }
    return paths;
  });
  const advance=1-0.7**2;
  const means = [0,1,2,3,4].map(i =>
    Array.from({length:100},(_,roll)=>supplyDrop(i,roll)).reduce((a,b)=>a+b,0)/100);
  const defense=means[0]+means[1]*advance+means[2]*advance**2+(means[3]+means[4])*advance**3;
  function bonusValue(start,cap){
    const cache=new Map();
    function bonus(played,left,meter,locked){
      if(!left)return 0;
      const id=(((played*16+left)*3+meter)*26+locked);
      if(cache.has(id))return cache.get(id);
      const boost=Math.min(cap,start+locked);
      let value=0;
      for(const {count,pay,flags,p} of transitions[locked]){
        const next=Math.min(14-played,left-1+(flags>=2?2:0));
        value+=p*(pay*boost+Math.floor((meter+flags)/3)*defense+
          bonus(played+1,next,(meter+flags)%3,count));
      }
      cache.set(id,value);
      return value;
    }
    return n=>bonus(0,n,0,0);
  }
  const regularBonus=bonusValue(2,8);
  let total=base;
  for(let flags=3;flags<=15;flags++){
    total+=choose(15,flags)*probs[7]**flags*(1-probs[7])**(15-flags)*
      regularBonus(flags===3?5:flags===4?8:12);
  }
  const buy=bonusTiers.map(tier=>{
    const {spins,extraChance,boost,cost}=tier;
    const bonus=bonusValue(boost,tier.cap);
    const mean=(1-extraChance/100)*bonus(spins)+extraChance/100*bonus(spins+1);
    return (mean+(tier.defense?defense:0))/cost;
  });
  return {regular:total,buy};
}

test('tier costs scale with the selected lines and denomination, including maximum bets', t => {
  for (const [i,tier] of bonusTiers.entries()) {
    const {act,store}=table(t,'slots',[99]);
    const stake=27*1000*[50,100,250][i];
    store.change('a',stake-1000,{operationKey:'seed',actorId:'a',now:1},{kind:'grant',entryKey:'seed'});
    const body={action:'buy',tier:tier.name,lines:27,perLine:1000,stake};
    const result=act(1,body);
    assert.equal(result.frames.length,tier.spins);
    assert.equal(result.frames[0].boost,tier.boost);
    assert.equal(result.frames[0].defenses.length,i===2?1:0);
    assert.equal(result.returned,27000*(35*tier.boost*tier.spins+(i===2?50:0)));
    assert.equal(store.account('a').balance,result.returned);
    assert.throws(()=>act(1,{...body,tier:'different'}),/conflict/);
  }
});

test('each tier caps spy boosts and grants its extra spin at the configured threshold',()=>{
  const {spinSlots}=require('../predictions/slots');
  for(const tier of bonusTiers){
    let first=true;
    const result=spinSlots(()=>{if(first){first=false;return tier.extraChance-1;}return 9800;},1,tier);
    assert.equal(result.frames.length,tier.spins+1);
    assert.equal(result.frames[1].boost,tier.cap);
  }
});

test('Sentry Defense unlocks 1, 2, 3 or 5 supply reels and pays their exact sum',()=>{
  const {spinSlots}=require('../predictions/slots');
  for (const [level,size] of [1,2,3,5].entries()) {
    const rolls=[99,...Array(25).fill(0),...Array(level).fill(0)];
    if(level<3)rolls.push(99,99);
    rolls.push(...Array(size).fill(95));
    const result=spinSlots(()=>rolls.shift()??0,1,bonusTiers[2]);
    const frame=result.frames[0];
    const round=frame.defenses[0];
    assert.deepEqual(round.prizes,[32,21,52,123,146].slice(0,size));
    assert.equal(round.award,[32,53,105,374][level]);
    assert.equal(frame.units,35*bonusTiers[2].boost+round.award);
  }
});

test('expanded paths cover every cell and keep the selected line count',()=>{
  const {freePaylines}=require('../predictions/arcadeRules');
  assert.equal(new Set(freePaylines.map(String)).size,27);
  assert.equal(new Set(freePaylines.flat()).size,25);
  assert.ok(freePaylines.every(path=>path.length===5 && path.every((pos,i)=>Math.floor(pos/5)===i)));
});

test('bought sticky wilds on outer rows pay again without boosting twice and reset next game',()=>{
  const {spinSlots}=require('../predictions/slots');
  const rolls=[99,...Array.from({length:25},(_,i)=>i%5===4?9800:0)];
  const result=spinSlots(()=>rolls.shift()??0,3,bonusTiers[0]);
  for(const frame of result.frames.slice(1)){
    assert.deepEqual(frame.sticky,[4,9,14,19,24]);
    assert.equal(frame.boost,7);
    assert.equal(frame.wins[2].pay,575);
  }
  const next=spinSlots(()=>0,3);
  assert.deepEqual(next.frames[0].sticky,[]);
  assert.equal(next.frames[0].rows,3);
});
