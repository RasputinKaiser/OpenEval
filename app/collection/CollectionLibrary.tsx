"use client";
import {identityColor} from "@/lib/identity-color";
import Journey from "./Journey";
import Link from "next/link";
import {useSearchParams} from "next/navigation";
import {useEffect,useState,useRef} from "react";
import type {TelemetryReport} from "@/lib/collection/session-telemetry";
import type {LiveTranscriptTurn} from "@/lib/live/types";
import {redactDisplay} from "@/lib/redaction";
import {fmtNum} from "@/lib/format";

const control="min-h-11 min-w-0 max-w-full rounded-md border border-bd bg-bg px-3 text-sm focus-visible:ring-2 focus-visible:ring-accent";
type Row=TelemetryReport["rows"][number];
const ref=(r:Row)=>new URLSearchParams({sourceId:r.sourceId,sessionId:r.sessionId}).toString();

function Preview({row}:{row:Row}){
  const [turns,setTurns]=useState<LiveTranscriptTurn[]>();
  const [failed,setFailed]=useState(false);
  const query=ref(row);
  useEffect(()=>{
    if(row.archived) return;
    const controller=new AbortController();
    fetch("/api/collection/transcript?"+query,{signal:controller.signal}).then(async res=>{
      if(!res.ok) throw Error();
      const body=await res.json();
      if(!controller.signal.aborted) setTurns(body.turns.filter((t:LiveTranscriptTurn)=>!t.tool && !t.reasoning && (t.role==="user" || t.role==="assistant") && t.preview).slice(0,8));
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
    return ()=>controller.abort();
  },[query,row.archived]);
  return <aside className="min-w-0 lg:sticky lg:top-6 rounded-lg border border-bd p-5 [overflow-wrap:anywhere]">
    <p className="text-sm text-fg-muted">{row.source} · {row.model}</p>
    <h2 className="text-lg font-semibold my-2">{row.title}</h2>
    <div className="flex flex-wrap gap-3 text-accent-soft text-sm mb-4">
      <a href={"/collection?view=library&history=project&"+new URLSearchParams({focusSource:row.sourceId,focusSession:row.sessionId,...(row.sourceId==="ncode"?{legacy:"1"}:{})})}>Conversation tree</a>
      <Link prefetch={false} href={"/collection/session?"+query}>{row.archived?"Open summary":"Read transcript"} →</Link>
      {!row.archived && <><Link prefetch={false} href={"/collection/replay?"+query}>Replay</Link>
      <Link prefetch={false} href={"/collection/session?"+query+"&inspect=errors"}>Tool errors</Link></>}
    </div>
    {!!row.related?.length && <details className="mb-4 text-sm">
      <summary>Related sessions ({row.related.length})</summary>
      <p className="text-fg-muted my-2">Up to five children, forks or archives. Other harnesses are matched by project within seven days. Proximity alone cannot establish a continuation.</p>
      {row.related.map(x=><Link prefetch={false} className="block py-1 text-accent-soft" key={x.kind+x.sessionId} href={"/collection/session?"+new URLSearchParams({sourceId:x.sourceId,sessionId:x.sessionId})}>{x.kind} · {x.sourceId} · {x.at?new Date(x.at).toLocaleString():"Undated"}</Link>)}
    </details>}
    <div className="max-h-[52vh] overflow-auto pr-3 space-y-5 leading-7 max-w-prose" role="region" aria-label="Conversation preview" tabIndex={0}>
      {row.archived?"Only the archived summary remains.":failed?"Preview unavailable. Open the transcript for details.":!turns?"Loading preview…":!turns.length?"No conversation text in the opening window.":turns.map((t,i)=>
        <div key={i}><strong className={t.role==="user"?"text-accent-soft":"text-fg-muted"}>{t.role==="user"?"You":"Assistant"}</strong>
        <p className="whitespace-pre-wrap">{redactDisplay(t.preview,{secrets:true}).slice(0,1400)}{t.preview.length>1400?"…":""}</p></div>)}
    </div>
  </aside>;
}

export default function CollectionLibrary({legacy}:{legacy:boolean}){
  const params=useSearchParams();
  const generation=useRef<number>();
  const [pinned,pin]=useState<Row>();
  const change=(values:Record<string,string>)=>{
    const p=new URLSearchParams(window.location.search);
    if(!values.pick)generation.current=values.page?data?.generatedAtMs:undefined;
    if(!values.pick){p.delete("pick");p.delete("harness");if(!values.page)p.delete("page");}
    for(const [k,v] of Object.entries(values)) if(v)p.set(k,v);else p.delete(k);
    window.history.replaceState(null,"","?"+p);
  };
  const api=new URLSearchParams({days:"all",basis:params.has("day")||params.has("history")?"start":"active",legacy:legacy?"1":"0"});
  for(const k of ["labelModel","history","focusSource","focusSession","day","source","project","model","order","scope","page","find"]){
    const v=params.get(k);
    if(v && !(k==="source" && !legacy && v==="ncode")) api.set(k==="find"?"q":k,v);
  }
  const month=params.get("month");
  if(month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)){
    const end=new Date(month+"-01T00:00Z");
    end.setUTCMonth(end.getUTCMonth()+1,0);
    api.set("days","custom");api.set("from",month+"-01");api.set("to",end.toISOString().slice(0,10));api.set("basis","start");
  }
  const from=params.get("from"),to=params.get("to");
  if(!month&&from&&to&&from<=to&&[from,to].every(v=>/^\d{4}-\d{2}-\d{2}$/.test(v))){
    api.set("days","custom");api.set("from",from);api.set("to",to);api.set("basis","start")
  }
  const key=api.toString();
  const [response,setResponse]=useState<{key:string;data?:TelemetryReport}>();
  const force=useRef(false);
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{
    const c=new AbortController();
    const timer=setTimeout(()=>{
      const rescan=force.current;
      force.current=false;
      fetch("/api/telemetry?"+key+(generation.current?"&generation="+generation.current:"")+(rescan?"&refresh=1":""),{signal:c.signal}).then(async res=>{
        if(!res.ok) throw Error();
        const data=await res.json();
        if(!c.signal.aborted)setResponse({key,data});
      }).catch(()=>{if(!c.signal.aborted)setResponse({key});});
    },key.includes("&q=")?220:0);
    return ()=>{clearTimeout(timer);c.abort();};
  },[key,refresh]);
  const data=response?.key===key?response.data:undefined;
  const row=data?.rows.find(r=>r.sourceId===params.get("harness") && r.sessionId===params.get("pick"))??data?.rows[0];
  const changed=new URLSearchParams(params.toString());
  if(legacy){changed.delete("legacy");if(changed.get("source")==="ncode")changed.delete("source");}
  else changed.set("legacy","1");
  for(const key of ["snapshot","generation","offset","page","cursor"])changed.delete(key);
  const reset="/collection?view=library"+(legacy?"&legacy=1":"");
  return <main className="max-w-7xl mx-auto p-4 md:p-7 space-y-5">
    <header className="flex flex-wrap gap-4 items-center">
      <h1 className="text-2xl font-semibold mr-auto">Session library</h1>
      <Link className="text-accent-soft" href={legacy?"/collection?legacy=1":"/collection"}>Collection charts</Link>
      <button className="text-accent-soft" onClick={()=>change({history:api.has("history")?"":"project",focusSource:"",focusSession:""})}>{api.has("history")?"Close timeline":"Explore timeline"}</button>
      <Link href={legacy?"/search?legacy=1":"/search"}>Search transcripts</Link>
      <Link href={"/collection?"+changed}>{legacy?"Hide legacy":"Include legacy"}</Link>
      <button className={control} onClick={()=>{generation.current=undefined;change({});force.current=true;setResponse(undefined);setRefresh(n=>n+1);}}>Refresh</button>
    </header>
    <div className="flex gap-2 flex-wrap">
      <input className={control+" flex-auto w-64"} type="search" aria-label="Search session summaries" maxLength={200} placeholder="Find a session, model or project" key={reset} defaultValue={params.get("find")??""} onChange={e=>change({find:e.target.value})}/>
      {(["source","project","model"] as const).map(k=>{
        const groups=data?.[k==="source"?"sources":k==="project"?"projects":"models"]??[];
        const v=api.get(k)??"";
        return <select className={control+" max-w-[14rem]"} aria-label={k} key={k} value={v} onChange={e=>change({[k]:e.target.value})}>
          <option value="">All {k}s</option>
          {v && !groups.some(g=>g.id===v) && <option value={v}>Selected {k}</option>}
          {groups.map(g=><option value={g.id} key={g.id}>{g.label} ({g.sessions})</option>)}
        </select>;
      })}
      <select aria-label="Scope" className={control} value={api.get("scope")??""} onChange={e=>change({scope:e.target.value})}>
        <option value="">All sessions</option><option value="main">Main</option><option value="child">Child</option><option value="available">Available</option><option value="archived">Archived</option>
      </select>
      <select aria-label="Order" className={control} value={api.get("order")??""} onChange={e=>change({order:e.target.value})}>
        <option value="">Last active</option><option value="tokens">Most tokens</option><option value="errors">Most errors</option><option value="calls">Most calls</option><option value="duration">Longest</option>
      </select>
      <a className="p-2 text-accent-soft" href={reset}>Reset</a>
    </div>
    {!data?<p role="status">{response?.key===key?"Session list unavailable or expired. Refresh to restart at page one.":"Loading history…"}</p>:<>
      {data.journey && <Journey data={data} change={change}/>}
      <div className="flex flex-wrap items-center gap-3 text-sm text-fg-muted">
        {api.has("labelModel") && <button className={control} onClick={()=>change({labelModel:""})}>{api.get("labelModel")} ×</button>}
        {month && <button className={control} onClick={()=>change({month:""})}>{month} UTC ×</button>}
        {from&&to&&<button className={control} onClick={()=>change({from:"",to:""})}>{from} – {to} UTC ×</button>}
        {api.has("day") && <button className={control} onClick={()=>change({day:""})}>{api.get("day")} UTC ×</button>}
        <strong className="text-fg">{data.current.sessions.toLocaleString()} matches</strong> <span>· Top 24 options per filter</span>
        {(data.stale || data.partial || data.failedRefresh) && <span role="status">Snapshot may be incomplete or out of date.</span>}
        <button className={control+" ml-auto disabled:opacity-40"} disabled={data.page<=1} onClick={()=>change({page:String(data.page-1)})}>Previous</button>
        {data.page} / {Math.max(1,Math.ceil(data.current.sessions/data.pageSize))}
        <button className={control+" disabled:opacity-40"} disabled={data.page*data.pageSize>=data.current.sessions} onClick={()=>change({page:String(data.page+1)})}>Next</button>
      </div>
      {row && <div className="flex gap-3 items-center flex-wrap">
        <button className={control} onClick={()=>pin(pinned?undefined:row)}>{pinned?"End comparison":"Pin to compare"}</button>
        {pinned && <p className="text-sm text-fg-muted">Choose another session to compare opening messages.</p>}
        <Link className="text-accent-soft" href="/collection/reading">Saved excerpts</Link>
      </div>}
      {row && pinned && ref(row)!==ref(pinned) && <div className="grid gap-4 md:grid-cols-2 items-start"><Preview row={pinned}/><Preview row={row} key={ref(row)}/></div>}
      {row?<div className={pinned && ref(row)!==ref(pinned)?"":"grid lg:grid-cols-2 gap-5 items-start"}>
        <div className="min-w-0 max-h-[68vh] overflow-auto divide-y divide-bd-subtle">
          {data.rows.map(r=><button key={ref(r)} aria-pressed={r===row} className="w-full text-left p-3 border-l-2 border-transparent aria-pressed:border-accent aria-pressed:bg-bg-elev hover:bg-bg-subtle [overflow-wrap:anywhere]" onClick={()=>change({pick:r.sessionId,harness:r.sourceId})}>
            <span className="block text-xs text-fg-muted mb-1">{r.lastEventAt?new Date(r.lastEventAt).toLocaleString():"Undated"} · <i className="inline-block size-2 rounded-sm mr-1" style={{background:identityColor(r.sourceId)}}/>{r.source} {r.archived?"· Archived":""}</span>
            <strong className="line-clamp-2 font-medium leading-6">{r.title}</strong>
            <span className="block mt-1 text-sm text-fg-muted">{r.model} · {r.tokens==null?"Unknown tokens":fmtNum(r.tokens)+" tokens"} · {r.errors??"Unknown"} errors</span>
            <span className="block truncate text-xs text-fg-muted mt-1">{r.project}</span>
          </button>)}
        </div>
        {(!pinned || ref(row)===ref(pinned)) && <Preview key={ref(row)} row={row}/>}
      </div>:<p>No sessions match. Try clearing a filter.</p>}
    </>}
  </main>;
}
