'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),Database=require('better-sqlite3');
const {PredictionStore}=require('../predictions/store'),{PointGames}=require('../predictions/games');
const ctx=(id,user='a',now=1000)=>({operationKey:id,actorId:user,now});
function setup(t,dice){const db=new Database(':memory:');t.after(()=>db.close());const store=new PredictionStore(db);let n=0;const games=new PointGames(store,{randomInt:()=>dice[n++]-1});return {db,store,games};}
test('shared craps holds bets, survives restart and settles a point once',t=>{
 const {games,store}=setup(t,[2,2,3,3,2,2]);
 const round=games.crapsJoin({guildId:'g',channelId:'c',userId:'a',pick:'pass',stake:20,context:ctx('join')});
 games.crapsJoin({guildId:'g',channelId:'c',userId:'b',pick:'dont',stake:30,context:ctx('join2','b')});
 assert.equal(store.account('a').balance,980);assert.equal(store.assertAccounting(),true);
 const roll=()=>games.crapsRoll({roundId:round.id,guildId:'g',channelId:'c',userId:'a',context:ctx('roll')});
 assert.equal(roll().point,4);assert.deepEqual(roll(),roll());
 assert.throws(()=>games.crapsJoin({guildId:'g',channelId:'c',userId:'c',pick:'pass',stake:1,context:ctx('late','c')}),/betting/i);
 const restarted=new PointGames(store,{randomInt:()=>1});
 assert.equal(restarted.crapsStatus({guildId:'g',channelId:'c'}).point,4);
 const middle=games.crapsRoll({roundId:round.id,guildId:'g',channelId:'c',userId:'a',context:ctx('middle')});assert.equal(middle.state,'point');
 const final=games.crapsRoll({roundId:round.id,guildId:'g',channelId:'c',userId:'a',context:ctx('finish')});assert.equal(final.outcome,'pass');assert.equal(store.account('a').balance,1020);assert.equal(store.account('b').balance,970);assert.equal(store.assertAccounting(),true);
});
test('come out outcomes and pushes settle properly',t=>{
 for(const [dice,outcome,pass,dont] of [[[3,4],'pass',1100,900],[[1,1],'dont',900,1100],[[6,6],'push',900,1000]]){
  const {games,store}=setup(t,dice);const a=games.crapsJoin({guildId:'g',channelId:'c',userId:'a',pick:'pass',stake:100,context:ctx('a')});games.crapsJoin({guildId:'g',channelId:'c',userId:'b',pick:'dont',stake:100,context:ctx('b','b')});
  const r=games.crapsRoll({roundId:a.id,guildId:'g',channelId:'c',userId:'a',context:ctx('r')});assert.equal(r.outcome,outcome);assert.equal(store.account('a').balance,pass);assert.equal(store.account('b').balance,dont);assert.equal(store.assertAccounting(),true);
 }
});
test('craps enforces shooter, cancellation, pause, idle takeover and guild isolation',t=>{
 const {games,store}=setup(t,[2,2,3,4]);const r=games.crapsJoin({guildId:'g',channelId:'c',userId:'a',pick:'pass',stake:10,context:ctx('join')});
 games.crapsJoin({guildId:'g',channelId:'c',userId:'b',pick:'dont',stake:10,context:ctx('join-b','b')});
 assert.throws(()=>games.crapsRoll({roundId:r.id,guildId:'g',channelId:'c',userId:'b',context:ctx('wrong','b')}),/shooter/i);
 assert.throws(()=>games.crapsRoll({roundId:r.id,guildId:'other',channelId:'c',userId:'a',context:ctx('wrong-g')}),/table/i);
 store.setMetadata('paused','1');assert.throws(()=>games.crapsJoin({guildId:'g',channelId:'c',userId:'c',pick:'pass',stake:1,context:ctx('paused','c')}),/paused/i);
 games.crapsRoll({roundId:r.id,guildId:'g',channelId:'c',userId:'a',context:ctx('first')});
 assert.throws(()=>games.crapsCancel({guildId:'g',channelId:'c',userId:'a',context:ctx('cancel')}),/first roll/i);
 const final=games.crapsRoll({roundId:r.id,guildId:'g',channelId:'c',userId:'b',context:ctx('takeover','b',601001)});assert.equal(final.outcome,'dont');assert.equal(store.assertAccounting(),true);
});
test('shooter can cancel before the first roll and refund all wagers',t=>{
 const {games,store}=setup(t,[]);games.crapsJoin({guildId:'g',channelId:'c',userId:'a',pick:'pass',stake:10,context:ctx('join')});games.crapsJoin({guildId:'g',channelId:'c',userId:'b',pick:'dont',stake:20,context:ctx('join2','b')});
 assert.throws(()=>games.crapsCancel({guildId:'g',channelId:'c',userId:'b',context:ctx('no','b')}),/shooter/i);
 games.crapsCancel({guildId:'g',channelId:'c',userId:'a',context:ctx('cancel')});assert.equal(store.account('a').balance,1000);assert.equal(store.account('b').balance,1000);assert.equal(store.assertAccounting(),true);
});

test('craps failed settlement rolls back all payouts and keeps the round active',t=>{
 const {games,store,db}=setup(t,[3,4]);const r=games.crapsJoin({guildId:'g',channelId:'c',userId:'a',pick:'pass',stake:10,context:ctx('join')});
 db.exec("CREATE TRIGGER fail_craps BEFORE INSERT ON prediction_transactions WHEN NEW.kind='house_funding' BEGIN SELECT RAISE(ABORT,'test failure'); END");
 assert.throws(()=>games.crapsRoll({roundId:r.id,guildId:'g',channelId:'c',userId:'a',context:ctx('roll')}),/test failure/);
 assert.equal(store.account('a').balance,990);assert.equal(games.crapsStatus({guildId:'g',channelId:'c'}).state,'open');assert.equal(store.assertAccounting(),true);
});

