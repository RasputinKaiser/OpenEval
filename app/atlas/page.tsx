"use client";
import {ShelfProvider,useShelf} from "./Shelf";
import Chronicle from "./Chronicle";
import Masthead from "./Masthead";
import Graph from "./Graph";
import Archive,{Portable} from "./Archive";
import {Compass,Archive as Box,GitBranch,BookOpen,History,CalendarDays,Waypoints,Search,ChartSpline,Workflow,Clock,Route} from "lucide-react";
import Discovery from "./Discovery";
import Link from "next/link";
import {useState,useEffect} from "react";
import type {AtlasReport,AtlasParams} from "@/lib/atlas/query";
import {identityColor} from "@/lib/identity-color";
import styles from "./atlas.module.css";

const icons={biography:BookOpen,archaeology:History,discover:Compass,graph:GitBranch,map:Waypoints,today:CalendarDays,shelf:Box,evolution:Route,connections:Workflow,resume:Clock,explore:Search,projects:History,prompts:ChartSpline,behavior:BookOpen};
const views={biography:"Biographies",archaeology:"Returning ideas",graph:"Genealogy",discover:"Rediscover",today:"On this day",shelf:"My shelf",map:"Idea map",evolution:"Project evolution",connections:"Connections",resume:"Pick up later",explore:"Find a passage",projects:"Project history",prompts:"Prompt trends",behavior:"Tool patterns"};
const labels={short:"Short",delegation:"Delegation",autonomy:"Autonomy",correction:"Corrections",interruption:"Interruptions",verification:"Verification",decision:"Decisions",reversal:"Reversals",problem:"Problems",automation:"Automation"};
const title=(key:string)=>labels[key as keyof typeof labels]??key;
const num=(n:number)=>n.toLocaleString("en-US");
const date=(at:number|null)=>at!=null && at>0?new Date(at).toISOString().slice(0,10):"Undated";
const monthName=(s:string)=>s==="Undated"?s:new Date(s+"-01T00:00Z").toLocaleString("en-US",{timeZone:"UTC",month:"short",year:"numeric"});
type Change=(p:AtlasParams)=>void;
function Calendar({r,p,change}:{r:AtlasReport;p:AtlasParams;change:Change}){
  const peak=Math.max(1,...r.monthly.map(([,s])=>s.prompts));
  return <section className={styles.chart}>
    <div className={styles.row}><h2>Prompts by month</h2><span>UTC · {num(r.total.prompts)} in {p.month?monthName(p.month):"all months"}</span>
    {p.month && <button onClick={()=>change({month:""})}>Clear month ×</button>}</div>
    <div className={styles.bars}>{r.monthly.map(([month,s])=>
      <button key={month} aria-pressed={month===p.month} onClick={()=>change({month:p.month===month?"":month})} title={monthName(month)+" · "+num(s.prompts)+" prompts"}>
        <strong>{num(s.prompts)}</strong><i style={{height:s.prompts?Math.max(3,s.prompts/peak*94):1}}/>{monthName(month)}
      </button>)}</div>
    <small>Counts use captured user previews before text and cue filters. Only months with indexed passages appear.</small>
  </section>;
}
function Trends({r,change}:{r:AtlasReport;change:Change}){
  const keys=["short","delegation","autonomy","correction","interruption","verification"] as const;
  return <section>
    <h2>How you prompted</h2>
    <p>Short prompts contain 1–80 bytes. Other columns flag wording such as “go ahead” or “try again”. Select a count to review those prompts.</p>
    <div className={styles.scroll}><table><thead><tr><th>Month</th><th>Prompts</th><th>Bytes / prompt</th>{keys.map(k=><th key={k}>{k==="short"?"Short":title(k)}</th>)}</tr></thead>
    <tbody>{r.monthly.map(([m,s])=><tr key={m}><th>{monthName(m)}</th><td>{num(s.prompts)}</td><td>{s.prompts?num(Math.round(s.bytes/s.prompts)):"—"}</td>
      {keys.map(k=><td key={k}>{s.prompts?<button disabled={!s[k]} onClick={()=>change({view:"explore",role:"user",tag:k,month:m})}>{num(s[k])} <small>{Math.round(s[k]*100/s.prompts)}%</small></button>:"—"}</td>)}</tr>)}</tbody></table></div>
    <p>Categories can overlap. A correction cue alone cannot establish a model mistake. Byte counts use the recorded previews, which may be clipped.</p>
  </section>;
}
function Patterns({r}:{r:AtlasReport}){
  return <section>
    <h2>Tool sequences within a prompt</h2>
    <p>Repeated previews can reflect useful verification. A clear result means the harness reported no error on the next paired result for that tool. A shell call after editing does not prove a test passed.</p>
    {r.behavior.groups.map(g=><details key={g.kind}><summary>{g.kind} · {num(g.n)} pairs</summary>
      <small>Up to 20 recent examples. Flag sequences compare the same tool. Matching previews compare identical arguments and outputs.</small>
      {g.examples.map((x,i)=><div className={styles.example} key={i}><span>{date(x.at)} · {x.source} · {x.tool} · {x.reason} · {x.origin}</span>
      <a href={x.first}>Earlier turn</a><a href={x.next}>Later turn</a></div>)}</details>)}
    {!r.behavior.groups.length&&<p>No matching pairs in this scope.</p>}
    <h2>Recurring error families</h2>
    <p>Tool and error family combinations found in multiple sessions. Different root causes can share a label.</p>
    <div className={styles.scroll}><table><thead><tr><th>Tool</th><th>Family</th><th>Sessions</th><th>Flags</th><th>Example</th></tr></thead><tbody>
      {r.behavior.recurring.map(x=><tr key={x.tool+x.name}><th>{x.tool}</th><td>{x.name}</td><td>{num(x.sessions)}</td><td>{num(x.count)}</td><td><a href={x.sample}>Inspect →</a></td></tr>)}
    </tbody></table></div>
  </section>;
}
function Results({r,p,change}:{r:AtlasReport;p:AtlasParams;change:Change}){
  return <>
    <div className={styles.row}>
      <strong>{num(r.count)} passages</strong>
      {p.query && <small>{p.mode==="literal"?"Exact phrase":r.semantic?"Local English embeddings + words":"Word matching only · native encoder unavailable"}</small>}
      <select aria-label="Order passages" value={p.sort||""} onChange={e=>change({sort:e.target.value})}><option value="">{p.query?"Best match":"Newest first"}</option><option value="first">Oldest first</option><option value="recent">Newest first</option></select>
      <button disabled={r.page<=1} onClick={()=>change({page:r.page-1})}>Previous</button>
      <span>{r.page} / {Math.max(1,Math.ceil(r.count/24))}</span>
      <button disabled={r.page*24>=r.count} onClick={()=>change({page:r.page+1})}>Next</button>
    </div>
    {!r.count && <p>No matching excerpts. Clear a filter or try the <Link href="/search">full-text index</Link> for tool output.</p>}
    {r.hits.map(x=><article key={x.href}>
      <div className={styles.row}><i className={styles.dot} style={{background:identityColor(x.source)}}/><strong>{x.source}</strong>
      <span>{x.model||"Unknown model"} · {x.role==="user"?"User":"Assistant"} · {date(x.at)}</span>
      <a href={x.href} target="_blank" rel="noreferrer">Turn {x.turn} ↗</a></div>
      {x.project && <button className={styles.project} onClick={()=>change({project:x.project,view:"projects",sort:"first",query:""})}>{x.project}</button>}
      <blockquote>{x.text}</blockquote>
      <div className={styles.row}>{p.query && <small>{x.exact?"Exact phrase":x.similarity!=null?"Cosine "+x.similarity.toFixed(2):"Word overlap"}</small>}
        {x.tags.split(" ").filter(Boolean).map(t=><button key={t} onClick={()=>change({tag:t})}>{title(t)}</button>)}</div>
    </article>)}
  </>;
}
export default function Atlas(){return <ShelfProvider><AtlasBody/></ShelfProvider>;}
function AtlasBody(){
  const shelf=useShelf();
  const [p,set]=useState<AtlasParams>({view:"discover"});
  const [open,expand]=useState(false);
  const [filter,narrow]=useState("");
  const [due,dueOnly]=useState(false);
  const [offset,move]=useState(0);
  const today=new Date().toLocaleDateString("sv-SE");
  const saved=Object.keys(shelf.items).filter(id=>{
    const e=shelf.items[id];
    return e.hidden===(p.focus==="dismissed")&&(!due||!!e.due&&e.due<=today)&&[e.tags,e.collection,e.note].join(" ").toLowerCase().includes(filter.toLowerCase());
  }).sort((a,b)=>(shelf.items[a].due||"9999").localeCompare(shelf.items[b].due||"9999"));
  const start=Math.min(offset,Math.floor(Math.max(0,saved.length-1)/12)*12);
  const visible=saved.slice(start,start+12);
  const selection=JSON.stringify(p.view==="shelf"?visible:Object.keys(shelf.items).filter(id=>["discover","today"].includes(p.view??"")&&shelf.items[id].hidden));
  const [query,type]=useState(""),[project,choose]=useState("");
  const [reply,show]=useState<{params:AtlasParams;report?:AtlasReport}>();
  const [ready,setReady]=useState(false);
  const [status,update]=useState("");
  useEffect(()=>{
    function restore(){
      const view=location.hash.slice(1);
      if(view.startsWith("lifetime?")){
        const q=new URLSearchParams(view.slice(9)),group=q.get("group")??"";
        set({view:"graph",deep:true,semantic:false,group:/^[a-f0-9]{20}$/.test(group)?group:"",feature:(q.get("feature")??"").slice(0,160)});
        type("");choose("");return;
      }
      if(/^biography\/[a-f0-9]{20}$/.test(view)){set({view:"biography",group:view.split("/")[1]});type("");choose("");return;}
      set(["openeval","kin-timber"].includes(view)?{view:"map",family:view}:{view:Object.hasOwn(views,view)?view:"discover"});
      type("");choose("");
    }
    if(location.hash)restore();
    setReady(true);
    window.addEventListener("popstate",restore);
    return ()=>window.removeEventListener("popstate",restore);
  },[]);
  const change:Change=patch=>{
    if(patch.group && (patch.view??p.view)==="biography")history.pushState(null,"","#biography/"+patch.group);
    else if(patch.family!==undefined||patch.view&&patch.view!==p.view||patch.group==="")history.pushState(null,"","#"+(patch.family||patch.view||p.view||"map"));
    window.dispatchEvent(new Event("oe:workspace"));
    if(patch.query!==undefined)type(patch.query);
    if(patch.project!==undefined)choose(patch.project);
    set(old=>({...old,page:1,...patch}));
  };
  useEffect(()=>{
    const ctrl=new AbortController();
    const check=()=>fetch("/api/atlas",{signal:ctrl.signal}).then(r=>r.json()).then(x=>{
      update(x.running?"Updating transcript indexes…":x.status==="current"?"Indexes checked "+new Date(x.last).toLocaleTimeString():"Index sync · "+x.status);
    }).catch(()=>{});
    void check();const timer=setInterval(check,30000);
    return ()=>{clearInterval(timer);ctrl.abort();};
  },[]);
  useEffect(()=>{
    if(!ready||!shelf.ready)return;
    const c=new AbortController();
    fetch("/api/atlas",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({...p,deep:p.view==="graph"&&p.deep!==false,view:p.view==="shelf"?"archive":p.view,ids:JSON.parse(selection)}),signal:c.signal}).then(async r=>{
      if(!r.ok)throw Error();
      const report=await r.json();if(!c.signal.aborted)show({params:p,report});
    }).catch(()=>{if(!c.signal.aborted)show({params:p});});
    return ()=>c.abort();
  },[p,ready,selection,shelf.ready]);
  const r=reply?.report,loading=reply?.params!==p;
  const retaining=loading&&p.view==="graph"&&reply?.params.view==="graph"&&!!r;
  const selectView=(id:string)=>change({view:id,group:"",branch:"",feature:"",family:"",topic:"",month:"",focus:"",role:"",query:"",tag:"",sort:id==="projects"?"first":""});
  const passages=p.view==="explore"||p.view==="projects";
  return <div className={styles.atlas}>
    <Masthead r={r} status={status} filters={[p.model,p.source,p.legacy,p.project,p.automation].filter(Boolean).length} toggle={()=>expand(x=>!x)} open={open}/>
    <div className={styles.workspace}>
    <nav aria-label="Atlas views" className={styles.rail}>
      {[["Discover","discover","today","shelf","resume"],["Trace","biography","archaeology","graph","map","evolution","connections"],["Inspect","explore","projects","prompts","behavior"]].map(([name,...ids])=><div key={name}>
        <span className={styles.eyebrow}>{name}</span>
        {ids.map(id=>{const Icon=icons[id as keyof typeof icons];return <button key={id} aria-pressed={p.view===id} onClick={()=>selectView(id)}><Icon size={16}/>{views[id as keyof typeof views]}</button>;})}
      </div>)}
      <small>{status}</small>
    </nav>
    <div className={styles.content}>
    <select className={styles.switcher} aria-label="All Atlas views" value={p.view} onChange={e=>selectView(e.target.value)}>
      {Object.entries(views).map(([id,label])=><option key={id} value={id}>{label}</option>)}
    </select>
    <div className={styles.filters} hidden={!open&&!passages}>
    <form onSubmit={e=>{e.preventDefault();change({project,query,sort:query?"":p.sort});}}>
      {passages && <><input aria-label="Search by meaning" maxLength={400} placeholder="Describe what you remember…" value={query} onChange={e=>type(e.target.value)}/>
      <select aria-label="Search method" value={p.mode||"semantic"} onChange={e=>change({mode:e.target.value})}><option value="semantic">Meaning + words</option><option value="literal">Exact phrase</option></select></>}
      <input aria-label="Project contains" list="projectNames" placeholder="Project contains…" value={project} onChange={e=>choose(e.target.value)}/>
      <datalist id="projectNames">{r?.projects.map(([name])=>name && <option key={name} value={name}/>)}</datalist>
      <button className={styles.primary}>{passages?"Search":"Apply"}</button>
    </form>
    <div className={styles.row}>
      <select aria-label="Harness" value={p.source||""} onChange={e=>change({source:e.target.value,model:""})}><option value="">All harnesses</option>{r?.sources.map(([name,n])=><option key={name} value={name}>{name} ({n})</option>)}</select>
      <select aria-label="Session model" value={p.model||""} onChange={e=>change({model:e.target.value})}><option value="">All models</option>{r?.models.map(([name,n])=>name && <option key={name} value={name}>{name} ({n})</option>)}</select>
      {passages && <select aria-label="Role" value={p.role||""} onChange={e=>change({role:e.target.value})}><option value="">Both roles</option><option value="user">User</option><option value="assistant">Assistant</option></select>}
      <label><input type="checkbox" checked={!!p.automation} onChange={e=>change({automation:e.target.checked,tag:""})}/> Include likely automation</label>
      <label><input type="checkbox" checked={!!p.legacy} onChange={e=>change({legacy:e.target.checked,source:"",model:""})}/> Include legacy</label>
      <button onClick={()=>{type("");choose("");change({family:"",view:p.view});set({view:p.view});}}>Reset</button>
    </div>
    </div>
    {p.view==="shelf"&&<section>
      <h2>My shelf</h2>
      <p>Notes stay in this browser. Later chats appear when they share distinctive words or a filename with a bookmark.</p>
      <div className={styles.row}>
        <button aria-pressed={!p.focus} onClick={()=>{change({focus:""});move(0);}}>Saved</button>
        <button aria-pressed={p.focus==="dismissed"} onClick={()=>{change({focus:"dismissed"});move(0);}}>Dismissed</button>
        <button aria-pressed={due} onClick={()=>{dueOnly(!due);move(0);}}>Due to revisit</button>
        <input aria-label="Search shelf" placeholder="Collection, tag or note" value={filter} onChange={e=>{narrow(e.target.value);move(0);}}/>
      </div>
      <Portable/>
      <div className={styles.row}>{saved.length} entries
        <button disabled={!start} onClick={()=>move(start-12)}>Previous</button>
        <button disabled={start+12>=saved.length} onClick={()=>move(start+12)}>Next</button>
      </div>
    </section>}
    {loading && <p className={retaining?styles.scanning:""} role="status">Reading the local index…</p>}
    {!loading && !r && <p role="alert">Index unavailable. Run <code>npm run mine:atlas</code> or <button onClick={()=>change({})}>Retry</button>.</p>}
    {(!loading||retaining) && r && <div style={{display:"contents"}} aria-busy={loading}>
      {p.view==="resume" && <p>One last indexed prompt per chat. A gap leaves the outcome unknown. Open the original turn to see what happened next.</p>}
      {r.tree?null:r.discovery?<details><summary>Monthly activity{p.month?" · "+monthName(p.month):""}</summary><Calendar r={r} p={p} change={change}/></details>:<Calendar r={r} p={p} change={change}/>}
      {r.tree?r.tree.book?<Chronicle tree={r.tree} view={p.view??""} change={change}/>:p.view==="shelf"?<Archive d={r.tree} ids={visible}/>:<Graph d={r.tree} p={p} change={change}/>:r.discovery?<Discovery data={r.discovery} p={p} change={change}/>:p.view==="prompts"?<Trends r={p.month?{...r,monthly:r.monthly.filter(([m])=>m===p.month)}:r} change={change}/>:p.view==="behavior"?<Patterns r={r}/>:<>
        {p.view==="projects" && <p>Start with a project above, then follow its decisions, reversals and problems in date order. These are language cues. Open the original turns for context.</p>}
        <div className={styles.row}><button aria-pressed={!p.tag} onClick={()=>change({tag:""})}>All cues</button>{r.tags.map(([k,n])=><button key={k} aria-pressed={p.tag===k} onClick={()=>change({tag:k})}>{title(k)} · {num(n)}</button>)}{p.tag && !r.tags.some(([k])=>k===p.tag)&&<button onClick={()=>change({tag:""})}>{title(p.tag)} ×</button>}</div>
        <Results r={r} p={p} change={change}/>
      </>}
      <div className={styles.coverage}>{num(r.sessions)} indexed sessions · {num(r.embedded)} of {num(r.indexed)} passages embedded · {num(r.excluded)} likely automated messages hidden
      <details><summary>Coverage and privacy</summary>
      <p>Local English sentence vectors rank redacted previews, with word matching for passages without vectors. Includes captured prompts and up to 40 assistant excerpts with cues per session. Excerpts can be truncated. Cues are wording matches, not established intent. Model labels describe sessions. An encrypted local cache holds excerpt text. Search terms stay on this machine.</p>
      <p>Run <code>npm run mine:atlas</code> for new JSONL history. Ledger and JSONL changes are checked every 45 seconds while the server watcher runs. <Link href="/search">Search longer excerpts and tools</Link>.</p></details></div>
    </div>}
    </div></div>
  </div>;
}
