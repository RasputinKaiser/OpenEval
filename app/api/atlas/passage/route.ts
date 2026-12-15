import {seekPage} from "@/lib/atlas/turn-index";
import {z} from "zod";
import Database from "better-sqlite3";
import {miningFile,openMining} from "@/lib/mining/store";
import {unpack} from "@/lib/atlas/depth";
import {redactDisplay} from "@/lib/redaction";
import {allCollectionSources} from "@/lib/collection/sources";

const input=z.object({source:z.string().max(180),session:z.string().max(1024),revision:z.string().max(128),turn:z.number().int().positive(),page:z.number().int().min(0).max(10000)});
const headers={"Cache-Control":"private, no-store"};
export async function POST(req:Request){
  const parsed=input.safeParse(await req.json().catch(()=>null));
  const unavailable=()=>Response.json({error:"Passage unavailable"},{status:404,headers});
  if(!parsed.success)return unavailable();
  const {source,session,revision,turn,page}=parsed.data;
  if(!allCollectionSources().some(s=>s.id===source&&s.parseable))return unavailable();
  let db:Database.Database|undefined,deep:Database.Database|undefined;
  try{
    db=openMining();
    if(!db.prepare("SELECT 1 FROM tracks WHERE source=? AND session=? AND revision=?").get(source,session,revision))return unavailable();
    deep=new Database(miningFile+".depth",{readonly:true,fileMustExist:true});
    const indexed=seekPage(deep,revision,turn);
    if(indexed){
      const text=redactDisplay(indexed.text,{secrets:true}),n=12000;
      return Response.json({text:text.slice(page*n,(page+1)*n),pages:Math.ceil(text.length/n)},{headers});
    }
    for(const chunk of deep.prepare("SELECT seq,body FROM chunks WHERE rev=? ORDER BY seq").iterate(revision) as Iterable<{seq:number;body:Buffer}>){
      const rows=unpack(chunk.body,revision+"/"+chunk.seq);
      if(rows.at(-1)!.turn<turn)continue;
      const row=rows.find(r=>r.turn===turn);
      if(!row)return unavailable();
      const text=redactDisplay(row.text,{secrets:true}),n=12000;
      return Response.json({text:text.slice(page*n,(page+1)*n),pages:Math.ceil(text.length/n)},{headers});
    }
  }catch{return unavailable();}
  finally{deep?.close();db?.close();}
  return unavailable();
}