test('place bets pay profit on every hit, carry across points and lose on seven',t=>{
 const {games,store}=setup(t,[2,3,3,3,2,3,3,4,2,2,3,3,3,4]);
 const round=games.crapsJoin({guildId:'g',channelId:'c',userId:'a',pick:'dont',stake:10,context:ctx('join')});
 const roll=(id,r=round.id)=>games.crapsRoll({roundId:r,guildId:'g',channelId:'c',userId:'a',context:ctx(id)});
 roll('point');const bet={guildId:'g',channelId:'c',userId:'a',number:6,stake:60,context:ctx('place')};games.crapsPlace(bet);assert.deepEqual(games.crapsPlace(bet),games.crapsPlace(bet));assert.equal(store.account('a').balance,930);assert.equal(store.assertAccounting(),true);
 const hit=roll('six');assert.equal(hit.placePayouts[0].profit,70);assert.equal(store.account('a').balance,1000);assert.equal(store.assertAccounting(),true);
 const hitPoint=roll('five');assert.equal(hitPoint.outcome,'pass');assert.ok(hitPoint.nextRoundId);assert.equal(store.account('a').balance,1000);assert.equal(store.assertAccounting(),true);
 const comeout=roll('comeout-seven',hitPoint.nextRoundId);assert.ok(comeout.nextRoundId);assert.equal(store.account('a').balance,1000);assert.equal(store.assertAccounting(),true);
 roll('next-point',comeout.nextRoundId);const hit2=roll('six-again',comeout.nextRoundId);assert.equal(hit2.placePayouts[0].profit,70);
 const seven=roll('seven-out',comeout.nextRoundId);assert.equal(seven.outcome,'dont');assert.equal(store.account('a').balance,1070);assert.equal(store.assertAccounting(),true);
});
test('place bets validate timing, number, and stake and can be topped up or taken down',t=>{
 const {games,store}=setup(t,[2,3]);const base={guildId:'g',channelId:'c',userId:'a'};
 games.crapsJoin({...base,pick:'pass',stake:10,context:ctx('join')});assert.throws(()=>games.crapsPlace({...base,number:6,stake:6,context:ctx('early')}),/point/i);
 const r=games.crapsStatus(base);games.crapsRoll({...base,roundId:r.id,context:ctx('roll')});
 assert.throws(()=>games.crapsPlace({...base,number:7,stake:6,context:ctx('invalid')}),/Choose/i);
 games.crapsPlace({...base,number:6,stake:7,context:ctx('place')});const topup={...base,number:6,stake:7,context:ctx('topup')};
 assert.equal(games.crapsPlace(topup).stake,14);assert.equal(games.crapsPlace(topup).stake,14);
 assert.throws(()=>games.crapsPlace({...base,number:6,stake:1000,context:ctx('too-much')}),/Insufficient/);
 games.crapsPlace({...base,number:8,stake:20,context:ctx('place8')});assert.equal(store.account('a').balance,956);games.crapsTake({...base,number:6,context:ctx('take')});assert.equal(store.account('a').balance,970);assert.equal(store.assertAccounting(),true);
});
test('place bet rates round profit down and preserve held stake',t=>{
 for(const [number,dice,profit] of [[4,[2,2],12],[5,[2,3],9],[6,[3,3],8],[8,[4,4],8],[9,[4,5],9],[10,[4,6],12]]){
  const {games,store}=setup(t,[1,3,...dice]);const base={guildId:'g',channelId:'c',userId:'a'};
  const r=games.crapsJoin({...base,pick:'pass',stake:1,context:ctx('join')});games.crapsRoll({...base,roundId:r.id,context:ctx('first')});
  games.crapsPlace({...base,number,stake:7,context:ctx('place')});const roll=games.crapsRoll({...base,roundId:r.id,context:ctx('hit')});
  assert.equal(roll.placePayouts[0].profit,profit);assert.equal(store.account('a').balance,992+profit+(number===4?2:0));assert.equal(store.assertAccounting(),true);
 }
});
test('existing craps wagers survive schema initialization and a carried place bet is refunded on cancellation',t=>{
 const {games,store,db}=setup(t,[2,3,2,3]);const base={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...base,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...base,roundId:r.id,context:ctx('first')});games.crapsPlace({...base,number:6,stake:25,context:ctx('place')});
 new PredictionStore(db);const done=games.crapsRoll({...base,roundId:r.id,context:ctx('point')});assert.ok(done.nextRoundId);games.crapsCancel({...base,context:ctx('cancel')});
 assert.equal(store.account('a').balance,1010);assert.equal(store.assertAccounting(),true);
});

test('a player can take down only their dont line bet after a point',t=>{
 const {games,store}=setup(t,[2,3,3,4]);const base={guildId:'g',channelId:'c'};
 const round=games.crapsJoin({...base,userId:'a',pick:'dont',stake:20,context:ctx('join-a')});
 games.crapsJoin({...base,userId:'b',pick:'pass',stake:10,context:ctx('join-b','b')});
 games.crapsRoll({...base,userId:'a',roundId:round.id,context:ctx('point')});
 assert.throws(()=>games.crapsTakeLine({...base,userId:'b',context:ctx('pass','b')}),/pass/i);
 games.crapsTakeLine({...base,userId:'a',context:ctx('take')});
 assert.equal(store.account('a').balance,1000);assert.equal(store.account('b').balance,990);
 games.crapsRoll({...base,userId:'a',roundId:round.id,context:ctx('seven')});
 assert.equal(store.account('a').balance,1000);assert.equal(store.account('b').balance,990);assert.equal(store.assertAccounting(),true);
});


