import {createHash} from "node:crypto";
import {restoreCheckpoint,persistCheckpoint} from "../live/checkpoint-store";
import {unpack,excerptAt} from "./depth";

// Only overview requests use this projection. The live track still supplies
// attribution and evidence links, and every lookup first verifies the chunk.
type Prompt=[turn:number,at:number,text:string];
type Entry={decoded:number;prompts:Prompt[]};
type Journal=Map<string,Entry>;
const slot="project-prompts-v1";

export function projectJournal(previous:Journal=new Map(),limit=12000){
  const next:Journal=new Map();
  let prompts=0,reused=0,rebuilt=0;
  return {
    read(aad:string,body:Buffer){
      const stamp=createHash("sha256").update(aad).update("\0").update(body).digest("base64");
      let item=previous.get(stamp);
      if(item)reused++;
      else{
        const rows=unpack(body,aad);
        const values:Prompt[]=[];
        for(const r of rows)if(r.role==="user"&&r.at&&!r.automatic)
          values.push([r.turn,r.at,excerptAt(r.text,0)]);
        item={decoded:rows.length,prompts:values};
        rebuilt++;
      }
      if(next.size<20000&&prompts+item.prompts.length<=limit){
        next.set(stamp,item);
        prompts+=item.prompts.length;
      }
      return item;
    },
    summary:()=>({reused,rebuilt,retained:next.size}),
    entries:()=>next,
    save(){
      if(rebuilt||next.size!==previous.size)persistCheckpoint(slot,next,"view");
    }
  };
}
export function openProjectJournal(){
  const stored=restoreCheckpoint(slot,"view");
  return projectJournal(stored instanceof Map?stored:undefined);
}
