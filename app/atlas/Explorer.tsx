"use client";
import {useState} from "react";
import type {AtlasParams,AtlasReport} from "@/lib/atlas/query";
import {identityColor} from "@/lib/identity-color";
import styles from "./atlas.module.css";

type Data=NonNullable<AtlasReport["tree"]>;
export function Timeline({d,p,change}:{d:Data;p:AtlasParams;change:(x:AtlasParams)=>void}){
  const index=d.periods.findIndex(x=>x.month===p.month);
  const period=d.periods[index];
  if(!d.periods.length)return null;
  return <div className={styles.time}>
    <div className={styles.row}>
      <strong>{period?.month??"Entire selection"}</strong>
      <input aria-label="Scrub observed months" type="range" min={-1} max={d.periods.length-1} value={index} onChange={e=>change({month:d.periods[Number(e.target.value)]?.month??""})}/>
      <button onClick={()=>change({month:""})}>All dates</button>
    </div>
    {period?<><p>{period.users} prompts · {period.issues} problem cues · session model labels by passage</p><div className={styles.row}>{period.models.map(([m,n])=><span key={m}><i className={styles.dot} style={{display:"inline-block",background:identityColor(m)}}/> {m} · {n}</span>)}</div></>:<small>Scrub {d.periods.length} observed months to compare prompts, issue cues and model labels.</small>}
  </div>;
}
export function Constellation({d,trace}:{d:Data;trace:(word:string)=>void}){
  const [active,set]=useState(0),[zoom,scale]=useState(1);
  const stars=d.stars.slice(0,zoom===1?12:zoom===2?24:36);
  const selected=stars[active]??stars[0];
  if(!selected)return <p>No recurring terms in this selection. Broaden your filters.</p>;
  const height=zoom===1?392:zoom===2?624:856;
  const points=stars.map((star,i)=>{
    const a=i*2.39996,r=Math.sqrt((i+1)/stars.length);
    const x=350+Math.cos(a)*r*290,y=height/2+Math.sin(a)*r*(height/2-48);
    return {star,x,y};
  });
  // Relax labels into distinct horizontal intervals, keeping every hit target in view.
  for(let pass=0;pass<80;pass++)for(const [i,a] of points.entries()){
    for(const b of points.slice(i+1)){
      if(Math.abs(a.x-b.x)>166||Math.abs(a.y-b.y)>62)continue;
      const dy=(62-Math.abs(a.y-b.y))*.52*(a.y>=b.y?1:-1);
      a.y+=dy;b.y-=dy;
      if(Math.abs(a.y-b.y)<58){a.x+=a.x>=b.x?3:-3;b.x+=a.x>=b.x?-3:3;}
    }
    a.x=Math.max(86,Math.min(614,a.x));a.y=Math.max(24,Math.min(height-36,a.y));
  }
  return <div className={styles.flow}>
    <div className={styles.flowHead}><strong>Constellation</strong><span>{stars.length} recurring terms</span></div>
    <div className={styles.row}>{[1,2,3].map(n=><button key={n} aria-pressed={zoom===n} onClick={()=>{scale(n);set(0);}}>{["Overview","Expand","Detail"][n-1]}</button>)}</div>
    <div className={styles.canvas}>
      <svg viewBox={`0 0 700 ${height}`} aria-label="Recurring terms connected by shared evidence">
        {points.flatMap((a,i)=>points.slice(i+1).map(b=>{
          const related=a.star.peers.some(x=>x.word===b.star.word);
          if(!related)return null;
          return <line key={a.star.word+b.star.word} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={identityColor(a.star.harnesses[0])} strokeWidth={a.star===selected||b.star===selected?2:1} opacity={a.star===selected||b.star===selected?.88:.45}/>;
        }))}
        {points.map(({star,x,y},i)=><g key={star.word} role="button" aria-label={star.word+" · "+star.n+" chats"} aria-pressed={selected===star} tabIndex={0} onClick={()=>set(i)} onKeyDown={e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();set(i);}}} transform={`translate(${x},${y})`} className={styles.port}>
          <circle r={5+Math.sqrt(star.n)*2} fill={identityColor(star.harnesses[0])}/>
          <circle r={18} fill="none" stroke="var(--color-accent-soft)" opacity={star===selected?1:0}/>
          <text y={29} textAnchor="middle" fill="var(--color-fg)" stroke="var(--color-bg)" strokeWidth={4} paintOrder="stroke" fontSize={13}>{star.word.length>21?star.word.slice(0,19)+"…":star.word}</text>
        </g>)}
      </svg>
    </div>
    <div className={styles.time}><strong>{selected.word}</strong> · {selected.n} chats · {selected.projects} groups
      <p>{selected.harnesses.join(" · ")}</p>
      <div className={styles.row}>{selected.samples.map(t=><a key={t.href} href={t.href} target="_blank" rel="noreferrer">{new Date(t.at).toISOString().slice(0,10)} ↗</a>)}<button onClick={()=>trace(selected.word)}>Trace this term</button></div>
      <div className={styles.row}>{selected.peers.slice(0,8).map(x=><a key={x.word} href={x.href} target="_blank" rel="noreferrer">Shared with {x.word} ↗</a>)}</div>
      <p>Size reflects chats. Color identifies the earliest sampled harness. Lines connect terms with a shared prompt.</p>
    </div>
  </div>;
}