test('field and proposition bets settle once with correct payouts',t=>{
 const {games,store}=setup(t,[2,3,1,1,6,6]);const base={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...base,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...base,roundId:r.id,context:ctx('point')});
 games.crapsWager({...base,kind:'field',stake:10,context:ctx('field')});games.crapsWager({...base,kind:'prop',number:2,stake:2,context:ctx('prop')});
 games.crapsRoll({...base,roundId:r.id,context:ctx('roll')});assert.equal(store.account('a').balance,1080);
 games.crapsWager({...base,kind:'field',stake:10,context:ctx('field-12')});
 const result=games.crapsRoll({...base,roundId:r.id,context:ctx('roll-12')});
 assert.equal(result.wagerResults[0].returned,40);
 assert.equal(store.account('a').balance,1110);assert.equal(store.assertAccounting(),true);
});
test('come and dont come move to their own points and settle independently',t=>{
 const {games,store}=setup(t,[2,3,3,3,1,5]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsWager({...b,kind:'come',stake:10,context:ctx('come')});games.crapsWager({...b,kind:'dontcome',stake:10,context:ctx('dontcome')});
 games.crapsRoll({...b,roundId:r.id,context:ctx('set')});games.crapsRoll({...b,roundId:r.id,context:ctx('hit')});
 assert.equal(store.account('a').balance,990);assert.equal(store.assertAccounting(),true);
});

test('hardway pays on doubles, remains up, and loses to an easy roll',t=>{
 const {games,store}=setup(t,[2,3,3,3,2,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsWager({...b,kind:'hardway',number:6,stake:10,context:ctx('hard')});games.crapsRoll({...b,roundId:r.id,context:ctx('hardhit')});assert.equal(store.account('a').balance,1070);
 games.crapsRoll({...b,roundId:r.id,context:ctx('easy')});assert.equal(store.account('a').balance,1070);assert.equal(store.assertAccounting(),true);
});
test('lay wager can be turned off and then wins with commission on seven',t=>{
 const {games,store}=setup(t,[2,3,3,4,3,3,3,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsWager({...b,kind:'lay',number:4,stake:20,context:ctx('lay')});games.crapsWorking({...b,kind:'lay',number:4,working:'off',context:ctx('off')});
 const seven=games.crapsRoll({...b,roundId:r.id,context:ctx('seven')});assert.equal(store.account('a').balance,970);
 games.crapsWorking({...b,kind:'lay',number:4,working:'on',context:ctx('on')});games.crapsRoll({...b,roundId:seven.nextRoundId,context:ctx('six')});
 games.crapsRoll({...b,roundId:seven.nextRoundId,context:ctx('win')});assert.equal(store.account('a').balance,999);assert.equal(store.assertAccounting(),true);
});

test('pass line odds pay true odds with the line and conserve accounting',t=>{
 const {games,store}=setup(t,[2,2,2,2]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsOdds({...b,target:'pass',stake:10,context:ctx('odds')});games.crapsRoll({...b,roundId:r.id,context:ctx('win')});
 assert.equal(store.account('a').balance,1030);assert.equal(store.assertAccounting(),true);
});
test('come odds travel with their come bet and are off on a come-out roll',t=>{
 const {games,store}=setup(t,[2,3,3,3,2,3,3,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsWager({...b,kind:'come',stake:10,context:ctx('come')});games.crapsRoll({...b,roundId:r.id,context:ctx('six')});
 games.crapsOdds({...b,target:'come',number:6,stake:10,context:ctx('odds')});const p=games.crapsRoll({...b,roundId:r.id,context:ctx('pointwin')});
 games.crapsRoll({...b,roundId:p.nextRoundId,context:ctx('comeout')});assert.equal(store.account('a').balance,1000);assert.equal(store.assertAccounting(),true);
});

test('taking down dont pass also refunds its odds once',t=>{
 const {games,store}=setup(t,[2,2,3,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'dont',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsOdds({...b,target:'dont',stake:20,context:ctx('odds')});games.crapsTakeLine({...b,context:ctx('take')});assert.equal(store.account('a').balance,1000);
 games.crapsRoll({...b,roundId:r.id,context:ctx('seven')});assert.equal(store.account('a').balance,1000);assert.equal(store.assertAccounting(),true);
});
test('place bet can be switched off across rolls and restored on',t=>{
 const {games,store}=setup(t,[2,3,3,3,3,3]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});games.crapsPlace({...b,number:6,stake:6,context:ctx('place')});
 games.crapsWorking({...b,kind:'place',number:6,working:'off',context:ctx('off')});games.crapsRoll({...b,roundId:r.id,context:ctx('offroll')});assert.equal(store.account('a').balance,984);
 games.crapsWorking({...b,kind:'place',number:6,working:'on',context:ctx('on')});games.crapsRoll({...b,roundId:r.id,context:ctx('onroll')});assert.equal(store.account('a').balance,991);assert.equal(store.assertAccounting(),true);
});

test('taking down a dont come wager refunds its attached odds only to its owner',t=>{
 const {games,store}=setup(t,[2,3,3,3,3,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsWager({...b,kind:'dontcome',stake:10,context:ctx('dontcome')});games.crapsRoll({...b,roundId:r.id,context:ctx('six')});games.crapsOdds({...b,target:'dontcome',number:6,stake:20,context:ctx('odds')});
 assert.throws(()=>games.crapsTakeWager({...b,userId:'b',kind:'dontcome',number:6,context:ctx('steal','b')}),/not found/i);
 games.crapsTakeWager({...b,kind:'dontcome',number:6,context:ctx('take')});assert.equal(store.account('a').balance,990);
 games.crapsRoll({...b,roundId:r.id,context:ctx('seven')});assert.equal(store.account('a').balance,990);assert.equal(store.assertAccounting(),true);
});


test('come odds may be turned on for a come-out seven',t=>{
 const {games,store}=setup(t,[2,3,3,3,2,3,3,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});games.crapsWager({...b,kind:'come',stake:10,context:ctx('come')});games.crapsRoll({...b,roundId:r.id,context:ctx('six')});
 games.crapsOdds({...b,target:'come',number:6,stake:10,context:ctx('odds')});games.crapsWorking({...b,kind:'odds_come',number:6,working:'on',context:ctx('on')});
 const p=games.crapsRoll({...b,roundId:r.id,context:ctx('pointwin')});games.crapsRoll({...b,roundId:p.nextRoundId,context:ctx('seven')});assert.equal(store.account('a').balance,990);assert.equal(store.assertAccounting(),true);
});


test('dont come pushes 12 on its first roll and dont odds pay true odds on seven',t=>{
 const {games,store}=setup(t,[2,2,6,6,3,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'dont',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});games.crapsOdds({...b,target:'dont',stake:20,context:ctx('odds')});
 games.crapsWager({...b,kind:'dontcome',stake:10,context:ctx('dc')});games.crapsRoll({...b,roundId:r.id,context:ctx('twelve')});assert.equal(store.account('a').balance,970);
 games.crapsRoll({...b,roundId:r.id,context:ctx('seven')});assert.equal(store.account('a').balance,1020);assert.equal(store.assertAccounting(),true);
});
test('a place wager called on is lost on a come-out seven',t=>{
 const {games,store}=setup(t,[2,3,2,3,3,4]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});games.crapsPlace({...b,number:6,stake:6,context:ctx('place')});
 games.crapsWorking({...b,kind:'place',number:6,working:'on',context:ctx('on')});const p=games.crapsRoll({...b,roundId:r.id,context:ctx('hit')});games.crapsRoll({...b,roundId:p.nextRoundId,context:ctx('seven')});
 assert.equal(store.account('a').balance,1004);assert.equal(store.assertAccounting(),true);
});
test('schema migration keeps an existing active place wager and gives it automatic mode',t=>{
 const db=new Database(':memory:');t.after(()=>db.close());db.exec("CREATE TABLE point_craps_places(round_id INTEGER NOT NULL,user_id TEXT NOT NULL,number INTEGER NOT NULL,stake INTEGER NOT NULL,status TEXT NOT NULL,PRIMARY KEY(round_id,user_id,number)); INSERT INTO point_craps_places VALUES(7,'a',6,20,'active')");
 new PredictionStore(db);assert.deepEqual(db.prepare('SELECT stake,status,working FROM point_craps_places').get(),{stake:20,status:'active',working:'auto'});
});

test('a removed dont pass wager may be replaced before the first roll',t=>{
 const {games,store}=setup(t,[2,2]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'dont',stake:10,context:ctx('join')});games.crapsTakeLine({...b,context:ctx('take')});
 games.crapsJoin({...b,pick:'dont',stake:20,context:ctx('rejoin')});games.crapsRoll({...b,roundId:r.id,context:ctx('roll')});
 assert.equal(store.account('a').balance,980);assert.equal(store.assertAccounting(),true);
});


test('bank statement includes all new craps wager stakes in held funds',async t=>{
 const {games,store}=setup(t,[2,3]),b={guildId:'g',channelId:'c',userId:'a'};const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsWager({...b,kind:'field',stake:15,context:ctx('field')});games.crapsOdds({...b,target:'pass',stake:20,context:ctx('odds')});
 let output;const service={store,context:()=>ctx('bank'),clock:()=>1000,logger:{warn(){}},config:{channels:{}}};
 await require('../predictions/bank').handleBankCommand(service,{author:{id:'a',send:async p=>{output=p}},client:null});assert.match(output.content,/Held in active bets: \*\*45 points\*\*/);assert.match(output.content,/Total points: \*\*1,000\*\*/);
});

test('new wagers persist after restart and settlement failure rolls back every payout',t=>{
 const {games,store,db}=setup(t,[2,3,1,1]);const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});games.crapsWager({...b,kind:'field',stake:10,context:ctx('field')});
 const restarted=new PointGames(new PredictionStore(db),{randomInt:()=>0});db.exec("CREATE TRIGGER fail_extra BEFORE INSERT ON prediction_transactions WHEN NEW.kind='house_funding' BEGIN SELECT RAISE(ABORT,'test failure'); END");
 assert.throws(()=>restarted.crapsRoll({...b,roundId:r.id,context:ctx('fail')}),/test failure/);assert.equal(store.account('a').balance,980);assert.equal(store.assertAccounting(),true);
 db.exec('DROP TRIGGER fail_extra');restarted.crapsRoll({...b,roundId:r.id,context:ctx('retry')});assert.equal(store.account('a').balance,1020);assert.equal(store.assertAccounting(),true);
});

test('lay bets pay the three true-odds rates less commission',t=>{
 for(const [number,profit] of [[4,28],[5,38],[6,47],[8,47],[9,38],[10,28]]){
  const {games,store}=setup(t,[2,3,3,4]),b={guildId:'g',channelId:'c',userId:'a'};const r=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});
  games.crapsRoll({...b,roundId:r.id,context:ctx('point')});games.crapsWager({...b,kind:'lay',number,stake:60,context:ctx('lay')});games.crapsRoll({...b,roundId:r.id,context:ctx('seven')});
  assert.equal(store.account('a').balance,999+profit,`lay ${number}`);assert.equal(store.assertAccounting(),true);
 }
});
test('individual propositions settle for every supported number',t=>{
 for(const [number,dice,profit] of [[2,[1,1],30],[3,[1,2],15],[11,[5,6],15],[12,[6,6],30]]){
  const {games,store}=setup(t,[2,3,...dice]),b={guildId:'g',channelId:'c',userId:'a'};const r=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});
  games.crapsRoll({...b,roundId:r.id,context:ctx('point')});games.crapsWager({...b,kind:'prop',number,stake:1,context:ctx('prop')});games.crapsRoll({...b,roundId:r.id,context:ctx('roll')});
  assert.equal(store.account('a').balance,999+profit,`prop ${number}`);assert.equal(store.assertAccounting(),true);
 }
});

test('pass and dont odds use the correct payout ratios for all six points',t=>{
 for(const [point,dice,passProfit,dontProfit] of [[4,[2,2],120,30],[5,[2,3],90,40],[6,[3,3],72,50],[8,[4,4],72,50],[9,[4,5],90,40],[10,[4,6],120,30]]){
  for(const [pick,winDice,profit] of [['pass',dice,passProfit],['dont',[3,4],dontProfit]]){
   const {games,store}=setup(t,[...dice,...winDice]),b={guildId:'g',channelId:'c',userId:'a'},tag=pick+point;
   const r=games.crapsJoin({...b,pick,stake:2,context:ctx('join'+tag)});games.crapsRoll({...b,roundId:r.id,context:ctx('point'+tag)});
   games.crapsOdds({...b,target:pick,stake:60,context:ctx('odds'+tag)});games.crapsRoll({...b,roundId:r.id,context:ctx('settle'+tag)});
   assert.equal(store.account('a').balance,1002+profit,tag);assert.equal(store.assertAccounting(),true);
  }
 }
});

test('any craps wins on 2, 3 and 12 at 7 to 1 and loses on 11',t=>{
 for(const [dice,profit] of [[[1,1],70],[[1,2],70],[[6,6],70],[[5,6],-10]]){
  const {games,store}=setup(t,[2,3,...dice]),b={guildId:'g',channelId:'c',userId:'a'};const r=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
  games.crapsWager({...b,kind:'anycraps',stake:10,context:ctx('bet')});games.crapsRoll({...b,roundId:r.id,context:ctx('result')});assert.equal(store.account('a').balance,999+profit);assert.equal(store.assertAccounting(),true);
 }
});





test('horn splits a stake four ways and pays the correct net return on each number',t=>{
 for(const [dice,returned] of [[[1,1],31],[[1,2],16],[[5,6],16],[[6,6],31],[[3,3],0]]){
  const {games,store}=setup(t,[2,3,...dice]),b={guildId:'g',channelId:'c',userId:'a'};const r=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
  games.crapsWager({...b,kind:'horn',stake:4,context:ctx('horn')});games.crapsRoll({...b,roundId:r.id,context:ctx('roll')});assert.equal(store.account('a').balance,995+returned);assert.equal(store.assertAccounting(),true);
 }
});
test('horn bets require stakes in multiples of four',t=>{
 const {games}=setup(t,[]),b={guildId:'g',channelId:'c',userId:'a'};games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});
 assert.throws(()=>games.crapsWager({...b,kind:'horn',stake:5,context:ctx('horn')}),/multiple of 4/i);
});
test('fire bet carries through come-out sevens and four distinct points then pays on seven out',t=>{
 const dice=[2,2,2,2,3,4,2,3,2,3,3,3,3,3,4,4,4,4,4,5,3,4];
 const {games,store}=setup(t,dice),b={guildId:'g',channelId:'c',userId:'a'};let round=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});games.crapsWager({...b,kind:'fire',stake:2,context:ctx('fire')});
 for(let n=0;n<11;n++){const result=games.crapsRoll({...b,roundId:round.id,context:ctx('roll'+n)});if(result.nextRoundId)round={id:result.nextRoundId};}
 assert.equal(store.account('a').balance,1049);assert.equal(store.assertAccounting(),true);
});

