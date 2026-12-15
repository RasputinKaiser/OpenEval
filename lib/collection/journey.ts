import type {CollectedSession as Row} from "./aggregate";
import {redactDisplay} from "../redaction";
import {createHash} from "node:crypto";

const key=(r:Row,id=r.sessionId)=>JSON.stringify([r.sourceId,id]);
const safe=(s:string)=>redactDisplay(s,{secrets:true}).slice(0,160);
function point(r:Row){
  return {source:r.sourceId,session:r.sessionId,title:safe(r.displayTitle||r.lastPromptPreview||r.sessionId),at:r.startedAt,archived:!!r.archived};
}
export function lineage(rows:Row[],source:string,session:string){
  const known=new Map<string,Row|null>(),children=new Map<string,Row[]>();
  for(const r of rows){
    const k=key(r);
    known.set(k,r.identityAmbiguous||known.has(k)?null:r);
    const parent=r.forkedFrom||r.archiveOf||r.parentSessionId;
    if(parent){
      const id=key(r,parent);
      const list=children.get(id)??[];
      list.push(r);children.set(id,list);
    }
  }
  const focus=known.get(JSON.stringify([source,session]));
  if(!focus)return null;
  let root=focus,missing=false,cycle=false;
  const path=new Set<Row>();
  for(;;){
    path.add(root);
    const parent=root.forkedFrom||root.archiveOf||root.parentSessionId;
    if(!parent)break;
    const next=known.get(key(root,parent));
    if(!next){missing=true;break;}
    if(path.has(next)){cycle=true;break;}
    if(path.size>=120){missing=true;break;}
    root=next;
  }
  const nodes:Array<ReturnType<typeof point>&{depth:number;relation:string;selected:boolean;branches:number}>=[];
  const seen=new Set<Row>();
  const stack=[{r:root,depth:0}];
  while(stack.length && nodes.length<512){
    const {r,depth}=stack.pop()!;
    if(seen.has(r)){cycle=true;continue;}
    seen.add(r);
    const links=children.get(key(r))??[];
    nodes.push({...point(r),depth,selected:r===focus,branches:links.length,
      relation:r===root?"Root":r.archiveOf?"Archive":r.forkedFrom?"Fork":"Child"});
    links.sort((a,b)=>Number(path.has(a))-Number(path.has(b))||b.startedAt-a.startedAt);
    for(const child of links)if(known.get(key(child))===child)stack.push({r:child,depth:depth+1});else missing=true;
  }
  return {nodes,missing,cycle,truncated:!!stack.length};
}

type Group={name:string;id:string;count:number;first:ReturnType<typeof point>;last:ReturnType<typeof point>;months:Record<string,number>;sources:Record<string,number>};
export function journey(rows:Row[],by:"project"|"model"|"source"){
  const groups=new Map<string,Group>(),months=new Set<string>();
  let undated=0;
  for(const r of rows){
    if(!(r.startedAt>0 && r.startedAt<253402300800000)){undated++;continue;}
    const month=new Date(r.startedAt).toISOString().slice(0,7);
    months.add(month);
    const name=(by==="project"?r.project:by==="model"?r.model:r.sourceId)||"";
    let g=groups.get(name);
    if(!g){
      g={name:safe(name||"Unknown"),id:by==="project"?createHash("sha256").update(name).digest("hex").slice(0,24):name,count:0,first:point(r),last:point(r),months:{},sources:{}};
      groups.set(name,g);
    }
    g.count++;
    if(r.startedAt<g.first.at)g.first=point(r);
    if(r.startedAt>g.last.at)g.last=point(r);
    g.months[month]=(g.months[month]??0)+1;
    if(!Object.hasOwn(g.sources,r.sourceId))Object.defineProperty(g.sources,r.sourceId,{value:0,writable:true,enumerable:true});
    g.sources[r.sourceId]++;
  }
  const dates=[...months].sort();
  if(dates.length>1){
    const cursor=new Date(dates[0]+"-01T00:00Z"),end=dates.at(-1)!;
    while(cursor.toISOString().slice(0,7)<end && months.size<240){
      months.add(cursor.toISOString().slice(0,7));
      cursor.setUTCMonth(cursor.getUTCMonth()+1);
    }
  }
  return {by,undated,months:[...months].sort(),total:groups.size,groups:[...groups.values()].sort((a,b)=>b.count-a.count||a.name.localeCompare(b.name)).slice(0,80)};
}
