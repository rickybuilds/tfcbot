const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const Database=require('better-sqlite3');
const {PredictionStore}=require('../predictions/store');
const {PointGames}=require('../predictions/games');
const {createRocket,held}=require('../predictions/rocket');
function setup(t,sample=48500000){
 const db=new Database(':memory:');
 t.after(()=>db.close());
 const store=new PredictionStore(db);
 const games=new PointGames(store,{randomInt:()=>sample-1});
 const rocket=createRocket(games);
 const player=(userId,channelId='c')=>({table:{guildId:'g',channelId,userId},name:userId});
 const a=player('a'),b=player('b');
 const round=rocket.visit(a,null,1000);
 const bet=auto=>({action:'bet',roundId:round.id,stake:100,id:randomUUID(),auto});
 const cash=()=>({action:'cash',roundId:round.id,id:randomUUID()});
 return {games,store,rocket,a,b,player,round,bet,cash};
}
test('shared flight hides the result and auto targets, manual payout is idempotent',t=>{
 const {rocket,a,b,player,round,bet,cash,store}=setup(t);
 const request=bet(190);
 rocket.visit(a,request,2000);
 rocket.visit(a,request,2001);
 assert.equal(held(store,'a'),100n);
 assert.equal(store.loanStatus('a').wagered,'0');
 assert.throws(()=>rocket.visit(a,bet(),3000),/already joined/);
 const view=rocket.visit(b,bet(),4000);
 assert.equal(store.assertAccounting(),true);
 assert.equal(view.id,round.id);
 assert.equal(view.launch,16000);
 assert.equal(view.players.length,2);
 assert.equal(view.players[0].auto,undefined);
 assert.equal(view.finish,undefined);
 assert.equal(view.crash,undefined);
 assert.notEqual(rocket.visit(player('c','other'),null,4000).id,round.id);
 assert.throws(()=>rocket.visit(a,cash(),15999),/closed/);
 const action=cash();
 assert.equal(rocket.visit(a,action,20100).balance,1050);
 assert.equal(rocket.visit(a,action,20500).balance,1050);
 assert.throws(()=>rocket.visit(a,cash(),20600),/closed/);
 assert.equal(rocket.visit(b,null,23000).balance,900);
 assert.equal(store.assertAccounting(),true);
});
test('restart settles offline auto below crash, loses ties, and rejects late cash-outs',t=>{
 const {rocket,a,b,games,store,bet,cash}=setup(t);
 rocket.visit(a,bet(150),1001);
 rocket.visit(b,bet(200),1002);
 const restarted=createRocket(games);
 restarted.tick(24000);
 restarted.tick(24001);
 assert.equal(store.account('a').balance,1050);
 assert.equal(store.account('b').balance,900);
 assert.equal(held(store,'b'),0n);
 assert.throws(()=>restarted.visit(b,cash(),24002),/closed/);
 const next=restarted.visit(a,null,28000);
 assert.equal(next.rate,100);
 assert.deepEqual(next.history,[{rate:200,safe:false}]);
 assert.throws(()=>restarted.visit(a,bet(),28001),/changed/);
 assert.equal(store.assertAccounting(),true);
});
test('validates wagers, launch cutoff, pause and history length',t=>{
 const {rocket,a,store,bet}=setup(t,100000000);
 assert.throws(()=>rocket.visit(a,bet(100),1100),/Choose/);
 assert.throws(()=>rocket.visit(a,{...bet(),stake:1001},1200),/Stake/);
 store.setMetadata('paused',1);
 assert.throws(()=>rocket.visit(a,bet(),1300),/paused/);
 store.setMetadata('paused',0);
 assert.throws(()=>rocket.visit(a,bet(),16000),/closed/);
 let view;
 for(let i=1;i<=21;i++){
 rocket.visit(a,null,1000+i*20000);
 view=rocket.visit(a,null,16000+i*20000);
 }
 assert.equal(view.history.length,20);
 assert.equal(view.phase,'crashed');
});
test('surviving the ceiling pays once even without a manual cash-out',t=>{
 const {rocket,a,bet,store}=setup(t,1);
 rocket.visit(a,{...bet(),stake:1000},1200);
 rocket.tick(65000);
 const view=rocket.visit(a,null,65001);
 assert.equal(view.phase,'landed');
 assert.equal(view.balance,100000);
 assert.equal(store.assertAccounting(),true);
});
