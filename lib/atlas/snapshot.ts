import {createHash,randomUUID} from "node:crypto";
import fs from "node:fs";
import {gzipSync,gunzipSync} from "node:zlib";
import type Database from "better-sqlite3";
import {miningFile} from "../mining/store";
import {storageCapacity} from "../storage-capacity";
import {encrypt,decrypt} from "./capture";
import {restoreDiscovery,type Snapshot} from "./discovery";

const file=miningFile+".discovery";
export function snapshotCache(db:Database.Database,allowed:string[]){
  // Hash inside the same read transaction as report, including WAL-visible edits.
  const hash=createHash("sha256").update(JSON.stringify(["atlas-discovery-v4",allowed]));
  for(const row of db.prepare(`SELECT t.id,t.source,t.session,t.revision,a.project,a.model,a.version
    FROM atlas_tracks a JOIN tracks t ON t.id=a.track ORDER BY t.id`).raw().iterate()){
    hash.update(JSON.stringify(row));
  }
  for(const row of db.prepare(`SELECT a.track,a.turn,a.tags,s.at,hex(substr(a.body,1,28)),length(a.vector)
    FROM atlas_turns a CROSS JOIN signals s ON a.track=s.track AND a.turn=s.turn
    WHERE a.role='user' ORDER BY a.track,a.turn`).raw().iterate())hash.update(JSON.stringify(row));
  const id=hash.digest("hex");
  return {
    load(){
      try{
        const stat=fs.lstatSync(file);
        if(!stat.isFile()||stat.size>12*1024*1024)return;
        const raw=decrypt(fs.readFileSync(file),id);
        const data=gunzipSync(Buffer.from(raw,"base64"),{maxOutputLength:48*1024*1024});
        return restoreDiscovery(JSON.parse(data.toString()));
      }catch{return;}
    },
    save(data:Snapshot){
      try{
        if(storageCapacity()?.low)return;
        const body=encrypt(gzipSync(JSON.stringify(data),{level:1}).toString("base64"),id);
        if(body.length>12*1024*1024)return;
        const tmp=file+"."+randomUUID();
        fs.writeFileSync(tmp,body,{mode:0o600,flag:"wx"});
        fs.renameSync(tmp,file);
      }catch{/* A cache write failure must not disable discovery. */}
    }
  };
}
