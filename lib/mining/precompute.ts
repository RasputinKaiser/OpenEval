import {statSync} from "node:fs";
import {miningFile} from "./store";
import {persistCheckpoint,restoreCheckpoint} from "../live/checkpoint-store";
import {queryMining} from "./query";
import {allCollectionSources} from "../collection/sources";

function stamp(file:string) {
  const s=statSync(file,{throwIfNoEntry:false});
  return s && [s.ino,s.size,s.mtimeMs,s.ctimeMs];
}
function version() {
  return JSON.stringify([stamp(miningFile),stamp(miningFile+"-wal"),allCollectionSources().filter(d=>d.parseable).map(d=>d.id)]);
}
export function cachedMining(params:Record<string,string|undefined>) {
  if (Object.keys(params).some(key=>key!=="view" && params[key])) return queryMining(params);
  const view=params.view ?? "errors";
  if (!["errors","patterns","quality","operations","gaps","lab","repetition"].includes(view)) return queryMining(params);
  const key="mining-reports-v4:"+view;
  const before=version();
  const cached=restoreCheckpoint(key,"view");
  if (cached && cached.version===before && cached.result?.kind===view) return cached.result as ReturnType<typeof queryMining>;
  const result=queryMining(params);
  if (result && version()===before) persistCheckpoint(key,{version:before,result},"view");
  return result;
}
