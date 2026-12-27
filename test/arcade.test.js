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
    ...grid(9999,9999,9999), 1, 9900,9900,...Array(18).fill(0),0,
    99,9900,...Array(19).fill(0),99,0,99,0,99,0,...Array(5).fill(0),
    ...Array(5).fill([99,...Array(20).fill(0)]).flat(),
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
    assert.equal(frame.grid[5],6);
    assert.equal(frame.boost,3);
  }
  assert.equal(result.frames[2].award, 50);
  assert.equal(result.frames[2].defenses[0].shots.length, 6);
  assert.equal(result.frames[3].boost, 3);
  assert.equal(result.returned, Math.floor(10*(51+(3*5**4*2+4*5**4*3+5*5**4*15)*24/3375)));
  assert.deepEqual(act(1, body), result);
  assert.equal(store.account('a').balance, 990 + result.returned);
});

test('multiple defenses stack even on the final free spin', () => {
  const result = require('../predictions/slots').spinSlots(n => n-1);
  assert.equal(result.frames.length, 16);
  assert.equal(result.frames.at(-1).remaining, 0);
  assert.equal(result.frames.at(-1).defenses.length, 7);
  assert.equal(result.units / result.lines, 100 * 32 + 10);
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
  assert.equal(result.frames.length,9);
  assert.equal(result.frames[0].boost,2);
  assert.equal(result.returned,result.frames.at(-1).points);
  assert.deepEqual(act(1,body),result);
  assert.equal(store.account('a').balance,result.returned);
});

test('bought bonuses include defenses and cap at 15 spins', () => {
  const {spinSlots}=require('../predictions/slots');
  const result=spinSlots(n=>n-1,27,bonusTiers[0]);
  assert.equal(result.frames.length,15);
  assert.equal(result.frames.at(-1).remaining,0);
  assert.equal(result.frames[0].defenses.length,6);
  let first=true;
  assert.equal(spinSlots(()=>{if(first){first=false;return 70;}return 0;},27,bonusTiers[0]).frames.length,8);
});

test('theoretical returns include retriggers, wild boosts and defenses', () => {
  const {regular,buy}=theoreticalRtp();
  assert.equal((regular*100).toFixed(2),'96.53');
  for(const rtp of buy) assert.ok(rtp>=0.96 && rtp<=0.97, String(rtp));
});

