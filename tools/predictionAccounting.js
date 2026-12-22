"use strict";
require("dotenv").config({quiet:true});
const {PredictionStore}=require("../predictions/store");
const db=require("better-sqlite3")(process.env.DB_PATH||process.env.ELO_DB||"elo.db",{readonly:true});
try{
  const report=PredictionStore.prototype.accountingReport.call({db});
  for(const [key,value] of Object.entries(report))console.log(key,String(value));
  if(report.difference||report.mismatchedAccounts)process.exitCode=1;
}finally{db.close();}
