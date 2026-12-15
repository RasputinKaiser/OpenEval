import {engineStatus} from "@/lib/collection/engine-status";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import fs from "node:fs/promises";
import { ROOT } from "@/lib/config";
import { storageCapacity } from "@/lib/storage-capacity";

export const dynamic = "force-dynamic";
const data = path.join(ROOT,"data");
async function measure() {
  const sizes = await Promise.all((await fs.readdir(data,{withFileTypes:true}))
    .filter(f=>f.isFile() && /\.db(-wal|-shm)?$/.test(f.name))
    .map(async f=>(await fs.stat(path.join(data,f.name)).catch(()=>null))?.size ?? 0));
  let archive: {measured:number; privateBytes:number; measuredLogical:number}|null = null;
  if (process.platform==="darwin") {
    try {
      const {stdout} = await promisify(execFile)("/usr/bin/python3",["-I",path.resolve("scripts/archive-private.py"),path.join(data,"transcript-archive/v1")],{timeout:30000,maxBuffer:1024});
      archive=JSON.parse(stdout);
    } catch { /* Private allocation is unknown on unsupported volumes. */ }
  }
  return {capacity:storageCapacity(),databaseBytes:sizes.reduce((a,b)=>a+b,0),archive,at:Date.now()};
}
let pending: ReturnType<typeof measure>|undefined;
export async function GET(request:Request) {
  if(new URL(request.url).searchParams.has("engine"))return Response.json(await engineStatus(),{headers:{"Cache-Control":"private, no-store"}});
  if (new URL(request.url).searchParams.has("history")) {
    const file=path.join(data,"history-benchmarks.json");
    const stat=await fs.lstat(file).catch(()=>null);
    if (!stat?.isFile() || stat.size>128*1024) return Response.json([]);
    try {
      const rows=JSON.parse(await fs.readFile(file,"utf8"));
      return Response.json(rows.slice(-20).map(({at,initial,refresh,page,sort,sessions,...rest}:Record<string,unknown>)=>({at,initial,refresh,page,sort,sessions,...Object.fromEntries(["coldCollection","coldTelemetry","coldSearch","collection","reconcile","rss","indexBytes","search","repeat","spans","cycles","collectionSessions"].filter(key=>Number.isFinite(rest[key])).map(key=>[key,rest[key]]))}))
        .filter((r:Record<string,unknown>)=>typeof r.at==="string" && Number.isFinite(Date.parse(r.at)) &&
          [r.initial,r.refresh,r.page,r.sort,r.sessions].every(Number.isFinite)),{headers:{"Cache-Control":"private, no-store"}});
    } catch { return Response.json([]); }
  }
  pending ??= measure().finally(()=>{pending=undefined;});
  return Response.json(await pending,{headers:{"Cache-Control":"private, no-store"}});
}
