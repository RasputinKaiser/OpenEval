import {fragmentStats} from "./score-fragments";
import {rankStats} from "./rank-checkpoint";
import {readAheadOnce} from "./rank";
import { homeProject, matchesProject } from "../home-project";
import {biographyStore} from "./biography-cache";
import {readerBudget,type ReaderUsage} from "../reader-budget";
import {resizeFilters,filterBytes} from "./prefilter";
import {retainedIndex} from "./corpus";
import {projectCheckpoint} from "./project-checkpoint";
import {reportCache} from "./report-cache";
import {archiveCatalogue} from "./archive-catalogue";
import {archiveResults} from "./archive-results";
import {primeArchive,primeLocations} from "./archive-warmup";
import {corpus,retainedKind,retainedReader} from "./corpus";
import {passages} from "./passages";
import type {LabParams} from "./revisions";
import type {StudyParams} from "./study";
import {scoreBatch} from "./sentence-cache";
import {inspectActions,reportStage} from "./trail";
import {prepareWords} from "./semantic";
import {sourceMentions,depthReader,excavate,type Track as Session} from "./dig";
import {projectGroups,prepareGraph,type Trace} from "./genealogy";
import {snapshotCache} from "./snapshot";
import {prepareDiscovery,type MemoryTurn} from "./discovery";
import type Database from "better-sqlite3";
import {operationName} from "../mining/operations";
import {cosine,withEncoder,createEncoder} from "./vector";
import {decryptExcerpt} from "./capture";
import {evidenceHref} from "../mining/report";
import {miningFile,openMining} from "../mining/store";
import {allCollectionSources} from "../collection/sources";
import {redactDisplay} from "../redaction";

export type AtlasParams=StudyParams & LabParams & {overviewOnly?:boolean;corpus?:"archive"|"tail"|"live"|"combined";fast?:boolean;semantic?:boolean;deep?:boolean;group?:string;feature?:string;branch?:string;family?:string;topic?:string;ids?:string[];period?:number;days?:number;seed?:number;focus?:string;query?:string;project?:string;source?:string;model?:string;month?:string;tag?:string;role?:string;legacy?:boolean;automation?:boolean;sort?:string;mode?:string;page?:number;view?:string};
type Row={track:number;turn:number;at:number|null;role:string;tags:string;body:Buffer;vector?:Buffer;bytes:number};
const safe=(text:string)=>redactDisplay(text,{secrets:true});
function stats(){
  return {prompts:0,bytes:0,short:0,delegation:0,correction:0,interruption:0,autonomy:0,verification:0,decision:0,reversal:0,problem:0};
}
type Stats=ReturnType<typeof stats>;
const monthOf=(ms:number|null)=>ms && ms>0 && ms<253402300800000?new Date(ms).toISOString().slice(0,7):"Undated";
function tally(target:Stats,row:Row,tags:string[]){
  if(row.role!=="user")return;
  target.prompts++;target.bytes+=row.bytes;
  if(row.bytes>0 && row.bytes<=80)target.short++;
  for(const k of tags)if(Object.hasOwn(target,k))target[k as keyof Stats]++;
}
const words=(s:string)=>Array.from(new Set(s.toLowerCase().match(/[\p{L}\p{N}_.-]+/gu)??[])).filter(t=>t.length>=2);
export function relevance(query:string,tokens:string[],text:string,queryVector?:Buffer,vector?:Buffer){
  const normal=text.toLowerCase();
  const exact=normal.includes(query.toLowerCase());
  // Give compound fragments less weight than complete terms. Exact IDs still win.
  const terms=new Set(words(normal));
  const lexical=tokens.reduce((n,w)=>n+(terms.has(w)?1:normal.includes(w)?0.15:0),0)/Math.max(1,tokens.length);
  const similarity=queryVector?.length && vector?.length?cosine(queryVector,vector):null;
  const score=exact?3+(similarity??0):lexical*0.65+(similarity??0);
  return {score,exact,similarity,match:exact || lexical>=0.6 || (similarity!=null && similarity>=0.50)};
}

