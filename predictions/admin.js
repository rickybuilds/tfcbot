"use strict";
const {randomUUID}=require("node:crypto");
const {ActionRowBuilder,ButtonBuilder,ButtonStyle}=require("discord.js");
const {privateReply}=require("./interactions");
const {sameMap,officialTermsMismatch,acceptedMapChange,acceptedTeamChange,roster}=require("./official");
function assertOwner(service,id) {if(!service.config.predictionsOwnerId||String(id)!==service.config.predictionsOwnerId)throw new Error("Only the configured prediction owner can use financial controls");}
function official(service,matchId) {
  const row=service.db.prepare("SELECT winner,status FROM matches WHERE match_id=?").get(String(matchId));
  return row&&String(row.status).toLowerCase()==="completed"?String(row.winner).toLowerCase():null;
}
function reviewedSettlement(service,p) {
  const m=service.store.latest(p.target);
  if(!m)throw new Error("Unknown prediction match");
  if(m.settlement_version)throw new Error("Game already has a settlement; use !pred correct for a changed result");
  if(m.state!=="review_required")throw new Error("Only an unsettled game frozen for review can use !pred settle");
  const row=service.db.prepare("SELECT * FROM matches WHERE match_id=?").get(String(p.target));
  if(!["blue","red","tie"].includes(p.outcome)||!row||String(row.status).toLowerCase()!=="completed"||String(row.winner).toLowerCase()!==p.outcome)throw new Error("Settlement must match the completed official result");
  const mismatch=officialTermsMismatch(row,m.snapshot,{allowMapChange:!!p.acceptMapChange,allowTeamChange:!!p.acceptTeamChange});
  if(mismatch==='teams')throw new Error("Official teams differ from the frozen prediction teams; review the roster before settlement");
  if(mismatch==='server')throw new Error("Official server differs from the frozen assigned server; verify the match report first");
  if(mismatch==='map'){
    if(!String(row.map_name||"").trim())throw new Error("Official report has no map; verify the match report first");
    throw new Error("Official map differs from the frozen prediction map; use --accept-map-change after the outcome only if you verified the actual game and accept the frozen bets");
  }
  const mapChanged=!sameMap(row.map_name,m.snapshot.mapName);
  const teamChange=p.acceptTeamChange?{blue:roster(row.blue_ids),red:roster(row.red_ids),accepted:true}:null;
  return {m,row,teamChange,mapChange:mapChanged?{predictionMap:m.snapshot.mapName,officialMap:row.map_name,accepted:true}:null};
}
function reviewedCorrection(service,p) {
  const m=service.store.latest(p.target);
  if(!m)throw new Error("Unknown prediction match");
  if(!m.settlement_version)throw new Error("No previous settlement; use !pred settle for a reviewed completed game");
  const row=service.db.prepare("SELECT * FROM matches WHERE match_id=?").get(String(p.target));
  if(!["blue","red","tie"].includes(p.outcome)||!row||String(row.status).toLowerCase()!=="completed"||String(row.winner).toLowerCase()!==p.outcome)throw new Error("Correction must match the completed official result; fix the match report first");
  const mismatch=officialTermsMismatch(row,m.snapshot,{allowMapChange:acceptedMapChange(service.db,m,row),allowTeamChange:acceptedTeamChange(service.db,m,row)});
  if(mismatch)throw new Error(`Official ${mismatch} differ from the frozen prediction terms; review the match report before correction`);
  return {m,row};
}
function signature(service,p) {
  if(p.action==="resolvebulk")return JSON.stringify(p.items.map(item=>signature(service,item)));
  if(p.action==="adjust")return JSON.stringify(service.store.account(p.target)||null);
  if(["pause","resume"].includes(p.action))return service.store.metadata("paused","0");
  const m=service.store.latest(p.target);
  if(p.action==="settle"||p.action==="correct"){
    const row=service.db.prepare("SELECT * FROM matches WHERE match_id=?").get(String(p.target));
    return JSON.stringify([m, row, service.store.bets(m.id)]);
  }
  return JSON.stringify(m?[m.id,m.revision,m.state,m.settlement_version,m.observed_result,m.result,m.deletion_authorized,m.closes_at,officialIfAvailable(service,p.target)]:null);
}
function officialIfAvailable(service,id) {return service.db.prepare("SELECT 1 FROM sqlite_master WHERE name='matches'").get()?official(service,id):null;}
function reopenCandidate(service,target) {
  if(!target)throw new Error("Use !pred reopen <matchId>");
  if(!service.config.predictionsEnabled||service.recoveryPending||service.store.metadata("paused")==="1")
    throw new Error("Predictions must be enabled and running to reopen a match.");
  const m=service.store.latest(target);
  if(!m||m.state!=="closed"||m.settlement_version||m.result||m.observed_result||m.live_at!=null||m.phase==="live")
    throw new Error("Predictions can only reopen for a closed, unplayed match.");
  const row=service.db.prepare("SELECT * FROM matches WHERE match_id=?").get(m.match_id);
  if(row?.status!=="in_progress"||officialTermsMismatch(row,m.snapshot))
    throw new Error("Predictions require an unfinished match with unchanged teams, map and server.");
  return m;
}
function parse(service,args) {
  const [action,target,third,...rest]=args;
  if(action==="reopen"){
    reopenCandidate(service,target);
    return {action,target,reason:"Owner requested a new pregame betting window"};
  }
  if(action==="resolvebulk")return parseBulk(service,args);
  if(!["void","settle","correct","adjust","pause","resume","retain"].includes(action))throw new Error("Use !pred house/unresolved/status/audit/reopen/void/settle/correct/resolvebulk/adjust/pause/resume/retain");
  const p={action,target};
  if(action==="adjust"){
    p.target=String(target||"").replace(/^<@!?(\d+)>$/,"$1");
    if(!p.target||!/^[-+]?\d+$/.test(third||"")||!Number.isSafeInteger(Number(third))||!Number(third))throw new Error("Adjustment requires a user, nonzero safe integer and reason");
    p.amount=Number(third);p.reason=rest.join(" ");
  }else if(action==="correct"||action==="settle"){
    p.outcome=third;
    while(action==="settle"&&["--accept-map-change","--accept-team-change"].includes(rest[0])){if(rest.shift()==="--accept-map-change")p.acceptMapChange=true;else p.acceptTeamChange=true;}
    p.reason=rest.join(" ");
    if(!p.reason.trim())throw new Error("A reason is required");
    if(action==="settle")reviewedSettlement(service,p);
    else reviewedCorrection(service,p);
  }else if(action==="pause"||action==="resume")p.reason=args.slice(1).join(" ");
  else p.reason=args.slice(2).join(" ");
  if(!p.reason?.trim())throw new Error("A reason is required");
  if(!["adjust","pause","resume"].includes(action)&&!service.store.latest(target))throw new Error("Unknown prediction match");
  if(action==="correct"&&!service.store.latest(target).settlement_version)throw new Error("No previous settlement; use !pred settle for a reviewed completed game");
  if(action==="retain"&&!service.store.latest(target).settlement_version)throw new Error("Only settled history can be retained for deletion; void unresolved markets first");
  return p;
}
function parseBulk(service,args) {
  const target=args[1],reason=args.slice(2).join(" ").trim();
  if(!target||!reason)throw new Error("Use !pred resolvebulk <all|matchId,matchId,...> <reason>");
  const targets=target==="all"
    ?service.store.markets().filter(m=>m.state==="review_required").map(m=>m.match_id)
    :target.split(",");
  const ids=[...new Set(targets)];
  if(ids.some(id=>!id.trim()))throw new Error("Match IDs must not be empty");
  if(ids.length>50)throw new Error("Resolve at most 50 games per batch; specify their comma-separated IDs");
  const items=[],skipped=[];
  for(const id of ids){
    try{
      const m=service.store.latest(id);
      if(!m)throw new Error("Unknown prediction match");
      if(m.state!=="review_required")throw new Error("Not frozen for review");
      const p={action:m.settlement_version?"correct":"settle",target:id,outcome:official(service,id),reason};
      if(p.action==="settle")reviewedSettlement(service,p);else reviewedCorrection(service,p);
      items.push(p);
    }catch(error){skipped.push({target:id,reason:error.message});}
  }
  return {action:"resolvebulk",reason,items,skipped};
}
function bulkSummary(service,p) {
  const lines=p.items.map(item=>{
    const m=service.store.latest(item.target),bets=service.store.bets(m.id).filter(b=>b.status==="active");
    const locked=bets.reduce((sum,b)=>sum+BigInt(b.stake),0n);
    return `${item.target}: ${item.action} ${item.outcome}; revision ${m.revision}; ${bets.length} active bets; ${locked} points locked; deadline ${m.closes_at==null?"not recorded":`<t:${Math.floor(m.closes_at/1000)}:F>`}; ${m.reason||"no review reason"}.`;
  });
  lines.push(...p.skipped.map(item=>`SKIPPED ${item.target}: ${item.reason}`));
  return lines.join("\n");
}
async function sendPrivate(message,payload) {try{await message.author.send(payload);}catch{/* Never fall back to public financial output. */}}
async function handleAdminCommand(service,message,args=[]) {
  try{
    assertOwner(service,message.author.id);
    const [action,target]=args;
    if(action==="house"){
      let collected=0n,funded=0n;
      for(const row of service.db.prepare("SELECT kind,amount FROM prediction_transactions WHERE market_id IS NOT NULL AND kind IN ('house_collection','house_funding')").safeIntegers().iterate()){
        if(row.kind==="house_collection")collected+=row.amount;else funded+=row.amount;
      }
      const net=collected-funded,format=n=>n.toLocaleString("en-US");
      const casino={rocket:{collected:0n,funded:0n},...Object.fromEntries(Object.keys(require('./arcadeRules').names).map(game=>[game,{collected:0n,funded:0n}])),roulette:{collected:0n,funded:0n},coinflip:{collected:0n,funded:0n},baccarat:{collected:0n,funded:0n},craps:{collected:0n,funded:0n},blackjack:{collected:0n,funded:0n},keno:{collected:0n,funded:0n}};
      for(const row of service.db.prepare("SELECT kind,amount,metadata FROM prediction_transactions WHERE market_id IS NULL AND kind IN ('house_collection','house_funding')").safeIntegers().iterate()){
        let game;try{game=JSON.parse(row.metadata||'null')?.game;}catch{continue;}
        if(!Object.hasOwn(casino,game))continue;
        if(row.kind==='house_collection')casino[game].collected+=row.amount;else casino[game].funded+=row.amount;
      }
      const line=(label,entry)=>{const result=entry.collected-entry.funded;return `${label} — Collected: ${format(entry.collected)} · Funded: ${format(entry.funded)} · Net: ${result>=0n?'+':''}${format(result)}`;};
      const total=Object.values(casino).reduce((sum,item)=>({collected:sum.collected+item.collected,funded:sum.funded+item.funded}),{collected:0n,funded:0n});
      await sendPrivate(message,{content:`Prediction house results (points)\nCollected: ${format(collected)}\nFunded: ${format(funded)}\nNet: ${net>=0n?"+":""}${format(net)}\nIncludes player rewards and corrections; excludes point games.\n\nCasino house results (points)\n${line('Roulette',casino.roulette)}\n${line('Coin flip',casino.coinflip)}\n${line('Baccarat',casino.baccarat)}\n${line('Craps',casino.craps)}\n${line('Blackjack',casino.blackjack)}\n${line('Keno',casino.keno)}\n${Object.entries(require('./arcadeRules').names).map(([game,label])=>line(label,casino[game])).join('\n')}\n${line('Rocket',casino.rocket)}\n${line('Casino total',total)}\nDuels and gifts transfer points between players and are excluded. These are ledger totals, not spendable balances.`});return;
    }
    if(action==="unresolved"){
      const games=service.store.markets().filter(m=>!["settled","void"].includes(m.state));
      if(!games.length){await sendPrivate(message,{content:"No unresolved prediction games."});return;}
      const lines=games.map(m=>{
        const locked=service.store.bets(m.id).filter(b=>b.status==="active").reduce((total,b)=>total+BigInt(b.stake),0n);
        return `${m.match_id} — ${m.state}; ${m.snapshot.serverKey}; revision ${m.revision}; ${locked.toLocaleString("en-US")} points locked; deadline ${m.closes_at==null?"not started":`<t:${Math.floor(m.closes_at/1000)}:F>`}; ${m.reason||"no review reason"}.`;
      });
      const heading=`Unresolved prediction games (${games.length})`,content=[heading,...lines].join("\n");
      await sendPrivate(message,content.length<=1900?{content,allowedMentions:{parse:[]}}:{content:heading,files:[{attachment:Buffer.from(content),name:"unresolved-predictions.txt"}],allowedMentions:{parse:[]}});return;
    }
    if(action==="status"){
      const m=service.store.latest(target);if(!m)throw new Error("Unknown prediction match");
      await sendPrivate(message,{content:`${m.match_id} market ${m.id}, revision ${m.revision}: ${m.state}; phase ${m.phase}; deadline ${m.closes_at||"not started"}; settlement ${m.settlement_version}; ${m.reason||"no review reason"}.`});return;
    }
    if(action==="audit"){
      const m=service.store.latest(target);
      const markets=m?service.store.markets().filter(x=>x.match_id===m.match_id):[];
      const rows=m?service.db.prepare("SELECT * FROM prediction_transactions WHERE market_id IN (SELECT id FROM prediction_markets WHERE match_id=?) ORDER BY id").all(m.match_id):service.db.prepare("SELECT * FROM prediction_transactions WHERE account_id=? ORDER BY id").all(String(target));
      await sendPrivate(message,{content:"Private prediction audit.",files:[{attachment:Buffer.from(JSON.stringify({markets,transactions:rows},null,2)),name:"prediction-audit.txt"}]});return;
    }
    const payload=parse(service,args);
    if(payload.action==="resolvebulk"&&!payload.items.length){
      const content=`No eligible reviewed games.\n${bulkSummary(service,payload)}`;
      await sendPrivate(message,content.length<=1900?{content,allowedMentions:{parse:[]}}:{content:"No eligible reviewed games.",files:[{attachment:Buffer.from(content),name:"prediction-bulk-review.txt"}],allowedMentions:{parse:[]}});return;
    }
    const ctx={operationKey:`preview:${message.id||randomUUID()}`,actorId:String(message.author.id),now:service.clock(),reason:payload.reason};
    const preview=service.store.operation(ctx,"owner-preview",()=>{
      const p={...payload,ownerId:ctx.actorId,expiresAt:ctx.now+60000,signature:signature(service,payload),token:randomUUID()};
      service.store.entry(ctx,{kind:"preview",entryKey:"preview",metadata:p});return p;
    });
    if(preview.action==="resolvebulk"){
      const heading=`Confirm bulk resolution of ${preview.items.length} games; ${preview.skipped.length} skipped.\nReason: ${preview.reason}\nYou accept the frozen bets despite uncertain closing windows and authorize normal payouts. Corrections retain prior credits and the house funds additional entitlements.\nOnly the listed eligible games will be paid. Any relevant change cancels the entire batch. Expires in 60 seconds.`;
      const details=bulkSummary(service,preview),content=`${heading}\n\n${details}`;
      const payload={content:content.length<=1900?content:heading,allowedMentions:{parse:[]},components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`pred:confirm:${preview.token}`).setLabel(`Confirm ${preview.items.length} games`).setStyle(ButtonStyle.Danger))]};
      if(content.length>1900)payload.files=[{attachment:Buffer.from(content),name:"prediction-bulk-review.txt"}];
      await sendPrivate(message,payload);return;
    }
    let recovery=preview.action==="reopen"?"\nExisting bets stay in place. After a pregame check, betting reopens for two minutes if all eight are present, or waits for all eight to start the timer.":"";
    if(preview.action==="settle"){
      const {m,mapChange,teamChange}=reviewedSettlement(service,preview),bets=service.store.bets(m.id).filter(b=>b.status==="active"),pot=bets.reduce((n,b)=>n+BigInt(b.stake),0n);
      recovery=`\nFrozen reason: ${m.reason||"unspecified"}.${mapChange?`\nOwner accepts map change: ${mapChange.predictionMap} → ${mapChange.officialMap}. Original prediction record is retained.`:""}${teamChange?`\nOwner accepts official roster: Blue ${teamChange.blue.join(', ')}; Red ${teamChange.red.join(', ')}. Payout uses the frozen teams and bets.`:""}\n${bets.length} active bets; ${pot.toLocaleString("en-US")} points locked; revision ${m.revision}.\nOriginal betting deadline: ${m.closes_at==null?"not recorded":`<t:${Math.floor(m.closes_at/1000)}:F>`}.\nBy confirming, you accept the frozen bets despite the unverified closing window and authorize the normal payout. Bets stay closed; ELO is unchanged.`;
    }
    await sendPrivate(message,{content:`Confirm ${preview.action} ${preview.target||""}${preview.amount!=null?` ${preview.amount}`:""}${preview.outcome?` → ${preview.outcome}`:""}.\nReason: ${preview.reason}${recovery}\nExpires in 60 seconds.${preview.action==="correct"?" Prior payouts remain untouched; the house funds additional entitlements.":""}`,components:[new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId(`pred:confirm:${preview.token}`).setLabel("Confirm").setStyle(ButtonStyle.Danger))]});
  }catch(error){await sendPrivate(message,{content:error.message});}
}
async function confirm(service,i,token) {
  assertOwner(service,i.user.id);
  const row=service.db.prepare("SELECT metadata FROM prediction_transactions WHERE kind='preview' AND json_extract(metadata,'$.token')=?").get(token);
  if(!row)throw new Error("Invalid confirmation");
  const p=JSON.parse(row.metadata);if(p.ownerId!==String(i.user.id))throw new Error("Invalid confirmation owner");
  let pregame;
  if(p.action==="reopen"){
    if(service.clock()>=p.expiresAt)throw new Error("Confirmation expired; request a new preview");
    const m=reopenCandidate(service,p.target);
    if(signature(service,p)!==p.signature)throw new Error("State changed; request a new preview");
    await i.deferReply?.({flags:64});
    try{pregame=await service.checkPregame(m);}catch{pregame=null;}
    if(!pregame)throw new Error("Predictions stayed closed. Could not verify pregame from the server log and roster.");
  }
  const ctx={operationKey:`confirmation:${token}`,actorId:String(i.user.id),reason:p.reason,now:service.clock()};
  const result=service.store.operation(ctx,`owner:${token}`,()=>{
    if(ctx.now>=p.expiresAt)throw new Error("Confirmation expired; request a new preview");
    if(signature(service,p)!==p.signature)throw new Error("State changed; request a new preview");
    if(p.action==="reopen"){
      const m=reopenCandidate(service,p.target);
      if(service.presence.state(m.snapshot.serverKey).version!==pregame.token)
        throw new Error("State changed; request a new preview");
      service.store.assertAccounting();
      service.db.prepare("UPDATE prediction_markets SET state='open',phase='pregame',closed_at=NULL,closes_at=NULL,reason=NULL WHERE id=?").run(m.id);
      if(pregame.allPresent)service.store.startCountdown(m.id,ctx.now);
      service.store.entry(ctx,{kind:"owner_reopen",entryKey:"reopen",marketId:m.id,
        metadata:{originalDeadline:m.closes_at,closedAt:m.closed_at,allPresent:pregame.allPresent}});
      service.store.setMetadata("card_refresh:"+m.id,randomUUID());
      return {content:`Predictions reopened for ${m.match_id}. Existing bets preserved. ${pregame.allPresent?"Two-minute countdown started.":"Waiting for all eight players."}`};
    }
    if(p.action==="resolvebulk"){
      for(const [index,item] of p.items.entries()){
        const inner={...ctx,operationKey:`${ctx.operationKey}:action:${index}`};
        if(item.action==="settle"){
          const {m,mapChange,teamChange}=reviewedSettlement(service,item);
          service.store.settleReviewedMarket({marketId:m.id,outcome:item.outcome,context:inner,mapChange,teamChange});
        }else{
          const {m}=reviewedCorrection(service,item);
          service.store.correctSettlement({marketId:m.id,outcome:item.outcome,context:inner});
        }
      }
      service.store.entry(ctx,{kind:"bulk_resolution",entryKey:"bulk-resolution",metadata:{items:p.items,skipped:p.skipped}});
      return {content:`Owner bulk resolution completed: ${p.items.filter(item=>item.action==="settle").length} settled, ${p.items.filter(item=>item.action==="correct").length} corrected, ${p.skipped.length} skipped. See the preview for skipped games.`};
    }
    const m=service.store.latest(p.target),inner={...ctx,operationKey:`${ctx.operationKey}:action`};
    if(p.action==="adjust")service.store.adjust(p.target,p.amount,inner);
    if(p.action==="void")service.store.voidMarket({marketId:m.id,context:inner});
    if(p.action==="settle"){
      const {mapChange,teamChange}=reviewedSettlement(service,p);
      service.store.settleReviewedMarket({marketId:m.id,outcome:p.outcome,context:inner,mapChange,teamChange});
    }
    if(p.action==="correct"){
      reviewedCorrection(service,p);
      service.store.correctSettlement({marketId:m.id,outcome:p.outcome,context:inner});
    }
    if(p.action==="retain"){
      service.db.prepare("UPDATE prediction_markets SET deletion_authorized=1 WHERE match_id=?").run(p.target);
      service.store.entry(inner,{kind:"retain_history",entryKey:"retain",marketId:m.id});
    }
    if(p.action==="pause"||p.action==="resume"){
      if(p.action==="resume")service.store.assertAccounting();
      service.store.setMetadata("paused",p.action==="pause"?"1":"0");service.store.entry(inner,{kind:p.action,entryKey:"pause"});
    }
    return {content:`Owner action completed: ${p.action}.`};
  });
  if(["pause","resume"].includes(p.action)){
    if(p.action==="resume")service.recoveryPending=false;
    for(const market of service.store.markets())if(["open","countdown"].includes(market.state))service.refreshCard(market.id);
  }
  if(["settle","correct","resolvebulk"].includes(p.action))service.queueSettlementReceipts();
  await privateReply(i,result);
  for(const target of p.action==="resolvebulk"?p.items.map(item=>item.target):[p.target]){
    const m=service.store.latest(target);if(m)service.refreshCard(m.id);
  }
}
module.exports={handleAdminCommand,confirm};
