import {createHash} from "node:crypto";
import {cosine} from "./vector";

const day=86400000;
export type MemoryTurn={track:number;turn:number;at:number;text:string;project:string;source:string;model:string;href:string;vector?:Buffer};
type Candidate=MemoryTurn & {terms:string[];quality:number;reason:string};
const generic=new Set("please would could should there their about again alright right thing things think want going these those still maybe after before other using really through check start build working proceed continue first files changes update github.com skill.md types.ts __init__.py huggingface.co read-only outside allowed workspace warnings improvements visually functionally user examine image_url vision_analyze upgrade tokens folder need attached important redacted users path code work tests test performance issues line reads only commit push inspect https content report read every exists needs implement make ensure done should stop plan agent file mode other high detailed meant etc tool year days after before same into local review verify feature client task repo change system prompt message assistant agent agents project".split(" "));
const plan=/\b(?:what if|idea|someday|eventually|later|next time|roadmap|we could|i wish|would love|in the future|plan to)\b/i;
const experiment=/\b(?:prototype|experiment|benchmark|compare|investigate|explore|test out|try out|simulate|research)\b/i;
function candidate(t:MemoryTurn):Candidate{
  const terms=[...new Set(t.text.toLowerCase().match(/[\p{L}\d_][\p{L}\d_.-]{3,}/gu)?.map(w=>w.replace(/[.-]+$/,""))??[])].filter(w=>!generic.has(w)&&w.length<45&&!/^\d+$/.test(w)).slice(0,50);
  const reason=plan.test(t.text)?"Idea or future plan":experiment.test(t.text)?"Experiment or investigation":"Detailed prompt";
  const quality=Math.min(terms.length,16)+(reason==="Detailed prompt"?0:10);
  return {...t,terms,quality,reason};
}
export function identity(t:MemoryTurn){
  const url=new URL(t.href,"http://local");
  return createHash("sha256").update(JSON.stringify([t.source,url.searchParams.get("sessionId")??url.pathname,t.turn,t.text])).digest("hex");
}
function excerpt(t:Candidate){
  const cue=/\b(?:revert|undo|instead of|changed my mind|revisit)\b/i.test(t.text)?"Revision":
    /\b(?:verify|benchmark|test|validate|measure)\b/i.test(t.text)?"Verification":
    /\b(?:implement|add|build|fix|create)\b/i.test(t.text)?"Implementation request":t.reason;
  return {cue,id:identity(t),text:t.text,at:t.at,source:t.source,project:t.project,model:t.model,href:t.href,reason:t.reason};
}
type Options={family?:string;topic?:string;ids?:string[];period?:number;view?:string;days?:number;seed?:number;page?:number;month?:string;focus?:string};
export function discover(input:MemoryTurn[],p:Options,now=Date.now()){
  return prepareDiscovery(input,now)(p);
}
type Pair={before:Candidate;after:Candidate;score:number;why:string;gap:number};
const families=[
  {id:"openeval",name:"OpenEval",pattern:/\b(?:open[ _-]?evals?|agent[ _-]?evals?|spektis)(?![a-z])/i},
  {id:"kin-timber",name:"Kin & Timber",pattern:/\bkin[ &_-]+(?:and[ _-]+)?timber(?:3d)?(?![a-z])/i}
];
type FamilyItem={family:string;via:string;item:Candidate};
export type Snapshot={matches:FamilyItem[];passages:Candidate[];last:[number,number][];pairs:Pair[]};
export function prepareDiscovery(input:MemoryTurn[],now=Date.now(),save?:(v:Snapshot)=>void){
  const chats=new Map<number,{last:number;turns:Candidate[]}>();
  const copies=new Map<string,number>();
  for(const t of input){
    if(!t.at||t.at>now)continue;
    const chat=chats.get(t.track)??{last:0,turns:[]};
    chat.last=Math.max(chat.last,t.at);
    chats.set(t.track,chat);
    if(t.text.length<32||/^\s*(?:Read-only |# Batch:|<|\[(?:SYSTEM|Image:|IMPORTANT|\/plan)|You are |# (?:AGENTS|Sol worker|Worker)|Revise the task artifact|Your task is|(?:Lane|Worker) [a-z0-9]+\b)/i.test(t.text))continue;
    const c=candidate(t);
    if(c.terms.length<4)continue;
    const key=t.text.toLowerCase().replace(/\s+/g," ").slice(0,140);
    copies.set(key,(copies.get(key)??0)+1);
    chat.turns.push(c);
  }
  const passages=[...chats.values()].flatMap(c=>c.turns.filter(t=>(copies.get(t.text.toLowerCase().replace(/\s+/g," ").slice(0,140))??0)<4)
    .sort((a,b)=>b.quality-a.quality||a.turn-b.turn).slice(0,6)).sort((a,b)=>a.at-b.at);
  const index=new Map<string,number[]>();
  passages.forEach((t,i)=>t.terms.forEach(w=>{const list=index.get(w)??[];list.push(i);index.set(w,list);}));
  const links=new Map<string,Pair>();
  for(const [i,b] of passages.entries()){
    const overlap=new Map<number,string[]>();
    for(const w of b.terms){
      const list=index.get(w)!;
      if(list.length>Math.min(80,Math.max(8,passages.length/25)))continue;
      for(const j of list){
        if(j>=i)break;
        if(passages[j].track===b.track)continue;
        const shared=overlap.get(j)??[];
        shared.push(w);overlap.set(j,shared);
      }
    }
    for(const [j,shared] of overlap){
      const a=passages[j],same=!!a.project&&a.project!=="User"&&a.project===b.project;
      if(a.at===b.at||a.text===b.text)continue;
      const file=shared.some(w=>/\.(?:tsx?|jsx?|mjs|py|rs|swift|gd|cpp|css|html|json|sqlite|db|yaml|md)$/.test(w));
      const rare=shared.filter(w=>index.get(w)!.length<=12 && w.length>=6);

      const named=shared.some(w=>[a,b].every(t=>t.text.split(/[^a-z0-9_.-]+/i).some(v=>v.toLowerCase()===w&&/[a-z][A-Z]|[A-Z]{3}/.test(v))));
      if(!file&&!rare.length&&!named)continue;
      if(!same&&!file&&!named&&shared.length<3)continue;
      if(shared.some(w=>w.includes(".")&&/\.(?:org|com|net|io|co)$/.test(w))&&!file)continue;
      if(a.terms.filter(w=>b.terms.includes(w)).length>=.85*Math.max(a.terms.length,b.terms.length))continue;
      const sim=a.vector&&b.vector?cosine(a.vector,b.vector):0;
      const resume=/\b(?:return to|resume|pick up|continue with|revisit)\b/i.test(b.text);
      if(!file && !(named && (shared.length>=2||sim>.65)) && !(same && shared.length>=2) && !(same&&sim>=.72&&resume) &&
        !(rare.length>=2 && (sim>=.62||shared.length>=5)))continue;
      const score=Math.min(6,shared.length)+sim+(named?2:0)+(same?.6:0)+(file?2:0)+(resume?.4:0);
      const key=[b.track,a.source===b.source,b.at-a.at>=30*day].join("/");
      if((links.get(key)?.score??0)>=score)continue;
      const why=["Shared terms “"+[...new Set([...rare,...shared])].slice(0,4).join("”, “")+"”",same?"same project":"",sim>=.55?"similarity "+sim.toFixed(2):"",resume?"return wording":""].filter(Boolean).join(" · ");
      links.set(key,{before:a,after:b,why,score,gap:Math.floor((b.at-a.at)/day)});
    }
  }
  for(const t of passages)delete t.vector;
  const matches:FamilyItem[]=[];
  for(const family of families){
    const best=new Map<number,FamilyItem>();
    for(const t of input){
      if(!t.at||t.at>now)continue;
      const project=family.pattern.test(t.project),mention=family.pattern.test(t.text);
      if(!project&&!mention)continue;
      const item=candidate(t);delete item.vector;
      const prior=best.get(t.track);
      if(prior&&prior.item.quality>=item.quality)continue;
      best.set(t.track,{family:family.id,via:project?"Project label":"Prompt mention only",item});
    }
    matches.push(...best.values());
  }
  const snapshot={matches,passages,last:[...chats].map(([id,c]):[number,number]=>[id,c.last]),pairs:[...links.values()]};
  if(passages.length)save?.(snapshot);
  return restoreDiscovery(snapshot,now);
}

export function anniversary(now:number,months:number){
  const d=new Date(now);
  const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()-months+1,0));
  return Date.UTC(last.getUTCFullYear(),last.getUTCMonth(),Math.min(last.getUTCDate(),d.getUTCDate()));
}

