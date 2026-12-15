import {z} from "zod";
import {prepareAtlas,atlasRequest,startWatching,syncStatus} from "@/lib/atlas/service";
export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const date=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s);
const params=z.object({
  peerId:z.string().regex(/^[a-f0-9]{20}$/).optional(),baseRev:z.string().regex(/^[a-f0-9]{40,64}$/).optional(),nextFrom:z.string().regex(/^[a-f0-9]{40,64}$/).optional(),instant:z.number().int().positive().max(253402300799999).optional(),lens:z.enum(["git","trace","find","modules","lineage","edition","replay","lost","compare","evolution","matches","ideas","rebuild","types","bridges","film"]).optional(),repoId:z.string().regex(/^[a-f0-9]{20}$/).optional(),rev:z.string().regex(/^[a-f0-9]{40,64}$/).optional(),asOf:date.optional(),symbol:z.string().max(120).optional(),line:z.number().int().positive().max(3000000).optional(),periodKey:z.string().regex(/^(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2]))?$/).optional(),
  since:date.optional(),until:date.optional(),fileQuery:z.string().max(160).optional(),fileRef:z.string().max(600).optional(),room:z.enum(["time","graph","dna","edition","files"]).optional(),
  corpus:z.enum(["live","archive","tail","combined"]).optional(),query:z.string().trim().max(400).optional(),project:z.string().max(1024).optional(),source:z.string().max(180).optional(),
  month:z.string().max(10).optional(),model:z.string().max(300).optional(),tag:z.string().max(32).optional(),
  automation:z.boolean().optional(),legacy:z.boolean().optional(),role:z.enum(["","user","assistant"]).optional(),
  sort:z.enum(["","first","recent"]).optional(),mode:z.enum(["literal","semantic"]).optional(),
  overviewOnly:z.boolean().optional(),fast:z.boolean().optional(),semantic:z.boolean().optional(),deep:z.boolean().optional(),group:z.string().max(20).optional(),branch:z.string().max(180).optional(),feature:z.string().max(160).optional(),
  family:z.enum(["","openeval","kin-timber"]).optional(),
  topic:z.string().max(60).optional(),
  ids:z.array(z.string().regex(/^[0-9a-f]{64}$/)).max(2000).optional(),
  period:z.union([z.literal(1),z.literal(3),z.literal(12)]).optional(),
  days:z.number().int().min(0).max(3650).optional(),seed:z.number().int().min(0).max(2147483647).optional(),
  focus:z.enum(["","labels","dismissed","gap","switch","plans","experiments"]).optional(),
  view:z.enum(["passages","lab","research","museum","history","biography","archaeology","graph","archive","evolution","map","today","shelf","connections","discover","explore","behavior","prompts","projects","resume"]).optional(),page:z.number().int().min(1).max(50000).optional()
});
export function GET(){
  startWatching();
  return Response.json(syncStatus(),{headers});
}
export async function POST(request:Request){
  const parsed=params.safeParse(await request.json().catch(()=>null));
  if(!parsed.success)return Response.json({error:"Check your filters or shorten the query."},{status:400,headers});
  if(request.headers.get("X-OpenEval-Prepare")==="1"){
    try{await prepareAtlas(parsed.data);}catch{/* Foreground reads retry normally. */}
    return new Response(null,{status:204,headers});
  }
  startWatching();
  try{
    if(parsed.data.overviewOnly&&(!["history","museum"].includes(parsed.data.view??"")||Object.keys(parsed.data).some(k=>k!=="overviewOnly"&&k!=="view")))return Response.json({error:"Choose a project overview."},{status:400,headers});
    const data=await atlasRequest(parsed.data);
    return Response.json(parsed.data.view==="lab"?data.tree?.work:parsed.data.view==="research"?data.tree?.research:data,{headers});
  }
  catch{return Response.json({error:"Atlas index unavailable. Retry or run npm run mine:atlas in the checkout."},{status:503,headers});}
}
