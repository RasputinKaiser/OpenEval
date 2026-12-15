import {openMining} from "../lib/mining/store";
import {indexHermes} from "../lib/mining/hermes";
import {storageCapacity} from "../lib/storage-capacity";

if (storageCapacity()?.low) throw Error("Insufficient disk reserve for indexing.");
const db=openMining(undefined,true);
try {
  const result=indexHermes(db,process.argv.includes("--search"));
  db.prepare("INSERT OR REPLACE INTO last_scan VALUES(2,?)").run(JSON.stringify({...result,at:Date.now()}));
  console.log(result);
  if(result.failed) process.exitCode=1;
} finally { db.close(); }
