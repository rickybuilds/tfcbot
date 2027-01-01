"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),Database=require("better-sqlite3");
const {createPredictions}=require("../predictions");
function setup(t){let now=1000;const db=new Database(":memory:");const s=createPredictions({db,config:{predictionsEnabled:true},clock:()=>now,waitForRosterRetry:async()=>{},queryServerRoster:async()=>({mapName:"shutdown2",complete:true,steamIds:Array.from({length:8},(_,i)=>`STEAM_0:1:${i}`)})});t.after(()=>{s.stop();db.close();});const snapshot={matchId:"MATCH1",blueIds:["0","1","2","3"],redIds:["4","5","6","7"],offenseIds:[],steamIdsByDiscordId:Object.fromEntries(Array.from({length:8},(_,i)=>[String(i),[`STEAM_0:1:${i}`]])),serverKey:"east",mapName:"shutdown2",team1Starts:"offense"};return {s,db,snapshot,time:n=>{now=n;}};}
test("all eight start one full countdown that gameplay and disconnects cannot shorten or extend",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot);
 await s.reconcileServer("east");assert.equal(s.store.market(m.id).closes_at,121000);
 time(31000);await s.onHldsEvent({serverKey:"east",type:"prediction_live_start"});
 assert.equal(s.store.market(m.id).state,"countdown");
 await s.onHldsEvent({serverKey:"east",type:"disconnect",steamid:"STEAM_0:1:1",userid:"10"});
 assert.equal(s.store.market(m.id).closes_at,121000);
 time(120999);s.store.placeBet({marketRef:{marketId:m.id,revision:1},discordId:"spectator",pick:"blue",stake:100,context:s.context("last-moment","spectator")});
 time(121000);assert.throws(()=>s.store.cancelBet({marketRef:{marketId:m.id,revision:1},discordId:"spectator",context:s.context("late","spectator")}),/closed/);
 s.tick();assert.equal(s.store.market(m.id).state,"closed");
});
test("pregame rebalance refunds atomically; live changes never reopen",async t=>{
 const {s,db,snapshot}=setup(t),m=s.onMatchFinalized(snapshot);
 s.store.placeBet({marketRef:{marketId:m.id,revision:1},discordId:"spectator",pick:"blue",stake:100,context:s.context("bet","spectator")});
 const next={...snapshot,blueIds:["new","1","2","3"]};
 assert.throws(()=>s.applyRosterChange({matchId:"MATCH1",nextSnapshot:next,applyMatchWrites:()=>{throw new Error("injected");}}),/injected/);
 assert.equal(s.store.account("spectator").balance,900);assert.equal(s.store.market(m.id).state,"open");
 s.applyRosterChange({matchId:"MATCH1",nextSnapshot:next,applyMatchWrites:()=>{}});
 assert.equal(s.store.account("spectator").balance,1000);assert.equal(s.store.latest("MATCH1").revision,2);
 await s.onHldsEvent({serverKey:"east",type:"map",name:"shutdown2"});
 await s.onHldsEvent({serverKey:"east",type:"prediction_live_start"});
 s.applyRosterChange({matchId:"MATCH1",nextSnapshot:snapshot,applyMatchWrites:()=>{}});
 assert.equal(s.store.latest("MATCH1").state,"void");assert.equal(s.store.assertAccounting(),true);
});
test("recovery enforces expired deadlines and closes interrupted betting without a new countdown",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot);await s.reconcileServer("east");
 time(130000);await s.initialize();assert.equal(s.store.market(m.id).state,"closed");
 const next={...snapshot,matchId:"MATCH2",serverKey:"west"};const n=s.onMatchFinalized(next);
 await s.initialize();assert.equal(s.store.market(n.id).state,"closed");
 assert.equal(s.store.market(n.id).closes_at,130000);
});
test("changed official results freeze settlement before follow-up failures; duplicate result does not pay twice",t=>{
 const {s,db,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot);
 db.exec("CREATE TABLE matches(match_id TEXT PRIMARY KEY,winner TEXT,status TEXT,blue_ids TEXT,red_ids TEXT,map_name TEXT,server_name TEXT)");db.prepare("INSERT INTO matches VALUES (?,'BLUE','in_progress',?,?,?,?)").run(snapshot.matchId,JSON.stringify(snapshot.blueIds),JSON.stringify(snapshot.redIds),snapshot.mapName,snapshot.serverKey);
 s.store.placeBet({marketRef:{marketId:m.id,revision:1},discordId:"u",pick:"blue",stake:100,context:s.context("bet","u")});
 db.prepare("UPDATE matches SET status='completed'").run();s.store.startCountdown(m.id,1000);time(121000);s.tick();s.observeOfficialResult({matchId:snapshot.matchId,outcome:"blue"});s.onMatchReported({matchId:snapshot.matchId});
 assert.equal(s.store.market(m.id).state,"settled");assert.equal(s.store.market(m.id).settlement_version,1);const balance=s.store.account("u").balance;s.onMatchReported({matchId:snapshot.matchId});assert.equal(s.store.account("u").balance,balance);
 s.observeOfficialResult({matchId:snapshot.matchId,outcome:"red"});assert.equal(s.store.market(m.id).state,"review_required");
});
test("wrong-map reconciliation freezes bets and unavailable phase evidence never authorizes reopening",async t=>{
 const {s,snapshot}=setup(t),m=s.onMatchFinalized(snapshot);
 s.onHldsEvent({serverKey:"east",type:"map",name:"shutdown2"});await s.reconcileServer("east");
 s.queryServerRoster=async()=>({complete:true,mapName:"other",steamIds:[]});await s.reconcileServer("east");assert.equal(s.store.market(m.id).state,"review_required");
 s.queryServerPhase=async()=>({phase:"unknown"});await s.prepareTermsChange(snapshot.matchId);
 s.applyRosterChange({matchId:snapshot.matchId,nextSnapshot:{...snapshot,mapName:"other"},applyMatchWrites:()=>{}});assert.equal(s.store.latest(snapshot.matchId).revision,1);assert.equal(s.store.market(m.id).phase,"unknown");
});
test("roster failures identify safe causes without leaking response data or reopening reviewed markets",async t=>{
 const {s,snapshot}=setup(t),m=s.onMatchFinalized(snapshot),warnings=[];
 s.store.markReview(m.id,"historical roster/terms change");
 s.logger={warn:message=>warnings.push(message)};
 for(const [message,reason] of [
  ["Incomplete server status roster","incomplete status roster"],
  ["RCON UDP timeout - server may be busy","RCON timeout"],
  ["RCON error (attempt 1): connect ECONNREFUSED","RCON connection refused"],
  ["unexpected payload secret-password private-player-data","RCON/status query failed"]
 ]){
  s.queryServerRoster=async()=>{throw new Error(message);};
  await s.reconcileServer("east");
  assert.equal(warnings.at(-1),`[predictions] roster reconciliation failed for east: ${reason}`);
  assert.equal(s.store.market(m.id).state,"review_required");
 }
 s.queryServerRoster=async()=>({complete:true,mapName:"shutdown2",steamIds:Object.values(snapshot.steamIdsByDiscordId).flat()});
 await s.reconcileServer("east");
 assert.equal(s.store.market(m.id).state,"review_required");
 assert.equal(s.store.market(m.id).closes_at,null);
});
test("an incomplete roster during selected-map reload retries before freezing and starts a full countdown from fresh evidence",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot),query=s.queryServerRoster;
 let calls=0,waits=0;s.logger={warn:()=>{}};
 s.queryServerRoster=async key=>{calls++;if(calls===1)throw new Error("Incomplete server status roster");return query(key);};
 s.waitForRosterRetry=async()=>{
  waits++;assert.equal(s.store.market(m.id).state,"open");assert.equal(s.knownServers.has("east"),false);
  assert.equal(s.store.market(m.id).closes_at,null);
  time(5000);s.onHldsEvent({type:"map",serverKey:"east",name:"shutdown2"});
 };
 await s.reconcileServer("east");
 assert.equal(calls,2);assert.equal(waits,1);
 assert.equal(s.store.market(m.id).state,"countdown");assert.equal(s.store.market(m.id).closes_at,125000);
});
test("roster retry after a reload discards a stale complete response and confirms the current players",async t=>{
 const {s,snapshot}=setup(t),m=s.onMatchFinalized(snapshot),query=s.queryServerRoster;let calls=0;
 s.logger={warn:()=>{}};
 s.queryServerRoster=async key=>{calls++;if(calls===1){s.onHldsEvent({type:"map",serverKey:"east",name:"shutdown2"});return query(key);}return {complete:true,mapName:"shutdown2",steamIds:[]};};
 await s.reconcileServer("east");
 assert.equal(calls,2);assert.equal(s.store.market(m.id).state,"open");assert.equal(s.presence.get("east").size,0);
 assert.equal(s.store.market(m.id).closes_at,null);
});
test("transient roster failures cannot extend or reopen a countdown that expires during retry",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot),query=s.queryServerRoster;
 await s.reconcileServer("east");const deadline=s.store.market(m.id).closes_at;let calls=0;
 s.logger={warn:()=>{}};
 s.queryServerRoster=async key=>{if(++calls===1)throw new Error("Incomplete server status roster");return query(key);};
 s.waitForRosterRetry=async()=>{time(deadline);s.tick();};await s.reconcileServer("east");
 assert.equal(calls,2);assert.equal(s.store.market(m.id).closes_at,deadline);assert.equal(s.store.market(m.id).state,"closed");
 assert.throws(()=>s.store.placeBet({marketRef:{marketId:m.id,revision:1},discordId:"spectator",pick:"blue",stake:100,context:s.context("late","spectator")}),/closed/);
});
test("persistent roster failure bounds each retry burst and keeps waiting without trusting connect logs",async t=>{
 const {s,snapshot}=setup(t),m=s.onMatchFinalized(snapshot);let calls=0,waits=0;s.logger={warn:()=>{}};
 s.knownServers.add("east");
 s.queryServerRoster=async()=>{calls++;throw new Error("Incomplete server status roster");};
 s.waitForRosterRetry=async()=>{waits++;for(let i=0;i<8;i++)s.onHldsEvent({type:"connect",serverKey:"east",steamid:`STEAM_0:1:${i}`,userid:String(i+1)});};
 await s.reconcileServer("east");
 assert.equal(calls,3);assert.equal(waits,2);assert.equal(s.store.market(m.id).state,"open");
 assert.equal(s.store.market(m.id).closes_at,null);assert.equal(s.knownServers.has("east"),false);
});
test("accepted restart checks every 15 seconds; eight arrivals still get two full minutes",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot),query=s.queryServerRoster;let here=false,calls=0;
 s.queryServerRoster=async key=>{calls++;return here?query(key):{complete:true,mapName:"shutdown2",steamIds:[]};};
 s.onRestartRequested({matchId:snapshot.matchId,serverKey:"east"});
 time(15999);await s.reconcileServer("east");await s.pollRosters();assert.equal(calls,0);
 time(16000);await s.pollRosters();assert.equal(calls,1);assert.equal(s.store.market(m.id).closes_at,null);
 time(30999);await s.pollRosters();assert.equal(calls,1);
 time(31000);await s.pollRosters();assert.equal(calls,2);
 time(181000);await s.pollRosters();assert.equal(calls,3);assert.equal(s.store.market(m.id).state,"open");
 time(301000);here=true;await s.pollRosters();assert.equal(calls,4);
 assert.equal(s.store.market(m.id).closes_at,421000);
});
test("restart cannot defer another server or match, and never extends an existing deadline",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot),query=s.queryServerRoster;await s.reconcileServer("east");
 const deadline=s.store.market(m.id).closes_at;let calls=0;s.queryServerRoster=async key=>{calls++;return query(key);};
 s.onRestartRequested({matchId:"other",serverKey:"east"});await s.reconcileServer("east");assert.equal(calls,1);
 s.onRestartRequested({matchId:snapshot.matchId,serverKey:"west"});await s.reconcileServer("east");assert.equal(calls,2);
 time(5000);s.onRestartRequested({matchId:snapshot.matchId,serverKey:"east"});await s.reconcileServer("east");assert.equal(calls,2);
 time(20000);await s.pollRosters();assert.equal(calls,3);assert.equal(s.store.market(m.id).closes_at,deadline);
});
test("a restart during an in-flight query invalidates its result without freezing or starting a countdown",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot);let release;
 s.queryServerRoster=()=>new Promise(resolve=>{release=resolve;});const pending=s.reconcileServer("east");
 time(2000);s.onRestartRequested({matchId:snapshot.matchId,serverKey:"east"});
 release({complete:true,mapName:"shutdown2",steamIds:Object.values(snapshot.steamIdsByDiscordId).flat()});await pending;
 assert.equal(s.store.market(m.id).state,"open");assert.equal(s.store.market(m.id).closes_at,null);assert.equal(s.knownServers.has("east"),false);
});
test("connection logs confirm all eight after settling without waiting for the next scheduled poll",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot),query=s.queryServerRoster;let calls=0,here=false;
 s.queryServerRoster=async key=>{calls++;return here?query(key):{complete:true,mapName:"shutdown2",steamIds:[]};};
 s.onRestartRequested({matchId:snapshot.matchId,serverKey:"east"});
 for(let i=0;i<8;i++)s.onHldsEvent({type:"connect",serverKey:"east",steamid:`STEAM_0:1:${i}`,userid:String(i+1)});
 assert.equal(calls,0);assert.equal(s.store.market(m.id).closes_at,null);
 time(16000);await s.pollRosters();assert.equal(calls,1);
 time(31000);here=true;for(let i=0;i<8;i++)await s.onHldsEvent({type:"connect",serverKey:"east",steamid:`STEAM_0:1:${i}`,userid:String(i+11)});
 assert.equal(calls,2);assert.equal(s.store.market(m.id).closes_at,151000);
});
test("open card identifies unmatched players without pinging and clears stale notices",async t=>{
 const {s,snapshot}=setup(t);
 let roster={mapName:"shutdown2",complete:true,steamIds:["STEAM_0:1:99",...Object.values(snapshot.steamIdsByDiscordId).flat().slice(1)]};
 s.queryServerRoster=async()=>roster;
 const m=s.onMatchFinalized(snapshot);
 const card=()=>s.cardPayload(s.store.market(m.id));
 let edits=0;s.refreshCard=()=>{edits++;};
 await s.reconcileServer("east");
 assert.match(card().content,/7\/8\*\*\nWaiting for: <@0>$/);
 assert.deepEqual(card().allowedMentions,{parse:[]});
 const before=edits;
 await s.reconcileServer("east");assert.equal(edits,before);
 roster=null;await s.reconcileServer("east");
 assert.match(card().content,/Retrying/);assert.doesNotMatch(card().content,/Waiting for:/);
 roster={mapName:"lobby",complete:true,steamIds:Object.values(snapshot.steamIdsByDiscordId).flat()};
 await s.reconcileServer("east");assert.match(card().content,/8\/8.*\nWaiting for the voted map/);
 roster.mapName="shutdown2";await s.reconcileServer("east");
 assert.match(card().content,/Predictions close/);assert.doesNotMatch(card().content,/Roster detected|Waiting for/);
});
test("7/8 reminders ping immediately before map load, repeat every 30s and stop at eight",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot),sent=[];
 s.bindMessage(m.id,{channelId:"channel",id:"message"});
 s.refreshCard=()=>{};
 s.client={channels:{fetch:async()=>({send:async payload=>sent.push(payload)})}};
 const ids=Object.values(snapshot.steamIdsByDiscordId).flat();
 let missing=1;
 s.queryServerRoster=async()=>({complete:true,mapName:"2fort",steamIds:ids.filter((_,i)=>i!==missing)});
 s.onRestartRequested({matchId:snapshot.matchId,serverKey:"east"});
 time(16000);await s.pollRosters();
 assert.deepEqual(sent[0].allowedMentions,{parse:[],users:["1"]});
 missing=2;time(31000);await s.pollRosters();
 assert.deepEqual(sent[1].allowedMentions,{parse:[],users:["2"]});
 assert.match(sent[1].content,/<@2>/);
 time(60999);await s.reconcileServer("east");assert.equal(sent.length,2);
 time(61000);await s.pollRosters();assert.equal(sent.length,3);
 assert.match(sent[2].content,/Your turn/);
 for(let i=3;i<=28;i++){
   time(31000+(i-1)*30000);await s.pollRosters();
   assert.match(sent[i].content,/^<@2> .*Match MATCH1 is at 7\/8\.$/);
 }
 assert.match(sent[3].content,/get in the server, bitch/);
 assert.equal(new Set(sent.slice(1,28).map(p=>p.content)).size,27);
 assert.equal(sent[28].content,sent[1].content);
 missing=1;time(871000);await s.pollRosters();
 assert.equal(sent[29].content,sent[0].content);
 missing=-1;time(901000);await s.pollRosters();
 assert.equal(sent.length,30);assert.equal(s.store.market(m.id).state,"open");
});
test("6/8 tags both missing players once and keeps the remaining player on schedule",async t=>{
 const {s,snapshot,time}=setup(t),m=s.onMatchFinalized(snapshot),sent=[];
 s.bindMessage(m.id,{channelId:"channel",id:"message"});
 s.refreshCard=()=>{};
 s.client={channels:{fetch:async()=>({send:async payload=>sent.push(payload)})}};
 const ids=Object.values(snapshot.steamIdsByDiscordId).flat();
 let count=5;
 s.queryServerRoster=async()=>({complete:true,mapName:"2fort",steamIds:ids.slice(0,count)});
 await s.reconcileServer("east");assert.equal(sent.length,0);
 count=6;time(16000);await s.reconcileServer("east");
 assert.deepEqual(sent[0].allowedMentions,{parse:[],users:["6","7"]});
 assert.equal(sent[0].content,"<@6> <@7> please join the server. Match MATCH1 is at 6/8.");
 count=7;time(31000);await s.reconcileServer("east");assert.equal(sent.length,1);
 time(46000);await s.reconcileServer("east");
 assert.deepEqual(sent[1].allowedMentions,{parse:[],users:["7"]});
 assert.match(sent[1].content,/^<@7> .*Your turn.*7\/8\.$/);
});
test("failed startup accounting keeps refreshing the map and roster with betting disabled",async t=>{
 const {s,db,snapshot,time}=setup(t);
 s.store.ensureAccount("reader",s.context("grant"));
 db.prepare("UPDATE prediction_accounts SET balance=balance+1").run();
 let pulse;
 t.mock.method(global,"setInterval",fn=>{pulse=fn;return {unref(){}};});
 await assert.rejects(s.initialize(),/invariant/);
 assert.equal(s.store.accountingReport().difference,1n);
 assert.equal(s.store.metadata("paused"),"1");
 const m=s.onMatchFinalized(snapshot),full=s.queryServerRoster;
 s.queryServerRoster=async()=>({complete:true,mapName:"lobby",steamIds:[]});
 const poll=async()=>{pulse();await new Promise(resolve=>setImmediate(resolve));};
 await poll();
 const card=()=>s.cardPayload(s.store.market(m.id));
 assert.match(card().content,/Waiting for the voted map/);
 s.queryServerRoster=async()=>({...await full(),steamIds:(await full()).steamIds.slice(1)});
 time(16000);await poll();
 assert.match(card().content,/7\/8/);assert.match(card().content,/Waiting for: <@0>/);
 assert.doesNotMatch(card().content,/Waiting for the voted map/);
 assert.match(card().content,/Predictions paused/);
 assert.equal(card().components[0].toJSON().components[0].disabled,true);
 s.queryServerRoster=full;time(31000);await poll();
 assert.equal(s.store.market(m.id).state,"countdown");
 time(151000);await poll();assert.equal(s.store.market(m.id).state,"closed");
 assert.equal(s.store.accountingReport().difference,1n);
});
