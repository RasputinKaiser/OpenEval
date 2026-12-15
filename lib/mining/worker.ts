import {Worker} from "node:worker_threads";
import {statSync,existsSync} from "node:fs";
import path from "node:path";
import type {queryMining} from "./query";
import {miningFile} from "./store";

type Result=ReturnType<typeof queryMining>;
const cache=new Map<string,Promise<Result>>();
let tail:Promise<unknown>=Promise.resolve();
let queued=0;
function version(file:string) {
  const s=statSync(file,{throwIfNoEntry:false});
  return s && [s.ino,s.size,s.mtimeMs,s.ctimeMs];
}
export function runMining(params:Record<string,string|undefined>) {
  const key=JSON.stringify([version(miningFile),version(miningFile+"-wal"),params]);
  const hit=params.view==="models"?undefined:cache.get(key);
  if(hit) return hit;
  if(queued>=6) throw Error("Busy");
  queued++;
  const task=tail.then(async()=>{
    const bundle=path.resolve(".next/mining-worker.cjs");
    const file=process.env.NODE_ENV==="production" && !process.env.OPENEVAL_BUILD_DIR && existsSync(bundle) ? bundle : path.resolve("lib/mining/precompute.ts");
    return new Promise<Result>((resolve,reject)=>{
      const thread=new Worker(`
        const {parentPort,workerData}=require("node:worker_threads");
        if(workerData.file.endsWith(".ts")) require("tsx/cjs/api").register();
        parentPort.postMessage(require(workerData.file).cachedMining(workerData.params));
      `,{eval:true,workerData:{file,params},execArgv:[]});
      const timer=setTimeout(()=>{void thread.terminate();reject(Error("Timed out"));},60000);
      thread.once("message",resolve);
      thread.once("error",reject);
      thread.once("exit",()=>{clearTimeout(timer);reject(Error("Worker exited"));});
    });
  }).finally(()=>{queued--;});
  tail=task.catch(()=>{cache.delete(key);});
  if (cache.size>=12) cache.delete(cache.keys().next().value!);
  cache.set(key,task);
  // Invalidate even if the file is stable when a source descriptor changes.
  setTimeout(()=>{if(cache.get(key)===task) cache.delete(key);},60000).unref();
  return task;
}
