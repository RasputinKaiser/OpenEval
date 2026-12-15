"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import type {LiveTranscriptTurn as Turn} from "@/lib/live/types";
import {BookOpen,ChevronLeft,ChevronRight,X,GitFork} from "lucide-react";
import {identityColor} from "@/lib/identity-color";
import MessageBody from "./MessageBody";
import styles from "./reading-room.module.css";

export function PassagePages({source,session,revision,turn,initial=0,offset}:{source:string;session:string;revision:string;turn:number;initial?:number;offset?:number}){
  const [page,move]=useState(initial),[result,set]=useState<{text:string;pages:number}>();
  useEffect(()=>{
    const ctrl=new AbortController();
    set(undefined);
    fetch("/api/atlas/passage",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({source,session,revision,turn,page}),signal:ctrl.signal})
      .then(r=>r.ok?r.json():Promise.reject()).then(x=>{if(!ctrl.signal.aborted)set(x);})
      .catch(()=>{if(!ctrl.signal.aborted)set({text:"The indexed message is unavailable for this revision.",pages:0});});
    return ()=>ctrl.abort();
  },[source,session,revision,turn,page]);
  const marker=useRef<HTMLElement>(null);
  useEffect(()=>{if(result&&marker.current)marker.current.scrollIntoView({block:"center"});},[result]);
  const at=offset==null?-1:offset-page*12000;
  return <div className={styles.pages}>
    <div>{page>0&&<button onClick={()=>move(n=>n-1)}>Previous page</button>}
    {result&&result.pages>1&&<small>{page+1} / {result.pages}</small>}
    {result&&result.pages>page+1&&<button onClick={()=>move(n=>n+1)}>Next page</button>}</div>
    <p>{result&&at>=0&&at<result.text.length?<>{result.text.slice(0,at)}<mark ref={marker} title="Indexed match position">{result.text.slice(at,at+Math.max(1,result.text.slice(at).match(/^\S{1,80}/)?.[0].length??1))}</mark>{result.text.slice(at+Math.max(1,result.text.slice(at).match(/^\S{1,80}/)?.[0].length??1))}</>:result?.text??"Reading message…"}</p>
  </div>;
}
function chapters(turns:Turn[]){
  const list:{start:number;end:number;title:string;kind:string;model:string;fork:boolean}[]=[];
  const children=new Map<string,number>();
  let last="";
  for(const [i,t] of turns.entries()){
    const model=t.recordedModel||"";
    const transition=!!model&&model!==last;
    if(model)last=model;
    const parent=t.parentKey;
    const fork=!!parent&&children.has(parent);
    if(parent)children.set(parent,i);
    const prev=list.at(-1);
    if(!prev||t.role==="user"||transition||fork||i-prev.start>=70){
      const title=t.role==="user"?t.preview.slice(0,86):fork?"Alternative branch":transition?model:"Continued";
      list.push({start:i,end:i+1,title,kind:t.role??"meta",model:transition?model:"",fork});
    }else prev.end=i+1;
  }
  return list;
}
export default function ReadingRoom({turns,target,current,source,session,show,navigate,revision,offset=0}:{turns:Turn[];target?:number;current:number;source:string;session:string;show:(v:unknown)=>string;navigate:(i:number)=>void;revision?:string;offset?:number}){
  const [opened,activate]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null),paper=useRef<HTMLDivElement>(null);
  const sections=useMemo(()=>chapters(turns),[turns]);
  const [pos,move]=useState(0),[focus,toggle]=useState(false),[query,type]=useState(""),[full,expand]=useState<number>();
  const active=sections[pos]??sections[0];
  const results=useMemo(()=>sections.map((s,i)=>({s,i})).filter(({s})=>!query||turns.slice(s.start,s.end).some(t=>show(t.preview).toLowerCase().includes(query.toLowerCase()))),[query,sections,show,turns]);
  function go(i:number){move(i);expand(undefined);paper.current?.scrollTo(0,0);}
  const [match,setMatch]=useState<number>();
  function enter(){
    const depth=/^#depth=(\d{1,8})$/.exec(location.hash);
    const at=target??current;
    go(Math.max(0,sections.findIndex(s=>at>=s.start&&at<s.end)));
    if(depth&&target!=null&&revision){setMatch(Number(depth[1]));expand(target);}
    activate(true);dialog.current?.showModal();
    requestAnimationFrame(()=>paper.current?.querySelector('[data-turn="'+at+'"]')?.scrollIntoView({block:"start"}));
  }
  if(!active)return null;
  const blocks:{i:number;end:number;tool:boolean}[]=[];
  for(let i=active.start;i<active.end;i++){
    const t=turns[i],tool=!!t.tool||t.role==="tool"||t.role==="meta"||!!t.reasoning;
    if(tool&&blocks.at(-1)?.tool)blocks.at(-1)!.end=i+1;else blocks.push({i,end:i+1,tool});
  }
  return <div className={styles.launch}>
    <button onClick={enter}><BookOpen size={16}/> Reading room</button>
    <div className={styles.strip}>{sections.slice(0,100).map((s,i)=><button key={s.start} title={show(s.title)} aria-label={"Chapter "+(i+1)} style={{height:10+Math.min(21,s.end-s.start),background:s.fork?"var(--color-warn)":identityColor(s.model||source)}} onClick={()=>{go(i);activate(true);dialog.current?.showModal();}}/>)}</div>
    <small>{sections.length} loaded chapters</small>
    <dialog onClose={()=>activate(false)} aria-label="Reading room" className={styles.room} ref={dialog} onKeyDown={e=>{if(e.target instanceof HTMLInputElement)return;if(e.key==="ArrowLeft"&&pos>0)go(pos-1);if(e.key==="ArrowRight"&&pos+1<sections.length)go(pos+1);}}>
      <header><strong>{source}</strong><span>{pos+1} / {sections.length}</span>
        <button aria-label="Previous chapter" disabled={!pos} onClick={()=>go(pos-1)}><ChevronLeft/></button>
        <button aria-label="Next chapter" disabled={pos>=sections.length-1} onClick={()=>go(pos+1)}><ChevronRight/></button>
        <button aria-pressed={focus} onClick={()=>toggle(!focus)}>{focus?"Chapters":"Focus"}</button>
        <button aria-label="Exit reading room" onClick={()=>dialog.current?.close()}><X/></button>
      </header>
      <div className={styles.spread}>
        {opened&&!focus&&<aside><input aria-label="Search loaded previews" placeholder="Find in loaded previews" value={query} onChange={e=>type(e.target.value)}/>
          {results.map(({s,i})=><button key={s.start} aria-current={s===active} onClick={()=>go(i)}>
            <small>{String(i+1).padStart(2,"0")} {s.fork&&<GitFork size={14}/>} {s.model&&show(s.model)}</small>{show(s.title)}</button>)}
        </aside>}
        <div ref={paper} className={styles.paper}>
          <div className={styles.chapter}><small>CHAPTER {pos+1} · LOADED TURNS {active.start+1}–{active.end}</small>
          {active.fork&&<p>Another recorded child of a shared parent</p>}
          {active.model&&<strong style={{color:identityColor(active.model)}}>{show(active.model)}</strong>}
          {opened&&blocks.map(({i,end,tool})=>{
            const t=turns[i];
            const back=<button onClick={()=>{dialog.current?.close();navigate(i);}}>Turn {i+1} ↗</button>;
            if(tool)return <details key={i}><summary>{end-i} supporting events · {turns.slice(i,end).filter(t=>t.severity==="error").length} errors</summary>
              {turns.slice(i,end).map((e,j)=><pre key={j}>{show(e.label)} · {show(e.preview)}</pre>)}{back}</details>;
            return <article data-turn={i} key={i}><div><b>{t.role==="user"?"You":"Assistant"}</b>{back}</div>
              {full===i&&revision?<PassagePages key={i} source={source} session={session} revision={revision} turn={offset+i+1} offset={target===i?match:undefined} initial={target===i?Math.floor((match??0)/12000):0}/>:<section><MessageBody text={show(t.preview)}/></section>}
              {revision&&(t.preview.endsWith("...")||target===i&&match!=null)&&<button onClick={()=>expand(full===i?undefined:i)}>{full===i?"Use preview":"Read indexed message"}</button>}
            </article>;
          })}
          </div>
        </div>
      </div>
    </dialog>
  </div>;
}
