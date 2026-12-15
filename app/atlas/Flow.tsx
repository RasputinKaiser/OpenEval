"use client";
import {useId,useState} from "react";
import {identityColor} from "@/lib/identity-color";
import type {AtlasReport,AtlasParams} from "@/lib/atlas/query";
import styles from "./atlas.module.css";

type Data=NonNullable<AtlasReport["tree"]>;
type Node={key:string;title:string;n:number;y:number;cursor:number};
const num=(n:number)=>n.toLocaleString("en-US");
function nodes(data:[string,string,number][],height:number,scale:number){
  const gap=(height-24-data.reduce((sum,[,,n])=>sum+n*scale,0))/data.length;
  let cursor=46;
  return data.map(([key,title,n])=>{
    const y=cursor+gap/2;
    cursor+=gap+n*scale;
    return {key,title,n,y:y+n*scale/2,cursor:y};
  });
}
function join(a:Node,b:Node,x:number,z:number,n:number,scale:number){
  const y=a.cursor,v=b.cursor,h=n*scale,m=(x+z)/2;
  a.cursor+=h;b.cursor+=h;
  return `M${x},${y} C${m},${y} ${m},${v} ${z},${v} v${h} C${m},${v+h} ${m},${y+h} ${x},${y+h}Z`;
}
export default function Flow({d,p,change}:{d:Data;p:AtlasParams;change:(p:AtlasParams)=>void}){
  const uid=useId().replace(/:/g,"");
  const [hover,set]=useState<Node>();
  const total=d.origins.reduce((s,o)=>s+o.n,0);
  const totals=new Map<string,number>();
  const lanes=d.lanes.map(l=>{
    let n=0;
    for(const [m,v] of l.months){totals.set(m,(totals.get(m)??0)+v);n+=v;}
    return {...l,n};
  }).sort((a,b)=>b.n-a.n);
  const height=170+Math.max(6,lanes.length,totals.size,d.origins.length)*31;
  const scale=132/Math.max(1,total);
  const sources=nodes(lanes.map(l=>[l.source,l.source,l.n]),height,scale);
  const months=nodes([...totals].sort(([a],[b])=>a.localeCompare(b)).map(([k,n])=>[k,new Date(k+"-01T00:00Z").toLocaleDateString("en-US",{month:"short",year:"2-digit",timeZone:"UTC"}),n]),height,scale);
  const left=nodes(d.origins.map(o=>[o.key,o.name,o.n]),height,scale);
  const focus=[...sources,...months,...left].find(n=>n.key===hover?.key);
  const relevant=new Set<string>();
  for(const [i,l] of lanes.entries())if(sources[i]===focus||months.some(m=>m===focus&&l.months.some(([k])=>k===m.key))||d.origins.some(o=>o.key===focus?.key&&o.by.some(([s])=>s===l.source)))relevant.add(l.source);
  const edge=(a:Node,b:Node,n:number,i:number,x:number,z:number)=>{
    const color=identityColor(lanes[i].source),path=join(a,b,x,z,n,scale);
    const lit=!focus||focus===a||focus===b;
    return <path key={a.key+"-"+b.key} d={path} stroke={color} strokeWidth=".5" fill={`url(#${uid}r${i})`} opacity={lit?focus?.96:.72:.08}>
      <title>{a.title} → {b.title} · {num(n)}</title>
    </path>;
  };
  const inbound=left.flatMap((a,i)=>sources.map((b,j)=>{
    const n=d.origins[i].by.find(([k])=>k===b.key)?.[1];
    return n?edge(a,b,n,j,176,345):null;
  }));
  sources.forEach(s=>s.cursor=s.y-s.n*scale/2);
  const outbound=sources.flatMap((a,i)=>months.map(b=>{
    const n=lanes[i].months.find(([k])=>k===b.key)?.[1];
    return n?edge(a,b,n,i,473,661):null;
  }));
  function label(n:Node,col:number){
    const x=[176,409,661][col],color=col===1?identityColor(n.key):"var(--color-fg)";
    const picked=col===0?p.group===n.key:col===1?p.branch===n.key:p.month===n.key;
    const choose=()=>change(col===0?{group:n.key==="other"?"":n.key,month:"",branch:""}:col===1?{branch:picked?"":n.key}:{month:picked?"":n.key});
    const clickable=col!==0||n.key!=="other";
    const name=col===1?n.title.slice(0,14):n.title.length>19?n.title.slice(0,17)+"…":n.title;
    return <g key={n.key} className={styles.port} tabIndex={0} role={clickable?"button":"img"} aria-label={n.title+" · "+n.n+" passages"}
      aria-pressed={clickable?picked:undefined} transform={`translate(${x} ${n.y})`}
      opacity={focus&&col===1&&!relevant.has(n.key)?.42:1}
      onMouseEnter={()=>set(n)} onMouseLeave={()=>set(undefined)} onFocus={()=>set(n)} onBlur={()=>set(undefined)}
      onClick={()=>clickable&&choose()} onKeyDown={e=>{if(clickable&&["Enter"," "].includes(e.key)){e.preventDefault();choose();}}}>
      <title>{n.title} · {num(n.n)}</title>
      <rect x={col===0?-176:col===1?-64:0} y={-14} width={col===0?176:128} height={28} fill="transparent"/>
      {col===1?<rect x={-64} y={-14} width={128} height={28} rx={6} stroke={color} fill="var(--color-bg-elev)"/>:
        <rect x={-2} y={-Math.max(4,n.n*scale/2)} width={4} height={Math.max(8,n.n*scale)} rx={2} fill="var(--color-fg-muted)"/>}
      <text x={col===0?-168:col===1?-56:12} y={4} fill={color} fontWeight={550}>{name}</text>
      <text x={col===0?-10:col===1?56:108} y={4} textAnchor="end" fill="var(--color-fg-muted)" fontSize="11">{num(n.n)}</text>
    </g>;
  }
  return <div className={styles.flow}>
    <div className={styles.flowHead}><strong>{focus?.title??"Activity flow"}</strong><span>{num(focus?.n??total)} indexed passages</span></div>
    <div className={styles.canvas}>
      <svg viewBox={`0 0 782 ${height+44}`} aria-label="Recorded passages by project, harness and month" fontSize="12">
        <defs>{lanes.map((l,i)=><linearGradient key={l.source} id={uid+"r"+i}><stop stopColor={identityColor(l.source)} stopOpacity=".44"/><stop offset=".52" stopColor={identityColor(l.source)}/><stop offset="1" stopColor={identityColor(l.source)} stopOpacity=".62"/></linearGradient>)}</defs>
        <g fill="var(--color-fg-muted)" fontSize="10" fontFamily="monospace" letterSpacing="1.7">
          <text x={8} y={25}>PROJECTS</text><text x={409} y={25} textAnchor="middle">HARNESSES</text><text x={673} y={25}>MONTHS · UTC</text>
        </g>
        <g className={styles.bands}>{inbound}{outbound}</g>
        {left.map(n=>label(n,0))}{sources.map(n=>label(n,1))}{months.map(n=>label(n,2))}
      </svg>
    </div>
    <small>Ribbon width shows passage count. Select a label to filter. Each side aggregates independently by harness.</small>
  </div>;
}