test('fire pays 24, 249 or 999 to 1 for four, five or six unique points',t=>{
 const pairs={4:[2,2],5:[2,3],6:[3,3],8:[4,4],9:[4,5],10:[4,6]};
 for(const [count,returned] of [[4,25],[5,250],[6,1000]]){
  const made=[4,5,6,8,9,10].slice(0,count),dice=made.flatMap(n=>[...pairs[n],...pairs[n]]);
  if(count<6)dice.push(...pairs[10],3,4);
  const {games,store}=setup(t,dice),b={guildId:'g',channelId:'c',userId:'a'};let r=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join'+count)});games.crapsWager({...b,kind:'fire',stake:1,context:ctx('fire'+count)});
  for(let i=0;i<dice.length/2;i++){const result=games.crapsRoll({...b,roundId:r.id,context:ctx(`roll${count}-${i}`)});if(result.nextRoundId)r={id:result.nextRoundId};}
  assert.equal(store.account('a').balance,1000+returned,`fire ${count}`);assert.equal(store.assertAccounting(),true);
 }
});
test('fire bet is locked after first point, repeated points count once, and loses below four',t=>{
 const {games,store}=setup(t,[2,2,2,2,2,2,2,2,2,3,3,4]),b={guildId:'g',channelId:'c',userId:'a'};let r=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});games.crapsWager({...b,kind:'fire',stake:10,context:ctx('fire')});
 const roll=id=>{const result=games.crapsRoll({...b,roundId:r.id,context:ctx(id)});if(result.nextRoundId)r={id:result.nextRoundId};return result;};
 roll('set');assert.throws(()=>games.crapsWager({...b,userId:'b',kind:'fire',stake:10,context:ctx('late','b')}),/before.*first point/i);assert.throws(()=>games.crapsTakeWager({...b,kind:'fire',context:ctx('take')}),/cannot be removed/i);
 roll('hit');roll('set-again');const repeated=roll('hit-again');assert.deepEqual(repeated.firePoints,[4]);roll('next-point');roll('seven-out');assert.equal(store.account('a').balance,991);assert.equal(store.assertAccounting(),true);
});

