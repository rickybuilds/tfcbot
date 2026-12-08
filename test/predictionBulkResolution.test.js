"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),Database=require("better-sqlite3");
const {createPredictions}=require("../predictions");

function setup(t){
  let now=1000,id=0;
  const db=new Database(":memory:");t.after(()=>db.close());
  const s=createPredictions({db,config:{predictionsEnabled:false,predictionsOwnerId:"owner"},clock:()=>now});
  const refreshed=[];s.refreshCard=id=>refreshed.push(id);s.queueSettlementReceipts=()=>{};
  db.exec("CREATE TABLE matches(match_id TEXT PRIMARY KEY,winner TEXT,status TEXT,blue_ids TEXT,red_ids TEXT,map_name TEXT,server_name TEXT)");
  const messages=[],publicMessages=[];
  const message={get id(){return `bulk-command:${++id}`;},author:{id:"owner",send:async p=>messages.push(p)},channel:{send:async p=>publicMessages.push(p)}};
  function game(matchId,winner="red",{mismatch=false,completed=true,bet=true}={}){
    const snapshot={matchId,blueIds:["b1","b2","b3","b4"],redIds:["r1","r2","r3","r4"],offenseIds:[],steamIdsByDiscordId:{},serverKey:"east",mapName:"raiden9",team1Starts:"offense"};
    const m=s.store.createMarket(snapshot,s.context("create"));
    if(bet)s.store.placeBet({marketRef:{marketId:m.id,revision:1},discordId:"bettor",pick:"red",stake:100,context:s.context("bet","bettor")});
    s.store.markReview(m.id,"official result received before betting deadline");
    db.prepare("INSERT INTO matches VALUES (?,?,?,?,?,?,?)").run(matchId,winner,completed?"completed":"in_progress",JSON.stringify(mismatch?["other","b2","b3","b4"]:snapshot.blueIds),JSON.stringify(snapshot.redIds),"raiden9","east");
    return m;
  }
  async function preview(target="all",reason="Owner reviewed historical prediction backlog"){
    await s.handleAdminCommand(message,["resolvebulk",target,reason]);return messages.at(-1);
  }
  async function confirm(payload,user="owner"){
    const i={id:`click:${++id}`,customId:payload.components[0].components[0].data.custom_id,user:{id:user},reply:async function(p){this.response=p;}};
    await s.handleInteraction(i);return i.response;
  }
  const text=p=>p.files?p.files[0].attachment.toString():p.content;
  return {s,db,message,messages,publicMessages,refreshed,game,preview,confirm,text,time:n=>now=n};
}

test("bulk preview skips conflicts and ongoing games; one confirmation settles and corrects exactly once",async t=>{
  const {s,db,game,preview,confirm,text,refreshed,publicMessages}=setup(t);
  const first=game("FIRST"),second=game("SECOND","blue"),changed=game("CHANGED"),conflict=game("CONFLICT","red",{mismatch:true});
  game("ONGOING","red",{completed:false});game("NOBETS","tie",{bet:false});
  s.store.settleReviewedMarket({marketId:changed.id,outcome:"red",context:s.context("prior","owner","previous settlement")});
  db.prepare("UPDATE matches SET winner='blue' WHERE match_id='CHANGED'").run();s.store.markReview(changed.id,"official result changed; owner correction required");
  const before=s.store.account("bettor").balance,p=await preview();
  assert.ok(p.components);assert.match(text(p),/CHANGED: correct blue/);assert.match(text(p),/SKIPPED CONFLICT.*teams/);assert.match(text(p),/SKIPPED ONGOING/);
  assert.equal(s.store.market(first.id).state,"review_required");assert.equal(s.store.account("bettor").balance,before);
  assert.match((await confirm(p)).content,/3 settled, 1 corrected, 2 skipped/);
  assert.equal(s.store.market(first.id).result,"red");assert.equal(s.store.market(second.id).result,"blue");assert.equal(s.store.market(changed.id).settlement_version,2);assert.equal(s.store.market(conflict.id).state,"review_required");
  assert.ok(refreshed.includes(first.id));assert.ok(!refreshed.includes(conflict.id));
  const balances=db.prepare("SELECT * FROM prediction_accounts ORDER BY discord_id").all();
  await confirm(p);assert.deepEqual(db.prepare("SELECT * FROM prediction_accounts ORDER BY discord_id").all(),balances);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM prediction_transactions WHERE kind='bulk_resolution'").get().n,1);assert.equal(s.store.assertAccounting(),true);assert.equal(publicMessages.length,0);
});