function timelines(links:Pair[]){
  // A repeated word alone cannot join two disconnected clusters.
  const components=new Map<string,Map<number,Candidate>[]>();
  for(const {before:a,after:b,why} of links){
    for(const match of why.matchAll(/“([^”]+)”/g)){
      const term=match[1];
      if(term.length<5||generic.has(term)||/^(while|rules|artifacts|worker|command|without|better|which|where|these|specific|allowed|example|exactly|output|return|other|before|never|report|provide|under|after|within|being|based|each|current|existing|whether|following|including|written|summary|requested|running|possible|instead|number|anything|there|further|should|another|between)$/.test(term))continue;
      const previous=components.get(term)??[];
      const merged=new Map<number,Candidate>();
      const rest=previous.filter(group=>{
        if(!group.has(a.track)&&!group.has(b.track))return true;
        for(const [key,t] of group)merged.set(key,t);
        return false;
      });
      merged.set(a.track,a);merged.set(b.track,b);
      components.set(term,[...rest,merged]);
    }
  }
  const seen=new Set<string>();
  return [...components].flatMap(([term,groups])=>groups.flatMap(group=>{
    if(group.size<3)return [];
    const turns=[...group.values()].sort((a,b)=>a.at-b.at);
    const signature=turns.map(t=>t.track).sort().join(",");
    if(seen.has(signature))return [];
    seen.add(signature);
    const span=Math.floor((turns[turns.length-1].at-turns[0].at)/day);
    const sources=[...new Set(turns.map(t=>t.source))];
    return [{term,span,sources,turns}];
  })).sort((a,b)=>b.span-a.span||b.turns.length-a.turns.length);
}
export function restoreDiscovery(snapshot:Snapshot,now=Date.now()){
  const {passages,pairs:links}=snapshot;
  const last=new Map(snapshot.last);
  let paths:ReturnType<typeof timelines>|undefined;
  // A different turn in the same chat can be unrelated.
  const key=(t:Candidate)=>t.track+"/"+t.turn;
  const earlier=new Map<string,Pair>(),later=new Map<string,Pair>();
  for(const pair of links){
    if(pair.before.track===pair.after.track)continue;
    const a=key(pair.before),b=key(pair.after);
    if(!later.has(a)||later.get(a)!.score<pair.score)later.set(a,pair);
    if(!earlier.has(b)||earlier.get(b)!.score<pair.score)earlier.set(b,pair);
  }
  return (p:Options,follow?:(t:MemoryTurn)=>{
    group?:string;files?:string[];
    reply?:{text:string;href:string;stage?:string};
    actions:{event:string;href:string;issue:string|null}[]
  })=>{
  const month=(t:Candidate)=>!p.month||new Date(t.at).toISOString().slice(0,7)===p.month;
  const familyCounts=families.map(f=>({
    id:f.id,name:f.name,count:snapshot.matches.filter(x=>x.family===f.id&&month(x.item)).length
  })).filter(x=>x.count);
  const family=p.view==="map"&&p.family?families.find(f=>f.id===p.family):undefined;
  const route=snapshot.matches.filter(x=>x.family===family?.id&&month(x.item)&&(p.focus!=="labels"||x.via==="Project label")).sort((a,b)=>a.item.at-b.item.at);
  const lanes=[...new Set(route.map(x=>x.item.source))].map(source=>{
    const rows=route.filter(x=>x.item.source===source);
    return {source,n:rows.length,first:rows[0].item.at,last:rows[rows.length-1].item.at};
  });
  const evolution=new Map<string,Candidate[]>();
  if(p.view==="evolution")for(const t of passages){
    if(!t.project||!month(t))continue;
    const group=evolution.get(t.project)??[];
    group.push(t);evolution.set(t.project,group);
  }
  const pairs=[...links.values()].filter(l=>month(l.after));
  const switched=pairs.filter(l=>l.before.source!==l.after.source);
  const long=pairs.filter(l=>l.gap>=30);
  const routes=new Map<string,number>();
  for(const {before,after} of switched){
    const route=before.source+" → "+after.source;
    routes.set(route,(routes.get(route)??0)+1);
  }
  const selected=p.focus==="switch"?switched:p.focus==="gap"?long:pairs;
  const shelf=p.view==="shelf",today=p.view==="today",map=p.view==="map"||p.view==="evolution";
  const ids=new Set(p.ids);
  const target=anniversary(now,p.period??3);
  const histories=family?[]:p.view==="evolution"?[...evolution].filter(([,ts])=>ts.length>1).map(([term,turns])=>({
    term,turns,sources:[...new Set(turns.map(t=>t.source))],span:Math.floor((turns[turns.length-1].at-turns[0].at)/day)
  })).sort((a,b)=>b.span-a.span||b.turns.length-a.turns.length):map?(paths??=timelines(links)).filter(h=>h.term.includes(p.topic?.toLowerCase()??"")&&h.turns.some(month)&&
    (p.focus!=="switch"||h.sources.length>1)&&(p.focus!=="gap"||h.span>=30)):[];
  const memories=new Map<number,Candidate>();
  for(const t of passages){
    if(!month(t))continue;
    if(shelf){if(ids.has(identity(t)))memories.set(memories.size,t);continue;}
    if(ids.size&&ids.has(identity(t)))continue;
    if(today){
      const offset=Math.floor((t.at-target)/day);
      if(Math.abs(offset)>3)continue;
    }else if(now-last.get(t.track)!<(p.days??30)*day)continue;
    if(p.focus==="plans"&&t.reason!=="Idea or future plan"||p.focus==="experiments"&&t.reason!=="Experiment or investigation")continue;
    if((memories.get(t.track)?.quality??0)<t.quality)memories.set(t.track,t);
  }
  if(shelf){
    const seenIds=new Set([...memories.values()].map(identity));
    for(const {item} of snapshot.matches){
      const id=identity(item);
      if(ids.has(id)&&!seenIds.has(id)&&month(item)){memories.set(memories.size,item);seenIds.add(id);}
    }
  }
  const seed=p.seed??0;
  const weight=(t:Candidate)=>seed?Math.sin(t.track*31+seed*13+t.turn)*100:t.quality;
  const sorted=[...memories.values()].sort((a,b)=>weight(b)-weight(a)||a.at-b.at);
  const seen=new Map<string,number>();
  const diverse=sorted.map(t=>{
    const key=t.project||t.source,n=seen.get(key)??0;
    seen.set(key,n+1);return {t,n};
  }).sort((a,b)=>a.n-b.n);
  const linked=p.view==="connections",count=family?route.length:map?histories.length:linked?selected.length:diverse.length;
  const page=Math.max(1,Math.min(p.page??1,Math.ceil(count/12))),start=(page-1)*12;
  return {count,page,target,familyCounts,
    trail:family?{name:family.name,lanes,first:route[0]?.item.at,last:route[route.length-1]?.item.at,
      entries:route.slice(start,start+12).map(x=>({via:x.via,turn:excerpt(x.item)}))}:undefined,
    histories:histories.slice(start,start+12).map(h=>({term:h.term,span:h.span,sources:h.sources,total:h.turns.length,chats:new Set(h.turns.map(t=>t.track)).size,turns:h.turns.filter((_,i)=>h.turns.length<=20||i===h.turns.length-1||i%Math.ceil(h.turns.length/19)===0).map(excerpt)})),
    routes:[...routes].sort((a,b)=>b[1]-a[1]),total:pairs.length,switches:switched.length,long:long.length,
    pairs:linked?selected.sort((a,b)=>b.score-a.score||b.gap-a.gap).slice(start,start+12).map(l=>({before:excerpt(l.before),after:excerpt(l.after),why:l.why,gap:l.gap})):[],
    finds:linked||map?[]:diverse.slice(start,start+12).map(({t})=>{
      // Follow consecutive matched prompts only. Each edge must point
      // forward in time, cross chats and respect the hidden shelf.
      const chain=[t],seen=new Set([t.track]);
      for(const forward of [true,false]){
        let at=t;
        for(let i=0;i<2;i++){
          const pair=(forward?later:earlier).get(key(at));
          if(!pair)break;
          const next=forward?pair.after:pair.before;
          if(pair.before.at>=pair.after.at||seen.has(next.track)||ids.has(identity(next)))break;
          if(forward)chain.push(next);else chain.unshift(next);
          seen.add(next.track);at=next;
        }
      }
      const i=chain.indexOf(t);
      const other=chain[i+1]??chain[i-1];
      const events=chain.map((item,index)=>{
        const prior=chain[index-1];
        const shared=prior?item.terms.filter(term=>prior.terms.includes(term)).slice(0,4):[];
        return {...excerpt(item),...follow?.(item),shared};
      });
      return {...events[i],age:Math.floor((now-last.get(t.track)!)/day),
        continuity:events,related:other?excerpt(other):null};
    })};
}
}