test('old active tables cannot start a fire wager mid-hand when history is unavailable',t=>{
 const {games,db}=setup(t,[]),b={guildId:'g',channelId:'c',userId:'a'};
 db.prepare("INSERT INTO point_craps_rounds(guild_id,channel_id,shooter,state,updated_at) VALUES ('g','c','a','open',1000)").run();
 assert.throws(()=>games.crapsWager({...b,kind:'fire',stake:2,context:ctx('fire')}),/before.*first point/i);
});

test('multiple fire bettors survive a restart and settle independently',t=>{
 const dice=[2,2,2,2,2,3,2,3,3,3,3,3,4,4,4,4,4,5,3,4],{games,store,db}=setup(t,dice),a={guildId:'g',channelId:'c',userId:'a'};
 let round=games.crapsJoin({...a,pick:'pass',stake:1,context:ctx('join')});games.crapsWager({...a,kind:'fire',stake:1,context:ctx('fire-a')});games.crapsWager({...a,userId:'b',kind:'fire',stake:2,context:ctx('fire-b','b')});
 for(let n=0;n<5;n++){let out=games.crapsRoll({...a,roundId:round.id,context:ctx('before'+n)});if(out.nextRoundId)round={id:out.nextRoundId};}
 let i=10;const restarted=new PointGames(new PredictionStore(db),{randomInt:()=>dice[i++]-1});
 for(let n=5;n<10;n++){let out=restarted.crapsRoll({...a,roundId:round.id,context:ctx('after'+n)});if(out.nextRoundId)round={id:out.nextRoundId};}
 assert.equal(store.account('a').balance,1025);assert.equal(store.account('b').balance,1048);assert.equal(store.assertAccounting(),true);
});

