import type {CollectedSession as Row} from "./aggregate";
const indexes=new WeakMap<Row[],ReturnType<typeof index>>();
const id=(s:Row,session=s.sessionId)=>JSON.stringify([s.sourceId,session]);
function index(rows:Row[]){
  const sessions=new Map<string,Row|null>(),children=new Map<string,Row[]>(),projects=new Map<string,Row[]>();
  function add(map:Map<string,Row[]>,key:string,r:Row){
    const list=map.get(key)??[];
    list.push(r);map.set(key,list);
  }
  for(const r of rows){
    sessions.set(id(r),r.identityAmbiguous||sessions.has(id(r))?null:r);
    if(r.archiveOf)add(children,id(r,r.archiveOf),r);
    if(r.forkedFrom)add(children,id(r,r.forkedFrom),r);
    if(r.parentSessionId)add(children,id(r,r.parentSessionId),r);
    if(r.project && r.startedAt>0 && !r.isSubagent && !r.parentSessionId)add(projects,r.project,r);
  }
  for(const list of projects.values())list.sort((a,b)=>a.startedAt-b.startedAt);
  return {sessions,children,projects};
}
export function related(rows:Row[],r:Row){
  let ix=indexes.get(rows);
  if(!ix){ix=index(rows);indexes.set(rows,ix);}
  const links:{sourceId:string;sessionId:string;kind:string;at:number}[]=[];
  const add=(x:Row|null|undefined,kind:string)=>{
    if(x && x!==r && ix!.sessions.get(id(x))===x)links.push({sourceId:x.sourceId,sessionId:x.sessionId,kind,at:x.startedAt});
  };
  if(ix.sessions.get(id(r))!==r)return links;
  if(r.archiveOf)add(ix.sessions.get(id(r,r.archiveOf)),"Current thread");
  if(r.forkedFrom)add(ix.sessions.get(id(r,r.forkedFrom)),"Forked from");
  if(r.parentSessionId)add(ix.sessions.get(id(r,r.parentSessionId)),"Recorded parent");
  for(const x of (ix.children.get(id(r))??[]).slice(0,5))add(x,x.archiveOf===r.sessionId?"Earlier archive":x.forkedFrom===r.sessionId?"Recorded fork":"Recorded child");
  const list=ix.projects.get(r.project);
  if(list && r.startedAt>0){
    let lo=0,hi=list.length;
    while(lo<hi){const mid=(lo+hi)>>1;if(list[mid].startedAt<r.startedAt)lo=mid+1;else hi=mid;}
    for(const direction of [-1,1]){
      for(let i=direction<0?lo-1:lo;list[i];i+=direction){
        const x=list[i];
        if(Math.abs(x.startedAt-r.startedAt)>7*86400000)break;
        if(x.sourceId!==r.sourceId && x.startedAt!==r.startedAt && ix.sessions.get(id(x))===x){
          add(x,direction<0?"Same project earlier":"Same project later");break;
        }
      }
    }
  }
  return links;
}
