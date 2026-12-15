import type {LucideIcon} from "lucide-react";
import type {ReactNode} from "react";

type Motif="Collection"|"Session telemetry"|"Search history";
const captions={"Collection":"Personal archive","Session telemetry":"Usage & performance","Search history":"Transcript index"};
const colors=["#9381ff","#528ff6","#87bd99","#e08a68"];
function Illustration({kind}:{kind:Motif}){
  return <svg viewBox="0 0 520 130" aria-hidden="true" fill="none" preserveAspectRatio="xMidYMid slice">
    {kind==="Collection"?Array.from({length:26},(_,i)=>{
      const x=20+i*17,y=62+Math.sin(i*.27)*18;
      return <g key={i} transform={`translate(${x} ${y}) skewY(-18)`} stroke={colors[Math.floor(i/7)]}>
        <path d="M0 -46L54 -25V48L0 27Z" fill="var(--color-bg)" strokeWidth="1.2"/>
        {[0,1,2,3,4].map(k=><path key={k} d={`M5 ${-36+k*5}l${k===4?18:36} ${k===4?7:14}`} opacity=".5"/>)}
        <circle cx="7" cy="20" r="2.1"/>
      </g>;
    }):kind==="Session telemetry"?colors.map((color,k)=><g key={color} stroke={color}>
      {Array.from({length:8},(_,j)=><path key={j} opacity={j===1?.95:.32} d={`M0 ${108-k*16} C140 96 99 ${-25+j*9} 208 ${44+k*16} S363 ${133-j*15} 407 ${34+k*13} S475 ${85-j*7} 520 55`}/>)}
      <circle cx={208} cy={44+k*16} r={4} fill="var(--color-bg)" strokeWidth={2}/>
    </g>):Array.from({length:26},(_,i)=><ellipse key={i} cx={200+i*5} cy={65} rx={48+i*4} ry={24+i} transform={`rotate(${i*4-44} ${200+i*5} 65)`} stroke={colors[Math.floor(i/7)]}/>)}
  </svg>;
}
export function HistoryHeading({kind,icon:Icon,subtitle,actions}:{kind:Motif;icon:LucideIcon;subtitle?:ReactNode;actions?:ReactNode}){
  return <div className="history-heading">
    <div className="history-plate">
      <Illustration kind={kind}/>
      <span><Icon size={15}/>{captions[kind]}</span>
      <h1>{kind}</h1>
      {subtitle&&<p>{subtitle}</p>}
    </div>
    {actions&&<div className="page-header-actions">{actions}</div>}
  </div>;
}
