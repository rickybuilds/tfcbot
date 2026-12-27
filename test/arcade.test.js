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
 const act=(id,body={action:'start',stake:10})=>play(games,game,'a',body,{operationKey:String(id),actorId:'a',now:id});
 return {store,act};
}
for(const [game,returned] of [['slots',50],['plinko',100]]){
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
  assert.ok(paylines.every(path => path.every((pos,i) => Math.floor(pos/3) === i)));
  const {act} = table(t, 'slots');
  const spin = lines => act(1, {action:'start', stake:10, lines});
  for (const invalid of [0, 28, 1.5, null, '3']) assert.throws(() => spin(invalid), /lines/);
  assert.equal(spin(1).returned, 50);
  assert.throws(() => spin(2), /conflict/);
});

test('slots pay wilds on selected paths and round only after summing', t => {
  const {act} = table(t, 'slots', [0,93,17, 0,93,34, 0,93,50]);
  const result = act(1, {action:'start', stake:10, lines:3});
  assert.deepEqual(result.frames[0].wins, [0,1]);
  assert.equal(result.returned, Math.floor(850/3));
});

test('bonus keys carry over, retrigger and settle once with growing wild boost', t => {
  const {act,store} = table(t, 'slots', [
    95,95,95,0,0,0,0,0,0,
    95,93,95,0,0,0,0,0,0,
    95,0,0,0,0,0,0,0,0,99,
  ]);
  const body = {action:'start', stake:10, lines:1};
  const result = act(1, body);
  assert.equal(result.frames.length, 8);
  assert.equal(result.frames[1].extra, 2);
  assert.equal(result.frames[2].award, 50);
  assert.equal(result.returned, 10 * (10 + 6 * 15 + 50));
  assert.deepEqual(act(1, body), result);
  assert.equal(store.account('a').balance, 990 + result.returned);
});

test('continuous retriggers stop at fifteen free spins', () => {
  const result = require('../predictions/slots').spinSlots(() => 99);
  assert.equal(result.frames.length, 16);
  assert.equal(result.frames.at(-1).remaining, 0);
  assert.equal(result.multiplier, 15 * 3 * 50);
});
