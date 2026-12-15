import {foreground,backgroundDelay} from "../history-scheduler";
import {memoryPressure,readerUsage,type ReaderUsage} from "../reader-budget";
import {Worker} from "node:worker_threads";
import path from "node:path";
import {existsSync} from "node:fs";
import type {AtlasParams,AtlasReport} from "./query";
import type {syncLedger} from "./sync";

type Status=Awaited<ReturnType<typeof syncLedger>>;
type Watch={timer?:NodeJS.Timeout;running:boolean;last:number;lastIndex:number;stamp?:string;status:string;indexed?:number;failures:number};
const host=globalThis as typeof globalThis & {oeLedgerWatcher?:Watch};
const watch:Watch=host.oeLedgerWatcher??={running:false,last:0,lastIndex:0,status:"waiting",failures:0};
function run<T>(kind:"query"|"sync",input:unknown,timeout:number){
  const bundle=path.resolve(process.env.OPENEVAL_BUILD_DIR||".next","atlas-"+kind+".cjs");
  const file=process.env.NODE_ENV==="production"&&existsSync(bundle)?bundle:path.resolve("lib/atlas/"+kind+".ts");
  return new Promise<T>((resolve,reject)=>{
    const w=new Worker(`
      const {parentPort,workerData}=require("node:worker_threads");
      if(workerData.file.endsWith(".ts"))require("tsx/cjs/api").register();
      require(workerData.file)[workerData.method](workerData.input).then(
        data=>parentPort.postMessage({data}),()=>parentPort.postMessage({error:true}));
    `,{eval:true,workerData:{file,input,method:kind==="query"?"queryAtlas":"syncLedger"},execArgv:[]});
    const timer=setTimeout(()=>{void w.terminate();reject(Error("Atlas timed out"));},timeout);
    w.once("message",result=>{clearTimeout(timer);if(result.error)reject(Error("Atlas unavailable"));else resolve(result.data);});
    w.once("error",reject);
    w.once("exit",()=>{clearTimeout(timer);reject(Error("Atlas worker exited"));});
  });
}
let reader:Worker|undefined,idle:NodeJS.Timeout|undefined;
const pending=new Map<string,Promise<AtlasReport>>();
const idleMs=Math.max(1000,Math.min(300000,Number(process.env.OPENEVAL_ATLAS_IDLE_MS)||90000));
let queue=Promise.resolve();
type Speculation={key:string;flag:Int32Array};
let speculation:Speculation|undefined;
function read(p:AtlasParams,flag?:Int32Array){
  clearTimeout(idle);
  const bundle=path.resolve(process.env.OPENEVAL_BUILD_DIR||".next","atlas-query.cjs");
  const file=process.env.NODE_ENV==="production"&&existsSync(bundle)?bundle:path.resolve("lib/atlas/query.ts");
  const w=reader??=new Worker(`
    const {parentPort,workerData}=require("node:worker_threads");
    if(workerData.endsWith(".ts"))require("tsx/cjs/api").register();
    const read=require(workerData).createReader();
    parentPort.on("message",async ({p,flag})=>{
      const cancelled=()=>!!flag&&Atomics.load(flag,0)!==0;
      try{const data=await read(p,flag?cancelled:undefined);parentPort.postMessage({data,usage:read.usage()});}
      catch{parentPort.postMessage(cancelled()?{cancelled:true}:null);}
    });
  `,{eval:true,workerData:file,execArgv:[]});
  return new Promise<AtlasReport>((resolve,reject)=>{
    const stop=()=>{if(reader===w){reader=undefined;readerUsage().atlas=undefined;void w.terminate();}};
    const timeout=setTimeout(fail,30000);
    function clear(){
      clearTimeout(timeout);
      w.off("error",fail);w.off("exit",fail);w.off("message",finish);
    }
    function fail(){clear();stop();reject(Error("Atlas reader unavailable"));}
    function finish(reply:{data:AtlasReport;usage:ReaderUsage}|{cancelled:true}|null){
      if(reply&&"cancelled" in reply){
        clear();
        idle=setTimeout(stop,Math.min(12000,idleMs));idle.unref();w.unref();
        reject(Error("Preparation superseded"));return;
      }
      if(!reply?.data)return fail();
      const {data,usage}=reply;
      readerUsage().atlas=usage;
      clear();
      // RSS includes the other workers. Release the reader earlier under
      // pressure, but never while serving a request.
      const delay=usage.constrained?Math.min(idleMs,12000):process.memoryUsage.rss()>512*1024*1024?Math.min(idleMs,30000):idleMs;
      idle=setTimeout(stop,delay);idle.unref();w.unref();resolve(data);
    }
    w.ref();w.once("error",fail);w.once("exit",fail);w.once("message",finish);
    w.postMessage({p,flag});
  });
}
export async function prepareAtlas(p:AtlasParams){
  if(pending.size||speculation||memoryPressure()||backgroundDelay())return;
  const request:AtlasParams|undefined=p.view==="passages"&&p.corpus&&!p.feature
    ?{view:"passages",corpus:p.corpus,deep:true,semantic:true}
    :(p.view==="museum"||p.view==="history")&&p.overviewOnly?{view:p.view,overviewOnly:true}:undefined;
  if(!request)return;
  const job={key:requestKey(request),flag:new Int32Array(new SharedArrayBuffer(4))};
  speculation=job;
  try{await submit(request,job.key,job.flag);}finally{if(speculation===job)speculation=undefined;}
}
function requestKey(p:AtlasParams){return JSON.stringify(p,Object.keys(p).sort());}
export async function atlasRequest(p:AtlasParams){
  const key=requestKey(p);
  if(speculation){
    if(speculation.key!==key){
      Atomics.store(speculation.flag,0,1);
      pending.delete(speculation.key);
    }
    // A matching request promotes speculative work to foreground.
    speculation=undefined;
  }
  return foreground(()=>submit(p,key));
}
async function submit(p:AtlasParams,key:string,flag?:Int32Array){
  const existing=pending.get(key);
  if(existing)return existing;
  if(pending.size>=4)throw Error("Atlas busy");
  const result=queue.then(()=>{
    if(flag&&Atomics.load(flag,0))throw Error("Preparation superseded");
    return read(p,flag);
  });
  pending.set(key,result);
  queue=result.then(()=>{},()=>{});
  try{return await result;}finally{if(pending.get(key)===result)pending.delete(key);}
}