test('failed fire payout rolls back the final roll and can be safely retried',t=>{
 const dice=[2,2,2,2,2,3,2,3,3,3,3,3,4,4,4,4,4,5,3,4],{games,store,db}=setup(t,dice),b={guildId:'g',channelId:'c',userId:'a'};
 let r=games.crapsJoin({...b,pick:'pass',stake:1,context:ctx('join')});games.crapsWager({...b,kind:'fire',stake:1,context:ctx('fire')});
 for(let n=0;n<9;n++){const x=games.crapsRoll({...b,roundId:r.id,context:ctx('r'+n)});if(x.nextRoundId)r={id:x.nextRoundId};}
 db.exec("CREATE TRIGGER fail_fire BEFORE INSERT ON prediction_transactions WHEN NEW.kind='house_funding' BEGIN SELECT RAISE(ABORT,'fire failure'); END");
 assert.throws(()=>games.crapsRoll({...b,roundId:r.id,context:ctx('fail')}),/fire failure/);assert.equal(store.account('a').balance,1000);assert.equal(games.crapsStatus(b).point,9);assert.equal(store.assertAccounting(),true);
 db.exec('DROP TRIGGER fail_fire');const retry=new PointGames(store,{randomInt:(()=>{let i=0;return ()=>[2,3][i++];})()});retry.crapsRoll({...b,roundId:r.id,context:ctx('retry')});assert.equal(store.account('a').balance,1025);assert.equal(store.assertAccounting(),true);
});
test('Activity shares table state, isolates private bets and checks duplicate and stale actions', t => {
 const {games,store}=setup(t,[2,2]);
 const {play,state}=require('../activity/server');
 const a={guildId:'g',channelId:'c',userId:'a'}, b={...a,userId:'b'};
 const action=(table, action, pick, stake)=>({id:require('node:crypto').randomUUID(),revision:state(games,table).revision,action,pick,stake});
 const first=action(a,'bet','dont',500);
 play(games,a,first);play(games,a,first);
 assert.equal(state(games,a).balance,500);
 assert.equal(state(games,b).bets.length,0);
 const old=action(b,'bet','pass',10);
 play(games,a,action(a,'roll'));
 assert.equal(state(games,b).point,4);
 assert.throws(()=>play(games,b,old),/changed/);
 play(games,b,action(b,'bet','place_6',1000));
 assert.equal(state(games,b).balance,0);
 assert.throws(()=>play(games,b,action(b,'bet','place_6',10)),/Insufficient/);
 play(games,b,action(b,'take','place_6'));
 assert.equal(state(games,b).balance,1000);
 assert.equal(state(games,a).bets.length,1);
 assert.equal(store.assertAccounting(),true);
});

