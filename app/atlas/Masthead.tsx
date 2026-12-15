import {useId} from "react";
import {Compass,SlidersHorizontal} from "lucide-react";
import type {AtlasReport} from "@/lib/atlas/query";
import styles from "./atlas.module.css";

export default function Masthead({r,status,filters,toggle,open}:{r?:AtlasReport;status:string;filters:number;toggle:()=>void;open:boolean}){
  const id=useId();
  return <header className={styles.mast}>
    <svg viewBox="0 0 740 150" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <pattern id={id} width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".75" fill="currentColor" opacity=".32"/></pattern>
      </defs>
      <path d="M0 0H740V150H0Z" fill={'url(#'+id+')'}/>
      {["#a18aff","#508df5","#da7857","#8eb889"].map((color,k)=>
        <g key={color} stroke={color} fill="none">
          {Array.from({length:12},(_,j)=><path key={j} opacity={j===4?.95:.27} strokeWidth={j===4?1.6:.7}
            d={`M0 ${120-j*3} C180 ${120-k*46} 185 ${15+j*5} 317 ${38+k*26+j*1.3} S475 ${125-j*8} 552 ${61-k*11+j*1.9} S691 ${-50+k*85} 760 ${80-j*5}`}/>)}
          <circle cx="317" cy={43.2+k*26} r="4" fill="var(--color-bg)" strokeWidth="2"/>
        </g>)}
    </svg>
    <div><span className={styles.eyebrow}><Compass size={15}/> OpenEval / Personal history</span>
      <h1>Activity atlas</h1>
      <small>{r?.sessions.toLocaleString()??"…"} sessions · {r?.indexed.toLocaleString()??"…"} excerpts</small>
    </div>
    <button aria-expanded={open} onClick={toggle} title={status}><SlidersHorizontal size={15}/> Filters {filters||""}</button>
  </header>;
}
