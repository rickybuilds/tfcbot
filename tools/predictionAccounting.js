"use strict";
const {PredictionStore}=require("../predictions/store");

// A draw references its deal's operation key in the saved request scope.
// Print transaction IDs only, never player IDs, cards or operation keys.
function pokerHands(db){
  const hands=new Map();
  function hand(key){
    if(!hands.has(key))hands.set(key,{transactions:[],debited:0n,paid:0n,houseNet:0n,held:0n,draws:0,deals:0});
    return hands.get(key);
  }
  const operations=new Map();
  const deals=new Map();
  for(const row of db.prepare(`SELECT id,operation_key,kind,amount,metadata
    FROM prediction_transactions WHERE json_valid(metadata) AND
    (json_extract(metadata,'$.game')='poker' OR json_extract(metadata,'$.result.game')='poker'
     OR (kind='operation' AND json_extract(metadata,'$.scope') LIKE '["poker",%'))
    ORDER BY id`).safeIntegers().iterate()){
    if(row.kind==="game_stake")deals.set(String(row.id),row.operation_key);
    if(!operations.has(row.operation_key))operations.set(row.operation_key,[]);
    operations.get(row.operation_key).push(row);
  }
  for(const [key,rows] of operations){
    const result=rows.find(r=>r.kind==="operation");
    const scope=result?JSON.parse(JSON.parse(result.metadata).scope):[];
    const original=rows.map(r=>JSON.parse(r.metadata)).find(m=>m.originalTransaction)?.originalTransaction;
    const h=hand(deals.get(String(original))??(scope[2]==="draw"?scope[3]:key));
    if(scope[2]==="draw"){
      h.draws++;
      const {stake,returned}=JSON.parse(result.metadata).result;
      h.drawStake=(h.drawStake||0n)+BigInt(stake);
      h.expectedReturn=(h.expectedReturn||0n)+BigInt(returned);
    }
    if(scope[2]==="start")h.deals++;
    for(const r of rows){
      h.transactions.push(String(r.id));
      if(r.kind==="game_stake")h.debited-=r.amount;
      if(r.kind==="game_payout")h.paid+=r.amount;
      if(r.kind==="house_collection")h.houseNet+=r.amount;
      if(r.kind==="house_funding")h.houseNet-=r.amount;
    }
  }
  for(const {value} of db.prepare("SELECT value FROM prediction_meta WHERE key GLOB 'casino:poker:*' AND value!='null'").iterate()){
    const round=JSON.parse(value);
    hand(round.version).held+=BigInt(round.stake);
  }
  return [...hands.values()].map(h=>({...h,difference:h.paid+h.houseNet+h.held-h.debited}))
    .filter(h=>h.difference||h.held||h.deals!==1||h.draws!==1);
}

// Attribute the same balance + escrow - issuance calculation to its source.
// Transactions without a current account cannot contribute to current balances.
function audit(db) {
  return db.transaction(()=>{
    const report=PredictionStore.prototype.accountingReport.call({db});
    const groups=new Map();
    function add(source,delta,held=0n){
      const row=groups.get(source)||{difference:0n,held:0n};
      row.difference+=delta+held;
      row.held+=held;
      groups.set(source,row);
    }
    const markets=new Map(db.prepare("SELECT id,match_id,revision FROM prediction_markets").safeIntegers().all()
      .map(m=>[m.id,`match ${m.match_id} revision ${m.revision}`]));
    const market=id=>markets.get(id)||`market ${id}`;
    for(const t of db.prepare(`SELECT t.market_id,t.kind,t.amount,a.discord_id,
      CASE WHEN json_valid(t.metadata) THEN json_extract(t.metadata,'$.game') END AS game
      FROM prediction_transactions t LEFT JOIN prediction_accounts a ON a.discord_id=t.account_id
      WHERE t.amount!=0`).safeIntegers().iterate()){
      let delta=t.discord_id==null?0n:t.amount;
      if(["grant","adjustment","house_funding"].includes(t.kind))delta-=t.amount;
      if(t.kind==="house_collection")delta+=t.amount;
      if(!delta)continue;
      const source=t.market_id!=null?market(t.market_id):t.kind.startsWith("loan_")?"loan":
        t.kind.startsWith("gift_")?"gifts":t.kind.startsWith("duel_")?"duels":t.game||"unclassified";
      add(source,delta);
    }
    for(const b of db.prepare("SELECT market_id,stake FROM prediction_bets WHERE status='active'").safeIntegers().iterate())
      add(market(b.market_id),0n,b.stake);
    for(const row of db.prepare(`SELECT 'craps' game,stake FROM point_craps_bets WHERE status='active'
      UNION ALL SELECT 'craps',stake FROM point_craps_places WHERE status='active'
      UNION ALL SELECT 'craps',stake FROM point_craps_wagers WHERE status='active'
      UNION ALL SELECT 'blackjack',stake FROM point_blackjack_seats WHERE status='active'
      UNION ALL SELECT 'blackjack',stake FROM point_blackjack_hands WHERE state IN ('active','stood','bust','blackjack')`).safeIntegers().iterate())
      add(row.game,0n,row.stake);
    for(const {key,value} of db.prepare(`SELECT key,value FROM prediction_meta WHERE key GLOB 'rocket:held:*'
      OR key GLOB 'casino:poker:*' OR key GLOB 'casino:highlow:*'`).iterate()){
      const rocket=key.startsWith("rocket:");
      add(rocket?"rocket":key.split(":")[1],0n,BigInt(rocket?value:JSON.parse(value)?.stake??0));
    }
    const rows=[...groups].filter(([,r])=>r.difference||r.held);
    if(rows.reduce((sum,[,r])=>sum+r.difference,report.historyDifference)!==report.difference)
      throw Error("Source breakdown does not reconcile with totals");
    return {report,rows,poker:groups.get("poker")?.difference?pokerHands(db):[]};
  })();
}

if(require.main===module){
  require("dotenv").config({quiet:true});
  const db=require("better-sqlite3")(process.env.DB_PATH||process.env.ELO_DB||"elo.db",{readonly:true});
  try{
    const {report,rows,poker}=audit(db);
    for(const [key,value] of Object.entries(report))console.log(key,String(value));
    for(const [source,row] of rows)console.log(source,"difference",String(row.difference),"held",String(row.held));
    for(const h of poker)console.log("Poker hand",JSON.stringify(h,(_,v)=>typeof v==="bigint"?String(v):v));
    if(report.difference||report.mismatchedAccounts)process.exitCode=1;
  }finally{db.close();}
}
module.exports={audit,pokerHands};