test('Activity rotates the dice after settled rounds and lets the shooter pass a live table',t=>{
 const {games,store}=setup(t,[3,4,2,2,2,2]);
 const {play,state}=require('../activity/server');
 const {randomUUID}=require('node:crypto');
 const players=['a','b','c'].map(id=>({id,name:id.toUpperCase()}));
 const table=userId=>({guildId:'g',channelId:'c',userId});
 const view=userId=>state(games,table(userId),players);
 const act=(userId,action,fields={})=>play(games,table(userId),{
  id:randomUUID(),action,revision:view(userId).revision,...fields,
 },players);
 act('a','bet',{pick:'pass',stake:10});
 act('a','roll');
 assert.equal(view('b').shooter,true);
 assert.equal(view('b').canRoll,false);
 act('a','bet',{pick:'pass',stake:10});
 assert.equal(view('a').canRoll,false);
 assert.equal(view('b').canRoll,true);
 act('b','roll');
 assert.equal(view('b').point,4);
 assert.equal(view('b').shooter,true);
 act('a','bet',{pick:'place_6',stake:10});
 act('b','roll');
 assert.equal(view('c').canPass,true);
 assert.equal(view('a').bets[0].kind,'place');
 assert.throws(()=>act('b','pass-shooter'),/Only the shooter/);
 const staleRevision=view('c').revision;
 act('c','pass-shooter');
 assert.equal(view('a').canRoll,true);
 assert.equal(view('a').bets[0].stake,10);
 assert.throws(()=>act('c','roll',{revision:staleRevision}),/table changed/);
 assert.equal(store.assertAccounting(),true);
});

test('Activity imports the active chat table and manages existing working wagers',t=>{
 const {games,store}=setup(t,[2,2]);
 const {createRoom}=require('../activity/room');
 const {play,state}=require('../activity/server');
 const {roll}=require('../predictions/crapsFelt');
 const a={guildId:'g',channelId:'c',userId:'a'};
 const round=games.crapsJoin({...a,pick:'pass',stake:10,context:ctx('chat-pass')});
 roll(games,a,round.id,ctx('chat-roll'));
 games.crapsPlace({...a,number:6,stake:30,context:ctx('chat-place')});
 const room=createRoom(games);
 assert.equal(room.lobby(a,2000).tables.find(table=>table.slot===4).point,4);
 assert.equal(games.crapsStatus(a),undefined);
 const {table}=room.enter(a,4,2000);
 assert.equal(state(games,table).lastRoll.sum,4);
 const act=(action,fields)=>play(games,table,{...fields,action,id:require('node:crypto').randomUUID(),revision:state(games,table).revision});
 act('working',{kind:'place',number:6,working:'off'});
 assert.equal(state(games,table).bets.find(bet=>bet.kind==='place').working,'off');
 act('take',{kind:'place',number:6});
 assert.equal(store.account('a').balance,990);
 assert.equal(store.assertAccounting(),true);
});

test('Activity room closes idle tables independently and refunds unresolved wagers after restart', t => {
 const {games,store}=setup(t,[2,2]);
 const {randomUUID}=require('node:crypto');
 const {createRoom,IDLE_MS}=require('../activity/room');
 const {play,state}=require('../activity/server');
 const a={guildId:'g',channelId:'c',userId:'a'}, b={...a,userId:'b'};
 let room=createRoom(games);
 const first=room.enter(a,1,0), second=room.enter(a,2,0);
 assert.equal(room.enter(b,1,1).id,first.id);
 assert.equal(room.get({...a,channelId:'other'},first.id),undefined);
 const act=(entry,now,action,pick,stake)=>room.play(entry,now,table=>{
  play(games,table,{id:randomUUID(),revision:state(games,table).revision,action,pick,stake});
 });
 act(first,100,'bet','pass',50);
 act(first,200,'roll');
 act(first,300,'bet','place_6',30);
 act(first,400,'bet','hardway_4',25);
 act(second,500,'bet','dont',20);
 assert.throws(()=>act(first,600,'bet','dont',10),/betting/i);
 assert.equal(room.lobby(b).tables[0].point,4);
 assert.equal(room.lobby(b).tables[1].point,0);
 assert.equal(store.account('a').balance,875);

 room=createRoom(games);
 room.expire(IDLE_MS+399);
 assert.ok(room.get(a,first.id));
 room.expire(IDLE_MS+400);
 assert.equal(room.get(a,first.id),undefined);
 assert.ok(room.get(a,second.id));
 assert.equal(store.account('a').balance,980);
 assert.equal(room.lobby(b).tables[0].open,false);
 const reopened=room.enter(b,1,IDLE_MS+401);
 assert.notEqual(reopened.id,first.id);
 assert.equal(state(games,reopened.table).lastRoll,null);
 room.expire(IDLE_MS+500);
 assert.equal(store.account('a').balance,1000);
 assert.equal(store.assertAccounting(),true);
});
test('Activity places, refunds and settles Any Seven at four to one', t => {
 const {games,store}=setup(t,[2,3,3,4]);
 const {play,state}=require('../activity/server');
 const table={guildId:'g',channelId:'c',userId:'a'};
 const act=(action,fields={})=>play(games,table,{
  id:require('node:crypto').randomUUID(),revision:state(games,table).revision,action,...fields,
 });
 act('bet',{pick:'pass',stake:10});
 act('bet',{pick:'anyseven',stake:50});
 act('take',{kind:'anyseven',number:null});
 assert.equal(state(games,table).balance,990);
 act('bet',{pick:'anyseven',stake:50});
 act('roll');
 assert.equal(state(games,table).bets.some(b=>b.kind==='anyseven'),false);
 assert.equal(state(games,table).balance,940);
 act('bet',{pick:'anyseven',stake:50});
 act('roll');
 assert.equal(state(games,table).balance,1140);
 assert.equal(state(games,table).bets.length,0);
 assert.equal(store.assertAccounting(),true);
});

