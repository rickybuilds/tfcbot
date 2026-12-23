"use strict";
const test=require('node:test'),assert=require('node:assert/strict'),Database=require('better-sqlite3');
const {PredictionStore}=require('../predictions/store');
let seq=0;const context=()=>({operationKey:`exact:${++seq}`,actorId:'owner',reason:'accounting regression',now:100});
function setup(t){const db=new Database(':memory:');t.after(()=>db.close());return new PredictionStore(db);}

test('aggregate accounting remains exact after two-point escrow above the safe global number range',t=>{
 const s=setup(t);
 for(const user of ['u','v','w'])s.adjust(user,Number.MAX_SAFE_INTEGER-1000,context());
 const m=s.createMarket({matchId:'EXACT',blueIds:['b1','b2','b3','b4'],redIds:['r1','r2','r3','r4'],offenseIds:[],serverKey:'east',mapName:'shutdown2'},context());
 s.placeBet({marketRef:{marketId:m.id,revision:1},discordId:'u',pick:'blue',stake:2,context:context()});
 assert.equal(s.account('u').balance,9007199254740989);assert.equal(s.bets(m.id)[0].stake,2);assert.equal(s.assertAccounting(),true);
 s.cancelBet({marketRef:{marketId:m.id,revision:1},discordId:'u',context:context()});assert.equal(s.assertAccounting(),true);
});

test('aggregate accounting does not overflow SQLite signed-64-bit sums',t=>{
 const s=setup(t);
 s.atomic(()=>{for(let n=0;n<1025;n++)s.adjust(`large:${n}`,Number.MAX_SAFE_INTEGER-1000,context());});
 assert.equal(s.assertAccounting(),true);
});

test('exact accounting still rejects mismatched issuance and individual account history',t=>{
 const s=setup(t);s.ensureAccount('u',context());s.ensureAccount('v',context());
 s.db.prepare('UPDATE prediction_accounts SET balance=balance+1 WHERE discord_id=?').run('u');assert.throws(()=>s.assertAccounting(),/invariant/i);
 s.db.prepare('UPDATE prediction_accounts SET balance=balance-1 WHERE discord_id=?').run('v');assert.throws(()=>s.assertAccounting(),/history/i);
});

test('read-only breakdown isolates a 200 point surplus from 100 held in a match',t=>{
 const s=setup(t);
 const m=s.createMarket({matchId:'TRACE',blueIds:['b1','b2','b3','b4'],redIds:['r1','r2','r3','r4'],offenseIds:[],serverKey:'east',mapName:'shutdown2'},context());
 s.placeBet({marketRef:{marketId:m.id,revision:1},discordId:'u',pick:'blue',stake:100,context:context()});
 s.change('u',200,context(),{kind:'game_payout',entryKey:'payout',metadata:{game:'craps'}});
 s.db.pragma('query_only=ON');
 const {report,rows}=require('../tools/predictionAccounting').audit(s.db);
 assert.equal(report.difference,200n);
 assert.equal(report.mismatchedAccounts,0);
 assert.deepEqual(Object.fromEntries(rows),{'match TRACE revision 1':{difference:0n,held:100n},craps:{difference:200n,held:0n}});
});

test('poker audit separates a pending hand from an unmatched payout and ignores settled hands',t=>{
 const s=setup(t);
 const {PointGames}=require('../predictions/games');
 const {play}=require('../predictions/arcade');
 const games=new PointGames(s,{randomInt:()=>0});
 const start=()=>play(games,'poker','u',{action:'start',stake:100},context());
 const round=start();
 play(games,'poker','u',{action:'draw',version:round.version,hold:Array(5).fill(true)},context());
 start();
 s.change('u',200,context(),{kind:'game_payout',entryKey:'payout',metadata:{game:'poker'}});
 s.db.pragma('query_only=ON');
 const {poker}=require('../tools/predictionAccounting').audit(s.db);
 assert.deepEqual(poker.map(h=>[h.debited,h.held,h.difference]),[[100n,100n,0n],[0n,0n,200n]]);
});

test('Poker recovery verifies both refunds, preserves balances and runs once',t=>{
 const s=setup(t);
 const {PointGames}=require('../predictions/games');
 const {play}=require('../predictions/arcade');
 const {repair}=require('../tools/reconcilePokerRefunds');
 const games=new PointGames(s,{randomInt:()=>0});
 function next(id){
   s.db.prepare("INSERT INTO prediction_transactions(id,kind,amount,operation_key,entry_key,actor_id,created_at) VALUES (?,'marker',0,?,'marker','system',1)").run(id-1,String(id));
 }
 for(const id of ['a','b'])s.ensureAccount(id,context());
 next(68323);
 const round=play(games,'poker','b',{action:'start',stake:100},context());
 play(games,'poker','b',{action:'draw',version:round.version,hold:Array(5).fill(true)},context());
 next(69551);
 play(games,'poker','a',{action:'start',stake:100},context());
 next(71401);
 for(const [id,user] of [[69551,'a'],[68323,'b']]){
   const ctx={...context(),operationKey:'poker-recovery:'+id};
   s.operation(ctx,'poker-refund:'+id,()=>{
     s.change(user,100,ctx,{kind:'game_payout',entryKey:'refund',metadata:{game:'poker',refund:true,originalTransaction:id}});
     return {refunded:100};
   });
 }
 const before=['a','b'].map(id=>s.account(id));
 const fs=require('node:fs'),path=require('node:path');
 const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'poker-cli-'));
 const file=path.join(dir,'fixture.db');
 fs.writeFileSync(file,s.db.serialize());
 t.after(()=>{for(const name of fs.readdirSync(dir))fs.unlinkSync(path.join(dir,name));fs.rmdirSync(dir);});
 const cli=(...args)=>require('node:child_process').spawnSync(process.execPath,
   [require.resolve('../tools/reconcilePokerRefunds'),...args],
   {encoding:'utf8',env:{...process.env,HOME:dir,USERPROFILE:dir,DB_PATH:file}});
 assert.equal(cli('--apply-house-credit.').status,2);
 assert.match(cli().stdout,/Preview only/);
 const applied=cli('--apply-house-credit');
 assert.equal(applied.status,0,applied.stderr);
 assert.match(applied.stdout,/Backup .*\s+Apply: Reconciled/);
 assert.match(cli('--apply-house-credit').stdout,/Already reconciled/);
 const backups=fs.readdirSync(dir).filter(name=>name.startsWith('tfcbot-poker-'));
 assert.equal(backups.length,1);
 const backup=new Database(path.join(dir,backups[0]),{readonly:true});
 try{assert.match(repair(backup),/Verified/);}finally{backup.close();}
 assert.match(repair(s.db),/Verified/);
 assert.equal(s.accountingReport().difference,200n);
 const saved=s.metadata('casino:poker:a');
 s.setMetadata('casino:poker:a',JSON.stringify({version:'different',stake:100}));
 assert.throws(()=>repair(s.db,true),/Unverified/);
 s.setMetadata('casino:poker:a',saved);
 assert.match(repair(s.db,true),/passed/);
 assert.equal(s.assertAccounting(),true);
 assert.equal(s.metadata('casino:poker:a'),'null');
 assert.match(repair(s.db,true),/Already/);
 assert.deepEqual(['a','b'].map(id=>s.account(id)),before);
});
