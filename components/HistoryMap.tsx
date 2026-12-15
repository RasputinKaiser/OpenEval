"use client";
import {useState,useRef,useEffect} from "react";
import type {historyMap} from "@/lib/collection/history-map";
type History=ReturnType<typeof historyMap>;
import {identityColor,modelColor} from "@/lib/identity-color";

function Tiles({rows,href,format,depth=0}:{rows:History["projects"];href:string;format:(s:string)=>string;depth?:number}){
  if(!rows.length)return null;
  const sum=rows.reduce((n,r)=>n+r.count,0);
  if(rows.length===1){
    const r=rows[0],name=format(r.name);
    return <a title={name+" · "+sum} href={href+"&project="+r.id} className="min-w-0 min-h-0 flex-1 grid content-center p-2 overflow-hidden hover:brightness-125 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" style={{background:"color-mix(in srgb,var(--color-accent) "+Math.max(10,34-depth*4)+"%,var(--color-bg))"}}>
      <span className="truncate text-sm">{name.split(/[\\/]/).filter(Boolean).at(-1)||name}</span><strong className="tabular-nums">{sum}</strong>
    </a>;
  }
  let n=1,weight=rows[0].count;
  while(n<rows.length-1 && weight+rows[n].count/2<sum/2)weight+=rows[n++].count;
  return <div className={"flex flex-1 gap-0.5 min-w-0 min-h-0 "+(depth%2?"flex-col":"")}>
    {[rows.slice(0,n),rows.slice(n)].map((part,i)=><div className="flex min-w-0 min-h-0" key={i} style={{flex:i?sum-weight:weight}}>
      <Tiles rows={part} href={href} format={format} depth={depth+1}/>
    </div>)}
  </div>;
}

