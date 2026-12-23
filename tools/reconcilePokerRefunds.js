"use strict";
const {PredictionStore}=require("../predictions/store");
const {audit}=require("./predictionAccounting");

// One incident only. Keep the extra refund as an explicitly house-funded credit.
function repair(db,apply=false){
  const store=Object.assign(Object.create(PredictionStore.prototype),{db});
  const check=(ok,why)=>{if(!ok)throw Error(why);};
  const run=db.transaction(()=>{
    const {report,poker}=audit(db);
    const operationKey="poker-refund-reconciliation:71401:71403";
    if(db.prepare("SELECT 1 FROM prediction_transactions WHERE operation_key=?").get(operationKey)){
      store.assertAccounting();
      return "Already reconciled";
    }
    check(report.difference===200n&&!report.mismatchedAccounts,"Unexpected accounting totals");
    const get=db.prepare("SELECT * FROM prediction_transactions WHERE id=?");
    const plans=[];
    for(const [id,refundId] of [[69551,71401],[68323,71403]]){
      const stake=get.get(id),refund=get.get(refundId);
      check(stake?.kind==="game_stake"&&stake.amount===-100&&JSON.parse(stake.metadata).game==="poker","Unexpected stake "+id);
      check(refund?.kind==="game_payout"&&refund.account_id===stake.account_id&&refund.amount===100&&refund.operation_key==="poker-recovery:"+id,"Unexpected refund "+refundId);
      const meta=JSON.parse(refund.metadata);
      check(meta.game==="poker"&&meta.refund===true&&meta.originalTransaction===id,"Refund link mismatch");
      const h=poker.find(x=>x.transactions.includes(String(id)));
      check(h?.transactions.includes(String(refundId))&&h.deals===1&&h.debited===100n&&h.difference===100n,"Unverified hand "+id);
      const key="casino:poker:"+stake.account_id;
      if(id===69551){
        const active=JSON.parse(store.metadata(key));
        check(active?.version===stake.operation_key&&active.stake===100&&h.held===100n&&!h.draws&&h.paid===100n&&!h.houseNet,"Refunded hand is no longer held");
        plans.push({id,refundId,key});
      }else{
        check(h.draws===1&&!h.held&&h.drawStake===100n&&h.expectedReturn===h.paid-100n,"No matching settled draw for "+id);
        plans.push({id,refundId});
      }
    }
    if(!apply)return "Verified: clear refunded hold 69551 and fund 100 extra points for refund 71403. No balance changes.";
    const ctx={now:Date.now(),actorId:"system",operationKey,reason:"Reconcile abandoned Poker refunds 71401 and 71403; preserve player balances"};
    for(const {id,refundId,key} of plans){
      if(key)store.setMetadata(key,"null");
      store.entry(ctx,{kind:key?"poker_hold_released":"house_funding",amount:key?0:100,entryKey:String(refundId),metadata:{game:"poker",originalTransaction:id,refundId}});
    }
    store.assertAccounting();
    return "Reconciled. Accounting passed. Betting pause unchanged.";
  });
  return apply?run.immediate():run();
}
module.exports={repair};
if(require.main===module){
  require("dotenv").config({quiet:true});
  const apply=process.argv.length===3&&process.argv[2]==="--apply-house-credit";
  if(!apply&&process.argv.length!==2){
    console.error("Invalid arguments. No changes made. Usage: node tools/reconcilePokerRefunds.js [--apply-house-credit]");
    process.exit(2);
  }
  const db=require("better-sqlite3")(process.env.DB_PATH||process.env.ELO_DB||"elo.db",{readonly:!apply,fileMustExist:true});
  (async()=>{
    if(apply){
      process.umask(0o077);
      const preview=repair(db);
      if(preview==="Already reconciled")return console.log(preview);
      const path=require("node:path").join(require("node:os").homedir(),"tfcbot-poker-"+require("node:crypto").randomUUID()+".db");
      await db.backup(path);
      console.log("Backup",path);
    }
    console.log(apply?"Apply:":"Preview only:",repair(db,apply));
  })().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>db.close());
}
