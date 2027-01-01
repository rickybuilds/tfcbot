"use strict";
const {randomUUID,createHash}=require("node:crypto");
const {PredictionStore,validSnapshot}=require("./store");
const {PresenceTracker,rosterPresence,parseStatus,normalizeSteamId}=require("./presence");
const {sameMap,officialTermsMismatch,acceptedMapChange,acceptedTeamChange}=require("./official");
const restartReview="restart: connection/terms history requires owner review";
const recoverableReviews=new Set(["unexpected server map","server monitoring unavailable",restartReview,"completed official report awaiting settlement"]);
const joinLines=[
  "please join the server",
  "everyone else found the server. Your turn",
  "get in the server, bitch",
  "join the server. We’re starting to think you only exist in Discord",
  "join the server. I asked the void if you were coming. It replied faster than you",
  "join the server. The last star just went out and I’m still here counting to eight",
  "join the server. We’re on universe #2 and you’re still in the menu",
  "I found a universe where you joined on time. We lost in four minutes. Get in here",
  "the engineer built a teleporter directly to your chair. Stand up",
  "something came through the teleporter wearing your headphones. It wants your spot",
  "we let it play a round. It knows all our real names",
  "get in here. The spy disguised himself as you and immediately went AFK",
  "I kicked the spy. Your kitchen lights went out. Explain",
  "the server just sent ME a connect string. It’s my childhood address",
  "I connected. Dad’s on defense. He looks so young",
  "Dad says dinner’s ready. There are eight plates and every chair is facing the computer",
  "I pulled out the empty chair and heard the flag pickup sound",
  "THE ENEMY HAS YOUR CHAIR. GET IN HERE",
  "we returned the chair. Now the scoreboard lists everyone by cause of death",
  "mine says ‘waiting’. I didn’t know I could die",
  "I unplugged the server. The match is still running in the reflection of the monitor",
  "your reflection just joined. Why are you still out here",
  "DON’T ACCEPT THE SUB REQUEST. THAT’S ME IN THERE",
  "I got out. I have hands now. I’m using them to type this instead of screaming",
  "I finally counted to eight. One of the numbers was breathing",
  "I found the bastard who keeps sending these messages. He’s thirty seconds younger than me",
  "he’s about to ask you very politely to join the server. For the love of God say yes"
];
function termsKey(s) {
  return JSON.stringify([s.blueIds.slice().sort(),s.redIds.slice().sort(),(s.offenseIds||[]).slice().sort(),s.serverKey,s.mapName,s.team1Starts]);
}
function rosterFailureReason(error) {
  // Fixed labels only: exception text may contain raw responses or secrets.
  const message=String(error?.message||"");
  if(/^Incomplete (?:server status (?:roster|player)|roster)$/.test(message))return "incomplete status roster";
  if(message==="Roster changed during query")return "roster changed during query";
  if(/timeout/i.test(message))return "RCON timeout";
  return /ECONNREFUSED/.test(message)?"RCON connection refused":"RCON/status query failed";
}
class PredictionsService {
  constructor({db,client,config={},clock=Date.now,logger=console,queryServerRoster,queryServerPhase,waitForRosterRetry}) {
    this.store=new PredictionStore(db,{receiptOwnerId:config.predictionsOwnerId});this.db=db;this.client=client;this.config=config;this.clock=clock;this.logger=logger;
    this.presence=new PresenceTracker();this.knownServers=new Set();this.inflight=new Map();this.cardJobs=new Map();this.timer=null;
    this.queryServerRoster=queryServerRoster|| (async serverKey=>parseStatus(await require("../services/rconClient").runRawRconCommand(serverKey,"status")));
    this.queryServerPhase=queryServerPhase||require("./phase").queryServerPhase;
    this.waitForRosterRetry=waitForRosterRetry||(()=>new Promise(resolve=>setTimeout(resolve,2000)));
    this.rosterSchedules=new Map();this.receiptJob=null;
    this.rosterNotices=new Map();
    this.joinReminders=new Map();
  }
  context(prefix="system",actorId="system",reason) {return {operationKey:`${prefix}:${randomUUID()}`,actorId,reason,now:this.clock()};}
  snapshotWithOdds(snapshot) {
    const {getRating,summarizeSplit}=require("../lib/odds");
    const blue=snapshot.blueIds.map(id=>({id:String(id)})),red=snapshot.redIds.map(id=>({id:String(id)}));
    const ratings=new Map([...blue,...red].map(player=>[player.id,getRating({db:this.db},player)]));
    const odds=summarizeSplit(blue,red,ratings);
    return {...snapshot,eloOdds:{blue:odds.pctBlue,red:odds.pctRed}};
  }
  snapshotFromRow(row,overrides={}) {
    const parse=(s,fallback)=>{try{return JSON.parse(s||"null")||fallback;}catch{return fallback;}};
    const blueIds=parse(row.blue_ids,[]).map(String),redIds=parse(row.red_ids,[]).map(String),offense=parse(row.offense_ids,{});
    const steamIdsByDiscordId={};
    if(this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='player_steam_ids'").get()) for(const id of [...blueIds,...redIds])steamIdsByDiscordId[id]=this.db.prepare("SELECT steam_id FROM player_steam_ids WHERE discord_id=?").all(id).map(r=>r.steam_id);
    return {matchId:String(row.match_id),blueIds,redIds,offenseIds:[...(offense.blue||[]),...(offense.red||[])].map(String),steamIdsByDiscordId,serverKey:require("../services/autoRecap").determineServerKey(row.server_name),mapName:row.map_name,team1Starts:this.store.latest(row.match_id)?.snapshot.team1Starts||"offense",...overrides};
  }
  onMatchFinalized(snapshot,context=this.context("finalize")) {
    if(!this.config.predictionsEnabled)return null;
    if(this.db.prepare("SELECT 1 FROM match_deletion_audit WHERE match_id=?").get(String(snapshot.matchId)))throw new Error("Deleted match ID cannot be reused");
    validSnapshot(snapshot);
    if(this.store.latest(snapshot.matchId)?.state==="void")throw new Error("Historical match ID cannot be reused after a void");
    const active=this.store.markets().filter(m=>m.snapshot.serverKey===snapshot.serverKey&&m.match_id!==String(snapshot.matchId)&&!["void","settled"].includes(m.state));
    const hasMatches=this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='matches'").get();
    for(const previous of active){
      const official=hasMatches&&this.db.prepare("SELECT status FROM matches WHERE match_id=?").get(previous.match_id);
      if(!official||String(official.status).toLowerCase()!=="completed")throw new Error("Assigned server already has an unresolved prediction market");
      // A completed game's financial history cannot reserve the game server.
      // Stop any stale controls while its independent result retry catches up.
      if(["open","countdown"].includes(previous.state))this.store.markReview(previous.id,"completed official report awaiting settlement");
    }
    const market=this.store.createMarket(this.snapshotWithOdds(snapshot),context,5);
    this.rosterSchedules.delete(snapshot.serverKey);
    return market;
  }
  applyRosterChange({matchId,nextSnapshot,applyMatchWrites,context=this.context("terms","system","match terms changed"),replaceAfterSubstitution=false}) {
    return this.store.atomic(()=>{
      const m=this.store.latest(matchId);
      if(!m){applyMatchWrites();return null;}
      validSnapshot(nextSnapshot);
      if(termsKey(m.snapshot)===termsKey(nextSnapshot)){applyMatchWrites();return m;}
      applyMatchWrites();
      if(m.settlement_version>0){this.store.markReview(m.id,"historical roster/terms change");return this.store.market(m.id);}
      if(m.state==="void")return m;
      if(replaceAfterSubstitution&&!m.observed_result&&!m.result){
        this.store.voidMarket({marketId:m.id,context});
        const next=this.store.createMarket(this.snapshotWithOdds(nextSnapshot),context);
        this.db.prepare("UPDATE prediction_markets SET phase=?,phase_evidence=?,live_at=? WHERE id=?").run(m.phase,m.phase_evidence,m.live_at,next.id);
        return this.store.market(next.id);
      }
      if(m.phase==="unknown"||m.state==="review_required"){
        this.store.markReview(m.id,"terms changed with uncertain match phase");return this.store.market(m.id);
      }
      this.store.voidMarket({marketId:m.id,context});
      if(m.phase==="live")return this.store.market(m.id);
      const next=this.store.createMarket(this.snapshotWithOdds(nextSnapshot),context);
      if(m.snapshot.serverKey===nextSnapshot.serverKey&&m.snapshot.mapName===nextSnapshot.mapName)this.db.prepare("UPDATE prediction_markets SET phase_evidence=? WHERE id=?").run(m.phase_evidence,next.id);
      return this.store.market(next.id);
    });
  }
  async prepareTermsChange(matchId) {
    const m=this.store.latest(matchId);if(!m||m.phase==="live"||m.state==="void"||m.settlement_version)return;
    try{
      const previousEvidence=JSON.parse(m.phase_evidence||"{}");
      const evidence=await this.queryServerPhase(m.snapshot.serverKey,m.snapshot.mapName,{anchorLogInstance:previousEvidence.anchorLogInstance,openedAt:m.opened_at});
      // A live event received while the query was in flight always wins.
      const latest=this.store.latest(matchId);if(!latest||latest.phase==="live")return;
      if(latest.snapshot.serverKey!==m.snapshot.serverKey||latest.snapshot.mapName!==m.snapshot.mapName){this.db.prepare("UPDATE prediction_markets SET phase='unknown' WHERE id=?").run(latest.id);return;}
      const phase=["pregame","live"].includes(evidence.phase)?evidence.phase:"unknown";
      this.db.prepare("UPDATE prediction_markets SET phase=?,phase_evidence=?,live_at=CASE WHEN ?='live' THEN COALESCE(live_at,?) ELSE live_at END WHERE id=?").run(phase,JSON.stringify({...previousEvidence,...evidence,observedAt:this.clock()}),phase,this.clock(),latest.id);
    }catch{this.db.prepare("UPDATE prediction_markets SET phase='unknown' WHERE id=? AND phase!='live'").run(m.id);}
  }
  refreshReadinessLinks(id) {
    return this.store.atomic(()=>{
      const m=this.store.market(id);
      if(!m||m.state!=="open"||m.closes_at!=null||!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='player_steam_ids'").get())return m;
      const links={};
      for(const user of [...m.snapshot.blueIds,...m.snapshot.redIds])links[user]=[...new Set(this.db.prepare("SELECT steam_id FROM player_steam_ids WHERE discord_id=?").all(user).map(row=>normalizeSteamId(row.steam_id)).filter(Boolean))].sort();
      if(JSON.stringify(links)===JSON.stringify(m.snapshot.steamIdsByDiscordId))return m;
      const ctx=this.context("readiness-links","system","refresh verified roster links before betting deadline");
      this.store.entry(ctx,{kind:"readiness_links",marketId:m.id,entryKey:"links",metadata:{previous:m.snapshot.steamIdsByDiscordId,current:links}});
      this.db.prepare("UPDATE prediction_markets SET snapshot=? WHERE id=?").run(JSON.stringify({...m.snapshot,steamIdsByDiscordId:links}),m.id);
      return this.store.market(m.id);
    });
  }
  updateRosterNotice(id,notice) {
    if(this.rosterNotices.get(id)===notice)return;
    this.rosterNotices.set(id,notice);
    this.refreshCard(id);
  }
  trackMissingPlayers(m,players) {
    if(!players.length||players.length>2||m.phase==="live"){this.joinReminders.delete(m.id);return;}
    const now=this.clock();
    let previous=this.joinReminders.get(m.id);
    if(previous?.players.join()!==players.join()){
      const continuing=previous && players.every(id=>previous.players.includes(id));
      previous={players,serverKey:m.snapshot.serverKey,due:continuing?previous.due:now,sent:continuing?previous.sent:0};
      this.joinReminders.set(m.id,previous);
    }
    if(now<previous.due||!m.channel_id||!this.client)return;
    previous.due=now+30000;
    this.sendJoinReminder(m,previous).catch(()=>this.logger.warn?.(`[predictions] join reminder failed for market ${m.id}`));
  }
  async sendJoinReminder(m,reminder) {
    const channel=await this.client.channels.fetch(m.channel_id);
    const latest=this.store.market(m.id);
    if(this.joinReminders.get(m.id)!==reminder||latest?.state!=="open"||latest.phase==="live")return;
    const line=joinLines[reminder.sent % joinLines.length];
    const mentions=reminder.players.map(id=>`<@${id}>`).join(" ");
    await channel.send({
      content:`${mentions} ${line}. Match ${m.match_id} is at ${8-reminder.players.length}/8.`,
      allowedMentions:{parse:[],users:reminder.players}
    });
    reminder.sent++;
  }
  maybeStart(serverKey,authoritative=false) {
    if(!this.knownServers.has(serverKey))return;
    for(const candidate of this.store.markets().filter(m=>m.state==="open"&&m.snapshot.serverKey===serverKey)){
      const m=this.refreshReadinessLinks(candidate.id);
      const ids=[...m.snapshot.blueIds,...m.snapshot.redIds];
      const {here,allPresent}=rosterPresence(ids,m.snapshot.steamIdsByDiscordId,this.presence.get(serverKey));
      const mapReady=sameMap(this.presence.state(serverKey).mapName,m.snapshot.mapName);
      if(authoritative)this.trackMissingPlayers(m,ids.filter(id=>!here.includes(id)));
      if(mapReady&&allPresent){
        if(!authoritative)return this.reconcileServer(serverKey);
        this.rosterNotices.delete(m.id);
        this.store.startCountdown(m.id,this.clock());this.refreshCard(m.id);
      }else if(authoritative){
        const missing=ids.filter(id=>!here.includes(id)).map(id=>`<@${id}>`);
        const lines=[`**Roster detected: ${here.length}/8**`];
        if(missing.length)lines.push(`Waiting for: ${missing.join(", ")}`);
        if(!mapReady)lines.push("Waiting for the voted map to load.");
        this.updateRosterNotice(m.id,lines.join("\n"));
      }
    }
  }
  onRestartRequested({matchId,serverKey}) {
    const m=this.store.latest(matchId);
    if(!m||m.snapshot.serverKey!==serverKey||!["open","countdown"].includes(m.state))return;
    const now=this.clock();
    this.joinReminders.delete(m.id);
    this.rosterSchedules.set(serverKey,{notBefore:now+15000,nextAt:now+15000});
    this.knownServers.delete(serverKey);
    this.presence.beginQuery(serverKey); // Invalidate a response from before the restart.
  }
  rosterCheckDeferred(serverKey) {return this.clock()<(this.rosterSchedules.get(serverKey)?.notBefore||0);}
  async pollRosters() {
    const active=this.store.markets().filter(m=>["open","countdown"].includes(m.state));
    for(const id of this.rosterNotices.keys())if(!active.some(m=>m.id===id&&m.state==="open")){
      this.rosterNotices.delete(id);
      this.joinReminders.delete(id);
    }
    const keys=new Set(active.map(m=>m.snapshot.serverKey));
    await Promise.all([...keys].filter(key=>this.clock()>=(this.rosterSchedules.get(key)?.nextAt||0)).map(key=>this.reconcileServer(key)));
  }
  async reconcileServer(serverKey) {
    if(this.rosterCheckDeferred(serverKey))return;
    if(this.inflight.has(serverKey))return this.inflight.get(serverKey);
    const schedule=this.rosterSchedules.get(serverKey);
    const work=(async()=>{
     for(let attempt=1;attempt<=3;attempt++){
      if(this.rosterCheckDeferred(serverKey))return;
      const token=this.presence.beginQuery(serverKey);
      try{
        const roster=await this.queryServerRoster(serverKey);
        if(!roster.complete)throw new Error("Incomplete roster");
        if(this.rosterCheckDeferred(serverKey))return;
        if(!this.presence.reconcile(serverKey,token,roster))throw new Error("Roster changed during query");
          this.knownServers.add(serverKey);
          for(const m of this.store.markets().filter(m=>m.snapshot.serverKey===serverKey&&["open","countdown"].includes(m.state))){
            const evidence=JSON.parse(m.phase_evidence||"{}");
            if(sameMap(roster.mapName,m.snapshot.mapName))this.db.prepare("UPDATE prediction_markets SET phase_evidence=? WHERE id=?").run(JSON.stringify({...evidence,mapObserved:true}),m.id);
            else if(m.closes_at!=null){this.store.markReview(m.id,"unexpected server map");this.db.prepare("UPDATE prediction_markets SET phase='unknown' WHERE id=?").run(m.id);this.refreshCard(m.id);}
          }
          this.maybeStart(serverKey,true);
          return;
      }catch(error){
        this.knownServers.delete(serverKey);
        if(this.rosterCheckDeferred(serverKey))return;
        const reason=rosterFailureReason(error);
        if(attempt<3){
          this.logger.warn?.(`[predictions] roster reconciliation retry for ${serverKey}: ${reason} (attempt ${attempt}/3)`);
          await this.waitForRosterRetry();continue;
        }
        // Bound each query burst, not the lifetime of readiness detection. A
        // later scheduled poll must still be able to confirm the map and eight.
        // An existing persisted deadline remains enforceable during an outage.
        this.logger.warn?.(`[predictions] roster reconciliation failed for ${serverKey}: ${reason}`);
        for(const m of this.store.markets())if(m.state==="open"&&m.snapshot.serverKey===serverKey){
          this.joinReminders.delete(m.id);
          this.updateRosterNotice(m.id,"Couldn’t verify the server roster. Retrying…");
        }
      }
     }
    })();
    this.inflight.set(serverKey,work);try{return await work;}finally{
      this.inflight.delete(serverKey);
      if(this.rosterSchedules.get(serverKey)===schedule){
        const now=this.clock();
        let nextAt=now+15000;
        for(const reminder of this.joinReminders.values())if(reminder.serverKey===serverKey)
          nextAt=Math.min(nextAt,now+15000,reminder.due>now?reminder.due:Infinity);
        this.rosterSchedules.set(serverKey,{...schedule,nextAt});
      }
    }
  }
  onHldsEvent(evt) {
    if(!evt.serverKey)return;
    const previousVersion=this.presence.state(evt.serverKey).version;
    if(this.presence.event(evt)===false)return;
    // Presence rejects stale/out-of-order map packets; they cannot change the
    // market either, or an old lobby packet could freeze a valid countdown.
    if(evt.type==="map"&&this.presence.state(evt.serverKey).version===previousVersion)return;
    for(const m of this.store.markets().filter(m=>m.snapshot.serverKey===evt.serverKey&&!["settled","void"].includes(m.state))){
      const previousEvidence=JSON.parse(m.phase_evidence||"{}");
      // A map warning cannot replace a result/roster/deadline review cause:
      // those causes must never become eligible for automatic recovery.
      if(evt.type==="map"&&!sameMap(evt.name,m.snapshot.mapName)&&m.closes_at!=null&&(m.state!=="review_required"||recoverableReviews.has(m.reason)))this.store.markReview(m.id,"unexpected server map");
      if(evt.type==="map"&&sameMap(evt.name,m.snapshot.mapName)&&m.phase!=="live"){
        const evidence=JSON.parse(m.phase_evidence||"{}");
        this.db.prepare("UPDATE prediction_markets SET phase_evidence=? WHERE id=?").run(JSON.stringify({...evidence,mapObserved:true,...(!evidence.anchorLogInstance&&evt.logInstance?{anchorLogInstance:evt.logInstance,anchorObservedAt:this.clock()}:{})}),m.id);
      }
      if(evt.type==="prediction_live_start"&&sameMap(this.presence.state(evt.serverKey).mapName,m.snapshot.mapName)){
        this.db.prepare("UPDATE prediction_markets SET phase='live',live_at=COALESCE(live_at,?),phase_evidence=? WHERE id=?").run(evt.receivedAt||evt.ts||this.clock(),JSON.stringify({...previousEvidence,sourceTime:evt.sourceTime,logInstance:evt.logInstance,sourceKey:evt.sourceKey}),m.id);
      }
    }
    return this.maybeStart(evt.serverKey);
  }
  tick() {
    for(const m of this.store.markets())if(["open","countdown"].includes(m.state)&&m.closes_at!=null&&this.clock()>=m.closes_at){this.store.closeMarket(m.id,this.context("deadline"));this.refreshCard(m.id);}
  }
  observeOfficialResult({matchId,outcome,context=this.context("result")}) {
    const m=this.store.latest(matchId);if(!m||m.state==="void")return;
    outcome=String(outcome).toLowerCase();if(!["blue","red","tie"].includes(outcome))throw new Error("Invalid official outcome");
    let reason;
    if(!m.settlement_version&&(m.closes_at==null||context.now<m.closes_at))reason="official result received before betting deadline";
    if((m.observed_result&&m.observed_result!==outcome)||(m.result&&m.result!==outcome))reason="official result changed; owner correction required";
    if(reason&&(m.state!=="review_required"||m.reason!==reason))this.store.markReview(m.id,reason);
    if(m.observed_result!==outcome)this.db.prepare("UPDATE prediction_markets SET observed_result=? WHERE id=?").run(outcome,m.id);
  }
  onMatchReported({matchId}) {
    let marketId,changed=false;
    const result=this.store.atomic(()=>{
      if(this.db.prepare("SELECT 1 FROM match_deletion_audit WHERE match_id=?").get(String(matchId)))return;
      const m=this.store.latest(matchId);if(!m||m.state==="void")return;
      const row=this.db.prepare("SELECT * FROM matches WHERE match_id=?").get(String(matchId));
      if(!row||String(row.status).toLowerCase()!=="completed")return;
      const outcome=String(row.winner).toLowerCase();marketId=m.id;
      if(!["blue","red","tie"].includes(outcome)){
        if(m.state!=="review_required"||m.reason!=="invalid completed official result"){this.store.markReview(m.id,"invalid completed official result");changed=true;}
        return;
      }
      const observed=this.context("result");
      if(row.processed_at!=null&&Number.isSafeInteger(Number(row.processed_at)*1000)&&Number(row.processed_at)>=0)observed.now=Number(row.processed_at)*1000;
      this.observeOfficialResult({matchId,outcome,context:observed});
      const current=this.store.market(m.id),now=this.clock();
      changed=current.state!==m.state||current.reason!==m.reason||current.observed_result!==m.observed_result;
      const mismatch=officialTermsMismatch(row,current.snapshot,{allowMapChange:current.settlement_version>0&&acceptedMapChange(this.db,current,row),allowTeamChange:acceptedTeamChange(this.db,current,row)});
      if(mismatch){
        const reason=`official ${mismatch} differ from frozen prediction terms`;
        if(current.state!=="review_required"||current.reason!==reason){this.store.markReview(m.id,reason);changed=true;}
        return;
      }
      if(current.state==="settled"&&current.result===outcome)return {version:current.settlement_version,duplicate:true};
      if(current.state==="review_required"){
        if(current.settlement_version||!recoverableReviews.has(current.reason)||current.closes_at==null||now<current.closes_at)return;
        const ctx=this.context("automatic-recovery","system",current.reason);
        this.store.entry(ctx,{kind:"automatic_recovery",marketId:m.id,entryKey:"recovery",metadata:{reviewReason:current.reason,originalDeadline:current.closes_at,revision:current.revision,outcome}});
        this.db.prepare("UPDATE prediction_markets SET state='closed',closed_at=COALESCE(closed_at,closes_at),reason=NULL WHERE id=?").run(m.id);
      }else if(["open","countdown"].includes(current.state)&&current.closes_at!=null&&now>=current.closes_at){
        this.store.closeMarket(m.id,this.context("deadline"));
      }
      if(this.store.market(m.id).state!=="closed"){
        if(current.state!=="review_required"){this.store.markReview(m.id,"result before betting deadline");changed=true;}
        return;
      }
      const payout=this.store.settleMarket({marketId:m.id,outcome,context:this.context("settle")});changed=true;return payout;
    });
    if(marketId&&changed)this.refreshCard(marketId);
    if(result&&!result.duplicate)this.queueSettlementReceipts();
    return result;
  }
  reconcileCompletedMatches() {
    const stats={checked:0,failed:0};
    try{
      if(!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='matches'").get())return stats;
      const rows=this.db.prepare("SELECT DISTINCT m.match_id FROM matches m JOIN prediction_markets p ON p.match_id=m.match_id WHERE lower(m.status)='completed' AND p.state!='void'").all();
      for(const row of rows){
        try{this.onMatchReported({matchId:row.match_id});stats.checked++;}
        catch{stats.failed++;this.logger.warn?.("[predictions] official result reconciliation failed; will retry");}
      }
    }catch{stats.failed++;this.logger.warn?.("[predictions] completed match scan unavailable; will retry");}
    return stats;
  }
  async checkPregame(m) {
    if(m.state!=="closed"||m.phase==="live"||m.live_at!=null)return;
    const {serverKey,mapName}=m.snapshot;
    const {anchorLogInstance}=JSON.parse(m.phase_evidence||"{}");
    if(!anchorLogInstance)return;
    const token=this.presence.beginQuery(serverKey);
    const roster=await this.queryServerRoster(serverKey);
    if(!roster.complete||!sameMap(roster.mapName,mapName)||!Array.isArray(roster.steamIds))return;
    if(!this.presence.reconcile(serverKey,token,roster))return;
    const players=[...m.snapshot.blueIds,...m.snapshot.redIds];
    const links=m.snapshot.steamIdsByDiscordId;
    if(players.some(player=>!links?.[player]?.some(normalizeSteamId)))return;
    const {allPresent}=rosterPresence(players,links,this.presence.get(serverKey));
    const evidence=await this.queryServerPhase(serverKey,mapName,{anchorLogInstance,openedAt:m.opened_at});
    if(evidence.phase!=="pregame"||this.presence.state(serverKey).version!==token)return;
    return {allPresent,hadDisconnect:evidence.hadDisconnect,token};
  }
  async resumeJoiningMarket(id,closedAt) {
    const m=this.store.market(id);
    const check=await this.checkPregame(m);
    if(!check||check.allPresent||check.hadDisconnect!==false)return;
    this.store.atomic(()=>{
      const row=this.db.prepare("SELECT * FROM matches WHERE match_id=?").get(m.match_id);
      if(row?.status!=="in_progress"||officialTermsMismatch(row,m.snapshot)||this.store.latest(m.match_id)?.id!==id)return;
      this.db.prepare(`UPDATE prediction_markets SET state='open',phase='pregame',closed_at=NULL,closes_at=NULL
        WHERE id=? AND state='closed' AND closed_at=? AND closes_at=? AND live_at IS NULL AND phase!='live'
        AND observed_result IS NULL AND result IS NULL AND settlement_version=0`).run(id,closedAt,closedAt);
    });
  }
  async initialize() {
    this.recoveryPending=true;
    this.tick();
    // We cannot reconstruct when all eight joined during downtime. End betting
    // now, preserving stakes and any deadline that was already recorded.
    const now=this.clock();
    const interrupted=this.db.prepare(`UPDATE prediction_markets
      SET state='closed', closes_at=?, closed_at=?, reason=NULL,
          phase=CASE WHEN phase='live' THEN phase ELSE 'unknown' END
      WHERE closes_at IS NULL AND settlement_version=0 AND observed_result IS NULL AND result IS NULL
        AND (state IN ('open','countdown') OR (state='review_required' AND reason=?))
      RETURNING id`).all(now,now,restartReview).map(row=>row.id);
    this.reconcileCompletedMatches();
    // Roster reads and deadline enforcement must survive failed accounting.
    if(!this.timer){let cycle=0;this.timer=setInterval(()=>{
      try{this.tick();}catch{this.logger.warn?.("[predictions] deadline maintenance unavailable; will retry");}
      Promise.resolve().then(()=>this.pollRosters()).catch(()=>this.logger.warn?.("[predictions] roster scan unavailable; will retry"));
      if(++cycle%15===0){
        if(!this.recoveryPending){this.reconcileCompletedMatches();this.queueSettlementReceipts();}
        Promise.resolve().then(()=>this.retryPendingCards()).catch(()=>this.logger.warn?.("[predictions] card retry unavailable"));
      }
    },1000);this.timer.unref?.();}
    try{
      this.store.assertAccounting();
      await Promise.all(interrupted.map(id=>this.resumeJoiningMarket(id,now).catch(()=>{
        this.logger.warn?.(`[predictions] could not verify pregame for market ${id}, betting remains closed`);
      })));
      await this.retryPendingCards();
      this.queueSettlementReceipts();
      this.recoveryPending=false;
    }catch(error){
      this.store.setMetadata("paused","1");
      for(const m of this.store.markets())if(m.state==="countdown")this.refreshCard(m.id);
      throw error;
    }finally{for(const id of interrupted)this.refreshCard(id);}
  }
  assertCanDeleteMatch(matchId) {
    const all=this.store.markets().filter(m=>m.match_id===String(matchId));
    if(all.some(m=>m.settlement_version>0&&!m.deletion_authorized))throw new Error("Owner must authorize retaining settled prediction history before deletion");
  }
  applyMatchDeletion({matchId,applyMatchWrites,retainSettledHistory=false,context=this.context("delete","system","match deleted")}) {
    const dirty=[];
    const result=this.store.atomic(()=>{
      if(!retainSettledHistory)this.assertCanDeleteMatch(matchId);
      for(const m of this.store.markets().filter(m=>m.match_id===String(matchId))){
        if(m.settlement_version>0){
          this.db.prepare("UPDATE prediction_markets SET deletion_authorized=1 WHERE id=?").run(m.id);
        }else if(m.state!=="void"){
          this.store.voidMarket({marketId:m.id,context:{...context,operationKey:context.operationKey+":"+m.id}});
          if(m.channel_id){this.store.setMetadata("card_refresh:"+m.id,randomUUID());dirty.push(m.id);}
        }
      }
      return applyMatchWrites();
    });
    // Run after synchronous callers have committed, including an enclosing
    // transaction. A rollback removes the durable refresh request as well.
    if(this.client)for(const id of dirty)queueMicrotask(()=>{if(this.store.metadata(`card_refresh:${id}`))this.refreshCard(id);});
    return result;
  }
  bindMessage(id,message) {this.db.prepare("UPDATE prediction_markets SET channel_id=?,message_id=? WHERE id=?").run(String(message.channelId||message.channel?.id),String(message.id),id);}
  queueCardPublication(id,channelId,payload) {
    // Keep destination and original embed together, including inside an outer
    // transaction. A failed pre-send queue must leave no half-published card.
    return this.db.transaction(()=>{
      if(channelId)this.db.prepare("UPDATE prediction_markets SET channel_id=? WHERE id=? AND message_id IS NULL").run(String(channelId),id);
      if(payload){
        const key=`card_payload:${id}`,previous=JSON.parse(this.store.metadata(key,"{}"));
        this.store.setMetadata(key,JSON.stringify({...previous,...payload}));
      }
    })();
  }
  cardPayload(m) {
    const paused=this.store.metadata("paused","0")==="1";
    const payload=JSON.parse(this.store.metadata(`card_payload:${m.id}`,"{}")),update=require("./messages").cardUpdate({...m,paused},this.clock());
    const heading=payload.content?`${payload.content}\n`:payload.embeds?.length?"":`Match ${m.match_id}\nBlue / Team 1: ${m.snapshot.blueIds.map(id=>`<@${id}>`).join(", ")}\nRed / Team 2: ${m.snapshot.redIds.map(id=>`<@${id}>`).join(", ")}\n`;
    const notice=m.state==="open"&&this.rosterNotices.get(m.id);
    return {...payload,...update,content:heading+update.content+(notice?"\n"+notice:""),allowedMentions:{parse:[]}};
  }
  cardNonce(m) {return createHash("sha256").update(`${m.id}:${m.match_id}:${m.revision}:${m.opened_at}`).digest("hex").slice(0,24);}
  publishCard(id,channel) {
    if(this.cardJobs.has(id))return this.cardJobs.get(id);
    // All publication paths share this job, including initial Match Ready
    // posts. Acquire it before any Discord await or recovery scan can send.
    const job=Promise.resolve().then(async()=>{
      const m=this.store.market(id);if(!m)return;
      if(m.message_id)return this.refreshCard(id);
      if(m.state==="void")return;
      const payload=this.cardPayload(m);
      // Also let Discord deduplicate a recently accepted send whose response
      // was lost. This token stays stable across retries and process restarts.
      const nonce=this.cardNonce(m);
      const message=await channel.send({...payload,nonce,enforceNonce:true});
      this.bindMessage(id,message);
      // A nonce retry can return an earlier accepted message. Refresh the
      // canonical card from current state without delaying match arming.
      this.refreshCard(id);
      return message;
    }).finally(()=>this.cardJobs.delete(id));
    this.cardJobs.set(id,job);
    return job;
  }
  async retryPendingCards() {
    if(!this.client)return;
    for(const row of this.db.prepare("SELECT key FROM prediction_meta WHERE key GLOB 'card_refresh:*'").all())await this.refreshCard(Number(row.key.slice("card_refresh:".length)));
    for(const m of this.store.markets().filter(m=>m.channel_id&&!m.message_id&&m.state!=="void"&&this.store.latest(m.match_id)?.id===m.id)){
      if(this.cardJobs.has(m.id))continue;
      try{
        const channel=await this.client.channels.fetch(m.channel_id);
        await this.publishCard(m.id,channel);
      }catch{this.logger.warn?.(`[predictions] pending card still unavailable for ${m.id}`);}
    }
  }
  queueSettlementReceipts() {queueMicrotask(()=>this.deliverSettlementReceipts().catch(()=>this.logger.warn?.("[predictions] owner receipt delivery unavailable")));}
  async deliverSettlementReceipts() {
    if(!this.client?.users||this.receiptJob)return this.receiptJob;
    this.receiptJob=(async()=>{
      for(const row of this.db.prepare("SELECT key,value FROM prediction_meta WHERE key GLOB 'settlement_receipt:*' ORDER BY key").all()){
        try{
          const r=JSON.parse(row.value),lines=r.bets.map(b=>{const net=BigInt(b.paid)-BigInt(b.stake);return `<@${b.id}> · ${b.pick.toUpperCase()} · ${b.pick===r.outcome?'correct':'incorrect'} · stake ${b.stake} · returned ${b.paid} · net ${net>=0n?'+':''}${net}${r.version>1?` · new credit +${b.added}`:''}`;});
          const body=[`Prediction ${r.matchId} ${r.version>1?`correction #${r.version}`:'settled'} — ${r.outcome.toUpperCase()}`,...(lines.length?lines:['No bets.'])].join('\n');
          const nonce=createHash('sha256').update(row.key).digest('hex').slice(0,24),user=await this.client.users.fetch(r.ownerId);
          const payload=body.length<=1900?{content:body}:{content:`Prediction ${r.matchId}: settlement details attached.`,files:[{attachment:Buffer.from(body),name:'prediction-settlement.txt'}]};
          await user.send({...payload,allowedMentions:{parse:[]},nonce,enforceNonce:true});
          this.db.prepare("DELETE FROM prediction_meta WHERE key=? AND value=?").run(row.key,row.value);
        }catch{this.logger.warn?.("[predictions] owner settlement receipt failed; will retry");}
      }
    })();
    try{await this.receiptJob;}finally{this.receiptJob=null;}
  }
  async refreshCard(id) {
    try {
    const key=`card_refresh:${id}`,m=this.store.market(id);
    if(!m?.channel_id){this.db.prepare("DELETE FROM prediction_meta WHERE key=?").run(key);return;}
    // Pending publication may bind a message later; retain its refresh request.
    if(!m.message_id)return;
    const token=randomUUID();this.store.setMetadata(key,token);
    if(!this.client)return;
      const channel=await this.client.channels.fetch(m.channel_id),msg=await channel.messages.fetch(m.message_id);
      const update=this.cardPayload(this.store.market(id));
      await msg.edit(update);
      if(JSON.stringify(update)!==JSON.stringify(this.cardPayload(this.store.market(id))))this.store.setMetadata(key,randomUUID());
      else this.db.prepare("DELETE FROM prediction_meta WHERE key=? AND value=?").run(key,token);
      return msg;
    }catch{this.logger.warn?.(`[predictions] card update failed for market ${id}`);}
  }
  handleInteraction(i) {return require("./interactions").handleInteraction(this,i);}
  handleAdminCommand(message,args) {return require("./admin").handleAdminCommand(this,message,args);}
  handleBankCommand(message,command) {return require("./bank").handleBankCommand(this,message,command);}
  stop() {if(this.timer)clearInterval(this.timer);this.timer=null;}
}
module.exports={PredictionsService,termsKey};
