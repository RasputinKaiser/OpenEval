"use client";
import { useEffect, useState } from "react";
import CollectionYear from "./CollectionYear";
import Link from "next/link";
import { ArrowDownRight, ArrowUpRight, ChevronLeft, ChevronRight, RefreshCw, Pin } from "lucide-react";
import type { RollupBucket } from "@/lib/collection/rollup";
import { identityColor } from "@/lib/identity-color";
import { fmtNum,fmtUsd } from "@/lib/format";
import s from "./observatory.module.css";

export type Landscape={
  annual:Omit<import("@/lib/collection/rollup").RollupReport,"weekly">;
  inventory:ReturnType<typeof import("@/lib/collection/snapshot-inventory").snapshotInventory>;
  weekly:RollupBucket[];generation:number;population:number;partial:boolean};
export type WindowSelection={fromMs:number;toMs:number;source?:string};
const metrics={sessions:"Sessions",tokens:"I/O tokens",tools:"Tool calls",cost:"API equivalent"};
type Metric=keyof typeof metrics;
const date=(ms:number)=>new Date(ms).toLocaleDateString("en-US",{month:"short",day:"numeric"});
const utc=(ms:number)=>new Date(ms).toISOString().slice(0,10);
export function collectionWindow(weeks:RollupBucket[],start:number,end:number,source:string):WindowSelection{
  const after=new Date(weeks[end].startMs);
  after.setDate(after.getDate()+7);
  return {fromMs:weeks[start].startMs,toMs:after.getTime(),source:source||undefined};
}
export function telemetryWindow(generation:number,legacy:boolean,w:WindowSelection){
  return "/telemetry?"+new URLSearchParams({generation:String(generation),legacy:legacy?"1":"0",days:"custom",basis:"start",
    windowStart:String(w.fromMs),windowEnd:String(w.toMs),from:utc(w.fromMs),to:utc(w.toMs-1),...(w.source?{source:w.source}:{})});
}
export default function Observatory({weekly,landscape,legacy,onInspect,refresh,error,busy,rediscover}:{
  weekly:RollupBucket[];landscape?:Landscape;legacy:boolean;onInspect:(w:WindowSelection)=>void;
  refresh:()=>void;error:string;busy:boolean;rediscover?:(key:string)=>void;
}){
  const [metric,setMetric]=useState<Metric>("sessions");
  const [focus,choose]=useState("");
  const [anchor,setAnchor]=useState<number>();
  const [end,setEnd]=useState<number>();
  const [hover,peek]=useState<number>();
  const [extending,extend]=useState(false);
  const [stack,setStack]=useState(false);
  useEffect(()=>{
    const restore=()=>{
      const q=new URLSearchParams(location.search);
      const a=Number(q.get("vizFrom")),b=Number(q.get("vizTo"));
      const first=weekly.findIndex(w=>w.startMs===a);
      const last=weekly.findIndex(w=>w.startMs>=a&&w.startMs<b&&collectionWindow([w],0,0,"").toMs===b);
      if(first>=0&&last>=first){setAnchor(first);setEnd(last);}
      choose(q.get("vizSource")||"");
    };
    restore();window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  },[weekly]);
  if(!weekly.length)return null;
  const limit=weekly.length-1;
  const cursor=Math.min(end??limit,limit);
  const fixed=Math.min(anchor??cursor,limit);
  const a=Math.min(cursor,fixed),b=Math.max(cursor,fixed);
  const span=b-a+1;
  const names=Array.from(new Set(weekly.flatMap(w=>Object.keys(w.harnesses??{}))));
  const value=(i:number,name:string,key=metric)=>weekly[i]?.harnesses?.[name]?.[key]??0;
  const sum=(i:number,name:string,key=metric)=>name?value(i,name,key):names.reduce((n,id)=>n+value(i,id,key),0);
  const total=(from:number,to:number,name:string,key=metric)=>weekly.slice(from,to+1).reduce((n,_,j)=>n+sum(from+j,name,key),0);
  const ordered=names.sort((x,y)=>total(0,limit,y)-total(0,limit,x));
  const high=Math.max(1,...weekly.map((_,i)=>sum(i,focus)));
  const current=total(a,b,focus);
  const prior=a>=span?total(a-span,a-1,focus):null;
  const change=prior?Math.round(100*(current/prior-1)):null;
  const range=collectionWindow(weekly,a,b,focus);
  const format=(n:number)=>metric==="cost"?"~"+fmtUsd(n):fmtNum(n);
  const band=focus?[focus]:ordered;
  const label=(i:number)=>date(weekly[i].startMs);
  const ranked=ordered.filter(n=>total(a,b,n,"sessions")>0).sort((x,y)=>total(a,b,y)-total(a,b,x));
  const pick=(j:number,add=false)=>{
    const k=Math.max(0,Math.min(limit,j));
    setAnchor(add||extending?fixed:k);setEnd(k);extend(false);
  };
  const aggregate=total(a,b,"");
  const selectedCount=total(a,b,focus,"sessions");
  return <section className={s.deck} aria-label="Weekly harness landscape">
    <div className={s.chart}>
      <header className={s.top}><h2>Activity landscape</h2>
        <div className={s.tabs}>{(Object.keys(metrics) as Metric[]).map(k=>
          <button key={k} aria-pressed={metric===k} onClick={()=>setMetric(k)}>{metrics[k]}</button>)}</div>
      </header>
      <div className={s.toolbar}>
        <div>{[1,4,8,16].map(n=><button key={n} aria-label={n===1?"This week":"Last "+n+" weeks"} aria-pressed={b===limit&&span===n} onClick={()=>{setAnchor(Math.max(0,limit-n+1));setEnd(limit);extend(false)}}>{n===1?"This week":n+"w"}</button>)}</div>
        <button aria-pressed={extending} onClick={()=>extend(!extending)}>{extending?"Choose end week":"Select range"}</button>
        <button aria-pressed={stack} onClick={()=>setStack(!stack)}>{stack?"Show volume":"Show share"}</button>
      </div>
      <select aria-label="Select week" className={s.mobileWeek} value={cursor} onChange={e=>pick(Number(e.target.value))}>
        {weekly.map((w,j)=><option key={w.startMs} value={j}>{label(j)} · {format(sum(j,focus))} {metrics[metric]}</option>)}
      </select>
      <div className={s.plot} onMouseLeave={()=>peek(undefined)}>
        <div className={s.scale}>{[1,.75,.5,.25,0].map(v=><span key={v}>{stack?v*100+"%":format(high*v)}</span>)}</div>
        <div className={s.bars}>
          {weekly.map((w,j)=>{
            const amount=sum(j,focus),inside=j>=a&&j<=b;
            return <button key={w.startMs} tabIndex={cursor===j?0:-1} aria-pressed={inside}
              title={label(j)+" · "+format(amount)+" "+metrics[metric]}
              aria-label={"Week of "+label(j)+" · "+format(amount)+" "+metrics[metric]}
              onMouseEnter={()=>peek(j)} onClick={e=>pick(j,e.shiftKey)}
              onKeyDown={e=>{
                const dest=({ArrowLeft:j-1,ArrowRight:j+1,Home:0,End:limit} as Record<string,number>)[e.key];
                if(dest===undefined)return;
                e.preventDefault();pick(dest,e.shiftKey);
                e.currentTarget.parentElement?.querySelectorAll("button")[Math.min(limit,Math.max(0,dest))]?.focus();
              }}>
              {band.map(n=>{
                const v=value(j,n);return v>0?<i key={n} style={{height:100*v/(stack?amount:high)+"%",background:identityColor(n)}}/>:null;
              })}
              {amount===0&&<span className={s.zero}>–</span>}
              {(j%4===0&&limit-j>=4)||j===limit?<span className={s.date}>{label(j)}</span>:null}
            </button>;
          })}
        </div>
      </div>
      <div className={s.readout}>
        <span>{hover===undefined?"Shift + click to extend a range":label(hover)+" · "+format(sum(hover,focus))+" "+metrics[metric].toLowerCase()}</span>
        <span>{focus||"All harnesses"} · Local weeks</span>
      </div>
      <div className={s.legend}>
        <button aria-pressed={!focus} onClick={()=>choose("")}>All</button>
        {ordered.map(n=><button key={n} aria-pressed={focus===n} onClick={()=>choose(focus===n?"":n)}><i style={{background:identityColor(n)}}/>{n}</button>)}
      </div>
    </div>
    <aside>
      <div className={s.range} aria-live="polite">
        <button aria-label="Earlier week" disabled={a===0} onClick={()=>{setAnchor(a-1);setEnd(b-1)}}><ChevronLeft size={16}/></button>
        <strong>{date(range.fromMs)} – {date(range.toMs-1)}</strong>
        <button aria-label="Later week" disabled={b===limit} onClick={()=>{setAnchor(a+1);setEnd(b+1)}}><ChevronRight size={16}/></button>
      </div>
      <div className={s.number} aria-live="polite">{format(current)} <span>{metrics[metric]}</span></div>
      <div className={s.delta}>{change==null?prior===0?"No activity in prior period":"No prior range in view":<>{change<0?<ArrowDownRight size={16}/>:<ArrowUpRight size={16}/>}{change>0?"+":""}{change}% vs previous {span===1?"week":span+" weeks"}</>}</div>
      <div className={s.mix}>
        {(focus?[focus]:ranked.slice(0,4)).map(n=>{
          const v=total(a,b,n);
          const peak=Math.max(1,...weekly.map((_,j)=>value(j,n)));
          return <button key={n} onClick={()=>choose(n===focus?"":n)}><span>{n}</span>
            <svg className={s.spark} viewBox="0 0 60 18" aria-hidden="true">
              <polyline fill="none" stroke={identityColor(n)} strokeWidth="1.6" strokeLinejoin="round"
                points={weekly.map((_,j)=>[j*60/Math.max(1,limit),17-16*value(j,n)/peak].join(",")).join(" ")}/>
            </svg>
            <b>{format(v)}</b>
            <i style={{width:aggregate?100*v/aggregate+"%":0,background:identityColor(n)}}/></button>
        })}
      </div>
      <button className={s.action} disabled={!landscape||!!error||busy} onClick={()=>onInspect(range)}>Inspect {selectedCount.toLocaleString()} {selectedCount===1?"session":"sessions"} <ArrowUpRight size={16}/></button>
      {landscape&&!error&&<Link prefetch={false} className={s.link} href={telemetryWindow(landscape.generation,legacy,range)}>Open in telemetry ↗</Link>}
    </aside>
    {landscape?.annual?.history?.days&&<CollectionYear days={landscape.annual.history.days}
      disabled={busy||!!error} inspect={onInspect} rediscover={rediscover}/>}
    <footer>
      <span role="status"><Pin size={13}/>{error|| (landscape?(landscape.partial?"Partial coverage · ":"")+landscape.population.toLocaleString()+" sessions · Snapshot "+new Date(landscape.generation).toLocaleTimeString():"Preparing shared history…")}</span>
      <button disabled={busy} onClick={refresh}><RefreshCw size={13}/>{busy?"Updating…":"Latest"}</button>
    </footer>
  </section>
}