test("bulk confirmation refuses nonowners, expires, and invalidates the entire batch on report or bet changes",async t=>{
  const {s,db,message,game,preview,confirm,time}=setup(t);game("FIRST");game("SECOND");
  message.author.id="admin";assert.equal((await preview()).components,undefined);message.author.id="owner";
  let p=await preview();assert.match((await confirm(p,"admin")).content,/owner/i);
  time(61000);assert.match((await confirm(p)).content,/expired/i);time(62000);
  p=await preview();db.prepare("UPDATE matches SET winner='blue' WHERE match_id='SECOND'").run();assert.match((await confirm(p)).content,/changed/i);
  p=await preview();db.prepare("UPDATE prediction_bets SET pick='blue' WHERE market_id=(SELECT id FROM prediction_markets WHERE match_id='SECOND')").run();assert.match((await confirm(p)).content,/changed/i);
  assert.equal(s.store.latest("FIRST").state,"review_required");assert.equal(s.store.latest("SECOND").state,"review_required");assert.equal(s.store.account("bettor").balance,800);assert.equal(s.store.assertAccounting(),true);
});

test("a failure in a later bulk payout rolls back all games and the same confirmation can retry",async t=>{
  const {s,db,game,preview,confirm}=setup(t);game("FIRST");const second=game("SECOND");const p=await preview();
  db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON prediction_transactions WHEN NEW.market_id=${second.id} AND NEW.kind='settlement' BEGIN SELECT RAISE(ABORT,'injected payout failure'); END`);
  await confirm(p);
  for(const id of ["FIRST","SECOND"]){assert.equal(s.store.latest(id).state,"review_required");assert.equal(s.store.latest(id).closed_at,null);}
  assert.equal(s.store.account("bettor").balance,800);assert.equal(db.prepare("SELECT COUNT(*) n FROM prediction_transactions WHERE kind IN ('allocation','owner_settlement','bulk_resolution')").get().n,0);assert.equal(s.store.assertAccounting(),true);
  db.exec("DROP TRIGGER fail_second");assert.match((await confirm(p)).content,/2 settled/);assert.equal(s.store.assertAccounting(),true);
});

test("explicit bulk IDs deduplicate, keep skipped games excluded, and do not expand at confirmation",async t=>{
  const {s,game,preview,confirm,text}=setup(t);game("FIRST");game("OUTSIDE");
  const p=await preview("FIRST,FIRST,MISSING");assert.match(text(p),/resolution of 1 games; 1 skipped/);
  game("MISSING");await confirm(p);
  assert.equal(s.store.latest("FIRST").state,"settled");assert.equal(s.store.latest("OUTSIDE").state,"review_required");assert.equal(s.store.latest("MISSING").state,"review_required");
  assert.equal((await preview("all","")).components,undefined);assert.equal((await preview("FIRST,,OUTSIDE")).components,undefined);
});

test("large bulk previews attach full details; blocked DMs never pay or leak publicly",async t=>{
  const {s,message,messages,game,preview,text,publicMessages,db}=setup(t);
  for(let n=0;n<20;n++)game(`GAME${n}`,"red",{bet:false});
  const p=await preview();assert.ok(p.files);assert.ok(p.content.length<2000);assert.match(text(p),/GAME19/);assert.ok(p.components);
  message.author.send=async()=>{throw new Error("DM blocked");};await preview();assert.equal(s.store.latest("GAME0").state,"review_required");assert.equal(publicMessages.length,0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM prediction_transactions WHERE kind='allocation'").get().n,0);
  message.author.send=async p=>messages.push(p);
  assert.equal((await preview(Array.from({length:51},(_,n)=>`GAME${n}`).join(","))).components,undefined);
});

test("empty or wholly ineligible bulk requests offer no confirmation",async t=>{
  const {game,preview,text}=setup(t);assert.match(text(await preview()),/No eligible/);
  game("BAD","red",{mismatch:true});const p=await preview();assert.equal(p.components,undefined);assert.match(text(p),/SKIPPED BAD/);
});
