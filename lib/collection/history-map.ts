import { homeProject } from "../home-project";
import {createHash} from "node:crypto";
import type {LiveSession} from "../live/types";
import {redactDisplay} from "../redaction";

export function historyMap(rows:LiveSession[],now=Date.now()){
  const end=Math.floor(now/86400000);
  const days=Array.from({length:365},(_,i)=>({date:new Date((end-364+i)*86400000).toISOString().slice(0,10),count:0}));
  const groups=new Map<string,number[]>(),models=new Map<string,number[]>(),projects=new Map<string,number>();
  const add=(map:Map<string,number[]>,name:string,i:number)=>{
    let a=map.get(name);
    if(!a) map.set(name,a=Array(13).fill(0));
    a[i]++;
  };
  const months=[...new Set(days.map(d=>d.date.slice(0,7)))];
  for(const r of rows){
    const day=days[Math.floor(r.startedAt/86400000)-end+364];
    if(!day || !r.startedAt || r.startedAt>now) continue;
    day.count++;
    const i=months.indexOf(day.date.slice(0,7));
    add(groups,(r as LiveSession & {sourceId?:string}).sourceId||"Unknown",i);
    add(models,r.model||"Unknown",i);
    projects.set(r.project||"",(projects.get(r.project||"")||0)+1);
  }
  const series=(map:Map<string,number[]>,limit:number)=>{
    const sorted=Array.from(map,([name,counts])=>({name:redactDisplay(name,{secrets:true}),counts:counts.slice(0,months.length),total:counts.reduce((a,b)=>a+b,0)})).sort((a,b)=>b.total-a.total);
    const result=sorted.slice(0,limit);
    const tail=sorted.slice(limit);
    if(tail.length)result.push({name:"Other",total:tail.reduce((n,r)=>n+r.total,0),counts:months.map((_,i)=>tail.reduce((n,r)=>n+r.counts[i],0))});
    return result;
  };
  const leading=[...projects].sort((a,b)=>b[1]-a[1]).slice(0,8)
  const daily=new Map(leading.map(([name])=>[name,days.map(()=>0)]))
  for(const r of rows){
    const counts=daily.get(r.project||""),i=Math.floor(r.startedAt/86400000)-end+364
    if(counts&&days[i]&&r.startedAt&&r.startedAt<=now)counts[i]++
  }
  return {days,months,sources:series(groups,6),models:series(models,8),projects:leading.map(([name,count])=>({daily:daily.get(name)!,
    name:redactDisplay(homeProject(name)||"Unknown project",{secrets:true}),count,id:createHash("sha256").update(name).digest("hex").slice(0,24)
  }))};
}
