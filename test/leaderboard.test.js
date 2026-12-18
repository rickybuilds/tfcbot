const test=require('node:test');
const assert=require('node:assert/strict');
const Database=require('better-sqlite3');
const {PredictionStore}=require('../predictions/store');
const {PointGames}=require('../predictions/games');
const {createLeaderboard}=require('../activity/leaderboard');
const {createRocket}=require('../predictions/rocket');
const {play}=require('../predictions/arcade');
const {randomUUID}=require('node:crypto');
const context=(operationKey,actorId='a',now=1000)=>({operationKey,actorId,now});
function setup(t){
 const db=new Database(':memory:');
 t.after(()=>db.close());
 const store=new PredictionStore(db);
 const games=new PointGames(store,{randomInt:()=>0});
 const board=createLeaderboard(store);
 store.setMetadata('casino:player-name:a','Ace');
 return {games,board};
}
test('leaderboard counts settled stakes, duels and net profit separately for each viewer',t=>{
 const {games,board}=setup(t);
 games.coinflip({userId:'a',stake:30,pick:'heads',context:context('win')});
 games.coinflip({userId:'a',stake:10,pick:'tails',context:context('loss')});
 games.challenge({guildId:'g',userId:'a',opponentId:'b',stake:100,context:context('challenge')});
 games.accept({guildId:'g',userId:'b',challengeId:'challenge',context:context('accept','b',1100)});
 assert.deepEqual(board('a')[0],{name:'Ace',you:true,games:[{game:'coinflip',profit:20,volume:40},{game:'duel',profit:100,volume:100}]});
 assert.equal(board('b')[0].you,false);
 assert.deepEqual(board('b')[1].games,[{game:'duel',profit:-100,volume:100}]);
});
test('pending hands and refunded wagers stay out of rankings while settled flights appear',t=>{
 const {games,board}=setup(t);
 const table={userId:'a',guildId:'g',channelId:'c'};
 const rocket=createRocket(games);
 const session={table,name:'Ace'};
 const round=rocket.visit(session,null,1000);
 rocket.visit(session,{action:'bet',stake:1000,auto:150,roundId:round.id,id:randomUUID()},1200);
 assert.deepEqual(board('a',1200),[]);
 rocket.tick(21000);
 for(const game of ['highlow','poker'])play(games,game,'a',{action:'start',stake:10},context(game));
 games.crapsJoin({...table,pick:'dont',stake:10,context:context('line')});
 const expected=[{game:'rocket',volume:1000,profit:500}];
 assert.deepEqual(board('a',22000)[0].games,expected);
 games.crapsTakeLine({...table,context:context('refund')});
 assert.deepEqual(board('a',33000)[0].games,expected);
});