function behavior(db:Database.Database,tracks:Map<number,Session>,eligible:Set<string>){
  const rows=db.prepare(`SELECT s.track,s.turn,s.at,s.tool,s.origin,s.family,s.prompt,r.prior,r.same
    FROM signals s LEFT JOIN repeated_calls r ON s.track=r.track AND s.callTurn=r.turn
    WHERE s.kind='result' AND s.prompt IS NOT NULL AND s.tool IS NOT NULL AND s.callTurn IS NOT NULL
    ORDER BY s.track,s.turn`).iterate() as Iterable<{track:number;turn:number;at:number;tool:string;origin:string;family:string|null;prompt:number;prior:number|null;same:number|null}>;
  type Event=typeof rows extends Iterable<infer T>?T:never;
  type Pair={kind:string;source:string;tool:string;reason:string;first:string;next:string;at:number;project:string;origin:string};
  const pairs:Pair[]=[];
  const chains=new Map<number,{start:number;edit:number;failure:boolean}>();
  const recurring=new Map<string,{name:string;tool:string;count:number;sessions:Set<number>;sample:string}>();
  const last=new Map<string,Event>();
  let track=-1;
  for(const r of rows){
    const t=tracks.get(r.track);
    if(!t || !eligible.has(r.track+"/"+r.prompt))continue;
    if(r.track!==track){last.clear();chains.clear();track=r.track;}
    const id=JSON.stringify([r.prompt,r.tool]),prev=last.get(id);
    last.set(id,r);
    const add=(kind:string,turn:number,reason:string)=>pairs.push({kind,source:t.source,project:t.project,tool:r.tool,at:r.at,reason,first:evidenceHref(t,turn),next:evidenceHref(t,r.turn),origin:r.origin||"unknown"});
    const op=operationName(t.source,r.tool);
    const chain=chains.get(r.prompt)??{start:0,edit:0,failure:false};
    if(r.family){
      const key=JSON.stringify([r.tool,r.family]);
      const issue=recurring.get(key)??{tool:r.tool,name:r.family,count:0,sessions:new Set<number>(),sample:evidenceHref(t,r.turn)};
      issue.count++;issue.sessions.add(r.track);recurring.set(key,issue);
      chain.failure=true;
    }
    if(!chain.failure){
      if(op==="Read file" && !chain.start)chain.start=r.turn;
      if(chain.start && (op==="Edit file"||op==="Write file"))chain.edit=r.turn;
      if(chain.edit && op==="Shell" && r.origin==="recorded"){
        add("Read → edit → shell",chain.start,"No earlier flag in this prompt · edit result "+chain.edit);
        chain.start=chain.edit=0;
      }
    }
    chains.set(r.prompt,chain);
    if(r.same===1 && r.prior)add(/^(read|read_file|readfile|cat)$/i.test(r.tool)?"Repeated read":"Matching previews",r.prior,"Matching input and result previews");
    if(prev?.family){
      if(r.family===prev.family)add("Repeated error",prev.turn,r.family);
      if(!r.family && r.origin==="recorded")add("Flag then clear",prev.turn,prev.family);
    }
  }
  const groups=new Map<string,{kind:string;n:number;examples:Pair[]}>();
  for(const p of pairs.sort((a,b)=>b.at-a.at)){
    const group=groups.get(p.kind)??{kind:p.kind,n:0,examples:[] as Pair[]};
    group.n++;
    if(group.examples.length<20)group.examples.push(p);
    groups.set(p.kind,group);
  }
  return {groups:[...groups.values()],recurring:[...recurring.values()].filter(r=>r.sessions.size>1).sort((a,b)=>b.sessions.size-a.sessions.size)
    .slice(0,18).map(r=>({...r,sessions:r.sessions.size}))};
}