export default function HistoryMap({history:h,legacy,format}:{history:History;legacy:boolean;format:(s:string)=>string}){
  const [models,setModels]=useState(false);
  const calendar=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=calendar.current;
    if(el)el.scrollLeft=el.scrollWidth;
  },[]);
  const [highlight,focusSeries]=useState<string>();
  const [month,setMonth]=useState<number>();
  const [date,setDate]=useState<number>();
  const color=models?modelColor:identityColor;
  const groups=models?h.models:h.sources;
  const totals=h.months.map((_,i)=>groups.reduce((n,r)=>n+r.counts[i],0));
  const max=Math.max(...h.days.map(d=>d.count));
  const peak=h.days.findIndex(d=>d.count===max);
  const selected=h.days[date??h.days.length-1];
  const chooseDay=(i:number)=>{
    setDate(i);
    setMonth(h.months.indexOf(h.days[i].date.slice(0,7)));
  };
  const index=month??totals.length-1;
  const href="/collection?view=library"+(legacy?"&legacy=1":"");
  if(!max)return null;
  const offset=(new Date(h.days[0].date).getUTCDay()+6)%7;
  const weeks=Math.ceil((offset+h.days.length)/7);
  const height=(n:number,i:number)=>totals[i]?n*140/totals[i]:0;
  const base=totals.map(()=>140);
  return <section className="card my-4 p-4 min-w-0 space-y-4" aria-label="Year in sessions">
    <div className="flex items-baseline gap-3 flex-wrap"><h2 className="text-lg font-semibold">Year in sessions</h2>
      <span className="text-sm text-fg-muted">{totals.reduce((a,b)=>a+b,0).toLocaleString()} starts · 365 days · UTC</span>
      <a className="ml-auto text-accent-soft text-sm" href={href+"&day="+selected.date}>{selected.date} · {selected.count} starts →</a>
    </div>
    <div ref={calendar} className="overflow-x-auto pb-1">
      <div className="grid gap-[3px] min-w-[max(700px,45rem)]" style={{gridTemplateColumns:"repeat("+weeks+",1fr)",gridTemplateRows:"1.35rem repeat(7,14px)"}}>
        {h.days.map((d,i)=>{
          const col=1+Math.floor((offset+i)/7);
          return d.date.endsWith("-01") && col<=weeks-1?<span key={d.date} className="text-xs text-fg-muted" style={{gridColumn:col+" / span 2",gridRow:1}}>{new Date(d.date).toLocaleString("en-US",{month:"short",timeZone:"UTC"})}</span>:null;
        })}
        {h.days.map((d,i)=><a key={d.date} href={href+"&day="+d.date} title={d.date+" · "+d.count+" starts"} aria-label={d.date+" · "+d.count+" starts"} onMouseEnter={()=>chooseDay(i)} onFocus={()=>chooseDay(i)}
          onKeyDown={e=>{
            const step=({ArrowLeft:-7,ArrowRight:7,ArrowDown:1,ArrowUp:-1} as Record<string,number>)[e.key];
            if(step){e.preventDefault();e.currentTarget.parentElement?.querySelectorAll("a")[i+step]?.focus();}
          }} tabIndex={i===(date??h.days.length-1)?0:-1}
          className={"rounded-[3px] motion-safe:transition-transform motion-safe:hover:scale-125 focus-visible:ring-2 focus-visible:ring-fg "+(selected===d?"ring-1 ring-fg":"")}
          style={{gridColumn:1+Math.floor((offset+i)/7),gridRow:2+(offset+i)%7,background:d.count?"color-mix(in srgb,#19b99b "+(18+82*Math.sqrt(d.count/max))+"%,var(--color-bg-elev))":"var(--color-bg-elev)"}}/>)}
      </div>
    </div>
    <div className="flex flex-wrap gap-x-4 items-center justify-between text-sm text-fg-muted">
      <span>Monday first · Select a day to read its sessions.</span>
      <span className="sr-only">Use arrow keys to explore and Enter to open a day.</span>
      <a className="min-h-10 inline-flex items-center text-accent-soft" href={href+"&day="+h.days[peak].date}>Busiest day · {h.days[peak].date} · {max} starts →</a>
    </div>
    <div className="grid lg:grid-cols-[3fr_2fr] gap-6 border-t border-bd-subtle pt-4">
      <div className="min-w-0">
        <div className="flex gap-4 items-center flex-wrap"><h3 className="font-medium mr-auto">Share of starts</h3>
          {["Harness","Model"].map((label,i)=><button key={label} aria-pressed={models===!!i} onClick={()=>{setModels(!!i);focusSeries(undefined);}} className="text-sm min-h-10 aria-pressed:text-accent-soft aria-pressed:underline underline-offset-4">{label}</button>)}
        </div>
        <div className="relative mt-2">
          <svg className="w-full h-36" viewBox="0 0 600 140" preserveAspectRatio="none" aria-hidden="true">
            {groups.map((r,j)=>{
              const prev=base.slice();
              const points=(values:number[])=>values.flatMap((v,i)=>{
                const before=totals[i-1]&&totals[i]?0.5:0;
                const after=totals[i+1]&&totals[i]?0.5:1;
                return [before,after].map(x=>[(i+x)*600/values.length,v].join(","));
              });
              r.counts.forEach((c,i)=>base[i]-=height(c,i));
              return <polygon key={j} points={[...points(prev),...points(base).reverse()].join(" ")} className="motion-safe:transition-opacity motion-safe:duration-150" opacity={highlight && highlight!==r.name?0.18:1} fill={color(r.name)} stroke="var(--color-bg)" strokeWidth=".8"/>;
            })}
          </svg>
          <div className="absolute inset-0 flex">{h.months.map((m,i)=><button key={m} className="flex-1 min-w-0 focus-visible:ring-2 focus-visible:ring-fg" aria-label={m+" · "+totals[i]+" starts"} aria-pressed={i===index} onMouseEnter={()=>setMonth(i)} onFocus={()=>setMonth(i)} onClick={()=>setMonth(i)}><span className={"block h-full w-px mx-auto "+(i===index?"bg-fg":"")}/></button>)}</div>
        </div>
        <div className="flex justify-between text-xs text-fg-muted mt-1"><span>{h.months[0]}</span><strong>{h.months[index]} · {totals[index]} starts</strong><span>{h.months.at(-1)}</span></div>
        <div className="mt-3 text-sm divide-y divide-bd-subtle" aria-label="Highlight a series">
          {groups.map((r,i)=><button key={i} className="grid grid-cols-[1fr_3rem_4rem] items-center text-left py-2 w-full gap-2 tabular-nums hover:bg-bg-elev aria-pressed:bg-bg-elev"
            aria-pressed={highlight===r.name} onClick={()=>focusSeries(highlight===r.name?undefined:r.name)}>
            <span className="[overflow-wrap:anywhere]"><i style={{background:color(r.name)}} className="inline-block size-2.5 rounded-sm mr-2"/>{r.name}</span>
            <span className="text-right">{r.counts[index]}</span>
            <span className="text-right text-fg-muted">{totals[index]?(100*r.counts[index]/totals[index]).toFixed(1)+"%":"—"}</span>
          </button>)}
        </div>
        <p className="text-xs leading-5 text-fg-muted mt-2">Select a row to highlight its history. First and last months may be partial.{models?" Models use the session label.":""}</p>
      </div>
      <div className="project-activity min-w-0"><h3 className="font-medium my-2">Most active projects</h3>
        <div className="project-mosaic h-72 flex"><Tiles rows={h.projects} href={href} format={format}/></div>
        <div className="project-ranks">
          {h.projects.map(p=>{
            const label=format(p.name);
            return <a key={p.id} href={href+"&project="+p.id} title={label}>
              <span>{label.split(/[\/]/).filter(Boolean).at(-1)||label}</span>
              <strong>{p.count.toLocaleString("en-US")}</strong>
              <i aria-hidden="true" style={{width:100*p.count/Math.max(1,h.projects[0].count)+"%"}}/>
            </a>;
          })}
        </div>
        <details className="text-sm mt-2"><summary>All project names · open full history</summary>{h.projects.map(p=><a className="block py-1 text-accent-soft break-all" key={p.id} href={href+"&project="+p.id}>{format(p.name)} · {p.count}</a>)}</details>
      </div>
    </div>
  </section>;
}
