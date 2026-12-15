import fs from "node:fs/promises";
import path from "node:path";
import {randomUUID} from "node:crypto";
import {ROOT} from "./config";
import {parseOpenRouterRateEntry} from "./openrouter-rate-data.mjs";
import {reloadPricingSnapshot} from "./pricing-catalog";

const sixHours=21600000;
let next=0;
let pending:Promise<void>|undefined;
// Public catalog GET only. No session IDs, provider credentials or model queries.
export function refreshRates(){
  if(process.env.OPENEVAL_DISABLE_PRICING_SNAPSHOT==="1" || process.env.OPENEVAL_OFFLINE==="1" ||
     process.env.OPENEVAL_AUTO_PRICING==="0" || process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV==="test")return;
  if(pending || Date.now()<next)return pending;
  next=Date.now()+300000;
  pending=(async()=>{
    const file=path.join(ROOT,"data","openrouter-pricing.json");
    const prior=await fs.stat(file).catch(()=>undefined);
    if(prior && Date.now()-prior.mtimeMs<sixHours)return;
    const reply=await fetch("https://openrouter.ai/api/v1/models",{cache:"no-store",signal:AbortSignal.timeout(12000),redirect:"error"});
    if(!reply.ok)throw Error("Catalog unavailable");
    const data=await reply.json();
    const models=Array.isArray(data?.data)?data.data.flatMap((r:unknown)=>parseOpenRouterRateEntry(r as Parameters<typeof parseOpenRouterRateEntry>[0])??[]):[];
    if(models.length<50)throw Error("Incomplete catalog");
    const tmp=file+"."+randomUUID()+".tmp";
    await fs.mkdir(path.dirname(file),{recursive:true});
    try{
      await fs.writeFile(tmp,JSON.stringify({fetchedAt:new Date().toISOString(),source:"OpenRouter /api/v1/models",models}),{mode:0o600,flag:"wx"});
      await fs.rename(tmp,file);
      reloadPricingSnapshot(true);
      next=Date.now()+sixHours;
    }finally{await fs.rm(tmp,{force:true});}
  })().catch(()=>{console.warn("Pricing refresh unavailable. Retaining previous catalog.");}).finally(()=>{pending=undefined;});
  return pending;
}
