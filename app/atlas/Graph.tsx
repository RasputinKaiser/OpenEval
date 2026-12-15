"use client";
import {Constellation,Timeline} from "./Explorer";
import {PassagePages} from "@/components/ReadingRoom";
import Lifetime from "./Lifetime";
import Flow from "./Flow";
import {useState} from "react";
import type {AtlasParams,AtlasReport} from "@/lib/atlas/query";
import {identityColor} from "@/lib/identity-color";
import {Bookmark} from "./Shelf";
import styles from "./atlas.module.css";

type Data=NonNullable<AtlasReport["tree"]>;
const date=(n:number)=>new Date(n).toISOString().slice(0,10);
export function RecordCard({item}:{item:Data["entries"][number]}){
  const [open,set]=useState(false);
  const params=new URL(item.href,"http://local").searchParams;
  return <article>
    <div className={styles.row}>
      <i className={styles.dot} style={{background:identityColor(item.source)}}/>
      <b>{item.source}</b> {date(item.at)} · {item.role} · {item.stage}
      <a href={item.deep?item.href+"#depth="+(item.offset??0):item.href} target="_blank" rel="noreferrer">Open turn ↗</a>
    </div>
    <small>{item.project} · {item.model||"Unknown model"}</small>
    {item.similarity!=null&&<small>Related by meaning · cosine {item.similarity.toFixed(3)} · approximate passage</small>}
    <blockquote>{item.text}</blockquote>
    {item.deep&&<>
      <button onClick={()=>set(!open)}>{open?"Close message":"Read indexed message"} · character {(item.offset??0)+1}</button>
      {open&&<PassagePages source={item.source} session={params.get("sessionId")!} revision={(params.get("revision")??params.get("hermesRevision"))!} turn={Number(params.get("seek")??params.get("turn"))} offset={item.offset} initial={Math.floor((item.offset??0)/12000)}/>}
    </>}
    {item.role==="user"&&<Bookmark id={item.id}/>}
  </article>;
}
export default function Graph({d,p,change}:{d:Data;p:AtlasParams;change:(x:AtlasParams)=>void}){
  const [grid,setGrid]=useState("flow");
  const [feature,setFeature]=useState(p.feature??"");
  const project=d.projects.find(x=>x.id===p.group);
  const months=[...new Set(d.lanes.flatMap(l=>l.months.map(([m])=>m)))].sort();
  const start=189,dx=86,width=Math.max(510,start+months.length*dx),height=74+d.lanes.length*62;
  const clear={branch:"",month:""};
  return <section>
    <h2>Project genealogy</h2>
    <p>Trace a feature across chats. Project groups reflect recorded labels and local Git metadata.</p>
    <form className={styles.graphSearch} onSubmit={e=>{e.preventDefault();change({...clear,feature:feature.trim()});}}>
      <select aria-label="Project family" value={p.group??""} onChange={e=>change({...clear,group:e.target.value})}>
        <option value="">All project families</option>
        {d.projects.map(g=><option value={g.id} key={g.id}>{g.name} · {g.chats} chats · {g.harnesses} harnesses</option>)}
      </select>
      <input aria-label="Feature or filename" maxLength={160} value={feature} placeholder="Feature or filename…" onChange={e=>setFeature(e.target.value)}/>
      <button className={styles.primary}>Trace feature</button>
      {p.feature&&<button type="button" onClick={()=>{setFeature("");change({...clear,feature:""});}}>Clear {p.feature}</button>}
    </form>
    <div className={styles.row}>
      <label><input type="checkbox" checked={p.deep!==false} onChange={e=>change({deep:e.target.checked,semantic:false})}/> Search indexed message bodies</label>
      <label><input type="checkbox" checked={!!p.semantic} onChange={e=>change({semantic:e.target.checked,deep:true})}/> Search by meaning</label>
      {p.semantic&&<div role="group" aria-label="Semantic ranking" className={styles.ranking}>
        <button aria-pressed={!!p.fast} onClick={()=>change({fast:true})}>Quick · word vectors</button>
        <button aria-pressed={!p.fast} onClick={()=>change({fast:false})}>Detailed · sentence check</button>
      </div>}
      {p.semantic&&p.feature&&<small>{d.depth?.sentenceUnavailable?"Keyword only · sentence model unavailable":d.depth?.spans?d.depth.spans.toLocaleString()+" English spans · exact terms first":"Keyword only · no usable vectors"}</small>}
      {d.depth&&<small>{d.depth.covered} / {d.depth.sessions} sessions · {d.depth.rows.toLocaleString()} messages · {d.depth.beyond} matches past character 420 · {d.depth.short} possibly shortened · {d.depth.failed} errors {d.depth.capped?"· capped at 12,000":""}</small>}
    </div>
    <div className={styles.row}>{d.projects.filter(x=>x.harnesses>1&&x.name!=="Unassigned").slice(0,7).map(g=>
      <button key={g.id} aria-pressed={g.id===p.group} onClick={()=>change({...clear,group:g.id})}>{g.name}</button>)}</div>
    {p.group&&!project&&<button onClick={()=>change({group:"",...clear})}>Project outside current filters · Show all</button>}
    {project&&<details><summary>{project.name} · {project.aliases} recorded labels · {project.chats} chats</summary>
      {d.roots.map((root,i)=><div key={i} className={styles.root}>
        <strong>{root.name||"No recorded project"}</strong><small>{root.via} · {root.n} chats · {root.sources.join(", ")}</small>
      </div>)}
      <p>Up to 32 roots. Equal Git origins and worktree paths are grouped where available. Name matches can be ambiguous.</p>
    </details>}
    {d.lifetime&&<Lifetime key={JSON.stringify([p.feature,p.group,p.month,p.branch])} life={d.lifetime} feature={p.feature??""} group={p.group??""}/>}
    {d.lanes.length>0&&<>
      <div className={styles.chartModes}><button aria-pressed={grid==="flow"} onClick={()=>setGrid("flow")}>Flow</button><button aria-pressed={grid==="grid"} onClick={()=>setGrid("grid")}>Count grid</button><button aria-pressed={grid==="stars"} onClick={()=>setGrid("stars")}>Stars</button></div>
      {grid==="stars"?<Constellation d={d} trace={word=>{setFeature(word);change({...clear,feature:word});setGrid("flow");}}/>:grid==="flow"?<Flow d={d} p={p} change={change}/>:<>
      <div className={styles.scroll}>
        <svg width={width} height={height} style={{minWidth:width}} aria-label="Indexed passages by harness and month">
          {months.map((m,i)=><text key={m} x={start+i*dx} y={22} textAnchor="middle" fill="currentColor" fontSize={13}>{m}</text>)}
          {d.lanes.map((l,i)=>{
            const y=65+i*62,color=identityColor(l.source);
            return <g key={l.source}>
              <path d={`M8 44 V${y} Q8 ${y+8} 16 ${y+8} H26`} stroke={color} fill="none"/>
              <text x={32} y={y+7} fontSize={13} fill="currentColor">{l.source.slice(0,16)}</text>
              <path d={`M150 ${y} H${width-28}`} stroke={color} opacity=".38" strokeDasharray="4 5"/>
              {l.months.map(([m,n])=>{
                const choose=()=>change({branch:l.source,month:m});
                return <g key={m} tabIndex={0} role="button" className={styles.node} aria-label={l.source+" "+m+" · "+n+" passages"}
                  aria-pressed={p.branch===l.source&&p.month===m} transform={`translate(${start+months.indexOf(m)*dx} ${y})`}
                  onClick={choose} onKeyDown={e=>{if(["Enter"," "].includes(e.key)){e.preventDefault();choose();}}}>
                  <circle r={22} fill="var(--color-bg-elev)" stroke={color} strokeWidth={2}/>
                  <text y={5} textAnchor="middle" fontSize={13} fill="currentColor">{n}</text>
                </g>;
              })}
            </g>;
          })}
        </svg>
      </div>
      <p>Select a circle to inspect the matching passages. Empty months are omitted.</p></>}
    </>}
    <Timeline d={d} p={p} change={change}/>
    {(p.branch||p.month)&&<button onClick={()=>change(clear)}>Clear {p.branch} {p.month}</button>}
    {!!d.files.length&&<div className={styles.row}>Recurring files {d.files.map(f=><button key={f.name} onClick={()=>{setFeature(f.name);change({...clear,feature:f.name});}}>{f.name} · {f.n} chats</button>)}</div>}
    <h2>{p.feature?"Feature history · "+p.feature:"Recorded milestones"}</h2>
    <p>Search terms must occur in the same indexed message. Long matches show a local excerpt. The first request is the earliest wording match in this selection. Verification language alone cannot establish success.</p>
    {p.semantic&&p.feature&&<details open>
      <summary>Related by meaning · {d.neighbors.length} highlighted</summary>
      <p>{d.depth?.fast?"Quick search ranks English word vectors and keeps up to 12 distinct related passages. Choose Detailed to check the shortlist against the sentence model.":"Detailed search checks candidate passages against the local English sentence model. Similarity is approximate."}</p>
      {d.neighbors.map(t=><RecordCard key={t.href} item={t}/>)}
    </details>}
    {d.first&&<p><a href={d.first.href} target="_blank" rel="noreferrer">First request candidate · {date(d.first.at)} ↗</a></p>}
    <div className={styles.row}>{d.milestones.map(t=><a key={t.href} href={t.href} target="_blank" rel="noreferrer">{date(t.at)} · {t.stage}</a>)}</div>
    <div className={styles.row}><strong>{d.count} passages</strong>
      <button disabled={d.page<=1} onClick={()=>change({page:d.page-1})}>Previous</button>
      {d.page} / {Math.max(1,Math.ceil(d.count/16))}
      <button disabled={d.page*16>=d.count} onClick={()=>change({page:d.page+1})}>Next</button>
    </div>
    {d.entries.map(t=><RecordCard item={t} key={t.href}/>)}
  </section>;
}
