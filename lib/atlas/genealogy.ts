import {lab} from "./lab";
import type {LabParams} from "./revisions";
import {study,type StudyParams} from "./study";
import {lifetime} from "./museum";
import type {Inspect} from "./trail";
import {history} from "./history";
import type {BiographyStore} from "./biography-cache";
import {chronicle} from "./biography";
import type {excavate} from "./dig";
import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {identity,type MemoryTurn} from "./discovery";

export type Trace=MemoryTurn&{proof?:string;sourceMentions?:string;role:string;tags:string;deep?:boolean;similarity?:number;offset?:number};
type Filter=StudyParams & LabParams & {overviewOnly?:boolean;fast?:boolean;semantic?:boolean;view?:string;deep?:boolean;group?:string;feature?:string;month?:string;branch?:string;page?:number;ids?:string[]};
const slug=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,"");
const digest=(s:string)=>createHash("sha256").update(s).digest("hex").slice(0,20);
const common=/^(?:home|users|downloads|documents|desktop|code|projects|workspace|scratchpad|tmp|src|root|unknown|default|redacted|main|work|repo|untitled)$/i;
const names=(s:string)=>s.toLowerCase().match(/[\p{L}\d_][\p{L}\d_.-]{2,}/gu)?.map(w=>w.replace(/[.-]+$/,""))??[];
function metadata(file:string,home:string){
  const real=fs.realpathSync(file);
  if(!real.startsWith(home+"/"))return "";
  const stat=fs.statSync(real);
  return stat.isFile()&&stat.size<=128*1024?fs.readFileSync(real,"utf8"):"";
}
// Read only local Git metadata. Never run Git, resolve includes, or return remote URLs.
export function repository(label:string){
  const home=os.homedir();
  const root=label.replace(/^\/Users\/\[redacted\](?=\/)/,home).replace(/^~\//,home+"/");
  if(!root.startsWith(home+"/")||root.includes("..")||root.length>600)return;
  try{
    let git=path.join(root,".git");
    if(fs.lstatSync(git).isFile()){
      const match=/^gitdir: (.+)$/m.exec(metadata(git,home));
      if(!match)return;
      git=path.resolve(root,match[1]);
      git=path.resolve(git,metadata(path.join(git,"commondir"),home).trim());
    }
    if(path.basename(git)!==".git")return;
    const config=metadata(path.join(git,"config"),home);
    if(!config)return;
    const url=config.match(/^\s*\[remote "origin"\]\s*\n([^[]*)/m)?.[1].match(/^\s*url\s*=\s*(\S+)/m)?.[1];
    const remote=url?.match(/^(?:(?:https?|ssh):\/\/(?:[^/@]+@)?|git@)([\w.-]+)[:/]([\w./-]+)$/);
    return remote?{key:digest(remote[1].toLowerCase()+"/"+remote[2].replace(/\.git\/?$/,"")),via:"Git origin"}:
      {key:digest(fs.realpathSync(git)),via:"Git directory"};
  }catch{return;}
}
export function projectName(label:string){
  const root=label.replace(/\\/g,"/").split(/\/(?:\.[\w-]+\/)?worktrees?\//i)[0].replace(/\/+$/,"");
  const name=(root.split("/").pop()??"").replace(/\.(nosync|git)$/i,"");
  if(/^openeval-judge-[a-z0-9]+$/i.test(name))return "Evaluation sandboxes";
  if(label==="User"||/^\[redacted\]$/.test(name))return "";
  if(/^(?:openevals?|agentevals?|spektis)$/i.test(slug(name)))return "OpenEval";
  if(/^(?:singlefile)?kin(?:and)?timber(?:godot|3d)?$/i.test(slug(name)))return "Kin & Timber";
  return name===path.basename(os.homedir())||common.test(name)||!slug(name)||/^[a-f\d-]{20,}$/i.test(name)?"":name;
}
export function projectGroupKey(name:string,repo?:{key:string},keys?:Set<string>){
  return ["Kin & Timber","OpenEval","Evaluation sandboxes"].includes(name)?digest(name):repo?.key??(keys?.size===1?[...keys][0]:digest(slug(name)||"unassigned"));
}
function stage(t:Trace){
  const body=t.text;
  if(/\b(?:revert|rollback|instead of|undo|changed my mind)\b/i.test(body))return "Revision";
  if(/\b(?:failed|broken|crash|still failing|regression|doesn.t work)\b/i.test(body))return "Problem";
  if(/\b(?:verify|test|passed|benchmark|validate|measure)\b/i.test(body))return "Verification";
  if(/\b(?:implement|build|create|add|please|could you|can you|make|want|fix)\b/i.test(body)&&t.role==="user")return "Request";
  return t.role==="user"?"Mention":"Assistant cue";
}
const evidence=(t:Trace)=>({similarity:t.similarity,deep:t.deep,offset:t.offset,id:identity(t),href:t.href,at:t.at,source:t.source,model:t.model,project:t.project,text:t.text,role:t.role,stage:stage(t)});
export function projectGroups(items:Iterable<{project:string}>,resolve=repository){
  const labels=new Map<string,{name:string;repo:ReturnType<typeof repository>}>();
  const known=new Map<string,Set<string>>();
  for(const t of items){
    if(labels.has(t.project))continue;
    const name=projectName(t.project),repo=name?resolve(t.project):undefined;
    labels.set(t.project,{name,repo});
    if(repo){
      const keys=known.get(slug(name))??new Set<string>();
      keys.add(repo.key);known.set(slug(name),keys);
    }
  }
  function groupKey(project:string){
    const {name,repo}=labels.get(project)!;
    const keys=known.get(slug(name));
    return projectGroupKey(name,repo,keys);
  }
  return {labels,groupKey};
}
export function prepareGraph(turns:Trace[],resolve=repository,scan?:(scope:(id:number)=>boolean,terms:string[],semantic?:boolean,fast?:boolean,conversation?:boolean,paths?:boolean)=>ReturnType<typeof excavate>,catalog?:Map<number,{project:string}>,inspect?:Inspect,books?:BiographyStore,hydrate?:(t:Trace)=>Trace){
  const {labels,groupKey}=projectGroups(catalog?.values()??turns,resolve);
  const groupFor=new Map<number,string>();
  const groups=new Map<string,{name:string;aliases:Set<string>;via:Set<string>;rows:Trace[];tracks:Set<number>;sources:Set<string>}>();
  const byId=new Map<string,Trace>();
  if(catalog)for(const [id,t] of catalog)groupFor.set(id,groupKey(t.project));
  for(const t of turns.sort((a,b)=>a.at-b.at||a.turn-b.turn)){

    const {name,repo}=labels.get(t.project)!;
    const key=groupKey(t.project);
    const g=groups.get(key)??{name:name||"Unassigned",aliases:new Set<string>(),via:new Set<string>(),rows:[] as Trace[],tracks:new Set<number>(),sources:new Set<string>()};
    g.via.add(repo?.via??(name?"Name or worktree":"No project label"));
    g.aliases.add(t.project);g.rows.push(t);g.tracks.add(t.track);g.sources.add(t.source);
    groups.set(key,g);groupFor.set(t.track,key);
  }
  const projects=[...groups].map(([id,g])=>({id,name:g.name,chats:g.tracks.size,harnesses:g.sources.size,aliases:g.aliases.size}))
    .sort((a,b)=>Number(a.name==="Unassigned")-Number(b.name==="Unassigned")||b.harnesses-a.harnesses||b.chats-a.chats);
  const postings=new Map<string,Trace[]>();
  function indexBookmarks(){
    if(byId.size)return;
    for(const t of turns)if(t.role==="user")byId.set(identity(t),t);
    for(const t of byId.values())for(const w of new Set(names(t.text))){
    if(w.length<5)continue;
    const list=postings.get(w)??[];
    if(list.length<51)list.push(t);
    postings.set(w,list);
  }
  }
  let previous="",deep:ReturnType<typeof excavate>|undefined;
  let bookReused=false;
  let chapterCache:ReturnType<typeof chronicle>|undefined,chapterKey="";
  let personal:Trace[]|undefined;
  // Keep only the last project's turn sample. The reader retires this graph
  // when its SQLite version or source scope changes.
  const replayCache:{project?:string; turns?:Trace[]}={};
  let timeline:ReturnType<typeof history>|undefined;
  let overviewDepth:ReturnType<typeof excavate>["stats"]|undefined;
  return (p:Filter)=>{
    if((p.view==="research"||p.view==="lab"&&(p.lens==="edition"||p.lens==="ideas"))&&!personal){
      const all=new Map<string,Trace>();
      for(const batch of [turns,scan?.(()=>true,[]).hits??[]])for(const t of batch)if(t.role==="user")all.set(t.track+"/"+t.turn,t);
      personal=[...all.values()];
    }
    const work=p.view==="lab"?lab(p,projects.map(x=>({id:x.id,name:x.name,labels:[...groups.get(x.id)!.aliases]})),personal??[],id=>groupFor.get(id)??"",scan,inspect,replayCache):undefined;
    const research=p.view==="research"?study(personal!,id=>groupFor.get(id)??"",id=>groups.get(id)?.name??"Unassigned",p,inspect):undefined;
    if((p.view==="history"||p.view==="museum")&&(!timeline||p.view==="museum"&&!timeline.museum)){
      const all=new Map<string,Trace>();
      const extra=scan?.(()=>true,[]);
      overviewDepth=extra?.stats;
      for(const batch of [turns,extra?.hits??[]])for(const t of batch)if(t.role==="user")all.set(t.track+"/"+t.turn,t);
      timeline=history([...all.values()],id=>groupFor.get(id)??"",id=>groups.get(id)?.name??"Unassigned",Date.now(),p.view==="museum");
    }
    const selected=p.group?groups.get(p.group):undefined;
    const book=p.view==="biography"||p.view==="archaeology";
    const family=p.group|| (p.view==="biography"?projects[0]?.id:"");
    const terms=p.feature?.toLowerCase().trim().split(/\s+/).filter(Boolean)??[];
    const rows=(book||research||work||p.overviewOnly&&(p.view==="history"||p.view==="museum")?[]:selected?.rows??(p.group?[]:turns)).filter(t=>!terms.length||terms.every(w=>t.text.toLowerCase().includes(w)));
    const deepKey=JSON.stringify([p.group,terms,p.semantic,p.fast]);
    if(p.deep&&terms.length&&scan){
      if(previous!==deepKey){
        deep=scan(id=>!p.group||groupFor.get(id)===p.group,terms,p.semantic,p.fast);previous=deepKey;
      }
      const seen=new Set(rows.map(t=>t.track+"/"+t.turn));
      for(const t of deep?.hits??[])if(!seen.has(t.track+"/"+t.turn))rows.push(t);
      rows.sort((a,b)=>a.at-b.at||a.turn-b.turn);
    }
    if(book&&chapterKey!==JSON.stringify([family,p.month])){
      const chosen=(id:number)=>!family||groupFor.get(id)===family;
      const saved=family?books?.(family,groups.get(family)?.name??"",chosen,turns,p.month):undefined;
      bookReused=!!saved?.book;
      if(saved?.book)chapterCache=saved.book;
      else{
        const more=scan?.(chosen,[],false,false,!!family);
        const combined=new Map<string,Trace>();
        for(const batch of [turns,more?.hits??[]])for(const t of batch){
          if(chosen(t.track)&&(!p.month||new Date(t.at).toISOString().slice(0,7)===p.month))combined.set(t.track+"/"+t.turn,hydrate&&batch===turns?hydrate(t):t);
        }
        chapterCache=chronicle([...combined.values()],id=>groups.get(groupFor.get(id)!)?.name??"",family?inspect:undefined);
        if(more&&!more.stats.failed&&!more.stats.capped)saved?.save(chapterCache);
      }
      chapterKey=JSON.stringify([family,p.month]);
    }
    const files=new Map<string,Set<number>>();
    const lanes=new Map<string,Map<string,number>>();
    for(const t of rows){
      const month=new Date(t.at).toISOString().slice(0,7);
      const lane=lanes.get(t.source)??new Map<string,number>();
      lane.set(month,(lane.get(month)??0)+1);lanes.set(t.source,lane);
      for(const w of names(t.text))if(/\.(tsx?|mjs|jsx?|py|rs|swift|gd|cpp|css|html|sqlite|yaml)$/.test(w)){
        const tracks=files.get(w)??new Set<number>();tracks.add(t.track);files.set(w,tracks);
      }
    }
    const counts=new Map<string,number>();
    for(const t of rows){
      const key=groupFor.get(t.track)!;
      counts.set(key,(counts.get(key)??0)+1);
    }
    const top=new Set([...counts].sort((a,b)=>b[1]-a[1]).slice(0,7).map(([k])=>k));
    const origins=new Map<string,Map<string,number>>();
    for(const t of rows){
      const id=groupFor.get(t.track)!,key=top.has(id)?id:"other";
      const by=origins.get(key)??new Map<string,number>();
      by.set(t.source,(by.get(t.source)??0)+1);origins.set(key,by);
    }
    const roots=new Map<string,{name:string;via:string;tracks:Set<number>;sources:Set<string>}>();
    for(const t of book?[]:selected?.rows??[]){
      const meta=labels.get(t.project)!;
      const id=meta.repo?.key??digest(t.project);
      const r=roots.get(id)??{name:t.project,via:meta.repo?.via??"Recorded label",tracks:new Set<number>(),sources:new Set<string>()};
      r.tracks.add(t.track);r.sources.add(t.source);roots.set(id,r);
    }
    const filtered=rows.filter(t=>(!p.branch||p.branch===t.source)&&(!p.month||new Date(t.at).toISOString().slice(0,7)===p.month));
    const contacts=new Map<string,Set<string>>();
    const termsByProject=new Map<string,Map<number,Trace>>();
    for(const t of filtered){
      if(t.role!=="user")continue;
      for(const word of new Set(names(t.text))){
        const count=postings.get(word)?.length??0;
        if(count<2||count>24||word.length<6||/^(?:obviously|always|another|without|visually|compact|implementation|actual|issues|instructions|context|response|results|hermes|something|working|project|following|latest|instead|multiple|messages|completely|specific|https|redacted|users|please|really|should|something|search|existing|default|without|session|project|source|output|verify|provide|system|current|following|review|prompt|including|through|between|requested|changes|working|update|analysis|before|continue|within|command|assistant|agent|others|return|ensure|github.com)$/.test(word))continue;
        const refs=contacts.get(word)??new Set<string>();
        refs.add(t.href);contacts.set(word,refs);
        const map=termsByProject.get(word)??new Map<number,Trace>();
        map.set(t.track,t);termsByProject.set(word,map);
      }
    }
    const stars=[...termsByProject].filter(([,m])=>m.size>=2).map(([word,map])=>{
      const list=[...map.values()];
      const projects=new Set(list.map(t=>groupFor.get(t.track))).size;
      const harnesses=[...new Set(list.map(t=>t.source))];
      const file=/\.(ts|tsx|py|rs|gd|swift|js|md|yaml|cpp|html)$/.test(word);
      return {word,projects,harnesses,n:list.length,file,score:(file?18:0)+harnesses.length*4+projects*2+list.length/4,
        samples:[evidence(list[0]),evidence(list[list.length-1])]};
    }).sort((a,b)=>b.score-a.score).slice(0,36);
    const linkedStars=stars.map(star=>{
      const refs=contacts.get(star.word)!;
      const peers=stars.flatMap(other=>{
        if(other===star)return [];
        const shared=[...contacts.get(other.word)!].find(h=>refs.has(h));
        return shared?[{word:other.word,href:shared}]:[];
      });
      return {...star,peers};
    }).sort((a,b)=>Math.min(5,b.peers.length)-Math.min(5,a.peers.length)||b.score-a.score);
    const page=Math.max(1,Math.min(p.page??1,Math.ceil(filtered.length/16)));
    const first=filtered.find(t=>!t.similarity&&stage(t)==="Request");
    const ranked=p.semantic?[...filtered].sort((a,b)=>(b.similarity??2)-(a.similarity??2)):filtered;
    const milestones=[...new Set([filtered[0],first,...["Problem","Revision","Verification"].map(s=>filtered.find(t=>stage(t)===s)),filtered.at(-1)])].filter((t):t is Trace=>!!t).sort((a,b)=>a.at-b.at);
    if(p.ids?.length)indexBookmarks();
    const saved=(p.ids??[]).flatMap(id=>{const t=byId.get(id);return t?[t]:[];});
    const suggestions=saved.slice(0,60).flatMap(t=>{
      const related=new Map<Trace,string[]>();
      for(const w of new Set(names(t.text))){
        const list=postings.get(w);
        if(!list||list.length>50)continue;
        for(const candidate of list){
          if(candidate.track===t.track||candidate.at<=t.at||candidate.text===t.text)continue;
          const shared=related.get(candidate)??[];
          shared.push(w);related.set(candidate,shared);
        }
      }
      const best=[...related].filter(([,w])=>w.length>=3||w.some(v=>/\.(tsx?|py|gd|swift|rs)$/.test(v)))
        .sort(([a,x],[b,y])=>y.length-x.length||b.at-a.at)[0];
      return best?[{id:identity(t),shared:best[1].slice(0,5),next:evidence(best[0])}]:[];
    });
    const events=rows.filter(t=>!p.branch||p.branch===t.source);
    const periods=new Map<string,{models:Map<string,number>;issues:number;users:number}>();
    for(const t of events){
      const m=new Date(t.at).toISOString().slice(0,7);
      const stat=periods.get(m)??{models:new Map(),issues:0,users:0};
      if(t.model)stat.models.set(t.model,(stat.models.get(t.model)??0)+1);
      if(stage(t)==="Problem")stat.issues++;
      if(t.role==="user")stat.users++;
      periods.set(m,stat);
    }
    return {overviewExpiry:p.overviewOnly?timeline?.nextChange:undefined,work,research,lifetime:p.view==="graph"&&terms.length?lifetime(filtered,id=>groupFor.get(id)??"",id=>groups.get(id)?.name??"Unassigned",inspect):undefined,museum:p.view==="museum"?timeline?.museum:undefined,timeline:p.view==="history"&&timeline?{...timeline,museum:undefined}:undefined,neighbors:p.semantic?ranked.filter(t=>t.similarity!=null).slice(0,6).map(evidence):[],book:book?chapterCache:undefined,bookReused:book?bookReused:undefined,family,stars:linkedStars,periods:[...periods].map(([month,v])=>({month,issues:v.issues,users:v.users,models:[...v.models].sort((a,b)=>b[1]-a[1]).slice(0,4)})),
      depth:p.overviewOnly?overviewDepth:p.deep&&terms.length?deep?.stats:undefined,projects,suggestions,origins:[...origins].map(([key,by])=>({key,name:groups.get(key)?.name??"Other groups",by:[...by],n:[...by.values()].reduce((a,b)=>a+b,0)})).sort((a,b)=>b.n-a.n),roots:[...roots.values()].slice(0,32).map(r=>({name:r.name,via:r.via,n:r.tracks.size,sources:[...r.sources]})),aliases:[...selected?.aliases??[]].slice(0,30),via:[...selected?.via??[]],
      lanes:[...lanes].map(([source,months])=>({source,months:[...months]})),
      files:[...files].filter(([,ids])=>ids.size>=2).map(([name,ids])=>({name,n:ids.size})).sort((a,b)=>b.n-a.n).slice(0,8),
      first:first?evidence(first):null,milestones:milestones.map(evidence),count:filtered.length,page,
      entries:ranked.slice((page-1)*16,page*16).map(evidence),
      saved:saved.slice(0,60).map(evidence)};
  };
}
