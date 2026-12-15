import {openMining} from "../lib/mining/store";
import {available,updateVectors} from "../lib/atlas/vector";
async function main(){
  const db=openMining(undefined,true);
  try{
    const processed=await updateVectors(db);
    console.log({native:available(),processed,...db.prepare("SELECT count(*) excerpts,count(CASE WHEN length(vector)=512 THEN 1 END) embedded FROM atlas_turns").get() as object});
  }finally{db.close();}
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