test('odds can exceed 30 times the matching base wager',t=>{
 for(const target of ['pass','dont','come','dontcome']){
  const {games,store}=setup(t,[2,3,3,3]);
  const b={guildId:'g',channelId:'c',userId:'a'};
  const travel=target.endsWith('come');
  const r=games.crapsJoin({...b,pick:travel?'pass':target,stake:travel?40:1,context:ctx('join')});
  games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
  if(travel){
   games.crapsWager({...b,kind:target,stake:1,context:ctx('travel')});
   games.crapsRoll({...b,roundId:r.id,context:ctx('six')});
  }
  const odds={...b,target,number:travel?6:null};
  const balance=store.account('a').balance;
  games.crapsOdds({...odds,stake:31,context:ctx('max')});
  assert.throws(()=>games.crapsOdds({...odds,stake:1,context:ctx('extra')}),/already exist/);
  assert.equal(store.account('a').balance,balance-31);
 }
});

test('taking down the Dont Come bar leaves a traveled six in place',t=>{
 const {games}=setup(t,[2,3,3,3]);
 const b={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...b,pick:'pass',stake:10,context:ctx('join')});
 games.crapsRoll({...b,roundId:r.id,context:ctx('point')});
 games.crapsWager({...b,kind:'dontcome',stake:5,context:ctx('first')});
 games.crapsRoll({...b,roundId:r.id,context:ctx('six')});
 games.crapsWager({...b,kind:'dontcome',stake:10,context:ctx('bar')});
 assert.equal(games.crapsTakeWager({...b,kind:'dontcome',number:null,context:ctx('take-bar')}).stake,10);
 assert.equal(games.crapsTakeWager({...b,kind:'dontcome',number:6,context:ctx('take-six')}).stake,5);
});

test('Buy settles at true odds less winning commission and supports exact replay',t=>{
 for(const [number,profit] of [[4,39],[5,29],[9,29],[10,39]]){
  const {games,store}=setup(t,[3,3,Math.floor(number/2),Math.ceil(number/2),3,4]);
  const {play,state}=require('../activity/server');
  const table={guildId:'g',channelId:'c',userId:'a'};
  const view=()=>state(games,table);
  const act=(action,pick,stake,working)=>play(games,table,{id:require('node:crypto').randomUUID(),revision:view().revision,action,pick,stake,working});
  act('bet','pass',1);
  act('roll');
  assert.throws(()=>games.crapsWager({...table,kind:'buy',number:6,stake:20,context:ctx('bad')}),/valid/);
  act('bet','buy_'+number,20,'on');
  act('roll');
  const [bet]=view().rollHistory[0].results;
  assert.equal(bet.net,profit);
  assert.equal(view().balance,999+profit);
  act('bet',bet.pick,bet.stake,bet.working);
  assert.equal(view().bets.find(b=>b.kind==='buy').working,'on');
  act('roll');
  assert.equal(view().rollHistory[0].results.find(b=>b.pick===bet.pick).net,-20);
  assert.ok(state(games,{...table,userId:'b'}).rollHistory.every(r=>!r.results.length));
  assert.equal(store.assertAccounting(),true);
 }
});

test('existing capped tables preserve wagers and accept larger stakes after migration',t=>{
 const {db,games}=setup(t,[3,4]);
 const a={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...a,pick:'pass',stake:1000,context:ctx('join')});
 for(const table of ['point_craps_bets','point_craps_places','point_craps_wagers']){
  const {sql}=db.prepare('SELECT sql FROM sqlite_master WHERE name=?').get(table);
  db.exec('ALTER TABLE '+table+' RENAME TO prior');
  db.exec(sql.replace('CHECK(stake >= 1)','CHECK(stake BETWEEN 1 AND 1000)'));
  db.exec('INSERT INTO '+table+' SELECT * FROM prior; DROP TABLE prior');
 }
 new PredictionStore(db);
 games.crapsRoll({...a,roundId:r.id,context:ctx('win')});
 games.crapsJoin({...a,pick:'pass',stake:1500,context:ctx('again')});
 assert.equal(games.store.account('a').balance,500);
 assert.equal(games.store.assertAccounting(),true);
});

test('history retains ten rolls and records Place losses separately from live wins',t=>{
 const {games}=setup(t,[2,2,...Array(10).fill([3,3]).flat(),3,4]);
 const a={guildId:'g',channelId:'c',userId:'a'};
 const r=games.crapsJoin({...a,pick:'pass',stake:10,context:ctx('start')});
 const roll=i=>require('../predictions/crapsFelt').roll(games,a,r.id,ctx('roll'+i));
 roll(0);
 games.crapsPlace({...a,number:6,stake:60,context:ctx('place')});
 for(let i=1;i<=11;i++)roll(i);
 const history=require('../activity/server').state(games,a).rollHistory;
 assert.equal(history.length,10);
 assert.equal(history[0].results.find(b=>b.pick==='place_6').net,-60);
 assert.equal(history[1].results[0].net,70);
 assert.equal(history[1].results[0].pick,null);
});
