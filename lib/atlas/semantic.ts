import {rankCheckpoint} from "./rank-checkpoint";
import {primeCoordinates} from "./archive-warmup";
import {indexedTurns,type Scope} from "./passage-index";
import {fragmentScores} from "./score-fragments";
import {rankIndex,nativeRank} from "./rank";
import type Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import {spawnSync} from "node:child_process";
import {unpack} from "./depth";
import {storageCapacity} from "../storage-capacity";
const stop=new Set("the this that and with from for you are not your have has but when were how will would they been about what should can into which their all want like also could there more other these those our its just then than any some out why please does was use where yes done here without".split(" "));
const dict=new Map<string,Int8Array|null>();
function tokens(text:string){
  return [...new Set((text.toLowerCase().match(/[a-z]{3,32}/g)??[]).filter(w=>!stop.has(w)))];
}
export function segments(text:string){
  const result:{offset:number;terms:string[]}[]=[];
  for(let offset=0;offset<text.length;offset+=640){
    result.push({offset,terms:tokens(text.slice(offset,offset+760))});
    if(offset+760>=text.length)break;
  }
  return result;
}
function warm(words:string[]){
  const binary=path.resolve(process.env.OPENEVAL_BUILD_DIR||".next","atlas-words");
  const script=path.resolve("scripts/atlas-words.swift");
  const missing=[...new Set(words)].filter(w=>!dict.has(w));
  for(let i=0;i<missing.length;i+=10000){
    const batch=missing.slice(i,i+10000);
    const result=spawnSync(fs.existsSync(binary)?binary:"/usr/bin/swift",fs.existsSync(binary)?[]:[script],{input:batch.join("\n")+"\n",encoding:"utf8",maxBuffer:8000000,timeout:30000});
    if(result.status!==0)throw Error("Local English word model unavailable");
    const lines=result.stdout.trim().split("\n");
    if(lines.length!==batch.length)throw Error("Incomplete word embeddings");
    batch.forEach((w,j)=>dict.set(w,lines[j]==="-"?null:new Int8Array(Buffer.from(lines[j],"base64"))));
  }
}
function centroid(words:string[]){
  const sums=new Float64Array(300);
  for(const word of words){
    const v=dict.get(word);
    if(v)for(let j=0;j<300;j++)sums[j]+=v[j];
  }
  const peak=Math.max(...sums.map(Math.abs));
  return peak?Buffer.from(sums.map(n=>Math.round(n*127/peak))):Buffer.alloc(0);
}
export async function prepareWords(text:string,batch:(input:string[])=>Promise<Buffer[]>){
  if(dict.size>4096)dict.clear();
  const missing=tokens(text).filter(w=>!dict.has(w));
  if(!missing.length)return;
  const result=await batch(missing);
  missing.forEach((word,i)=>dict.set(word,result[i].length?new Int8Array(result[i]):null));
}
export function queryWords(text:string){
  const words=tokens(text);
  if(dict.size>140000)dict.clear();
  warm(words);
  return centroid(words);
}
export function embedDepth(db:Database.Database,limit=Infinity){
  if(process.platform!=="darwin")return 0;
  db.exec("CREATE TABLE IF NOT EXISTS word_blocks(rev TEXT,seq INTEGER,vectors BLOB,PRIMARY KEY(rev,seq)) WITHOUT ROWID");
  const pending=db.prepare("SELECT rev,seq FROM chunks c WHERE NOT EXISTS(SELECT 1 FROM word_blocks b WHERE b.rev=c.rev AND b.seq=c.seq) LIMIT ?").all(Math.min(100000,limit)) as {rev:string;seq:number}[];
  const read=db.prepare("SELECT body FROM chunks WHERE rev=? AND seq=?").pluck();
  const store=db.prepare("INSERT OR IGNORE INTO word_blocks VALUES(?,?,?)");
  let count=0;
  while(count<pending.length&&!storageCapacity()?.low){
    const batch:{rev:string;seq:number;parts:{turn:number;offset:number;terms:string[]}[]}[]=[];
    let bytes=0;
    while(bytes<1600000&&count<pending.length){
      const {rev,seq}=pending[count++];
      const rows=unpack(read.get(rev,seq) as Buffer,rev+"/"+seq);
      const parts=rows.flatMap(r=>{bytes+=r.text.length;return segments(r.text).map(s=>({...s,turn:r.turn}));});
      batch.push({rev,seq,parts});
    }
    if(dict.size>140000)dict.clear();
    warm(batch.flatMap(b=>b.parts.flatMap(s=>s.terms)));
    db.transaction(()=>{
      for(const b of batch){
        const vectors=[];
        for(const s of b.parts){
          const v=centroid(s.terms);
          if(!v.length)continue;
          const header=Buffer.alloc(8);header.writeUInt32LE(s.turn);header.writeUInt32LE(s.offset,4);
          vectors.push(header,v);
        }
        store.run(b.rev,b.seq,Buffer.concat(vectors));
      }
    })();
  }
  return count;
}

