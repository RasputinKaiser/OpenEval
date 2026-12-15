import Database from "better-sqlite3";
import {miningFile} from "../lib/mining/store";
import {embedDepth} from "../lib/atlas/semantic";
const db=new Database(miningFile+".depth",{fileMustExist:true});
console.log(embedDepth(db),db.prepare("SELECT count(*) blocks,sum(length(vectors))/308 vectors FROM word_blocks").get());
db.close();
