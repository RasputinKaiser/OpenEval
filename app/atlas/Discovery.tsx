import {Bookmark,useShelf} from "./Shelf";
import {useState} from "react";
import type {AtlasParams,AtlasReport} from "@/lib/atlas/query";
import {identityColor} from "@/lib/identity-color";
import styles from "./atlas.module.css";

type Data=NonNullable<AtlasReport["discovery"]>;
type Excerpt=Data["pairs"][number]["before"];

function Passage({item}:{item:Excerpt}){
  return <div>
    <div className={styles.row}>
      <i className={styles.dot} style={{background:identityColor(item.source)}}/>
      <b>{item.source}</b>
      <span>{new Date(item.at).toISOString().slice(0,10)}</span>
      <small>{item.model||"Unknown model"}</small>
      <a href={item.href} target="_blank" rel="noreferrer">Open turn ↗</a>
    </div>
    {item.project&&<small>{item.project}</small>}
    <blockquote>{item.text}</blockquote>
    <Bookmark id={item.id}/>
  </div>;
}

export default function Discovery({data:d,p,change}:{data:Data;p:AtlasParams;change:(p:AtlasParams)=>void}){
  const evolution=p.view==="evolution";
  const linked=p.view==="connections",map=p.view==="map"||evolution,shelf=p.view==="shelf",today=p.view==="today";
  const {items}=useShelf();
  const [term,search]=useState("");
  const filters=d.trail?[["","Labels and mentions"],["labels","Project labels only"]]:evolution?[]:map?[["","All topics"],["switch","Multiple harnesses"],["gap","Spanning 30+ days"]]:
    shelf?[["","Saved"],["dismissed","Dismissed"]]:
    linked?[["","All pairs · "+d.total],["switch","Different harnesses · "+d.switches],["gap","30+ days apart · "+d.long]]:
    [["","All prompts"],["plans","Ideas and plans"],["experiments","Experiments"]];
  const pages=Math.max(1,Math.ceil(d.count/12));
  return <section>
    <h2>{evolution?"Project evolution":map?"Idea map":shelf?"My shelf":today?"On this day":linked?"Where an idea resurfaced":"What were you working on?"}</h2>
    {map&&!evolution&&<div className={styles.row}>
      <button aria-pressed={!p.family} onClick={()=>change({family:"",focus:""})}>Topic histories</button>
      {d.familyCounts.map(f=><button key={f.id} aria-pressed={p.family===f.id} onClick={()=>change({family:f.id,focus:""})}>{f.name} · {f.count}</button>)}
    </div>}
    {d.trail&&<><h2>{d.trail.name}</h2>
      <p>One representative prompt per chat, ordered by date. Names in prompts can refer to a different project. The bars show the first and last selected prompt for each harness.</p>
      {d.trail.lanes.map(l=>{
        const start=d.trail!.first,end=d.trail!.last,span=Math.max(1,end-start);
        return <div className={styles.lane} key={l.source}>
          <b>{l.source} · {l.n}</b>
          <div><i style={{background:identityColor(l.source),marginLeft:(l.first-start)/span*98+"%",width:Math.max(2,(l.last-l.first)/span*98)+"%"}}/></div>
          <small>{new Date(l.first).toISOString().slice(0,10)} – {new Date(l.last).toISOString().slice(0,10)}</small>
        </div>;
      })}
    </>}
    {!d.trail&&<p>{evolution?"Selected prompts in date order for each project. Labels describe requests and wording. Check the original replies for outcomes.":map?"Follow a shared term through at least three linked chats. Dates show the first and last sampled prompts. Expand a topic to read the evidence.":shelf?
      "Notes and bookmarks live in this browser. Only entries matching the current index and filters appear.":
      today?"Within three days of "+new Date(d.target).toISOString().slice(0,10)+" UTC. Dates come from the original prompt.":
      linked?"Compare possible connections across chats. Gaps measure time between prompts. The month filter applies to the later prompt.":
      "One distinctive prompt per chat, spread across projects. Age uses the last indexed eligible prompt in that chat. Work may have continued elsewhere."}</p>}
    {today&&<div className={styles.row}>{[1,3,12].map(n=><button key={n} aria-pressed={(p.period??3)===n} onClick={()=>change({period:n,month:""})}>{n===1?"A month ago":n===3?"A quarter ago":"A year ago"}</button>)}</div>}
    <div className={styles.row}>
      {filters.map(([focus,label])=><button key={focus} aria-pressed={(p.focus||"")===focus} onClick={()=>change({focus})}>{label}</button>)}
      {!linked&&!map&&!shelf&&!today&&<>
        <select aria-label="Time since last prompt" value={p.days??30} onChange={e=>change({days:Number(e.target.value)})}>
          {[0,7,30,90,180,365].map(n=><option key={n} value={n}>{n?n+"+ days ago":"Any age"}</option>)}
        </select>
        <button className={styles.primary} onClick={()=>change({seed:Math.floor(Math.random()*2147483646)+1})}>Surprise me</button>
      </>}
      {shelf&&<small>{Object.values(items).filter(x=>x.hidden===(p.focus==="dismissed")).length} stored locally</small>}
    </div>
    {map&&!evolution&&!d.trail&&<form onSubmit={e=>{e.preventDefault();change({topic:term.trim()});}}>
      <input aria-label="Find topic" value={term} onChange={e=>search(e.target.value)} placeholder="Topic or filename" maxLength={60}/>
      <button>Find topic</button>{p.topic&&<button type="button" onClick={()=>{search("");change({topic:""});}}>Clear {p.topic}</button>}
    </form>}
    {linked&&d.routes.length>0&&<details open={p.focus==="switch"}>
      <summary>Harness pairs across the selected period</summary>
      <div className={styles.row}>{d.routes.map(([route,n])=><span key={route}>{route} <b>{n}</b></span>)}</div>
    </details>}
    <details><summary>How these were selected</summary>
      <p>Up to six distinctive dated prompts per chat. Repeated templates and very short prompts are skipped. Pairs use shared files or uncommon words with project, name or similarity evidence. Each later chat can have one best pair per harness-change and 30-day category. Counts overlap. Open both turns to check the context.</p>
    </details>
    <div className={styles.row}>
      <strong>{d.count.toLocaleString()} {d.trail?"chats":evolution?"projects":map?"topics":linked?"candidate pairs":shelf?"entries":"chats"}</strong>
      <button disabled={d.page===1} onClick={()=>change({page:d.page-1})}>Previous</button>
      <span>{d.page} / {pages}</span>
      <button disabled={d.page>=pages} onClick={()=>change({page:d.page+1})}>Next</button>
    </div>
    {!d.count&&<p>Try a wider date range or clear a filter.</p>}
    {d.trail?.entries.map(x=><article key={x.turn.id}><strong>{x.via} · {x.turn.cue}</strong><Passage item={x.turn}/></article>)}
    {d.histories.map(h=>{
      const end=h.turns[h.turns.length-1];
      return <article key={h.term+h.turns[0].id}><details>
        <summary><b>{h.term}</b> · {h.chats} chats · {h.span} days · {h.sources.join(", ")}</summary>
        <p>Showing {h.turns.length} of {h.total} selected prompts · {new Date(h.turns[0].at).toISOString().slice(0,10)} — {new Date(end.at).toISOString().slice(0,10)}</p>
        {h.turns.map(t=><div className={styles.milestone} key={t.id} style={{borderColor:identityColor(t.source)}}>
          <strong>{t.cue}</strong><Passage item={t}/>
          {t.project&&<button onClick={()=>change({view:"projects",project:t.project,month:"",focus:"",sort:"first"})}>Explore project history</button>}
        </div>)}
      </details></article>;
    })}
    {d.finds.map(t=><article key={t.href}>
      <b>{t.reason} · {t.age} days since last prompt</b>
      {shelf&&items[t.id]?.note&&<p>My note · {items[t.id].note}</p>}
      <Passage item={t}/>
      {t.related&&<details><summary>Possible earlier connection to this chat</summary><Passage item={t.related}/></details>}
      {t.project&&<button onClick={()=>change({view:"projects",project:t.project,month:"",focus:"",sort:"first"})}>Explore project history</button>}
    </article>)}
    {d.pairs.map(pair=><article key={pair.before.href+"-"+pair.after.href}>
      <b>{pair.gap?pair.gap+" days apart":"Less than a day apart"} · {pair.before.source} → {pair.after.source}</b>
      <p>{pair.why}</p>
      <div className={styles.pair}><Passage item={pair.before}/><Passage item={pair.after}/></div>
    </article>)}
  </section>;
}
