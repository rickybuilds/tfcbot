"use strict";
const {PredictionStore}=require("../predictions/store");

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
    return {report,rows};
  })();
}

if(require.main===module){
  require("dotenv").config({quiet:true});
  const db=require("better-sqlite3")(process.env.DB_PATH||process.env.ELO_DB||"elo.db",{readonly:true});
  try{
    const {report,rows}=audit(db);
    for(const [key,value] of Object.entries(report))console.log(key,String(value));
    for(const [source,row] of rows)console.log(source,"difference",String(row.difference),"held",String(row.held));
    if(report.difference||report.mismatchedAccounts)process.exitCode=1;
  }finally{db.close();}
}
module.exports={audit};