type Prepared = {
  warmOverview?: boolean;
  cancelled?: () => boolean;
  get?: ReturnType<typeof prepareDiscovery>;
  graph?: ReturnType<typeof prepareGraph>;
  depth?: ReturnType<typeof depthReader>;
  defer?: Parameters<typeof excavate>[5];
};
export function report(db:Database.Database,p:AtlasParams,allowed:string[],embedding?:Buffer,prepared?:Prepared){
  const kind=retainedKind(p)
  const stored=kind?corpus(kind,p.source):undefined
  const tracks=stored?.tracks??new Map<number,Session>(),sources=stored?.sources??new Map<string,number>()
  const projects=new Map<string,number>(),models=new Map<string,number>()
  const add=(m:Map<string,number>,k:string)=>m.set(k,(m.get(k)??0)+1);
  if(!stored)for(const t of db.prepare("SELECT t.id,t.source,t.session,t.revision,a.project,a.model FROM tracks t JOIN atlas_tracks a ON t.id=a.track WHERE a.version=1").iterate() as Iterable<Session>){
    if(!allowed.includes(t.source)||(!p.legacy && t.source==="ncode"))continue;
    add(sources,t.source);
    if(p.source && p.source!==t.source)continue;
    t.project=homeProject(t.project);
    add(projects,t.project);
    if(p.project && !matchesProject(t.project,p.project))continue;
    add(models,t.model);
    if(p.model && p.model!==t.model)continue;
    tracks.set(t.id,t);
  }
  // Start reading eligible depth pages while the overview joins signals.
  // The semantic reader shares the same one-shot budget on this database.
  if (prepared?.warmOverview && tracks.size > 256 && prepared.depth?.index.canPrefetch && !prepared.depth.index.size()) {
    try {
      const state = prepared.depth();
      const coverage = state.coverage();
      if (coverage) {
        const selected = new Set<string>();
        for (const { revision } of tracks.values()) {
          if (coverage.has(revision)) selected.add(revision);
        }
        state.index.prefetch(state.db.name, selected.size, coverage.size);
      }
    } catch { /* A missing depth index is handled by the regular scan. */ }
  }
  const monthly=new Map<string,Stats>(),tagCounts=new Map<string,number>(),total=stats();
  const q=p.query?.trim()??"",tokens=words(q);
  const matches:{row:Row;score:number;exact:boolean;similarity:number|null}[]=[];
  const mining=["discover","connections","today","shelf","map","evolution"].includes(p.view??"");
  // A first page only needs 24 lightweight coordinates, even when collecting
  // totals and timeline data for every indexed turn.
  const emptyBody=Buffer.alloc(0);
  const firstPage=!q&&(!p.page||p.page===1);
  let matchCount=0;
  const chronological=(a:Row,b:Row)=>(p.sort==="first"?1:-1)*((a.at??0)-(b.at??0))||a.track-b.track||a.turn-b.turn;
  const graph=["lab","research","museum","history","graph","archive","biography","archaeology"].includes(p.view??"");
  const trace:Trace[]=[];
  const gather=graph&&!prepared?.graph;
  const lazyBook=p.view==="biography"&&!p.ids?.length&&!p.feature;
  let bookBody:Database.Statement|undefined;
  function hydrate(t:Trace):Trace{
    bookBody??=db.prepare("SELECT body FROM atlas_turns WHERE track=? AND turn=?").pluck();
    const body=bookBody.get(t.track,t.turn) as Buffer;
    return {...t,text:safe(decryptExcerpt({...t,body})),href:evidenceHref(tracks.get(t.track)!,t.turn)};
  }
  const disk=mining&&prepared&&!prepared.get&&!p.project&&!p.source&&!p.model&&!p.automation&&!p.legacy&&db.name===miningFile?snapshotCache(db,allowed):undefined;
  const cached=prepared?.get??disk?.load();
  const collect=mining&&!cached;
  const memories:MemoryTurn[]=[];
  const eligible=new Set<string>();
  let indexed=0,embedded=0,excluded=0;
  const rows=p.view==="passages"?[]:db.prepare(`SELECT a.track,a.turn,s.at,a.role,a.tags,s.bytes,length(a.vector) dimensions,
    ${lazyBook?"NULL AS body":q?"a.body":collect||gather?(gather&&!p.overviewOnly?"a.body":"CASE WHEN a.role='user' THEN a.body END AS body"):"NULL AS body"},${embedding?.length||collect?"a.vector":"NULL AS vector"}
    FROM atlas_turns a CROSS JOIN signals s ON s.track=a.track AND s.turn=a.turn`).iterate() as Iterable<Row&{dimensions:number}>;
  const latest=new Map<number,Row&{dimensions:number}>();
  if(p.view==="resume"){
    for(const row of rows){
      if(row.role!=="user" || (!p.automation && row.tags.includes("automation")))continue;
      if((latest.get(row.track)?.turn??-1)<row.turn)latest.set(row.track,row);
    }
  }
  for(const r of p.view==="resume"?latest.values():rows){
    if(prepared?.cancelled?.())throw Error("Preparation superseded");
    if(!tracks.has(r.track))continue;
    if(!p.automation && r.tags.includes("automation")){excluded++;continue;}
    indexed++;if(r.dimensions===512)embedded++;
    const tags=r.tags.split(" ").filter(Boolean);
    const month=monthOf(r.at);
    const m=monthly.get(month)??stats();
    tally(m,r,tags);monthly.set(month,m);
    if(collect&&r.role==="user"&&r.at&&month!=="Undated"){
      const t=tracks.get(r.track)!;
      memories.push({track:r.track,turn:r.turn,at:r.at,source:t.source,project:t.project,model:t.model,
        text:safe(decryptExcerpt(r)),vector:r.vector,href:evidenceHref(t,r.turn)});
    }
    if(gather&&r.at&&month!=="Undated"&&(!p.overviewOnly||r.role==="user")){
      const t=tracks.get(r.track)!;
      trace.push({track:r.track,turn:r.turn,at:r.at,source:t.source,project:t.project,model:t.model,
        text:lazyBook?"":safe(decryptExcerpt(r)),href:lazyBook?"":evidenceHref(t,r.turn),role:r.role,tags:r.tags});
    }
    if(p.month && month!==p.month)continue;
    tally(total,r,tags);
    if(mining||graph)continue;
    if(r.role==="user" && r.bytes>0 && r.bytes<=80)tags.push("short");
    if(p.role && p.role!==r.role)continue;
    for(const tag of tags)add(tagCounts,tag);
    if(p.tag&&!tags.includes(p.tag))continue;
    if(p.view==="behavior"){if(r.role==="user")eligible.add(r.track+"/"+r.turn);continue;}
    const result=q?relevance(q,tokens,decryptExcerpt(r),embedding,r.vector):{score:0,exact:false,similarity:null,match:true};
    if(q && (p.mode==="literal"?!result.exact:!result.match))continue;
    matchCount++;
    if(firstPage){
      if(matches.length===24&&chronological(r,matches[23].row)>=0)continue;
      let at=matches.length;
      while(at&&chronological(r,matches[at-1].row)<0)at--;
      matches.splice(at,0,{row:{...r,body:emptyBody,vector:undefined},score:0,exact:false,similarity:null});
      if(matches.length>24)matches.pop();
      continue;
    }
    matches.push({row:{...r,body:Buffer.alloc(0),vector:undefined},score:result.score,exact:result.exact,similarity:result.similarity});
  }
  matches.sort((a,b)=>(q && !p.sort?b.score-a.score:0) || chronological(a.row,b.row));
  const page=Math.min(Math.max(p.page||1,1),Math.max(1,Math.ceil(matches.length/24)));
  let get:Database.Statement|undefined;
  const hits=matches.slice((page-1)*24,page*24).map(({row:r,exact,similarity})=>{
    const t=tracks.get(r.track)!;
    get??=db.prepare("SELECT body FROM atlas_turns WHERE track=? AND turn=?").pluck();
    const body=get.get(r.track,r.turn) as Buffer;
    return {turn:r.turn,at:r.at,role:r.role,tags:r.tags,exact,similarity,source:t.source,project:t.project,model:t.model,text:safe(decryptExcerpt({...r,body})),href:evidenceHref(t,r.turn)};
  });
  const rank=(m:Map<string,number>)=>[...m].sort((a,b)=>b[1]-a[1]);
  const build=mining?(cached??prepareDiscovery(memories,Date.now(),disk?.save)):undefined;
  if(prepared&&build)prepared.get=build;
  const tree=graph?(prepared?.graph??prepareGraph(trace,undefined,(scope,terms,semantic,fast,conversation,paths)=>excavate(tracks,scope,terms,p.automation,semantic,prepared?.defer,fast,conversation,prepared?.depth,paths,undefined,p.overviewOnly,prepared?.cancelled),tracks,inspectActions(db,tracks),
    prepared?.depth&&!p.automation?biographyStore(db,tracks,prepared.depth):undefined,lazyBook?hydrate:undefined)):undefined;
  if(prepared&&tree)prepared.graph=tree;
  let nextTurn:Database.Statement|undefined;
  const inspect=p.view==="discover"?inspectActions(db,tracks):undefined;
  const membership=inspect?projectGroups(tracks.values()):undefined;
  function follow(t:MemoryTurn){
    const actions=inspect?.({...t,role:"user",tags:""}).map(({event,href,issue})=>({event,href,issue}))??[];
    const group=membership?.labels.get(t.project)?.name?membership.groupKey(t.project):undefined;
    const files=[...new Set(sourceMentions(t.text).split(" ").filter(Boolean).map(s=>s.split("/").at(-1)!))].slice(0,4);
    return {actions,reply:nextReply(t),group,files};
  }
  function nextReply(t:MemoryTurn){
    const session=tracks.get(t.track);
    if(!session)return;
    nextTurn??=db.prepare("SELECT track,turn,role,body,tags FROM atlas_turns WHERE track=? AND turn>? ORDER BY turn LIMIT 1");
    const row=nextTurn.get(t.track,t.turn) as Row|undefined;
    if(!row||row.role!=="assistant"||row.tags.includes("automation"))return;
    const text=safe(decryptExcerpt(row)).slice(0,1200);
    if(text)return {text,href:evidenceHref(session,row.turn),stage:reportStage(text)};
  }
  return {passages:p.view==="passages"?passages(tracks,p,stored?.reader??prepared?.depth):undefined,tree:tree?.(p),discovery:build?.(p,p.view==="discover"?follow:undefined),excluded,indexed,embedded,semantic:!!embedding?.length,sessions:tracks.size,total,monthly:[...monthly].sort(([a],[b])=>a.localeCompare(b)),page,count:matchCount,hits,
    projects:rank(projects).slice(0,100),models:rank(models),sources:rank(sources),tags:rank(tagCounts),
    behavior:p.view==="behavior"?behavior(db,tracks,eligible):{groups:[],recurring:[]}};
}
export type AtlasReport=ReturnType<typeof report>;
export async function queryAtlas(p:AtlasParams){
  const kind=retainedKind(p)
  if(kind)return report(retainedReader(kind).db,p,[])
  const vector=p.query && p.mode!=="literal"?await withEncoder(encode=>encode(p.query!)).catch(()=>undefined):undefined;
  const db=openMining();
  try{return db.transaction(()=>report(db,p,allCollectionSources().filter(s=>s.parseable).map(s=>s.id),vector))();}
  finally{db.close();}
}