export function nearest(db:Database.Database,query:string,keys:Map<string,number>,index=rankIndex(),scope?:Scope,before?:string,coverage?:ReadonlyMap<string,{n:number}>){
  const q=queryWords(query);
  const matches=new Map<string,{score:number;offset:number}>();
  let spans=0;
  if(!q.length)return {matches,spans};
  const checkpoint=rankCheckpoint(db.name,before,q,keys,nativeRank,scope);
  const restored=checkpoint?.read();
  if(restored)return restored;
  if (coverage && !scope?.role && !scope?.since && !scope?.until)
    index.prefetch(db.name, keys.size, coverage.size);
  const fragments=fragmentScores(db.name,q,!!checkpoint);
  const blocks=db.prepare("SELECT vectors FROM word_blocks WHERE rev=? ORDER BY seq").pluck();
  const coords=scope&&db.prepare("SELECT 1 FROM sqlite_master WHERE name='passage_scope'").get()?db.prepare("SELECT p.coords FROM chunks c LEFT JOIN passage_scope p ON p.rev=c.rev AND p.seq=c.seq WHERE c.rev=?").pluck():null;
  if (coords && coverage && keys.size > 256) primeCoordinates(db, index, keys, coverage);
  for(const [rev,id] of keys){
    const rows=coords?index.coordinates(coords,rev):undefined;
    const eligible=rows?indexedTurns(rows,scope!):undefined;
    if(eligible&&!eligible.size)continue;
    for(const b of index.fragments(blocks,rev)){
      if(!b.length)continue;
      spans+=fragments.score(b,(j,score)=>{
        const i=j*308;
        if(eligible&&!eligible.has(b.readUInt32LE(i)))return;
        const key=id+"/"+b.readUInt32LE(i);
        if((matches.get(key)?.score??0)<score)matches.set(key,{score,offset:b.readUInt32LE(i+4)});
      });
    }
  }
  fragments.save();
  const result={matches:bestTurns(matches),spans};
  checkpoint?.save(result);
  return result;
}

export function sentenceScores(texts:string[]){
  const native=path.resolve(process.env.OPENEVAL_BUILD_DIR||".next","atlas-native");
  const result=spawnSync(fs.existsSync(native)?native:"/usr/bin/swift",fs.existsSync(native)?[]:[path.resolve("scripts/atlas-vector.swift")],{
    input:texts.map(t=>JSON.stringify(t.slice(0,690))).join("\n")+"\n",encoding:"utf8",timeout:9000
  });
  if(result.status!==0)return [];
  return result.stdout.trim().split("\n").map(line=>line==="-"?Buffer.alloc(0):Buffer.from(line,"base64"));
}

// Batch one vocabulary request per search instead of launching Swift per hit.
export function sourceVectors(texts:string[]){
 const groups=texts.map(tokens);
 if(dict.size>140000)dict.clear();
 warm(groups.flat());
 return groups.map(centroid);
}

// Most spans never reach the first page. Preserve insertion order for tied
// scores while avoiding a global sort of every qualifying turn.
export function bestTurns<T extends {score:number}>(matches:Map<string,T>,limit=160){
  if(limit<=0)return new Map<string,T>();
  const top:[string,T][]=[];
  for(const entry of matches){
    const score=entry[1].score;
    if(top.length===limit&&score<=top[limit-1][1].score)continue;
    let lo=0,hi=top.length;
    while(lo<hi){
      const mid=(lo+hi)>>>1;
      if(top[mid][1].score>=score)lo=mid+1;else hi=mid;
    }
    top.splice(lo,0,entry);
    if(top.length>limit)top.pop();
  }
  return new Map(top);
}