async function tick(){
  if(watch.running)return;
  watch.running=true;
  try{
    const reply=await run<Status>("sync",watch.stamp,240000);
    watch.stamp=reply.stamp;
    watch.status=reply.status;
    if(reply.result){
      watch.lastIndex=Date.now();
      watch.indexed=reply.result.indexed;
      watch.failures=reply.result.failed+(reply.depth?.failed??0)+(reply.tails?.failed??0);
    }
  }catch{watch.status="retrying";watch.stamp=undefined;}
  finally{watch.last=Date.now();watch.running=false;}
}
export function startWatching(){
  if(process.env.OPENEVAL_LEDGER_SYNC==="0" || process.env.NODE_TEST_CONTEXT || process.env.NODE_ENV==="test")return;
  if(watch.timer)return;
  let due=Date.now();
  function schedule(ms:number){
    watch.timer=setTimeout(async()=>{
      const delay=backgroundDelay(Date.now()-due);
      if(delay){watch.status="waiting for idle";schedule(delay);return;}
      await tick();
      due=Date.now()+45000;
      schedule(45000);
    },ms);
    watch.timer.unref();
  }
  // Give the first visible request a head start on opening SQLite.
  schedule(2500);
}
export function syncStatus(){
  const {status,running,last,lastIndex,indexed,failures}=watch;
  return {status:watch.timer?status:"off",running,last,lastIndex,indexed,failures};
}