// One serial reader per worker. SQLite data_version also catches writes in the WAL.
export function createReader({reuseAnswers=true}={}){
  let live:Database.Database|undefined;
  let encoder:ReturnType<typeof createEncoder>|undefined;
  let words:ReturnType<typeof createEncoder>|undefined;
  let version="",scope="";
  let metadata:AtlasReport|undefined;
  const cache=reportCache<AtlasReport>();
  const depth=depthReader();
  const warmOverview = readAheadOnce();
  const prepared:Prepared={depth};
  const banks={live:depth.index,archive:retainedIndex("archive"),tail:retainedIndex("tail")};
  let constrained=false;
  // Do not expire every live search when the wall clock crosses a minute.
  // SQLite commits still invalidate immediately, with a 60s maximum window
  // for external project and file associations.
  let until=0,epoch=0;
  const read=async (p:AtlasParams,cancelled?:()=>boolean)=>{
    const kind=retainedKind(p)
    const db=kind?retainedReader(kind).db:(live??=openMining())
    const allowed=kind?[]:allCollectionSources().filter(s=>s.parseable).map(s=>s.id);
    const now=Date.now();
    if(now>=until||now<until-60000){epoch++;until=now+60000;}
    const revision=(includeTail=true)=>{
      if(kind)return JSON.stringify([kind,retainedReader(kind).stamp])
      let depthStamp:unknown;
      try{depthStamp=prepared.depth?.().stamp;}catch{/* A preview-only index may have no depth database. */}
      let tailStamp:unknown;
      if(includeTail&&p.corpus==="combined")try{tailStamp=retainedReader("tail").stamp;}catch{}
      return JSON.stringify([db.pragma("data_version",{simple:true}),depthStamp,tailStamp,epoch,allowed]);
    };
    const current=revision();
    // Scope invalidation to the database that changed. Keep a single
    // bounded cache across all three indexes.
    const base=p.corpus==="combined"?revision(false):current;
    if(!kind&&base!==version){prepared.get=undefined;prepared.graph=undefined;metadata=undefined;version=base;}
    const key=JSON.stringify([current,JSON.stringify(p,Object.keys(p).sort())]);
    const hit=!reuseAnswers||p.view==="lab"||p.room==="files"?undefined:cache.get(key);
    if(hit && now < (hit.tree?.overviewExpiry ?? Infinity))return hit;
    const projection=reuseAnswers&&p.overviewOnly?projectCheckpoint(db,p,allowed):undefined;
    const prior=projection?.read();
    if(prior&&current===revision()){
      cache.set(key,prior);
      return prior;
    }
    // Museum includes timeline construction. Save its companion from that
    // same scan, then let the temporary graph and its excerpts be collected.
    const sibling=projection&&p.view==="museum"?projectCheckpoint(db,{view:"history",overviewOnly:true},allowed):undefined;
    const saved=reuseAnswers&&kind==="archive"?archiveResults(db.name,p):undefined;
    const restored=saved?.read();
    if(restored && current===revision()){

      cache.set(key,restored);
      return restored;
    }
    // Cached replies need no index. Switching tabs on a cache hit should
    // never evict the search bank or restart the model.
    const active=p.view==="passages"?p.corpus??"live":undefined;
    const limits=readerBudget(process.memoryUsage.rss(),constrained,active);
    constrained=limits.constrained;
    // Keep the current corpus hot. Unrelated views may reuse spare capacity.
    if(active||process.memoryUsage.rss()>800*1024**2){
      for(const k of ["archive","live","tail"] as const)banks[k].resize(limits[k]);
      resizeFilters(limits.filters);
    }
    if(constrained){
      if(active||p.overviewOnly){prepared.graph=undefined;metadata=undefined;prepared.get=undefined;}
      if(!active&&words&&process.memoryUsage.rss()>800*1024**2){words.close();words=undefined;}
      if(active&&encoder){encoder.close();encoder=undefined;}
    }
    // An uncached overview joins the full turn and signal tables. A cache
    // hit, a filtered query or a reader under memory pressure skips the hint.
    const prefetchOverview = Boolean(projection && !constrained && !cancelled?.());
    if (prefetchOverview) warmOverview(db.name);
    // Let the native model start while SQLite locations and filters restore.
    // A cached answer above never starts an encoder.
    if (kind==="archive" && p.deep && p.semantic && !words) {
      try { words=createEncoder(true); } catch { /* literal fallback */ }
    }
    const catalogues: Array<ReturnType<typeof archiveCatalogue>> = [];
    const warm=()=>{
      if(p.source)return;
      if(!kind&&p.view==="passages"&&p.deep&&p.semantic){
        try{
          const state=prepared.depth?.();
          if(state){
            catalogues.push(archiveCatalogue(state, "live"));
            if(!p.feature)primeArchive(state.db,state.index,cancelled);
            state.coverage();
          }
        }catch{/* Let the ordinary reader report missing depth coverage. */}
      }
      if(p.view==="passages"&&p.semantic&&(p.corpus==="combined"||kind==="tail")){
        try{
          const tail=retainedReader("tail");
          catalogues.push(archiveCatalogue(tail, "tail"));
          if(!p.feature)primeArchive(tail.db,tail.index,cancelled);
          tail.coverage();
        }catch{/* Optional growing transcript index. */}
      }
      if(kind!=="archive")return;
      const state=retainedReader(kind);
      catalogues.push(archiveCatalogue(state));
      if(p.semantic&&!p.feature)primeArchive(db,state.index,cancelled);
      try{state.coverage();}catch{/* Older incomplete indexes report gaps in the ordinary reader. */}
    };
    let vector:Buffer|undefined;
    if(!kind&&p.query&&p.mode!=="literal"){
      try{encoder??=createEncoder();vector=await encoder.encode(p.query);}
      catch{encoder?.close();encoder=undefined;}
    }
    const next=JSON.stringify([p.project,p.model,p.source,p.legacy,p.automation]);
    if(!kind&&p.view!=="passages"&&(next!==scope||current!==revision())){
      prepared.get=undefined;prepared.graph=undefined;metadata=undefined;scope=next;
    }
    if(p.deep&&p.semantic&&!p.feature){
      // Start the selected local model while the user is entering a phrase.
      try{words??=createEncoder(true);}catch{/* No native model on this platform. */}
    }
    if(!p.deep||!p.semantic||!p.feature)warm();
    if(p.deep&&p.semantic&&p.feature){
      try{
        words??=createEncoder(true);
        const ready=prepareWords(p.feature,words.batch);
        warm();
        await ready;
      }
      catch{words?.close();words=undefined;}
    }
    if(p.view==="passages"&&p.semantic&&!p.feature){
      try{
        const state=kind?retainedReader(kind):depth();
        primeLocations(state,cancelled);
        if(p.corpus==="combined")primeLocations(retainedReader("tail"),cancelled);
      }catch{/* Search can scan a partial index on demand. */}
    }
    if(cancelled?.())throw Error("Preparation superseded");
    const pending:Parameters<NonNullable<typeof prepared.defer>>[]=[];
    prepared.defer=(...job)=>pending.push(job);
    // Unfiltered graph requests share the same monthly and source totals.
    const reuse=(p.view==="archaeology"||p.view==="graph"||p.view==="research"||p.view==="lab")&&!p.month&&!p.query&&!p.page;
    const context: Prepared = p.overviewOnly || p.view === "biography"
      ? { depth: prepared.depth, cancelled, warmOverview: prefetchOverview }
      : prepared;
    const data=kind?report(db,p,allowed):reuse&&metadata&&prepared.graph
      ? {...metadata,tree:prepared.graph(p)}
      : db.transaction(()=>report(db,p,allowed,vector,context))();
    if(cancelled?.())throw Error("Preparation superseded");
    if(sibling&&context.graph&&data.tree?.depth&&!data.tree.depth.failed&&current===revision()){
      const params={overviewOnly:true,view:"history"} as const;
      const companion={...data,tree:context.graph(params)};
      sibling.save(companion);
      cache.set(JSON.stringify([current,JSON.stringify(params)]),companion);
    }
    if(reuse)metadata={...data,tree:undefined};
    for(const [texts,finish] of pending){
      try{
        encoder??=createEncoder();
        finish(await scoreBatch(texts,encoder.batch));
      }catch{encoder?.close();encoder=undefined;finish([]);}
      data.tree=prepared.graph!(p);
      if(data.tree.depth?.sentenceUnavailable){
        prepared.graph=undefined;metadata=undefined;
        return data;
      }
    }
    prepared.defer=undefined;
    if(!data.passages?.stats.failed&&p.view!=="lab"&&p.room!=="files"&&(!p.query||p.mode==="literal"||vector?.length)){

      for (const save of catalogues) save?.();
      if(saved && current===revision())saved.save(data);
      if(projection && current===revision())projection.save(data);
      if(reuseAnswers&&!(p.overviewOnly&&data.tree?.depth?.failed))cache.set(key,data);
    }
    return data;
  };
  let sample:ReaderUsage|undefined;
  const run=async(p:AtlasParams,cancelled?:()=>boolean)=>{
    const start=performance.now();
    const data=await read(p,cancelled);
    const mem=process.memoryUsage();
    const chunks=data.tree?.depth?.projectChunks;
    sample={fragmentReused:fragmentStats.reused,fragmentRescored:fragmentStats.rescored,rankRestores:rankStats.hits,rankWrites:rankStats.writes,heap:mem.heapUsed,buffers:mem.arrayBuffers,archive:banks.archive.usage(),live:banks.live.usage(),
      tail:banks.tail.usage(),filters:filterBytes(),answers:cache.usage().bytes,constrained,
      elapsed:Math.round(performance.now()-start),warm:!!words,
      reused:chunks?.reused??sample?.reused,rebuilt:chunks?.rebuilt??sample?.rebuilt};
    return data;
  };
  return Object.assign(run,{usage:()=>sample});
}
