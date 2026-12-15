import {allCollectionSources,defToSpec} from "../lib/collection/sources";
import {collectSourceFiles} from "../lib/live";
import {readFileLineRecords} from "../lib/live/util";
import {cacheGet} from "../lib/live-cache";
import {storageCapacity} from "../lib/storage-capacity";
import {openMining} from "../lib/mining/store";
import {indexTrack} from "../lib/mining/scan";
import {setTimeout as wait} from "node:timers/promises";
import {resourceBudget} from "../lib/resource-budget";

function codexIdentity(file:string) {
  for (const {line} of readFileLineRecords(file,0,true)) {
    try {
      const record=JSON.parse(line);
      const id=record.type==="session_meta" && record.payload?.id;
      return typeof id==="string" && id.length<=512 ? id : undefined;
    } catch {return undefined;}
  }
}
async function run() {
  const mib=1024**2;
  const budget=Number(process.argv[2] ?? 512)*mib;
  const maxFile=Number(process.argv[3] ?? 64)*mib;
  if (![budget,maxFile].every(n=>Number.isSafeInteger(n)&&n>0&&n<=16384*mib)) throw Error("Use positive MiB limits up to 16384");
  const db=openMining(undefined,true);
  const totals={at:Date.now(),files:0,indexed:0,reused:0,unresolved:0,oversize:0,deferred:0,failed:0,bytes:0,lowSpace:false};
  try {
    const files=allCollectionSources().filter(s=>s.parseable && ["codex-sessions","claude-projects","jsonl-dir"].includes(s.format))
      .flatMap(source=>{
        const spec=defToSpec(source);
        return collectSourceFiles(spec).files.filter(f=>f.file.endsWith(".jsonl")).map(f=>({...f,source,spec}));
      }).sort((a,b)=>b.mtime-a.mtime);
    totals.files=files.length;
    const seen=new Set<string>();
    for(const entry of files) {
      const {source,spec,file,project,mtime,size}=entry;
      if (storageCapacity()?.low) {totals.lowSpace=true;break;}
      if (size>maxFile) {totals.oversize++;continue;}
      const session=cacheGet(file,mtime,size).session;
      const sessionId=session?.sessionId || (spec.format==="codex-sessions" ? codexIdentity(file) : undefined);
      if (!sessionId) {totals.unresolved++;continue;}
      const sourceId=source.id;
      const key=JSON.stringify([sourceId,sessionId]);
      if (seen.has(key)) {totals.unresolved++;continue;}
      seen.add(key);
      if (totals.bytes+size>budget) {totals.deferred++;continue;}
      try {
        const status=indexTrack(db,{source,sourceId,sessionId,file,project,spec,session:session??null,mtimeMs:mtime,size,revision:""},true);
        totals[status]++;
        if (status==="indexed") {totals.bytes+=size;await wait(resourceBudget().yieldMs);}
      } catch (error) {
        const reason=error instanceof Error ? error.message : "";
        console.warn("Skipped",sourceId,size,["changed","progress","unfinished","parse","reserve"].includes(reason)?reason:"unreadable");
        totals.failed++;
      }
    }
    db.prepare("INSERT OR REPLACE INTO last_scan VALUES(1,?)").run(JSON.stringify(totals));
    console.log(totals);
    if (totals.failed || totals.lowSpace) process.exitCode=1;
  } finally {db.close();}
}
void run();