const {scatterPays,scoreLine,bonusTiers,wayPays,wayScale,spyChance,scoreWays}=require('../predictions/arcadeRules');
const {stops,freeStops,supplyDrop}=require('../predictions/slots');
function theoreticalRtp() {
  // All lines have the same marginal distribution. Enumerate one line.
  const probs=stops.map((end,i)=>(end-(stops[i-1]||0))/stops.at(-1));
  const line=[0,1,2,3,4];
  function expected(grid) {
    if(grid.length===5) return scoreLine(grid,line)?.pay||0;
    return probs.reduce((sum,p,i)=>sum+p*expected([...grid,i]),0);
  }
  const base=expected([]);
  // Conditional on the final wild count, their positions are uniform.
  // Average each line over all possible wild positions without replacement.
  const weights=freeStops.map((end,i)=>(end-(freeStops[i-1]||0))/freeStops.at(-1));
  const flag=weights[7];
  function choose(n,k){
    let v=1;
    for(let i=1;i<=k;i++) v=v*(n-i+1)/i;
    return v;
  }
  // For each uniform lock mask, multiply mean symbol counts on matching reels
  // and the probability that the next reel cannot extend this symbol.
  const average = Array(6).fill(0);
  for(let mask=1;mask<32;mask++){
    const wild=i=>Boolean(mask & (1<<i));
    const count=mask.toString(2).replaceAll('0','').length;
    let prefix=0,pay=0;
    while(prefix<5 && wild(prefix)) prefix++;
    for(const [id,pays] of wayPays.entries()){
      let ways=1;
      for(let i=0;i<5;i++){
        ways*=wild(i)?5:5*weights[id];
        const stop=i===4?1:wild(i+1)?0:(1-weights[id])**5;
        if(i>=2 && i>=prefix)pay+=ways*stop*pays[i-2];
      }
    }
    if(prefix>=3)pay+=5**prefix*wayPays[5][prefix-3]*(prefix===5?1:flag**5);
    average[count]+=pay/wayScale/choose(5,count);
  }
  function transitionsFor(locked,initial=0){
    const paths=[];
    const chance=initial?1:locked===5?0:spyChance/100;
    for(const added of [0,1]){
      const prob=added?chance:1-chance;
      if(!prob)continue;
      const count=initial||locked+added, n=25-5*count;
      for(let flags=0;flags<=n;flags++){
        const p=prob*choose(n,flags)*flag**flags*(1-flag)**(n-flags);
        paths.push({count,pay:average[count],flags,p});
      }
    }
    return paths;
  }
  const advance=1-0.7**2;
  const means = [0,1,2,3,4].map(i =>
    Array.from({length:100},(_,roll)=>supplyDrop(i,roll)).reduce((a,b)=>a+b,0)/100);
  const defense=means[0]+means[1]*advance+means[2]*advance**2+(means[3]+means[4])*advance**3;
  function bonusValue(start,cap,initial=1,scale=wayScale){
    const transitions=Array.from({length:6},(_,n)=>transitionsFor(n,n===0?initial:0));
    const cache=new Map();
    function bonus(played,left,meter,locked){
      if(!left)return 0;
      const id=(((played*16+left)*3+meter)*26+locked);
      if(cache.has(id))return cache.get(id);
      const boost=Math.min(cap,start+locked);
      let value=0;
      for(const {count,pay,flags,p} of transitions[locked]){
        const next=Math.min(14-played,left-1+(flags>=2?2:0));
        value+=p*(pay*boost*wayScale/scale+Math.floor((meter+flags)/3)*defense+
          bonus(played+1,next,(meter+flags)%3,count));
      }
      cache.set(id,value);
      return value;
    }
    return n=>bonus(0,n,0,0);
  }
  const regularBonus=bonusValue(2,7);
  let total=base;
  for(let flags=3;flags<=15;flags++){
    total+=choose(15,flags)*probs[7]**flags*(1-probs[7])**(15-flags)*
      (regularBonus(flags===3?5:flags===4?8:12)+scatterPays[Math.min(5,flags)]);
  }
  const buy=bonusTiers.map(tier=>{
    const {spins,extraChance,boost,cost}=tier;
    const bonus=bonusValue(boost,tier.cap,tier.wilds,tier.scale);
    const mean=(1-extraChance/100)*bonus(spins)+extraChance/100*bonus(spins+1);
    return 0.5+(mean+(tier.defense?defense:0))/cost;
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
    assert.equal(result.startingReturn,stake/2);
    assert.ok(result.frames.every(f=>f.points>=stake/2));
    assert.equal(result.frames.length,tier.spins);
    assert.equal(result.frames[0].boost,tier.boost);
    const wilds = result.frames[0].wildReels;
    assert.equal(new Set(wilds).size, i+1);
    assert.equal(result.frames[1].boost,tier.boost+i+1);
    for (const frame of result.frames) {
      for (const col of wilds) {
        assert.ok(frame.wildReels.includes(col));
        assert.deepEqual(frame.grid.slice(col*5,col*5+5),[6,6,6,6,6]);
      }
    }
    assert.equal(result.frames[0].defenses.length,i===2?1:0);
    assert.equal(result.returned,result.frames.at(-1).points);
    assert.equal(store.account('a').balance,result.returned);
    assert.throws(()=>act(1,{...body,tier:'different'}),/conflict/);
  }
});

test('each tier caps spy boosts and grants its extra spin at the configured threshold',()=>{
  const {spinSlots}=require('../predictions/slots');
  for(const tier of bonusTiers){
    let first=true;
    const result=spinSlots(()=>{if(first){first=false;return tier.extraChance-1;}return 0;},1,tier);
    assert.equal(result.frames.length,tier.spins+1);
    assert.equal(result.frames.at(-1).boost,tier.cap);
  }
});

test('Sentry Defense unlocks 1, 2, 3 or 5 supply reels and pays their exact sum',()=>{
  const {spinSlots}=require('../predictions/slots');
  for (const [level,size] of [1,2,3,5].entries()) {
    const rolls=[99,0,0,0,...Array(10).fill(0),...Array(level).fill(0)];
    if(level<3)rolls.push(99,99);
    rolls.push(...Array(size).fill(95));
    const result=spinSlots(()=>rolls.shift()??0,1,bonusTiers[2]);
    const frame=result.frames[0];
    const round=frame.defenses[0];
    assert.deepEqual(round.prizes,[32,21,52,123,146].slice(0,size));
    assert.equal(round.award,[32,53,105,374][level]);
    assert.equal(frame.points,125+Math.floor(3125*24*bonusTiers[2].boost/bonusTiers[2].scale)+round.award);
  }
});

test('all ways multiply matching rows, pay longest runs and avoid duplicate wild awards',()=>{
  const grid=[0,0,1,1,1, 6,6,6,6,6, 0,1,2,2,2, 0,0,0,2,2, 0,0,2,2,2];
  assert.deepEqual(scoreWays(grid).map(w=>[w.symbol,w.count,w.ways]),[[0,5,60],[1,3,15]]);
  assert.deepEqual(scoreWays(Array(25).fill(6)),[{symbol:5,count:5,ways:3125,pay:52}]);
  assert.equal(scoreWays([...Array(15).fill(6),...Array(10).fill(7)])[0].ways,125);
});

