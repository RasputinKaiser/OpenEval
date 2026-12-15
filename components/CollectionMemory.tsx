"use client";
import dynamic from "next/dynamic";
const IdeaCanvas=dynamic(()=>import("./IdeaCanvas"),{loading:()=> <span role="status">Opening investigation…</span>});
import {historyPreview} from "@/lib/collection/history-preview";
import {Shuffle,BookMarked,Network,History,ArrowLeft,ChevronDown} from "lucide-react";
import {identityColor} from "@/lib/identity-color";
import Link from "next/link";
import {useEffect,useRef,useState} from "react";
import {ShelfProvider,useShelf} from "@/app/atlas/Shelf";
import type {AtlasReport} from "@/lib/atlas/query";
type Find=NonNullable<AtlasReport["discovery"]>["finds"][number];
type Props={redact:boolean;month?:string;clearMonth?:()=>void};
function Rotation({redact,month,clearMonth}:Props){
  const [canvas,open]=useState(false);
  const launch=useRef<HTMLButtonElement>(null);
  function dismiss(){
    open(false);
    requestAnimationFrame(()=>launch.current?.focus({preventScroll:true}));
  }
  const {items,ready,edit}=useShelf();
  const [seed,shuffle]=useState(()=>Math.floor(Date.now()/86400000));
  const [status,update]=useState("Looking through earlier ideas…");
  const [find,set]=useState<Find>();
  const [expanded,expand]=useState(false);
  const [previous,remember]=useState<Find[]>([]);
  const [deck,keep]=useState<Find[]>([]);
  const [loading,load]=useState(true);
  const [narrow,setNarrow]=useState(false);
  useEffect(()=>{
    const screen=window.matchMedia("(max-width: 480px)");
    const sync=()=>setNarrow(screen.matches);
    sync();
    screen.addEventListener("change",sync);
    return ()=>screen.removeEventListener("change",sync);
  },[]);
  const preview=find&&historyPreview(find,redact,narrow?155:290);
  const related=find?.related&&historyPreview(find.related,redact);
  const reply=find?.reply&&historyPreview({...find,text:find.reply.text},redact);
  const actions=find?.actions??[];
  const hasTrail=!!reply?.excerpt||actions.length>0;
  function back(){
    if(!previous.length)return;
    if(find)keep([find,...deck].slice(0,24));
    set(previous[0]);remember(previous.slice(1));expand(false);
  }
  function next(){
    if(find)remember([find,...previous].slice(0,12));
    expand(false);
    if(deck.length){set(deck[0]);keep(deck.slice(1));}
    else {load(true);shuffle(s=>s+1);}
  }
  const hidden=JSON.stringify(Object.keys(items).filter(id=>items[id].hidden));
  useEffect(()=>{
    if(!ready)return;
    const ctrl=new AbortController();
    let retry:ReturnType<typeof setTimeout>;
    async function lookup(attempt:number){
      try{
        const res=await fetch("/api/atlas",{method:"POST",headers:{"Content-Type":"application/json"},signal:ctrl.signal,
          body:JSON.stringify({view:"discover",seed,...(month?{month,days:0}:{}),ids:JSON.parse(hidden)})});
        if(!res.ok)throw Error();
        const data:AtlasReport=await res.json();
        if(ctrl.signal.aborted)return;
        const choices=(data.discovery?.finds??[]).filter(x=>{
          const text=historyPreview(x).excerpt;
          return text.length>=24&&text.split(/\s+/).length>=5;
        });
        // Keep the daily shuffle, giving a cross-harness continuation the lead when possible.
        let lead=choices.findIndex(x=>x.continuity.some(n=>n.source!==x.source));
        if(lead<0)lead=choices.findIndex(x=>x.continuity.some(n=>Math.abs(n.at-x.at)>=7*86400000));
        if(lead>0)choices.unshift(...choices.splice(lead,1));
        const first=choices[0];
        const ordered=first?[first,...choices.slice(1).sort((a,b)=>Number(a.source===first.source)-Number(b.source===first.source))]:[];
        set(ordered[0]);keep(ordered.slice(1));expand(false);load(false);
        update(choices.length?"":month?"No indexed requests for this month. Try a different month or return to all dates.":"No older ideas matched the current index.");
      }catch{
        if(ctrl.signal.aborted)return;
        if(attempt<2)retry=setTimeout(()=>void lookup(attempt+1),1500*(attempt+1));
        else {load(false);update("History unavailable. Open Rediscover to check the index.");}
      }
    }
    const timer=setTimeout(()=>void lookup(0),300);
    return ()=>{clearTimeout(timer);clearTimeout(retry);ctrl.abort();};
  },[seed,ready,hidden,month]);
  return <><aside id="rediscover" tabIndex={-1} className="history-rotation scroll-mt-16" aria-label="From your history">
    <div className="history-date">
      <History size={18}/>
      {find?<time dateTime={new Date(find.at).toISOString()}>{new Date(find.at).toLocaleDateString("en-US",{month:"short",day:"numeric",timeZone:"UTC"})}<small>{new Date(find.at).getUTCFullYear()}</small></time>:<small>Archive</small>}
    </div>
    <div className="min-w-0" aria-live="polite">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-fg-muted break-words">
        <Link href="/atlas#discover" prefetch={false} className="font-semibold text-accent-soft">From your history</Link>
        {month&&<button className="text-accent-soft hover:underline" onClick={clearMonth}>{month} · Show all dates ×</button>}
        {find&&<><span><i style={{background:identityColor(find.source)}}/>{find.source}</span>
          {preview?.model&&<span className="break-all">{preview.model}</span>}
          {find.cue!=="Detailed prompt"&&<span>{find.cue}</span>}
          {find.age>0&&<span>Last active {find.age}d ago</span>}</>}
      </div>
      {find&&preview?<><a href={find.href} dir="auto" className="memory-excerpt" target="_blank" rel="noreferrer">
        {preview.project&&<strong>{preview.project}</strong>}
        <span dir="auto">{expanded?preview.full:preview.excerpt}</span>
      </a>
      <div className="flex flex-wrap gap-x-4 items-center text-[13px] text-accent-soft">
        <button ref={launch} className="memory-trace" onClick={()=>open(true)} aria-haspopup="dialog"><Network size={15}/>{find.continuity.length>1?"Trace idea · "+find.continuity.length+" chats":"Inspect evidence"}</button>
        <a className="py-2 hover:underline" href={find.href} target="_blank" rel="noreferrer">Read original turn ↗</a>
        {!hasTrail&&preview.full!==preview.excerpt&&<button onClick={()=>expand(!expanded)} aria-expanded={expanded}>{expanded?"Less":"More context"}</button>}
        {hasTrail&&<button className="inline-flex items-center gap-1 py-2 hover:underline" aria-expanded={expanded} onClick={()=>expand(!expanded)}>{expanded?"Show less":"What followed?"}<ChevronDown size={14} className={expanded?"rotate-180":""}/></button>}
      </div>
      {actions.length>0&&<div className="memory-actions" aria-label="Recorded activity for this request">
        <span>Recorded activity</span>
        {actions.slice(0,expanded?5:2).map(action=><a key={action.href} href={action.href} target="_blank" rel="noreferrer">
          {action.event}{action.issue?" · "+action.issue:""} ↗
        </a>)}
        {!expanded&&actions.length>2&&<button onClick={()=>expand(true)}>+{actions.length-2} more</button>}
      </div>}
      {expanded&&find.reply&&reply?.excerpt&&<a className="memory-context" href={find.reply.href} target="_blank" rel="noreferrer">
        <strong>Next indexed reply{find.reply.stage?" · "+find.reply.stage:""} ↗</strong><span dir="auto">{reply.excerpt}</span>
      </a>}
      {find.related&&related?.excerpt&&<a className="memory-context" href={find.related.href} target="_blank" rel="noreferrer">
        <strong>{find.related.at>find.at?"Later":"Earlier"} conversation · {new Date(find.related.at).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric",timeZone:"UTC"})} · {related.project||find.related.source} ↗</strong>
        <span dir="auto" className="line-clamp-2">{related.excerpt}</span>
      </a>}</>:<span className="text-fg-muted">{status}</span>}
    </div>
    <div className="history-tools">
      <button disabled={loading||!previous.length} onClick={back}><ArrowLeft size={14}/>Previous</button>
      <button disabled={loading} onClick={next}><Shuffle size={14}/>{loading?"Looking…":find?"Another idea":"Retry"}</button>
      {find&&<button disabled={!!items[find.id]} onClick={()=>edit(find.id,{hidden:false,note:""})}><BookMarked size={14}/>{items[find.id]?"Saved":"Save"}</button>}
      <Link href="/atlas#shelf" prefetch={false}>My shelf</Link>
      <Link className="memory-network" href="/atlas#graph" prefetch={false}><Network size={15}/>Explore connections</Link>
    </div>
  </aside>
  {canvas&&find&&<IdeaCanvas idea={find} redact={redact} close={dismiss}/>}</>;
}
export default function CollectionMemory(props:Props){
  return <ShelfProvider><Rotation key={props.month??"all"} {...props}/></ShelfProvider>;
}
