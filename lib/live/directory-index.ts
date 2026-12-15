import fs from "node:fs";
import os from "node:os";
import {persistCheckpoint,restoreCheckpoint} from "./checkpoint-store";

type Entry=Pick<fs.Dirent,"name"|"isDirectory"|"isFile">;
type Listing={stamp:string; names:[string,number][]; at:number};
type Inventory=Map<string,Listing>;
let current: Inventory|undefined;
let previous: Inventory|undefined;
let key="";
let count=0;
export const directoryStats={directoryHits:0,directoryReads:0};
function stamp(dir:string) {
  const s=fs.statSync(dir,{bigint:true});
  return [s.dev,s.ino,s.ctimeNs,s.mtimeNs].join("/");
}

// Scoped to synchronous discovery in the telemetry worker. Interactive
// source resolution always enumerates fresh entries, including symlinks.
export function withDirectoryIndex<T>(scope:string,read:()=>T):T {
  const id=JSON.stringify(["dirs-1",os.homedir(),scope]);
  if (key!==id) {
    previous=restoreCheckpoint(id,"view") as Inventory|undefined;
    key=id;
  }
  directoryStats.directoryHits=directoryStats.directoryReads=count=0;
  current=new Map();
  try {
    const result=read();
    if (directoryStats.directoryReads || previous?.size!==current.size) persistCheckpoint(id,current,"view");
    previous=current;
    return result;
  } finally { current=undefined; }
}
export function listDirectory(dir:string):Entry[] {
  if (!current) return fs.readdirSync(dir,{withFileTypes:true});
  const before=stamp(dir);
  const cached=previous?.get(dir);
  const now=Date.now();
  if (cached?.stamp===before && now>=cached.at && now-cached.at<180000) {
    current.set(dir,cached);
    directoryStats.directoryHits++;
    count+=cached.names.length;
    return cached.names.map(([name,type])=>({name,isDirectory:()=>type===1,isFile:()=>type===2}));
  }
  directoryStats.directoryReads++;
  const entries=fs.readdirSync(dir,{withFileTypes:true});
  count+=entries.length;
  if (count<=50000 && current.size<4096 && before===stamp(dir)) {
    current.set(dir,{stamp:before,at:now,names:entries.map(e=>[e.name,e.isDirectory()?1:e.isFile()?2:0])});
  }
  return entries;
}