test('free spins use the whole bet and always lock a full reel, regardless of paid lines',()=>{
  const {spinSlots}=require('../predictions/slots');
  const roll=n=>n===5?3:n===100?99:0;
  const one=spinSlots(roll,1,bonusTiers[0],25);
  const many=spinSlots(roll,25,bonusTiers[0],1);
  assert.equal(one.points,many.points);
  assert.equal(one.points,625+Math.floor(25*3125*24*(2+7*3)/3700));
  for(const frame of one.frames){
    assert.deepEqual(frame.wildReels,[3]);
    assert.deepEqual(frame.grid.slice(15,20),Array(5).fill(6));
    assert.equal(frame.wins[0].ways,3125);
  }
  const next=spinSlots(()=>0,1);
  assert.deepEqual(next.frames[0].wildReels,[]);
  assert.equal(next.frames[0].rows,3);
});

test('history withholds the bonus until matching reveal, with a timeout for disconnects',t=>{
  const {act,store}=table(t,'slots');
  const body={action:'buy',tier:'Standard',stake:50,lines:1,perLine:1};
  const result=act(1,body);
  const balance=store.account('a').balance;
  assert.equal(recentGames(store,'slots',50).length,0);
  act(2,{action:'reveal'});
  assert.equal(recentGames(store,'slots',50).length,0);
  assert.equal(recentGames(store,'slots',601000).length,1);
  act(1,{action:'reveal'});
  assert.equal(recentGames(store,'slots',50)[0].players[0].net,result.returned-50);
  assert.deepEqual(act(1,body),result);
  assert.equal(store.account('a').balance,balance);
  assert.equal(recentGames(store,'slots',50).length,1);
});

test('personal slots history filters before limiting and includes revealed bonuses', t=>{
  const {store,act}=table(t,'slots');
  const games=new PointGames(store,{randomInt:()=>0});
  const mine=()=>recentGames(store,'slots',500,'a');
  for(let i=1;i<=22;i++)act(i,{action:'start',lines:i,perLine:1,stake:i});
  for(let i=23;i<=45;i++)play(games,'slots','b',{action:'start',lines:1,perLine:1,stake:1},
    {operationKey:'b'+i,actorId:'b',now:i});
  assert.deepEqual(mine().map(row=>row.stake),Array.from({length:20},(_,i)=>22-i));
  const body={action:'buy',tier:'Standard',lines:1,perLine:1,stake:50};
  const result=act(46,body);
  assert.equal(mine()[0].stake,22);
  act(46,{action:'reveal'});
  act(46,{action:'reveal'});
  assert.equal(mine().length,20);
  assert.match(mine()[0].outcome,/Standard/);
  assert.equal(mine()[0].returned,result.returned);
  assert.equal(mine()[0].players[0].net,result.returned-50);
  assert.equal(recentGames(store,'slots',500).length,20);
  assert.equal(recentGames(store,'slots',500,'nobody').length,0);
});

test('natural bonus chance is about one in fifty and needs at least three flags',()=>{
  const {spinSlots}=require('../predictions/slots');
  const p=1-stops[6]/stops.at(-1), q=1-p;
  const chance=1-q**15-15*p*q**14-105*p*p*q**13;
  assert.ok(Math.abs(chance-.02)<.0001);
  for(const flags of [2,3,4,5]){
    const sequence=Array(flags).fill(stops[6]);
    const result=spinSlots(()=>sequence.shift()??0,1);
    assert.equal(result.frames[0].extra,({2:0,3:5,4:8,5:12})[flags]);
  }
});

test('each payout breakdown reconciles with its frame including fractional ways and defense',()=>{
  const {spinSlots}=require('../predictions/slots');
  const rolls=[0,1800,3500,0,1800,3500,0,1800,3500,1800,1800,3500,3500,1800,3500];
  const paid=spinSlots(()=>rolls.shift()??0,3,null,25);
  assert.deepEqual(paid.frames[0].wins.map(w=>[w.line,w.points]),[[0,1625],[1,100],[2,2625]]);
  assert.equal(paid.points,4350);
  for(const tier of bonusTiers){
    let i=0;
    const result=spinSlots(n=>(++i*1291)%n,27,tier,10);
    let points=result.startingReturn;
    for(const f of result.frames){
      points+=f.wins.reduce((a,w)=>a+w.points,0)+f.award*270;
      assert.equal(points,f.points);
    }
    assert.equal(points,result.points);
  }
});
test('scatter awards stack with line hits and pay once per spin, including stacked flags',()=>{
  const {spinSlots}=require('../predictions/slots');
  for(const [count,multiplier] of [[2,0],[3,1],[4,3],[5,10],[7,10]]){
    const rolls=Array(15).fill(0);
    for(const pos of [0,2,12,14,3,5,6].slice(0,count)) rolls[pos]=9999;
    const result=spinSlots(()=>rolls.shift()??0,3,null,25);
    const first=result.frames[0];
    assert.equal(first.scatter,multiplier);
    assert.ok(first.wins.some(win=>win.line===0));
    assert.equal(first.points,first.wins.reduce((sum,w)=>sum+w.points,0)+multiplier*75);
    assert.ok(result.frames.slice(1).every(f=>f.scatter===0));
  }
});
