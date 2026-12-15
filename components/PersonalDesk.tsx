"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {ArrowUpRight,Bookmark,CalendarClock,GitBranch,History,Library} from "lucide-react";
import {ShelfProvider,useShelf} from "@/app/atlas/Shelf";
import type {AtlasReport} from "@/lib/atlas/query";
import {identityColor} from "@/lib/identity-color";
import s from "./personal-desk.module.css";
function Desk(){
  const {items,ready}=useShelf();
  const [recent,set]=useState<AtlasReport>(),[today,show]=useState<AtlasReport>(),[previous,find]=useState<AtlasReport>();
  const [seed,shuffle]=useState(()=>Math.floor(Date.now()/86400000));
  const hidden=JSON.stringify(Object.keys(items).filter(k=>items[k].hidden));
  const due=Object.values(items).filter(x=>!x.hidden&&x.due&&x.due<=new Date().toLocaleDateString("sv-SE")).length;
  useEffect(()=>{
    if(!ready)return;
    const ctrl=new AbortController();
    async function load(){
      for(const [view,put] of [["resume",set],["discover",find],["today",show]] as const){
        if(ctrl.signal.aborted)return;
        const res=await fetch("/api/atlas",{method:"POST",headers:{"Content-Type":"application/json"},signal:ctrl.signal,body:JSON.stringify({view,seed:view==="discover"?seed:0,ids:JSON.parse(hidden)})});
        if(res.ok&&!ctrl.signal.aborted)put(await res.json());
      }
    }
    void load().catch(()=>{});
    return ()=>ctrl.abort();
  },[ready,seed,hidden]);
  const projects=[...new Map([...(recent?.hits??[])].reverse().filter(t=>t.project).map(t=>[t.project,t])).values()].sort((a,b)=>(b.at??0)-(a.at??0)).slice(0,4);
  const memory=previous?.discovery?.finds[0],anniversary=today?.discovery?.finds[0];
  return <section className={s.desk} aria-label="Personal history">
    <div className={s.head}><h2>Back at your desk</h2>
      <Link href="/atlas#shelf"><Bookmark size={15}/>{due?due+" due to revisit":"My shelf"}</Link>
      <Link href="/studio#feed"><History size={16}/>For you</Link>
      <Link href="/atlas#biography"><Library size={16}/>Biographies</Link>
      <Link href="/atlas#archaeology"><History size={16}/>Returning ideas</Link>
    </div>
    <div className={s.grid}>
      <div><b><GitBranch size={15}/> Recent projects</b>
        {projects.map(t=><a key={t.href} href={t.href}><i style={{background:identityColor(t.source)}}/>{t.project.split("/").pop()} <small>{t.source}</small></a>)}
        {!projects.length&&<Link href="/atlas#resume">Browse recent prompts ↗</Link>}
      </div>
      <div><b><History size={15}/> Rediscover</b>
        <a href={memory?.href??"/atlas#discover"}>{memory?memory.reason:"Explore older ideas"} <ArrowUpRight size={16}/></a>
        <small>{memory&&memory.source+" · "+memory.age+" days since the last prompt"}</small>
        <button onClick={()=>shuffle(x=>x+1)}>Another idea ↻</button>
      </div>
      <div><b><CalendarClock size={15}/> A quarter ago</b>
        <a href={anniversary?.href??"/atlas#today"}>{anniversary?new Date(anniversary.at).toISOString().slice(0,10):"Browse anniversaries"} <ArrowUpRight size={16}/></a>
        <small>{today?.discovery?.count??"…"} chats in the seven-day window</small>
        <Link href="/atlas#today">Explore the week →</Link>
      </div>
    </div>
  </section>;
}
export default function PersonalDesk(){return <ShelfProvider><Desk/></ShelfProvider>;}
