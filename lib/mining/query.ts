import {lab} from "./lab";
import {fingerprints} from "./fingerprints";
import {repetition} from "./repetition";
import {inspectGaps} from "./anomalies";
import {operations} from "./operations";
import fs from "node:fs";
import {miningFile,openMining} from "./store";
import {allCollectionSources} from "../collection/sources";
import {miningReport} from "./report";
import {harnessReport} from "./harness";
import {forensics} from "./forensics";

export function queryMining(params:Record<string,string|undefined>) {
  if (!fs.existsSync(miningFile)) return null;
  const db=openMining();
  try {
    const sources=allCollectionSources().filter(s=>s.parseable && (s.id!=="ncode" || params.legacy==="1" || params.source==="ncode")).map(s=>s.id);
    return db.transaction(()=>{
      if (params.view==="lab") return {kind:"lab" as const,report:lab(db,sources,params)};
      if (params.view==="models") return {kind:"models" as const,report:fingerprints(db,sources,params)};
      if (params.view==="repetition") return {kind:"repetition" as const,report:repetition(db,sources)};
      if (params.view==="operations") return {kind:"operations" as const,report:operations(db,sources)};
      if (params.view==="quality") return {kind:"quality" as const,report:harnessReport(db,sources)};
      if (params.view==="gaps") {
        const source=sources.find(s=>s===params.source);
        return {kind:"gaps" as const,sources,source,report:inspectGaps(db,source?[source]:sources)};
      }
      if (params.view==="patterns") {
        const source=sources.find(s=>s===params.source);
        return {kind:"patterns" as const,sources,source,report:forensics(db,source?[source]:sources)};
      }
      return {kind:"errors" as const,report:miningReport(db,sources,params)};
    })();
  } finally {db.close();}
}
